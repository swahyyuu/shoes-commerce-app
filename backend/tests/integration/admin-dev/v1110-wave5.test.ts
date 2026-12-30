import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import { lowStockVariantSql, outOfStockVariantSql } from "../../../src/admin-dev/kpi-predicates.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const BUDI_EMAIL = "budi@aus.local";
const BUDI_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const BUDI_PIN = "482917"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.11.0 Wave 5: Soft-Delete Color Variants, Min-1 Guard, Reactivation, Checkout Safety & PDP Alignment (FR-1110-08)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let shopCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let budiCookie = "";

  const createdProductIds: string[] = [];
  const createdSkus: string[] = [];
  let createdOrderUserCartVariantIds: string[] = [];
  let budiUserId = "";

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    shopCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), shopCtx.app.ready()]);

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);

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
  });

  afterAll(async () => {
    try {
      if (createdOrderUserCartVariantIds.length > 0 && budiUserId) {
        await migrator.query(
          "DELETE FROM commerce.cart_items WHERE user_id = $1 AND variant_id = ANY($2::text[])",
          [budiUserId, createdOrderUserCartVariantIds]
        );
      }
      if (createdProductIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.page_impressions WHERE product_id = ANY($1::text[])",
          [createdProductIds]
        );
        await migrator.query(
          "DELETE FROM commerce.cart_items WHERE variant_id IN (SELECT id FROM commerce.product_variants WHERE product_id = ANY($1::text[]))",
          [createdProductIds]
        );
        await migrator.query(
          "DELETE FROM commerce.back_in_stock_alerts WHERE variant_id IN (SELECT id FROM commerce.product_variants WHERE product_id = ANY($1::text[]))",
          [createdProductIds]
        );
        await migrator.query(
          "DELETE FROM commerce.product_variants WHERE product_id = ANY($1::text[])",
          [createdProductIds]
        );
        await migrator.query(
          "DELETE FROM commerce.products WHERE id = ANY($1::text[])",
          [createdProductIds]
        );
      }
      for (const sku of createdSkus) {
        await migrator.query(
          "DELETE FROM commerce.notifications WHERE title LIKE $1 OR link_path LIKE $2",
          [`%${sku}%`, `%${sku}%`]
        );
      }
    } finally {
      await Promise.all([opsCtx?.close(), shopCtx?.close()]);
      await redis?.quit();
      await migrator?.end();
    }
  });

  it("applies migration 029 2x idempotently with commerce.product_variants.is_active defaulting to TRUE", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(29);
    expect(second.length).toBe(first.length);
    expect(second).toContain("029_v1110_variant_soft_delete.sql");

    const col = await migrator.query<{ data_type: string; is_nullable: string; column_default: string }>(
      `SELECT data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'commerce'
         AND table_name = 'product_variants'
         AND column_name = 'is_active'`
    );
    expect(col.rows[0]?.data_type).toBe("boolean");
    expect(col.rows[0]?.is_nullable).toBe("NO");
    expect(col.rows[0]?.column_default?.toLowerCase()).toBe("true");
  });

  it("soft-deletes colorway (never hard-deletes), blocks Basic Admin (403), blocks last colorway (409 MIN_ONE_ACTIVE_VARIANT), reactivates on re-add, and filters storefront/KPI/cart/checkout", async () => {
    const sku = `AUS-W5-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    createdSkus.push(sku);

    // 1. Create product with 2 colorways (Primary: Triple White w/ 2 sizes; Secondary: Sail / Crimson w/ 1 low-stock size)
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        skuBaseCode: sku,
        name: "Wave 5 Colorway Test Runner",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Multi-color runner created strictly for Wave 5 soft-delete testing.",
        weightGrams: 920,
        isDraft: false,
        variants: [
          {
            colorway: "Triple White",
            sizeEu: 41,
            priceIdr: 1500000,
            stockAvailable: 12,
            lowStockThreshold: 5,
          },
          {
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1500000,
            stockAvailable: 10,
            lowStockThreshold: 5,
          },
          {
            colorway: "Sail / Crimson",
            sizeEu: 42,
            priceIdr: 1750000,
            stockAvailable: 2, // low stock!
            lowStockThreshold: 5,
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      product: {
        id: string;
        skuBaseCode: string;
        seoSlug: string;
        brandOrigin: string;
        publicIds: { idA: string; idB: string };
        variants: Array<{ id: string; colorway: string; sizeEu: number; priceIdr: number; stockAvailable: number }>;
      };
    }>().product;
    createdProductIds.push(created.id);

    const crimsonVar = created.variants.find((v) => v.colorway === "Sail / Crimson")!;
    const white41Var = created.variants.find((v) => v.colorway === "Triple White" && v.sizeEu === 41)!;
    const white42Var = created.variants.find((v) => v.colorway === "Triple White" && v.sizeEu === 42)!;
    createdOrderUserCartVariantIds = [crimsonVar.id, white41Var.id];

    // 2. Customer PDP initially returns ALL active colorways aligned deterministically
    const pdpPath = `/api/store/products/${created.brandOrigin}/${created.seoSlug}-${created.publicIds.idA}-${created.publicIds.idB}`;
    const pdpBefore = await shopCtx.app.inject({ method: "GET", url: pdpPath });
    expect(pdpBefore.statusCode).toBe(200);
    const beforeVars = pdpBefore.json<{ variants: Array<{ id: string; colorway: string; sizeEu: number }> }>().variants;
    expect(beforeVars).toHaveLength(3);
    expect(new Set(beforeVars.map((v) => v.colorway))).toEqual(new Set(["Triple White", "Sail / Crimson"]));

    // 3. Low-stock KPI predicate includes active Sail / Crimson (stock 2 <= 5)
    const lowBefore = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE p.id = $1 AND ${lowStockVariantSql("p", "pv")}`,
      [created.id]
    );
    expect(lowBefore.rows[0]?.count).toBe(1);

    // 4. Customer adds Sail / Crimson to cart BEFORE deactivation (to verify checkout rejects after soft-delete)
    const addCartRes = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: budiCookie },
      payload: { variantId: crimsonVar.id, quantity: 1 },
    });
    expect(addCartRes.statusCode).toBe(201);

    // 5. Basic Admin attempting soft-delete returns 403
    const forbiddenRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}/variants/deactivate-colorway`,
      headers: { cookie: staff1Cookie },
      payload: { colorway: "Sail / Crimson" },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // 6. Manager soft-deletes "Sail / Crimson"
    const deactRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}/variants/deactivate-colorway`,
      headers: { cookie: managerCookie },
      payload: { colorway: "Sail / Crimson" },
    });
    expect(deactRes.statusCode).toBe(200);
    const deactJson = deactRes.json<{
      deactivatedCount: number;
      colorway: string;
      product: { variants: Array<{ id: string; colorway: string }> };
    }>();
    expect(deactJson.deactivatedCount).toBe(1);
    expect(deactJson.product.variants.map((v) => v.id).sort()).toEqual(
      [white41Var.id, white42Var.id].sort()
    );

    // Verify row STILL EXISTS in DB with is_active = FALSE (never hard-deleted!)
    const dbRow = await migrator.query<{ id: string; is_active: boolean }>(
      "SELECT id, is_active FROM commerce.product_variants WHERE id = $1",
      [crimsonVar.id]
    );
    expect(dbRow.rows[0]).toEqual({ id: crimsonVar.id, is_active: false });

    // Audit log written
    const audDeact = await migrator.query<{ event_type: string }>(
      `SELECT event_type FROM ops.audit_logs
       WHERE target_type = 'product' AND target_id = $1 AND event_type = 'VARIANT_COLOR_DEACTIVATED'
       LIMIT 1`,
      [sku]
    );
    expect(audDeact.rows[0]?.event_type).toBe("VARIANT_COLOR_DEACTIVATED");

    // 7. Attempting to deactivate the LAST remaining active colorway returns 409 MIN_ONE_ACTIVE_VARIANT
    const lastGuardRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}/variants/deactivate-colorway`,
      headers: { cookie: managerCookie },
      payload: { colorway: "Triple White" },
    });
    expect(lastGuardRes.statusCode).toBe(409);
    expect(lastGuardRes.json<{ error: string }>().error).toBe(
      "MIN_ONE_ACTIVE_VARIANT"
    );

    // 8. Low-stock & out-of-stock KPI predicates exclude soft-deleted Sail / Crimson
    const lowAfter = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE p.id = $1 AND ${lowStockVariantSql("p", "pv")}`,
      [created.id]
    );
    expect(lowAfter.rows[0]?.count).toBe(0);

    const oosAfter = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE p.id = $1 AND ${outOfStockVariantSql("p", "pv")}`,
      [created.id]
    );
    expect(oosAfter.rows[0]?.count).toBe(0);

    // 9. Storefront PDP excludes soft-deleted colorway and keeps active ones
    const pdpAfter = await shopCtx.app.inject({ method: "GET", url: pdpPath });
    expect(pdpAfter.statusCode).toBe(200);
    const afterVars = pdpAfter.json<{ variants: Array<{ id: string; colorway: string }> }>().variants;
    expect(afterVars).toHaveLength(2);
    expect(afterVars.every((v) => v.colorway === "Triple White")).toBe(true);

    // 10. Ops products list active variant count excludes soft-deleted rows
    const opsList = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/products?q=${encodeURIComponent(sku)}`,
      headers: { cookie: managerCookie },
    });
    expect(opsList.statusCode).toBe(200);
    const opsProd = opsList.json<{ products: Array<{ id: string; variants: Array<{ id: string }> }> }>().products.find(
      (p) => p.id === created.id
    )!;
    expect(opsProd.variants).toHaveLength(2);

    // 11. Cart add, patch & checkout reject soft-deleted variant cleanly
    const reAddCart = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: budiCookie },
      payload: { variantId: crimsonVar.id, quantity: 1 },
    });
    expect([409, 422]).toContain(reAddCart.statusCode);
    expect(reAddCart.json<{ error: string }>().error).toBe("VARIANT_INACTIVE");

    const patchCart = await shopCtx.app.inject({
      method: "PATCH",
      url: `/api/store/cart/items/${crimsonVar.id}`,
      headers: { cookie: budiCookie },
      payload: { quantity: 2 },
    });
    expect([409, 422]).toContain(patchCart.statusCode);

    const addrRes = await shopCtx.app.inject({
      method: "GET",
      url: "/api/store/addresses",
      headers: { cookie: budiCookie },
    });
    const addrId = addrRes.json<{ addresses: Array<{ id: string }> }>().addresses[0]?.id;
    const couriersRes = await shopCtx.app.inject({ method: "GET", url: "/api/store/couriers" });
    const tierId = couriersRes.json<{ couriers: Array<{ serviceTiers: Array<{ id: string }> }> }>().couriers[0]?.serviceTiers[0]?.id;
    expect(addrId).toBeTruthy();
    expect(tierId).toBeTruthy();

    const checkoutRes = await shopCtx.app.inject({
      method: "POST",
      url: "/api/store/checkout",
      headers: {
        cookie: budiCookie,
        "idempotency-key": `w5-inactive-${generateNonSequentialId(16)}`,
      },
      payload: {
        addressId: addrId,
        courierServiceId: tierId,
        paymentMethod: "ewallet",
        paymentChannel: "gopay",
      },
    });
    expect([409, 422]).toContain(checkoutRes.statusCode);
    expect(checkoutRes.json<{ error: string }>().error).toBe("VARIANT_INACTIVE");

    // 12. Re-adding a previously soft-deleted colorway/size reactivates the EXISTING row (preserving UUID!)
    const reactivateRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}`,
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        variants: [
          {
            id: white41Var.id,
            colorway: "Triple White",
            sizeEu: 41,
            priceIdr: 1500000,
            stockAvailable: 12,
            lowStockThreshold: 5,
          },
          {
            id: white42Var.id,
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1500000,
            stockAvailable: 10,
            lowStockThreshold: 5,
          },
          {
            colorway: "Sail / Crimson",
            sizeEu: 42,
            priceIdr: 1899000,
            stockAvailable: 8,
            lowStockThreshold: 5,
          },
        ],
      },
    });
    expect(reactivateRes.statusCode).toBe(200);
    const reactivatedVars = reactivateRes.json<{
      product: { variants: Array<{ id: string; colorway: string; priceIdr: number; stockAvailable: number }> };
    }>().product.variants;
    expect(reactivatedVars).toHaveLength(3);
    const reactivatedCrimson = reactivatedVars.find((v) => v.colorway === "Sail / Crimson")!;
    expect(reactivatedCrimson.id).toBe(crimsonVar.id); // exact same row ID preserved!
    expect(reactivatedCrimson.priceIdr).toBe(1899000);
    expect(reactivatedCrimson.stockAvailable).toBe(8);

    const audReact = await migrator.query<{ event_type: string }>(
      `SELECT event_type FROM ops.audit_logs
       WHERE target_type = 'product' AND target_id = $1 AND event_type = 'VARIANT_COLOR_REACTIVATED'
       LIMIT 1`,
      [sku]
    );
    expect(audReact.rows[0]?.event_type).toBe("VARIANT_COLOR_REACTIVATED");

    // 13. Colliding with an ALREADY-ACTIVE colorway/size still returns 409 DUPLICATE_VARIANT
    const dupActiveRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}`,
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        variants: [
          {
            colorway: "Sail / Crimson",
            sizeEu: 42,
            priceIdr: 1999000,
            stockAvailable: 3,
          },
        ],
      },
    });
    expect(dupActiveRes.statusCode).toBe(409);
    expect(dupActiveRes.json<{ error: string }>().error).toBe("DUPLICATE_VARIANT");
  });
});
