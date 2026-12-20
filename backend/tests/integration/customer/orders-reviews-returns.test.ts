import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEED_COURIERS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeBlindIndex,
  generateNonSequentialId,
  parseEnv,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";

const WORKTREE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
);
const ENV_FILE = path.join(WORKTREE_ROOT, ".env");
const TEST_UPLOAD_DIR = path.join(WORKTREE_ROOT, "tmp", `test-returns-uploads-${Date.now()}`);
const MAILPIT_API = "http://127.0.0.1:8025/api/v1";

const VALID_PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString("base64");

const VALID_JPEG_B64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]).toString("base64");

function loadTestEnv(): AppEnv {
  if (!process.env.DATABASE_URL_MIGRATOR && fs.existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
  return parseEnv({ ...process.env, UPLOAD_DIR: TEST_UPLOAD_DIR });
}

function extractCookieValue(setCookieHeader: string | string[] | undefined, prefix = "aus_cust."): string {
  const arr = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = arr.find((c) => c.trim().startsWith(prefix));
  return found ? (found.split(";")[0] ?? "") : "";
}

async function fetchLatestMailpitOtp(recipientEmail: string): Promise<string> {
  const target = recipientEmail.toLowerCase();
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(`${MAILPIT_API}/messages?limit=50`);
    const list = (await res.json()) as {
      messages: Array<{ ID: string; To: Array<{ Address: string }> }>;
    };
    const match = list.messages.find((m) =>
      m.To.some((t) => t.Address.toLowerCase() === target)
    );
    if (match) {
      const detailRes = await fetch(`${MAILPIT_API}/message/${match.ID}`);
      const detail = (await detailRes.json()) as { Text: string };
      const code = detail.Text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`No Mailpit OTP email found for ${recipientEmail}`);
}

async function clearRateLimits(redis: Redis) {
  const keys = await redis.keys("rl:*");
  if (keys.length > 0) await redis.del(...keys);
}

describe("customer-api orders, verified reviews, 7-day returns/exchanges & help (US-017)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: CustomerAppInstance;

  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];
  const savedVariantStock = new Map<string, { available: number; reserved: number }>();
  const savedCouponUsed = new Map<string, number>();
  const savedProductRatings = new Map<string, { avg: string | number; count: number }>();

  const prodA = SEED_PRODUCTS[0]!; // local, Compass Gazelle Low
  const varA1 = prodA.variants.find((v) => v.sizeEu === 42) ?? prodA.variants[0]!;
  const varA2 = prodA.variants.find((v) => v.id !== varA1.id) ?? prodA.variants[1]!;
  const prodB = SEED_PRODUCTS[1]!; // second local product
  const varB1 = prodB.variants[0]!;
  const jneRegTierId = SEED_COURIERS[0]!.serviceTiers[0]!.id;

  async function createCustomerWithAddress(tag: string) {
    const email = `t23orr_${tag}_${Date.now()}@aus.local`;
    const phone = `0815${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    createdEmails.push(email);

    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: `OrderUser ${tag}`,
        email,
        phone,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const { userId, challengeId } = reg.json() as { userId: string; challengeId: string };
    createdUserIds.push(userId);

    const otp = await fetchLatestMailpitOtp(email);
    const ver = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: otp },
    });
    expect(ver.statusCode).toBe(200);
    const cookie = extractCookieValue(ver.headers["set-cookie"]);

    const addrRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie },
      payload: {
        label: "Home",
        recipientName: `OrderUser ${tag}`,
        recipientPhone: phone,
        province: "Jawa Barat",
        city: "Kota Bandung",
        district: "Coblong",
        postalCode: "40132",
        streetAddress: "Jl. Ir. H. Juanda No. 88, Bandung",
        latitude: -6.8851,
        longitude: 107.6135,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);
    const { id: addressId } = addrRes.json() as { id: string };
    return { userId, email, cookie, addressId };
  }

  async function placeOrder(
    buyer: { cookie: string; addressId: string },
    variantId: string,
    opts: { couponCode?: string; paymentChannel?: string } = {}
  ) {
    const add = await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId, quantity: 1 },
    });
    expect(add.statusCode).toBe(201);

    const co = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: buyer.cookie,
        "idempotency-key": `idem-orr-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: opts.paymentChannel ?? "gopay",
        ...(opts.couponCode ? { couponCode: opts.couponCode } : {}),
      },
    });
    expect(co.statusCode).toBe(201);
    return co.json() as {
      orderId: string;
      orderToken: string;
      lookupCode: string;
      pricing: { totalPaymentIdr: number };
    };
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await clearRateLimits(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });

    for (const vId of [varA1.id, varA2.id, varB1.id]) {
      const r = await migrator.query<{ stock_available: number; stock_reserved: number }>(
        "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
        [vId]
      );
      savedVariantStock.set(vId, { available: r.rows[0]!.stock_available, reserved: r.rows[0]!.stock_reserved });
    }
    const cRes = await migrator.query<{ global_used_count: number }>(
      "SELECT global_used_count FROM commerce.coupons WHERE code = 'LOCAL50K'"
    );
    savedCouponUsed.set("LOCAL50K", cRes.rows[0]!.global_used_count);

    for (const pId of [prodA.id, prodB.id]) {
      const pRes = await migrator.query<{ rating_avg: string; rating_count: number }>(
        "SELECT rating_avg, rating_count FROM commerce.products WHERE id = $1",
        [pId]
      );
      savedProductRatings.set(pId, { avg: pRes.rows[0]!.rating_avg, count: pRes.rows[0]!.rating_count });
    }

    ctx = await buildCustomerApp({ env });
    await ctx.app.ready();
  });

  afterAll(async () => {
    try {
      const hmacs = createdEmails.map((e) => computeBlindIndex(e, env.PII_HMAC_KEY_HEX));
      const idSet = new Set<string>(createdUserIds);
      if (hmacs.length > 0) {
        const res = await migrator.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE email_hmac = ANY($1::text[])",
          [hmacs]
        );
        for (const r of res.rows) idSet.add(r.id);
      }
      const ids = [...idSet];
      if (ids.length > 0) {
        await migrator.query("DELETE FROM commerce.support_tickets WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.notifications WHERE recipient_type = 'customer' AND recipient_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.reviews WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query(
          `DELETE FROM commerce.order_items WHERE order_id IN (
             SELECT id FROM commerce.orders WHERE user_id = ANY($1::text[])
           )`,
          [ids]
        );
        await migrator.query("DELETE FROM commerce.orders WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.customer_addresses WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.otp_challenges WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.pin_credentials WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = ANY($1::text[])", [ids]);
      }
      for (const [vId, st] of savedVariantStock) {
        await migrator.query(
          "UPDATE commerce.product_variants SET stock_available = $2, stock_reserved = $3 WHERE id = $1",
          [vId, st.available, st.reserved]
        );
      }
      for (const [code, used] of savedCouponUsed) {
        await migrator.query(
          "UPDATE commerce.coupons SET global_used_count = $2 WHERE code = $1",
          [code, used]
        );
      }
      for (const [pId, rt] of savedProductRatings) {
        await migrator.query(
          "UPDATE commerce.products SET rating_avg = $2, rating_count = $3 WHERE id = $1",
          [pId, rt.avg, rt.count]
        );
      }
      const idemKeys = await redis.keys("idem:checkout:*");
      if (idemKeys.length > 0) await redis.del(...idemKeys);
      await clearRateLimits(redis);
      await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
    } finally {
      await ctx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  it("lists orders by tab, returns receipt with shippingCoordinates, blocks cross-customer IDOR, and restores stock on unpaid cancel only", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/store/orders" })).statusCode).toBe(401);

    const owner = await createCustomerWithAddress("owner");
    const other = await createCustomerWithAddress("other");

    const stockBefore = (
      await migrator.query<{ stock_available: number; stock_reserved: number }>(
        "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
        [varA1.id]
      )
    ).rows[0]!;
    const couponBefore = (
      await migrator.query<{ global_used_count: number }>(
        "SELECT global_used_count FROM commerce.coupons WHERE code = 'LOCAL50K'"
      )
    ).rows[0]!.global_used_count;

    const unpaidOrder = await placeOrder(owner, varA1.id, { couponCode: "LOCAL50K" });
    const paidOrder = await placeOrder(owner, varB1.id, { paymentChannel: "qris" });

    // Mark second order paid via sandbox simulate endpoint
    const sim = await ctx.app.inject({
      method: "POST",
      url: `/api/store/pay/${paidOrder.orderToken}/simulate`,
      headers: { cookie: owner.cookie },
    });
    expect(sim.statusCode).toBe(200);

    // Receipt check including snapshotted shippingCoordinates and integer IDR totals
    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/store/orders/${unpaidOrder.orderToken}`,
      headers: { cookie: owner.cookie },
    });
    expect(detail.statusCode).toBe(200);
    const detailBody = detail.json() as {
      orderToken: string;
      pricing: { discountAmountIdr: number; totalPaymentIdr: number; taxMode: string };
      shippingCoordinates: { lat: number; lng: number };
      items: Array<{ productId: string; quantity: number }>;
      timeline: unknown[];
    };
    expect(detailBody.pricing.discountAmountIdr).toBe(50000);
    expect(Number.isInteger(detailBody.pricing.totalPaymentIdr)).toBe(true);
    expect(detailBody.shippingCoordinates).toEqual({ lat: -6.8851, lng: 107.6135 });
    expect(detailBody.items).toHaveLength(1);
    expect(detailBody.timeline.length).toBeGreaterThanOrEqual(1);

    // Cross-customer Anti-IDOR on GET & CANCEL -> 404 (zero data leakage)
    expect(
      (await ctx.app.inject({
        method: "GET",
        url: `/api/store/orders/${unpaidOrder.orderToken}`,
        headers: { cookie: other.cookie },
      })).statusCode
    ).toBe(404);
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: `/api/store/orders/${unpaidOrder.orderToken}/cancel`,
        headers: { cookie: other.cookie },
        payload: { reason: "IDOR attempt" },
      })).statusCode
    ).toBe(404);

    // Manual cancel while unpaid -> restores stock & coupon quota atomically
    const cancelUnpaid = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${unpaidOrder.orderToken}/cancel`,
      headers: { cookie: owner.cookie },
      payload: { reason: "Changed mind before paying" },
    });
    expect(cancelUnpaid.statusCode).toBe(200);
    expect((cancelUnpaid.json() as { status: string }).status).toBe("cancelled");

    const stockAfter = (
      await migrator.query<{ stock_available: number; stock_reserved: number }>(
        "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
        [varA1.id]
      )
    ).rows[0]!;
    expect(stockAfter.stock_available).toBe(stockBefore.stock_available);
    expect(stockAfter.stock_reserved).toBe(stockBefore.stock_reserved);

    const couponAfter = (
      await migrator.query<{ global_used_count: number }>(
        "SELECT global_used_count FROM commerce.coupons WHERE code = 'LOCAL50K'"
      )
    ).rows[0]!.global_used_count;
    expect(couponAfter).toBe(couponBefore);

    // Cancelling already-paid order -> 409 Conflict
    const cancelPaid = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${paidOrder.orderToken}/cancel`,
      headers: { cookie: owner.cookie },
      payload: { reason: "Try cancel paid" },
    });
    expect(cancelPaid.statusCode).toBe(409);

    // Tabs: ongoing (paidOrder), cancelled (unpaidOrder), succeed (0)
    const ongoingList = (
      await ctx.app.inject({ method: "GET", url: "/api/store/orders?tab=ongoing", headers: { cookie: owner.cookie } })
    ).json() as { orders: Array<{ orderToken: string }> };
    const cancelledList = (
      await ctx.app.inject({ method: "GET", url: "/api/store/orders?tab=cancelled", headers: { cookie: owner.cookie } })
    ).json() as { orders: Array<{ orderToken: string }> };
    const allList = (
      await ctx.app.inject({ method: "GET", url: "/api/store/orders?tab=all", headers: { cookie: owner.cookie } })
    ).json() as { orders: Array<{ orderToken: string }> };

    expect(ongoingList.orders.map((o) => o.orderToken)).toEqual([paidOrder.orderToken]);
    expect(cancelledList.orders.map((o) => o.orderToken)).toEqual([unpaidOrder.orderToken]);
    expect(allList.orders).toHaveLength(2);
  });

  it("allows 5-star reviews only for verified delivered buyers (403 unverified, 409 duplicate, 422 bad rating)", async () => {
    const buyer = await createCustomerWithAddress("rev");
    const nonBuyer = await createCustomerWithAddress("nonrev");

    const order = await placeOrder(buyer, varA1.id);

    // Pending (not delivered) order -> 403 Forbidden
    const unverifiedPending = await ctx.app.inject({
      method: "POST",
      url: "/api/store/reviews",
      headers: { cookie: buyer.cookie },
      payload: { orderId: order.orderId, productId: prodA.id, rating: 5, comment: "Not delivered yet" },
    });
    expect(unverifiedPending.statusCode).toBe(403);

    // Mark order delivered via migrator (simulating fulfillment)
    await migrator.query(
      "UPDATE commerce.orders SET status = 'delivered', payment_status = 'paid', delivered_at = NOW() - INTERVAL '2 days' WHERE id = $1",
      [order.orderId]
    );

    // Unverified stranger -> 403 Forbidden
    const unverifiedStranger = await ctx.app.inject({
      method: "POST",
      url: "/api/store/reviews",
      headers: { cookie: nonBuyer.cookie },
      payload: { orderId: order.orderId, productId: prodA.id, rating: 5, comment: "Fake buyer review" },
    });
    expect(unverifiedStranger.statusCode).toBe(403);

    // Invalid rating -> 422
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/reviews",
        headers: { cookie: buyer.cookie },
        payload: { orderId: order.orderId, productId: prodA.id, rating: 6, comment: "Out of bounds" },
      })).statusCode
    ).toBe(422);

    const beforeCount = (
      await migrator.query<{ rating_count: number }>("SELECT rating_count FROM commerce.products WHERE id = $1", [prodA.id])
    ).rows[0]!.rating_count;

    // Valid verified buyer review -> 201
    const ok = await ctx.app.inject({
      method: "POST",
      url: "/api/store/reviews",
      headers: { cookie: buyer.cookie },
      payload: { orderId: order.orderId, productId: prodA.id, rating: 5, comment: "Fits true to EU 42!" },
    });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as { verified: boolean }).verified).toBe(true);

    const afterCount = (
      await migrator.query<{ rating_count: number }>("SELECT rating_count FROM commerce.products WHERE id = $1", [prodA.id])
    ).rows[0]!.rating_count;
    expect(afterCount).toBe(beforeCount + 1);

    // Duplicate review for same (orderId, productId) -> 409 Conflict
    const dup = await ctx.app.inject({
      method: "POST",
      url: "/api/store/reviews",
      headers: { cookie: buyer.cookie },
      payload: { orderId: order.orderId, productId: prodA.id, rating: 4, comment: "Duplicate attempt" },
    });
    expect(dup.statusCode).toBe(409);
  });

  it("enforces 7-day return/exchange window (Day-3 201 vs Day-8 422), magic-byte uploads, and Anti-IDOR", async () => {
    const buyer = await createCustomerWithAddress("ret");
    const stranger = await createCustomerWithAddress("retstranger");

    const day3Order = await placeOrder(buyer, varA1.id);
    const day8Order = await placeOrder(buyer, varB1.id);

    await migrator.query(
      "UPDATE commerce.orders SET status = 'delivered', payment_status = 'paid', delivered_at = NOW() - INTERVAL '3 days' WHERE id = $1",
      [day3Order.orderId]
    );
    await migrator.query(
      "UPDATE commerce.orders SET status = 'delivered', payment_status = 'paid', delivered_at = NOW() - INTERVAL '8 days' WHERE id = $1",
      [day8Order.orderId]
    );

    const day3ItemId = (
      await migrator.query<{ id: string }>("SELECT id FROM commerce.order_items WHERE order_id = $1", [day3Order.orderId])
    ).rows[0]!.id;
    const day8ItemId = (
      await migrator.query<{ id: string }>("SELECT id FROM commerce.order_items WHERE order_id = $1", [day8Order.orderId])
    ).rows[0]!.id;

    // Cross-customer Anti-IDOR -> 404
    const idor = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: stranger.cookie },
      payload: {
        orderId: day3Order.orderId,
        orderItemId: day3ItemId,
        requestType: "refund",
        reason: "Trying to file return for another buyer",
      },
    });
    expect(idor.statusCode).toBe(404);

    // Day-8 return -> 422 Unprocessable Entity
    const day8 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: day8Order.orderId,
        orderItemId: day8ItemId,
        requestType: "refund",
        reason: "Window already closed at day eight",
      },
    });
    expect(day8.statusCode).toBe(422);
    expect((day8.json() as { error: string }).error).toBe("RETURN_WINDOW_EXPIRED");

    // Spoofed HTML renamed to proof.jpg -> 415 Unsupported Media Type (zero files written)
    const spoofed = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: day3Order.orderId,
        orderItemId: day3ItemId,
        requestType: "size_exchange",
        requestedVariantId: varA2.id,
        reason: "Slightly snug, need one size larger",
        proofPhotos: [
          {
            filename: "proof.jpg",
            mimeType: "image/jpeg",
            dataBase64: Buffer.from("<html><script>alert(1)</script></html>").toString("base64"),
          },
        ],
      },
    });
    expect(spoofed.statusCode).toBe(415);

    // Path-traversal filename -> 400
    const traversal = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: day3Order.orderId,
        orderItemId: day3ItemId,
        requestType: "size_exchange",
        requestedVariantId: varA2.id,
        reason: "Slightly snug, need one size larger",
        proofPhotos: [
          { filename: "../../evil.png", mimeType: "image/png", dataBase64: VALID_PNG_B64 },
        ],
      },
    });
    expect(traversal.statusCode).toBe(400);

    // Valid Day-3 size_exchange with real PNG + JPEG magic bytes -> 201 Created
    const valid = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: day3Order.orderId,
        orderItemId: day3ItemId,
        requestType: "size_exchange",
        requestedVariantId: varA2.id,
        reason: "Slightly snug with thick socks, need EU swap",
        proofPhotos: [
          { filename: "unworn-sole.png", mimeType: "image/png", dataBase64: VALID_PNG_B64 },
          { filename: "original-box.jpg", mimeType: "image/jpeg", dataBase64: VALID_JPEG_B64 },
        ],
      },
    });
    expect(valid.statusCode).toBe(201);
    const retBody = valid.json() as { requestCode: string; proofPhotos: string[]; status: string };
    expect(retBody.requestCode).toMatch(/^RET-[A-Z0-9]{6}$/);
    expect(retBody.status).toBe("requested");
    expect(retBody.proofPhotos).toHaveLength(2);
    for (const key of retBody.proofPhotos) {
      expect(key).not.toContain("unworn-sole");
      expect(key).not.toContain("original-box");
      const fullPath = path.join(TEST_UPLOAD_DIR, key);
      expect(fs.existsSync(fullPath)).toBe(true);
    }

    // Duplicate active request on same order item -> 409
    const dup = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: day3Order.orderId,
        orderItemId: day3ItemId,
        requestType: "refund",
        reason: "Duplicate return submission attempt",
      },
    });
    expect(dup.statusCode).toBe(409);
  });

  it("serves public Help FAQs with filtering and isolates customer-scoped support tickets", async () => {
    const publicFaq = await ctx.app.inject({
      method: "GET",
      url: "/api/store/help/faqs?category=returns_exchanges",
    });
    expect(publicFaq.statusCode).toBe(200);
    const faqBody = publicFaq.json() as {
      faqs: Array<{ category: string; question: string }>;
      supportHoursWib: string;
    };
    expect(faqBody.faqs.length).toBeGreaterThanOrEqual(1);
    expect(faqBody.faqs.every((f) => f.category === "returns_exchanges")).toBe(true);
    expect(faqBody.supportHoursWib).toContain("WIB");

    // Ticket endpoints require auth
    expect((await ctx.app.inject({ method: "GET", url: "/api/store/help/tickets" })).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/help/tickets",
        payload: { category: "sizing", subject: "Need help", message: "Checking EU 42 fit guidance for Compass" },
      })).statusCode
    ).toBe(401);

    const userA = await createCustomerWithAddress("hlpA");
    const userB = await createCustomerWithAddress("hlpB");

    // Validation error
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/help/tickets",
        headers: { cookie: userA.cookie },
        payload: { category: "sizing", subject: "Hi", message: "Too short" },
      })).statusCode
    ).toBe(422);

    const created = await ctx.app.inject({
      method: "POST",
      url: "/api/store/help/tickets",
      headers: { cookie: userA.cookie },
      payload: {
        category: "sizing",
        subject: "Insole measurement for EU 42",
        message: "Could you confirm whether EU 42 measures 27.5 cm insole length?",
      },
    });
    expect(created.statusCode).toBe(201);
    const ticket = created.json() as { ticketCode: string; status: string };
    expect(ticket.ticketCode).toMatch(/^TKT-[A-Z0-9]{6}$/);
    expect(ticket.status).toBe("open");

    const listA = (
      await ctx.app.inject({ method: "GET", url: "/api/store/help/tickets", headers: { cookie: userA.cookie } })
    ).json() as { tickets: Array<{ ticketCode: string }> };
    const listB = (
      await ctx.app.inject({ method: "GET", url: "/api/store/help/tickets", headers: { cookie: userB.cookie } })
    ).json() as { tickets: Array<{ ticketCode: string }> };

    expect(listA.tickets.map((t) => t.ticketCode)).toEqual([ticket.ticketCode]);
    expect(listB.tickets).toHaveLength(0);
  });

  it("escapes SQL LIKE wildcards in customer order search", async () => {
    const shopper = await createCustomerWithAddress("likeesc");
    await placeOrder(shopper, varA1.id, { paymentChannel: "qris" });

    const wildRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?q=%25",
      headers: { cookie: shopper.cookie },
    });
    expect(wildRes.statusCode).toBe(200);
    expect((wildRes.json() as { orders: unknown[] }).orders).toHaveLength(0);
  });
});
