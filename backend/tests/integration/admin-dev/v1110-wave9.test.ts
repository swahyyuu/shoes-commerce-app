import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateLookupCode,
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import { runDemoSeed } from "../../../src/db/seed-demo.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const BUDI_EMAIL = "budi@aus.local";
const BUDI_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const BUDI_PIN = "482917"; // gitleaks:allow

const AF1_PRODUCT_ID = "prd_nke_Af1LwWh7K3m9PqR2";
const AF1_PATH = "/api/store/products/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849";
const AF1_WHITE_42_ID = "var_af1Low_42_K7mP2xLq";
const AF1_BLACK_42_ID = "var_af1Blk_42_K7mP2xLq";
const AF1_SAND_42_ID = "var_af1Snd_42_K7mP2xLq";

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.11.0 Wave 9 (FR-1110-12): Customer PDP Color Selection, Multi-Color Cart/Checkout/Order/Return Journey & Inactive Variant Guard", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let shopCtx: CustomerAppInstance;

  let managerCookie = "";
  let budiCookie = "";
  let budiUserId = "";
  let budiAddressId = "";
  let courierServiceId = "";
  let origWhiteStock = 4;

  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const savedCartItems: Array<{ id: string; variant_id: string; quantity: number; item_note: string }> = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    shopCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), shopCtx.app.ready()]);

    // Login manager
    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [MANAGER_EMAIL]
    );
    const mgrRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email: MANAGER_EMAIL, password: MANAGER_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
    });
    expect(mgrRes.statusCode).toBe(200);
    managerCookie = extractStaffCookie(mgrRes.headers["set-cookie"]);

    // Login Budi
    const custLogin = await loginCustomerTwoStep(shopCtx.app, {
      email: BUDI_EMAIL,
      password: BUDI_PASS,
      pin: BUDI_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    budiCookie = custLogin.cookie;
    const meRes = await shopCtx.app.inject({
      method: "GET",
      url: "/api/store/auth/get-session",
      headers: { cookie: budiCookie },
    });
    expect(meRes.statusCode).toBe(200);
    budiUserId = meRes.json<{ user: { id: string } }>().user.id;

    // Backup Budi's existing cart and original AF1 white stock
    const cartBackup = await migrator.query<{
      id: string;
      variant_id: string;
      quantity: number;
      item_note: string;
    }>("SELECT id, variant_id, quantity, item_note FROM commerce.cart_items WHERE user_id = $1", [budiUserId]);
    savedCartItems.push(...cartBackup.rows);

    const stockRes = await migrator.query<{ stock_available: number }>(
      "SELECT stock_available FROM commerce.product_variants WHERE id = $1 LIMIT 1",
      [AF1_WHITE_42_ID]
    );
    if (stockRes.rows[0]) {
      origWhiteStock = stockRes.rows[0].stock_available;
    }

    // Ensure address & courier tier exist for checkout
    const addrRes = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.customer_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at ASC LIMIT 1",
      [budiUserId]
    );
    expect(addrRes.rows[0]).toBeTruthy();
    budiAddressId = addrRes.rows[0]!.id;

    const tierRes = await migrator.query<{ id: string }>(
      `SELECT t.id FROM commerce.courier_service_tiers t
       JOIN commerce.couriers c ON c.id = t.courier_id
       WHERE c.is_active = TRUE AND t.is_active = TRUE
       ORDER BY t.base_rate_idr ASC LIMIT 1`
    );
    expect(tierRes.rows[0]).toBeTruthy();
    courierServiceId = tierRes.rows[0]!.id;
  });

  afterAll(async () => {
    try {
      // Remove test returns & orders created during test
      if (createdReturnIds.length > 0) {
        await migrator.query("DELETE FROM commerce.return_status_history WHERE return_request_id = ANY($1::text[])", [
          createdReturnIds,
        ]);
        await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])", [
          createdReturnIds,
        ]);
      }
      if (createdOrderIds.length > 0) {
        await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [createdOrderIds]);
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [createdOrderIds]);
      }

      // Restore AF1 variant stocks and active status cleanly
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = $2, stock_reserved = 0, is_active = TRUE, updated_at = NOW() WHERE id = $1",
        [AF1_WHITE_42_ID, origWhiteStock]
      );
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = 10, stock_reserved = 0, is_active = TRUE, updated_at = NOW() WHERE id = $1",
        [AF1_BLACK_42_ID]
      );
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = 0, stock_reserved = 0, is_active = TRUE, updated_at = NOW() WHERE id = $1",
        [AF1_SAND_42_ID]
      );

      // Restore Budi's original cart items
      await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [budiUserId]);
      for (const ci of savedCartItems) {
        await migrator.query(
          `INSERT INTO commerce.cart_items (id, user_id, variant_id, quantity, item_note)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (user_id, variant_id) DO NOTHING`,
          [ci.id, budiUserId, ci.variant_id, ci.quantity, ci.item_note]
        );
      }

      // Re-run demo seed once so persistent multi-color demo product is crisp for subsequent suites
      await runDemoSeed();
    } finally {
      await Promise.all([opsCtx?.app.close(), shopCtx?.app.close(), migrator?.end(), redis?.quit()]);
    }
  });

  it("runDemoSeed() 2x is idempotent for persistent multi-color demo product with zero duplicates and untouched core counts", async () => {
    const first = await runDemoSeed();
    const second = await runDemoSeed();
    expect(second).toEqual(first);

    expect(first.multiColorDemoProduct.id).toBe(AF1_PRODUCT_ID);
    expect(first.multiColorDemoProduct.activeColorways).toEqual([
      "Triple White",
      "Obsidian Black",
      "Desert Sand",
    ]);

    const appliedMigrations = await runMigrations(env);
    expect(appliedMigrations.length).toBeGreaterThanOrEqual(29);

    const countsRes = await migrator.query<{
      coupons: number;
      aus_7r5k3b: number;
      black_count: number;
      sand_count: number;
      white_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM commerce.coupons) AS coupons,
         (SELECT COUNT(*)::int FROM commerce.orders WHERE lookup_code = 'AUS-7R5K3B') AS aus_7r5k3b,
         (SELECT COUNT(*)::int FROM commerce.product_variants WHERE product_id = $1 AND colorway = 'Obsidian Black' AND is_active = TRUE) AS black_count,
         (SELECT COUNT(*)::int FROM commerce.product_variants WHERE product_id = $1 AND colorway = 'Desert Sand' AND is_active = TRUE) AS sand_count,
         (SELECT COUNT(*)::int FROM commerce.product_variants WHERE product_id = $1 AND colorway = 'Triple White' AND is_active = TRUE) AS white_count`,
      [AF1_PRODUCT_ID]
    );
    const c = countsRes.rows[0]!;
    expect(c.coupons).toBe(3);
    expect(c.aus_7r5k3b).toBe(0);
    expect(c.white_count).toBe(6);
    expect(c.black_count).toBe(4);
    expect(c.sand_count).toBe(3);

    // Public PDP endpoint returns all active colorways in deterministic primary-first order
    const pdpRes = await shopCtx.app.inject({ method: "GET", url: AF1_PATH });
    expect(pdpRes.statusCode).toBe(200);
    const pdp = pdpRes.json<{ variants: Array<{ id: string; colorway: string; sizeEu: number; stockAvailable: number }> }>();
    expect(pdp.variants[0]!.colorway).toBe("Triple White");
    expect(pdp.variants.some((v) => v.id === AF1_BLACK_42_ID && v.stockAvailable > 0)).toBe(true);
    expect(pdp.variants.some((v) => v.id === AF1_SAND_42_ID && v.stockAvailable === 0)).toBe(true);
  });

  it("splits cart by variantId for 2 colors of same shoe+EU size, snapshots both on checkout, preserves historical order & return colorway after soft delete, and enforces 409 VARIANT_INACTIVE", async () => {
    // Ensure clean cart and sufficient stock on EU 42 Triple White + Obsidian Black
    await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [budiUserId]);
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = GREATEST(stock_available, 5), is_active = TRUE WHERE id IN ($1, $2)",
      [AF1_WHITE_42_ID, AF1_BLACK_42_ID]
    );

    // 1. Add 2 different colors of the exact same shoe and EU size (42)
    const addWhite = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: budiCookie },
      payload: { variantId: AF1_WHITE_42_ID, quantity: 1, itemNote: "White EU 42" },
    });
    expect(addWhite.statusCode).toBe(201);

    const addBlack = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: budiCookie },
      payload: { variantId: AF1_BLACK_42_ID, quantity: 1, itemNote: "Black EU 42" },
    });
    expect(addBlack.statusCode).toBe(201);

    const cartRes = await shopCtx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: budiCookie },
    });
    expect(cartRes.statusCode).toBe(200);
    const cart = cartRes.json<{
      items: Array<{ variantId: string; colorway: string; sizeEu: number; isActive: boolean }>;
    }>();
    expect(cart.items.length).toBe(2);
    expect(cart.items.map((i) => i.variantId).sort()).toEqual([AF1_BLACK_42_ID, AF1_WHITE_42_ID].sort());
    expect(cart.items.find((i) => i.variantId === AF1_WHITE_42_ID)?.colorway).toBe("Triple White");
    expect(cart.items.find((i) => i.variantId === AF1_BLACK_42_ID)?.colorway).toBe("Obsidian Black");
    expect(cart.items.every((i) => i.sizeEu === 42 && i.isActive === true)).toBe(true);

    // 2. Checkout creates ONE order snapshotting both variantIds and colorways
    const checkoutRes = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: budiCookie,
        "idempotency-key": `w9_idem_${generateNonSequentialId(20)}`,
      },
      payload: {
        addressId: budiAddressId,
        courierServiceId,
        paymentMethod: "ewallet",
        paymentChannel: "gopay",
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const createdOrder = checkoutRes.json<{ orderId: string; orderToken: string; lookupCode: string }>();
    createdOrderIds.push(createdOrder.orderId);

    // Attach a return request pointing to the Obsidian Black order item
    const oiRes = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.order_items WHERE order_id = $1 AND variant_id = $2 LIMIT 1",
      [createdOrder.orderId, AF1_BLACK_42_ID]
    );
    expect(oiRes.rows[0]).toBeTruthy();
    const blackOrderItemId = oiRes.rows[0]!.id;

    const returnId = `ret_w9_${generateNonSequentialId(16)}`;
    const returnCode = generateLookupCode("RET", 6);
    createdReturnIds.push(returnId);
    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, return_code, order_id, order_item_id, user_id,
         request_type, reason, status, listed_in_returns_queue
       ) VALUES ($1,$2,$2,$3,$4,$5,'refund','Wave 9 historical colorway preservation check','pending_review',TRUE)`,
      [returnId, returnCode, createdOrder.orderId, blackOrderItemId, budiUserId]
    );

    // 3. Soft-delete "Obsidian Black" colorway via Admin API
    const deactRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${AF1_PRODUCT_ID}/variants/deactivate-colorway`,
      headers: { cookie: managerCookie },
      payload: { colorway: "Obsidian Black" },
    });
    expect(deactRes.statusCode).toBe(200);

    // Confirm is_active = FALSE in DB (never hard-deleted)
    const dbCheck = await migrator.query<{ is_active: boolean }>(
      "SELECT is_active FROM commerce.product_variants WHERE id = $1 LIMIT 1",
      [AF1_BLACK_42_ID]
    );
    expect(dbCheck.rows[0]?.is_active).toBe(false);

    // 4. Historical Customer Order Detail STILL preserves BOTH colorways
    const custDetailRes = await shopCtx.app.inject({
      method: "GET",
      url: `/api/store/orders/${createdOrder.orderToken}`,
      headers: { cookie: budiCookie },
    });
    expect(custDetailRes.statusCode).toBe(200);
    const custItems = custDetailRes.json<{ items: Array<{ variantId: string; colorway: string; sizeEu: number }> }>().items;
    expect(custItems.length).toBe(2);
    expect(custItems.find((i) => i.variantId === AF1_WHITE_42_ID)?.colorway).toBe("Triple White");
    expect(custItems.find((i) => i.variantId === AF1_BLACK_42_ID)?.colorway).toBe("Obsidian Black");

    // 5. Historical Admin Order Detail STILL preserves BOTH colorways
    const opsDetailRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${createdOrder.orderToken}?revealContact=false`,
      headers: { cookie: managerCookie },
    });
    expect(opsDetailRes.statusCode).toBe(200);
    const opsItems = opsDetailRes.json<{ order: { items: Array<{ variantId: string; colorway: string; sizeEu: number }> } }>().order.items;
    expect(opsItems.length).toBe(2);
    expect(opsItems.find((i) => i.variantId === AF1_WHITE_42_ID)?.colorway).toBe("Triple White");
    expect(opsItems.find((i) => i.variantId === AF1_BLACK_42_ID)?.colorway).toBe("Obsidian Black");

    // 6. Historical Return Detail STILL preserves "Obsidian Black" colorway
    const opsRetRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${returnCode}`,
      headers: { cookie: managerCookie },
    });
    expect(opsRetRes.statusCode).toBe(200);
    expect(opsRetRes.json<{ returnRequest: { colorway: string; sizeEu: number } }>().returnRequest.colorway).toBe(
      "Obsidian Black"
    );

    // 7. Adding soft-deleted colorway to cart rejects with HTTP 409 VARIANT_INACTIVE
    const addInactiveRes = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: budiCookie },
      payload: { variantId: AF1_BLACK_42_ID, quantity: 1 },
    });
    expect(addInactiveRes.statusCode).toBe(409);
    expect(addInactiveRes.json<{ error: string }>().error).toBe("VARIANT_INACTIVE");

    // 8. Existing cart row referencing soft-deleted variant rejects PATCH qty & Checkout with 409 VARIANT_INACTIVE
    await migrator.query(
      "INSERT INTO commerce.cart_items (id, user_id, variant_id, quantity, item_note) VALUES ($1,$2,$3,1,'')",
      [`crt_w9_${generateNonSequentialId(16)}`, budiUserId, AF1_BLACK_42_ID]
    );

    const patchInactiveRes = await shopCtx.app.inject({
      method: "PATCH",
      url: `/api/store/cart/items/${AF1_BLACK_42_ID}`,
      headers: { cookie: budiCookie },
      payload: { quantity: 2 },
    });
    expect(patchInactiveRes.statusCode).toBe(409);
    expect(patchInactiveRes.json<{ error: string }>().error).toBe("VARIANT_INACTIVE");

    const getCartInactiveRes = await shopCtx.app.inject({
      method: "GET",
      url: "/api/store/cart",
      headers: { cookie: budiCookie },
    });
    expect(getCartInactiveRes.statusCode).toBe(200);
    const inactiveLine = getCartInactiveRes
      .json<{ items: Array<{ variantId: string; isActive: boolean; archived: boolean }> }>()
      .items.find((i) => i.variantId === AF1_BLACK_42_ID);
    expect(inactiveLine?.isActive).toBe(false);
    expect(inactiveLine?.archived).toBe(true);

    const chkInactiveRes = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: budiCookie,
        "idempotency-key": `w9_inact_${generateNonSequentialId(20)}`,
      },
      payload: {
        addressId: budiAddressId,
        courierServiceId,
        paymentMethod: "ewallet",
        paymentChannel: "gopay",
      },
    });
    expect(chkInactiveRes.statusCode).toBe(409);
    expect(chkInactiveRes.json<{ error: string }>().error).toBe("VARIANT_INACTIVE");
  });
});
