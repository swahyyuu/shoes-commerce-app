import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  assertAllowlistedPaymentUrl,
  assertNoRawCardData,
  computeDokuSignature,
  computeMidtransSignature,
  decryptPii,
  generateNonSequentialId,
  initiateOrderPayment,
  runMigrations,
  type AppEnv,
  type PaymentFetchFn,
} from "../../../src/common/index.js";
import {
  extractCookiePair,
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
  extractCookiePair(header, "aus_staff.");

describe("v1.12.0 Wave 9: Migration 035, External Payment APIs, AEAD Secrets, Safe Failover, PCI Guard, Raw-Body Webhooks & Settlement Rules (FR-1200-12)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let devCookie = "";
  let managerCookie = "";
  let staffCookie = "";

  const createdOrderIds: string[] = [];
  const createdWebhookIds: string[] = [];
  const testFetchCalls: Array<{ url: string; redirect?: string; method?: string }> = [];
  let mockFetchBehavior: "ok" | "midtrans_500" | "midtrans_timeout" = "ok";

  const fakePaymentFetch: PaymentFetchFn = async (input, init) => {
    const url = String(input);
    testFetchCalls.push({ url, redirect: init?.redirect, method: init?.method });

    if (url.includes("api.midtrans.com") && url.includes("/v2/charge")) {
      if (mockFetchBehavior === "midtrans_500") {
        return new Response(JSON.stringify({ status_message: "upstream error" }), { status: 500 });
      }
      if (mockFetchBehavior === "midtrans_timeout") {
        const err = new Error("Request aborted due to timeout");
        err.name = "AbortError";
        throw err;
      }
      return new Response(
        JSON.stringify({
          transaction_id: "mt-tx-created-1",
          va_numbers: [{ bank: "bca", va_number: "12345678909999" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url.includes("api.xendit.co") && url.includes("/v2/invoices") && init?.method === "POST") {
      return new Response(
        JSON.stringify({ id: "xd-inv-failover-2", invoice_url: "https://checkout.xendit.co/web/xd-inv-failover-2" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url.includes("api.midtrans.com") && url.includes("/status")) {
      return new Response(
        JSON.stringify({ transaction_id: "mt-tx-status-1", transaction_status: "pending" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url.includes("api.xendit.co")) {
      return new Response(JSON.stringify([{ id: "xd-inv-1", status: "PENDING" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  async function seedOrder(opts: { code: string; totalIdr: number; status?: string; paymentStatus?: string }) {
    const userRes = await migrator.query<{ id: string }>("SELECT id FROM auth_customer.users LIMIT 1");
    const userId = userRes.rows[0]!.id;
    const id = `ord_w9_${generateNonSequentialId(16)}`;
    const token = `tok_w9_${generateNonSequentialId(16)}`;
    createdOrderIds.push(id);
    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, merchandise_subtotal_idr, net_merchandise_idr,
         shipping_fee_idr, service_charge_type_snapshot, service_charge_value_snapshot,
         tax_mode_snapshot, tax_rate_percent_snapshot, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, shipping_province, shipping_snapshot_enc,
         idempotency_key
       ) VALUES ($1,$2,$3,$4,$5,'va_bca',$6,'REF-W9-001',NOW() + INTERVAL '30 minutes',$7,$7,0,'fixed',0,'exclusive',0,$7,'JNE','REG','DKI Jakarta','enc',$8)`,
      [
        id,
        token,
        opts.code,
        userId,
        opts.status ?? "pending_payment",
        opts.paymentStatus ?? "unpaid",
        opts.totalIdr,
        `idem_${generateNonSequentialId(16)}`,
      ]
    );
    return { id, code: opts.code, totalIdr: opts.totalIdr };
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await Promise.all([migrator.connect(), customerDb.connect(), opsDb.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env, paymentFetchFn: fakePaymentFetch });
    await opsCtx.app.ready();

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
        payload: { email: MANAGER_EMAIL, password: MANAGER_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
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
    try {
      if (createdWebhookIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.payment_webhook_events WHERE id = ANY($1::text[])",
          [createdWebhookIds]
        );
      }
      await migrator.query(
        "DELETE FROM commerce.payment_webhook_events WHERE order_code LIKE 'AUS-W9-%'"
      );
      if (createdOrderIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.order_payment_attempts WHERE order_id = ANY($1::text[])",
          [createdOrderIds]
        );
        await migrator.query(
          "DELETE FROM commerce.orders WHERE id = ANY($1::text[])",
          [createdOrderIds]
        );
      }
      await migrator.query(
        `UPDATE commerce.payment_gateways
         SET api_enabled = FALSE,
             api_key_enc = NULL, api_key_last4 = NULL,
             client_key_enc = NULL, client_key_last4 = NULL,
             webhook_secret_enc = NULL, webhook_secret_last4 = NULL,
             unpublished_changes_json = NULL,
             last_test_status = NULL, last_test_latency_ms = NULL, last_test_at = NULL
         WHERE id IN ('pgw_midtrans', 'pgw_xendit', 'pgw_manual_bank', 'pgw_doku')`
      );
      await migrator.query(
        `UPDATE commerce.payment_settlement_rules
         SET base_currency = 'IDR', settlement_cycle_days = 1,
             settlement_label = 'T+1 Daily Auto-Disbursal', cutoff_hour_wib = 23, fee_bearer = 'merchant'
         WHERE id = 'psr_default_idr'`
      );
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    } finally {
      await Promise.allSettled([
        opsCtx?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        redis?.quit(),
      ]);
    }
  });

  it("applies Migration 035 2x idempotently (count:35) with zero PAN/CVV columns and strict role grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("035_v1120_payment_order_attempts.sql");
    expect(first.length).toBe(35);
    expect(second.length).toBe(35);

    const cols = await migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'commerce' AND table_name = 'order_payment_attempts'`
    );
    const names = cols.rows.map((r) => r.column_name.toLowerCase());
    expect(names).toContain("masked_instruction_json");
    expect(names).toContain("fee_percent_snapshot");
    expect(names).toContain("fee_flat_idr_snapshot");
    expect(names.some((n) => /pan|cvv|cvc|card_number/.test(n))).toBe(false);

    await expect(
      customerDb.query("SELECT * FROM commerce.order_payment_attempts LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      opsDb.query("DELETE FROM commerce.order_payment_attempts WHERE id = 'none'")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("enforces AEAD round-trip, masked reads, Replace/Clear, zero secret leaks in audit/staged JSON, and Developer-only RBAC", async () => {
    const secretApiKey = "SBX-Mid-server-TestSecretKey9876"; // gitleaks:allow
    const secretWebhook = "whsec_midtrans_verify_5432"; // gitleaks:allow

    // Admin Manager & Basic Admin must get 403 on PUT /api-config
    const mgrTry = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: managerCookie },
      payload: { apiKey: secretApiKey },
    });
    expect(mgrTry.statusCode).toBe(403);

    const staffTry = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: staffCookie },
      payload: { apiKey: secretApiKey },
    });
    expect(staffTry.statusCode).toBe(403);

    // Developer saves secrets + non-secret config on active Midtrans (non-secret stages via E1!)
    const devSave = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "midtrans",
        apiKey: secretApiKey,
        webhookSecret: secretWebhook,
        expiryMinutes: 45,
        timeoutMs: 3500,
      },
    });
    expect(devSave.statusCode).toBe(200);
    expect(devSave.body).not.toContain(secretApiKey);
    expect(devSave.body).not.toContain(secretWebhook);
    expect(devSave.body.toLowerCase()).not.toContain("sandbox");

    // Verify encrypted at rest with AEAD v1:... envelope and NEVER in unpublished_changes_json
    const dbRow = await migrator.query<{
      api_key_enc: string;
      api_key_last4: string;
      webhook_secret_enc: string;
      webhook_secret_last4: string;
      unpublished_changes_json: Record<string, unknown> | null;
    }>("SELECT api_key_enc, api_key_last4, webhook_secret_enc, webhook_secret_last4, unpublished_changes_json FROM commerce.payment_gateways WHERE id = 'pgw_midtrans'");
    const r = dbRow.rows[0]!;
    expect(r.api_key_enc.startsWith("v1:")).toBe(true);
    expect(r.api_key_enc).not.toContain(secretApiKey);
    expect(decryptPii(r.api_key_enc, env.PII_ENCRYPTION_KEY_HEX)).toBe(secretApiKey);
    expect(r.api_key_last4).toBe("9876");
    expect(r.webhook_secret_last4).toBe("5432");
    expect(JSON.stringify(r.unpublished_changes_json ?? {})).not.toContain(secretApiKey);
    expect(JSON.stringify(r.unpublished_changes_json ?? {})).not.toContain(r.api_key_enc);

    // Zero plaintext/ciphertext in ops.audit_logs
    const audRes = await migrator.query<{ after_json: unknown }>(
      "SELECT after_json FROM ops.audit_logs WHERE event_type = 'PAYMENT_API_CONFIG_UPDATED' ORDER BY occurred_at DESC LIMIT 1"
    );
    const audStr = JSON.stringify(audRes.rows[0]?.after_json ?? {});
    expect(audStr).not.toContain(secretApiKey);
    expect(audStr).not.toContain(r.api_key_enc);

    // Overview returns masked last4 only
    const ov = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/payments/overview",
      headers: { cookie: devCookie },
    });
    expect(ov.statusCode).toBe(200);
    expect(ov.body).not.toContain(secretApiKey);
    expect(ov.body).not.toContain("v1:");
    const mt = ov.json().gateways.find((g: { code: string }) => g.code === "midtrans");
    expect(mt.hasApiKey).toBe(true);
    expect(mt.apiKeyLast4).toBe("9876");

    // Clear webhook secret then verify cleared
    const clearRes = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: devCookie },
      payload: { clearWebhookSecret: true },
    });
    expect(clearRes.statusCode).toBe(200);
    expect(clearRes.json().gateway.hasWebhookSecret).toBe(false);
    expect(clearRes.json().gateway.hasApiKey).toBe(true);

    // Re-seed webhook secret for webhook signature tests
    await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: devCookie },
      payload: { webhookSecret: secretWebhook },
    });
  });

  it("rejects SSRF arbitrary baseUrl, unknown fields, non-allowlisted URLs, and raw PAN/CVV with HTTP 422", async () => {
    const ssrfTry = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: devCookie },
      payload: { baseUrl: "http://169.254.169.254/latest/meta-data" },
    });
    expect(ssrfTry.statusCode).toBe(422);

    expect(() => assertAllowlistedPaymentUrl("midtrans", "https://evil.example.com/v2/charge")).toThrow();
    expect(() => assertAllowlistedPaymentUrl("midtrans", "http://api.midtrans.com/v2/charge")).toThrow();
    expect(() => assertAllowlistedPaymentUrl("direct_gateway", "https://partner.example.com")).toThrow();

    const pciTry = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_midtrans/api-config",
      headers: { cookie: devCookie },
      payload: { cardNumber: "4111111111111111", cvv: "123" },
    });
    expect(pciTry.statusCode).toBe(422);
    expect(pciTry.json().error).toBe("PCI_RAW_CARD_DATA_FORBIDDEN");
    expect(() => assertNoRawCardData({ nested: { card_cvv: "999" } })).toThrow();
  });

  it("covers Test Connection cases: disabled, manual_only, direct_gateway, missing_credentials, and mocked 200 latency", async () => {
    // Basic Admin 403
    const staffTest = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_midtrans/test",
      headers: { cookie: staffCookie },
    });
    expect(staffTest.statusCode).toBe(403);

    // Manual bank transfer
    const manualTest = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_manual_bank/test",
      headers: { cookie: managerCookie },
    });
    expect(manualTest.statusCode).toBe(200);
    expect(manualTest.json().status).toBe("manual_only");

    // Disabled (DOKU default off)
    const disabledTest = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_doku/test",
      headers: { cookie: managerCookie },
    });
    expect(disabledTest.statusCode).toBe(200);
    expect(disabledTest.json().status).toBe("disabled");
    expect(disabledTest.json().message).toContain("External API is turned off");

    // Enabled direct_gateway without partner credentials
    await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_doku/api-config",
      headers: { cookie: devCookie },
      payload: { apiEnabled: true, provider: "direct_gateway" },
    });
    const directTest = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_doku/test",
      headers: { cookie: managerCookie },
    });
    expect(directTest.json().status).toBe("not_configured");

    // Enabled Xendit missing key
    await migrator.query("UPDATE commerce.payment_gateways SET api_enabled = TRUE, api_key_enc = NULL WHERE id = 'pgw_xendit'");
    const missingKey = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_xendit/test",
      headers: { cookie: managerCookie },
    });
    expect(missingKey.json().status).toBe("missing_credentials");

    // Configured Midtrans mocked 200 latency + redirect:"error"
    await migrator.query("UPDATE commerce.payment_gateways SET api_enabled = TRUE WHERE id = 'pgw_midtrans'");
    testFetchCalls.length = 0;
    const okTest = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_midtrans/test",
      headers: { cookie: managerCookie },
    });
    expect(okTest.statusCode).toBe(200);
    expect(okTest.json().ok).toBe(true);
    expect(okTest.json().status).toBe("ok");
    expect(testFetchCalls.every((c) => c.redirect === "error")).toBe(true);
  });

  it("enforces safe non-duplicate failover on pre-charge 500 vs reconciliation_pending on ambiguous AbortError timeout", async () => {
    // Enable both Midtrans (#1) and Xendit (#2) with encrypted test keys
    await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_xendit/api-config",
      headers: { cookie: devCookie },
      payload: { apiKey: "xnd_test_failover_key_1111", webhookSecret: "xd_cb_tok_9999" },
    });
    await migrator.query("UPDATE commerce.payment_gateways SET api_enabled = TRUE WHERE id IN ('pgw_midtrans', 'pgw_xendit')");

    const ord1 = await seedOrder({ code: "AUS-W9-FAILOVER-1", totalIdr: 1_250_000 });
    mockFetchBehavior = "midtrans_500";
    testFetchCalls.length = 0;
    const resFailover = await initiateOrderPayment(
      opsCtx.pool,
      env.PII_ENCRYPTION_KEY_HEX,
      { orderId: ord1.id, orderCode: ord1.code, channelCode: "va_bca", idempotencyKey: `idem_fo_${Date.now()}` },
      { fetchFn: fakePaymentFetch }
    );
    expect(resFailover.attemptStatus).toBe("pending_payment");
    expect(resFailover.providerCode).toBe("xendit");
    expect(resFailover.failedOverFrom).toBe("midtrans");

    // Ambiguous timeout -> MUST NOT call Xendit (#2)!
    const ord2 = await seedOrder({ code: "AUS-W9-TIMEOUT-2", totalIdr: 1_450_000 });
    mockFetchBehavior = "midtrans_timeout";
    testFetchCalls.length = 0;
    const resTimeout = await initiateOrderPayment(
      opsCtx.pool,
      env.PII_ENCRYPTION_KEY_HEX,
      { orderId: ord2.id, orderCode: ord2.code, channelCode: "va_bca", idempotencyKey: `idem_to_${Date.now()}` },
      { fetchFn: fakePaymentFetch }
    );
    expect(resTimeout.providerCode).toBe("midtrans");
    expect(testFetchCalls.some((c) => c.url.includes("xendit"))).toBe(false);
    expect(testFetchCalls.some((c) => c.url.includes("api.midtrans.com") && c.url.includes("/status"))).toBe(true);
    mockFetchBehavior = "ok";
  });

  it("verifies raw-body Midtrans SHA-512, Xendit token, DOKU Digest+HMAC+timestamp, dedup, stale ignore, fraud_review, amount mismatch & Developer reprocess", async () => {
    const mtSecret = "whsec_midtrans_verify_5432"; // gitleaks:allow
    const xdToken = "xd_cb_tok_9999"; // gitleaks:allow
    const dkSecret = "doku_secret_key_7777"; // gitleaks:allow
    const dkClient = "BRN-0210-1234";

    await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/gateways/pgw_doku/api-config",
      headers: { cookie: devCookie },
      payload: {
        apiEnabled: true,
        provider: "doku",
        apiKey: dkSecret,
        clientKey: dkClient,
        webhookSecret: dkSecret,
      },
    });

    const ordMt = await seedOrder({ code: "AUS-W9-MT-PAID", totalIdr: 1_500_000 });
    const ordFraud = await seedOrder({ code: "AUS-W9-MT-FRAUD", totalIdr: 2_000_000 });
    const ordMismatch = await seedOrder({ code: "AUS-W9-MT-MISMATCH", totalIdr: 1_800_000 });
    const ordXd = await seedOrder({ code: "AUS-W9-XD-PAID", totalIdr: 900_000 });
    const ordDk = await seedOrder({ code: "AUS-W9-DK-PAID", totalIdr: 750_000 });

    // Unknown provider -> 404
    const unknown = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/unknown_gw",
      payload: { test: true },
    });
    expect(unknown.statusCode).toBe(404);

    // Midtrans invalid signature -> 401
    const mtBad = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        order_id: ordMt.code,
        status_code: "200",
        gross_amount: "1500000.00",
        transaction_status: "settlement",
        signature_key: "bad_sig",
      },
    });
    expect(mtBad.statusCode).toBe(401);

    // Midtrans valid settlement -> paid
    const mtSig = computeMidtransSignature({
      orderId: ordMt.code,
      statusCode: "200",
      grossAmount: "1500000.00",
      serverKey: mtSecret,
    });
    const mtOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        transaction_id: "tx-mt-paid-1",
        order_id: ordMt.code,
        status_code: "200",
        gross_amount: "1500000.00",
        transaction_status: "settlement",
        signature_key: mtSig,
      },
    });
    expect(mtOk.statusCode).toBe(200);
    expect(mtOk.json().processingStatus).toBe("processed_paid");
    const mtEventId = mtOk.json().eventId as string;
    createdWebhookIds.push(mtEventId);

    // Dedup replay returns 200 duplicate:true
    const mtDup = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        transaction_id: "tx-mt-paid-1",
        order_id: ordMt.code,
        status_code: "200",
        gross_amount: "1500000.00",
        transaction_status: "settlement",
        signature_key: mtSig,
      },
    });
    expect(mtDup.statusCode).toBe(200);
    expect(mtDup.json().duplicate).toBe(true);

    // Stale pending after paid -> ignored_stale
    const mtStale = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        transaction_id: "tx-mt-stale-1",
        order_id: ordMt.code,
        status_code: "201",
        gross_amount: "1500000.00",
        transaction_status: "pending",
        signature_key: computeMidtransSignature({
          orderId: ordMt.code,
          statusCode: "201",
          grossAmount: "1500000.00",
          serverKey: mtSecret,
        }),
      },
    });
    expect(mtStale.json().processingStatus).toBe("ignored_stale");

    // Credit card capture with fraud_status !== "accept" -> fraud_review
    const mtFraud = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        transaction_id: "tx-mt-fraud-1",
        order_id: ordFraud.code,
        status_code: "200",
        gross_amount: "2000000.00",
        transaction_status: "capture",
        fraud_status: "challenge",
        signature_key: computeMidtransSignature({
          orderId: ordFraud.code,
          statusCode: "200",
          grossAmount: "2000000.00",
          serverKey: mtSecret,
        }),
      },
    });
    expect(mtFraud.json().processingStatus).toBe("fraud_review");

    // Amount mismatch -> amount_mismatch (NOT paid!)
    const mtMismatch = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/midtrans",
      payload: {
        transaction_id: "tx-mt-mis-1",
        order_id: ordMismatch.code,
        status_code: "200",
        gross_amount: "100000.00",
        transaction_status: "settlement",
        signature_key: computeMidtransSignature({
          orderId: ordMismatch.code,
          statusCode: "200",
          grossAmount: "100000.00",
          serverKey: mtSecret,
        }),
      },
    });
    expect(mtMismatch.json().processingStatus).toBe("amount_mismatch");
    const misOrder = await migrator.query<{ status: string; payment_status: string }>(
      "SELECT status, payment_status FROM commerce.orders WHERE id = $1",
      [ordMismatch.id]
    );
    expect(misOrder.rows[0]?.status).toBe("pending_payment");
    expect(misOrder.rows[0]?.payment_status).toBe("unpaid");

    // Xendit invalid + valid token
    const xdBad = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/xendit",
      headers: { "x-callback-token": "wrong_token" },
      payload: { id: "xd-bad-1", external_id: ordXd.code, status: "PAID", amount: 900000 },
    });
    expect(xdBad.statusCode).toBe(401);

    const xdOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/xendit",
      headers: { "x-callback-token": xdToken },
      payload: { id: "xd-ok-1", external_id: ordXd.code, status: "PAID", amount: 900000 },
    });
    expect(xdOk.statusCode).toBe(200);
    expect(xdOk.json().processingStatus).toBe("processed_paid");

    // DOKU raw-body Digest + HMAC + stale timestamp 401
    const dkRaw = JSON.stringify({
      order: { invoice_number: ordDk.code, amount: 750000 },
      transaction: { id: "dk-tx-1", status: "SUCCESS" },
    });
    const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const dkStale = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/doku",
      headers: {
        "content-type": "application/json",
        "client-id": dkClient,
        "request-id": "req-stale-1",
        "request-timestamp": staleTs,
        signature: computeDokuSignature({
          clientId: dkClient,
          requestId: "req-stale-1",
          requestTimestamp: staleTs,
          requestTarget: "/api/webhooks/payments/doku",
          rawBody: dkRaw,
          secretKey: dkSecret,
        }),
      },
      payload: dkRaw,
    });
    expect(dkStale.statusCode).toBe(401);

    const freshTs = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const dkOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/webhooks/payments/doku",
      headers: {
        "content-type": "application/json",
        "client-id": dkClient,
        "request-id": "req-fresh-1",
        "request-timestamp": freshTs,
        signature: computeDokuSignature({
          clientId: dkClient,
          requestId: "req-fresh-1",
          requestTimestamp: freshTs,
          requestTarget: "/api/webhooks/payments/doku",
          rawBody: dkRaw,
          secretKey: dkSecret,
        }),
      },
      payload: dkRaw,
    });
    expect(dkOk.statusCode).toBe(200);
    expect(dkOk.json().processingStatus).toBe("processed_paid");

    // Safe Reprocess RBAC: Admin Manager & Basic Admin 403; Developer 200 on verified event, 422 on invalid sig
    const mgrReproc = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/webhooks/${mtEventId}/reprocess`,
      headers: { cookie: managerCookie },
    });
    expect(mgrReproc.statusCode).toBe(403);

    const devReproc = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/webhooks/${mtEventId}/reprocess`,
      headers: { cookie: devCookie },
    });
    expect(devReproc.statusCode).toBe(200);
    expect(devReproc.json().retryCount).toBe(1);

    const badRow = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.payment_webhook_events WHERE signature_valid = FALSE LIMIT 1"
    );
    const badReproc = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/webhooks/${badRow.rows[0]!.id}/reprocess`,
      headers: { cookie: devCookie },
    });
    expect(badReproc.statusCode).toBe(422);
  });

  it("supports editable Settlement Rules (Manager + Dev 200, Basic Admin 403) with live net-payout estimate", async () => {
    const staffPut = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/settlement-rules",
      headers: { cookie: staffCookie },
      payload: {
        baseCurrency: "IDR",
        settlementCycleDays: 2,
        settlementLabel: "T+2 Manual Review Payout",
        cutoffHourWib: 18,
        feeBearer: "merchant",
      },
    });
    expect(staffPut.statusCode).toBe(403);

    const mgrPut = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/payments/settlement-rules",
      headers: { cookie: managerCookie },
      payload: {
        baseCurrency: "IDR",
        settlementCycleDays: 2,
        settlementLabel: "T+2 Manual Review Payout",
        cutoffHourWib: 18,
        feeBearer: "merchant",
      },
    });
    expect(mgrPut.statusCode).toBe(200);
    expect(mgrPut.json().settlementRule.settlementCycleDays).toBe(2);
    expect(mgrPut.json().estimate.paidOrderCount).toBeGreaterThanOrEqual(0);
    expect(mgrPut.body.toLowerCase()).not.toContain("sandbox");
  });
});
