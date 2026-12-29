import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  computeBlindIndex,
  hashSecret,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtpWithSubject as fetchLatestMailpitOtp,
  loadTestEnv,
  loginCustomerTwoStep,
  MAILPIT_API,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const SARI = SEED_CUSTOMER_PERSONAS[1]!;
const BUDI_PIN = "482917"; // gitleaks:allow
const SARI_PIN = "593821"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow
const TEST_EMAIL_PREFIX = "t22_";

const extractCookieValue = (header: string | string[] | undefined, prefix = "aus_cust."): string =>
  extractCookiePair(header, prefix);

function rawSetCookies(setCookieHeader: string | string[] | undefined): string[] {
  if (!setCookieHeader) return [];
  return Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
}

describe("customer-api identity, Better Auth, OTP, PIN, dormant gate & privacy (US-014)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: CustomerAppInstance;
  const createdUserEmails: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await clearRateLimits(redis);
    await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" }).catch(() => undefined);

    ctx = await buildCustomerApp({ env });
    await ctx.app.ready();
  });

  afterAll(async () => {
    try {
      // Restore seeded customer state and remove dynamic test accounts (including anonymized ones) so db-roles.test.ts sees baseline.
      const hmacs = createdUserEmails.map((e) => computeBlindIndex(e, env.PII_HMAC_KEY_HEX));
      const idSet = new Set<string>(createdUserIds);
      if (hmacs.length > 0) {
        const usersRes = await migrator.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE email_hmac = ANY($1::text[])",
          [hmacs]
        );
        for (const r of usersRes.rows) idSet.add(r.id);
      }
      const ids = [...idSet];
      if (ids.length > 0) {
        await migrator.query("DELETE FROM commerce.privacy_requests WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.wishlists WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.back_in_stock_alerts WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM commerce.customer_addresses WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.passkeys WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.otp_challenges WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.pin_credentials WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = ANY($1::text[])", [ids]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = ANY($1::text[])", [ids]);
      }

      // Clean test-only rows on seeded accounts & restore dormant Sari timestamp
      await migrator.query("DELETE FROM auth_customer.sandbox_otp_inbox WHERE id LIKE 'sbx_%'");
      await migrator.query("DELETE FROM auth_customer.otp_challenges WHERE user_id IN ($1,$2)", [BUDI.id, SARI.id]);
      await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id IN ($1,$2)", [BUDI.id, SARI.id]);
      await migrator.query("DELETE FROM commerce.privacy_requests WHERE user_id IN ($1,$2)", [BUDI.id, SARI.id]);
      await migrator.query(
        "DELETE FROM commerce.customer_addresses WHERE user_id = $1 AND id NOT IN ('adr_budi_jkt_K4mP9xLq')",
        [BUDI.id]
      );
      await migrator.query(
        "UPDATE auth_customer.pin_credentials SET failed_attempts = 0, locked_until = NULL WHERE user_id IN ($1,$2)",
        [BUDI.id, SARI.id]
      );
      await migrator.query(
        "UPDATE auth_customer.users SET full_name = $2, theme_preference = 'light', last_active_at = NOW() - INTERVAL '1 hour' WHERE id = $1",
        [BUDI.id, BUDI.fullName]
      );
      await migrator.query(
        "UPDATE auth_customer.users SET last_active_at = NOW() - INTERVAL '45 days' WHERE id = $1",
        [SARI.id]
      );
      await clearRateLimits(redis);
    } finally {
      await ctx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  async function registerAndVerifyEmailCustomer(tag: string, pin = "739204") {
    const email = `${TEST_EMAIL_PREFIX}${tag}_${Date.now()}@aus.local`;
    const phone = `0812${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    createdUserEmails.push(email);

    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: `Test ${tag.replace(/[^A-Za-z]/g, "") || "Buyer"}`,
        email,
        phone,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const regBody = reg.json() as { challengeId: string; userId: string };
    createdUserIds.push(regBody.userId);

    const mail = await fetchLatestMailpitOtp(email);
    const ver = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: {
        challengeId: regBody.challengeId,
        code: mail.code,
      },
    });
    expect(ver.statusCode).toBe(200);
    const cookie = extractCookieValue(ver.headers["set-cookie"]);
    expect(cookie).toContain("aus_cust.");

    const pinRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/pin/setup",
      headers: { cookie },
      payload: { pin },
    });
    expect(pinRes.statusCode).toBe(200);

    return { userId: regBody.userId, email, phone, cookie, pin };
  }

  it("exposes /healthz and /readyz using least-privilege aus_customer_db_role with CORS & security headers", async () => {
    const health = await ctx.app.inject({ method: "GET", url: "/healthz" });
    expect(health.statusCode).toBe(200);
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(health.headers["x-frame-options"]).toBe("DENY");

    const ready = await ctx.app.inject({
      method: "GET",
      url: "/api/store/readyz",
      headers: { origin: "http://shop.localhost:8080" },
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.headers["access-control-allow-origin"]).toBe("http://shop.localhost:8080");
    expect(ready.json()).toMatchObject({
      status: "ready",
      dbRole: "aus_customer_db_role",
      redis: "ok",
    });

    const viteCors = await ctx.app.inject({
      method: "GET",
      url: "/api/store/readyz",
      headers: { origin: "http://127.0.0.1:5173" },
    });
    expect(viteCors.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5173");

    const evilCors = await ctx.app.inject({
      method: "GET",
      url: "/api/store/readyz",
      headers: { origin: "https://evil.example" },
    });
    expect(evilCors.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("FR-03 rejects registration without acceptedTerms or with invalid fields (422)", async () => {
    const missingTerms = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "No Terms",
        email: "noterms@aus.local",
        phone: "081234567890",
        otpChannel: "email",
        acceptedTerms: false,
      },
    });
    expect(missingTerms.statusCode).toBe(422);

    const badPhone = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Bad Phone",
        email: "badphone@aus.local",
        phone: "12345",
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(badPhone.statusCode).toBe(422);
  });

  it("FR-03 encrypts PII at rest, sends real OTP to Mailpit, blocks wrong/expired OTP, enforces 60s resend 429 & duplicate 409", async () => {
    const email = `${TEST_EMAIL_PREFIX}reg_${Date.now()}@aus.local`;
    const phone = `0813${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    createdUserEmails.push(email);

    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Rama Pratama",
        email,
        phone,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const { challengeId, userId } = reg.json() as { challengeId: string; userId: string };
    createdUserIds.push(userId);

    // Verify encrypted PII + blind index + terms version in real Postgres
    const dbUser = await migrator.query<{
      email_enc: string;
      email_hmac: string;
      phone_enc: string;
      terms_version: string;
      terms_accepted_at: Date;
    }>("SELECT email_enc, email_hmac, phone_enc, terms_version, terms_accepted_at FROM auth_customer.users WHERE id = $1", [userId]);
    expect(dbUser.rows[0]?.email_enc.startsWith("v1:")).toBe(true);
    expect(dbUser.rows[0]?.email_enc).not.toContain(email);
    expect(dbUser.rows[0]?.phone_enc.startsWith("v1:")).toBe(true);
    expect(dbUser.rows[0]?.email_hmac).toBe(computeBlindIndex(email, env.PII_HMAC_KEY_HEX));
    expect(dbUser.rows[0]?.terms_version).toBe("v1.2");
    expect(dbUser.rows[0]?.terms_accepted_at).toBeTruthy();

    // Duplicate email returns 409 Conflict
    const dup = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Dup User",
        email,
        phone: `0815${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(dup.statusCode).toBe(409);

    // Immediate resend hits 60s cooldown (429)
    const resendTooSoon = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/resend",
      payload: { email, channel: "email", purpose: "signup" },
    });
    expect(resendTooSoon.statusCode).toBe(429);
    expect(resendTooSoon.headers["retry-after"]).toBeTruthy();

    // Wrong OTP fails with 401
    const mail = await fetchLatestMailpitOtp(email);
    const wrongCode = mail.code === "000000" ? "111111" : "000000";
    const wrongVerify = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: wrongCode },
    });
    expect(wrongVerify.statusCode).toBe(401);

    // Expired OTP returns 422
    const expiredId = `otp_exp_${Date.now()}`;
    await migrator.query(
      `INSERT INTO auth_customer.otp_challenges (
         id, user_id, destination_hmac, channel, purpose, code_hash, expires_at
       ) VALUES ($1,$2,$3,'email','signup',$4, NOW() - INTERVAL '1 minute')`,
      [expiredId, userId, computeBlindIndex(email, env.PII_HMAC_KEY_HEX), await hashSecret("654987")]
    );
    const expVerify = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId: expiredId, code: "654987" },
    });
    expect(expVerify.statusCode).toBe(422);

    // Valid OTP from Mailpit activates account and sets HttpOnly SameSite=Lax cookie
    const okVerify = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: mail.code },
    });
    expect(okVerify.statusCode).toBe(200);
    const cookies = rawSetCookies(okVerify.headers["set-cookie"]);
    const sessionCookieHeader = cookies.find((c) => c.startsWith("aus_cust.")) ?? "";
    expect(sessionCookieHeader).toContain("HttpOnly");
    expect(sessionCookieHeader.toLowerCase()).toContain("samesite=lax");

    // Reusing consumed OTP fails
    const reuseVerify = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: mail.code },
    });
    expect(reuseVerify.statusCode).toBe(422);
  });

  it("v1.2.0 Wave 3 rejects SMS/WhatsApp OTP channels with 422 (email-only)", async () => {
    for (const ch of ["sms", "whatsapp"] as const) {
      const reg = await ctx.app.inject({
        method: "POST",
        url: "/api/store/auth/register",
        payload: {
          fullName: "Bad Channel User",
          email: `${TEST_EMAIL_PREFIX}badch_${ch}_${Date.now()}@aus.local`,
          phone: `0856${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`,
          otpChannel: ch,
          acceptedTerms: true,
        },
      });
      expect(reg.statusCode).toBe(422);

      const resend = await ctx.app.inject({
        method: "POST",
        url: "/api/store/auth/otp/resend",
        payload: { email: BUDI.email, channel: ch, purpose: "signup" },
      });
      expect(resend.statusCode).toBe(422);

      const reset = await ctx.app.inject({
        method: "POST",
        url: "/api/store/auth/pin/reset-request",
        payload: { email: BUDI.email, channel: ch },
      });
      expect(reset.statusCode).toBe(422);
    }
  });

  it("v1.2.0 Wave 3 supports 3-step email OTP register, single-use tokens, first-time pin_setup_required & rejects PIN bypass", async () => {
    const email = `${TEST_EMAIL_PREFIX}w3_${Date.now()}@aus.local`;
    createdUserEmails.push(email);

    // Step 1: Request 6-digit email verification code
    const s1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/request-otp",
      payload: { email },
    });
    expect(s1.statusCode).toBe(200);
    const { challengeId } = s1.json() as { challengeId: string };
    expect(challengeId).toBeTruthy();

    const mail = await fetchLatestMailpitOtp(email);
    expect(mail.code).toMatch(/^\d{6}$/);

    // Wrong OTP rejected (401)
    const wrongOtp = mail.code === "000000" ? "111111" : "000000";
    const s2Bad = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/verify-otp",
      payload: { challengeId, code: wrongOtp },
    });
    expect(s2Bad.statusCode).toBe(401);

    // Valid OTP returns short-lived registrationToken with NO session cookie
    const s2Ok = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/verify-otp",
      payload: { challengeId, code: mail.code },
    });
    expect(s2Ok.statusCode).toBe(200);
    expect(extractCookieValue(s2Ok.headers["set-cookie"], "aus_cust.session_token=")).toBe("");
    const { registrationToken } = s2Ok.json() as { registrationToken: string };
    expect(registrationToken).toBeTruthy();

    // Reusing OTP rejected (422)
    const s2Reuse = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/verify-otp",
      payload: { challengeId, code: mail.code },
    });
    expect(s2Reuse.statusCode).toBe(422);

    // Step 3 without Terms rejected (422)
    const s3NoTerms = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/complete",
      payload: {
        registrationToken,
        fullName: "Wave Three User",
        password: "StrongPassword1",
        confirmPassword: "StrongPassword1",
        acceptedTerms: false,
      },
    });
    expect(s3NoTerms.statusCode).toBe(422);

    // Step 3 valid completes creation with pin_setup_required = true and NO session cookie
    const s3Ok = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/complete",
      payload: {
        registrationToken,
        fullName: "Wave Three User",
        password: "StrongPassword1",
        confirmPassword: "StrongPassword1",
        acceptedTerms: true,
      },
    });
    expect(s3Ok.statusCode).toBe(201);
    expect(extractCookieValue(s3Ok.headers["set-cookie"], "aus_cust.session_token=")).toBe("");
    const { userId, pinSetupRequired } = s3Ok.json() as { userId: string; pinSetupRequired: boolean };
    createdUserIds.push(userId);
    expect(pinSetupRequired).toBe(true);

    // Verify DB state: Argon2id password_hash, pin_setup_required=true, terms_accepted_at set, phone NULL
    const dbUser = await migrator.query<{
      password_hash: string;
      pin_setup_required: boolean;
      terms_accepted_at: Date;
      phone_enc: string | null;
    }>("SELECT password_hash, pin_setup_required, terms_accepted_at, phone_enc FROM auth_customer.users WHERE id = $1", [userId]);
    expect(dbUser.rows[0]?.password_hash).toMatch(/^\$argon2id\$/);
    expect(dbUser.rows[0]?.pin_setup_required).toBe(true);
    expect(dbUser.rows[0]?.terms_accepted_at).toBeTruthy();
    expect(dbUser.rows[0]?.phone_enc).toBeNull();

    // Reusing consumed registrationToken rejected (401)
    const s3Replay = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register/complete",
      payload: {
        registrationToken,
        fullName: "Replay User",
        password: "StrongPassword1",
        confirmPassword: "StrongPassword1",
        acceptedTerms: true,
      },
    });
    expect(s3Replay.statusCode).toBe(401);

    // Step 2 access without Step 1 cookie rejected (401)
    const noMfa = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/login/pin",
      payload: { pin: "739204" },
    });
    expect(noMfa.statusCode).toBe(401);

    // Legacy single-step PIN bypass rejected (410)
    const bypass = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/pin/login",
      payload: { email: BUDI.email, pin: BUDI_PIN },
    });
    expect(bypass.statusCode).toBe(410);

    // First-time login Step 1 -> mode: "pin_setup", HttpOnly MFA cookie, NO session cookie
    const l1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/login/password",
      payload: { email, password: "StrongPassword1" },
    });
    expect(l1.statusCode).toBe(200);
    expect((l1.json() as { mode: string }).mode).toBe("pin_setup");
    const mfaRaw = rawSetCookies(l1.headers["set-cookie"]).find((c) => c.startsWith("aus_cust_mfa=")) ?? "";
    expect(mfaRaw).toContain("HttpOnly");
    expect(mfaRaw.toLowerCase()).toContain("samesite=lax");
    expect(extractCookieValue(l1.headers["set-cookie"], "aus_cust.session_token=")).toBe("");
    const mfaCookie = extractCookiePair(l1.headers["set-cookie"], "aus_cust_mfa=");

    // First-time PIN setup -> clears pin_setup_required & issues real session cookie
    const setupOk = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/login/pin-setup",
      headers: { cookie: mfaCookie },
      payload: { pin: "739204", confirmPin: "739204" },
    });
    expect(setupOk.statusCode).toBe(200);
    const sessionCookie = extractCookieValue(setupOk.headers["set-cookie"], "aus_cust.session_token=");
    expect(sessionCookie).toContain("aus_cust.session_token=");

    // Reusing consumed MFA challenge cookie rejected (401)
    const mfaReplay = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/login/pin-setup",
      headers: { cookie: mfaCookie },
      payload: { pin: "739204", confirmPin: "739204" },
    });
    expect(mfaReplay.statusCode).toBe(401);

    const dbAfter = await migrator.query<{ pin_setup_required: boolean }>(
      "SELECT pin_setup_required FROM auth_customer.users WHERE id = $1",
      [userId]
    );
    expect(dbAfter.rows[0]?.pin_setup_required).toBe(false);
  });

  it("v1.2.0 Wave 3 returns 503 when Google OAuth env vars are unset and rejects state mismatch when configured", async () => {
    const status = await ctx.app.inject({ method: "GET", url: "/api/store/auth/google/status" });
    expect(status.statusCode).toBe(200);
    expect((status.json() as { configured: boolean }).configured).toBe(false);

    const unconf = await ctx.app.inject({ method: "GET", url: "/api/store/auth/google" });
    expect(unconf.statusCode).toBe(503);

    const oauthCtx = await buildCustomerApp({
      env: {
        ...env,
        GOOGLE_CLIENT_ID: "dummy-client-id.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "dummy-client-secret-value-for-test", // gitleaks:allow
        GOOGLE_CALLBACK_URL: "http://shop.localhost:8080/api/store/auth/google/callback",
      },
    });
    try {
      await oauthCtx.app.ready();
      const start = await oauthCtx.app.inject({
        method: "GET",
        url: "/api/store/auth/google?next=https://evil.example",
      });
      expect(start.statusCode).toBe(302);
      const loc = String(start.headers.location ?? "");
      expect(loc).toContain("https://accounts.google.com/o/oauth2/v2/auth");
      expect(loc).toContain("code_challenge_method=S256");
      expect(loc).toContain("nonce=");

      const mismatch = await oauthCtx.app.inject({
        method: "GET",
        url: "/api/store/auth/google/callback?code=abc&state=wrong-state",
        headers: { cookie: "aus_oauth_state=different-state" },
      });
      expect(mismatch.statusCode).toBe(403);
    } finally {
      await oauthCtx.close();
    }
  });

  it("FR-04 enforces PIN validation, Argon2id storage, Better Auth session, disabled passkeys (410), cookie isolation, and 5-fail 423 lockout", async () => {
    const created = await registerAndVerifyEmailCustomer("pin", "739204");

    // Trivial PIN rejected (422)
    const trivial = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/pin/setup",
      headers: { cookie: created.cookie },
      payload: { pin: "123456" },
    });
    expect(trivial.statusCode).toBe(422);

    // Argon2id PHC hash stored in Postgres
    const pinRow = await migrator.query<{ pin_hash: string }>(
      "SELECT pin_hash FROM auth_customer.pin_credentials WHERE user_id = $1",
      [created.userId]
    );
    expect(pinRow.rows[0]?.pin_hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);

    // Valid 2-step login for seeded active customer Budi (200 + Better Auth session)
    const loginOk = await loginCustomerTwoStep(ctx.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(loginOk.statusCode).toBe(200);
    const budiCookie = loginOk.cookie;
    expect(budiCookie).toContain("aus_cust.");

    const baOk = await ctx.app.inject({ method: "GET", url: "/api/store/auth/ok" });
    expect(baOk.statusCode).toBe(200);

    const baSession = await ctx.app.inject({
      method: "GET",
      url: "/api/store/auth/get-session",
      headers: { cookie: budiCookie },
    });
    expect(baSession.statusCode).toBe(200);
    expect((baSession.json() as { user: { id: string } }).user.id).toBe(BUDI.id);

    const pkUnauth = await ctx.app.inject({
      method: "GET",
      url: "/api/store/auth/passkey/generate-register-options",
    });
    expect(pkUnauth.statusCode).toBe(410);
    expect(pkUnauth.json()).toEqual({
      error: "PASSKEY_DISABLED",
      message: "Use Email, Password, and 6-digit PIN sign-in.",
    });

    const pkOpts = await ctx.app.inject({
      method: "GET",
      url: "/api/store/auth/passkey/generate-register-options",
      headers: { cookie: budiCookie },
    });
    expect(pkOpts.statusCode).toBe(410);
    expect(pkOpts.json()).toEqual({
      error: "PASSKEY_DISABLED",
      message: "Use Email, Password, and 6-digit PIN sign-in.",
    });

    const pkVerifyBypass = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/passkey/verify-authentication",
      payload: { email: BUDI.email },
    });
    expect(pkVerifyBypass.statusCode).toBe(410);
    expect(pkVerifyBypass.headers["set-cookie"]).toBeUndefined();
    expect(pkVerifyBypass.json()).toEqual({
      error: "PASSKEY_DISABLED",
      message: "Use Email, Password, and 6-digit PIN sign-in.",
    });

    // Staff realm cookie rejected on customer-api
    const staffCookieRejected = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: "aus_staff.session_token=forged-staff-token" },
    });
    expect(staffCookieRejected.statusCode).toBe(401);

    // Ensure created user has a password hash for 2-step lockout testing
    await migrator.query(
      "UPDATE auth_customer.users SET password_hash = $2 WHERE id = $1",
      [created.userId, await hashSecret(CUST_PW)]
    );

    // 5 consecutive failed PIN attempts -> 423 Locked (even with correct PIN on 6th try)
    for (let i = 1; i <= 4; i++) {
      const fail = await loginCustomerTwoStep(ctx.app, {
        email: created.email,
        password: CUST_PW,
        pin: "918273",
      });
      expect(fail.statusCode).toBe(401);
    }
    const fifthFail = await loginCustomerTwoStep(ctx.app, {
      email: created.email,
      password: CUST_PW,
      pin: "918273",
    });
    expect(fifthFail.statusCode).toBe(423);

    const lockedEvenCorrect = await loginCustomerTwoStep(ctx.app, {
      email: created.email,
      password: CUST_PW,
      pin: created.pin,
    });
    expect(lockedEvenCorrect.statusCode).toBe(423);

    // Unlock and confirm valid login clears failed_attempts counter
    await migrator.query(
      "UPDATE auth_customer.pin_credentials SET locked_until = NOW() - INTERVAL '1 second' WHERE user_id = $1",
      [created.userId]
    );
    const afterUnlock = await loginCustomerTwoStep(ctx.app, {
      email: created.email,
      password: CUST_PW,
      pin: created.pin,
    });
    expect(afterUnlock.statusCode).toBe(200);
    const cleared = await migrator.query<{ failed_attempts: number; locked_until: Date | null }>(
      "SELECT failed_attempts, locked_until FROM auth_customer.pin_credentials WHERE user_id = $1",
      [created.userId]
    );
    expect(cleared.rows[0]?.failed_attempts).toBe(0);
    expect(cleared.rows[0]?.locked_until).toBeNull();
  });

  it("FR-04 triggers 202 Accepted Email OTP double-verification for dormant >= 30d customer (sari@aus.local) even with valid PIN", async () => {
    try {
      const challenge = await loginCustomerTwoStep(ctx.app, {
        email: SARI.email,
        password: CUST_PW,
        pin: SARI_PIN,
      });
      expect(challenge.statusCode).toBe(202);
      expect(challenge.cookie).toBe("");
      const body = challenge.body as { status: string; challengeId: string };
      expect(body.status).toBe("dormant_email_otp_required");
      expect(body.challengeId).toBeTruthy();

      const mail = await fetchLatestMailpitOtp(SARI.email);
      const verified = await ctx.app.inject({
        method: "POST",
        url: "/api/store/auth/dormant/verify",
        payload: { challengeId: body.challengeId, code: mail.code },
      });
      expect(verified.statusCode).toBe(200);
      const sariCookie = extractCookieValue(verified.headers["set-cookie"]);
      expect(sariCookie).toContain("aus_cust.");

      const me = await ctx.app.inject({
        method: "GET",
        url: "/api/store/me",
        headers: { cookie: sariCookie },
      });
      expect(me.statusCode).toBe(200);
      expect((me.json() as { id: string }).id).toBe(SARI.id);
    } finally {
      await migrator.query(
        "UPDATE auth_customer.users SET last_active_at = NOW() - INTERVAL '45 days' WHERE id = $1",
        [SARI.id]
      );
    }
  });

  it("FR-07 supports masked profile, encrypted addresses with Indonesia bounds, cross-customer Anti-IDOR, and device session revoke", async () => {
    const userA = await registerAndVerifyEmailCustomer("addrA");
    const userB = await registerAndVerifyEmailCustomer("addrB");

    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: userA.cookie },
    });
    expect(me.statusCode).toBe(200);
    const profile = me.json() as Record<string, unknown>;
    expect(profile.email).toBe(userA.email.toLowerCase());
    expect(String(profile.email)).not.toContain("*");
    expect(String(profile.phone ?? "")).toMatch(/^(\+628|08)\d{8,13}$/);
    expect(String(profile.phone ?? "")).not.toContain("*");
    expect(profile.emailMasked).toBeTruthy();
    expect(profile.phoneMasked).toBeTruthy();
    expect(profile.email_enc).toBeUndefined();
    expect(profile.pin_hash).toBeUndefined();

    // Unauthenticated /api/store/me stays 401
    const unauthMe = await ctx.app.inject({ method: "GET", url: "/api/store/me" });
    expect(unauthMe.statusCode).toBe(401);

    const patched = await ctx.app.inject({
      method: "PATCH",
      url: "/api/store/me",
      headers: { cookie: userA.cookie },
      payload: { fullName: "Updated Addr A", themePreference: "dark" },
    });
    expect(patched.statusCode).toBe(200);
    expect((patched.json() as { themePreference: string }).themePreference).toBe("dark");

    // Out-of-bounds Indonesia coordinates rejected (422)
    const badCoords = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie: userA.cookie },
      payload: {
        label: "Mars",
        recipientName: "Test Mars",
        recipientPhone: "081234567890",
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        streetAddress: "Jl. Test Invalid No. 1",
        latitude: 20.0,
        longitude: 150.0,
      },
    });
    expect(badCoords.statusCode).toBe(422);

    // Valid Indonesia address encrypted in DB and decrypted on GET
    const addrRes = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie: userA.cookie },
      payload: {
        label: "Office",
        recipientName: "Addr A Recipient",
        recipientPhone: "081299998888",
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Setiabudi",
        postalCode: "12910",
        streetAddress: "Jl. Jenderal Sudirman Kav. 52",
        latitude: -6.225,
        longitude: 106.809,
        isDefault: true,
      },
    });
    expect(addrRes.statusCode).toBe(201);
    const createdAddr = addrRes.json() as { id: string; streetAddress: string };
    expect(createdAddr.streetAddress).toBe("Jl. Jenderal Sudirman Kav. 52");

    const dbAddr = await migrator.query<{
      street_address_enc: string;
      latitude_enc: string;
      longitude_enc: string;
    }>("SELECT street_address_enc, latitude_enc, longitude_enc FROM commerce.customer_addresses WHERE id = $1", [
      createdAddr.id,
    ]);
    expect(dbAddr.rows[0]?.street_address_enc.startsWith("v1:")).toBe(true);
    expect(dbAddr.rows[0]?.street_address_enc).not.toContain("Sudirman");
    expect(dbAddr.rows[0]?.latitude_enc.startsWith("v1:")).toBe(true);

    // Cross-customer IDOR on address update & delete returns 404
    const idorPatch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/addresses/${createdAddr.id}`,
      headers: { cookie: userB.cookie },
      payload: { label: "Hijacked" },
    });
    expect(idorPatch.statusCode).toBe(404);

    const idorDel = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/addresses/${createdAddr.id}`,
      headers: { cookie: userB.cookie },
    });
    expect(idorDel.statusCode).toBe(404);

    // Second login for userA creates second session; userB cannot revoke it (404)
    await migrator.query(
      "UPDATE auth_customer.users SET password_hash = $2 WHERE id = $1",
      [userA.userId, await hashSecret(CUST_PW)]
    );
    const login2 = await loginCustomerTwoStep(ctx.app, {
      email: userA.email,
      password: CUST_PW,
      pin: userA.pin,
    });
    const userACookie2 = login2.cookie;
    const sessionsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/sessions",
      headers: { cookie: userA.cookie },
    });
    expect(sessionsRes.statusCode).toBe(200);
    const sessions = (sessionsRes.json() as { sessions: Array<{ id: string; isCurrent: boolean }> }).sessions;
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const otherSession = sessions.find((s) => !s.isCurrent)!;

    const idorRevoke = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/sessions/${otherSession.id}`,
      headers: { cookie: userB.cookie },
    });
    expect(idorRevoke.statusCode).toBe(404);

    // userA revokes own other session -> that session immediately returns 401
    const revokeOk = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/sessions/${otherSession.id}`,
      headers: { cookie: userA.cookie },
    });
    expect(revokeOk.statusCode).toBe(200);

    const revokedCheck = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: userACookie2 },
    });
    expect(revokedCheck.statusCode).toBe(401);

    // logout-all revokes current session too
    const logoutAll = await ctx.app.inject({
      method: "POST",
      url: "/api/store/sessions/logout-all",
      headers: { cookie: userA.cookie },
    });
    expect(logoutAll.statusCode).toBe(200);
    const afterLogoutAll = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: userA.cookie },
    });
    expect(afterLogoutAll.statusCode).toBe(401);
  });

  it("FR-25 enforces 1/24h data export rate limit (429), blocks delete with active orders (409), and anonymizes clean accounts", async () => {
    // Active order delete guard on Budi
    const budiLogin = await loginCustomerTwoStep(ctx.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    const budiCookie = budiLogin.cookie;
    const blockedDel = await ctx.app.inject({
      method: "POST",
      url: "/api/store/privacy/delete",
      headers: { cookie: budiCookie },
      payload: { confirmText: "DELETE-MY-ACCOUNT", accepted: true },
    });
    expect(blockedDel.statusCode).toBe(409);
    const blockedBody = blockedDel.json() as { blockingCodes: string[] };
    expect(blockedBody.blockingCodes.length).toBeGreaterThan(0);

    // Clean account: export once (200), repeat within 24h (429), delete cleanly (200)
    const clean = await registerAndVerifyEmailCustomer("priv");
    const export1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/privacy/export",
      headers: { cookie: clean.cookie },
    });
    expect(export1.statusCode).toBe(200);
    const exported = export1.json() as { profile: Record<string, unknown> };
    expect(exported.profile.pin_hash).toBeUndefined();
    expect(exported.profile.email_enc).toBeUndefined();

    const export2 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/privacy/export",
      headers: { cookie: clean.cookie },
    });
    expect(export2.statusCode).toBe(429);

    const delOk = await ctx.app.inject({
      method: "POST",
      url: "/api/store/privacy/delete",
      headers: { cookie: clean.cookie },
      payload: { confirmText: "DELETE-MY-ACCOUNT", accepted: true },
    });
    expect(delOk.statusCode).toBe(200);

    const anonRow = await migrator.query<{ status: string; full_name: string }>(
      "SELECT status, full_name FROM auth_customer.users WHERE id = $1",
      [clean.userId]
    );
    expect(anonRow.rows[0]?.status).toBe("anonymized");
    expect(anonRow.rows[0]?.full_name).toBe("Deleted User");

    const afterDelMe = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: clean.cookie },
    });
    expect(afterDelMe.statusCode).toBe(401);
  });

  it("v1.4.0 W2 (#13, #16, #18, #19): profile edit+Email OTP (single-use GETDEL), createdAt, courier notes & atomic default switch", async () => {
    const u1 = await registerAndVerifyEmailCustomer("w2prof");
    const u2 = await registerAndVerifyEmailCustomer("w2other");

    // /me includes createdAt (#13)
    const meRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: u1.cookie },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().createdAt).toBeTruthy();

    // PATCH /api/store/profile updates Name & Phone immediately, ignores unverified email (#16)
    const newPhone = `0813${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const patchRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/store/profile",
      headers: { cookie: u1.cookie },
      payload: {
        fullName: "Wave Renamed User",
        phone: newPhone,
        email: "hijack@evil.invalid",
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().fullName).toBe("Wave Renamed User");
    expect(patchRes.json().phone).toContain(newPhone.slice(-8));
    expect(patchRes.json().phoneMasked).toContain(newPhone.slice(-4));
    expect(patchRes.json().emailMasked).not.toContain("evil.invalid");

    // Email OTP request -> reject wrong code -> verify valid OTP swaps email -> reject replay
    const targetEmail = `${TEST_EMAIL_PREFIX}w2swapped_${Date.now()}@aus.local`;
    createdUserEmails.push(targetEmail);
    const reqOtp = await ctx.app.inject({
      method: "POST",
      url: "/api/store/profile/email/request-otp",
      headers: { cookie: u1.cookie },
      payload: { newEmail: targetEmail },
    });
    expect(reqOtp.statusCode).toBe(200);
    const reqOtpBody = reqOtp.json() as { challengeId: string };
    expect(JSON.stringify(reqOtpBody)).not.toMatch(/"code"/);

    // Wrong OTP rejected (401)
    const wrongOtp = await ctx.app.inject({
      method: "POST",
      url: "/api/store/profile/email/verify-otp",
      headers: { cookie: u1.cookie },
      payload: { challengeId: reqOtpBody.challengeId, code: "000000" },
    });
    expect(wrongOtp.statusCode).toBe(401);

    // Anti-IDOR: u2 cannot verify u1's challenge
    const mail = await fetchLatestMailpitOtp(targetEmail);
    const idorVerify = await ctx.app.inject({
      method: "POST",
      url: "/api/store/profile/email/verify-otp",
      headers: { cookie: u2.cookie },
      payload: { challengeId: reqOtpBody.challengeId, code: mail.code },
    });
    expect(idorVerify.statusCode).toBe(404);

    // Valid OTP swaps email cleanly
    const verifyOk = await ctx.app.inject({
      method: "POST",
      url: "/api/store/profile/email/verify-otp",
      headers: { cookie: u1.cookie },
      payload: { challengeId: reqOtpBody.challengeId, code: mail.code },
    });
    expect(verifyOk.statusCode).toBe(200);
    expect(verifyOk.json().email).toBe(targetEmail);
    expect(verifyOk.json().emailMasked).toBe(`t***@aus.local`);

    // Replay rejected (single-use GETDEL)
    const replay = await ctx.app.inject({
      method: "POST",
      url: "/api/store/profile/email/verify-otp",
      headers: { cookie: u1.cookie },
      payload: { challengeId: reqOtpBody.challengeId, code: mail.code },
    });
    expect(replay.statusCode).toBe(422);

    // Address with courierNotes + atomic one-click default switch + Anti-IDOR (#18, #19)
    const a1 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie: u1.cookie },
      payload: {
        label: "Home",
        recipientName: "Wave User",
        recipientPhone: "081200001111",
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        streetAddress: "Jl. Senopati No. 10",
        courierNotes: "Ring bell twice",
        latitude: -6.2297,
        longitude: 106.8091,
        isDefault: true,
      },
    });
    expect(a1.statusCode).toBe(201);
    expect(a1.json().courierNotes).toBe("Ring bell twice");
    expect(a1.json().isDefault).toBe(true);

    const a2 = await ctx.app.inject({
      method: "POST",
      url: "/api/store/addresses",
      headers: { cookie: u1.cookie },
      payload: {
        label: "Studio",
        recipientName: "Wave User",
        recipientPhone: "081200002222",
        province: "Jawa Timur",
        city: "Surabaya",
        district: "Gubeng",
        postalCode: "60281",
        streetAddress: "Jl. Pemuda No. 88",
        courierNotes: "Security gate",
        latitude: -7.2653,
        longitude: 112.7521,
        isDefault: false,
      },
    });
    expect(a2.statusCode).toBe(201);
    const a1Id = a1.json().id as string;
    const a2Id = a2.json().id as string;

    // Anti-IDOR: u2 cannot switch u1's default address
    const idorDef = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/addresses/${a2Id}/default`,
      headers: { cookie: u2.cookie },
    });
    expect(idorDef.statusCode).toBe(404);

    // One-click switch moves default atomically to a2
    const switchDef = await ctx.app.inject({
      method: "PATCH",
      url: `/api/store/addresses/${a2Id}/default`,
      headers: { cookie: u1.cookie },
    });
    expect(switchDef.statusCode).toBe(200);
    expect(switchDef.json().isDefault).toBe(true);

    const listAddr = await ctx.app.inject({
      method: "GET",
      url: "/api/store/addresses",
      headers: { cookie: u1.cookie },
    });
    const rows = listAddr.json().addresses as Array<{ id: string; isDefault: boolean }>;
    expect(rows.find((r) => r.id === a1Id)?.isDefault).toBe(false);
    expect(rows.find((r) => r.id === a2Id)?.isDefault).toBe(true);
  });
});
