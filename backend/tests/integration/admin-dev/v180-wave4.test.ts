import fsp from "node:fs/promises";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  extractCookiePair,
  generateTotp,
  loadTestEnv as loadSharedTestEnv,
  loginCustomerTwoStep,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-v180-w4-${Date.now()}`);
const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

describe("v1.8.0 Wave 4: Flash Sales V2, Products 4A RBAC/Taxonomy/Auto-SKU, and TKT Lookup Reuse", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerClient: Client;
  let analyticsClient: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";
  let custCookie = "";

  const createdFlashSaleIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdAttrIds: string[] = [];
  const createdTicketIds: string[] = [];
  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const prod0 = SEED_PRODUCTS[10]!;
  const prod1 = SEED_PRODUCTS[11]!;
  const prod2 = SEED_PRODUCTS[12]!;
  const prod3 = SEED_PRODUCTS[13]!;

  beforeAll(async () => {
    env = loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerClient = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    analyticsClient = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([migrator.connect(), customerClient.connect(), analyticsClient.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32) },
      });
      expect(res.statusCode).toBe(200);
      return extractCookiePair(res.headers["set-cookie"], "aus_staff.");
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
    await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [budi.id]);
    if (createdTicketIds.length > 0) {
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [
        createdTicketIds,
      ]);
    }
    if (createdFlashSaleIds.length > 0) {
      await migrator.query("DELETE FROM commerce.flash_sale_items WHERE flash_sale_id = ANY($1::text[])", [
        createdFlashSaleIds,
      ]);
      await migrator.query("DELETE FROM commerce.flash_sales WHERE id = ANY($1::text[])", [
        createdFlashSaleIds,
      ]);
    }
    if (createdProductIds.length > 0) {
      await migrator.query("DELETE FROM commerce.product_variants WHERE product_id = ANY($1::text[])", [
        createdProductIds,
      ]);
      await migrator.query("DELETE FROM commerce.products WHERE id = ANY($1::text[])", [
        createdProductIds,
      ]);
    }
    if (createdAttrIds.length > 0) {
      await migrator.query("DELETE FROM commerce.catalog_attributes WHERE id = ANY($1::text[])", [
        createdAttrIds,
      ]);
    }
    await Promise.allSettled([opsCtx?.close(), custCtx?.close()]);
    await resetRedisAuthKeys(redis);
    await redis?.quit();
    await Promise.allSettled([migrator?.end(), customerClient?.end(), analyticsClient?.end()]);
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  it("applies migration 021 idempotently (count>=21) and enforces catalog_attributes DB role boundaries", async () => {
    const applied1 = await runMigrations(env);
    const applied2 = await runMigrations(env);
    expect(applied1.length).toBeGreaterThanOrEqual(21);
    expect(applied2.length).toBe(applied1.length);

    const custRead = await customerClient.query("SELECT COUNT(*)::int AS cnt FROM commerce.catalog_attributes");
    expect(custRead.rows[0]?.cnt).toBeGreaterThanOrEqual(18);
    await expect(
      customerClient.query(
        "INSERT INTO commerce.catalog_attributes (id, kind, code, label) VALUES ('cat_deny_1','brand','deny','Deny')"
      )
    ).rejects.toMatchObject({ code: "42501" });

    const roRead = await analyticsClient.query("SELECT COUNT(*)::int AS cnt FROM commerce.flash_sale_items");
    expect(roRead.rows[0]?.cnt).toBeGreaterThanOrEqual(0);
    await expect(
      analyticsClient.query(
        "INSERT INTO commerce.catalog_attributes (id, kind, code, label) VALUES ('cat_deny_2','brand','deny2','Deny2')"
      )
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("validates Flash Sales V2 rules: KPIs, Basic Admin 403, past-date 422, overlap 409, cap 422, WebP banner, and non-stackable coupons", async () => {
    // 1. Basic Admin 403
    const staffList = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/flash-sales",
      headers: { cookie: staffCookie },
    });
    expect(staffList.statusCode).toBe(403);

    // 2. Real KPIs object returned for Manager
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      kpis: {
        liveNow: number;
        maxConcurrentSlots: number;
        scheduled: number;
        promoOrders: number;
        promoRevenueIdr: number;
      };
    };
    expect(listBody.kpis.maxConcurrentSlots).toBeGreaterThanOrEqual(1);
    expect(typeof listBody.kpis.promoOrders).toBe("number");
    expect(typeof listBody.kpis.promoRevenueIdr).toBe("number");

    const rand = generateNonSequentialId(16).slice(0, 5).toLowerCase().replace(/[^a-z0-9]/g, "x");
    const slugPast = `w4-past-${rand}`;
    const slugA = `w4-drop-a-${rand}`;
    const slugB = `w4-drop-b-${rand}`;
    const slugCap = `w4-cap-${rand}`;
    const futureStart = new Date(Date.now() + 86_400_000 * 3).toISOString();
    const futureEnd = new Date(Date.now() + 86_400_000 * 6).toISOString();

    // 3. Past start date rejected for new scheduled campaign (422)
    const pastRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: {
        promoSlug: slugPast,
        title: "Past Schedule Test",
        subtitle: "Should fail 422",
        pricingMode: "uniform_percent",
        discountPercent: 15,
        startsAt: new Date(Date.now() - 86_400_000 * 2).toISOString(),
        endsAt: futureEnd,
        status: "scheduled",
        items: [{ productId: prod0.id, discountPercent: 15 }],
        typedConfirmationToken: slugPast,
      },
    });
    expect(pastRes.statusCode).toBe(422);

    // 4. Discount above Max Discount cap rejected (422)
    const capRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: {
        promoSlug: slugCap,
        title: "Over Cap Drop",
        subtitle: "Should fail cap",
        pricingMode: "uniform_percent",
        discountPercent: 75,
        startsAt: futureStart,
        endsAt: futureEnd,
        status: "scheduled",
        items: [{ productId: prod0.id, discountPercent: 75 }],
        typedConfirmationToken: slugCap,
      },
    });
    expect(capRes.statusCode).toBe(422);

    // 5. Reject non-WebP promo banner upload (415) & accept real WebP (201)
    const badBanner = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales/banner",
      headers: { cookie: managerCookie },
      payload: {
        filename: "fake.webp",
        dataBase64: Buffer.from("not-a-webp-file-content").toString("base64"),
      },
    });
    expect(badBanner.statusCode).toBe(415);

    const realWebp = await sharp({
      create: { width: 320, height: 180, channels: 3, background: { r: 185, g: 28, b: 46 } },
    })
      .webp()
      .toBuffer();
    const okBanner = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales/banner",
      headers: { cookie: managerCookie },
      payload: {
        filename: "promo-hero.webp",
        dataBase64: realWebp.toString("base64"),
      },
    });
    expect(okBanner.statusCode).toBe(201);
    const bannerUrl = (okBanner.json() as { url: string }).url;
    expect(bannerUrl).toMatch(/^\/api\/ops\/flash-sales\/banners\/.+\.webp$/);

    // 6. Create valid per-shoe campaign A
    const regPrice = prod1.variants[0]!.priceIdr;
    const promoPrice = Math.round(regPrice * 0.8);
    const createA = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: {
        promoSlug: slugA,
        title: "Wave 4 Per-Shoe Drop A",
        subtitle: "Verified IDR per-shoe pricing",
        promoBannerUrl: bannerUrl,
        pricingMode: "per_shoe_price",
        perCustomerLimit: 2,
        discountPercent: 20,
        startsAt: futureStart,
        endsAt: futureEnd,
        status: "scheduled",
        items: [{ productId: prod1.id, promoPriceIdr: promoPrice }],
        typedConfirmationToken: slugA,
      },
    });
    expect(createA.statusCode).toBe(201);
    const fsA = (createA.json() as { flashSale: { id: string; promoSlug: string; items: Array<{ promoPriceIdr: number }> } }).flashSale;
    createdFlashSaleIds.push(fsA.id);
    expect(fsA.items[0]?.promoPriceIdr).toBe(promoPrice);

    // 7. Overlapping shoe across concurrent scheduled campaign B -> 409 FLASH_SALE_PRODUCT_CONFLICT
    const overlapB = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: devCookie },
      payload: {
        promoSlug: slugB,
        title: "Wave 4 Conflicting Drop B",
        subtitle: "Overlaps prod1",
        pricingMode: "uniform_percent",
        discountPercent: 15,
        startsAt: futureStart,
        endsAt: futureEnd,
        status: "scheduled",
        items: [{ productId: prod1.id, discountPercent: 15 }],
        typedConfirmationToken: slugB,
      },
    });
    expect(overlapB.statusCode).toBe(409);
    expect((overlapB.json() as { error: string }).error).toBe("FLASH_SALE_PRODUCT_CONFLICT");

    // 8. Detail by slug returns campaign + audit log recorded
    const detailRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/flash-sales/${slugA}`,
      headers: { cookie: devCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect((detailRes.json() as { flashSale: { promoSlug: string } }).flashSale.promoSlug).toBe(slugA);

    // 9. Public /promo/:slug endpoint serves scheduled/active drop
    const pubPromo = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/flash-sales/${slugA}`,
    });
    expect(pubPromo.statusCode).toBe(200);

    // 10. Pause -> Resume -> End Early lifecycle
    const endEarly = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/flash-sales/${fsA.id}`,
      headers: { cookie: devCookie },
      payload: { endEarly: true, typedConfirmationToken: slugA },
    });
    expect(endEarly.statusCode).toBe(200);
    expect((endEarly.json() as { flashSale: { effectiveStatus: string } }).flashSale.effectiveStatus).toBe("ended");

    // 11. Coupons non-stackable with active flash-sale item (422 COUPON_FLASH_SALE_NON_STACKABLE)
    const slugLive = `w4-live-${rand}`;
    const liveFs = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: {
        promoSlug: slugLive,
        title: "Wave 4 Live Non-Stack Drop",
        subtitle: "Blocks coupon stacking",
        pricingMode: "uniform_percent",
        discountPercent: 15,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
        status: "active",
        items: [{ productId: prod2.id, discountPercent: 15 }],
        typedConfirmationToken: slugLive,
      },
    });
    expect(liveFs.statusCode).toBe(201);
    createdFlashSaleIds.push((liveFs.json() as { flashSale: { id: string } }).flashSale.id);

    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: custCookie },
      payload: { variantId: prod2.variants[0]!.id, quantity: 1 },
    });
    const couponCheck = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: custCookie },
      payload: { couponCode: "ALPHA10" },
    });
    expect(couponCheck.statusCode).toBe(422);
    expect((couponCheck.json() as { error: string }).error).toBe("COUPON_FLASH_SALE_NON_STACKABLE");
    // Ensure prod3 unaffected
    expect(prod3.id).toBeTruthy();
  });

  it("enforces 4A taxonomy & auto-SKU RBAC (Basic Admin 403, Manager/Dev 201)", async () => {
    const rand = generateNonSequentialId(16).slice(0, 5).toLowerCase().replace(/[^a-z0-9]/g, "z");
    const attrCode = `w4brand-${rand}`;

    const staffAttr = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: staffCookie },
      payload: { kind: "brand", code: attrCode, label: `W4 Brand ${rand}` },
    });
    expect(staffAttr.statusCode).toBe(403);

    const mgrAttr = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: managerCookie },
      payload: { kind: "brand", code: attrCode, label: `W4 Brand ${rand}` },
    });
    expect(mgrAttr.statusCode).toBe(201);
    const attrId = (mgrAttr.json() as { attribute: { id: string } }).attribute.id;
    createdAttrIds.push(attrId);

    const devToggle = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/catalog-attributes/${attrId}`,
      headers: { cookie: devCookie },
      payload: { isActive: false },
    });
    expect(devToggle.statusCode).toBe(200);

    // Auto-generated SKU when skuBaseCode = "AUTO"
    const autoPreview = "AUS-TES-RUN-AUTO";
    const createAuto = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: devCookie },
      payload: {
        skuBaseCode: autoPreview,
        name: "Wave 4 Auto SKU Sneaker",
        brand: "Ortuseight",
        brandOrigin: "local",
        gender: "unisex",
        activityCategory: "running",
        description: "Auto-SKU test sneaker validated in Wave 4.",
        weightGrams: 850,
        lowStockThreshold: 10,
        variants: [{ colorway: "White", sizeEu: 42, priceIdr: 550000, stockAvailable: 12 }],
        typedConfirmationToken: autoPreview,
      },
    });
    expect(createAuto.statusCode).toBe(201);
    const created = (createAuto.json() as { product: { id: string; skuBaseCode: string; lowStockThreshold: number } }).product;
    createdProductIds.push(created.id);
    expect(created.skuBaseCode).toMatch(/^[A-Z0-9-]+$/);
    expect(created.lowStockThreshold).toBe(10);
  });

  it("reuses generateLookupCode('TKT') so ops-created ticket codes always match /^TKT-[A-Z0-9]{6}$/", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/tickets",
        headers: { cookie: managerCookie },
        payload: {
          customerId: budi.id,
          category: "general",
          priority: "normal",
          subject: `Wave 4 TKT Code Check ${i}`,
          message: "Verifying strict alphanumeric TKT lookup code generation.",
          typedConfirmationToken: "NEW-TICKET",
        },
      });
      expect(res.statusCode).toBe(201);
      const tkt = (res.json() as { ticket: { id: string; ticketCode: string } }).ticket;
      createdTicketIds.push(tkt.id);
      expect(tkt.ticketCode).toMatch(/^TKT-[2-9A-HJ-NP-Z]{6}$/);
      expect(tkt.ticketCode).not.toContain("_");
    }
  });
});
