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
  sha256Hex,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const BUDI_PIN = "482917"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow

function rawSetCookies(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function sessionTokenHashFromCookie(cookie: string): string {
  const value = decodeURIComponent(cookie.split("=").slice(1).join("="));
  const rawToken = value.split(".")[0] ?? "";
  return sha256Hex(rawToken);
}

describe("v1.13.0 Wave 3b [FR-add-C10]: Customer Session Timeout, Sliding Idle Refresh & 24h Absolute Cap", () => {
  let env: AppEnv;
  let customerApp: CustomerAppInstance;
  let migrator: Client;
  let testUserId = "";
  let testUserEmail = "";
  const testUserPin = "749261"; // gitleaks:allow

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();

    customerApp = await buildCustomerApp({ env });
    await customerApp.app.ready();
    await resetRedisAuthKeys(customerApp.redis);

    // Create an isolated active customer so we can safely mutate session timestamps without affecting Budi
    testUserId = `cst_${generateNonSequentialId(16)}`;
    testUserEmail = `w3b_sess_${Date.now()}@aus.local`;
    await migrator.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
         email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,NULL,NULL,NULL,$6,FALSE,TRUE,FALSE,'v1.2',NOW(),'active',NOW())`,
      [
        testUserId,
        "Session Timeout Tester",
        encryptPii(testUserEmail, env.PII_ENCRYPTION_KEY_HEX),
        computeBlindIndex(testUserEmail, env.PII_HMAC_KEY_HEX),
        maskEmail(testUserEmail),
        await hashSecret(CUST_PW),
      ]
    );
    await migrator.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,0,NULL,NOW())`,
      [testUserId, await hashSecret(testUserPin)]
    );
  });

  afterAll(async () => {
    try {
      if (testUserId) {
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [testUserId]);
        await migrator.query("DELETE FROM auth_customer.pin_credentials WHERE user_id = $1", [testUserId]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = $1", [testUserId]);
      }
      await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [BUDI.id]);
      if (customerApp?.redis) {
        await clearRateLimits(customerApp.redis);
      }
    } finally {
      await customerApp?.close();
      await migrator?.end();
    }
  });

  it("[FR-add-C10] verifies zero new migration required (count remains 37)", async () => {
    const applied = await runMigrations(env);
    expect(applied.length).toBe(37);
  });

  it("[FR-add-C10] rejects guest, expired, and revoked sessions with 401 on POST /api/store/auth/session/refresh", async () => {
    // 1. Guest (no cookie) -> 401
    const guestRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: { origin: "http://shop.localhost:8080" },
    });
    expect(guestRes.statusCode).toBe(401);

    // 2. Disallowed Origin CSRF lock -> 403
    const loginForCsrf = await loginCustomerTwoStep(customerApp.app, {
      email: testUserEmail,
      password: CUST_PW,
      pin: testUserPin,
    });
    expect(loginForCsrf.statusCode).toBe(200);
    const csrfBlocked = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: loginForCsrf.cookie,
        origin: "https://evil.example",
      },
    });
    expect(csrfBlocked.statusCode).toBe(403);

    // 3. Expired idle session -> 401
    await migrator.query(
      "UPDATE auth_customer.sessions SET expires_at = NOW() - INTERVAL '10 seconds' WHERE user_id = $1 AND revoked_at IS NULL",
      [testUserId]
    );
    const expiredRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: loginForCsrf.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(expiredRes.statusCode).toBe(401);

    // 4. Revoked session (after logout) -> 401
    const loginForRevoke = await loginCustomerTwoStep(customerApp.app, {
      email: testUserEmail,
      password: CUST_PW,
      pin: testUserPin,
    });
    expect(loginForRevoke.statusCode).toBe(200);
    const logoutRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/logout",
      headers: {
        cookie: loginForRevoke.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(logoutRes.statusCode).toBe(200);

    const revokedRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: loginForRevoke.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(revokedRes.statusCode).toBe(401);
  });

  it("[FR-add-C10] extends idle TTL on sliding refresh, exposes session metadata on /me, and preserves HttpOnly + SameSite=Lax cookie flags", async () => {
    const login = await loginCustomerTwoStep(customerApp.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(login.statusCode).toBe(200);

    // Verify /api/store/me returns session timing metadata
    const meRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: login.cookie },
    });
    expect(meRes.statusCode).toBe(200);
    const meBody = meRes.json() as {
      id: string;
      session?: {
        expiresAt: string;
        absoluteExpiresAt: string;
        idleTimeoutSeconds: number;
        warningWindowSeconds: number;
      };
    };
    expect(meBody.session).toBeDefined();
    expect(meBody.session?.idleTimeoutSeconds).toBe(1800);
    expect(meBody.session?.warningWindowSeconds).toBe(120);

    // Simulate customer idle for 25 minutes on the exact session created by this login
    const loginTokenHash = sessionTokenHashFromCookie(login.cookie);
    const beforeSess = await migrator.query<{ id: string; created_at: Date; expires_at: Date }>(
      `UPDATE auth_customer.sessions
       SET expires_at = NOW() + INTERVAL '5 minutes'
       WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id, created_at, expires_at`,
      [loginTokenHash, BUDI.id]
    );
    expect(beforeSess.rowCount).toBe(1);
    const oldExpiresMs = beforeSess.rows[0]!.expires_at.getTime();
    const createdAtMs = beforeSess.rows[0]!.created_at.getTime();

    const refreshRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: login.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(refreshRes.statusCode).toBe(200);

    const payload = refreshRes.json() as {
      expiresAt: string;
      absoluteExpiresAt: string;
      idleTimeoutSeconds: number;
      warningWindowSeconds: number;
    };
    expect(payload.idleTimeoutSeconds).toBe(1800);
    expect(payload.warningWindowSeconds).toBe(120);

    const newExpiresMs = new Date(payload.expiresAt).getTime();
    const absExpiresMs = new Date(payload.absoluteExpiresAt).getTime();
    // Sliding refresh must extend expiresAt meaningfully beyond the old 5-minute mark (close to 30m from now)
    expect(newExpiresMs).toBeGreaterThan(oldExpiresMs + 20 * 60 * 1000);
    expect(absExpiresMs).toBe(createdAtMs + 24 * 60 * 60 * 1000);
    expect(newExpiresMs).toBeLessThanOrEqual(absExpiresMs);

    // Cookie flags preserved (HttpOnly, SameSite=Lax, Path=/) and no raw token leakage in JSON body
    const setCookies = rawSetCookies(refreshRes.headers["set-cookie"]);
    const sessionCookie = setCookies.find((c) => c.startsWith("aus_cust.session_token=")) ?? "";
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie.toLowerCase()).toContain("samesite=lax");
    expect(sessionCookie).toContain("Path=/");
    expect(JSON.stringify(payload)).not.toContain("aus_cust.session_token");
  });

  it("[FR-add-C10] enforces hard 24h absolute cap: clamps refresh at createdAt + 24h and rejects sessions past 24h with 401", async () => {
    const login = await loginCustomerTwoStep(customerApp.app, {
      email: testUserEmail,
      password: CUST_PW,
      pin: testUserPin,
    });
    expect(login.statusCode).toBe(200);

    // Case A: Session created 23h 55m ago (only 5m left before hard 24h absolute cap)
    const loginTokenHash = sessionTokenHashFromCookie(login.cookie);
    const nearCapRes = await migrator.query<{ id: string; created_at: Date }>(
      `UPDATE auth_customer.sessions
       SET created_at = NOW() - INTERVAL '23 hours 55 minutes',
           expires_at = NOW() + INTERVAL '2 minutes'
       WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id, created_at`,
      [loginTokenHash, testUserId]
    );
    expect(nearCapRes.rowCount).toBe(1);
    const createdAtMs = nearCapRes.rows[0]!.created_at.getTime();
    const expectedAbsoluteMs = createdAtMs + 24 * 60 * 60 * 1000;

    const clampedRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: login.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(clampedRes.statusCode).toBe(200);
    const clampedBody = clampedRes.json() as {
      expiresAt: string;
      absoluteExpiresAt: string;
      idleTimeoutSeconds: number;
      warningWindowSeconds: number;
    };
    const clampedExpiresMs = new Date(clampedBody.expiresAt).getTime();
    const clampedAbsMs = new Date(clampedBody.absoluteExpiresAt).getTime();
    expect(clampedAbsMs).toBe(expectedAbsoluteMs);
    // Must NEVER extend past createdAt + 24h
    expect(clampedExpiresMs).toBe(expectedAbsoluteMs);
    expect(clampedExpiresMs - Date.now()).toBeLessThanOrEqual(6 * 60 * 1000);

    // Confirm DB row was also clamped to <= created_at + 24h
    const dbRow = await migrator.query<{ expires_at: Date }>(
      "SELECT expires_at FROM auth_customer.sessions WHERE id = $1",
      [nearCapRes.rows[0]!.id]
    );
    expect(dbRow.rows[0]!.expires_at.getTime()).toBe(expectedAbsoluteMs);

    // Case B: Session created 24h 1m ago (even if expires_at is in the future) -> hard 401
    await migrator.query(
      `UPDATE auth_customer.sessions
       SET created_at = NOW() - INTERVAL '24 hours 1 minute',
           expires_at = NOW() + INTERVAL '10 minutes'
       WHERE id = $1`,
      [nearCapRes.rows[0]!.id]
    );
    const pastCapRefresh = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/auth/session/refresh",
      headers: {
        cookie: login.cookie,
        origin: "http://shop.localhost:8080",
      },
    });
    expect(pastCapRefresh.statusCode).toBe(401);

    const pastCapMe = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/me",
      headers: { cookie: login.cookie },
    });
    expect(pastCapMe.statusCode).toBe(401);
  });
});
