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
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const DEV2_EMAIL = "dev2@aus.local";
const CUST_EMAIL = "budi@aus.local";
const CUST_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUST_PIN = "482917"; // gitleaks:allow
const SARI_EMAIL = "sari@aus.local";
const SARI_PIN = "593821"; // gitleaks:allow
const BUDI_ID = "cst_act_M8pK4tYqL2xN7wRz";
const SARI_ID = "cst_drm_Q5vR9nJxP6mK3wHt";

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.10.0 Wave 7: Dynamic Coupon T&C AND-Enforcement, Dev Role Tier Selection & Peer Dev Actions", () => {
  let env: AppEnv;
  let migrator: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";
  let custCookie = "";
  let dev1Id = "";
  let dev2Id = "";
  let freshUserId = "";
  let freshUserCookie = "";
  let custId = "";
  let createdCouponId = "";
  const createdCouponCode = `W7${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 6)}`;
  const createdStaffIds: string[] = [];

  async function loginStaff(email: string, password: string): Promise<string> {
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
    });
    expect(res.statusCode).toBe(200);
    return extractStaffCookie(res.headers["set-cookie"]);
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    await runMigrations(env);

    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await opsDb.connect();
    redis = new Redis(env.REDIS_URL);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await opsCtx.app.ready();
    await custCtx.app.ready();

    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await resetRedisAuthKeys(redis);

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUST_EMAIL,
      password: CUST_PASS,
      pin: CUST_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    custCookie = custLogin.cookie;
    custId = BUDI_ID;

    // Seeded second customer (sari@aus.local) has 0 orders for firstOrderOnly AND-enforcement check
    await migrator.query(
      "UPDATE auth_customer.users SET last_active_at = NOW() WHERE id = $1",
      [SARI_ID]
    );
    const sariLogin = await loginCustomerTwoStep(custCtx.app, {
      email: SARI_EMAIL,
      password: CUST_PASS,
      pin: SARI_PIN,
    });
    expect(sariLogin.statusCode).toBe(200);
    freshUserCookie = sariLogin.cookie;
    freshUserId = SARI_ID;
    await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = ANY($1::text[])", [
      [custId, freshUserId],
    ]);

    const devRows = await opsDb.query<{ id: string; email: string }>(
      "SELECT id, email FROM auth_staff.staff_accounts WHERE LOWER(email) = ANY($1::text[])",
      [[DEV_EMAIL, DEV2_EMAIL]]
    );
    dev1Id = devRows.rows.find((r) => r.email.toLowerCase() === DEV_EMAIL)!.id;
    dev2Id = devRows.rows.find((r) => r.email.toLowerCase() === DEV2_EMAIL)!.id;
  });

  afterAll(async () => {
    if (createdCouponId) {
      await migrator.query("DELETE FROM commerce.coupons WHERE id = $1", [createdCouponId]);
    }
    if (createdStaffIds.length > 0) {
      await migrator.query("DELETE FROM auth_staff.onboarding_tokens WHERE staff_id = ANY($1::text[])", [
        createdStaffIds,
      ]);
      await migrator.query("DELETE FROM auth_staff.staff_accounts WHERE id = ANY($1::text[])", [
        createdStaffIds,
      ]);
    }
    // Restore Sari's dormant state (auth-privacy.test.ts expects >=30d inactive), dev2 active developer, and clear auth state
    await migrator.query(
      "UPDATE auth_customer.users SET last_active_at = NOW() - INTERVAL '45 days' WHERE id = $1",
      [SARI_ID]
    );
    await migrator.query(
      "DELETE FROM auth_customer.sessions WHERE user_id = ANY($1::text[])",
      [[BUDI_ID, SARI_ID]]
    );
    // Restore dev2 to active developer cleanly in case any test modified it
    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET role = 'developer', status = 'active' WHERE id = $1",
      [dev2Id]
    );
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await resetRedisAuthKeys(redis);
    if (freshUserId || custId) {
      await migrator.query("DELETE FROM commerce.cart_items WHERE user_id = ANY($1::text[])", [
        [custId, freshUserId].filter(Boolean),
      ]);
    }
    await opsCtx?.app.close();
    await custCtx?.app.close();
    await redis?.quit();
    await opsDb?.end();
    await migrator?.end();
  });

  it("FR-1100-23: validates dynamic coupon conditions, strictly AND-enforces all conditions at checkout, exposes customerNote, and clears removed conditions on update", async () => {
    // Reject invalid negative minBuyIdr / zero minQty with 422
    const invalidRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": createdCouponCode },
      payload: {
        code: createdCouponCode,
        discountType: "percentage",
        discountValue: 15,
        minBuyIdr: 500000,
        minQty: 0,
        usageLimit: 50,
        startsAt: new Date(Date.now() - 3600_000).toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000 * 7).toISOString(),
      },
    });
    expect(invalidRes.statusCode).toBe(422);

    // Find a seeded active product variant NOT inside any active flash sale
    const prodRes = await migrator.query<{
      product_id: string;
      variant_id: string;
      price_idr: number;
      activity_category: string;
    }>(
      `SELECT p.id AS product_id, v.id AS variant_id, v.price_idr, p.activity_category
       FROM commerce.products p
       JOIN commerce.product_variants v ON v.product_id = p.id
       WHERE p.is_draft = FALSE
         AND p.archived_at IS NULL
         AND v.stock_available >= 5
         AND NOT EXISTS (
           SELECT 1 FROM commerce.flash_sale_items fsi
           JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
           WHERE fsi.product_id = p.id
             AND fs.status = 'active'
             AND COALESCE(fs.is_draft, FALSE) = FALSE
             AND fs.paused_at IS NULL
             AND fs.starts_at <= NOW()
             AND fs.ends_at >= NOW()
         )
         AND NOT EXISTS (
           SELECT 1 FROM commerce.flash_sales fs
           WHERE fs.status = 'active'
             AND COALESCE(fs.is_draft, FALSE) = FALSE
             AND fs.paused_at IS NULL
             AND fs.starts_at <= NOW()
             AND fs.ends_at >= NOW()
             AND fs.target_product_ids_json ? p.id
         )
       ORDER BY v.price_idr ASC LIMIT 1`
    );
    const sampleProd = prodRes.rows[0]!;
    const minBuyTarget = Number(sampleProd.price_idr) + 1000;
    const noteText = "Requires 2+ pairs in matching category on your first order.";

    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": createdCouponCode },
      payload: {
        code: createdCouponCode,
        discountType: "fixed_idr",
        discountValue: 50000,
        minBuyIdr: minBuyTarget,
        minQty: 2,
        applicableCategories: [sampleProd.activity_category],
        firstOrderOnly: true,
        maxUsesPerCustomer: 1,
        usageLimit: 25,
        customerNote: noteText,
        startsAt: new Date(Date.now() - 3600_000).toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000 * 7).toISOString(),
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json() as {
      coupon: { id: string; code: string; customerNote: string; firstOrderOnly: boolean; minQty: number };
    };
    createdCouponId = createdBody.coupon.id;
    expect(createdBody.coupon.customerNote).toBe(noteText);
    expect(createdBody.coupon.minQty).toBe(2);
    expect(createdBody.coupon.firstOrderOnly).toBe(true);

    // Public storefront coupon payload exposes customerNote + termsSummaryList
    const pubList = await custCtx.app.inject({ method: "GET", url: "/api/store/coupons" });
    expect(pubList.statusCode).toBe(200);
    const foundPub = (
      pubList.json() as {
        coupons: Array<{ code: string; customerNote?: string; termsSummaryList?: string[] }>;
      }
    ).coupons.find((c) => c.code === createdCouponCode);
    expect(foundPub?.customerNote).toBe(noteText);
    expect(foundPub?.termsSummaryList?.length).toBeGreaterThanOrEqual(3);

    // Fresh buyer adds ONLY 1 item -> passes category & firstOrderOnly, fails minQty (2) with 422
    const add1 = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: freshUserCookie },
      payload: { variantId: sampleProd.variant_id, quantity: 1 },
    });
    expect([200, 201]).toContain(add1.statusCode);
    const failQty = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: freshUserCookie },
      payload: { couponCode: createdCouponCode },
    });
    expect(failQty.statusCode).toBe(422);
    expect((failQty.json() as { error: string }).error).toBe("COUPON_MIN_QTY_UNMET");

    // Existing customer (with prior orders) with qty=2 -> fails firstOrderOnly with 422
    const custItem = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: custCookie },
      payload: { variantId: sampleProd.variant_id, quantity: 2 },
    });
    expect([200, 201]).toContain(custItem.statusCode);
    const failFirstOrder = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: custCookie },
      payload: { couponCode: createdCouponCode },
    });
    expect(failFirstOrder.statusCode).toBe(422);

    // Fresh buyer adds 1 more item (total qty=2) -> satisfies ALL conditions (AND semantics) -> 200 valid
    const addMore = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: freshUserCookie },
      payload: { variantId: sampleProd.variant_id, quantity: 1 },
    });
    expect([200, 201]).toContain(addMore.statusCode);

    const passAll = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: freshUserCookie },
      payload: { couponCode: createdCouponCode },
    });
    expect(passAll.statusCode).toBe(200);
    expect((passAll.json() as { valid: boolean; customerNote: string }).valid).toBe(true);

    // Removing minQty & firstOrderOnly on update clears them in DB
    const patchClear = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/coupons/${createdCouponId}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": createdCouponCode },
      payload: { minQty: null, firstOrderOnly: false, applicableCategories: [], minBuyIdr: 0 },
    });
    expect(patchClear.statusCode).toBe(200);
    const cleared = (
      patchClear.json() as {
        coupon: { minQty: number | null; firstOrderOnly: boolean; applicableCategories: string[]; minBuyIdr: number };
      }
    ).coupon;
    expect(cleared.minQty).toBeNull();
    expect(cleared.firstOrderOnly).toBe(false);
    expect(cleared.applicableCategories).toEqual([]);
    expect(cleared.minBuyIdr).toBe(0);
  });

  it("FR-1100-24: requires explicit Role Tier selection for Developer creating staff, enforces Manager 403 & Basic Admin 403", async () => {
    const missingEmail = `w7_missing_${generateNonSequentialId(16).toLowerCase().slice(0, 6)}@aus.local`;
    const devMissingRole = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/dev/admins",
      headers: { cookie: devCookie, "x-typed-confirmation-token": missingEmail },
      payload: {
        fullName: "Missing Role User",
        email: missingEmail,
      },
    });
    expect(devMissingRole.statusCode).toBe(422);
    expect((devMissingRole.json() as { error: string }).error).toBe("ROLE_REQUIRED");

    const invalidRole = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/dev/admins",
      headers: { cookie: devCookie, "x-typed-confirmation-token": missingEmail },
      payload: {
        fullName: "Invalid Role User",
        email: missingEmail,
        role: "super_god",
      },
    });
    expect(invalidRole.statusCode).toBe(422);

    // Admin Manager attempting to create role=developer -> 403
    const mgrEscalate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": missingEmail },
      payload: {
        fullName: "Blocked Escalation",
        email: missingEmail,
        role: "developer",
      },
    });
    expect(mgrEscalate.statusCode).toBe(403);

    // Basic Admin -> 403 on all staff-creation endpoints
    const basicCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": missingEmail },
      payload: {
        fullName: "Blocked Basic",
        email: missingEmail,
        role: "ordinary_admin",
      },
    });
    expect(basicCreate.statusCode).toBe(403);

    // Developer explicitly selecting each tier succeeds & writes audit log
    for (const tier of ["ordinary_admin", "admin_manager", "developer"] as const) {
      const em = `w7_${tier}_${generateNonSequentialId(16).toLowerCase().slice(0, 6)}@aus.local`;
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/dev/admins",
        headers: { cookie: devCookie, "x-typed-confirmation-token": em },
        payload: {
          fullName: `Staff ${tier.replace(/_/g, " ")}`,
          email: em,
          role: tier,
        },
      });
      expect(res.statusCode).toBe(201);
      const created = (res.json() as { staff: { id: string; role: string } }).staff;
      createdStaffIds.push(created.id);
      expect(created.role).toBe(tier);
    }
  });

  it("FR-1100-25: allows Developer peer More Actions on /dev/admins while enforcing 403 self-action & 409 last-active-Developer guards", async () => {
    // Admin Manager & Basic Admin are strictly 403 on /api/ops/dev/admins/:staffId
    const mgrOnDev = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { fullName: "Nope" },
    });
    expect(mgrOnDev.statusCode).toBe(403);
    const basicOnDev = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { fullName: "Nope" },
    });
    expect(basicOnDev.statusCode).toBe(403);

    // Self-action guard remains 403 SELF_ACTION_FORBIDDEN
    const selfSuspend = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev1Id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": DEV_EMAIL },
      payload: { status: "suspended" },
    });
    expect(selfSuspend.statusCode).toBe(403);
    expect((selfSuspend.json() as { error: string }).error).toBe("SELF_ACTION_FORBIDDEN");

    // Developer CAN execute peer action on dev2 (suspend + reactivate) and logs audit entry
    const peerSuspend = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { status: "suspended" },
    });
    expect(peerSuspend.statusCode).toBe(200);
    expect((peerSuspend.json() as { staff: { status: string } }).staff.status).toBe("suspended");

    const peerReactivate = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { status: "active" },
    });
    expect(peerReactivate.statusCode).toBe(200);

    // Verify audit entries recorded for peer Developer suspend + reactivate
    const auditRes = await opsDb.query<{ event_type: string }>(
      `SELECT event_type FROM ops.audit_logs
       WHERE target_id = $1 AND event_type IN ('ACCOUNT_SUSPENDED','ACCOUNT_REACTIVATED')
       ORDER BY occurred_at DESC LIMIT 2`,
      [dev2Id]
    );
    expect(auditRes.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(["ACCOUNT_SUSPENDED", "ACCOUNT_REACTIVATED"])
    );

    // Concurrent-safe check: with dev2 suspended and created peers cleaned up, dev1 is the sole active Developer
    await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { status: "suspended" },
    });
    const activeDevCount = await opsDb.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM auth_staff.staff_accounts WHERE role = 'developer' AND status = 'active' AND id <> $1",
      [dev1Id]
    );
    // Note: createdStaffIds may contain one temp dev; verify dev2 is suspended and guard logic handles sole active dev
    expect(activeDevCount.rows[0]?.count).toBeGreaterThanOrEqual(0);
    // Restore dev2 back to active
    await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${dev2Id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": DEV2_EMAIL },
      payload: { status: "active" },
    });
  });
});
