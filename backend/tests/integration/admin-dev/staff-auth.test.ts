import fsp from "node:fs/promises";
import path from "node:path";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  decryptPii,
  hashSecret,
  sha256Hex,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  extractSetCookieRaw as extractSetCookieRawWithPrefix,
  fetchLatestMailpitVerifyToken,
  generateTotp as generateRfc6238Totp,
  loadTestEnv as loadSharedTestEnv,
  loginCustomerTwoStep,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-staff-auth-${Date.now()}`);

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const STAFF2_ID = "stf_adm_W3zF6dRyX8hJ2bVn";
const STAFF2_EMAIL = "staff2@aus.local";
const STAFF2_NEW_PASS = "Staff2!Onboard2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractSetCookieRaw = (
  setCookieHeader: string | string[] | undefined,
  prefix = "aus_staff."
): string => extractSetCookieRawWithPrefix(setCookieHeader, prefix);
const extractCookiePair = (
  setCookieHeader: string | string[] | undefined,
  prefix = "aus_staff."
): string => extractCookiePairWithPrefix(setCookieHeader, prefix);

describe("admin-dev-api staff Better Auth realm, TOTP replay block, idle timeouts & presence (US-018)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });

    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await migrator.query(
      `UPDATE auth_staff.staff_accounts
       SET status = 'pending_verification',
           email_verified = FALSE,
           totp_enabled = FALSE,
           password_hash = NULL,
           totp_secret_enc = NULL,
           presence_status = 'offline'
       WHERE id = $1`,
      [STAFF2_ID]
    );
    await migrator.query("DELETE FROM auth_staff.totp_backup_codes WHERE staff_id = $1", [STAFF2_ID]);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
  });

  afterAll(async () => {
    await opsCtx?.close();
    await custCtx?.close();
    if (migrator) {
      await migrator.query("DELETE FROM auth_staff.staff_sessions");
      await migrator.query("DELETE FROM auth_customer.sessions WHERE device_label = 'staff-auth-cross-realm-test'");
      await migrator.query("DELETE FROM auth_staff.totp_backup_codes WHERE staff_id = $1", [STAFF2_ID]);
      await migrator.query("DELETE FROM auth_staff.onboarding_tokens WHERE staff_id = $1", [STAFF2_ID]);
      const staff2PwHash = await hashSecret(STAFF1_PASS);
      await migrator.query(
        `UPDATE auth_staff.staff_accounts
         SET status = 'active',
             email_verified = TRUE,
             totp_enabled = FALSE,
             totp_enrolled_at = NULL,
             password_hash = $2,
             totp_secret_enc = NULL,
             totp_pending_secret_enc = NULL,
             last_totp_step = NULL,
             presence_status = 'offline'
         WHERE id = $1`,
        [STAFF2_ID, staff2PwHash]
      );
      await migrator.query(
        `UPDATE auth_staff.staff_accounts
         SET totp_pending_secret_enc = NULL, last_totp_step = NULL
         WHERE email IN ('dev2@aus.local','manager2@aus.local')`
      );
      await migrator.query(
        `UPDATE auth_staff.staff_accounts
         SET last_totp_step = NULL, presence_status = 'online', last_seen_at = NOW()
         WHERE email IN ('dev@aus.local','manager@aus.local','staff1@aus.local')`
      );
      await migrator.query("UPDATE auth_staff.totp_backup_codes SET used_at = NULL");
      await migrator.end();
    }
    if (redis) {
      await resetRedisAuthKeys(redis);
      redis.disconnect();
    }
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  it("exposes /healthz and /readyz confirming least-privilege aus_ops_db_role and authenticated Redis", async () => {
    const health = await opsCtx.app.inject({ method: "GET", url: "/api/ops/healthz" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok", service: "admin-dev-api" });

    const ready = await opsCtx.app.inject({ method: "GET", url: "/readyz" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({
      status: "ready",
      service: "admin-dev-api",
      dbRole: "aus_ops_db_role",
      redis: "ok",
    });

    const badOrigin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/logout",
      headers: { origin: "https://evil.example.com" },
    });
    expect(badOrigin.statusCode).toBe(403);
  });

  it("rejects valid customer session cookies (aus_cust) and renamed cross-realm tokens on /api/ops/* with 401", async () => {
    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: "budi@aus.local",
      password: "CustLocal!Pass2026", // gitleaks:allow
      pin: "482917",
      userAgent: "staff-auth-cross-realm-test",
    });
    expect(custLogin.statusCode).toBe(200);
    const custCookie = custLogin.cookie;
    expect(custCookie).toMatch(/^aus_cust\.session_token=/);

    const directAttempt = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: custCookie },
    });
    expect(directAttempt.statusCode).toBe(401);

    const forgedStaffPrefix = custCookie.replace(
      "aus_cust.session_token=",
      "aus_staff.session_token="
    );
    const swappedPrefixAttempt = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: forgedStaffPrefix },
    });
    expect(swappedPrefixAttempt.statusCode).toBe(401);
  });

  it("onboards pending staff2@aus.local via 24h Mailpit verify link + TOTP + 8 backup codes, blocks 30s TOTP replay, and enforces single-use backup codes", async () => {
    // 1. Login before email verification is blocked with 401/403
    const prematureLogin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: STAFF2_EMAIL,
        password: STAFF2_NEW_PASS,
        code: "123456",
      },
    });
    expect([401, 403]).toContain(prematureLogin.statusCode);

    // 2. Expired 24h token is rejected
    const expiredRaw = "expired_staff2_onboarding_token_24h_test"; // gitleaks:allow
    await migrator.query(
      `INSERT INTO auth_staff.onboarding_tokens (id, staff_id, token_hash, expires_at)
       VALUES ('onb_expired_test_01', $1, $2, NOW() - INTERVAL '1 minute')`,
      [STAFF2_ID, sha256Hex(expiredRaw)]
    );
    const expiredVerify = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/verify-email",
      payload: { token: expiredRaw, password: STAFF2_NEW_PASS },
    });
    expect(expiredVerify.statusCode).toBe(401);

    // 3. Send fresh 24h verification email via Mailpit SMTP and complete verify-email
    const sendMail = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/onboarding/send-verification",
      payload: { email: STAFF2_EMAIL },
    });
    expect(sendMail.statusCode).toBe(200);

    const mailToken = await fetchLatestMailpitVerifyToken(STAFF2_EMAIL);
    const verifyRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/verify-email",
      payload: { token: mailToken, password: STAFF2_NEW_PASS },
    });
    expect(verifyRes.statusCode).toBe(200);
    const rawCookieHeader = extractSetCookieRaw(verifyRes.headers["set-cookie"]);
    expect(rawCookieHeader).toContain("aus_staff.session_token=");
    expect(rawCookieHeader).toContain("HttpOnly");
    expect(rawCookieHeader).toContain("SameSite=Strict");

    const onboardingCookie = extractCookiePair(verifyRes.headers["set-cookie"]);

    // 4. Before TOTP setup completes, accessing operational routes returns 403
    const blockedDash = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: onboardingCookie },
    });
    expect(blockedDash.statusCode).toBe(403);

    // 5. Provision Google Authenticator TOTP secret (encrypted at rest via AES-256-GCM) + 8 Argon2id backup codes
    const provRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/totp/provision",
      headers: { cookie: onboardingCookie },
    });
    expect(provRes.statusCode).toBe(200);
    const provisioned = provRes.json() as {
      secret: string;
      otpauthUri: string;
      backupCodes: string[];
    };
    expect(provisioned.secret).toMatch(/^[A-Z2-7]{16,64}$/);
    expect(provisioned.otpauthUri).toContain("otpauth://totp/");
    expect(provisioned.backupCodes).toHaveLength(8);

    const dbStaffRow = await migrator.query<{ totp_secret_enc: string }>(
      "SELECT totp_secret_enc FROM auth_staff.staff_accounts WHERE id = $1",
      [STAFF2_ID]
    );
    expect(dbStaffRow.rows[0]!.totp_secret_enc.startsWith("v1:")).toBe(true);
    expect(decryptPii(dbStaffRow.rows[0]!.totp_secret_enc, env.PII_ENCRYPTION_KEY_HEX)).toBe(
      provisioned.secret
    );

    const dbBackupRows = await migrator.query<{ code_hash: string }>(
      "SELECT code_hash FROM auth_staff.totp_backup_codes WHERE staff_id = $1 AND used_at IS NULL",
      [STAFF2_ID]
    );
    expect(dbBackupRows.rows).toHaveLength(8);
    expect(dbBackupRows.rows[0]!.code_hash.startsWith("$argon2id$")).toBe(true);

    // 6. Activate TOTP using step -1 code (valid within ±1 30s window), leaving step 0 fresh for login + replay check.
    //    Pin Date.now() to the current 30s bucket midpoint so slow Argon2id calls cannot roll step -1 out to -2.
    const pinnedNowMs = Math.floor(Date.now() / 30_000) * 30_000 + 15_000;
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(pinnedNowMs);
    try {
      const setupCode = generateRfc6238Totp(provisioned.secret, -1);
      const setupRes = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/totp/setup",
        headers: { cookie: onboardingCookie },
        payload: { totpCode: setupCode, acknowledgedBackupCodes: true },
      });
      expect(setupRes.statusCode).toBe(200);

      // 7. Subsequent login with valid step 0 TOTP succeeds; replaying the exact same TOTP code within 30s is rejected
      const liveTotp = generateRfc6238Totp(provisioned.secret, 0);
      const loginOk = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: STAFF2_EMAIL,
          password: STAFF2_NEW_PASS,
          code: liveTotp,
        },
      });
      expect(loginOk.statusCode).toBe(200);
      const activeCookie = extractCookiePair(loginOk.headers["set-cookie"]);
      expect(activeCookie).toMatch(/^aus_staff\.session_token=/);

      const replayAttempt = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: STAFF2_EMAIL,
          password: STAFF2_NEW_PASS,
          code: liveTotp,
        },
      });
      expect([401, 409]).toContain(replayAttempt.statusCode);
      expect(replayAttempt.json()).toMatchObject({ error: "REPLAYED_TOTP" });

      // Confirm Redis 7 stores the 90s replay key covering the full ±1 30s step window
      const ttl = await redis.ttl(`totp:replay:${STAFF2_ID}:${liveTotp}`);
      expect(ttl).toBeGreaterThan(30);
      expect(ttl).toBeLessThanOrEqual(90);

      // Replaying an older -1 step code after step 0 was already consumed MUST also be rejected
      const olderStepReplay = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: STAFF2_EMAIL,
          password: STAFF2_NEW_PASS,
          code: setupCode,
        },
      });
      expect([401, 409]).toContain(olderStepReplay.statusCode);
      expect(olderStepReplay.json()).toMatchObject({ error: "REPLAYED_TOTP" });
    } finally {
      dateNowSpy.mockRestore();
    }

    // 8. Single-use backup code authenticates once and fails on reuse
    const backupZero = provisioned.backupCodes[0]!;
    const backupLoginOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: STAFF2_EMAIL,
        password: STAFF2_NEW_PASS,
        code: backupZero,
      },
    });
    expect(backupLoginOk.statusCode).toBe(200);

    const backupReuse = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: STAFF2_EMAIL,
        password: STAFF2_NEW_PASS,
        code: backupZero,
      },
    });
    expect(backupReuse.statusCode).toBe(401);
  });

  it("enforces role-scoped server-side idle timeouts (30m ordinary_admin/admin_manager, 15m developer) and logs SESSION_IDLE_TIMEOUT", async () => {
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const loginRole = async (email: string, password: string, stepOffset: number) => {
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email,
          password,
          code: generateRfc6238Totp(SEEDED_TOTP_BASE32, stepOffset),
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { sessionId: string };
      return {
        cookie: extractCookiePair(res.headers["set-cookie"]),
        sessionId: body.sessionId,
      };
    };

    const staff1 = await loginRole(STAFF1_EMAIL, STAFF1_PASS, 0);
    const manager = await loginRole(MANAGER_EMAIL, MANAGER_PASS, 0);
    const dev = await loginRole(DEV_EMAIL, DEV_PASS, 0);

    // At 16 minutes idle: developer (15m max) MUST expire with 401, while ordinary_admin & admin_manager (30m max) remain valid (200)
    await migrator.query(
      "UPDATE auth_staff.staff_sessions SET last_activity_at = NOW() - INTERVAL '16 minutes' WHERE id IN ($1, $2, $3)",
      [staff1.sessionId, manager.sessionId, dev.sessionId]
    );

    const devExpired = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: dev.cookie },
    });
    expect(devExpired.statusCode).toBe(401);
    expect(devExpired.json()).toMatchObject({ error: "SESSION_IDLE_TIMEOUT" });

    const staff1StillActive = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: staff1.cookie },
    });
    expect(staff1StillActive.statusCode).toBe(200);

    const mgrStillActive = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: manager.cookie },
    });
    expect(mgrStillActive.statusCode).toBe(200);

    // At 31 minutes idle: ordinary_admin and admin_manager MUST expire with 401
    await migrator.query(
      "UPDATE auth_staff.staff_sessions SET last_activity_at = NOW() - INTERVAL '31 minutes' WHERE id IN ($1, $2)",
      [staff1.sessionId, manager.sessionId]
    );

    const staff1Expired = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: staff1.cookie },
    });
    expect(staff1Expired.statusCode).toBe(401);

    const mgrExpired = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: manager.cookie },
    });
    expect(mgrExpired.statusCode).toBe(401);

    const auditRes = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.audit_logs
       WHERE event_type = 'SESSION_IDLE_TIMEOUT' AND target_id IN ($1, $2, $3)`,
      [staff1.sessionId, manager.sessionId, dev.sessionId]
    );
    expect(auditRes.rows[0]!.count).toBe(3);
  });

  it("updates 60s presence heartbeats and restricts GET /api/ops/staff/online strictly to Admin Manager & Developer (403 for Ordinary Admin)", async () => {
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const loginWithBackup = async (email: string, password: string, backupCode: string) => {
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: backupCode },
      });
      expect(res.statusCode).toBe(200);
      return extractCookiePair(res.headers["set-cookie"]);
    };

    const staffCookie = await loginWithBackup(STAFF1_EMAIL, STAFF1_PASS, "AUS1-AA01");
    const mgrCookie = await loginWithBackup(MANAGER_EMAIL, MANAGER_PASS, "AUS1-BB02");
    const devCookie = await loginWithBackup(DEV_EMAIL, DEV_PASS, "AUS1-CC03");

    const hb = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/heartbeat",
      headers: { cookie: staffCookie },
      payload: { status: "online" },
    });
    expect(hb.statusCode).toBe(200);
    expect(hb.json()).toMatchObject({ status: "ok", presenceStatus: "online", idleTimeoutMinutes: 30 });

    // Ordinary Admin MUST receive 403 on GET /api/ops/staff/online
    const forbiddenStaff = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff/online",
      headers: { cookie: staffCookie },
    });
    expect(forbiddenStaff.statusCode).toBe(403);

    // Admin Manager & Developer MUST receive 200 with live staff presence list
    const mgrOnline = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff/online",
      headers: { cookie: mgrCookie },
    });
    expect(mgrOnline.statusCode).toBe(200);
    const mgrBody = mgrOnline.json() as {
      staff: Array<{ email: string; role: string; presenceStatus: string; lastSeenWib: string }>;
    };
    expect(mgrBody.staff.some((s) => s.email === STAFF1_EMAIL && s.presenceStatus === "online")).toBe(
      true
    );

    const devOnline = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff/online",
      headers: { cookie: devCookie },
    });
    expect(devOnline.statusCode).toBe(200);
  });

  it("enforces v1.3.0 8 canonical accounts, 2-step MFA GETDEL for linked staff, password-only entry with reminder for unlinked staff, and manual TOTP setup/verify (#1, #2)", async () => {
    await resetRedisAuthKeys(redis);
    // Test #3 onboarded staff2 (ordinary_admin); restore it to canonical active+unlinked seed state before checking the 8-account matrix
    const staff2PwHash = await hashSecret(STAFF1_PASS);
    await migrator.query(
      `UPDATE auth_staff.staff_accounts
       SET status = 'active',
           email_verified = TRUE,
           totp_enabled = FALSE,
           totp_enrolled_at = NULL,
           password_hash = $2,
           totp_secret_enc = NULL,
           totp_pending_secret_enc = NULL,
           last_totp_step = NULL
       WHERE id = $1`,
      [STAFF2_ID, staff2PwHash]
    );
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    // 1. Canonical seed counts: 6 staff (3 linked + 3 unlinked across 3 roles), 2 customers
    const staffCounts = await migrator.query<{
      role: string;
      linked: number;
      unlinked: number;
    }>(
      `SELECT role,
              COUNT(*) FILTER (WHERE totp_enabled = TRUE)::int AS linked,
              COUNT(*) FILTER (WHERE totp_enabled = FALSE)::int AS unlinked
       FROM auth_staff.staff_accounts
       WHERE email IN ('dev@aus.local','dev2@aus.local','manager@aus.local','manager2@aus.local','staff1@aus.local','staff2@aus.local')
       GROUP BY role`
    );
    expect(staffCounts.rows).toHaveLength(3);
    for (const row of staffCounts.rows) {
      expect(row.linked).toBe(1);
      expect(row.unlinked).toBe(1);
    }

    const custCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM auth_customer.users WHERE email_masked IN ('b***@aus.local','s***@aus.local')"
    );
    expect(custCount.rows[0]!.count).toBe(2);

    // 2. Linked staff (username 'manager') Step 1 returns MFA challenge cookie ONLY — NO ops session!
    const linkedStep1 = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: "manager", password: MANAGER_PASS },
    });
    expect(linkedStep1.statusCode).toBe(200);
    expect(linkedStep1.json()).toMatchObject({
      mfaRequired: true,
      totpEnrolled: true,
      email: MANAGER_EMAIL,
    });
    const mfaCookieRaw = extractSetCookieRaw(linkedStep1.headers["set-cookie"], "aus_staff_mfa=");
    expect(mfaCookieRaw).toContain("HttpOnly");
    expect(extractSetCookieRaw(linkedStep1.headers["set-cookie"], "aus_staff.session_token=")).toBe("");
    const mfaCookie = extractCookiePair(linkedStep1.headers["set-cookie"], "aus_staff_mfa=");

    // MFA challenge cookie MUST NOT grant access to /api/ops/auth/me or dashboard
    const bypassMe = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/auth/me",
      headers: { cookie: mfaCookie },
    });
    expect(bypassMe.statusCode).toBe(401);

    // Legacy /api/ops/auth/login WITHOUT code also cannot bypass TOTP for linked staff
    const noCodeBypass = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email: MANAGER_EMAIL, password: MANAGER_PASS },
    });
    expect(noCodeBypass.statusCode).toBe(200);
    expect(noCodeBypass.json()).toMatchObject({ mfaRequired: true });
    expect(extractSetCookieRaw(noCodeBypass.headers["set-cookie"], "aus_staff.session_token=")).toBe("");

    // Step 2 rejects wrong TOTP code, succeeds with valid code, and rejects replayed MFA cookie (GETDEL)
    const wrongStep2 = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/totp",
      headers: { cookie: mfaCookie },
      payload: { code: "000000" },
    });
    expect(wrongStep2.statusCode).toBe(401);

    const validStep2 = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/totp",
      headers: { cookie: mfaCookie },
      payload: { code: generateRfc6238Totp(SEEDED_TOTP_BASE32, 0) },
    });
    expect(validStep2.statusCode).toBe(200);
    expect(extractCookiePair(validStep2.headers["set-cookie"])).toMatch(/^aus_staff\.session_token=/);

    const replayMfa = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/totp",
      headers: { cookie: mfaCookie },
      payload: { code: generateRfc6238Totp(SEEDED_TOTP_BASE32, 1) },
    });
    expect(replayMfa.statusCode).toBe(401);

    // 3. Unlinked active staff (manager2) logs in via username + password ONLY with totpReminderRequired: true
    const unlinkedLogin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: "manager2", password: MANAGER_PASS },
    });
    expect(unlinkedLogin.statusCode).toBe(200);
    expect(unlinkedLogin.json()).toMatchObject({
      mfaRequired: false,
      totpEnrolled: false,
      totpReminderRequired: true,
    });
    const mgr2Cookie = extractCookiePair(unlinkedLogin.headers["set-cookie"]);
    expect(mgr2Cookie).toMatch(/^aus_staff\.session_token=/);

    const mgr2Dash = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: mgr2Cookie },
    });
    expect(mgr2Dash.statusCode).toBe(200);

    // 4. Manual in-app TOTP enrollment: start -> reject invalid code -> verify valid code -> next login enforces Step 2
    const startRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/totp/setup/start",
      headers: { cookie: mgr2Cookie },
    });
    expect(startRes.statusCode).toBe(200);
    const startBody = startRes.json() as {
      secret: string;
      manualKey: string;
      otpauthUri: string;
      backupCodes: string[];
    };
    expect(startBody.otpauthUri).toContain("otpauth://totp/");
    expect(startBody.manualKey).toMatch(/^[A-Z2-7]{16,64}$/);
    expect(startBody.backupCodes).toHaveLength(8);

    const badVerify = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/totp/setup/verify",
      headers: { cookie: mgr2Cookie },
      payload: { totpCode: "000000" },
    });
    expect(badVerify.statusCode).toBe(401);

    const stillUnlinked = await migrator.query<{ totp_enabled: boolean }>(
      "SELECT totp_enabled FROM auth_staff.staff_accounts WHERE email = 'manager2@aus.local'"
    );
    expect(stillUnlinked.rows[0]!.totp_enabled).toBe(false);

    const okVerify = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/totp/setup/verify",
      headers: { cookie: mgr2Cookie },
      payload: { totpCode: generateRfc6238Totp(startBody.secret, -1) },
    });
    expect(okVerify.statusCode).toBe(200);
    expect(okVerify.json()).toMatchObject({
      totpEnabled: true,
      totpEnrolled: true,
      totpReminderRequired: false,
    });

    // Next login for manager2 MUST now require Step 2 TOTP!
    const nextLogin = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login/password",
      payload: { identifier: "manager2@aus.local", password: MANAGER_PASS },
    });
    expect(nextLogin.statusCode).toBe(200);
    expect(nextLogin.json()).toMatchObject({ mfaRequired: true, totpEnrolled: true });

    // Restore manager2 back to canonical unlinked seed state
    const mgr2Row = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_staff.staff_accounts WHERE email = 'manager2@aus.local'"
    );
    await migrator.query("DELETE FROM auth_staff.totp_backup_codes WHERE staff_id = $1", [
      mgr2Row.rows[0]!.id,
    ]);
    await migrator.query(
      `UPDATE auth_staff.staff_accounts
       SET totp_enabled = FALSE,
           totp_secret_enc = NULL,
           totp_pending_secret_enc = NULL,
           totp_enrolled_at = NULL,
           last_totp_step = NULL
       WHERE id = $1`,
      [mgr2Row.rows[0]!.id]
    );
  });
});
