import fsp from "node:fs/promises";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv as loadSharedTestEnv,
  loginCustomerTwoStep,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-v160-w2-${Date.now()}`);
const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.6.0 Wave 2: Coupons drafts/CSV/settings, Flash Sales pause/rules & Couriers bulk rates/tiers", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerClient: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;
  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";
  let custCookie = "";

  const createdCouponIds: string[] = [];
  const createdFlashSaleIds: string[] = [];
  const createdCourierIds: string[] = [];
  const savedSettings = new Map<string, unknown>();
  const savedSeedTierRates: Array<{ id: string; base_rate_idr: number; is_active: boolean }> = [];
  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const seedProd = SEED_PRODUCTS[0]!;
  const seedVar0 = seedProd.variants[0]!;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerClient = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    await Promise.all([migrator.connect(), customerClient.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    for (const key of ["coupon_settings", "promo_rules", "shipping_rules"]) {
      const r = await migrator.query<{ value_json: unknown }>(
        "SELECT value_json FROM ops.platform_settings WHERE key = $1",
        [key]
      );
      if (r.rows[0]) savedSettings.set(key, r.rows[0].value_json);
    }

    const tiersRes = await migrator.query<{ id: string; base_rate_idr: string; is_active: boolean }>(
      "SELECT id, base_rate_idr, is_active FROM commerce.courier_service_tiers LIMIT 2"
    );
    for (const row of tiersRes.rows) {
      savedSeedTierRates.push({
        id: row.id,
        base_rate_idr: Number(row.base_rate_idr),
        is_active: row.is_active,
      });
    }

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });

    const loginStaff = async (email: string, password: string) => {
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1", [email]);
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staffCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: budi.email,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    custCookie = custLogin.cookie;
  });

  afterAll(async () => {
    for (const [key, val] of savedSettings.entries()) {
      await migrator.query(
        "UPDATE ops.platform_settings SET value_json = $2::jsonb WHERE key = $1",
        [key, JSON.stringify(val)]
      );
    }
    for (const t of savedSeedTierRates) {
      await migrator.query(
        "UPDATE commerce.courier_service_tiers SET base_rate_idr = $2, is_active = $3 WHERE id = $1",
        [t.id, t.base_rate_idr, t.is_active]
      );
    }
    await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [budi.id]);
    if (createdCouponIds.length > 0) {
      await migrator.query("DELETE FROM commerce.coupons WHERE id = ANY($1::text[])", [createdCouponIds]);
    }
    if (createdFlashSaleIds.length > 0) {
      await migrator.query("DELETE FROM commerce.flash_sales WHERE id = ANY($1::text[])", [createdFlashSaleIds]);
    }
    if (createdCourierIds.length > 0) {
      await migrator.query("DELETE FROM commerce.courier_service_tiers WHERE courier_id = ANY($1::text[])", [createdCourierIds]);
      await migrator.query("DELETE FROM commerce.couriers WHERE id = ANY($1::text[])", [createdCourierIds]);
    }
    await Promise.allSettled([opsCtx?.close(), custCtx?.close()]);
    await resetRedisAuthKeys(redis);
    await redis?.quit();
    await Promise.allSettled([migrator?.end(), customerClient?.end()]);
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  it("seeds coupon_settings, promo_rules, and shipping_rules in ops.platform_settings with SELECT-only customer grant", async () => {
    const readRes = await customerClient.query<{ key: string }>(
      "SELECT key FROM ops.platform_settings WHERE key IN ('coupon_settings','promo_rules','shipping_rules') ORDER BY key ASC"
    );
    expect(readRes.rows.map((r) => r.key)).toEqual([
      "coupon_settings",
      "promo_rules",
      "shipping_rules",
    ]);
    await expect(
      customerClient.query(
        "UPDATE ops.platform_settings SET value_json = '{}'::jsonb WHERE key = 'coupon_settings'"
      )
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("handles coupon drafts (excluded from storefront & checkout), formula-safe CSV export, and coupon_settings RBAC", async () => {
    const draftCode = `W2DRF${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "A")}`;
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie },
      payload: {
        code: draftCode,
        termsSummary: "=CMD|' /C calc'!A0 formula draft promo",
        discountType: "fixed_idr",
        discountValue: 25000,
        minOrderIdr: 100000,
        perUserLimit: 1,
        globalUsageLimit: 50,
        startsAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2027-06-01T00:00:00.000Z",
        isDraft: true,
        isActive: false,
        typedConfirmationToken: draftCode,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdCoupon = (createRes.json() as { coupon: { id: string; isDraft: boolean; isActive: boolean } }).coupon;
    expect(createdCoupon.isDraft).toBe(true);
    expect(createdCoupon.isActive).toBe(false);
    createdCouponIds.push(createdCoupon.id);

    // Draft coupon must NOT appear in storefront public list
    const storeList = await custCtx.app.inject({ method: "GET", url: "/api/store/coupons" });
    expect(storeList.statusCode).toBe(200);
    const storeCodes = (storeList.json() as { coupons: Array<{ code: string }> }).coupons.map((c) => c.code);
    expect(storeCodes).not.toContain(draftCode);

    // Add item to cart and verify checkout coupon validation rejects draft
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: custCookie },
      payload: { variantId: seedVar0.id, quantity: 1 },
    });
    const validateDraft = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: custCookie },
      payload: { couponCode: draftCode },
    });
    expect(validateDraft.statusCode).toBe(422);

    // v1.8.0 FR-180-12: Coupons export/report strictly gated to Admin Manager & Developer (Basic Admin -> 403)
    const basicExportRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/coupons/export",
      headers: { cookie: staffCookie },
    });
    expect(basicExportRes.statusCode).toBe(403);

    // Formula-safe CSV export for Admin Manager
    const exportRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/coupons/report?format=csv",
      headers: { cookie: managerCookie },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("text/csv");
    expect(exportRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(exportRes.body).toContain("'=CMD|' /C calc'!A0 formula draft promo");

    // Settings GET/PATCH (v1.8.0: Basic Admin 403, Admin Manager & Developer 200)
    const getSettings = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/coupons/settings",
      headers: { cookie: devCookie },
    });
    expect(getSettings.statusCode).toBe(200);

    const basicPatchSettings = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/coupons/settings",
      headers: { cookie: staffCookie },
      payload: {
        allowStacking: false,
        defaultPerUserLimit: 2,
        expiringSoonDays: 21,
        defaultMinOrderIdr: 200000,
        typedConfirmationToken: "COUPON-SETTINGS",
      },
    });
    expect(basicPatchSettings.statusCode).toBe(403);

    const devPatchSettings = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/coupons/settings",
      headers: { cookie: devCookie },
      payload: {
        allowStacking: false,
        defaultPerUserLimit: 2,
        expiringSoonDays: 21,
        defaultMinOrderIdr: 200000,
        typedConfirmationToken: "COUPON-SETTINGS",
      },
    });
    expect(devPatchSettings.statusCode).toBe(200);

    const mgrPatchSettings = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/coupons/settings",
      headers: { cookie: managerCookie },
      payload: {
        allowStacking: false,
        defaultPerUserLimit: 2,
        expiringSoonDays: 21,
        defaultMinOrderIdr: 200000,
        typedConfirmationToken: "COUPON-SETTINGS",
      },
    });
    expect(mgrPatchSettings.statusCode).toBe(200);
    expect(
      (mgrPatchSettings.json() as { settings: { expiringSoonDays: number } }).settings.expiringSoonDays
    ).toBe(21);
  });

  it("supports flash sale pause/resume excluding paused sales from storefront, plus promo_rules RBAC", async () => {
    const slug = `w2-pause-${generateNonSequentialId(16).slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "a")}`;
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: {
        promoSlug: slug,
        title: "Wave 2 Pause Test Drop",
        bannerSubtitle: "Testing live pause exclusion",
        campaignType: "flash_sale",
        bannerUrl: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        discountPercent: 25,
        startsAt: new Date(Date.now() - 3600_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000 * 5).toISOString(),
        status: "active",
        productIds: [SEED_PRODUCTS[16]?.id ?? seedProd.id],
        typedConfirmationToken: slug,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const fsId = (createRes.json() as { flashSale: { id: string; effectiveStatus: string } }).flashSale.id;
    createdFlashSaleIds.push(fsId);

    // Pause the sale
    const pauseRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/flash-sales/${fsId}`,
      headers: { cookie: managerCookie },
      payload: {
        paused: true,
        typedConfirmationToken: slug,
      },
    });
    expect(pauseRes.statusCode).toBe(200);
    const paused = (pauseRes.json() as { flashSale: { isPaused: boolean; effectiveStatus: string } }).flashSale;
    expect(paused.isPaused).toBe(true);
    expect(paused.effectiveStatus).toBe("paused");

    // Storefront active endpoint must NOT return paused campaign
    const storeActive = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/flash-sales/active",
    });
    expect(storeActive.statusCode).toBe(200);
    const activeSlug = (storeActive.json() as { flashSale: { promoSlug: string } | null }).flashSale?.promoSlug;
    expect(activeSlug).not.toBe(slug);

    // Resume the sale
    const resumeRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/flash-sales/${fsId}`,
      headers: { cookie: managerCookie },
      payload: {
        paused: false,
        typedConfirmationToken: slug,
      },
    });
    expect(resumeRes.statusCode).toBe(200);
    expect(
      (resumeRes.json() as { flashSale: { isPaused: boolean; effectiveStatus: string } }).flashSale.isPaused
    ).toBe(false);

    // Promo rules RBAC: ordinary_admin 403, manager 200
    const admRules = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/flash-sales/settings",
      headers: { cookie: staffCookie },
      payload: {
        maxDiscountPercent: 40,
        maxConcurrentActive: 2,
        requireBannerPreview: true,
        allowCouponOverlap: false,
        typedConfirmationToken: "PROMO-RULES",
      },
    });
    expect(admRules.statusCode).toBe(403);

    const mgrRules = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/flash-sales/settings",
      headers: { cookie: managerCookie },
      payload: {
        maxDiscountPercent: 40,
        maxConcurrentActive: 2,
        requireBannerPreview: true,
        allowCouponOverlap: false,
        typedConfirmationToken: "PROMO-RULES",
      },
    });
    expect(mgrRules.statusCode).toBe(200);
  });

  it("supports courier bulk rate updates (integer IDR), metadata, tier disable exclusion from checkout, and shipping_rules RBAC", async () => {
    const code = `W2C${generateNonSequentialId(16).slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    const crrRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload: {
        courierCode: code,
        courierName: "Wave2 Test Express",
        isActive: true,
        coverageRegion: "java_bali",
        trackingMode: "auto_awb",
        priority: 9,
        notes: "Test courier",
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 15000,
            etaMinDays: 2,
            etaMaxDays: 3,
            isActive: true,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(crrRes.statusCode).toBe(201);
    const createdCrr = (
      crrRes.json() as {
        courier: { id: string; coverageRegion: string; serviceTiers: Array<{ id: string }> };
      }
    ).courier;
    expect(createdCrr.coverageRegion).toBe("java_bali");
    createdCourierIds.push(createdCrr.id);
    const tierId = createdCrr.serviceTiers[0]!.id;

    // Reject negative/float bulk rates
    const badBulk = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/bulk-rates",
      headers: { cookie: managerCookie },
      payload: {
        updates: [{ tierId, baseRateIdr: 15500.5 }],
        typedConfirmationToken: "BULK-RATES",
      },
    });
    expect(badBulk.statusCode).toBe(422);

    // v1.7.0 FR-add-13: Developer allowed on courier technical config; Basic Admin forbidden (403)
    const staffBulk = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/bulk-rates",
      headers: { cookie: staffCookie },
      payload: {
        updates: [{ tierId, baseRateIdr: 18000 }],
        typedConfirmationToken: "BULK-RATES",
      },
    });
    expect(staffBulk.statusCode).toBe(403);

    const devBulk = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/bulk-rates",
      headers: { cookie: devCookie },
      payload: {
        updates: [{ tierId, baseRateIdr: 18000 }],
        typedConfirmationToken: "BULK-RATES",
      },
    });
    expect(devBulk.statusCode).toBe(200);

    // Valid integer IDR bulk rate update
    const okBulk = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/bulk-rates",
      headers: { cookie: managerCookie },
      payload: {
        updates: [{ tierId, baseRateIdr: 18000 }],
        typedConfirmationToken: "BULK-RATES",
      },
    });
    expect(okBulk.statusCode).toBe(200);

    // Disable tier and verify excluded from storefront GET /api/store/couriers
    const disableTier = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/couriers/${createdCrr.id}`,
      headers: { cookie: managerCookie },
      payload: {
        serviceTiers: [
          {
            id: tierId,
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 18000,
            etaMinDays: 2,
            etaMaxDays: 3,
            isActive: false,
          },
        ],
        typedConfirmationToken: code,
      },
    });
    expect(disableTier.statusCode).toBe(200);

    const storeCouriers = await custCtx.app.inject({ method: "GET", url: "/api/store/couriers" });
    expect(storeCouriers.statusCode).toBe(200);
    const matchedCourier = (
      storeCouriers.json() as {
        couriers: Array<{ id: string; serviceTiers: Array<{ id: string }> }>;
      }
    ).couriers.find((c) => c.id === createdCrr.id);
    expect(matchedCourier).toBeUndefined();

    // Shipping rules settings RBAC (v1.7.0 FR-add-13: Admin Manager & Developer allowed; Basic Admin -> 403)
    const staffShipRules = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/settings",
      headers: { cookie: staffCookie },
      payload: {
        defaultRegion: "nationwide",
        autoAwbEnabled: true,
        freeShippingThresholdIdr: 1000000,
        insuranceRequiredAboveIdr: 2000000,
        typedConfirmationToken: "SHIPPING-RULES",
      },
    });
    expect(staffShipRules.statusCode).toBe(403);

    const devShipRules = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/settings",
      headers: { cookie: devCookie },
      payload: {
        defaultRegion: "nationwide",
        autoAwbEnabled: true,
        freeShippingThresholdIdr: 1000000,
        insuranceRequiredAboveIdr: 2000000,
        typedConfirmationToken: "SHIPPING-RULES",
      },
    });
    expect(devShipRules.statusCode).toBe(200);

    const mgrShipRules = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/settings",
      headers: { cookie: managerCookie },
      payload: {
        defaultRegion: "nationwide",
        autoAwbEnabled: true,
        freeShippingThresholdIdr: 1000000,
        insuranceRequiredAboveIdr: 2000000,
        typedConfirmationToken: "SHIPPING-RULES",
      },
    });
    expect(mgrShipRules.statusCode).toBe(200);
  });
});
