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

describe("v1.10.0 Wave 8: Developer-Only Audit Authority, Expanded Scopes & Unified Multi-Select Filters", () => {
  let env: AppEnv;
  let migrator: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";

  const marker = generateNonSequentialId(16);
  const seededIds: Record<string, string> = {
    flash_sale: `aud_w8_fls_${marker}`,
    coupon: `aud_w8_cpn_${marker}`,
    support_ticket: `aud_w8_tkt_${marker}`,
    return: `aud_w8_rtn_${marker}`,
    courier: `aud_w8_cur_${marker}`,
    chat: `aud_w8_cht_${marker}`,
    staff_history: `aud_w8_stf_${marker}`,
    pii_vault: `aud_w8_pii_${marker}`,
    tax_fee: `aud_w8_fee_${marker}`,
  };
  let ticketCode = "";
  let createdTicketId = "";
  let chatThreadId = "";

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

    const devRow = await opsDb.query<{ id: string }>(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [DEV_EMAIL]
    );
    const devId = devRow.rows[0]!.id;

    const insertAudit = async (
      id: string,
      actorRole: string,
      eventType: string,
      targetType: string,
      targetId: string,
      reason: string,
      afterExtra: Record<string, unknown> = {}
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
          JSON.stringify({ state: "before" }),
          JSON.stringify({
            state: "after",
            passwordHash: "secret_hash_w8",
            token: "tok_secret_w8",
            email: "leak-w8@example.com",
            ...afterExtra,
          }),
          "127.0.0.x",
          reason,
        ]
      );
    };

    await insertAudit(seededIds.flash_sale!, "admin_manager", "PROMO_CREATED", "flash_sale", `drop-${marker}`, `W8 flash ${marker} <script>alert(1)</script>`);
    await insertAudit(seededIds.coupon!, "admin_manager", "COUPON_UPDATED", "coupon", `CPN-${marker}`, `=SUM(1,2) W8 coupon ${marker}`);
    await insertAudit(seededIds.support_ticket!, "ordinary_admin", "SUPPORT_TICKET_PRIORITY_UPDATED", "support_ticket", `TKT-${marker}`, `W8 ticket ${marker}`);
    await insertAudit(seededIds.return!, "ordinary_admin", "RETURN_UPDATED", "return_exchange", `RTN-${marker}`, `W8 return ${marker}`);
    await insertAudit(seededIds.courier!, "admin_manager", "COURIER_RATES_BULK_UPDATED", "courier_service_tiers", `JNE-${marker}`, `W8 courier ${marker}`);
    await insertAudit(seededIds.chat!, "ordinary_admin", "CHAT_FOCUS_BLOCKED", "chat_thread", `cht_${marker}`, `W8 chat block ${marker}`, { outcome: "409 Conflict" });
    await insertAudit(seededIds.staff_history!, "developer", "ACCOUNT_UPDATED", "staff_account", `stf_${marker}`, `W8 staff history ${marker}`);
    await insertAudit(seededIds.pii_vault!, "developer", "PII_ACCESS_GRANTED", "pii_grant", `pii_${marker}`, `W8 pii ${marker}`);
    await insertAudit(seededIds.tax_fee!, "developer", "FEE_CONFIG_UPDATED", "fee_config", "active_fee_config", `W8 fee ${marker}`);

    // Seed a real ticket via staff endpoint to verify operational statusHistory stays accessible to Basic Admin & Manager
    const custRow = await opsDb.query<{ id: string }>(
      "SELECT id FROM auth_customer.users ORDER BY created_at ASC LIMIT 1"
    );
    const custId = custRow.rows[0]!.id;
    const tktRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/tickets",
      headers: {
        cookie: staff1Cookie,
        "x-typed-confirmation-token": "NEW-TICKET",
      },
      payload: {
        customerId: custId,
        category: "order_issue",
        subject: `W8 ticket status history ${marker}`,
        message: "Verifying operational ticket timeline stays open for Basic Admin and Admin Manager.",
      },
    });
    expect(tktRes.statusCode).toBe(201);
    const tktBody = tktRes.json() as { ticket: { id: string; ticketCode: string } };
    ticketCode = tktBody.ticket.ticketCode;
    createdTicketId = tktBody.ticket.id;

    // Seed a real chat thread to verify non-owner block emits CHAT_FOCUS_BLOCKED audit row
    const prodRow = await opsDb.query<{ id: string }>(
      "SELECT id FROM commerce.products ORDER BY created_at ASC LIMIT 1"
    );
    const chtRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats",
      headers: {
        cookie: staff1Cookie,
        "x-typed-confirmation-token": "NEW-CHAT",
      },
      payload: {
        customerId: custId,
        topic: "product_inquiry",
        productId: prodRow.rows[0]!.id,
        initialMessage: "W8 focus lock test thread.",
      },
    });
    expect(chtRes.statusCode).toBe(201);
    chatThreadId = (chtRes.json() as { thread: { id: string } }).thread.id;
  });

  afterAll(async () => {
    if (createdTicketId) {
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = $1", [createdTicketId]).catch(() => undefined);
    }
    if (chatThreadId) {
      await migrator.query("DELETE FROM commerce.chat_threads WHERE id = $1", [chatThreadId]).catch(() => undefined);
    }
    await opsCtx?.app.close();
    await opsDb?.end();
    await migrator?.end();
    await redis?.quit();
  });

  it("restricts all 6 expanded audit scopes (list, detail w/ redaction & cross-scope 404, and .html/.csv/.pdf exports) strictly to Developer ONLY", async () => {
    const scopes = [
      "flash_sale",
      "coupon",
      "support_ticket",
      "return",
      "courier",
      "chat",
    ] as const;

    for (const scope of scopes) {
      const eventId = seededIds[scope]!;

      // Basic Admin & Admin Manager -> 403 on list, detail, and all export formats
      for (const deniedCookie of [staff1Cookie, managerCookie]) {
        const listDenied = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}?q=${encodeURIComponent(marker)}`,
          headers: { cookie: deniedCookie },
        });
        expect(listDenied.statusCode, `denied list on ${scope}`).toBe(403);

        const detailDenied = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}/${eventId}`,
          headers: { cookie: deniedCookie },
        });
        expect(detailDenied.statusCode, `denied detail on ${scope}`).toBe(403);

        const expDenied = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}/export?format=csv`,
          headers: { cookie: deniedCookie },
        });
        expect(expDenied.statusCode, `denied export on ${scope}`).toBe(403);
      }

      // Developer -> 200 on list, detail (redacted), and .html/.csv/.pdf exports
      const listOk = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/${scope}?q=${encodeURIComponent(marker)}`,
        headers: { cookie: devCookie },
      });
      expect(listOk.statusCode, `dev list on ${scope}`).toBe(200);
      const listRows = (listOk.json() as { entries: Array<{ id: string }> }).entries;
      expect(listRows.some((e) => e.id === eventId), `seeded row present in ${scope}`).toBe(true);

      const detailOk = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/audit/${scope}/${eventId}`,
        headers: { cookie: devCookie },
      });
      expect(detailOk.statusCode, `dev detail on ${scope}`).toBe(200);
      expect(detailOk.body).not.toContain("secret_hash_w8");
      expect(detailOk.body).not.toContain("tok_secret_w8");
      expect(detailOk.body).not.toContain("leak-w8@example.com");

      for (const fmt of ["html", "csv", "pdf"] as const) {
        const expOk = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}/export?format=${fmt}&q=${encodeURIComponent(marker)}`,
          headers: { cookie: devCookie },
        });
        expect(expOk.statusCode, `dev export ${fmt} on ${scope}`).toBe(200);
        expect(expOk.headers["x-content-type-options"]).toBe("nosniff");
        expect(String(expOk.headers["content-disposition"])).toContain("attachment;");
        expect(expOk.body).not.toContain("secret_hash_w8");
        expect(expOk.body).not.toContain("leak-w8@example.com");
        if (fmt === "html") {
          expect(expOk.body.toLowerCase()).not.toContain("<script");
          if (scope === "flash_sale") {
            expect(expOk.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
          }
        }
        if (fmt === "csv" && scope === "coupon") {
          expect(expOk.body).toContain("'=SUM(1,2)");
        }
        if (fmt === "pdf") {
          expect(expOk.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
        }
      }
    }

    // Cross-scope detail returns 404
    const crossScope = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/coupon/${seededIds.flash_sale}`,
      headers: { cookie: devCookie },
    });
    expect(crossScope.statusCode).toBe(404);
  });

  it("restricts Staff & Admins Account Change History strictly to Developer ONLY (403 for Basic Admin & Admin Manager) while keeping /api/ops/staff operational", async () => {
    for (const url of [
      "/api/ops/staff/audit",
      "/api/ops/staff/audit/export?format=csv",
      "/api/ops/dev/admins/audit",
      "/api/ops/dev/admins/audit/export?format=csv",
      `/api/ops/audit/staff_history/${seededIds.staff_history}`,
      `/api/ops/audit/admins_history/${seededIds.staff_history}`,
    ]) {
      for (const deniedCookie of [staff1Cookie, managerCookie]) {
        const res = await opsCtx.app.inject({
          method: "GET",
          url,
          headers: { cookie: deniedCookie },
        });
        expect(res.statusCode, `expected 403 on ${url}`).toBe(403);
      }
      const devRes = await opsCtx.app.inject({
        method: "GET",
        url,
        headers: { cookie: devCookie },
      });
      expect(devRes.statusCode, `expected 200 on ${url}`).toBe(200);
    }

    // Admin Manager retains operational /api/ops/staff directory access without audit modification count
    const mgrStaffList = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff",
      headers: { cookie: managerCookie },
    });
    expect(mgrStaffList.statusCode).toBe(200);
    expect((mgrStaffList.json() as { summary: { accountModifications: number } }).summary.accountModifications).toBe(0);
  });

  it("supports unified multi-select auditScope filtering (single, comma-separated, repeated) incl. Staffs & Admins History, rejects invalid scopes with 422, and passes filters to Full Audit export", async () => {
    // Comma-separated multi-select covering new scopes + Staffs & Admins History + PII Vault + Tax & Fees
    const multiComma = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/dev/audit?auditScope=flash_sales,coupons,support_tickets,returns,couriers,chats,staffs_admins_history,pii_vault,tax_fee&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(multiComma.statusCode).toBe(200);
    const idsComma = new Set(
      (multiComma.json() as { entries: Array<{ id: string }> }).entries.map((e) => e.id)
    );
    for (const id of Object.values(seededIds)) {
      expect(idsComma.has(id), `expected ${id} in unified multi-select results`).toBe(true);
    }

    // Repeated query param form
    const repeated = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/dev/audit?auditScope=staffs_admins_history&auditScope=tax_fee&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(repeated.statusCode).toBe(200);
    const idsRep = (repeated.json() as { entries: Array<{ id: string }> }).entries.map((e) => e.id);
    expect(idsRep).toContain(seededIds.staff_history);
    expect(idsRep).toContain(seededIds.tax_fee);
    expect(idsRep).not.toContain(seededIds.flash_sale);

    // Invalid scope rejected with 422
    const invalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dev/audit?auditScope=staffs_admins_history,not_a_real_scope",
      headers: { cookie: devCookie },
    });
    expect([400, 422]).toContain(invalid.statusCode);

    // Active section filter passes straight into Full Audit CSV export
    const exp = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/full/export?format=csv&auditScope=staffs_admins_history,flash_sales&q=${encodeURIComponent(marker)}`,
      headers: { cookie: devCookie },
    });
    expect(exp.statusCode).toBe(200);
    expect(exp.body).toContain("PROMO_CREATED");
    expect(exp.body).toContain("ACCOUNT_UPDATED");
    expect(exp.body).not.toContain("COUPON_UPDATED");
  });

  it("keeps operational GET /api/ops/tickets/:ticketCode statusHistory open to Basic Admin & Manager while Support Ticket Audit stays Developer-only", async () => {
    for (const cookie of [staff1Cookie, managerCookie, devCookie]) {
      const res = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/tickets/${ticketCode}`,
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { ticket: { statusHistory: Array<{ toStatus: string }> } };
      expect(Array.isArray(body.ticket.statusHistory)).toBe(true);
      expect(body.ticket.statusHistory.length).toBeGreaterThanOrEqual(1);
    }

    for (const deniedCookie of [staff1Cookie, managerCookie]) {
      const res = await opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/audit/support_ticket",
        headers: { cookie: deniedCookie },
      });
      expect(res.statusCode).toBe(403);
    }
    const devRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/audit/support_ticket",
      headers: { cookie: devCookie },
    });
    expect(devRes.statusCode).toBe(200);
  });

  it("emits CHAT_FOCUS_BLOCKED audit event when a non-owner attempts to reply to a focused chat", async () => {
    const focusRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${chatThreadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: true },
    });
    expect(focusRes.statusCode).toBe(200);

    const blockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${chatThreadId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Should be blocked and audited." },
    });
    expect(blockedReply.statusCode).toBe(409);

    const chatAudit = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/chat?q=${encodeURIComponent(chatThreadId)}`,
      headers: { cookie: devCookie },
    });
    expect(chatAudit.statusCode).toBe(200);
    const events = (chatAudit.json() as { entries: Array<{ eventType: string }> }).entries.map(
      (e) => e.eventType
    );
    expect(events).toContain("CHAT_FOCUSED");
    expect(events).toContain("CHAT_FOCUS_BLOCKED");
  });
});
