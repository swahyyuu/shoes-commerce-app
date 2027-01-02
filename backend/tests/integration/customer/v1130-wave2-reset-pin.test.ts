import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeBlindIndex,
  encryptPii,
  generateNonSequentialId,
  hashSecret,
  maskEmail,
  runMigrations,
  verifySecret,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  fetchLatestMailpitOtpWithSubject,
  loadTestEnv,
  loginCustomerTwoStep,
  MAILPIT_API,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const BUDI_ORIG_PIN = "482917"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow

describe("v1.13.0 Wave 2 [FR-add-C8]: Migration 037 & Customer Account Security Reset PIN", () => {
  let env: AppEnv;
  let customerApp: CustomerAppInstance;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let workerDb: Client;
  let analyticsRoDb: Client;
  let budiCookie = "";
  let budiUserId = "";
  let secondUserId = "";
  let secondUserCookie = "";
  const createdNotificationIds: string[] = [];
  const createdAuditIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    workerDb = new Client({ connectionString: env.DATABASE_URL_WORKER });
    analyticsRoDb = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([
      migrator.connect(),
      customerDb.connect(),
      opsDb.connect(),
      workerDb.connect(),
      analyticsRoDb.connect(),
    ]);

    customerApp = await buildCustomerApp({ env });
    await resetRedisAuthKeys(customerApp.redis);
    await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" }).catch(() => undefined);

    const budiRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    budiUserId = budiRes.rows[0]?.id ?? "";
    expect(budiUserId).toBeTruthy();

    const loginBudi = await loginCustomerTwoStep(customerApp.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_ORIG_PIN,
    });
    expect(loginBudi.statusCode).toBe(200);
    budiCookie = loginBudi.cookie;
    expect(budiCookie).toBeTruthy();

    // Create an isolated second active customer for cross-customer Anti-IDOR + lockout tests
    secondUserId = `cst_${generateNonSequentialId(16)}`;
    const secondEmail = `w2_pin_peer_${Date.now()}@aus.local`;
    const secondPin = "648291";
    await migrator.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
         email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,NULL,NULL,NULL,$6,FALSE,TRUE,FALSE,'v1.2',NOW(),'active',NOW())`,
      [
        secondUserId,
        "Peer Security Tester",
        encryptPii(secondEmail, env.PII_ENCRYPTION_KEY_HEX),
        computeBlindIndex(secondEmail, env.PII_HMAC_KEY_HEX),
        maskEmail(secondEmail),
        await hashSecret(CUST_PW),
      ]
    );
    await migrator.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,0,NULL,NOW())`,
      [secondUserId, await hashSecret(secondPin)]
    );

    const loginPeer = await loginCustomerTwoStep(customerApp.app, {
      email: secondEmail,
      password: CUST_PW,
      pin: secondPin,
    });
    expect(loginPeer.statusCode).toBe(200);
    secondUserCookie = loginPeer.cookie;
    expect(secondUserCookie).toBeTruthy();
  });

  afterAll(async () => {
    try {
      // Restore Budi's baseline PIN and clear test state so subsequent suites stay pristine.
      if (budiUserId) {
        await migrator.query(
          `UPDATE auth_customer.pin_credentials
           SET pin_hash = $2, failed_attempts = 0, locked_until = NULL, updated_at = NOW()
           WHERE user_id = $1`,
          [budiUserId, await hashSecret(BUDI_ORIG_PIN)]
        );
        await migrator.query("DELETE FROM auth_customer.pin_reset_tokens WHERE user_id = $1", [
          budiUserId,
        ]);
        await migrator.query("DELETE FROM auth_customer.pin_reset_lockouts WHERE user_id = $1", [
          budiUserId,
        ]);
      }
      if (createdNotificationIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.customer_notifications WHERE id = ANY($1::text[])",
          [createdNotificationIds]
        );
      }
      if (secondUserId) {
        await migrator.query(
          "DELETE FROM commerce.customer_notifications WHERE customer_id = $1",
          [secondUserId]
        );
        await migrator.query("DELETE FROM auth_customer.pin_reset_tokens WHERE user_id = $1", [
          secondUserId,
        ]);
        await migrator.query("DELETE FROM auth_customer.pin_reset_lockouts WHERE user_id = $1", [
          secondUserId,
        ]);
        await migrator.query("DELETE FROM auth_customer.pin_credentials WHERE user_id = $1", [
          secondUserId,
        ]);
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [
          secondUserId,
        ]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = $1", [secondUserId]);
      }
      await clearRateLimits(customerApp.redis);
    } finally {
      await Promise.allSettled([
        customerApp?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        workerDb?.end(),
        analyticsRoDb?.end(),
      ]);
    }
  });

  it("[FR-add-C8] applies Migration 037 2x idempotently (count:37) with least-privilege DB grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("037_v1130_customer_pin_reset.sql");
    expect(first.length).toBe(37);
    expect(second.length).toBe(37);

    const idxRes = await migrator.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'auth_customer' AND tablename = 'pin_reset_tokens'`
    );
    expect(idxRes.rows.map((r) => r.indexname)).toContain("idx_pin_reset_tokens_user_created");

    // aus_customer_db_role: SELECT/INSERT/UPDATE allowed, DELETE strictly denied
    await expect(
      customerDb.query("DELETE FROM auth_customer.pin_reset_tokens WHERE id = 'prt_deny_delete0001'")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("DELETE FROM auth_customer.pin_reset_lockouts WHERE user_id = 'usr_deny'")
    ).rejects.toMatchObject({ code: "42501" });

    // ops, worker, and analytics_ro have ZERO access
    for (const deniedClient of [opsDb, workerDb, analyticsRoDb]) {
      await expect(
        deniedClient.query("SELECT * FROM auth_customer.pin_reset_tokens LIMIT 1")
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        deniedClient.query("SELECT * FROM auth_customer.pin_reset_lockouts LIMIT 1")
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("[FR-add-C8] rejects guest requests with 401 and invalid payload formats with 422", async () => {
    const guestReq = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      payload: { currentPassword: CUST_PW },
    });
    expect(guestReq.statusCode).toBe(401);

    const guestConfirm = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      payload: { otp: "123456", newPin: "739184", confirmPin: "739184" },
    });
    expect(guestConfirm.statusCode).toBe(401);

    const emptyPw = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: budiCookie },
      payload: { currentPassword: "" },
    });
    expect(emptyPw.statusCode).toBe(422);

    const badOtpFormat = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: { otp: "12AB56", newPin: "739184", confirmPin: "739184" },
    });
    expect(badOtpFormat.statusCode).toBe(422);

    const numericOtpType = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: { otp: 123456, newPin: "739184", confirmPin: "739184" },
    });
    expect(numericOtpType.statusCode).toBe(422);

    const trivialPin = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: { otp: "829104", newPin: "123456", confirmPin: "123456" },
    });
    expect(trivialPin.statusCode).toBe(422);

    const mismatchConfirm = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: { otp: "829104", newPin: "739184", confirmPin: "739185" },
    });
    expect(mismatchConfirm.statusCode).toBe(422);
  });

  it("[FR-add-C8] keeps currentPassword untouched (no trimming) and completes Mailpit OTP -> Argon2id PIN update -> audit_logs occurred_at -> account_security notification -> 409 replay lock", async () => {
    // Untouched string check: leading/trailing spaces MUST NOT be trimmed to match CUST_PW
    const paddedPw = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: budiCookie },
      payload: { currentPassword: ` ${CUST_PW} ` },
    });
    expect(paddedPw.statusCode).toBe(401);

    await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" }).catch(() => undefined);

    // Step 1: Request Email OTP
    const reqRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: budiCookie },
      payload: { currentPassword: CUST_PW },
    });
    expect(reqRes.statusCode).toBe(200);
    const reqBody = reqRes.json() as {
      sent: boolean;
      challengeId: string;
      emailMasked: string;
      expiresAt: string;
      cooldownSeconds: number;
      otp?: unknown;
      code?: unknown;
    };
    expect(reqBody.sent).toBe(true);
    expect(reqBody.challengeId.length).toBeGreaterThanOrEqual(16);
    expect(reqBody.emailMasked).toBe("b***@aus.local");
    expect(reqBody.cooldownSeconds).toBe(60);
    expect(reqBody.otp).toBeUndefined();
    expect(reqBody.code).toBeUndefined();

    // 10-min TTL verification (~9 to 11 minutes from now)
    const ttlMs = new Date(reqBody.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(8 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(10 * 60 * 1000 + 5_000);

    // Immediate resend hits 60s cooldown (429 + Retry-After)
    const cooldownRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: budiCookie },
      payload: { currentPassword: CUST_PW },
    });
    expect(cooldownRes.statusCode).toBe(429);
    expect(Number(cooldownRes.headers["retry-after"])).toBeGreaterThan(0);

    // Fetch actual 6-digit OTP from Mailpit HTTP API (127.0.0.1:8025)
    const mail = await fetchLatestMailpitOtpWithSubject(BUDI.email);
    expect(mail.subject).toContain("Reset PIN");
    expect(mail.code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(reqBody)).not.toContain(mail.code);

    // Verify OTP is stored strictly as Argon2id hash (never plaintext)
    const dbToken = await migrator.query<{ otp_hash: string }>(
      "SELECT otp_hash FROM auth_customer.pin_reset_tokens WHERE id = $1",
      [reqBody.challengeId]
    );
    expect(dbToken.rows[0]?.otp_hash).toMatch(/^\$argon2id\$/);
    expect(dbToken.rows[0]?.otp_hash).not.toContain(mail.code);

    // Cross-customer Anti-IDOR check: second customer CANNOT consume Budi's OTP/challengeId
    const crossAttempt = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: secondUserCookie },
      payload: {
        challengeId: reqBody.challengeId,
        otp: mail.code,
        newPin: "837462",
        confirmPin: "837462",
      },
    });
    expect(crossAttempt.statusCode).toBe(422);

    // Step 2: Confirm with valid OTP + new 6-digit PIN
    const newPin = "739184";
    const confirmRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: {
        otp: mail.code,
        newPin,
        confirmPin: newPin,
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    const confirmBody = confirmRes.json() as {
      pinReset: boolean;
      auditId: string;
      notificationId: string;
    };
    expect(confirmBody.pinReset).toBe(true);
    expect(confirmBody.auditId).toBeTruthy();
    expect(confirmBody.notificationId).toBeTruthy();
    createdAuditIds.push(confirmBody.auditId);
    createdNotificationIds.push(confirmBody.notificationId);

    // Verify Argon2id PIN updated and new PIN works for 2-step login (old PIN fails)
    const pinRow = await migrator.query<{ pin_hash: string }>(
      "SELECT pin_hash FROM auth_customer.pin_credentials WHERE user_id = $1",
      [budiUserId]
    );
    expect(pinRow.rows[0]?.pin_hash).toMatch(/^\$argon2id\$/);
    expect(await verifySecret(newPin, pinRow.rows[0]!.pin_hash)).toBe(true);
    expect(await verifySecret(BUDI_ORIG_PIN, pinRow.rows[0]!.pin_hash)).toBe(false);

    const newLogin = await loginCustomerTwoStep(customerApp.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: newPin,
    });
    expect(newLogin.statusCode).toBe(200);

    // Verify append-only ops.audit_logs entry using occurred_at with ZERO secret leaks
    const auditRes = await migrator.query<{
      id: string;
      occurred_at: Date;
      actor_id: string;
      actor_role: string;
      event_type: string;
      target_type: string;
      target_id: string;
      before_json: unknown;
      after_json: unknown;
      reason: string | null;
    }>("SELECT * FROM ops.audit_logs WHERE id = $1 LIMIT 1", [confirmBody.auditId]);
    const auditRow = auditRes.rows[0];
    expect(auditRow).toBeTruthy();
    expect(auditRow!.occurred_at).toBeInstanceOf(Date);
    expect(auditRow!.actor_id).toBe(budiUserId);
    expect(auditRow!.actor_role).toBe("system");
    expect(auditRow!.event_type).toBe("CUSTOMER_PIN_RESET");
    expect(auditRow!.target_id).toBe(budiUserId);
    const auditSerialized = JSON.stringify(auditRow);
    expect(auditSerialized).not.toContain(newPin);
    expect(auditSerialized).not.toContain(BUDI_ORIG_PIN);
    expect(auditSerialized).not.toContain(mail.code);
    expect(auditSerialized).not.toContain(CUST_PW);

    // Verify account_security notification persisted via emitCustomerNotification
    const notifRes = await migrator.query<{
      id: string;
      customer_id: string;
      category: string;
      title: string;
      body: string;
      deep_link_path: string | null;
      is_read: boolean;
    }>("SELECT * FROM commerce.customer_notifications WHERE id = $1 LIMIT 1", [
      confirmBody.notificationId,
    ]);
    expect(notifRes.rows[0]).toMatchObject({
      id: confirmBody.notificationId,
      customer_id: budiUserId,
      category: "account_security",
      deep_link_path: "/settings/privacy",
      is_read: false,
    });
    const notifSerialized = JSON.stringify(notifRes.rows[0]);
    expect(notifSerialized).not.toContain(newPin);
    expect(notifSerialized).not.toContain(mail.code);
    expect(notifSerialized).not.toContain(CUST_PW);

    // Replaying the already-used OTP returns 409 Conflict (with or without challengeId)
    const replayWithoutId = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: { otp: mail.code, newPin: "849201", confirmPin: "849201" },
    });
    expect(replayWithoutId.statusCode).toBe(409);

    const replayWithId = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: {
        challengeId: reqBody.challengeId,
        otp: mail.code,
        newPin: "849201",
        confirmPin: "849201",
      },
    });
    expect(replayWithId.statusCode).toBe(409);
  });

  it("[FR-add-C8] enforces atomic single-use 409 Conflict on concurrent double-submit and 410 on expired OTP", async () => {
    await clearRateLimits(customerApp.redis);
    await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" }).catch(() => undefined);

    const reqRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: budiCookie },
      payload: { currentPassword: CUST_PW },
    });
    expect(reqRes.statusCode).toBe(200);
    const { challengeId } = reqRes.json() as { challengeId: string };
    const mail = await fetchLatestMailpitOtpWithSubject(BUDI.email);

    // Concurrent double-submit: EXACTLY ONE 200 and ONE 409 Conflict
    const [r1, r2] = await Promise.all([
      customerApp.app.inject({
        method: "POST",
        url: "/api/store/account/pin/reset/confirm",
        headers: { cookie: budiCookie },
        payload: { challengeId, otp: mail.code, newPin: "619482", confirmPin: "619482" },
      }),
      customerApp.app.inject({
        method: "POST",
        url: "/api/store/account/pin/reset/confirm",
        headers: { cookie: budiCookie },
        payload: { challengeId, otp: mail.code, newPin: "619482", confirmPin: "619482" },
      }),
    ]);

    const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winner = r1.statusCode === 200 ? r1.json() : r2.json();
    if (typeof winner.notificationId === "string") {
      createdNotificationIds.push(winner.notificationId);
    }

    // Expired OTP returns 410 Gone
    const expiredId = `prt_${generateNonSequentialId(16)}`;
    await migrator.query(
      `INSERT INTO auth_customer.pin_reset_tokens (id, user_id, otp_hash, expires_at)
       VALUES ($1, $2, $3, NOW() - INTERVAL '1 minute')`,
      [expiredId, budiUserId, await hashSecret("551923")]
    );
    const expiredRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: budiCookie },
      payload: {
        challengeId: expiredId,
        otp: "551923",
        newPin: "847291",
        confirmPin: "847291",
      },
    });
    expect(expiredRes.statusCode).toBe(410);
  });

  it("[FR-add-C8] triggers durable 15-minute 429 lockout after 5 failed attempts with Retry-After", async () => {
    // Reset secondUser's lockout counter to 0 before testing exact 5-strike boundary
    await migrator.query("DELETE FROM auth_customer.pin_reset_lockouts WHERE user_id = $1", [
      secondUserId,
    ]);
    await clearRateLimits(customerApp.redis);

    // 4 failed password attempts -> 401 with decrementing attemptsRemaining
    for (let strike = 1; strike <= 4; strike++) {
      const failRes = await customerApp.app.inject({
        method: "POST",
        url: "/api/store/account/pin/reset/request",
        headers: { cookie: secondUserCookie },
        payload: { currentPassword: "WrongPassword!999" },
      });
      expect(failRes.statusCode).toBe(401);
      const body = failRes.json() as { attemptsRemaining: number };
      expect(body.attemptsRemaining).toBe(5 - strike);
    }

    // 5th failed attempt -> 429 with Retry-After + retryAfterSeconds + lockedUntil
    const fifthRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: secondUserCookie },
      payload: { currentPassword: "WrongPassword!999" },
    });
    expect(fifthRes.statusCode).toBe(429);
    expect(Number(fifthRes.headers["retry-after"])).toBeGreaterThan(800);
    const fifthBody = fifthRes.json() as {
      error: string;
      retryAfterSeconds: number;
      lockedUntil: string;
    };
    expect(fifthBody.error).toBe("PIN_RESET_LOCKED");
    expect(fifthBody.retryAfterSeconds).toBeGreaterThan(800);
    expect(fifthBody.lockedUntil).toBeTruthy();

    // Flush Redis to prove lockout is durably persisted in PostgreSQL
    await clearRateLimits(customerApp.redis);

    // Even with the CORRECT password, locked customer still gets 429
    const blockedValid = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/request",
      headers: { cookie: secondUserCookie },
      payload: { currentPassword: CUST_PW },
    });
    expect(blockedValid.statusCode).toBe(429);
    expect(Number(blockedValid.headers["retry-after"])).toBeGreaterThan(800);

    // Confirm endpoint is also locked (429) during the 15-minute lockout window
    const blockedConfirm = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/account/pin/reset/confirm",
      headers: { cookie: secondUserCookie },
      payload: { otp: "112233", newPin: "748392", confirmPin: "748392" },
    });
    expect(blockedConfirm.statusCode).toBe(429);
    expect(Number(blockedConfirm.headers["retry-after"])).toBeGreaterThan(800);
  });
});
