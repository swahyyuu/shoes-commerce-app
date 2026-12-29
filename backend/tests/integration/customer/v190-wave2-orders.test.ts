import { SEED_ACTIVE_FLASH_SALE, SEED_COURIERS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STAFF_SESSION_COOKIE_BASE } from "../../../src/admin-dev/auth-realm.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { computeTotpAtStep, TOTP_PERIOD_SECONDS } from "../../../src/admin-dev/totp.js";
import {
  computeBlindIndex,
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const DUMMY_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF_PW = "AdmLocal!Pass2026"; // gitleaks:allow

async function loginStaff(
  opsApp: AdminDevAppInstance,
  email: string,
  password: string,
  stepOffset: number
): Promise<string> {
  const step = Math.floor(Date.now() / (TOTP_PERIOD_SECONDS * 1000)) + stepOffset;
  const code = computeTotpAtStep(DUMMY_TOTP_BASE32, step);
  const res = await opsApp.app.inject({
    method: "POST",
    url: "/api/ops/auth/login",
    payload: { email, password, code },
  });
  expect(res.statusCode).toBe(200);
  const cookie = extractCookiePair(res.headers["set-cookie"], STAFF_SESSION_COOKIE_BASE);
  if (!cookie) throw new Error(`Missing staff cookie for ${email}`);
  return cookie;
}

describe("v1.9.0 Wave 2: Customer Order History & Tracking redesign backend", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let custCtx: CustomerAppInstance;
  let opsCtx: AdminDevAppInstance;
  let staffCookie = "";

  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];
  const createdOrderIds: string[] = [];
  const savedVariantStock = new Map<string, { available: number; reserved: number }>();

  const flashIds = new Set(SEED_ACTIVE_FLASH_SALE.targetProductIds);
  const nonFlashProducts = SEED_PRODUCTS.filter((p) => !flashIds.has(p.id));
  const prodA = nonFlashProducts[0]!;
  const varA = prodA.variants[0]!;
  const prodB = nonFlashProducts[1]!;
  const varB = prodB.variants[0]!;
  const jneRegTierId = SEED_COURIERS[0]!.serviceTiers[0]!.id;

  async function createCustomerWithAddress(tag: string) {
    const email = `v190w2_${tag}_${Date.now()}_${Math.floor(Math.random() * 999)}@aus.local`;
    const phone = `0816${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    createdEmails.push(email);

    const reg = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: `Buyer ${tag.replace(/[^A-Za-z]/g, "") || "Test"}`,
        email,
        phone,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const { userId, challengeId } = reg.json<{ userId: string; challengeId: string }>();
    createdUserIds.push(userId);

    const otp = await fetchLatestMailpitOtp(email);
    const ver = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: otp },
    });
    expect(ver.statusCode).toBe(200);
    const cookie = extractCookiePair(ver.headers["set-cookie"], "aus_cust.");

    const addrRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie },
      payload: {
        label: "Home",
        recipientName: `Recipient ${tag.replace(/[^A-Za-z]/g, "") || "Test"}`,
        recipientPhone: phone,
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Mampang Prapatan",
        postalCode: "12730",
        streetAddress: "Jl. Kemang Raya No. 42, Jakarta Selatan",
        latitude: -6.2607,
        longitude: 106.8133,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);
    return {
      userId,
      email,
      phone,
      cookie,
      addressId: addrRes.json<{ id: string }>().id,
    };
  }

  async function placeOrder(
    buyer: { cookie: string; addressId: string },
    variantIds: string[],
    paymentChannel = "va_bca"
  ) {
    for (const vId of variantIds) {
      const add = await custCtx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyer.cookie },
        payload: { variantId: vId, quantity: 1 },
      });
      expect(add.statusCode).toBe(201);
    }

    const co = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: buyer.cookie,
        "idempotency-key": `idem-w2-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel,
      },
    });
    expect(co.statusCode).toBe(201);
    const body = co.json<{ orderId: string; orderToken: string; lookupCode: string }>();
    createdOrderIds.push(body.orderId);
    return body;
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = 'staff1@aus.local'"
    );

    custCtx = await buildCustomerApp({ env });
    opsCtx = await buildAdminDevApp({ env });
    await Promise.all([custCtx.app.ready(), opsCtx.app.ready()]);
    staffCookie = await loginStaff(opsCtx, "staff1@aus.local", STAFF_PW, 0);

    for (const vId of [varA.id, varB.id]) {
      const r = await migrator.query<{ stock_available: number; stock_reserved: number }>(
        "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
        [vId]
      );
      savedVariantStock.set(vId, {
        available: r.rows[0]!.stock_available,
        reserved: r.rows[0]!.stock_reserved,
      });
    }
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
        await migrator.query(
          "DELETE FROM commerce.notifications WHERE recipient_type = 'customer' AND recipient_id = ANY($1::text[])",
          [ids]
        );
        await migrator.query(
          "DELETE FROM commerce.return_exchange_requests WHERE user_id = ANY($1::text[])",
          [ids]
        );
        await migrator.query(
          `DELETE FROM commerce.order_items WHERE order_id IN (
             SELECT id FROM commerce.orders WHERE user_id = ANY($1::text[])
           )`,
          [ids]
        );
        await migrator.query("DELETE FROM commerce.orders WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query(
          "DELETE FROM commerce.customer_addresses WHERE user_id = ANY($1::text[])",
          [ids]
        );
        await migrator.query(
          "DELETE FROM auth_customer.otp_challenges WHERE user_id = ANY($1::text[])",
          [ids]
        );
        await migrator.query(
          "DELETE FROM auth_customer.sessions WHERE user_id = ANY($1::text[])",
          [ids]
        );
        await migrator.query("DELETE FROM auth_customer.users WHERE id = ANY($1::text[])", [ids]);
      }
      for (const [vId, st] of savedVariantStock) {
        await migrator.query(
          "UPDATE commerce.product_variants SET stock_available = $2, stock_reserved = $3 WHERE id = $1",
          [vId, st.available, st.reserved]
        );
      }
      const idemKeys = await redis.keys("idem:checkout:*");
      if (idemKeys.length > 0) await redis.del(...idemKeys);
      await clearRateLimits(redis);
    } finally {
      await custCtx?.close();
      await opsCtx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  it("keeps migrations idempotent across repeated runs", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(23);
    expect(second.length).toBe(first.length);
  });

  it("filters owner-scoped order list by status tabs w/ exact tabCounts, paymentMethod, dateRange, LIKE-safe search, pagination, and multi-item collage thumb", async () => {
    const owner = await createCustomerWithAddress("list");

    const ordPending = await placeOrder(owner, [varA.id], "va_bca");
    const ordOngoing = await placeOrder(owner, [varA.id, varB.id], "qris");
    const ordCompleted = await placeOrder(owner, [varB.id], "gopay");
    const ordRefunded = await placeOrder(owner, [varA.id], "va_bni");

    // Set realistic statuses & ages
    await migrator.query(
      "UPDATE commerce.orders SET status = 'shipped', payment_status = 'paid', paid_at = NOW() - INTERVAL '2 hours', awb_tracking_number = 'JNE1234567890' WHERE id = $1",
      [ordOngoing.orderId]
    );
    await migrator.query(
      "UPDATE commerce.orders SET status = 'delivered', payment_status = 'paid', paid_at = NOW() - INTERVAL '40 days', delivered_at = NOW() - INTERVAL '37 days', created_at = NOW() - INTERVAL '40 days' WHERE id = $1",
      [ordCompleted.orderId]
    );
    await migrator.query(
      "UPDATE commerce.orders SET status = 'refunded', payment_status = 'refunded', created_at = NOW() - INTERVAL '220 days', updated_at = NOW() - INTERVAL '215 days' WHERE id = $1",
      [ordRefunded.orderId]
    );

    const allRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/orders?tab=all&page=1&pageSize=2",
      headers: { cookie: owner.cookie },
    });
    expect(allRes.statusCode).toBe(200);
    const allBody = allRes.json<{
      orders: Array<{
        orderCode: string;
        statusLabel: string;
        secondaryItemThumb: string | null;
        cancelAllowed: boolean;
        totalIdr: number;
        latestTrackingEvent: { title: string; detail: string; at: string } | null;
      }>;
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
      tabCounts: {
        all: number;
        ongoing: number;
        awaiting_payment: number;
        completed: number;
        cancelled: number;
      };
    }>();

    expect(allBody.total).toBe(4);
    expect(allBody.totalPages).toBe(2);
    expect(allBody.orders).toHaveLength(2);
    expect(allBody.tabCounts).toEqual({
      all: 4,
      ongoing: 1,
      awaiting_payment: 1,
      completed: 1,
      cancelled: 1,
    });

    const pendingCard = allBody.orders.find((o) => o.orderCode === ordPending.lookupCode)!;
    const ongoingCard = allBody.orders.find((o) => o.orderCode === ordOngoing.lookupCode)!;
    expect(pendingCard.cancelAllowed).toBe(true);
    expect(ongoingCard.cancelAllowed).toBe(false);
    expect(ongoingCard.secondaryItemThumb).toBeTruthy();
    expect(ongoingCard.statusLabel).toMatch(/In Transit|Shipping/i);
    expect(ongoingCard.statusLabel).not.toMatch(/Shipped/i);
    expect(ongoingCard.latestTrackingEvent?.title).not.toMatch(/Shipped/i);
    expect(Number.isInteger(ongoingCard.totalIdr)).toBe(true);

    // Individual tab filtering
    const awaitingTab = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?tab=awaiting_payment",
        headers: { cookie: owner.cookie },
      })
    ).json<{ orders: Array<{ orderCode: string }> }>();
    expect(awaitingTab.orders.map((o) => o.orderCode)).toEqual([ordPending.lookupCode]);

    const ongoingTab = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?tab=ongoing",
        headers: { cookie: owner.cookie },
      })
    ).json<{ orders: Array<{ orderCode: string }> }>();
    expect(ongoingTab.orders.map((o) => o.orderCode)).toEqual([ordOngoing.lookupCode]);

    const completedTab = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?tab=completed",
        headers: { cookie: owner.cookie },
      })
    ).json<{ orders: Array<{ orderCode: string }> }>();
    expect(completedTab.orders.map((o) => o.orderCode)).toEqual([ordCompleted.lookupCode]);

    const cancelledTab = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?tab=cancelled",
        headers: { cookie: owner.cookie },
      })
    ).json<{ orders: Array<{ orderCode: string }> }>();
    expect(cancelledTab.orders.map((o) => o.orderCode)).toEqual([ordRefunded.lookupCode]);

    // Payment method filter (bank_transfer matches va_bca + va_bni)
    const bankRes = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?paymentMethod=bank_transfer",
        headers: { cookie: owner.cookie },
      })
    ).json<{ total: number }>();
    expect(bankRes.total).toBe(2);

    // Date range filter
    const d30 = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?dateRange=30d",
        headers: { cookie: owner.cookie },
      })
    ).json<{ total: number }>();
    expect(d30.total).toBe(2);

    const d6m = (
      await custCtx.app.inject({
        method: "GET",
        url: "/api/store/orders?dateRange=6m",
        headers: { cookie: owner.cookie },
      })
    ).json<{ total: number }>();
    expect(d6m.total).toBe(3);

    // Brand search works; LIKE wildcards (% / _) and SQL injection return 0 matches safely
    const brandRes = (
      await custCtx.app.inject({
        method: "GET",
        url: `/api/store/orders?q=${encodeURIComponent(prodB.brand)}`,
        headers: { cookie: owner.cookie },
      })
    ).json<{ total: number }>();
    expect(brandRes.total).toBe(2);

    for (const evil of ["%", "_", "' OR '1'='1", "AUS-%"]) {
      const evilRes = await custCtx.app.inject({
        method: "GET",
        url: `/api/store/orders?q=${encodeURIComponent(evil)}`,
        headers: { cookie: owner.cookie },
      });
      expect(evilRes.statusCode).toBe(200);
      expect(evilRes.json<{ total: number }>().total).toBe(0);
    }
  });

  it("blocks cross-user IDOR on detail/invoice/cancel by orderCode and strips all admin/audit/PII secrets from customer responses", async () => {
    const owner = await createCustomerWithAddress("idorA");
    const stranger = await createCustomerWithAddress("idorB");
    const ord = await placeOrder(owner, [varA.id], "qris");

    // Seed an admin-only return review note to verify it never leaks to customer detail
    const itemRes = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.order_items WHERE order_id = $1 LIMIT 1",
      [ord.orderId]
    );
    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, order_id, order_item_id, user_id, request_type, reason, status, review_notes
       ) VALUES ($1,$2,$3,$4,$5,'refund','Test reason for return check','requested','SECRET_STAFF_TRIAGE_NOTE')`,
      [`ret_w2_${generateNonSequentialId(16)}`, `RET-W2${String(Math.floor(100 + Math.random() * 899))}`, ord.orderId, itemRes.rows[0]!.id, owner.userId]
    );

    // Owner detail by lookupCode works and contains zero forbidden fields
    const okDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/orders/${ord.lookupCode}`,
      headers: { cookie: owner.cookie },
    });
    expect(okDetail.statusCode).toBe(200);
    const rawDetail = okDetail.body;
    expect(rawDetail).not.toContain("SECRET_STAFF_TRIAGE_NOTE");
    expect(rawDetail).not.toContain("reviewNotes");
    expect(rawDetail).not.toContain("idempotencyKey");
    expect(rawDetail).not.toContain("evidenceChecklist");
    expect(rawDetail).not.toContain("auditLogs");

    // Safe owner invoice download
    const inv = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/orders/${ord.lookupCode}/invoice`,
      headers: { cookie: owner.cookie },
    });
    expect(inv.statusCode).toBe(200);
    expect(inv.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(inv.headers["content-disposition"])).toContain("attachment;");
    expect(String(inv.headers["content-disposition"])).toContain(ord.lookupCode);
    expect(inv.body).toContain(ord.lookupCode);
    expect(inv.body).not.toContain("<script");
    expect(inv.body).not.toContain(owner.email);
    expect(inv.body).not.toContain(owner.phone);

    // Cross-user IDOR on orderCode & orderToken across detail, invoice, cancel
    for (const ref of [ord.lookupCode, ord.orderToken]) {
      expect(
        (
          await custCtx.app.inject({
            method: "GET",
            url: `/api/store/orders/${ref}`,
            headers: { cookie: stranger.cookie },
          })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await custCtx.app.inject({
            method: "GET",
            url: `/api/store/orders/${ref}/invoice`,
            headers: { cookie: stranger.cookie },
          })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await custCtx.app.inject({
            method: "POST",
            url: `/api/store/orders/${ref}/cancel`,
            headers: { cookie: stranger.cookie },
            payload: { reason: "Unauthorized" },
          })
        ).statusCode
      ).toBe(404);
    }
  });

  it("syncs Admin order transitions and AWB issuance directly to customer progress, newest-first timeline, and courier info without 'Shipped' wording", async () => {
    const buyer = await createCustomerWithAddress("sync");
    const ord = await placeOrder(buyer, [varA.id], "va_bca");

    const transition = async (targetStatus: string, extra?: Record<string, unknown>) => {
      const res = await opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/orders/${ord.orderToken}/status`,
        headers: {
          cookie: staffCookie,
          "x-typed-confirmation-token": ord.lookupCode,
        },
        payload: { targetStatus, ...extra },
      });
      expect(res.statusCode).toBe(200);
    };

    await transition("paid");
    await transition("packing");
    await transition("shipped", { trackingNumber: "AJ-482931293" });

    const detail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/orders/${ord.lookupCode}`,
      headers: { cookie: buyer.cookie },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<{
      orderCode: string;
      status: string;
      statusLabel: string;
      cancelAllowed: boolean;
      cancelReasonDisabled: string | null;
      courier: {
        name: string;
        awbCode: string | null;
        trackingUrl: string | null;
        estArrival: string | null;
      };
      stepTimestamps: {
        pending_payment: string | null;
        awaiting_packing: string | null;
        packing: string | null;
        shipping: string | null;
        delivered: string | null;
      };
      timeline: Array<{ title: string; detail: string; at: string }>;
    }>();

    expect(body.orderCode).toBe(ord.lookupCode);
    expect(body.status).toBe("shipped");
    expect(body.statusLabel).toMatch(/In Transit|Shipping/i);
    expect(body.statusLabel).not.toMatch(/Shipped/i);
    expect(body.cancelAllowed).toBe(false);
    expect(body.cancelReasonDisabled).toBeTruthy();
    expect(body.courier.awbCode).toBe("AJ-482931293");
    expect(body.courier.trackingUrl).toContain("AJ-482931293");
    expect(body.courier.estArrival).toBeTruthy();
    expect(body.stepTimestamps.pending_payment).toBeTruthy();
    expect(body.stepTimestamps.awaiting_packing).toBeTruthy();
    expect(body.stepTimestamps.packing).toBeTruthy();
    expect(body.stepTimestamps.shipping).toBeTruthy();
    expect(body.stepTimestamps.delivered).toBeNull();

    // Newest-first order and zero raw "Shipped" copy in customer timeline
    expect(body.timeline.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < body.timeline.length; i++) {
      expect(Date.parse(body.timeline[i - 1]!.at)).toBeGreaterThanOrEqual(
        Date.parse(body.timeline[i]!.at)
      );
    }
    const timelineText = JSON.stringify(body.timeline);
    expect(timelineText).toContain("AJ-482931293");
    expect(timelineText).not.toMatch(/\bShipped\b/i);
  });

  it("enforces server-side cancel window strictly by orderCode: 200 inside window, 409 after paid, 422 after window expires", async () => {
    const buyer = await createCustomerWithAddress("cancel");
    const validOrd = await placeOrder(buyer, [varA.id], "va_bca");
    const paidOrd = await placeOrder(buyer, [varB.id], "qris");
    const expiredOrd = await placeOrder(buyer, [varA.id], "gopay");

    await custCtx.app.inject({
      method: "POST",
      url: `/api/store/pay/${paidOrd.orderToken}/simulate`,
      headers: { cookie: buyer.cookie },
    });
    await migrator.query(
      "UPDATE commerce.orders SET payment_expires_at = NOW() - INTERVAL '5 minutes' WHERE id = $1",
      [expiredOrd.orderId]
    );

    const paidRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${paidOrd.lookupCode}/cancel`,
      headers: { cookie: buyer.cookie },
      payload: { reason: "Too late" },
    });
    expect(paidRes.statusCode).toBe(409);

    const expiredRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${expiredOrd.lookupCode}/cancel`,
      headers: { cookie: buyer.cookie },
      payload: { reason: "Expired" },
    });
    expect(expiredRes.statusCode).toBe(422);
    expect(expiredRes.json<{ error: string }>().error).toBe("PAYMENT_WINDOW_EXPIRED");

    const okRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${validOrd.lookupCode}/cancel`,
      headers: { cookie: buyer.cookie },
      payload: { reason: "Changed mind in window" },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json<{ status: string }>().status).toBe("cancelled");
  });
});
