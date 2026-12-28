import fsp from "node:fs/promises";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateNonSequentialId, type AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv as loadSharedTestEnv,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-v160-w3-${Date.now()}`);
const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

// Minimal valid 1x1 WebP binary
const TINY_WEBP = Buffer.from(
  "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
  "base64"
);

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.6.0 Wave 3: Chats, Support Tickets (priority/assignee/evidence), Analytics & Reconciled Reports", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";
  let staff1Id = "";
  let budiId = "";

  const createdThreadIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdStorageKeys: string[] = [];
  const savedSettings = new Map<string, unknown>();
  const budi = SEED_CUSTOMER_PERSONAS[0]!;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const s1 = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_staff.staff_accounts WHERE email = $1 LIMIT 1",
      [STAFF1_EMAIL]
    );
    staff1Id = s1.rows[0]!.id;

    const u1 = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = $1 OR full_name = $2 LIMIT 1",
      [budi.emailMasked, budi.fullName]
    );
    budiId = u1.rows[0]!.id;

    for (const key of ["chat_settings", "ticket_settings", "analytics_config", "report_config"]) {
      const r = await migrator.query<{ value_json: unknown }>(
        "SELECT value_json FROM ops.platform_settings WHERE key = $1",
        [key]
      );
      if (r.rows[0]) savedSettings.set(key, r.rows[0].value_json);
    }

    opsCtx = await buildAdminDevApp({ env });

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staffCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);
  });

  afterAll(async () => {
    for (const [key, val] of savedSettings.entries()) {
      await migrator.query(
        "UPDATE ops.platform_settings SET value_json = $2::jsonb WHERE key = $1",
        [key, JSON.stringify(val)]
      );
    }
    if (createdTicketIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = ANY($1::text[])",
        [createdTicketIds]
      );
      await migrator.query(
        "DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])",
        [createdTicketIds]
      );
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [
        createdTicketIds,
      ]);
    }
    if (createdThreadIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])",
        [createdThreadIds]
      );
      await migrator.query("DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])", [
        createdThreadIds,
      ]);
    }
    for (const key of createdStorageKeys) {
      await fsp.unlink(path.join(TEST_UPLOAD_DIR, key)).catch(() => undefined);
    }
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true }).catch(() => undefined);
    await opsCtx?.close();
    redis?.disconnect();
    await migrator?.end();
  });

  it("FR-add-08: chats export CSV (formula-safe), settings (Developer 403), create/assign/reply (Developer 403)", async () => {
    // Settings GET & PATCH (Developer 403, missing token 422, valid manager 200)
    const getSet = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats/settings",
      headers: { cookie: staffCookie },
    });
    expect(getSet.statusCode).toBe(200);
    expect(getSet.json().settings.autoCloseInactiveDays).toBe(30);

    const devSet = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/chats/settings",
      headers: { cookie: devCookie },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "round_robin",
        requireProductContext: true,
        greetingMessage: "Blocked",
        typedConfirmationToken: "CHAT-SETTINGS",
      },
    });
    expect(devSet.statusCode).toBe(403);

    const badTokenSet = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/chats/settings",
      headers: { cookie: managerCookie },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "round_robin",
        requireProductContext: true,
        greetingMessage: "Hello!",
        typedConfirmationToken: "WRONG",
      },
    });
    expect(badTokenSet.statusCode).toBe(422);

    const okSet = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/chats/settings",
      headers: { cookie: managerCookie },
      payload: {
        autoCloseInactiveDays: 45,
        defaultAssignmentMode: "round_robin",
        requireProductContext: true,
        greetingMessage: "Updated greeting",
        typedConfirmationToken: "CHAT-SETTINGS",
      },
    });
    expect(okSet.statusCode).toBe(200);
    expect(okSet.json().settings.autoCloseInactiveDays).toBe(45);

    // Developer cannot create conversation (403)
    const devCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats",
      headers: { cookie: devCookie },
      payload: {
        customerId: budiId,
        topic: "general_help",
        initialMessage: "Should be blocked",
        typedConfirmationToken: "NEW-CHAT",
      },
    });
    expect(devCreate.statusCode).toBe(403);

    // Manager creates conversation with formula-like initial message
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats",
      headers: { cookie: managerCookie },
      payload: {
        customerId: budiId,
        topic: "order_support",
        initialMessage: "=SUM(1,1) outreach check",
        assignedStaffId: staff1Id,
        typedConfirmationToken: "NEW-CHAT",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const threadId = createRes.json().thread.id as string;
    createdThreadIds.push(threadId);
    expect(createRes.json().thread.assignedStaffId).toBe(staff1Id);

    // Developer cannot reply or assign (403 enforced server-side)
    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: devCookie },
      payload: { body: "Dev should be blocked" },
    });
    expect(devReply.statusCode).toBe(403);

    const devAssign = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: devCookie },
      payload: { assignToSelf: true },
    });
    expect(devAssign.statusCode).toBe(403);

    // Export CSV neutralizes formula injection
    const csvRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats/export",
      headers: { cookie: managerCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.body).toContain("'=SUM(1,1) outreach check");
  });

  it("FR-add-09: tickets priority/assignee filters, settings (Dev 403), create/update (Dev 403), export CSV & private WebP evidence headers", async () => {
    // Settings GET & PATCH
    const getSet = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets/settings",
      headers: { cookie: staffCookie },
    });
    expect(getSet.statusCode).toBe(200);
    expect(getSet.json().settings.defaultPriority).toBe("normal");

    const devSet = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/tickets/settings",
      headers: { cookie: devCookie },
      payload: {
        defaultPriority: "high",
        slaFirstResponseMinutes: 20,
        slaResolutionHours: 12,
        allowCustomerAttachments: true,
        typedConfirmationToken: "TICKET-SETTINGS",
      },
    });
    expect(devSet.statusCode).toBe(403);

    // Developer cannot create ticket (403)
    const devCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/tickets",
      headers: { cookie: devCookie },
      payload: {
        customerId: budiId,
        category: "other",
        priority: "high",
        subject: "Dev blocked",
        message: "Should return 403",
        typedConfirmationToken: "NEW-TICKET",
      },
    });
    expect(devCreate.statusCode).toBe(403);

    // Manager creates high-priority ticket assigned to staff1
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/tickets",
      headers: { cookie: managerCookie },
      payload: {
        customerId: budiId,
        category: "product_quality",
        priority: "high",
        assigneeStaffId: staff1Id,
        subject: "=CMD|' /C calc'!A0 scuff",
        message: "Testing Wave 3 priority, assignee & CSV safety.",
        typedConfirmationToken: "NEW-TICKET",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const ticketId = createRes.json().ticket.id as string;
    const ticketCode = createRes.json().ticket.ticketCode as string;
    createdTicketIds.push(ticketId);
    expect(createRes.json().ticket.priority).toBe("high");
    expect(createRes.json().ticket.assigneeStaffId).toBe(staff1Id);

    // Filter by priority & assignee
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets?priority=high&assigneeStaffId=${encodeURIComponent(staff1Id)}`,
      headers: { cookie: devCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const codes = (listRes.json().tickets as Array<{ ticketCode: string }>).map((t) => t.ticketCode);
    expect(codes).toContain(ticketCode);

    // Developer cannot mutate priority/assignee (403)
    const devPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${ticketCode}`,
      headers: { cookie: devCookie },
      payload: { priority: "urgent" },
    });
    expect(devPatch.statusCode).toBe(403);

    // Non-owner Manager cannot mutate priority (403 TICKET_NOT_OWNER per v1.10.0 Wave 9 FR-1100-32)
    const mgrPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${ticketCode}`,
      headers: { cookie: managerCookie },
      payload: { priority: "urgent" },
    });
    expect(mgrPatch.statusCode).toBe(403);
    expect(mgrPatch.json().error).toBe("TICKET_NOT_OWNER");

    // Owning admin (staff1) updates priority to urgent
    const ownerPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${ticketCode}`,
      headers: { cookie: staffCookie },
      payload: { priority: "urgent" },
    });
    expect(ownerPatch.statusCode).toBe(200);
    expect(ownerPatch.json().priority).toBe("urgent");

    // Formula-safe CSV export
    const csvRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets/export",
      headers: { cookie: managerCookie },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.body).toContain("'=CMD|");

    // Private WebP evidence streaming headers (nosniff + private cache)
    const attId = `tka_${generateNonSequentialId(16)}`;
    const storageKey = `${generateNonSequentialId(20)}.webp`;
    createdStorageKeys.push(storageKey);
    await fsp.writeFile(path.join(TEST_UPLOAD_DIR, storageKey), TINY_WEBP);
    await migrator.query(
      `INSERT INTO commerce.support_ticket_attachments
         (id, ticket_id, storage_key, original_name_sanitized, mime_type, size_bytes, width, height)
       VALUES ($1,$2,$3,'evidence.webp','image/webp',$4,1,1)`,
      [attId, ticketId, storageKey, TINY_WEBP.length]
    );

    const unauthEv = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${ticketCode}/attachments/${attId}`,
    });
    expect(unauthEv.statusCode).toBe(401);

    const evRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${ticketCode}/attachments/${attId}`,
      headers: { cookie: devCookie },
    });
    expect(evRes.statusCode).toBe(200);
    expect(evRes.headers["content-type"]).toBe("image/webp");
    expect(evRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(evRes.headers["cache-control"] ?? "")).toContain("private");
  });

  it("FR-add-10 & FR-add-11: analytics/report config RBAC, formula-safe CSV exports & distinct Gross vs Net IDR reconciliation", async () => {
    // Ordinary Admin blocked from Analytics & Reports config/export (403)
    const staffAnlCfg = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/analytics/config",
      headers: { cookie: staffCookie },
    });
    expect(staffAnlCfg.statusCode).toBe(403);

    const mgrAnlCfg = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/analytics/config",
      headers: { cookie: managerCookie },
      payload: {
        defaultWindowDays: 14,
        currencyUnit: "juta_idr",
        showComparisonDelta: true,
        conversionTargetPercent: 3.0,
        typedConfirmationToken: "ANALYTICS-CONFIG",
      },
    });
    expect(mgrAnlCfg.statusCode).toBe(200);
    expect(mgrAnlCfg.json().config.defaultWindowDays).toBe(14);

    const anlCsv = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/analytics/export?dateFrom=2026-11-21&dateTo=2026-12-20",
      headers: { cookie: managerCookie },
    });
    expect(anlCsv.statusCode).toBe(200);
    expect(anlCsv.headers["content-type"]).toContain("text/csv");
    expect(anlCsv.body).toContain("metric_date_wib");

    // Report config update
    const rptCfg = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/reports/config",
      headers: { cookie: managerCookie },
      payload: {
        defaultWindowDays: 30,
        includeZeroValueOrders: false,
        reconciliationMode: "wib_calendar",
        defaultExportFormat: "pdf",
        typedConfirmationToken: "REPORT-CONFIG",
      },
    });
    expect(rptCfg.statusCode).toBe(200);
    expect(rptCfg.json().config.defaultExportFormat).toBe("pdf");

    // Reports preview returns distinct integer IDR aggregates, daily series, category breakdown & filterable orders
    const prevRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/reports/preview?dateFrom=2026-11-01&dateTo=2026-12-31",
      headers: { cookie: devCookie },
    });
    expect(prevRes.statusCode).toBe(200);
    const body = prevRes.json();
    expect(Number.isInteger(body.summary.merchandiseSubtotalIdr)).toBe(true);
    expect(Number.isInteger(body.summary.discountAmountIdr)).toBe(true);
    expect(Number.isInteger(body.summary.taxAmountIdr)).toBe(true);
    expect(Number.isInteger(body.summary.serviceChargeAmountIdr)).toBe(true);
    expect(Number.isInteger(body.summary.netMerchandiseIdr)).toBe(true);
    expect(body.summary.merchandiseSubtotalIdr - body.summary.discountAmountIdr).toBe(
      body.summary.netMerchandiseIdr
    );
    expect(Array.isArray(body.dailySeries)).toBe(true);
    expect(Array.isArray(body.categoryBreakdown)).toBe(true);
    expect(Array.isArray(body.orders)).toBe(true);
  });
});
