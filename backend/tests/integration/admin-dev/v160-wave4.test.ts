import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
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

describe("v1.6.0 Wave 4: Staff/Admin Governance, Self-Action Guard, Tax (CONFIRM-FEES), PII Vault Masking & Delta Security", () => {
  let env: AppEnv;
  let migrator: Client;
  let analyticsRo: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";

  let devId = "";

  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const createdStaffIds: string[] = [];
  const createdGrantIds: string[] = [];
  const savedSettings = new Map<string, unknown>();
  let savedFeeConfig: Record<string, unknown> | null = null;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    analyticsRo = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([migrator.connect(), analyticsRo.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const staffRows = await migrator.query<{ id: string; email: string }>(
      "SELECT id, email FROM auth_staff.staff_accounts WHERE email = $1",
      [DEV_EMAIL]
    );
    devId = staffRows.rows[0]!.id;

    const feeRes = await migrator.query(
      "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config'"
    );
    savedFeeConfig = feeRes.rows[0] ?? null;

    for (const key of [
      "staff_access_rules",
      "admin_access_policies",
      "tax_rules_reference",
      "vault_policies",
    ]) {
      const r = await migrator.query<{ value_json: unknown }>(
        "SELECT value_json FROM ops.platform_settings WHERE key = $1",
        [key]
      );
      if (r.rows[0]) savedSettings.set(key, r.rows[0].value_json);
    }

    ctx = await buildAdminDevApp({ env });

    const loginStaff = async (email: string, password: string, stepOffset = 0) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, stepOffset) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staffCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS, 0);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS, 0);
    // Log dev in at step -1 so step 0 stays fresh for Break-Glass 3-step TOTP check
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS, -1);
  });

  afterAll(async () => {
    await ctx?.close();
    if (migrator) {
      if (savedFeeConfig) {
        await migrator.query(
          `UPDATE ops.fee_configurations
           SET tax_enabled = $1,
               tax_rate_percent = $2,
               tax_mode = $3,
               service_charge_enabled = $4,
               service_charge_type = $5,
               service_charge_value = $6,
               service_charge_label = $7,
               service_charge_taxable = $8,
               updated_by_staff_id = $9
           WHERE id = 'active_fee_config'`,
          [
            savedFeeConfig.tax_enabled,
            savedFeeConfig.tax_rate_percent,
            savedFeeConfig.tax_mode,
            savedFeeConfig.service_charge_enabled,
            savedFeeConfig.service_charge_type,
            savedFeeConfig.service_charge_value,
            savedFeeConfig.service_charge_label,
            savedFeeConfig.service_charge_taxable,
            savedFeeConfig.updated_by_staff_id,
          ]
        );
      }
      for (const [k, v] of savedSettings.entries()) {
        await migrator.query(
          "UPDATE ops.platform_settings SET value_json = $2::jsonb WHERE key = $1",
          [k, JSON.stringify(v)]
        );
      }
      if (createdGrantIds.length > 0) {
        await migrator.query(
          "DELETE FROM ops.pii_breakglass_grants WHERE id = ANY($1::text[])",
          [createdGrantIds]
        );
      }
      if (createdStaffIds.length > 0) {
        await migrator.query(
          "DELETE FROM auth_staff.onboarding_tokens WHERE staff_id = ANY($1::text[])",
          [createdStaffIds]
        );
        await migrator.query(
          "DELETE FROM auth_staff.totp_backup_codes WHERE staff_id = ANY($1::text[])",
          [createdStaffIds]
        );
        await migrator.query(
          "DELETE FROM auth_staff.staff_sessions WHERE staff_id = ANY($1::text[])",
          [createdStaffIds]
        );
        await migrator.query(
          "DELETE FROM auth_staff.staff_accounts WHERE id = ANY($1::text[])",
          [createdStaffIds]
        );
      }
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      await migrator.end();
    }
    await analyticsRo?.end();
    if (redis) {
      await resetRedisAuthKeys(redis);
      redis.disconnect();
    }
  });

  it("seeds Wave 4 platform_settings defaults and keeps ops.platform_settings hidden from aus_analytics_ro_role", async () => {
    const keys = [
      "staff_access_rules",
      "admin_access_policies",
      "tax_rules_reference",
      "vault_policies",
    ];
    const res = await migrator.query<{ key: string }>(
      "SELECT key FROM ops.platform_settings WHERE key = ANY($1::text[]) ORDER BY key",
      [keys]
    );
    expect(res.rows.map((r) => r.key)).toEqual(keys.slice().sort());

    await expect(
      analyticsRo.query("SELECT * FROM ops.platform_settings LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("enforces server-side self-action guard on /api/ops/dev/admins/:id and logs SELF_ACTION_BLOCKED", async () => {
    const selfSuspend = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${devId}`,
      headers: { cookie: devCookie },
      payload: { status: "suspended", typedConfirmationToken: DEV_EMAIL },
    });
    expect(selfSuspend.statusCode).toBe(403);
    expect(selfSuspend.json()).toMatchObject({ error: "SELF_ACTION_FORBIDDEN" });

    const selfStripRole = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${devId}`,
      headers: { cookie: devCookie },
      payload: { role: "ordinary_admin", typedConfirmationToken: DEV_EMAIL },
    });
    expect(selfStripRole.statusCode).toBe(403);
    expect(selfStripRole.json()).toMatchObject({ error: "SELF_ACTION_FORBIDDEN" });

    const selfResetTotp = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${devId}`,
      headers: { cookie: devCookie },
      payload: { resetTotp: true, typedConfirmationToken: DEV_EMAIL },
    });
    expect(selfResetTotp.statusCode).toBe(403);
    expect(selfResetTotp.json()).toMatchObject({ error: "SELF_ACTION_FORBIDDEN" });

    const audit = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.audit_logs
       WHERE event_type = 'SELF_ACTION_BLOCKED' AND actor_id = $1`,
      [devId]
    );
    expect(audit.rows[0]!.count).toBeGreaterThanOrEqual(3);
  });

  it("supports staff/admin resend-invite, role-scoped access rules/policies, filterable audit history, and formula-safe CSV exports with zero secrets", async () => {
    // Ordinary Admin blocked from all Wave 4 governance endpoints
    for (const req of [
      { method: "GET" as const, url: "/api/ops/staff/access-rules" },
      { method: "GET" as const, url: "/api/ops/staff/audit" },
      { method: "GET" as const, url: "/api/ops/staff/audit/export" },
      { method: "GET" as const, url: "/api/ops/dev/admins/access-policies" },
      { method: "GET" as const, url: "/api/ops/dev/admins/audit" },
      { method: "GET" as const, url: "/api/ops/dev/admins/audit/export" },
      { method: "GET" as const, url: "/api/ops/dev/fees/history" },
      { method: "GET" as const, url: "/api/ops/dev/fees/rules" },
      { method: "GET" as const, url: "/api/ops/dev/fees/export" },
      { method: "GET" as const, url: "/api/ops/dev/pii/policies" },
      { method: "GET" as const, url: "/api/ops/dev/pii/audit" },
      { method: "GET" as const, url: "/api/ops/dev/pii/audit/export" },
    ]) {
      const r = await ctx.app.inject({ ...req, headers: { cookie: staffCookie } });
      expect(r.statusCode).toBe(403);
    }

    // Manager blocked from /dev/admins/* governance endpoints
    for (const url of [
      "/api/ops/dev/admins/access-policies",
      "/api/ops/dev/admins/audit",
      "/api/ops/dev/admins/audit/export",
      "/api/ops/dev/fees/history",
      "/api/ops/dev/pii/policies",
      "/api/ops/dev/pii/audit",
      "/api/ops/dev/pii/audit/export",
    ]) {
      const r = await ctx.app.inject({ method: "GET", url, headers: { cookie: managerCookie } });
      expect(r.statusCode).toBe(403);
    }

    // Reject formula-like characters in strict alpha-only fullName (v1.11.0 Decision 3A)
    const inviteEmail = `w4-${generateNonSequentialId(16).slice(0, 6).toLowerCase()}@aus.local`;
    const formulaRejected = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "=CMD('whoami')",
        email: inviteEmail,
        role: "ordinary_admin",
        typedConfirmationToken: inviteEmail,
      },
    });
    expect(formulaRejected.statusCode).toBe(422);

    // Provision pending ordinary admin with clean alpha name to verify resend-invite & secret-free CSV export
    const createdRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
      payload: {
        fullName: "Formula Check Staff",
        email: inviteEmail,
        role: "ordinary_admin",
        typedConfirmationToken: inviteEmail,
      },
    });
    expect(createdRes.statusCode).toBe(201);
    const createdId = (createdRes.json() as { staff: { id: string } }).staff.id;
    createdStaffIds.push(createdId);

    // Resend invite with typed confirmation
    const resendRes = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/staff/${createdId}/resend-invite`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: inviteEmail },
    });
    expect(resendRes.statusCode).toBe(200);
    expect(resendRes.json()).toMatchObject({ resent: true });

    // Manager cannot resend invite for a Developer
    const mgrResendDev = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/staff/${devId}/resend-invite`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: DEV_EMAIL },
    });
    expect(mgrResendDev.statusCode).toBe(403);

    // Update staff access rules (typed token STAFF-ACCESS-RULES)
    const rulesRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/staff/access-rules",
      headers: { cookie: managerCookie },
      payload: {
        requireTotpForNewStaff: true,
        inviteExpiryHours: 24,
        idleTimeoutMinutes: 30,
        allowManagerSuspendOrdinary: true,
        allowManagerResetTotp: true,
        typedConfirmationToken: "STAFF-ACCESS-RULES",
      },
    });
    expect(rulesRes.statusCode).toBe(200);

    // Update admin access policies (Dev only, typed token ADMIN-ACCESS-POLICIES)
    const polRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/dev/admins/access-policies",
      headers: { cookie: devCookie },
      payload: {
        developerIdleTimeoutMinutes: 15,
        requireTypedConfirmForRoleChange: true,
        blockSelfSuspension: true,
        blockSelfRoleStrip: true,
        sessionRevokeOnTotpReset: true,
        typedConfirmationToken: "ADMIN-ACCESS-POLICIES",
      },
    });
    expect(polRes.statusCode).toBe(200);

    // Staff & Admin audit history endpoints are strictly Developer-only (FR-1100-30: 403 for Manager)
    const mgrStaffAuditDenied = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/staff/audit?category=all",
      headers: { cookie: managerCookie },
    });
    expect(mgrStaffAuditDenied.statusCode).toBe(403);

    const staffAudit = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/staff/audit?category=all",
      headers: { cookie: devCookie },
    });
    expect(staffAudit.statusCode).toBe(200);
    const staffAuditJson = staffAudit.json() as { total: number; entries: Array<{ eventType: string }> };
    expect(staffAuditJson.total).toBeGreaterThanOrEqual(1);
    expect(staffAuditJson.entries.some((e) => e.eventType === "ACCOUNT_INVITE_RESENT")).toBe(true);

    // Formula-safe CSV export (zero secrets, formula cells prefixed with '; Developer only)
    const mgrCsvDenied = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/staff/audit/export",
      headers: { cookie: managerCookie },
    });
    expect(mgrCsvDenied.statusCode).toBe(403);

    const staffCsv = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/staff/audit/export",
      headers: { cookie: devCookie },
    });
    expect(staffCsv.statusCode).toBe(200);
    expect(staffCsv.headers["content-type"]).toContain("text/csv");
    expect(staffCsv.body).not.toContain("$argon2id$");
    expect(staffCsv.body).not.toContain("totp_secret");
    expect(staffCsv.body).not.toContain("password_hash");
    // Formula string must not start unprefixed
    expect(staffCsv.body).not.toMatch(/,=CMD\(/);
  });

  it("exposes Tax rules, filterable structured fee modification history, and formula-safe CSV export", async () => {
    const rulesRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/fees/rules",
      headers: { cookie: devCookie },
    });
    expect(rulesRes.statusCode).toBe(200);
    expect(rulesRes.json()).toMatchObject({ rules: { statutoryPpnPercent: 11 } });

    const updRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/dev/fees",
      headers: { cookie: devCookie },
      payload: {
        taxEnabled: true,
        taxRatePercent: 11,
        taxMode: "inclusive",
        serviceChargeEnabled: true,
        serviceChargeType: "flat_idr",
        serviceChargeValue: 3500,
        serviceChargeLabel: "Service Charge",
        serviceChargeTaxable: true,
        changeReason: "=HYPERLINK('https://evil.example') Wave 4 fee test",
        typedConfirmationToken: "CONFIRM-FEES",
      },
    });
    expect(updRes.statusCode).toBe(200);
    expect(updRes.json()).toMatchObject({
      feeConfig: { taxMode: "inclusive", serviceChargeTaxable: true, serviceChargeValue: 3500 },
    });

    const histRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/fees/history?category=all",
      headers: { cookie: devCookie },
    });
    expect(histRes.statusCode).toBe(200);
    const histJson = histRes.json() as {
      total: number;
      entries: Array<{ authTokenTag: string; settingChanged: string; changeReason: string }>;
    };
    expect(histJson.total).toBeGreaterThanOrEqual(1);
    expect(histJson.entries[0]!.authTokenTag).toBe("CONFIRM-FEES");

    const feeCsv = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/fees/export",
      headers: { cookie: devCookie },
    });
    expect(feeCsv.statusCode).toBe(200);
    expect(feeCsv.headers["content-type"]).toContain("text/csv");
    expect(feeCsv.body).toContain("'=HYPERLINK(");
  });

  it("masks PII Vault by default, supports Developer 3-step Break-Glass session, logs HTTP 405 Mutation Blocked, updates vault policies, and exports PII-free audit CSV", async () => {
    // 1. Masked by default when NO active Break-Glass grant exists
    const maskedList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: devCookie },
    });
    expect(maskedList.statusCode).toBe(200);
    const maskedJson = maskedList.json() as {
      breakGlassActive: boolean;
      customers: Array<{ id: string; email: string; phone: string; masked: boolean }>;
    };
    expect(maskedJson.breakGlassActive).toBe(false);
    const budiMaskedRow = maskedJson.customers.find((c) => c.id === budi.id)!;
    expect(budiMaskedRow.masked).toBe(true);
    expect(budiMaskedRow.email).toBe(budi.emailMasked);
    expect(budiMaskedRow.email).not.toBe(budi.email);
    expect(budiMaskedRow.phone).not.toBe(budi.phone);

    // 2. PUT/PATCH/DELETE return 405 AND append PII_MUTATION_BLOCKED in ops.audit_logs
    const blockedPatch = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: devCookie },
      payload: { email: "hacked@evil.local" },
    });
    expect(blockedPatch.statusCode).toBe(405);

    const blockedAudit = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.audit_logs
       WHERE event_type = 'PII_MUTATION_BLOCKED' AND target_id = $1`,
      [budi.id]
    );
    expect(blockedAudit.rows[0]!.count).toBeGreaterThanOrEqual(1);

    // 3. Developer self-session 3-step Break-Glass unlocks unmasked RO view
    const freshTotp = generateTotp(SEEDED_TOTP_BASE32, 0);
    const bgRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/dev/pii/toggle",
      headers: { cookie: devCookie },
      payload: {
        selfSession: true,
        scope: "full_directory",
        durationMinutes: 15,
        reason: "Wave 4 break-glass read-only audit verification",
        typedConfirmationToken: "GRANT-PII-ACCESS",
        totpCode: freshTotp,
      },
    });
    expect(bgRes.statusCode).toBe(200);
    const grantId = (bgRes.json() as { grant: { id: string; expiresAt: string } }).grant.id;
    createdGrantIds.push(grantId);

    const unmaskedList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: devCookie },
    });
    expect(unmaskedList.statusCode).toBe(200);
    const unmaskedJson = unmaskedList.json() as {
      breakGlassActive: boolean;
      activeGrant: { id: string; expiresAt: string } | null;
      customers: Array<{ id: string; email: string; phone: string; masked: boolean }>;
    };
    expect(unmaskedJson.breakGlassActive).toBe(true);
    expect(unmaskedJson.activeGrant?.id).toBe(grantId);
    const budiUnmaskedRow = unmaskedJson.customers.find((c) => c.id === budi.id)!;
    expect(budiUnmaskedRow.masked).toBe(false);
    expect(budiUnmaskedRow.email).toBe(budi.email);

    // 4. Revoking immediately re-masks
    const revokeRes = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/dev/pii/grants/${grantId}/revoke`,
      headers: { cookie: devCookie },
    });
    expect(revokeRes.statusCode).toBe(200);

    const remaskedList = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: devCookie },
    });
    const remaskedJson = remaskedList.json() as {
      breakGlassActive: boolean;
      customers: Array<{ id: string; email: string; masked: boolean }>;
    };
    expect(remaskedJson.breakGlassActive).toBe(false);
    expect(remaskedJson.customers.find((c) => c.id === budi.id)!.email).toBe(budi.emailMasked);

    // 5. Update vault_policies (VAULT-POLICIES)
    const vpRes = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/dev/pii/policies",
      headers: { cookie: devCookie },
      payload: {
        dormancyThresholdDays: 45,
        breakGlassTtlMinutes: 15,
        maxBreakGlassDurationMinutes: 120,
        requireTripleConfirm: true,
        exportIncludesRawPii: false,
        httpMutationPolicy: "405 Method Not Allowed",
        typedConfirmationToken: "VAULT-POLICIES",
      },
    });
    expect(vpRes.statusCode).toBe(200);

    // 6. Vault audit history filters (blocked_405, policy_changes, access_opened, record_views)
    const blockedHist = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/pii/audit?category=blocked_405",
      headers: { cookie: devCookie },
    });
    expect(blockedHist.statusCode).toBe(200);
    expect((blockedHist.json() as { entries: Array<{ eventType: string }> }).entries.some(
      (e) => e.eventType === "PII_MUTATION_BLOCKED"
    )).toBe(true);

    // 7. Export Access Log CSV contains audit metadata ONLY (ZERO raw unmasked email/phone PII!)
    const piiCsv = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dev/pii/audit/export",
      headers: { cookie: devCookie },
    });
    expect(piiCsv.statusCode).toBe(200);
    expect(piiCsv.headers["content-type"]).toContain("text/csv");
    expect(piiCsv.body).not.toContain(budi.email);
    expect(piiCsv.body).not.toContain(budi.phone);
    expect(piiCsv.body).not.toContain("$argon2id$");
    expect(piiCsv.body).toContain("PII_MUTATION_BLOCKED");
  });
});
