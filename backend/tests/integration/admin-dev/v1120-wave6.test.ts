import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertAllowlistedProviderUrl,
  decryptPii,
  generateNonSequentialId,
  gramsToKilograms,
  runMigrations,
  type AppEnv,
  type ShippingFetchFn,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const STAFF_EMAIL = "staff1@aus.local";
const STAFF_PASS = "AdmLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

const randomCode = (prefix: string) =>
  `${prefix}${generateNonSequentialId(16)
    .slice(0, 4)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "X")}`;

describe("v1.12.0 Wave 6: Migration 032, Optional External Shipping Courier APIs (Biteship + RajaOngkir V2 + Direct Slot), AEAD Credentials, SSRF Allowlist, Rate Cache & Fallback (FR-1200-09)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let devCookie = "";
  let managerCookie = "";
  let staffCookie = "";

  const mockCalls: Array<{ url: string; init: RequestInit | undefined }> = [];
  let mockHandler: (url: string, init: RequestInit | undefined) => Promise<Response> = async () =>
    new Response(JSON.stringify({ success: true, pricing: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  const injectedFetch: ShippingFetchFn = vi.fn(async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    mockCalls.push({ url, init });
    return mockHandler(url, init);
  });

  const createdCourierIds: string[] = [];
  let seedJneId = "";
  let seedJneUnpublishedBackup: Record<string, unknown> | null = null;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await Promise.all([migrator.connect(), customerDb.connect(), opsDb.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env, shippingFetchFn: injectedFetch });
    await opsCtx.app.ready();

    const jneRow = await migrator.query<{
      id: string;
      unpublished_changes_json: Record<string, unknown> | null;
    }>(
      "SELECT id, unpublished_changes_json FROM commerce.couriers WHERE courier_code = 'JNE' LIMIT 1"
    );
    seedJneId = jneRow.rows[0]!.id;
    seedJneUnpublishedBackup = jneRow.rows[0]!.unpublished_changes_json;

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = ANY($1::text[])",
      [[DEV_EMAIL, MANAGER_EMAIL, STAFF_EMAIL]]
    );

    const [devLogin, mgrLogin, stfLogin] = await Promise.all([
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email: DEV_EMAIL, password: DEV_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      }),
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: {
          email: MANAGER_EMAIL,
          password: MANAGER_PASS,
          code: generateTotp(SEEDED_TOTP_BASE32, 0),
        },
      }),
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email: STAFF_EMAIL, password: STAFF_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      }),
    ]);

    expect(devLogin.statusCode).toBe(200);
    expect(mgrLogin.statusCode).toBe(200);
    expect(stfLogin.statusCode).toBe(200);
    devCookie = extractStaffCookie(devLogin.headers["set-cookie"]);
    managerCookie = extractStaffCookie(mgrLogin.headers["set-cookie"]);
    staffCookie = extractStaffCookie(stfLogin.headers["set-cookie"]);
  });

  afterAll(async () => {
    // Clean up all test rows & cached rate keys
    if (createdCourierIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.courier_api_configs WHERE courier_id = ANY($1::text[])",
        [createdCourierIds]
      );
      await migrator.query(
        "DELETE FROM commerce.courier_service_tiers WHERE courier_id = ANY($1::text[])",
        [createdCourierIds]
      );
      await migrator.query("DELETE FROM commerce.couriers WHERE id = ANY($1::text[])", [
        createdCourierIds,
      ]);
    }
    if (seedJneId) {
      await migrator.query("DELETE FROM commerce.courier_api_configs WHERE courier_id = $1", [
        seedJneId,
      ]);
      await migrator.query(
        "UPDATE commerce.couriers SET unpublished_changes_json = $2::jsonb WHERE id = $1",
        [seedJneId, seedJneUnpublishedBackup ? JSON.stringify(seedJneUnpublishedBackup) : null]
      );
    }
    const cacheKeys = await redis.keys("aus:shiprate:*");
    if (cacheKeys.length > 0) await redis.del(...cacheKeys);
    await Promise.allSettled([
      opsCtx?.close(),
      migrator?.end(),
      customerDb?.end(),
      opsDb?.end(),
    ]);
    redis?.disconnect();
  });

  async function createTestCourier(codePrefix: string): Promise<{ id: string; code: string }> {
    const code = randomCode(codePrefix);
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: devCookie, "x-typed-confirmation-token": code },
      payload: {
        courierCode: code,
        courierName: `Wave6 Test ${code}`,
        coverageRegion: "nationwide",
        trackingMode: "auto_awb",
        priority: 40,
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 18000,
            etaMinDays: 2,
            etaMaxDays: 4,
            isActive: true,
          },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().courier.id as string;
    createdCourierIds.push(id);
    return { id, code };
  }

  it("applies Migration 032 2x idempotently (count:34) and enforces zero access for aus_customer_db_role & no DELETE for aus_ops_db_role", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("032_v1120_courier_external_api.sql");
    expect(first.length).toBe(36);
    expect(second.length).toBe(36);

    await expect(
      customerDb.query("SELECT * FROM commerce.courier_api_configs LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query(
        "INSERT INTO commerce.courier_api_configs (courier_id) VALUES ($1)",
        [seedJneId]
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      opsDb.query("DELETE FROM commerce.courier_api_configs WHERE courier_id = 'nonexistent'")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("provides SSRF host allowlist rejection, HTTPS-only enforcement, and gramsToKilograms helper", () => {
    expect(gramsToKilograms(1000)).toBe(1);
    expect(gramsToKilograms(1250)).toBe(1.25);
    expect(gramsToKilograms(350)).toBe(0.35);

    expect(() =>
      assertAllowlistedProviderUrl("biteship", "https://api.biteship.com/v1/rates/couriers")
    ).not.toThrow();
    expect(() =>
      assertAllowlistedProviderUrl("rajaongkir_v2", "https://rajaongkir.komerce.id/api/v1/track/waybill")
    ).not.toThrow();

    expect(() =>
      assertAllowlistedProviderUrl("biteship", "http://api.biteship.com/v1/rates/couriers")
    ).toThrow(/HTTPS/i);
    expect(() =>
      assertAllowlistedProviderUrl("biteship", "https://evil.example.com/v1/rates/couriers")
    ).toThrow(/allowlist/i);
    expect(() =>
      assertAllowlistedProviderUrl("biteship", "https://169.254.169.254/latest/meta-data/")
    ).toThrow(/allowlist/i);
    expect(() =>
      assertAllowlistedProviderUrl("direct_carrier", "https://api.biteship.com/v1/rates/couriers")
    ).toThrow(/direct carrier|allowlist/i);
  });

  it("enforces RBAC: Developer writes credentials, Admin Manager gets 403 on credential mutations (allowed read/routing/test), Basic Admin gets 403 everywhere", async () => {
    const { id } = await createTestCourier("RB");

    // Basic Admin 403 on GET, PUT, test, rates, track
    for (const req of [
      { method: "GET" as const, url: `/api/ops/couriers/${id}/api-config` },
      { method: "GET" as const, url: "/api/ops/couriers/api-configs" },
      {
        method: "PUT" as const,
        url: `/api/ops/couriers/${id}/api-config`,
        payload: { apiEnabled: false },
      },
      { method: "POST" as const, url: `/api/ops/couriers/${id}/api-config/test` },
      {
        method: "POST" as const,
        url: `/api/ops/couriers/${id}/api-config/rates`,
        payload: { destinationPostalCode: "12190" },
      },
      {
        method: "POST" as const,
        url: `/api/ops/couriers/${id}/api-config/track`,
        payload: { waybillId: "AWB123456" },
      },
    ]) {
      const res = await opsCtx.app.inject({ ...req, headers: { cookie: staffCookie } });
      expect(res.statusCode, `${req.method} ${req.url} Basic Admin`).toBe(403);
    }

    // Admin Manager gets 403 when attempting to write/replace/clear API credentials
    const mgrSecretWrite = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: managerCookie },
      payload: {
        apiEnabled: true,
        provider: "biteship",
        apiKey: "biteship_live_should_be_denied_9999",
      },
    });
    expect(mgrSecretWrite.statusCode).toBe(403);

    const mgrSecretClear = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: managerCookie },
      payload: { clearApiKey: true },
    });
    expect(mgrSecretClear.statusCode).toBe(403);

    // Admin Manager CAN update non-secret routing settings & read config
    const mgrRouting = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: managerCookie },
      payload: {
        apiEnabled: false,
        provider: "biteship",
        providerCourierCode: "jne",
        originPostalCode: "12190",
        defaultWeightGrams: 1100,
      },
    });
    expect(mgrRouting.statusCode).toBe(200);
    expect(mgrRouting.json().config.apiEnabled).toBe(false);
    expect(mgrRouting.body.toLowerCase()).not.toContain("sandbox");
  });

  it("encrypts credentials with AEAD, masks GET responses (zero plaintext/ciphertext), redacts audit logs, and supports Replace & Clear", async () => {
    const { id, code } = await createTestCourier("AE");
    const rawKey = "bsh_test_secret_token_alpha_7X9K"; // gitleaks:allow
    const replacementKey = "bsh_test_secret_token_beta_2M4Q"; // gitleaks:allow

    // Reject arbitrary free-text base URL fields
    const urlReject = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "biteship",
        baseUrl: "https://evil.example.com",
      },
    });
    expect(urlReject.statusCode).toBe(422);

    const saveRes = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "biteship",
        apiKey: rawKey,
        providerCourierCode: "jne",
        allowedServiceCodes: "reg, yes",
        originPostalCode: "12190",
        defaultWeightGrams: 1000,
        requestTimeoutMs: 4000,
        rateCacheTtlSeconds: 600,
        fallbackToFlatRate: true,
      },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.body).not.toContain(rawKey);
    expect(saveRes.body).not.toContain("v1:");
    expect(saveRes.body.toLowerCase()).not.toContain("sandbox");

    // Verify DB stores AEAD ciphertext envelope, never plaintext
    const dbRow = await migrator.query<{
      api_key_enc: string;
      api_key_last4: string;
    }>("SELECT api_key_enc, api_key_last4 FROM commerce.courier_api_configs WHERE courier_id = $1", [
      id,
    ]);
    expect(dbRow.rows[0]?.api_key_enc).toMatch(/^v1:/);
    expect(dbRow.rows[0]?.api_key_enc).not.toContain(rawKey);
    expect(dbRow.rows[0]?.api_key_last4).toBe("7X9K");
    expect(decryptPii(dbRow.rows[0]!.api_key_enc, env.PII_ENCRYPTION_KEY_HEX)).toBe(rawKey);

    // GET returns only boolean + last4 mask
    const getRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: managerCookie },
    });
    expect(getRes.statusCode).toBe(200);
    const cfg = getRes.json().config;
    expect(cfg.hasApiKey).toBe(true);
    expect(cfg.apiKeyMasked).toBe("••••7X9K");
    expect(getRes.body).not.toContain(rawKey);
    expect(getRes.body).not.toContain("v1:");
    expect(getRes.body.toLowerCase()).not.toContain("sandbox");

    // Audit log must never contain raw secret
    const auditRes = await migrator.query<{ after_json: unknown }>(
      `SELECT after_json FROM ops.audit_logs
       WHERE target_id = $1 AND event_type = 'COURIER_API_CONFIG_UPDATED'
       ORDER BY occurred_at DESC LIMIT 1`,
      [code]
    );
    expect(auditRes.rows.length).toBe(1);
    const auditText = JSON.stringify(auditRes.rows[0]?.after_json ?? {});
    expect(auditText).not.toContain(rawKey);
    expect(auditText).not.toContain("v1:");

    // Empty apiKey leaves existing secret intact
    const keepRes = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: { apiKey: "", allowedServiceCodes: "reg" },
    });
    expect(keepRes.statusCode).toBe(200);
    expect(keepRes.json().config.apiKeyMasked).toBe("••••7X9K");

    // Replace overwrites encrypted value
    const replaceRes = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: { apiKey: replacementKey },
    });
    expect(replaceRes.statusCode).toBe(200);
    expect(replaceRes.json().config.apiKeyMasked).toBe("••••2M4Q");
    expect(replaceRes.body).not.toContain(replacementKey);

    // Clear removes encrypted value and last4
    const clearRes = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: { clearApiKey: true },
    });
    expect(clearRes.statusCode).toBe(200);
    expect(clearRes.json().config.hasApiKey).toBe(false);
    expect(clearRes.json().config.apiKeyMasked).toBeNull();
  });

  it("verifies Biteship & RajaOngkir V2 request shapes, service allowlist filtering, Redis rate cache hit, and flat-rate fallback on error/timeout", async () => {
    const { id: bId } = await createTestCourier("BT");
    const bKey = "biteship_mock_key_A1B2"; // gitleaks:allow
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${bId}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "biteship",
        apiKey: bKey,
        providerCourierCode: "jne",
        allowedServiceCodes: "reg",
        originPostalCode: "12190",
        defaultWeightGrams: 1100,
        rateCacheTtlSeconds: 600,
        fallbackToFlatRate: true,
      },
    });

    mockCalls.length = 0;
    mockHandler = async () =>
      new Response(
        JSON.stringify({
          success: true,
          pricing: [
            {
              courier_code: "jne",
              courier_service_code: "reg",
              courier_service_name: "Reguler",
              price: 22000,
              duration: "2 - 3 days",
            },
            {
              courier_code: "jne",
              courier_service_code: "yes",
              courier_service_name: "YES",
              price: 42000,
              duration: "1 day",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    // First lookup hits mock fetch & filters out 'yes' (not in allowlist)
    const rate1 = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${bId}/api-config/rates`,
      headers: { cookie: managerCookie },
      payload: { destinationPostalCode: "40115", weightGrams: 1100 },
    });
    expect(rate1.statusCode).toBe(200);
    expect(rate1.json().source).toBe("external_api");
    expect(rate1.json().cacheHit).toBe(false);
    expect(rate1.json().quotes).toHaveLength(1);
    expect(rate1.json().quotes[0].serviceCode).toBe("reg");
    expect(rate1.body.toLowerCase()).not.toContain("sandbox");
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0]!.url).toBe("https://api.biteship.com/v1/rates/couriers");
    expect(mockCalls[0]!.init?.redirect).toBe("error");
    expect((mockCalls[0]!.init?.headers as Record<string, string>).Authorization).toBe(bKey);
    const bBody = JSON.parse(String(mockCalls[0]!.init?.body));
    expect(bBody.items[0].weight).toBe(1100);

    // Second identical lookup MUST hit Redis cache (still 1 fetch call!)
    const rate2 = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${bId}/api-config/rates`,
      headers: { cookie: managerCookie },
      payload: { destinationPostalCode: "40115", weightGrams: 1100 },
    });
    expect(rate2.statusCode).toBe(200);
    expect(rate2.json().cacheHit).toBe(true);
    expect(mockCalls).toHaveLength(1);

    // Upstream 500 falls back cleanly to approved W5 flat rate
    mockHandler = async () => new Response("upstream error", { status: 500 });
    const rateFallback = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${bId}/api-config/rates`,
      headers: { cookie: managerCookie },
      payload: { destinationPostalCode: "60241", weightGrams: 1100 },
    });
    expect(rateFallback.statusCode).toBe(200);
    expect(rateFallback.json().source).toBe("flat_rate");
    expect(rateFallback.json().quotes.length).toBeGreaterThanOrEqual(1);
    expect(rateFallback.json().quotes[0].priceIdr).toBe(18000);
    expect(rateFallback.body.toLowerCase()).not.toContain("sandbox");

    // RajaOngkir V2 shape + form-urlencoded + tracking last_phone_number validation
    const { id: rId } = await createTestCourier("RO");
    const rKey = "raja_mock_key_C3D4"; // gitleaks:allow
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${rId}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "rajaongkir_v2",
        apiKey: rKey,
        providerCourierCode: "jne",
        originAreaId: "1750",
        defaultWeightGrams: 1200,
        requireTrackingPhoneLast5: true,
        fallbackToFlatRate: true,
      },
    });

    mockCalls.length = 0;
    mockHandler = async (url) => {
      if (url.includes("/track/waybill")) {
        return new Response(
          JSON.stringify({
            meta: { status: "success" },
            data: { summary: { status: "DELIVERED" }, manifest: [] },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          meta: { status: "success" },
          data: [{ code: "jne", service: "REG", description: "Reguler", cost: 20000, etd: "2-3 day" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const rRates = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${rId}/api-config/rates`,
      headers: { cookie: managerCookie },
      payload: { destinationAreaId: "2020", weightGrams: 1200 },
    });
    expect(rRates.statusCode).toBe(200);
    expect(mockCalls[0]!.url).toBe("https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost");
    expect((mockCalls[0]!.init?.headers as Record<string, string>).key).toBe(rKey);
    expect((mockCalls[0]!.init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/x-www-form-urlencoded"
    );
    expect(String(mockCalls[0]!.init?.body)).toContain("weight=1200");

    // Tracking missing/invalid 5-digit phone MUST return 422
    const badTrack = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${rId}/api-config/track`,
      headers: { cookie: managerCookie },
      payload: { waybillId: "JNE12345678", recipientPhoneLast5: "12ab" },
    });
    expect(badTrack.statusCode).toBe(422);

    const goodTrack = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${rId}/api-config/track`,
      headers: { cookie: managerCookie },
      payload: { waybillId: "JNE12345678", recipientPhoneLast5: "54321" },
    });
    expect(goodTrack.statusCode).toBe(200);
    expect(mockCalls[1]!.url).toBe("https://rajaongkir.komerce.id/api/v1/track/waybill");
    expect(String(mockCalls[1]!.init?.body)).toContain("last_phone_number=54321");
    expect((mockCalls[1]!.init?.headers as Record<string, string>).key).toBe(rKey);
    expect(goodTrack.body.toLowerCase()).not.toContain("sandbox");
  });

  it("handles Test Connection states (disabled, missing key, direct_carrier, mocked 200 latency) and stages E1 non-secret changes on live couriers", async () => {
    const { id } = await createTestCourier("TC");

    // 1. Disabled
    const disabledRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${id}/api-config/test`,
      headers: { cookie: managerCookie },
    });
    expect(disabledRes.statusCode).toBe(200);
    expect(disabledRes.json().ok).toBe(false);
    expect(disabledRes.json().status).toBe("disabled");
    expect(disabledRes.json().message).toContain("turned off");

    // 2. Enabled but missing key
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: { apiEnabled: true, provider: "biteship" },
    });
    const missingKeyRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${id}/api-config/test`,
      headers: { cookie: managerCookie },
    });
    expect(missingKeyRes.statusCode).toBe(200);
    expect(missingKeyRes.json().status).toBe("missing_credentials");
    expect(missingKeyRes.json().message).toContain("No API key");

    // 3. Direct carrier slot
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: { apiEnabled: true, provider: "direct_carrier" },
    });
    const directRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${id}/api-config/test`,
      headers: { cookie: managerCookie },
    });
    expect(directRes.statusCode).toBe(200);
    expect(directRes.json().status).toBe("not_configured");
    expect(directRes.json().message.toLowerCase()).toContain("direct carrier");

    // 4. Live Biteship mocked 200 latency
    const testKey = "bsh_test_conn_Z9Y8"; // gitleaks:allow
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${id}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "biteship",
        apiKey: testKey,
        providerCourierCode: "jne",
        originPostalCode: "12190",
      },
    });
    mockHandler = async () =>
      new Response(JSON.stringify({ success: true, pricing: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const okRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/couriers/${id}/api-config/test`,
      headers: { cookie: managerCookie },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().ok).toBe(true);
    expect(okRes.json().status).toBe("ok");
    expect(typeof okRes.json().latencyMs).toBe("number");
    expect(okRes.body).not.toContain(testKey);
    expect(okRes.body.toLowerCase()).not.toContain("sandbox");

    // 5. Editing non-secret external API routing on a LIVE seeded courier stages non-secret metadata in E1 unpublished_changes_json (zero secrets!)
    const liveSecret = "bsh_live_jne_NEVER_LEAK"; // gitleaks:allow
    const jneStageRes = await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/couriers/${seedJneId}/api-config`,
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: false,
        provider: "biteship",
        apiKey: liveSecret,
        providerCourierCode: "jne",
        originPostalCode: "12190",
      },
    });
    expect(jneStageRes.statusCode).toBe(200);
    const stagedRow = await migrator.query<{
      unpublished_changes_json: Record<string, unknown> | null;
    }>("SELECT unpublished_changes_json FROM commerce.couriers WHERE id = $1", [seedJneId]);
    const stagedJson = JSON.stringify(stagedRow.rows[0]?.unpublished_changes_json ?? {});
    expect(stagedJson).toContain("externalApi");
    expect(stagedJson).not.toContain(liveSecret);
    expect(stagedJson).not.toContain("v1:");
  });
});
