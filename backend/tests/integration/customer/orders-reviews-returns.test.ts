import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { SEED_ACTIVE_FLASH_SALE, SEED_COURIERS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import sharp from "sharp";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeBlindIndex,
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtp,
  loadTestEnv as loadSharedTestEnv,
  REPO_ROOT,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-returns-uploads-${Date.now()}`);

let VALID_PNG_B64 = "";
let VALID_JPEG_B64 = "";

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractCookieValue = (header: string | string[] | undefined, prefix = "aus_cust."): string =>
  extractCookiePair(header, prefix);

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

  const flashIds = new Set(SEED_ACTIVE_FLASH_SALE.targetProductIds);
  const localProducts = SEED_PRODUCTS.filter((p) => p.brandOrigin === "local" && !flashIds.has(p.id));
  const prodA = localProducts[0]!; // local product (supports LOCAL50K)
  const varA1 = prodA.variants.find((v) => v.sizeEu === 42) ?? prodA.variants[0]!;
  const varA2 = prodA.variants.find((v) => v.id !== varA1.id) ?? prodA.variants[1]!;
  const prodB = localProducts[1]!; // second local product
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
        fullName: `OrderUser ${tag.replace(/[^A-Za-z]/g, "") || "Buyer"}`,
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
        recipientName: `OrderUser ${tag.replace(/[^A-Za-z]/g, "") || "Buyer"}`,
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
    VALID_PNG_B64 = (
      await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 100, g: 120, b: 200, alpha: 1 } } })
        .png()
        .toBuffer()
    ).toString("base64");
    VALID_JPEG_B64 = (
      await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 185, g: 28, b: 46 } } })
        .jpeg()
        .toBuffer()
    ).toString("base64");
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

  it("Wave 4 / v1.4.0 W1 (#3): persists cart notes into order, paginates order history, cancels atomically once WITHOUT restoring items to cart", async () => {
    const shopper = await createCustomerWithAddress("w4shop");
    const intruder = await createCustomerWithAddress("w4intr");

    // 1. Cart notes persist via PUT /api/store/cart/notes and return in GET /api/store/cart
    const putNotes = await ctx.app.inject({
      method: "PUT",
      url: "/api/store/cart/notes",
      headers: { cookie: shopper.cookie },
      payload: { notes: "Double box + leave with lobby security" },
    });
    expect(putNotes.statusCode).toBe(200);
    expect((putNotes.json() as { cartNotes: string }).cartNotes).toBe(
      "Double box + leave with lobby security"
    );

    const addCart1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: shopper.cookie },
      payload: { variantId: varA1.id, quantity: 2 },
    });
    expect(addCart1.statusCode).toBe(201);

    const cartBefore = await ctx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: shopper.cookie },
    });
    expect(cartBefore.statusCode).toBe(200);
    const cartBeforeJson = cartBefore.json() as {
      cartNotes: string;
      items: Array<{ productPath?: string }>;
    };
    expect(cartBeforeJson.cartNotes).toBe("Double box + leave with lobby security");
    expect(cartBeforeJson.items[0]?.productPath).toMatch(/^\/(local|imported)\/.+-\d+-\d+$/);

    // 2. Checkout carries cartNotes into order_notes and clears users.cart_notes
    const co1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: shopper.cookie,
        "idempotency-key": `idem-w4-1-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: shopper.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: "gopay",
      },
    });
    expect(co1.statusCode).toBe(201);
    const ord1 = co1.json() as { orderId: string; orderToken: string; orderNotes: string | null };
    expect(ord1.orderNotes).toBe("Double box + leave with lobby security");

    const cartAfterCo = await ctx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: shopper.cookie },
    });
    expect((cartAfterCo.json() as { cartNotes: string; items: unknown[] }).cartNotes).toBe("");
    expect((cartAfterCo.json() as { items: unknown[] }).items).toHaveLength(0);

    // Place 2 more orders for pagination verification (total 3 orders)
    const ord2 = await placeOrder(shopper, varA2.id);
    const ord3 = await placeOrder(shopper, varB1.id);

    const page1Res = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?page=1&pageSize=2",
      headers: { cookie: shopper.cookie },
    });
    const page2Res = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?page=2&pageSize=2",
      headers: { cookie: shopper.cookie },
    });
    expect(page1Res.statusCode).toBe(200);
    expect(page2Res.statusCode).toBe(200);
    const p1 = page1Res.json() as {
      orders: Array<{ orderToken: string }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };
    const p2 = page2Res.json() as {
      orders: Array<{ orderToken: string }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(p1.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    expect(p2.pagination).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(p1.orders).toHaveLength(2);
    expect(p2.orders).toHaveLength(1);
    const p1Tokens = new Set(p1.orders.map((o) => o.orderToken));
    expect(p1Tokens.has(p2.orders[0]!.orderToken)).toBe(false);
    expect(new Set([ord1.orderToken, ord2.orderToken, ord3.orderToken]).size).toBe(3);

    // 3. Anti-IDOR: intruder cannot cancel shopper's order
    const idorCancel = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${ord1.orderToken}/cancel`,
      headers: { cookie: intruder.cookie },
      payload: { reason: "Unauthorized cancel" },
    });
    expect(idorCancel.statusCode).toBe(404);

    // 4. Concurrent repeat cancel on ord1 -> EXACTLY one 200 and one 409, NO cart restoration
    const [cA, cB] = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: `/api/store/orders/${ord1.orderToken}/cancel`,
        headers: { cookie: shopper.cookie },
        payload: { reason: "Race cancel A" },
      }),
      ctx.app.inject({
        method: "POST",
        url: `/api/store/orders/${ord1.orderToken}/cancel`,
        headers: { cookie: shopper.cookie },
        payload: { reason: "Race cancel B" },
      }),
    ]);
    const codes = [cA.statusCode, cB.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    const winner = cA.statusCode === 200 ? cA : cB;
    const winBody = winner.json() as {
      status: string;
      cancelledAt?: string;
      restoredToCart?: unknown;
    };
    expect(winBody.status).toBe("cancelled");
    expect(winBody.cancelledAt).toBeTruthy();
    expect(winBody.restoredToCart).toBeUndefined();

    // Verify cart remains EMPTY and cartNotes was NOT restored
    const cartAfterCancel = (
      await ctx.app.inject({
        method: "GET",
        url: "/api/store/cart",
        headers: { cookie: shopper.cookie },
      })
    ).json() as {
      cartNotes: string;
      items: Array<{ variantId: string; quantity: number }>;
    };
    expect(cartAfterCancel.cartNotes).toBe("");
    expect(cartAfterCancel.items).toHaveLength(0);

    // 5. Repeat cancel after completion still returns 409
    const repeatCancel = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${ord1.orderToken}/cancel`,
      headers: { cookie: shopper.cookie },
      payload: { reason: "Third cancel attempt" },
    });
    expect(repeatCancel.statusCode).toBe(409);

    // 6. Existing cart item stays untouched when cancelling another unpaid order
    const addExisting = await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: shopper.cookie },
      payload: { variantId: varA2.id, quantity: 1 },
    });
    expect(addExisting.statusCode).toBe(201);
    const cancelOrd2 = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${ord2.orderToken}/cancel`,
      headers: { cookie: shopper.cookie },
    });
    expect(cancelOrd2.statusCode).toBe(200);
    const cartAfterOrd2 = (
      await ctx.app.inject({
        method: "GET",
        url: "/api/store/cart",
        headers: { cookie: shopper.cookie },
      })
    ).json() as { items: Array<{ variantId: string; quantity: number }> };
    expect(cartAfterOrd2.items).toHaveLength(1);
    expect(cartAfterOrd2.items.find((i) => i.variantId === varA2.id)?.quantity).toBe(1);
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
      expect(key).toMatch(/\.webp$/);
      const fullPath = path.join(TEST_UPLOAD_DIR, key);
      expect(fs.existsSync(fullPath)).toBe(true);
      const raw = fs.readFileSync(fullPath);
      expect(raw.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(raw.subarray(8, 12).toString("ascii")).toBe("WEBP");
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

  it("persists per-item cart notes into order items, restores them on cancel, validates paymentMethod, filters orders by shoe name, and returns compareAtPriceIdr (v1.3.0 W3)", async () => {
    const owner = await createCustomerWithAddress("w3own");
    const other = await createCustomerWithAddress("w3oth");

    // 1. Catalog exposes compareAtPriceIdr (non-null on flash-sale product, null on un-discounted local product if none)
    const catRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/catalog?pageSize=48",
    });
    expect(catRes.statusCode).toBe(200);
    const catItems = (catRes.json() as { items: Array<{ id: string; compareAtPriceIdr: number | null }> }).items;
    const af1 = catItems.find((p) => p.id === "prd_nke_Af1LwWh7K3m9PqR2");
    expect(af1?.compareAtPriceIdr).toBe(1649000);

    // 2. Add item + persist per-product note (>200 chars allowed up to 300)
    const longNote = "Double box please — leave with lobby security and include extra white flat laces.";
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: owner.cookie },
        payload: { variantId: varA1.id, quantity: 1 },
      })).statusCode
    ).toBe(201);

    const patchNote = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/cart/items/${varA1.id}`,
      headers: { cookie: owner.cookie },
      payload: { itemNote: longNote },
    });
    expect(patchNote.statusCode).toBe(200);
    expect((patchNote.json() as { itemNote: string }).itemNote).toBe(longNote);

    // Anti-IDOR: another customer cannot mutate owner's cart item note
    const idorPatch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/cart/items/${varA1.id}`,
      headers: { cookie: other.cookie },
      payload: { itemNote: "Hijacked note" },
    });
    expect(idorPatch.statusCode).toBe(404);

    // 3. Invalid paymentMethod rejected (422) & mismatched method/channel rejected (422)
    const badMethod = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: owner.cookie,
        "idempotency-key": `idem-w3-bad-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: owner.addressId,
        courierServiceId: jneRegTierId,
        paymentMethod: "crypto_wallet",
      },
    });
    expect(badMethod.statusCode).toBe(422);

    const mismatchMethod = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: owner.cookie,
        "idempotency-key": `idem-w3-mis-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: owner.addressId,
        courierServiceId: jneRegTierId,
        paymentMethod: "qris",
        paymentChannel: "va_bca",
      },
    });
    expect(mismatchMethod.statusCode).toBe(422);

    // 4. Valid paymentMethod 'card' persists on order & carries per-item note
    const coRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: owner.cookie,
        "idempotency-key": `idem-w3-ok-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: owner.addressId,
        courierServiceId: jneRegTierId,
        paymentMethod: "card",
      },
    });
    expect(coRes.statusCode).toBe(201);
    const created = coRes.json() as {
      orderToken: string;
      paymentMethod: string;
      paymentChannel: string;
    };
    expect(created.paymentMethod).toBe("card");
    expect(created.paymentChannel).toBe("card");

    // Owner confirmation detail includes paymentMethod & per-item note
    const detailRes = await ctx.app.inject({
      method: "GET",
      url: `/api/store/orders/${created.orderToken}`,
      headers: { cookie: owner.cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      paymentMethod: string;
      items: Array<{ itemNote: string; productName: string }>;
    };
    expect(detail.paymentMethod).toBe("card");
    expect(detail.items[0]?.itemNote).toBe(longNote);

    // Anti-IDOR: another customer cannot read confirmation detail
    expect(
      (await ctx.app.inject({
        method: "GET",
        url: `/api/store/orders/${created.orderToken}`,
        headers: { cookie: other.cookie },
      })).statusCode
    ).toBe(404);

    // 5. Shoe-name search filters orders (case-insensitive) & resets pagination cleanly
    const searchHit = await ctx.app.inject({
      method: "GET",
      url: `/api/store/orders?q=${encodeURIComponent(prodA.name.slice(0, 8).toLowerCase())}&page=99`,
      headers: { cookie: owner.cookie },
    });
    expect(searchHit.statusCode).toBe(200);
    const hitBody = searchHit.json() as {
      orders: Array<{ orderToken: string }>;
      pagination: { page: number; total: number };
    };
    expect(hitBody.orders.some((o) => o.orderToken === created.orderToken)).toBe(true);
    expect(hitBody.pagination.page).toBe(1);

    const searchMiss = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?q=NoSuchSneakerModelXYZ",
      headers: { cookie: owner.cookie },
    });
    expect(searchMiss.statusCode).toBe(200);
    expect((searchMiss.json() as { orders: unknown[] }).orders).toHaveLength(0);

    // 6. Unpaid cancel does NOT restore items or notes back to cart (v1.4.0 W1 #3)
    const cancelRes = await ctx.app.inject({
      method: "POST",
      url: `/api/store/orders/${created.orderToken}/cancel`,
      headers: { cookie: owner.cookie },
      payload: { reason: "Testing cancel without cart restore" },
    });
    expect(cancelRes.statusCode).toBe(200);

    const cartAfter = await ctx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: owner.cookie },
    });
    expect(cartAfter.statusCode).toBe(200);
    const afterItems = (cartAfter.json() as { items: Array<{ variantId: string; itemNote: string }> }).items;
    expect(afterItems).toHaveLength(0);
  });

  it("exposes public active promo codes on GET /api/store/coupons without internal usage fields and excludes delivered orders with active returns from On-Going (v1.4.0 W1 #4, #21)", async () => {
    const cpnRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/coupons",
    });
    expect(cpnRes.statusCode).toBe(200);
    const cpnBody = cpnRes.json() as { coupons: Array<Record<string, unknown>> };
    expect(cpnBody.coupons.length).toBeGreaterThanOrEqual(1);
    for (const c of cpnBody.coupons) {
      expect(typeof c.code).toBe("string");
      expect(typeof c.termsSummary).toBe("string");
      expect(Number.isInteger(c.minOrderIdr)).toBe(true);
      expect(c).not.toHaveProperty("globalUsedCount");
      expect(c).not.toHaveProperty("globalUsageLimit");
      expect(c).not.toHaveProperty("userId");
    }

    const buyer = await createCustomerWithAddress("w1ong");
    const deliveredOrd = await placeOrder(buyer, varA1.id);
    await migrator.query(
      "UPDATE commerce.orders SET status = 'delivered', payment_status = 'paid', delivered_at = NOW() - INTERVAL '1 day' WHERE id = $1",
      [deliveredOrd.orderId]
    );
    const itemId = (
      await migrator.query<{ id: string }>("SELECT id FROM commerce.order_items WHERE order_id = $1", [deliveredOrd.orderId])
    ).rows[0]!.id;

    // Even with an active return request, delivered order MUST NOT appear in tab=ongoing
    const retRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/returns",
      headers: { cookie: buyer.cookie },
      payload: {
        orderId: deliveredOrd.orderId,
        orderItemId: itemId,
        requestType: "refund",
        reason: "Testing delivered exclusion from ongoing tab",
      },
    });
    expect(retRes.statusCode).toBe(201);

    const ongoingRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?tab=ongoing",
      headers: { cookie: buyer.cookie },
    });
    expect(ongoingRes.statusCode).toBe(200);
    const ongoingOrders = (ongoingRes.json() as { orders: Array<{ orderToken: string; status: string }> }).orders;
    expect(ongoingOrders.some((o) => o.orderToken === deliveredOrd.orderToken)).toBe(false);
    expect(ongoingOrders.every((o) => o.status !== "delivered")).toBe(true);

    const succeedRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/orders?tab=succeed",
      headers: { cookie: buyer.cookie },
    });
    expect(succeedRes.statusCode).toBe(200);
    const succeedOrders = (succeedRes.json() as { orders: Array<{ orderToken: string }> }).orders;
    expect(succeedOrders.some((o) => o.orderToken === deliveredOrd.orderToken)).toBe(true);
  });
});
