import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateNonSequentialId, type AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.7.0 Wave 1: Basic Admin 403 locks, forward-only order guard, and categorized Notification Bell", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;

  let basicAdminCookie = "";
  let managerCookie = "";
  let devCookie = "";

  const createdProductIds: string[] = [];
  const createdCouponCodes: string[] = [];
  const createdOrderIds: string[] = [];
  const createdNotifIds: string[] = [];
  let testOrderToken = "";
  let testOrderLookup = "";

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    ctx = await buildAdminDevApp({ env });

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    basicAdminCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    const custRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users ORDER BY id ASC LIMIT 1"
    );
    const ordId = `ord_w170_${generateNonSequentialId(16)}`;
    testOrderToken = `otk_w170_${generateNonSequentialId(16)}`;
    testOrderLookup = `AUS-W${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 5)}`;
    createdOrderIds.push(ordId);

    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at,
         merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, shipping_province,
         shipping_snapshot_enc, idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'shipped','qris','paid','SBX-W170',NOW() + INTERVAL '30 minutes',NOW(),
         500000,500000,15000,'flat_idr',2500,2500,'exclusive',11.00,55000,572500,
         'JNE','REG','DKI Jakarta','{}',$5
       )`,
      [ordId, testOrderToken, testOrderLookup, custRes.rows[0]!.id, `idk_${ordId}`]
    );
  });

  afterAll(async () => {
    await ctx?.close();
    if (createdNotifIds.length > 0) {
      await migrator.query("DELETE FROM ops.notifications WHERE id = ANY($1::text[])", [
        createdNotifIds,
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
    if (createdCouponCodes.length > 0) {
      await migrator.query("DELETE FROM commerce.coupons WHERE code = ANY($1::text[])", [
        createdCouponCodes,
      ]);
    }
    if (createdOrderIds.length > 0) {
      await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
        createdOrderIds,
      ]);
    }
    await migrator.query("DELETE FROM ops.notifications WHERE metadata_json->>'testRun' = 'v170-w1'");
    await migrator.end();
    redis?.disconnect();
  });

  it("blocks Basic Admin (ordinary_admin) with 403 on all Insights and Management & Audit endpoints", async () => {
    const blockedUrls = [
      "/api/ops/analytics/overview",
      "/api/ops/reports/preview",
      "/api/ops/staff",
      "/api/ops/settings",
      "/api/ops/audit/orders",
      "/api/ops/audit/products",
      "/api/ops/audit/chats",
      "/api/ops/dev/admins",
      "/api/ops/dev/fees",
      "/api/ops/dev/audit",
      "/api/ops/dev/customers",
    ];
    for (const url of blockedUrls) {
      const res = await ctx.app.inject({
        method: "GET",
        url,
        headers: { cookie: basicAdminCookie },
      });
      expect(res.statusCode, `Expected 403 for Basic Admin on ${url}`).toBe(403);
    }

    // Admin Manager retains access to Settings (200), but Chat Audit is now Developer-only (403, FR-1100-30)
    const mgrSettings = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/settings",
      headers: { cookie: managerCookie },
    });
    expect(mgrSettings.statusCode).toBe(200);
    const mgrAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/audit/chats",
      headers: { cookie: managerCookie },
    });
    expect(mgrAudit.statusCode).toBe(403);
  });

  it("rejects backward order transitions with 422 BACKWARD_ORDER_TRANSITION", async () => {
    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: basicAdminCookie },
      payload: {
        targetStatus: "packing",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(res.statusCode).toBe(422);
    expect((res.json() as { error: string }).error).toBe("BACKWARD_ORDER_TRANSITION");
  });

  it("emits categorized role-scoped notifications into ops.notifications and supports filter + mark-read endpoints", async () => {
    const sku = `W170-${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 5)}`;
    const prodRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: sku,
        name: "Wave 170 Test Sneaker",
        brand: "Alpha",
        brandOrigin: "local",
        gender: "unisex",
        description: "Test sneaker for Wave 170 notification bell.",
        weightGrams: 800,
        variants: [
          {
            colorway: "Ivory",
            sizeEu: 42,
            priceIdr: 499000,
            stockAvailable: 12,
            lowStockThreshold: 5,
          },
        ],
        typedConfirmationToken: sku,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const createdProdId = (prodRes.json() as { product: { id: string } }).product.id;
    createdProductIds.push(createdProdId);

    const couponCode = `W17${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 5)}`;
    createdCouponCodes.push(couponCode);
    const couponRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie },
      payload: {
        code: couponCode,
        termsSummary: "Wave 170 notification test coupon.",
        discountType: "fixed_idr",
        discountValue: 25000,
        minOrderIdr: 200000,
        perUserLimit: 1,
        globalUsageLimit: 10,
        startsAt: new Date(Date.now() - 3600_000).toISOString(),
        expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        isActive: true,
        isDraft: false,
        typedConfirmationToken: couponCode,
      },
    });
    expect(couponRes.statusCode).toBe(201);

    // Report export triggers report notification visible to Manager & Developer, hidden from Basic Admin
    const reportRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: {
        format: "csv",
        startDate: "2026-12-01",
        endDate: "2026-12-20",
      },
    });
    expect(reportRes.statusCode).toBe(200);

    // Clean up near-expiry notifications created during test after verifying
    const adminNotifsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/notifications",
      headers: { cookie: basicAdminCookie },
    });
    expect(adminNotifsRes.statusCode).toBe(200);
    const adminBody = adminNotifsRes.json() as {
      unreadCount: number;
      categoryCounts: Record<string, number>;
      grouped: Record<string, unknown[]>;
      notifications: Array<{ id: string; category: string; eventType: string; title: string }>;
    };
    expect(adminBody.notifications.some((n) => n.category === "products" && n.title.includes(sku))).toBe(true);
    expect(adminBody.notifications.some((n) => n.category === "coupons" && n.title.includes(couponCode))).toBe(true);
    expect(adminBody.notifications.some((n) => n.category === "reports")).toBe(false);
    expect(adminBody.notifications.some((n) => n.category === "pii_vault")).toBe(false);

    const devNotifsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/notifications?category=reports",
      headers: { cookie: devCookie },
    });
    expect(devNotifsRes.statusCode).toBe(200);
    const devBody = devNotifsRes.json() as {
      notifications: Array<{ id: string; category: string; eventType: string }>;
    };
    expect(devBody.notifications.length).toBeGreaterThanOrEqual(1);
    expect(devBody.notifications.every((n) => n.category === "reports")).toBe(true);

    const targetNotif = adminBody.notifications.find((n) => n.title.includes(sku))!;
    createdNotifIds.push(targetNotif.id);
    const readOneRes = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/notifications/${targetNotif.id}/read`,
      headers: { cookie: basicAdminCookie },
    });
    expect(readOneRes.statusCode).toBe(200);

    const readAllRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/notifications/read-all",
      headers: { cookie: basicAdminCookie },
    });
    expect(readAllRes.statusCode).toBe(200);

    await migrator.query("DELETE FROM ops.notifications WHERE title LIKE $1 OR title LIKE $2 OR title LIKE $3", [
      `%${sku}%`,
      `%${couponCode}%`,
      "%Sales Report%",
    ]);
  });
});
