import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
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

describe("v1.12.0 Wave 8: Migration 034, /admin/payments Gateways, 3-Step Triple Confirmation, Min-1 Guard, RBAC & Checkout Step 3 Sync (FR-1200-11)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;
  let devCookie = "";
  let managerCookie = "";
  let staffCookie = "";

  const createdGatewayIds: string[] = [];
  const createdAccountIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await Promise.all([migrator.connect(), customerDb.connect(), opsDb.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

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
      if (createdAccountIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.payment_manual_accounts WHERE id = ANY($1::text[])",
          [createdAccountIds]
        );
      }
      if (createdGatewayIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.payment_gateways WHERE id = ANY($1::text[])",
          [createdGatewayIds]
        );
      }
      // Restore seeded D1A/D2A states after guard/lifecycle tests
      await migrator.query(
        `UPDATE commerce.payment_gateways
         SET status = CASE WHEN code = 'doku' THEN 'inactive' ELSE 'active' END,
             is_active = (code <> 'doku'),
             deleted_at = NULL,
             unpublished_changes_json = NULL,
             priority = CASE code
               WHEN 'midtrans' THEN 1
               WHEN 'xendit' THEN 2
               WHEN 'manual_bank' THEN 3
               WHEN 'doku' THEN 10
               ELSE priority
             END
         WHERE id IN ('pgw_midtrans', 'pgw_xendit', 'pgw_manual_bank', 'pgw_doku')`
      );
      await migrator.query(
        `UPDATE commerce.payment_channels
         SET is_active = (channel_code IN ('va_bca','va_bni','va_bri','va_mandiri','va_permata','qris','gopay','ovo','dana','visa','mastercard','jcb')),
             deleted_at = NULL`
      );
      await migrator.query(
        `UPDATE commerce.gateway_channel_mappings
         SET is_enabled = (
           (gateway_id = 'pgw_midtrans' AND channel_id IN ('pch_va_bca','pch_va_bni','pch_va_bri','pch_va_mandiri','pch_va_permata','pch_qris','pch_gopay','pch_ovo','pch_dana','pch_visa','pch_mastercard','pch_jcb'))
           OR (gateway_id = 'pgw_xendit' AND channel_id IN ('pch_va_bca','pch_va_bni','pch_va_bri','pch_va_mandiri','pch_va_permata','pch_qris','pch_ovo','pch_dana'))
         )`
      );
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    } finally {
      await Promise.allSettled([
        opsCtx?.close(),
        custCtx?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        redis?.quit(),
      ]);
    }
  });

  it("applies Migration 034 2x idempotently (count:34) and enforces least-privilege DB grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("034_v1120_payment_gateways_and_methods.sql");
    expect(first.length).toBe(37);
    expect(second.length).toBe(37);

    // Customer role: non-secret gateway columns allowed, encrypted secrets & operational tables denied
    const safeGwRead = await customerDb.query(
      "SELECT id, code, display_name, provider_type, status, priority, is_active, deleted_at FROM commerce.payment_gateways"
    );
    expect(safeGwRead.rows.length).toBeGreaterThanOrEqual(4);
    await expect(
      customerDb.query("SELECT api_key_enc FROM commerce.payment_gateways LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("SELECT webhook_secret_enc FROM commerce.payment_gateways LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("SELECT * FROM commerce.payment_webhook_events LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("SELECT * FROM commerce.payment_settlement_rules LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("SELECT * FROM commerce.payment_manual_accounts LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query(
        "UPDATE commerce.payment_channels SET is_active = FALSE WHERE id = 'pch_qris'"
      )
    ).rejects.toMatchObject({ code: "42501" });

    // Ops role: ZERO DELETE on all 6 payment tables (soft-delete enforced)
    for (const tbl of [
      "commerce.payment_gateways",
      "commerce.payment_channels",
      "commerce.gateway_channel_mappings",
      "commerce.payment_manual_accounts",
      "commerce.payment_webhook_events",
      "commerce.payment_settlement_rules",
    ]) {
      await expect(
        opsDb.query(`DELETE FROM ${tbl} WHERE TRUE`)
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("seeds D1A 4 providers with unique priorities (#1/#2/#3/#10) and D2A 4 active groups / 12 active Checkout channels", async () => {
    const ov = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/payments/overview",
      headers: { cookie: managerCookie },
    });
    expect(ov.statusCode).toBe(200);
    const body = ov.json();
    expect(JSON.stringify(body).toLowerCase()).not.toContain("sandbox");

    const seededCodes = body.gateways.map((g: { code: string; priority: number }) => `${g.code}:${g.priority}`);
    expect(seededCodes).toEqual(["midtrans:1", "xendit:2", "manual_bank:3", "doku:10"]);
    expect(body.kpis.activeGatewaysCount).toBe(3);
    expect(body.kpis.activeApiCount).toBe(2);
    expect(body.kpis.activeManualCount).toBe(1);
    expect(body.kpis.enabledChannelsCount).toBe(12);
    expect(body.kpis.webhookEvents24h).toBe(0);
    expect(body.kpis.webhookStatusLabel).toBe("No Events Yet");

    // Customer Checkout Step 3 deduplicates overlapping Midtrans/Xendit mappings cleanly
    const storeRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/payment-methods",
    });
    expect(storeRes.statusCode).toBe(200);
    const storeBody = storeRes.json();
    expect(storeBody.activeChannelCount).toBe(12);
    expect(storeBody.groups.map((g: { groupCode: string }) => g.groupCode)).toEqual([
      "bank_transfer",
      "qris",
      "ewallet",
      "card",
    ]);
    const allCodes = storeBody.groups.flatMap((g: { channels: Array<{ channelCode: string }> }) =>
      g.channels.map((c) => c.channelCode)
    );
    expect(new Set(allCodes).size).toBe(12);
    // Amount filter hides QRIS (max 10M) for a 50M order
    const highAmtRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/payment-methods?totalIdr=50000000",
    });
    const highCodes = highAmtRes
      .json()
      .groups.flatMap((g: { channels: Array<{ channelCode: string }> }) =>
        g.channels.map((c) => c.channelCode)
      );
    expect(highCodes).not.toContain("qris");
  });

  it("creates new gateway strictly as inactive, stages live edits (E1), and enforces RBAC PM6A", async () => {
    const code = `pay_${generateNonSequentialId(16).replace(/[^A-Za-z0-9]/g, "x").slice(0, 6).toLowerCase()}`;
    // Basic Admin 403
    const denied = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways",
      headers: { cookie: staffCookie },
      payload: { code, displayName: "Blocked Provider", providerType: "api", priority: 50 },
    });
    expect(denied.statusCode).toBe(403);

    // Admin Manager cannot submit secret credentials
    const secretDenied = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/payments/gateways/pgw_doku",
      headers: { cookie: managerCookie },
      payload: { apiKey: "should-be-blocked" },
    });
    expect(secretDenied.statusCode).toBe(403);

    // Create as Admin Manager -> inactive, hidden from Checkout
    const created = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways",
      headers: { cookie: managerCookie },
      payload: {
        code,
        displayName: "Wave8 Test Provider",
        providerType: "api",
        priority: 55,
        providerHost: "https://api.example.com",
      },
    });
    expect(created.statusCode).toBe(201);
    const gw = created.json().gateway;
    createdGatewayIds.push(gw.id);
    expect(gw.status).toBe("inactive");
    expect(gw.isActive).toBe(false);
    expect(gw.apiEnabled).toBe(false);

    // Duplicate priority -> 409
    const dupPrio = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways",
      headers: { cookie: managerCookie },
      payload: { code: `${code}b`, displayName: "Dup Priority", providerType: "api", priority: 55 },
    });
    expect(dupPrio.statusCode).toBe(409);

    // E1: editing live Midtrans stages unpublishedChanges without changing live displayName
    const staged = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/payments/gateways/pgw_midtrans",
      headers: { cookie: managerCookie },
      payload: { description: "Staged W8 description update" },
    });
    expect(staged.statusCode).toBe(200);
    expect(staged.json().gateway.unpublishedChanges).toBeTruthy();
    expect(staged.json().gateway.description).not.toBe("Staged W8 description update");

    // Apply staged changes
    const applied = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_midtrans/apply-changes",
      headers: { cookie: devCookie },
    });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().gateway.unpublishedChanges).toBeNull();
    expect(applied.json().gateway.description).toBe("Staged W8 description update");
  });

  it("enforces PM4A 3-step triple confirmation (422), soft-delete + restore strictly to inactive, and audit logging", async () => {
    const code = `sd_${generateNonSequentialId(16).replace(/[^A-Za-z0-9]/g, "x").slice(0, 6).toLowerCase()}`;
    const created = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways",
      headers: { cookie: managerCookie },
      payload: { code, displayName: "Soft Delete Test", providerType: "api", priority: 66 },
    });
    const gwId = created.json().gateway.id as string;
    createdGatewayIds.push(gwId);

    // Missing acknowledge -> 422
    const badAck = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/gateways/${gwId}/soft-delete`,
      headers: { cookie: managerCookie },
      payload: { confirmAcknowledge: false, typedPhrase: `DELETE ${code.toUpperCase()}`, auditReason: "Retiring gateway" },
    });
    expect(badAck.statusCode).toBe(422);

    // Wrong typed phrase -> 422
    const badPhrase = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/gateways/${gwId}/soft-delete`,
      headers: { cookie: managerCookie },
      payload: { confirmAcknowledge: true, typedPhrase: "WRONG PHRASE", auditReason: "Retiring gateway" },
    });
    expect(badPhrase.statusCode).toBe(422);

    // Reason < 5 chars -> 422
    const badReason = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/gateways/${gwId}/soft-delete`,
      headers: { cookie: managerCookie },
      payload: { confirmAcknowledge: true, typedPhrase: `DELETE ${code.toUpperCase()}`, auditReason: "no" },
    });
    expect(badReason.statusCode).toBe(422);

    // Valid soft-delete -> row preserved, deleted_at set
    const okDel = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/gateways/${gwId}/soft-delete`,
      headers: { cookie: managerCookie },
      payload: {
        confirmAcknowledge: true,
        typedPhrase: `DELETE ${code.toUpperCase()}`,
        auditReason: "Retiring unused integration for W8 test",
      },
    });
    expect(okDel.statusCode).toBe(200);
    expect(okDel.json().gateway.deletedAt).toBeTruthy();
    expect(okDel.json().gateway.isActive).toBe(false);

    // Restore -> strictly inactive
    const restored = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/payments/gateways/${gwId}/restore`,
      headers: { cookie: managerCookie },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().gateway.deletedAt).toBeNull();
    expect(restored.json().gateway.status).toBe("inactive");
    expect(restored.json().gateway.isActive).toBe(false);

    // Audit trail uses occurred_at and records actions cleanly
    const aud = await migrator.query(
      "SELECT event_type, reason, occurred_at FROM ops.audit_logs WHERE target_id = $1 ORDER BY occurred_at ASC",
      [gwId]
    );
    const events = aud.rows.map((r) => r.event_type);
    expect(events).toContain("PAYMENT_GATEWAY_CREATED");
    expect(events).toContain("PAYMENT_GATEWAY_SOFT_DELETED");
    expect(events).toContain("PAYMENT_GATEWAY_RESTORED");
  });

  it("enforces atomic min-1 active Checkout payment method guard (HTTP 409 MIN_ONE_ACTIVE_PAYMENT_METHOD) and hides empty groups", async () => {
    // Disable every active channel except qris so qris is the sole remaining visible method.
    await migrator.query(
      "UPDATE commerce.payment_channels SET is_active = (channel_code = 'qris')"
    );
    const oneLeft = await custCtx.app.inject({ method: "GET", url: "/api/store/payment-methods" });
    expect(oneLeft.json().activeChannelCount).toBe(1);
    expect(oneLeft.json().groups.map((g: { groupCode: string }) => g.groupCode)).toEqual(["qris"]);

    const impact = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/payments/impact/channel/pch_qris",
      headers: { cookie: managerCookie },
    });
    expect(impact.statusCode).toBe(200);
    expect(impact.json().wouldViolateMinOneGuard).toBe(true);

    const blocked = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/channels/pch_qris/deactivate",
      headers: { cookie: managerCookie },
      payload: {
        confirmAcknowledge: true,
        typedPhrase: "DEACTIVATE QRIS",
        auditReason: "Attempting to leave checkout empty",
      },
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe("MIN_ONE_ACTIVE_PAYMENT_METHOD");

    // Disable Xendit's QRIS mapping so Midtrans is the sole active gateway serving QRIS,
    // then confirm parent-gateway deactivation is ALSO blocked with 409.
    await migrator.query(
      "UPDATE commerce.gateway_channel_mappings SET is_enabled = FALSE WHERE gateway_id = 'pgw_xendit' AND channel_id = 'pch_qris'"
    );
    const gwBlocked = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_midtrans/deactivate",
      headers: { cookie: managerCookie },
      payload: {
        confirmAcknowledge: true,
        typedPhrase: "DEACTIVATE MIDTRANS",
        auditReason: "Attempting to drop last active gateway",
      },
    });
    expect(gwBlocked.statusCode).toBe(409);
    expect(gwBlocked.json().error).toBe("MIN_ONE_ACTIVE_PAYMENT_METHOD");
  });

  it("masks manual bank account numbers in overview responses and supports CRUD without leaking full numbers to audit", async () => {
    const rawNum = "888012349999";
    const created = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/payments/gateways/pgw_manual_bank/accounts",
      headers: { cookie: managerCookie },
      payload: {
        bankName: "Bank Syariah Indonesia",
        accountHolder: "PT Alpha Universal Sneakers",
        accountNumber: rawNum,
        slaMinutesMin: 15,
        slaMinutesMax: 30,
      },
    });
    expect(created.statusCode).toBe(201);
    const acc = created.json().account;
    createdAccountIds.push(acc.id);
    expect(acc.accountNumberMasked).toBe("••••9999");

    const ov = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/payments/overview",
      headers: { cookie: managerCookie },
    });
    expect(JSON.stringify(ov.json())).not.toContain(rawNum);
    expect(JSON.stringify(ov.json())).toContain("••••9999");

    const aud = await migrator.query(
      "SELECT after_json::text AS txt FROM ops.audit_logs WHERE target_id = $1",
      [acc.id]
    );
    expect(aud.rows[0]?.txt).not.toContain(rawNum);
    expect(aud.rows[0]?.txt).toContain("••••9999");
  });
});
