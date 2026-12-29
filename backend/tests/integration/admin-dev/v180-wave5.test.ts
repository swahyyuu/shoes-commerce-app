import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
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
  extractCookiePair,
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
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

async function fetchLatestMailpitCode(toEmail: string, timeoutMs = 4000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const target = toEmail.trim().toLowerCase();
  while (Date.now() < deadline) {
    const res = await fetch("http://127.0.0.1:8025/api/v1/messages?limit=30");
    if (res.ok) {
      const data = (await res.json()) as {
        messages?: Array<{
          ID: string;
          To?: Array<{ Address?: string }>;
          Snippet?: string;
        }>;
      };
      const match = (data.messages ?? []).find((m) =>
        (m.To ?? []).some((t) => (t.Address ?? "").toLowerCase() === target)
      );
      if (match) {
        const msgRes = await fetch(`http://127.0.0.1:8025/api/v1/message/${match.ID}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as { Text?: string };
          const codeMatch = /\b(\d{6})\b/.exec(msg.Text ?? match.Snippet ?? "");
          if (codeMatch?.[1]) return codeMatch[1];
        }
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`No 6-digit verification code found in Mailpit for ${toEmail}`);
}

describe("v1.8.0 Wave 5: Coupons T&C & Reports, Staff Username + Email OTP, PII Customer Search & Hardening", () => {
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

  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const sari = SEED_CUSTOMER_PERSONAS[1]!;
  const prodA = SEED_PRODUCTS[14]!;
  const prodB = SEED_PRODUCTS[15]!;
  const createdCouponIds: string[] = [];
  const createdStaffIds: string[] = [];
  const createdRequestIds: string[] = [];
  const preNotifIds = new Set<string>();

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerClient = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    analyticsClient = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([migrator.connect(), customerClient.connect(), analyticsClient.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const notifs = await migrator.query<{ id: string }>("SELECT id FROM ops.notifications");
    for (const r of notifs.rows) preNotifIds.add(r.id);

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
    for (const id of createdRequestIds) {
      await migrator.query("DELETE FROM ops.pii_breakglass_grants WHERE id = $1", [id]).catch(() => undefined);
      await migrator.query("DELETE FROM ops.pii_access_requests WHERE id = $1", [id]).catch(() => undefined);
    }
    for (const id of createdCouponIds) {
      await migrator.query("DELETE FROM commerce.coupons WHERE id = $1", [id]).catch(() => undefined);
    }
    for (const id of createdStaffIds) {
      await migrator.query("DELETE FROM auth_staff.staff_sessions WHERE staff_id = $1", [id]).catch(() => undefined);
      await migrator.query("DELETE FROM auth_staff.onboarding_tokens WHERE staff_id = $1", [id]).catch(() => undefined);
      await migrator.query("DELETE FROM ops.staff_verification_codes WHERE staff_id = $1", [id]).catch(() => undefined);
      await migrator.query("DELETE FROM auth_staff.staff_accounts WHERE id = $1", [id]).catch(() => undefined);
    }
    await migrator
      .query("DELETE FROM ops.notifications WHERE id <> ALL($1::text[])", [Array.from(preNotifIds)])
      .catch(() => undefined);
    await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: custCookie } }).catch(() => undefined);
    await Promise.allSettled([
      opsCtx?.close(),
      custCtx?.close(),
      migrator?.end(),
      customerClient?.end(),
      analyticsClient?.end(),
    ]);
    redis?.disconnect();
  });

  it("verifies migration 022 is 2x idempotent and protects ops.staff_verification_codes with least-privilege roles", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(22);
    expect(second.length).toBe(first.length);
    expect(second).toContain("022_v180_staff_username_email_otp_coupon_terms_pii_scope.sql");

    await expect(
      customerClient.query("SELECT * FROM ops.staff_verification_codes LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      analyticsClient.query("SELECT * FROM ops.staff_verification_codes LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("enforces structured coupon T&C (minBuyIdr & applicableProductIds) at checkout and multi-format Generate Report RBAC", async () => {
    const code = `W5TC${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "A")}`;
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie },
      payload: {
        code,
        termsSummary: `Special <script>alert(1)</script> promo for ${prodA.name}`,
        discountType: "fixed_idr",
        discountValue: 50000,
        minBuyIdr: 2_000_000,
        applicableProductIds: [prodA.id],
        termsJson: { perCustomerLimit: 2, customRules: "Non-stackable with Flash Sale" },
        perUserLimit: 2,
        globalUsageLimit: 100,
        startsAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2028-01-01T00:00:00.000Z",
        isActive: true,
        isDraft: false,
        typedConfirmationToken: code,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = (createRes.json() as {
      coupon: { id: string; minBuyIdr: number; applicableProductIds: string[] };
    }).coupon;
    createdCouponIds.push(created.id);
    expect(created.minBuyIdr).toBe(2_000_000);
    expect(created.applicableProductIds).toEqual([prodA.id]);

    // Ensure cart starts clean
    await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: custCookie } });

    // Non-matching product B -> 422
    const varB = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.product_variants WHERE product_id = $1 AND stock_available >= 2 LIMIT 1",
      [prodB.id]
    );
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: custCookie },
      payload: { variantId: varB.rows[0]!.id, quantity: 1 },
    });
    const wrongProd = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: custCookie },
      payload: { couponCode: code },
    });
    expect(wrongProd.statusCode).toBe(422);

    // Matching product A, below minBuyIdr -> 422
    const varA = await migrator.query<{ id: string; price_idr: string }>(
      "SELECT id, price_idr::text FROM commerce.product_variants WHERE product_id = $1 AND stock_available >= 1 ORDER BY price_idr ASC LIMIT 1",
      [prodA.id]
    );
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: custCookie },
      payload: { variantId: varA.rows[0]!.id, quantity: 1 },
    });
    const priceA = Number(varA.rows[0]!.price_idr);
    if (priceA < 2_000_000) {
      const belowMin = await custCtx.app.inject({
        method: "POST",
        url: "/api/store/coupons/validate",
        headers: { cookie: custCookie },
        payload: { couponCode: code },
      });
      expect(belowMin.statusCode).toBe(422);
    }

    // Generate Report: Basic Admin -> 403; Manager & Developer -> 200 (.csv, .html, .pdf)
    const basicRep = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/coupons/report?format=html",
      headers: { cookie: staffCookie },
    });
    expect(basicRep.statusCode).toBe(403);

    for (const fmt of ["csv", "html", "pdf"] as const) {
      const rep = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/coupons/report?format=${fmt}`,
        headers: { cookie: fmt === "pdf" ? devCookie : managerCookie },
      });
      expect(rep.statusCode).toBe(200);
      expect(String(rep.headers["x-content-type-options"])).toBe("nosniff");
      expect(String(rep.headers["content-disposition"])).toContain("attachment;");
      expect(rep.body).not.toContain(budi.email);
      if (fmt === "html") {
        expect(rep.body.toLowerCase()).not.toContain("<script");
        expect(rep.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      }
      if (fmt === "pdf") {
        expect(rep.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      }
    }

    // Verify reports bell notification was emitted
    const repNotif = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/notifications?category=reports",
      headers: { cookie: devCookie },
    });
    expect(repNotif.statusCode).toBe(200);
    expect(repNotif.body).toContain("Coupons Report Generated");
  });

  it("supports unique staff username, Mailpit email-OTP staff creation, and self-service OTP password change", async () => {
    const suffix = generateNonSequentialId(16).slice(0, 6).toLowerCase();
    const newEmail = `w5staff-${suffix}@aus.local`;
    const newUsername = `w5user.${suffix}`;
    const initPassword = `InitW5!Pass${suffix}`; // gitleaks:allow
    const changedPassword = `NextW5!Pass${suffix}`; // gitleaks:allow

    // Basic Admin cannot request staff creation verification code
    const basicOtp = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff/verification-code",
      headers: { cookie: staffCookie },
      payload: { email: newEmail },
    });
    expect(basicOtp.statusCode).toBe(403);

    // Manager requests verification code -> never leaks plaintext OTP in response
    const otpReq = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff/verification-code",
      headers: { cookie: managerCookie },
      payload: { email: newEmail, fullName: "Wave Five Staff" },
    });
    expect(otpReq.statusCode).toBe(200);
    expect(otpReq.body).not.toMatch(/\b\d{6}\b/);

    const mailCode = await fetchLatestMailpitCode(newEmail);

    // Password creation without valid code -> 422
    const badCode = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Wave Five Staff",
        username: newUsername,
        email: newEmail,
        role: "ordinary_admin",
        password: initPassword,
        verificationCode: "000000",
        typedConfirmationToken: newEmail,
      },
    });
    expect(badCode.statusCode).toBe(422);

    // Valid OTP creates active staff account immediately
    const createOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Wave Five Staff",
        username: newUsername,
        email: newEmail,
        role: "ordinary_admin",
        password: initPassword,
        verificationCode: mailCode,
        typedConfirmationToken: newEmail,
      },
    });
    expect(createOk.statusCode).toBe(201);
    const createdStaff = (createOk.json() as { staff: { id: string; username: string } }).staff;
    createdStaffIds.push(createdStaff.id);
    expect(createdStaff.username).toBe(newUsername);

    // Duplicate username -> 409 USERNAME_TAKEN
    const dupUser = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Duplicate User",
        username: newUsername.toUpperCase(),
        email: `dup-${suffix}@aus.local`,
        role: "ordinary_admin",
        typedConfirmationToken: `dup-${suffix}@aus.local`,
      },
    });
    expect(dupUser.statusCode).toBe(409);

    // Login using username + initial password
    const loginRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: newUsername, password: initPassword },
    });
    expect(loginRes.statusCode).toBe(200);
    const newStaffCookie = extractCookiePair(loginRes.headers["set-cookie"], "aus_staff.");

    // Request self-service password change OTP (never leaks code)
    const pwCodeReq = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/account/password-code",
      headers: { cookie: newStaffCookie },
      payload: {},
    });
    expect(pwCodeReq.statusCode).toBe(200);
    expect(pwCodeReq.body).not.toMatch(/\b\d{6}\b/);

    // Clear previous Mailpit message lookup by reading latest code matching password change
    const pwMailRes = await fetch("http://127.0.0.1:8025/api/v1/messages?limit=30");
    const pwList = (await pwMailRes.json()) as {
      messages?: Array<{ ID: string; To?: Array<{ Address?: string }>; Subject?: string }>;
    };
    const pwMsgMeta = (pwList.messages ?? []).find(
      (m) =>
        (m.To ?? []).some((t) => (t.Address ?? "").toLowerCase() === newEmail) &&
        (m.Subject ?? "").includes("Password Change")
    );
    expect(pwMsgMeta).toBeTruthy();
    const pwMsgFull = (await (
      await fetch(`http://127.0.0.1:8025/api/v1/message/${pwMsgMeta!.ID}`)
    ).json()) as { Text?: string };
    const pwOtp = /\b(\d{6})\b/.exec(pwMsgFull.Text ?? "")?.[1] ?? "";
    expect(pwOtp).toMatch(/^\d{6}$/);

    // Wrong OTP -> 422
    const badChange = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/account/change-password",
      headers: { cookie: newStaffCookie },
      payload: {
        currentPassword: initPassword,
        verificationCode: pwOtp === "111111" ? "222222" : "111111",
        newPassword: changedPassword,
      },
    });
    expect(badChange.statusCode).toBe(422);

    // Valid OTP changes password
    const okChange = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/account/change-password",
      headers: { cookie: newStaffCookie },
      payload: {
        currentPassword: initPassword,
        verificationCode: pwOtp,
        newPassword: changedPassword,
      },
    });
    expect(okChange.statusCode).toBe(200);

    // Old password fails; new password succeeds
    const oldLogin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: newUsername, password: initPassword },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: newUsername, password: changedPassword },
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it("enforces masked PII customer search, persisted single_customer scope, and unconditional enrolled TOTP on approve", async () => {
    // Basic Admin blocked (403)
    const basicSearch = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/pii/customers/search?q=Budi",
      headers: { cookie: staffCookie },
    });
    expect(basicSearch.statusCode).toBe(403);

    // Admin Manager search returns strictly masked email & phone
    const mgrSearch = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/pii/customers/search?q=Budi&sort=orders",
      headers: { cookie: managerCookie },
    });
    expect(mgrSearch.statusCode).toBe(200);
    expect(mgrSearch.body).not.toContain(budi.email);
    expect(mgrSearch.body).not.toContain(budi.phone);
    const matches = (mgrSearch.json() as {
      customers: Array<{ id: string; emailMasked: string; phoneMasked: string }>;
    }).customers;
    expect(matches.some((c) => c.id === budi.id)).toBe(true);

    // single_customer without targetCustomerId -> 422
    const missingTarget = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/pii/requests",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "REQUEST-PII-ACCESS" },
      payload: {
        scope: "single_customer",
        durationMinutes: 15,
        reason: "Missing customer selection test",
      },
    });
    expect(missingTarget.statusCode).toBe(422);

    // Submit single_customer request scoped strictly to budi.id
    const subOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/pii/requests",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "REQUEST-PII-ACCESS" },
      payload: {
        scope: "single_customer",
        targetCustomerId: budi.id,
        durationMinutes: 15,
        reason: "Scoped single customer verification check",
      },
    });
    expect(subOk.statusCode).toBe(201);
    const reqObj = (subOk.json() as {
      request: { id: string; scope: string; targetCustomerId: string };
    }).request;
    createdRequestIds.push(reqObj.id);
    expect(reqObj.scope).toBe("single_customer");
    expect(reqObj.targetCustomerId).toBe(budi.id);

    // Missing TOTP on approve -> 422
    const noTotp = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqObj.id}/approve`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
      payload: { reviewNote: "No TOTP should fail" },
    });
    expect(noTotp.statusCode).toBe(422);

    // Wrong TOTP -> 401
    const badTotp = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqObj.id}/approve`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
      payload: { reviewNote: "Bad TOTP", totpCode: "000000" },
    });
    expect([401, 409]).toContain(badTotp.statusCode);

    // Fresh valid TOTP approves & binds grant strictly to single_customer budi.id (even if body tries full_directory!)
    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [DEV_EMAIL]
    );
    await resetRedisAuthKeys(redis);

    const approveOk = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqObj.id}/approve`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
      payload: {
        reviewNote: "Approved single customer only",
        scope: "full_directory",
        totpCode: generateTotp(SEEDED_TOTP_BASE32, 0),
      },
    });
    expect(approveOk.statusCode).toBe(200);

    // Manager list ONLY contains budi.id (NOT sari.id!)
    const scopedList = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(scopedList.statusCode).toBe(200);
    const listCustomers = (scopedList.json() as { customers: Array<{ id: string }> }).customers;
    expect(listCustomers.map((c) => c.id)).toEqual([budi.id]);

    // Direct lookup of sari.id -> 403 PII_SCOPE_DENIED
    const otherCust = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/dev/customers/${sari.id}`,
      headers: { cookie: managerCookie },
    });
    expect(otherCust.statusCode).toBe(403);
  });
});
