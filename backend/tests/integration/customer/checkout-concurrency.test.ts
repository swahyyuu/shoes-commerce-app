import { SEED_ACTIVE_FLASH_SALE, SEED_COURIERS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  SandboxIdrPaymentAdapter,
  computeBlindIndex,
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtp,
  loadTestEnv,
  MAILPIT_API,
  waitForMailpitSubject,
} from "../../helpers/integration.js";

const extractCookieValue = (header: string | string[] | undefined, prefix = "aus_cust."): string =>
  extractCookiePair(header, prefix);

describe("customer-api cart, coupons, integer pricing, checkout concurrency & payments (US-016)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: CustomerAppInstance;
  let signer: SandboxIdrPaymentAdapter;

  const createdEmails: string[] = [];
  const createdUserIds: string[] = [];
  const savedVariantStock = new Map<string, { available: number; reserved: number }>();
  const savedCouponUsed = new Map<string, number>();
  const createdCouponIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdVariantIds: string[] = [];

  const flashIds = new Set(SEED_ACTIVE_FLASH_SALE.targetProductIds);
  const localProduct = SEED_PRODUCTS.find((p) => p.brandOrigin === "local" && !flashIds.has(p.id))!;
  const localVariant = localProduct.variants.find((v) => v.sizeEu === 42) ?? localProduct.variants[0]!;
  const importedProduct = SEED_PRODUCTS.find((p) => p.brandOrigin === "imported" && !flashIds.has(p.id))!;
  const importedVariant = importedProduct.variants.find((v) => v.stockAvailable >= 5) ?? importedProduct.variants[0]!;
  const jneRegTierId = SEED_COURIERS[0]!.serviceTiers[0]!.id;
  const jneRegRate = SEED_COURIERS[0]!.serviceTiers[0]!.baseRateIdr;

  async function snapshotVariant(variantId: string) {
    if (savedVariantStock.has(variantId)) return;
    const res = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [variantId]
    );
    if (res.rows[0]) {
      savedVariantStock.set(variantId, {
        available: res.rows[0].stock_available,
        reserved: res.rows[0].stock_reserved,
      });
    }
  }

  async function snapshotCoupon(code: string) {
    if (savedCouponUsed.has(code)) return;
    const res = await migrator.query<{ global_used_count: number }>(
      "SELECT global_used_count FROM commerce.coupons WHERE code = $1",
      [code]
    );
    if (res.rows[0]) savedCouponUsed.set(code, res.rows[0].global_used_count);
  }

  async function createCustomerWithAddress(tag: string) {
    const email = `t23_${tag}_${Date.now()}@aus.local`;
    const phone = `0813${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    createdEmails.push(email);

    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: `Buyer ${tag}`,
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
    expect(cookie.length).toBeGreaterThan(10);

    const addrRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie },
      payload: {
        label: "Home",
        recipientName: `Buyer ${tag}`,
        recipientPhone: phone,
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        streetAddress: "Jl. Senopati No. 123, Jakarta Selatan",
        latitude: -6.2315,
        longitude: 106.8091,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);
    const { id: addressId } = addrRes.json() as { id: string };

    return { userId, email, cookie, addressId };
  }

  function signBody(bodyObj: Record<string, unknown>) {
    const raw = JSON.stringify(bodyObj);
    return { raw, signature: signer.signWebhookPayload(raw) };
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await clearRateLimits(redis);
    await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" }).catch(() => undefined);

    signer = new SandboxIdrPaymentAdapter(env.PAYMENT_WEBHOOK_SECRET);
    ctx = await buildCustomerApp({ env });
    await ctx.app.ready();

    await snapshotVariant(localVariant.id);
    await snapshotVariant(importedVariant.id);
    await snapshotCoupon("ALPHA10");
    await snapshotCoupon("LOCAL50K");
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

      if (createdCouponIds.length > 0) {
        await migrator.query("DELETE FROM commerce.coupons WHERE id = ANY($1::text[])", [createdCouponIds]);
      }
      if (createdVariantIds.length > 0) {
        await migrator.query("DELETE FROM commerce.product_variants WHERE id = ANY($1::text[])", [createdVariantIds]);
      }
      if (createdProductIds.length > 0) {
        await migrator.query("DELETE FROM commerce.products WHERE id = ANY($1::text[])", [createdProductIds]);
      }

      for (const [variantId, stock] of savedVariantStock) {
        await migrator.query(
          "UPDATE commerce.product_variants SET stock_available = $2, stock_reserved = $3 WHERE id = $1",
          [variantId, stock.available, stock.reserved]
        );
      }
      for (const [code, used] of savedCouponUsed) {
        await migrator.query(
          "UPDATE commerce.coupons SET global_used_count = $2 WHERE code = $1",
          [code, used]
        );
      }
      const idemKeys = await redis.keys("idem:checkout:*");
      if (idemKeys.length > 0) await redis.del(...idemKeys);
      await clearRateLimits(redis);
    } finally {
      await ctx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  it("blocks unauthenticated cart/coupon/checkout/pay requests (401) and bad origins (403)", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/store/cart" })).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({ method: "POST", url: "/api/store/cart/items", payload: { variantId: localVariant.id, quantity: 1 } })).statusCode
    ).toBe(401);
    expect(
      (await ctx.app.inject({ method: "POST", url: "/api/store/coupons/validate", payload: { couponCode: "ALPHA10" } })).statusCode
    ).toBe(401);
    expect(
      (await ctx.app.inject({ method: "POST", url: "/api/store/checkout", payload: {} })).statusCode
    ).toBe(401);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/pay/ord_tkn_nonexistent1234" })).statusCode
    ).toBe(401);

    const badOrigin = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { origin: "https://evil.example" },
      payload: {},
    });
    expect(badOrigin.statusCode).toBe(403);
  });

  it("supports customer-scoped Cart CRUD and rejects out-of-stock, archived, and >10 qty items", async () => {
    const buyer = await createCustomerWithAddress("cart");

    // Seed temporary archived product & out-of-stock variant
    const archivedProdId = `prd_arc_${generateNonSequentialId(16)}`;
    const archivedVarId = `var_arc_${generateNonSequentialId(16)}`;
    const oosVarId = `var_oos_${generateNonSequentialId(16)}`;
    createdProductIds.push(archivedProdId);
    createdVariantIds.push(archivedVarId, oosVarId);

    await migrator.query(
      `INSERT INTO commerce.products (
         id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
         brand_origin, gender, description, weight_grams, archived_at
       ) VALUES ($1,$2,$3,$4,$5,'Archived Test Shoe','Compass','local','men','desc',900,NOW())`,
      [archivedProdId, "9111222233334444551", "8111222233334444551", `archived-${Date.now()}`, `ARC-${Date.now()}`]
    );
    await migrator.query(
      `INSERT INTO commerce.product_variants (
         id, product_id, colorway, size_eu, size_us, size_uk, size_cm, price_idr, stock_available
       ) VALUES ($1,$2,'Black',42,'9','8','27.5',400000,10)`,
      [archivedVarId, archivedProdId]
    );
    await migrator.query(
      `INSERT INTO commerce.product_variants (
         id, product_id, colorway, size_eu, size_us, size_uk, size_cm, price_idr, stock_available
       ) VALUES ($1,$2,'OOS-Test',44,'10.5','9.5','28.5',400000,0)`,
      [oosVarId, localProduct.id]
    );

    // Rejections
    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyer.cookie },
        payload: { variantId: localVariant.id, quantity: 11 },
      })).statusCode
    ).toBe(422);

    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyer.cookie },
        payload: { variantId: oosVarId, quantity: 1 },
      })).statusCode
    ).toBe(409);

    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyer.cookie },
        payload: { variantId: archivedVarId, quantity: 1 },
      })).statusCode
    ).toBe(422);

    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyer.cookie },
        payload: { variantId: `var_missing_${generateNonSequentialId(16)}`, quantity: 1 },
      })).statusCode
    ).toBe(404);

    // Add -> Get -> Patch -> Delete
    const add = await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: localVariant.id, quantity: 1, itemNote: "Double box please" },
    });
    expect(add.statusCode).toBe(201);

    const getRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: buyer.cookie },
    });
    expect(getRes.statusCode).toBe(200);
    const cart = getRes.json() as {
      items: Array<{ variantId: string; quantity: number; itemNote: string; effectiveUnitPriceIdr: number }>;
      pricing: { merchandiseSubtotalIdr: number };
    };
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]?.itemNote).toBe("Double box please");
    expect(cart.pricing.merchandiseSubtotalIdr).toBe(localVariant.salePriceIdr ?? localVariant.priceIdr);

    const patch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/cart/items/${localVariant.id}`,
      headers: { cookie: buyer.cookie },
      payload: { quantity: 2, itemNote: "Gift wrap" },
    });
    expect(patch.statusCode).toBe(200);
    expect((patch.json() as { quantity: number }).quantity).toBe(2);

    const del = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/cart/items/${localVariant.id}`,
      headers: { cookie: buyer.cookie },
    });
    expect(del.statusCode).toBe(200);

    const empty = await ctx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: buyer.cookie },
    });
    expect((empty.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it("enforces single non-stackable coupons and ignores tampered client totals", async () => {
    const buyer = await createCustomerWithAddress("coupon");

    // Put 1 imported pair in cart -> LOCAL50K (scope_origin=local) must fail
    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: importedVariant.id, quantity: 1 },
    });

    const wrongScope = await ctx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: buyer.cookie },
      payload: { couponCode: "LOCAL50K" },
    });
    expect(wrongScope.statusCode).toBe(422);

    // Stacking rejection
    const stackArray = await ctx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: buyer.cookie },
      payload: { couponCodes: ["ALPHA10", "LOCAL50K"] },
    });
    expect(stackArray.statusCode).toBe(422);
    expect((stackArray.json() as { error: string }).error).toBe("COUPON_STACKING_NOT_ALLOWED");

    const stackComma = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie, "idempotency-key": `idem-stack-${generateNonSequentialId(16)}` },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: "gopay",
        couponCode: "ALPHA10,LOCAL50K",
      },
    });
    expect(stackComma.statusCode).toBe(422);
    expect((stackComma.json() as { error: string }).error).toBe("COUPON_STACKING_NOT_ALLOWED");

    // Unmet min_order_idr
    await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/cart/items/${importedVariant.id}`,
      headers: { cookie: buyer.cookie },
    });
    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });

    // Unmet min_order_idr (use an isolated coupon above the current local variant price)
    const unitPrice = localVariant.salePriceIdr ?? localVariant.priceIdr;
    const highMinIdr = unitPrice + 250_000;
    const highMinCouponId = `cpn_min_${generateNonSequentialId(16)}`;
    const highMinCode = `MIN${Date.now().toString().slice(-6)}`;
    createdCouponIds.push(highMinCouponId);
    await migrator.query(
      `INSERT INTO commerce.coupons (
         id, code, terms_summary, discount_type, discount_value, min_order_idr,
         per_user_limit, global_usage_limit, global_used_count, starts_at, expires_at, is_active
       ) VALUES ($1,$2,'High min order test','fixed_idr',50000,$3,1,10,0,NOW() - INTERVAL '1 day',NOW() + INTERVAL '7 days',TRUE)`,
      [highMinCouponId, highMinCode, highMinIdr]
    );

    const minFail = await ctx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: buyer.cookie },
      payload: { couponCode: highMinCode },
    });
    expect(minFail.statusCode).toBe(422);
    expect((minFail.json() as { message: string }).message).toContain(
      new Intl.NumberFormat("id-ID").format(highMinIdr)
    );

    // Valid single coupon LOCAL50K (localVariant >= 300000, local brand)
    const valid = await ctx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: buyer.cookie },
      payload: { couponCode: "LOCAL50K" },
    });
    expect(valid.statusCode).toBe(200);
    const validBody = valid.json() as { valid: boolean; discountAmountIdr: number; couponCode: string };
    expect(validBody.valid).toBe(true);
    expect(validBody.discountAmountIdr).toBe(50000);

    // Checkout with tampered client totals — server MUST recompute authoritatively
    const expectedNet = unitPrice - 50000;
    const expectedSvc = 2500;
    const expectedTax = Math.round(expectedNet * 0.11);
    const expectedTotal = expectedNet + jneRegRate + expectedSvc + expectedTax;

    const checkout = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie, "idempotency-key": `idem-tamper-${generateNonSequentialId(16)}` },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: "gopay",
        couponCode: "LOCAL50K",
        totalPaymentIdr: 1,
        discountAmountIdr: 999999,
        shippingFeeIdr: 0,
        taxAmountIdr: 0,
      },
    });
    expect(checkout.statusCode).toBe(201);
    const order = checkout.json() as {
      orderToken: string;
      pricing: {
        merchandiseSubtotalIdr: number;
        discountAmountIdr: number;
        netMerchandiseIdr: number;
        shippingFeeIdr: number;
        serviceChargeAmountIdr: number;
        taxAmountIdr: number;
        totalPaymentIdr: number;
      };
      shippingCoordinates: { lat: number; lng: number };
    };
    expect(order.pricing.merchandiseSubtotalIdr).toBe(unitPrice);
    expect(order.pricing.discountAmountIdr).toBe(50000);
    expect(order.pricing.netMerchandiseIdr).toBe(expectedNet);
    expect(order.pricing.shippingFeeIdr).toBe(jneRegRate);
    expect(order.pricing.serviceChargeAmountIdr).toBe(expectedSvc);
    expect(order.pricing.taxAmountIdr).toBe(expectedTax);
    expect(order.pricing.totalPaymentIdr).toBe(expectedTotal);
    expect(order.shippingCoordinates).toEqual({ lat: -6.2315, lng: 106.8091 });

    // Expired coupon test
    const expCouponId = `cpn_exp_${generateNonSequentialId(16)}`;
    const expCode = `EXP${Date.now().toString().slice(-6)}`;
    createdCouponIds.push(expCouponId);
    await migrator.query(
      `INSERT INTO commerce.coupons (
         id, code, terms_summary, discount_type, discount_value, min_order_idr,
         per_user_limit, global_usage_limit, global_used_count, starts_at, expires_at, is_active
       ) VALUES ($1,$2,'Expired test','fixed_idr',10000,0,1,10,0,NOW() - INTERVAL '10 days',NOW() - INTERVAL '1 day',TRUE)`,
      [expCouponId, expCode]
    );
    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });
    const expCheck = await ctx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: buyer.cookie },
      payload: { couponCode: expCode },
    });
    expect(expCheck.statusCode).toBe(422);
  });

  it("enforces Idempotency-Key deduplication (sequential & concurrent) and rejects payload mismatch", async () => {
    const buyer = await createCustomerWithAddress("idem");
    const stockBeforeRes = await migrator.query<{ stock_available: number }>(
      "SELECT stock_available FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );
    const stockBefore = stockBeforeRes.rows[0]!.stock_available;

    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });

    // Missing Idempotency-Key -> 422
    const noKey = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: "qris",
      },
    });
    expect(noKey.statusCode).toBe(422);

    const idemKey = `idem-dedup-${generateNonSequentialId(16)}`;
    const payload = {
      addressId: buyer.addressId,
      courierServiceId: jneRegTierId,
      paymentChannel: "qris",
    };

    // Concurrent identical requests with same Idempotency-Key
    const [r1, r2] = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: "/api/store/checkout",
        headers: { cookie: buyer.cookie, "idempotency-key": idemKey },
        payload,
      }),
      ctx.app.inject({
        method: "POST",
        url: "/api/store/checkout",
        headers: { cookie: buyer.cookie, "idempotency-key": idemKey },
        payload,
      }),
    ]);

    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    const o1 = r1.json() as { orderId: string; orderToken: string };
    const o2 = r2.json() as { orderId: string; orderToken: string };
    expect(o1.orderId).toBe(o2.orderId);
    expect(o1.orderToken).toBe(o2.orderToken);

    // Sequential replay after cart is already cleared
    const replay = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie, "idempotency-key": idemKey },
      payload,
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect((replay.json() as { orderId: string }).orderId).toBe(o1.orderId);

    // Exactly 1 order created and stock decremented by 1
    const countRes = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.orders WHERE user_id = $1 AND idempotency_key = $2",
      [buyer.userId, idemKey]
    );
    expect(countRes.rows[0]?.count).toBe(1);

    const stockAfterRes = await migrator.query<{ stock_available: number }>(
      "SELECT stock_available FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );
    expect(stockAfterRes.rows[0]!.stock_available).toBe(stockBefore - 1);

    // Reuse same key with DIFFERENT payload -> 409 Conflict
    const mismatch = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie, "idempotency-key": idemKey },
      payload: {
        addressId: buyer.addressId,
        courierServiceId: jneRegTierId,
        paymentChannel: "va_bca",
      },
    });
    expect(mismatch.statusCode).toBe(409);
  });

  it("handles last-unit concurrent checkout race: exactly 1x 201 + 1x 409 with zero negative inventory", async () => {
    const raceVarId = `var_race_${generateNonSequentialId(16)}`;
    createdVariantIds.push(raceVarId);
    await migrator.query(
      `INSERT INTO commerce.product_variants (
         id, product_id, colorway, size_eu, size_us, size_uk, size_cm, price_idr, stock_available, stock_reserved
       ) VALUES ($1,$2,'Last-Unit-Race',43,'10','9','28',450000,1,0)`,
      [raceVarId, localProduct.id]
    );

    const [buyerA, buyerB] = await Promise.all([
      createCustomerWithAddress("raceA"),
      createCustomerWithAddress("raceB"),
    ]);

    await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyerA.cookie },
        payload: { variantId: raceVarId, quantity: 1 },
      }),
      ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: buyerB.cookie },
        payload: { variantId: raceVarId, quantity: 1 },
      }),
    ]);

    const [resA, resB] = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: "/api/store/checkout",
        headers: { cookie: buyerA.cookie, "idempotency-key": `idem-raceA-${generateNonSequentialId(16)}` },
        payload: { addressId: buyerA.addressId, courierServiceId: jneRegTierId, paymentChannel: "gopay" },
      }),
      ctx.app.inject({
        method: "POST",
        url: "/api/store/checkout",
        headers: { cookie: buyerB.cookie, "idempotency-key": `idem-raceB-${generateNonSequentialId(16)}` },
        payload: { addressId: buyerB.addressId, courierServiceId: jneRegTierId, paymentChannel: "ovo" },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const finalStock = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [raceVarId]
    );
    expect(finalStock.rows[0]?.stock_available).toBe(0);
    expect(finalStock.rows[0]?.stock_reserved).toBe(1);

    const winner = resA.statusCode === 201 ? buyerA : buyerB;
    const subject = await waitForMailpitSubject(winner.email, "Order");
    expect(subject).toContain("Order");
  });

  it("supports all sandbox payment rail families, enforces HMAC webhook auth, deduplicates paid callbacks, and ignores late callbacks", async () => {
    const owner = await createCustomerWithAddress("pay");
    const stranger = await createCustomerWithAddress("stranger");
    const rails = ["gopay", "ovo", "dana", "va_bca", "qris", "alfamart", "indomaret"] as const;

    let trackedOrderToken = "";
    let trackedOrderId = "";
    let trackedTotal = 0;

    for (const channel of rails) {
      await ctx.app.inject({
        method: "POST",
        url: "/api/store/cart/items",
        headers: { cookie: owner.cookie },
        payload: { variantId: localVariant.id, quantity: 1 },
      });
      const co = await ctx.app.inject({
        method: "POST",
        url: "/api/store/checkout",
        headers: { cookie: owner.cookie, "idempotency-key": `idem-rail-${channel}-${generateNonSequentialId(16)}` },
        payload: { addressId: owner.addressId, courierServiceId: jneRegTierId, paymentChannel: channel },
      });
      expect(co.statusCode).toBe(201);
      const body = co.json() as {
        orderId: string;
        orderToken: string;
        payment: { channel: string; referenceCode: string; sandboxMode: boolean; expiresAt: string };
        pricing: { totalPaymentIdr: number };
      };
      expect(body.payment.channel).toBe(channel);
      expect(body.payment.sandboxMode).toBe(true);
      expect(body.payment.referenceCode.length).toBeGreaterThanOrEqual(8);
      if (channel === "va_bca") {
        trackedOrderToken = body.orderToken;
        trackedOrderId = body.orderId;
        trackedTotal = body.pricing.totalPaymentIdr;
      }
    }

    // Owner can view payment instructions; stranger gets 404 (Anti-IDOR)
    expect(
      (await ctx.app.inject({
        method: "GET",
        url: `/api/store/pay/${trackedOrderToken}`,
        headers: { cookie: owner.cookie },
      })).statusCode
    ).toBe(200);
    expect(
      (await ctx.app.inject({
        method: "GET",
        url: `/api/store/pay/${trackedOrderToken}`,
        headers: { cookie: stranger.cookie },
      })).statusCode
    ).toBe(404);

    // Invalid / missing webhook signature -> 401
    const webhookBody = { orderToken: trackedOrderToken, event: "paid", amountIdr: trackedTotal };
    const signed = signBody(webhookBody);

    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/pay/webhook",
        headers: { "content-type": "application/json" },
        payload: signed.raw,
      })).statusCode
    ).toBe(401);

    expect(
      (await ctx.app.inject({
        method: "POST",
        url: "/api/store/pay/webhook",
        headers: { "content-type": "application/json", "x-payment-signature": "00".repeat(32) },
        payload: signed.raw,
      })).statusCode
    ).toBe(401);

    // Order remains pending_payment
    const beforePay = await migrator.query<{ status: string }>(
      "SELECT status FROM commerce.orders WHERE id = $1",
      [trackedOrderId]
    );
    expect(beforePay.rows[0]?.status).toBe("pending_payment");

    // Valid signed paid webhook (fired TWICE concurrently to test exact-once transition)
    const [cb1, cb2] = await Promise.all([
      ctx.app.inject({
        method: "POST",
        url: "/api/store/pay/webhook",
        headers: { "content-type": "application/json", "x-payment-signature": signed.signature },
        payload: signed.raw,
      }),
      ctx.app.inject({
        method: "POST",
        url: "/api/store/pay/webhook",
        headers: { "content-type": "application/json", "x-payment-signature": signed.signature },
        payload: signed.raw,
      }),
    ]);

    expect(cb1.statusCode).toBe(200);
    expect(cb2.statusCode).toBe(200);
    const transitionedFlags = [
      (cb1.json() as { transitioned: boolean }).transitioned,
      (cb2.json() as { transitioned: boolean }).transitioned,
    ].sort();
    expect(transitionedFlags).toEqual([false, true]);

    // Exactly 1 ORDER_PAID audit log and 1 ORDER_PAID notification
    const paidAudits = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE target_id = $1 AND event_type = 'ORDER_PAID'",
      [trackedOrderId]
    );
    expect(paidAudits.rows[0]?.count).toBe(1);

    const paidNotifs = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.notifications WHERE recipient_id = $1 AND event_type = 'ORDER_PAID'",
      [owner.userId]
    );
    expect(paidNotifs.rows[0]?.count).toBe(1);

    const paidMail = await waitForMailpitSubject(owner.email, "Payment Confirmed");
    expect(paidMail).toContain("Payment Confirmed");

    // Late paid webhook on already-cancelled/expired order -> safe no-op (200, zero stock mutation)
    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: owner.cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });
    const lateCo = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: owner.cookie, "idempotency-key": `idem-late-${generateNonSequentialId(16)}` },
      payload: { addressId: owner.addressId, courierServiceId: jneRegTierId, paymentChannel: "qris" },
    });
    const lateOrder = lateCo.json() as { orderId: string; orderToken: string; pricing: { totalPaymentIdr: number } };
    await migrator.query(
      "UPDATE commerce.orders SET status = 'cancelled', payment_status = 'expired' WHERE id = $1",
      [lateOrder.orderId]
    );
    const stockBeforeLate = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );

    const lateSigned = signBody({
      orderToken: lateOrder.orderToken,
      event: "paid",
      amountIdr: lateOrder.pricing.totalPaymentIdr,
    });
    const lateRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/pay/webhook",
      headers: { "content-type": "application/json", "x-payment-signature": lateSigned.signature },
      payload: lateSigned.raw,
    });
    expect(lateRes.statusCode).toBe(200);
    expect((lateRes.json() as { lateCallback: boolean; transitioned: boolean }).lateCallback).toBe(true);
    expect((lateRes.json() as { transitioned: boolean }).transitioned).toBe(false);

    const lateAfter = await migrator.query<{ status: string }>(
      "SELECT status FROM commerce.orders WHERE id = $1",
      [lateOrder.orderId]
    );
    expect(lateAfter.rows[0]?.status).toBe("cancelled");

    const stockAfterLate = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );
    expect(stockAfterLate.rows[0]).toEqual(stockBeforeLate.rows[0]);
  });

  it("rejects signed payment webhook with mismatched amountIdr (422) and leaves order unpaid", async () => {
    // Restore stock after prior SQL-only cancellation test drained the seeded variant.
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = GREATEST(stock_available, 15) WHERE id = $1",
      [localVariant.id]
    );
    const buyer = await createCustomerWithAddress("mismatch");
    await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: buyer.cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });
    const coRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie: buyer.cookie, "idempotency-key": `idem-mis-${generateNonSequentialId(16)}` },
      payload: { addressId: buyer.addressId, courierServiceId: jneRegTierId, paymentChannel: "qris" },
    });
    expect(coRes.statusCode).toBe(201);
    const order = coRes.json() as { orderId: string; orderToken: string; pricing: { totalPaymentIdr: number } };

    const signed = signBody({
      orderToken: order.orderToken,
      event: "paid",
      amountIdr: Math.max(1, order.pricing.totalPaymentIdr - 1000),
    });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/store/pay/webhook",
      headers: { "content-type": "application/json", "x-payment-signature": signed.signature },
      payload: signed.raw,
    });
    expect(res.statusCode).toBe(422);
    expect((res.json() as { error: string }).error).toBe("PAYMENT_AMOUNT_MISMATCH");

    const check = await migrator.query<{ status: string; payment_status: string }>(
      "SELECT status, payment_status FROM commerce.orders WHERE id = $1",
      [order.orderId]
    );
    expect(check.rows[0]).toEqual({ status: "pending_payment", payment_status: "unpaid" });

    const audit = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE target_id = $1 AND event_type = 'PAYMENT_AMOUNT_MISMATCH'",
      [order.orderId]
    );
    expect(audit.rows[0]?.count).toBeGreaterThanOrEqual(1);
  });

  it("v1.5.0 W1 (#1, AUTH-150-01): enforces 422 PHONE_REQUIRED on checkout when customer has no saved phone, then succeeds after saving phone", async () => {
    await snapshotVariant(localVariant.id);
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = GREATEST(stock_available, 2) WHERE id = $1",
      [localVariant.id]
    );
    const email = `t23_nophone_${Date.now()}@aus.local`;
    createdEmails.push(email);

    // Register without a phone number (email-only account)
    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "No Phone Buyer",
        email,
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

    // /me confirms own email is unmasked and phone is null
    const meBefore = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie },
    });
    expect(meBefore.statusCode).toBe(200);
    expect((meBefore.json() as { email: string; phone: string | null }).email).toBe(email);
    expect((meBefore.json() as { email: string; phone: string | null }).phone).toBeNull();

    // Add valid address & cart item
    const addrRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie },
      payload: {
        label: "Home",
        recipientName: "No Phone Buyer",
        recipientPhone: "081234567890",
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        streetAddress: "Jl. Senopati No. 45, Jakarta Selatan",
        latitude: -6.2315,
        longitude: 106.8091,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);
    const addressId = (addrRes.json() as { id: string }).id;

    const addCart = await ctx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie },
      payload: { variantId: localVariant.id, quantity: 1 },
    });
    expect(addCart.statusCode).toBe(201);

    const stockBefore = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );

    // Checkout must fail with 422 PHONE_REQUIRED and leave orders & stock untouched
    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie, "idempotency-key": `idem-noph-${generateNonSequentialId(16)}` },
      payload: { addressId, courierServiceId: jneRegTierId, paymentChannel: "qris" },
    });
    expect(blocked.statusCode).toBe(422);
    expect((blocked.json() as { error: string }).error).toBe("PHONE_REQUIRED");

    const orderCountBefore = await migrator.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM commerce.orders WHERE user_id = $1",
      [userId]
    );
    expect(orderCountBefore.rows[0]?.cnt).toBe(0);

    const stockAfterBlock = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [localVariant.id]
    );
    expect(stockAfterBlock.rows[0]).toEqual(stockBefore.rows[0]);

    // Save a valid phone number on profile -> checkout now succeeds (201)
    const phone = `0813${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const savePhone = await ctx.app.inject({
      method: "PATCH",
      url: "/api/store/profile",
      headers: { cookie },
      payload: { phone },
    });
    expect(savePhone.statusCode).toBe(200);
    expect((savePhone.json() as { phone: string }).phone).toContain(phone.slice(-8));

    const okOrder = await ctx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: { cookie, "idempotency-key": `idem-phok-${generateNonSequentialId(16)}` },
      payload: { addressId, courierServiceId: jneRegTierId, paymentChannel: "qris" },
    });
    expect(okOrder.statusCode).toBe(201);
  });
});
