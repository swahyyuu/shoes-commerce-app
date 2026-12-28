import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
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

describe("v1.10.0 Wave 6: Full Audit Exports, PII Vault Multi-Filters, Separated Chats Tabs & 6 Action Detail Pages", () => {
  let env: AppEnv;
  let migrator: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";

  // Test fixtures seeded directly for deterministic Wave 6 checks (cleaned up via marker? ops.audit_logs is append-only!)
  const marker = generateNonSequentialId(16);
  const orderAuditId = `aud_w6_ord_${marker}`;
  const productAuditId = `aud_w6_prd_${marker}`;
  const chatAuditId = `aud_w6_cht_${marker}`;
  const staffAuditId = `aud_w6_stf_${marker}`;
  const govAuditId = `aud_w6_gov_${marker}`;
  const piiBlockedAuditId = `aud_w6_pii_${marker}`;

  let unansweredThreadId = "";
  let resolvedThreadId = "";
  let focusThreadId = "";

  async function loginStaff(email: string, password: string): Promise<string> {
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
    });
    expect(res.statusCode).toBe(200);
    return extractStaffCookie(res.headers["set-cookie"]);
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    await runMigrations(env);

    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await opsDb.connect();
    redis = new Redis(env.REDIS_URL);

    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await resetRedisAuthKeys(redis);

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    const staffRes = await opsDb.query<{ id: string }>(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [DEV_EMAIL]
    );
    const devId = staffRes.rows[0]!.id;
    const custRes = await opsDb.query<{ id: string }>(
      "SELECT id FROM auth_customer.users ORDER BY created_at ASC LIMIT 1"
    );
    const custId = custRes.rows[0]!.id;

    // Seed append-only audit rows across scopes including XSS, CSV formula, and secret/PII fields to test sanitization/redaction
    const insertAudit = async (
      id: string,
      actorRole: string,
      eventType: string,
      targetType: string,
      targetId: string,
      beforeJson: Record<string, unknown> | null,
      afterJson: Record<string, unknown> | null,
      reason: string
    ) => {
      await opsDb.query(
        `INSERT INTO ops.audit_logs (
           id, actor_id, actor_role, event_type, target_type, target_id,
           before_json, after_json, ip_summary, reason
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)`,
        [
          id,
          devId,
          actorRole,
          eventType,
          targetType,
          targetId,
          beforeJson ? JSON.stringify(beforeJson) : null,
          afterJson ? JSON.stringify(afterJson) : null,
          "127.0.0.x",
          reason,
        ]
      );
    };

    await insertAudit(
      orderAuditId,
      "admin_manager",
      "ORDER_STATUS_UPDATED",
      "order",
      `AUS-W6-${marker}`,
      { status: "paid", passwordHash: "secret_hash_val_w6", sessionToken: "tok_secret_w6" },
      { status: "packing", email: "leakme@example.com", phone: "+6281234567890" },
      "=HYPERLINK(\"http://evil.test\",\"XSS\") <script>alert(1)</script>"
    );
    await insertAudit(
      productAuditId,
      "admin_manager",
      "PRODUCT_UPDATED",
      "product",
      `prd_w6_${marker}`,
      { stock: 5 },
      { stock: 12, private_key: "pem_secret_w6" },
      "Restocked variant"
    );
    await insertAudit(
      chatAuditId,
      "ordinary_admin",
      "CHAT_REPLIED",
      "chat_thread",
      `cht_w6_${marker}`,
      { status: "open" },
      { status: "waiting_customer", recoveryCode: "REC-SECRET-999" },
      "Answered customer sizing question"
    );
    await insertAudit(
      staffAuditId,
      "developer",
      "ACCOUNT_UPDATED",
      "staff_account",
      devId,
      { role: "ordinary_admin", totpSecret: "BASE32SECRETW6" },
      { role: "admin_manager", otp: "123456" },
      "Promoted staff tier"
    );
    await insertAudit(
      govAuditId,
      "developer",
      "FEE_CONFIG_UPDATED",
      "fee_config",
      "active_fee_config",
      { taxRatePercent: 11, authorization: "Bearer secret_bearer_w6" },
      { taxRatePercent: 11, serviceChargeValue: 3000, cookie: "aus_staff.sid=secret" },
      "Wave 6 full audit export & redaction check"
    );
    await insertAudit(
      piiBlockedAuditId,
      "admin_manager",
      "PII_MUTATION_BLOCKED",
      "customer_pii",
      custId,
      null,
      { method: "PATCH", status: 405, outcome: "HTTP 405 Denied" },
      "Blocked immutable PII vault write"
    );

    // Seed 3 distinct chat threads for General Chats (unanswered, resolved) vs Focus Mode
    unansweredThreadId = `cht_w6_unans_${marker}`;
    resolvedThreadId = `cht_w6_res_${marker}`;
    focusThreadId = `cht_w6_foc_${marker}`;

    await opsDb.query(
      `INSERT INTO commerce.chat_threads (id, user_id, topic, status, unanswered_since, last_message_at, last_activity_at)
       VALUES ($1,$2,'general_help','open',NOW(),NOW(),NOW())`,
      [unansweredThreadId, custId]
    );
    await opsDb.query(
      `INSERT INTO commerce.chat_messages (id, thread_id, sender_type, sender_id, sender_display_name, body)
       VALUES ($1,$2,'customer',$3,'Customer W6','Is EU 42 still available?')`,
      [`chm_w6_u_${marker}`, unansweredThreadId, custId]
    );

    await opsDb.query(
      `INSERT INTO commerce.chat_threads (id, user_id, topic, status, unanswered_since, last_message_at, last_activity_at)
       VALUES ($1,$2,'general_help','resolved',NULL,NOW() - INTERVAL '1 hour',NOW() - INTERVAL '1 hour')`,
      [resolvedThreadId, custId]
    );
    await opsDb.query(
      `INSERT INTO commerce.chat_messages (id, thread_id, sender_type, sender_id, sender_display_name, body)
       VALUES ($1,$2,'customer',$3,'Customer W6','Thanks, received!')`,
      [`chm_w6_r_${marker}`, resolvedThreadId, custId]
    );

    await opsDb.query(
      `INSERT INTO commerce.chat_threads (id, user_id, topic, status, last_message_at, last_activity_at)
       VALUES ($1,$2,'product_inquiry','open',NOW(),NOW())`,
      [focusThreadId, custId]
    );
  });

  afterAll(async () => {
    if (opsDb) {
      await opsDb
        .query("DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])", [
          [unansweredThreadId, resolvedThreadId, focusThreadId].filter(Boolean),
        ])
        .catch(() => undefined);
      await opsDb
        .query("DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])", [
          [unansweredThreadId, resolvedThreadId, focusThreadId].filter(Boolean),
        ])
        .catch(() => undefined);
    }
    await opsCtx?.close().catch(() => undefined);
    await migrator?.end().catch(() => undefined);
    await opsDb?.end().catch(() => undefined);
    if (redis) redis.disconnect();
  });

  // =========================================================================
  // FR-1100-16: Developer Full Audit Multi-Format Exports (.html/.csv/.pdf)
  // =========================================================================
  it("enforces Developer-only RBAC on GET /api/ops/audit/full/export (403 for Basic Admin & Manager)", async () => {
    for (const fmt of ["html", "csv", "pdf"]) {
      const basicRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/full/export?format=${fmt}`,
        headers: { cookie: staff1Cookie },
      });
      expect(basicRes.statusCode).toBe(403);

      const mgrRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/full/export?format=${fmt}`,
        headers: { cookie: managerCookie },
      });
      expect(mgrRes.statusCode).toBe(403);
    }
  });

  it("exports filtered Full Audit as .html, .csv, and .pdf for Developer with redaction, XSS escaping, formula neutralization, self-audit, and Dev-only bell notification", async () => {
    // HTML export
    const htmlRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/full/export?format=html&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(htmlRes.headers["content-disposition"])).toContain("attachment");
    expect(String(htmlRes.headers["content-disposition"])).toContain("aus-full-audit.html");
    const htmlBody = htmlRes.body;
    expect(htmlBody).not.toMatch(/<script\b/i);
    expect(htmlBody).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(htmlBody).not.toContain("secret_hash_val_w6");
    expect(htmlBody).not.toContain("tok_secret_w6");
    expect(htmlBody).not.toContain("leakme@example.com");
    expect(htmlBody).not.toContain("+6281234567890");
    expect(htmlBody).not.toContain("pem_secret_w6");
    expect(htmlBody).not.toContain("BASE32SECRETW6");
    expect(htmlBody).not.toContain("secret_bearer_w6");

    // CSV export with formula neutralization
    const csvRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/full/export?format=csv&actorRole=admin_manager,developer&eventType=ORDER_STATUS_UPDATED,FEE_CONFIG_UPDATED&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(csvRes.headers["content-disposition"])).toContain("aus-full-audit.csv");
    expect(csvRes.body).toContain("'=HYPERLINK");
    expect(csvRes.body).not.toContain("secret_hash_val_w6");
    expect(csvRes.body).not.toContain("leakme@example.com");
    expect(csvRes.body).not.toContain("secret_bearer_w6");

    // PDF export
    const pdfRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/full/export?format=pdf&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(pdfRes.headers["content-disposition"])).toContain("aus-full-audit.pdf");
    expect(pdfRes.rawPayload.subarray(0, 4).toString("utf8")).toBe("%PDF");

    // Verify self-audit log was written
    const selfLog = await opsDb.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'FULL_AUDIT_EXPORTED'"
    );
    expect(selfLog.rows[0]!.count).toBeGreaterThanOrEqual(3);

    // Verify bell notification is scoped to Developer only (NOT exposed to Admin Manager)
    const mgrBell = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/notifications?category=reports",
      headers: { cookie: managerCookie },
    });
    expect(mgrBell.statusCode).toBe(200);
    const mgrNotifs = (mgrBell.json() as { notifications: Array<{ body: string; title: string }> }).notifications;
    expect(mgrNotifs.some((n) => n.body.includes("aus-full-audit"))).toBe(false);

    const devBell = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/notifications?category=reports",
      headers: { cookie: devCookie },
    });
    expect(devBell.statusCode).toBe(200);
    const devNotifs = (devBell.json() as { notifications: Array<{ body: string; title: string }> }).notifications;
    expect(devNotifs.some((n) => n.body.includes("aus-full-audit"))).toBe(true);
  });

  // =========================================================================
  // FR-1100-18: Developer PII Vault Multi-Select Checklist Filtering
  // =========================================================================
  it("supports multi-select query params on PII Vault directory and audit endpoints, rejects invalid enums with 422, and enforces RBAC + masking", async () => {
    // RBAC checks
    expect(
      (await opsCtx.app.inject({ method: "GET", url: "/api/ops/dev/customers", headers: { cookie: staff1Cookie } })).statusCode
    ).toBe(403);
    expect(
      (await opsCtx.app.inject({ method: "GET", url: "/api/ops/dev/pii/audit", headers: { cookie: staff1Cookie } })).statusCode
    ).toBe(403);
    expect(
      (await opsCtx.app.inject({ method: "GET", url: "/api/ops/dev/pii/audit", headers: { cookie: managerCookie } })).statusCode
    ).toBe(403);

    // Comma-separated, repeated, and single-value directory filters
    const dirComma = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers?status=active,dormant&verification=email_verified,email_unverified&orderActivity=with_orders,no_orders",
      headers: { cookie: devCookie },
    });
    expect(dirComma.statusCode).toBe(200);
    const dirJson = dirComma.json() as {
      availableProvinces: string[];
      customers: Array<{ email: string; emailMasked: string; masked: boolean }>;
    };
    expect(Array.isArray(dirJson.availableProvinces)).toBe(true);
    for (const c of dirJson.customers) {
      expect(c.masked).toBe(true);
      expect(c.email).toBe(c.emailMasked);
    }

    const dirRepeated = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers?status=active&status=dormant",
      headers: { cookie: devCookie },
    });
    expect(dirRepeated.statusCode).toBe(200);

    const dirInvalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/customers?status=active,INVALID_STATUS",
      headers: { cookie: devCookie },
    });
    expect(dirInvalid.statusCode).toBe(422);

    // PII Vault Audit multi-select filters + backward compat
    const audSingle = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/pii/audit?category=blocked_405",
      headers: { cookie: devCookie },
    });
    expect(audSingle.statusCode).toBe(200);

    const audMulti = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/pii/audit?category=blocked_405,record_views&actorRole=admin_manager,developer&outcome=blocked,allowed",
      headers: { cookie: devCookie },
    });
    expect(audMulti.statusCode).toBe(200);
    const audJson = audMulti.json() as { entries: Array<{ id: string; actorRole: string; eventType: string }> };
    expect(audJson.entries.some((e) => e.id === piiBlockedAuditId)).toBe(true);
    for (const e of audJson.entries) {
      expect(["admin_manager", "developer"]).toContain(e.actorRole);
    }

    const audInvalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/pii/audit?outcome=blocked,bogus_outcome",
      headers: { cookie: devCookie },
    });
    expect(audInvalid.statusCode).toBe(422);
  });

  // =========================================================================
  // FR-1100-19: Chats Separated General Chats & Focus Mode Tab Pages
  // =========================================================================
  it("separates General Chats (All/Open/Unanswered/Resolved) from Focus Mode (My Focus/Assigned Focus) with owner lock", async () => {
    // Enable focus on focusThreadId as staff1
    const focusRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: true },
    });
    expect(focusRes.statusCode).toBe(200);

    // General Chats All MUST exclude focused chat
    const genAll = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=general&generalStatus=all",
      headers: { cookie: managerCookie },
    });
    expect(genAll.statusCode).toBe(200);
    const genAllIds = (genAll.json() as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
    expect(genAllIds).toContain(unansweredThreadId);
    expect(genAllIds).toContain(resolvedThreadId);
    expect(genAllIds).not.toContain(focusThreadId);

    // General Chats Unanswered includes unansweredThreadId and excludes resolvedThreadId & focusThreadId
    const genUnans = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=general&generalStatus=unanswered",
      headers: { cookie: managerCookie },
    });
    expect(genUnans.statusCode).toBe(200);
    const genUnansIds = (genUnans.json() as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
    expect(genUnansIds).toContain(unansweredThreadId);
    expect(genUnansIds).not.toContain(resolvedThreadId);
    expect(genUnansIds).not.toContain(focusThreadId);

    // General Chats Resolved includes resolvedThreadId and excludes unansweredThreadId
    const genRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=general&generalStatus=resolved",
      headers: { cookie: managerCookie },
    });
    expect(genRes.statusCode).toBe(200);
    const genResIds = (genRes.json() as { threads: Array<{ id: string }> }).threads.map((t) => t.id);
    expect(genResIds).toContain(resolvedThreadId);
    expect(genResIds).not.toContain(unansweredThreadId);

    // Focus Mode Assigned Focus shows focused chat to manager; My Focus excludes it for manager
    const mgrAssigned = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=focus&tab=assigned_focus",
      headers: { cookie: managerCookie },
    });
    expect(mgrAssigned.statusCode).toBe(200);
    expect((mgrAssigned.json() as { threads: Array<{ id: string }> }).threads.some((t) => t.id === focusThreadId)).toBe(true);

    const mgrMyFocus = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=focus&tab=my_focus",
      headers: { cookie: managerCookie },
    });
    expect(mgrMyFocus.statusCode).toBe(200);
    expect((mgrMyFocus.json() as { threads: Array<{ id: string }> }).threads.some((t) => t.id === focusThreadId)).toBe(false);

    // Non-owner reply is blocked with 409
    const blockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${focusThreadId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Attempted override reply" },
    });
    expect(blockedReply.statusCode).toBe(409);

    // Developer reply is blocked with 403
    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${focusThreadId}/messages`,
      headers: { cookie: devCookie },
      payload: { body: "Dev read-only check" },
    });
    expect(devReply.statusCode).toBe(403);
  });

  // =========================================================================
  // FR-1100-20: Dedicated Action Detail Endpoints for ALL 6 Scopes
  // =========================================================================
  it("enforces strict RBAC, 404 cross-scope isolation, and deep secret/PII redaction on GET /api/ops/audit/:scope/:eventId", async () => {
    const cases: Array<{ scope: string; id: string; managerAllowed: boolean }> = [
      { scope: "order", id: orderAuditId, managerAllowed: true },
      { scope: "product", id: productAuditId, managerAllowed: true },
      { scope: "chat", id: chatAuditId, managerAllowed: true },
      { scope: "full", id: govAuditId, managerAllowed: false },
      { scope: "staff_history", id: staffAuditId, managerAllowed: true },
      { scope: "admins_history", id: staffAuditId, managerAllowed: false },
    ];

    for (const c of cases) {
      // Basic Admin MUST receive 403 on ALL 6
      const basicRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/${c.scope}/${c.id}`,
        headers: { cookie: staff1Cookie },
      });
      expect(basicRes.statusCode, `basic_admin on ${c.scope}`).toBe(403);

      // Admin Manager check
      const mgrRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/${c.scope}/${c.id}`,
        headers: { cookie: managerCookie },
      });
      expect(mgrRes.statusCode, `admin_manager on ${c.scope}`).toBe(c.managerAllowed ? 200 : 403);

      // Developer MUST receive 200 on ALL 6 with deep redaction
      const devRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/${c.scope}/${c.id}`,
        headers: { cookie: devCookie },
      });
      expect(devRes.statusCode, `developer on ${c.scope}`).toBe(200);
      const rawText = devRes.body;
      expect(rawText).not.toContain("secret_hash_val_w6");
      expect(rawText).not.toContain("tok_secret_w6");
      expect(rawText).not.toContain("leakme@example.com");
      expect(rawText).not.toContain("+6281234567890");
      expect(rawText).not.toContain("pem_secret_w6");
      expect(rawText).not.toContain("REC-SECRET-999");
      expect(rawText).not.toContain("BASE32SECRETW6");
      expect(rawText).not.toContain("secret_bearer_w6");
      expect(rawText).not.toContain("aus_staff.sid=secret");

      const body = devRes.json() as { event: { id: string; outcome: string; actorEmailMasked: string } };
      expect(body.event.id).toBe(c.id);
      expect(["success", "blocked", "failure"]).toContain(body.event.outcome);
      if (body.event.actorEmailMasked) {
        expect(body.event.actorEmailMasked).toContain("*");
      }
    }

    // Wrong scope returns 404
    const wrongScope = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/order/${productAuditId}`,
      headers: { cookie: devCookie },
    });
    expect(wrongScope.statusCode).toBe(404);

    // Missing eventId returns 404
    const missing = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/full/aud_does_not_exist_${marker}`,
      headers: { cookie: devCookie },
    });
    expect(missing.statusCode).toBe(404);
  });
});
