import { SEED_CUSTOMER_PERSONAS, SEED_STAFF_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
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

describe("v1.7.0 Wave 5: centralized Settings RBAC, Staff KPIs & multi-format exports, 3A Break-Glass requests & PII-free audit exports", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";

  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const managerPersona = SEED_STAFF_PERSONAS.find((s) => s.role === "admin_manager")!;
  const devPersona = SEED_STAFF_PERSONAS.find((s) => s.role === "developer")!;

  const createdRequestIds: string[] = [];
  const preNotifIds = new Set<string>();
  const savedSettings = new Map<string, unknown>();

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const notifs = await migrator.query<{ id: string }>("SELECT id FROM ops.notifications");
    for (const r of notifs.rows) preNotifIds.add(r.id);

    const setRows = await migrator.query<{ key: string; value_json: unknown }>(
      "SELECT key, value_json FROM ops.platform_settings"
    );
    for (const r of setRows.rows) savedSettings.set(r.key, r.value_json);

    opsCtx = await buildAdminDevApp({ env });

    const loginStaff = async (email: string, password: string, offset = 0) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, offset) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staffCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS, 0);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS, 0);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS, 0);
  });

  afterAll(async () => {
    for (const [k, v] of savedSettings.entries()) {
      await migrator
        .query("UPDATE ops.platform_settings SET value_json = $2::jsonb WHERE key = $1", [
          k,
          JSON.stringify(v),
        ])
        .catch(() => undefined);
    }
    if (createdRequestIds.length > 0) {
      await migrator
        .query("DELETE FROM ops.pii_breakglass_grants WHERE id = ANY($1::text[])", [
          createdRequestIds,
        ])
        .catch(() => undefined);
      await migrator
        .query("DELETE FROM ops.pii_access_requests WHERE id = ANY($1::text[])", [
          createdRequestIds,
        ])
        .catch(() => undefined);
    }
    const postNotifs = await migrator.query<{ id: string }>("SELECT id FROM ops.notifications");
    const newNotifs = postNotifs.rows.map((r) => r.id).filter((id) => !preNotifIds.has(id));
    if (newNotifs.length > 0) {
      await migrator
        .query("DELETE FROM ops.notifications WHERE id = ANY($1::text[])", [newNotifs])
        .catch(() => undefined);
    }
    await opsCtx?.close();
    redis?.disconnect();
    await migrator?.end();
  });

  it("enforces centralized Settings RBAC (Basic Admin 403, Manager allowed on ops settings, Dev-only vault_policies)", async () => {
    const basicGet = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/settings",
      headers: { cookie: staffCookie },
    });
    expect(basicGet.statusCode).toBe(403);

    const basicPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/chat_settings",
      headers: { cookie: staffCookie, "x-typed-confirmation-token": "CHAT-SETTINGS" },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "manual",
        requireProductContext: true,
        greetingMessage: "Hi",
      },
    });
    expect(basicPatch.statusCode).toBe(403);

    // Wrong confirmation token -> 422
    const badTok = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/chat_settings",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "WRONG" },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "round_robin",
        requireProductContext: true,
        greetingMessage: "Updated by Manager",
      },
    });
    expect(badTok.statusCode).toBe(422);

    // Manager allowed on chat_settings
    const mgrChat = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/chat_settings",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "CHAT-SETTINGS" },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "round_robin",
        requireProductContext: true,
        greetingMessage: "Updated by Manager",
      },
    });
    expect(mgrChat.statusCode).toBe(200);
    expect(mgrChat.json()).toMatchObject({ key: "chat_settings", value: { autoCloseInactiveDays: 45 } });

    // Manager blocked (403) on Developer-only vault_policies
    const mgrVault = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/vault_policies",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "VAULT-POLICIES" },
      payload: {
        dormancyThresholdDays: 45,
        breakGlassTtlMinutes: 20,
        maxBreakGlassDurationMinutes: 120,
        requireTripleConfirm: true,
        exportIncludesRawPii: false,
        httpMutationPolicy: "405 Method Not Allowed",
      },
    });
    expect(mgrVault.statusCode).toBe(403);

    // Developer allowed on vault_policies
    const devVault = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/vault_policies",
      headers: { cookie: devCookie, "x-typed-confirmation-token": "VAULT-POLICIES" },
      payload: {
        dormancyThresholdDays: 45,
        breakGlassTtlMinutes: 20,
        maxBreakGlassDurationMinutes: 120,
        requireTripleConfirm: true,
        exportIncludesRawPii: false,
        httpMutationPolicy: "405 Method Not Allowed",
      },
    });
    expect(devVault.statusCode).toBe(200);
  });

  it("returns real DB KPI summary, enforces self-action guard 403 SELF_ACTION_FORBIDDEN, and exports sanitized .csv/.html/.pdf staff audits", async () => {
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/admins",
      headers: { cookie: devCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const body = listRes.json() as {
      staff: Array<{ id: string }>;
      summary: { total: number; totpEnabled: number; managers: number; developers: number; basicAdmins: number };
    };
    expect(body.summary.total).toBeGreaterThanOrEqual(6);
    expect(body.summary.managers).toBeGreaterThanOrEqual(1);
    expect(body.summary.developers).toBeGreaterThanOrEqual(1);

    // Self-action guard: Developer cannot suspend self or strip own role
    const selfSuspend = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/admins/${devPersona.id}`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": devPersona.email },
      payload: { status: "suspended" },
    });
    expect(selfSuspend.statusCode).toBe(403);
    expect(selfSuspend.json()).toMatchObject({ error: "SELF_ACTION_FORBIDDEN" });

    // Multi-format audit export sanitization (.csv / .html / .pdf; Developer-only per FR-1100-30)
    for (const fmt of ["csv", "html", "pdf"] as const) {
      const mgrDenied = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/staff/audit/export?format=${fmt}`,
        headers: { cookie: managerCookie },
      });
      expect(mgrDenied.statusCode).toBe(403);
      const exp = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/staff/audit/export?format=${fmt}`,
        headers: { cookie: devCookie },
      });
      expect(exp.statusCode).toBe(200);
      expect(String(exp.headers["x-content-type-options"])).toBe("nosniff");
      expect(String(exp.headers["content-disposition"])).toContain("attachment;");
      expect(String(exp.headers["content-disposition"])).toContain(`.${fmt}`);
      expect(exp.body).not.toContain("$argon2id$");
      expect(exp.body).not.toContain("totp_secret_enc");
      if (fmt === "html") {
        expect(String(exp.headers["content-type"])).toContain("text/html");
        expect(exp.body.toLowerCase()).not.toContain("<script");
      }
      if (fmt === "pdf") {
        expect(String(exp.headers["content-type"])).toContain("application/pdf");
        expect(exp.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      }
    }
  });

  it("executes 3A Break-Glass request -> Developer bell -> approve/unmask/revoke + deny + HTTP 405 + PII-free exports", async () => {
    // Basic Admin blocked (403)
    const basicList = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/pii/requests",
      headers: { cookie: staffCookie },
    });
    expect(basicList.statusCode).toBe(403);

    // Admin Manager ungranted PII read -> 403
    const ungranted = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(ungranted.statusCode).toBe(403);

    // Admin Manager submits timed Break-Glass request
    const tag = generateNonSequentialId(16).slice(0, 8);
    const submit = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/pii/requests",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "REQUEST-PII-ACCESS" },
      payload: {
        reason: `W5 dispute check ${tag}`,
        durationMinutes: 30,
        scope: "full_directory",
      },
    });
    expect(submit.statusCode).toBe(201);
    const reqId = (submit.json() as { request: { id: string; status: string } }).request.id;
    createdRequestIds.push(reqId);
    expect((submit.json() as { request: { status: string } }).request.status).toBe("pending");

    // Verify Developer bell received categorized pii_vault notification
    const devNotif = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/notifications?category=pii_vault",
      headers: { cookie: devCookie },
    });
    expect(devNotif.statusCode).toBe(200);
    expect(devNotif.body).toContain("PII Break-Glass Access Requested");

    // Admin Manager CANNOT self-approve, deny, or revoke (403)
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/pii/requests/${reqId}/approve`,
          headers: { cookie: managerCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
          payload: {},
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/pii/requests/${reqId}/deny`,
          headers: { cookie: managerCookie },
          payload: { reviewNote: "Attempted self deny" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await opsCtx.app.inject({
          method: "POST",
          url: `/api/ops/pii/requests/${reqId}/revoke`,
          headers: { cookie: managerCookie },
        })
      ).statusCode
    ).toBe(403);

    // /ponytail-review #1: Enrolled Developer TOTP is REQUIRED unconditionally on /approve
    const missingTotp = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqId}/approve`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
      payload: { reviewNote: "Missing TOTP attempt" },
    });
    expect(missingTotp.statusCode).toBe(422);

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [DEV_EMAIL]
    );
    await resetRedisAuthKeys(redis);

    // Developer approves with valid fresh TOTP -> active timed unmasking session for Manager
    const approve = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqId}/approve`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": "GRANT-PII-ACCESS" },
      payload: {
        reviewNote: "Approved for dispute check",
        totpCode: generateTotp(SEEDED_TOTP_BASE32, 0),
      },
    });
    expect(approve.statusCode).toBe(200);
    expect((approve.json() as { request: { status: string; expiresAt: string } }).request.status).toBe("approved");
    expect((approve.json() as { request: { expiresAt: string | null } }).request.expiresAt).toBeTruthy();

    // Manager can now read unmasked customer PII while approved
    const grantedRead = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(grantedRead.statusCode).toBe(200);
    expect(grantedRead.body).toContain(budi.email);

    // Developer revokes -> instant re-mask (Manager 403 immediately)
    const revoke = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${reqId}/revoke`,
      headers: { cookie: devCookie },
    });
    expect(revoke.statusCode).toBe(200);
    expect((revoke.json() as { request: { status: string } }).request.status).toBe("revoked");

    const afterRevoke = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers",
      headers: { cookie: managerCookie },
    });
    expect(afterRevoke.statusCode).toBe(403);

    // Submit second request -> Developer denies (requires note -> 422 if empty)
    const sub2 = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/pii/requests",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "REQUEST-PII-ACCESS" },
      payload: { reason: `Deny check ${tag}`, durationMinutes: 15 },
    });
    const req2Id = (sub2.json() as { request: { id: string } }).request.id;
    createdRequestIds.push(req2Id);

    const badDeny = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${req2Id}/deny`,
      headers: { cookie: devCookie },
      payload: { reviewNote: "" },
    });
    expect(badDeny.statusCode).toBe(422);

    const okDeny = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/pii/requests/${req2Id}/deny`,
      headers: { cookie: devCookie },
      payload: { reviewNote: "Insufficient ticket evidence" },
    });
    expect(okDeny.statusCode).toBe(200);
    expect((okDeny.json() as { request: { status: string } }).request.status).toBe("denied");

    // HTTP 405 on PII mutation logged as PII_MUTATION_BLOCKED
    const mut405 = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/dev/customers/${budi.id}`,
      headers: { cookie: devCookie },
      payload: { fullName: "Blocked Edit" },
    });
    expect(mut405.statusCode).toBe(405);
    const blockedLog = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'PII_MUTATION_BLOCKED' AND target_id = $1",
      [budi.id]
    );
    expect(blockedLog.rows[0]!.count).toBeGreaterThanOrEqual(1);

    // PII-free audit exports in .csv/.html/.pdf
    for (const fmt of ["csv", "html", "pdf"] as const) {
      const exp = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/dev/pii/audit/export?format=${fmt}`,
        headers: { cookie: devCookie },
      });
      expect(exp.statusCode).toBe(200);
      expect(String(exp.headers["x-content-type-options"])).toBe("nosniff");
      expect(exp.body).not.toContain(budi.email);
      expect(exp.body).not.toContain(budi.phone);
      expect(exp.body).not.toContain("$argon2id$");
      if (fmt === "html") expect(exp.body.toLowerCase()).not.toContain("<script");
      if (fmt === "pdf") expect(exp.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    }

    // Verify Manager only sees own requests
    const mgrList = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/pii/requests",
      headers: { cookie: managerCookie },
    });
    expect(mgrList.statusCode).toBe(200);
    const mgrRows = (mgrList.json() as { requests: Array<{ requesterStaffId: string }> }).requests;
    expect(mgrRows.every((r) => r.requesterStaffId === managerPersona.id)).toBe(true);
  });

  it("supports paginated and filtered Audit endpoints (Developer-only per FR-1100-30)", async () => {
    for (const path of [
      "/api/ops/audit/orders?page=1&limit=5&actorRole=admin_manager",
      "/api/ops/audit/products?page=1&limit=5",
      "/api/ops/audit/chats?page=1&limit=5",
    ]) {
      const mgrDenied = await opsCtx.app.inject({
        method: "GET",
        url: path,
        headers: { cookie: managerCookie },
      });
      expect(mgrDenied.statusCode).toBe(403);
      const res = await opsCtx.app.inject({
        method: "GET",
        url: path,
        headers: { cookie: devCookie },
      });
      expect(res.statusCode).toBe(200);
      const data = res.json() as { page: number; limit: number; totalPages: number; entries: unknown[] };
      expect(data.page).toBe(1);
      expect(data.limit).toBe(5);
      expect(data.totalPages).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(data.entries)).toBe(true);
    }

    const devFull = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/audit?page=1&limit=10&startDate=2020-01-01&endDate=2030-12-31",
      headers: { cookie: devCookie },
    });
    expect(devFull.statusCode).toBe(200);
    expect((devFull.json() as { total: number }).total).toBeGreaterThanOrEqual(1);
  });
});
