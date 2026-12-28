import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_EMAIL = "budi@aus.local";
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

interface StatusHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorDisplayName: string;
  actorRole: string;
  note: string | null;
  createdAt: string;
}

describe("v1.10.0 Wave 2: Support Tickets Low Priority, Closed Lock, Auto-Close, Status History Timeline & Oldest/Newest Sort", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let analyticsRoDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";
  let customerCookie = "";

  const createdTicketIds: string[] = [];
  const createdTicketCodes: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    analyticsRoDb = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([migrator.connect(), customerDb.connect(), analyticsRoDb.connect()]);

    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    customerCookie = custLogin.cookie;
  });

  afterAll(async () => {
    try {
      if (createdTicketCodes.length > 0) {
        for (const code of createdTicketCodes) {
          await migrator.query(
            "DELETE FROM commerce.notifications WHERE link_path LIKE $1",
            [`%${code}%`]
          );
        }
      }
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.support_ticket_status_history WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
    } finally {
      await opsCtx?.close();
      await custCtx?.close();
      redis?.disconnect();
      await Promise.allSettled([migrator?.end(), customerDb?.end(), analyticsRoDb?.end()]);
    }
  });

  it("applies migration 024 2x idempotently (count:24) without duplicating backfill rows and blocks customer/analytics DB roles from status history", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(24);
    expect(second.length).toBe(first.length);
    expect(second).toContain("024_v1100_ticket_low_priority_and_history.sql");

    // Verify 2nd run did not duplicate backfilled rows for seeded ticket
    const histCount1 = await migrator.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM commerce.support_ticket_status_history WHERE ticket_id = 'tkt_sbx_01'"
    );
    await runMigrations(env);
    const histCount2 = await migrator.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM commerce.support_ticket_status_history WHERE ticket_id = 'tkt_sbx_01'"
    );
    expect(histCount1.rows[0]!.cnt).toBeGreaterThanOrEqual(1);
    expect(histCount2.rows[0]!.cnt).toBe(histCount1.rows[0]!.cnt);

    // Least-privilege DB boundary checks
    await expect(
      customerDb.query("SELECT * FROM commerce.support_ticket_status_history LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query(
        `INSERT INTO commerce.support_ticket_status_history
           (id, ticket_id, from_status, to_status, actor_display_name, actor_role)
         VALUES ($1, 'tkt_sbx_01', NULL, 'open', 'Customer', 'Customer')`,
        [`sth_deny_${generateNonSequentialId(16)}`]
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      analyticsRoDb.query("SELECT * FROM commerce.support_ticket_status_history LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("accepts priority 'low' for owning admin, supports priority=low filter and sort=newest/sort=oldest on GET /api/ops/tickets", async () => {
    const createCustTicket = async (category: string, subject: string) => {
      const res = await custCtx.app.inject({
        method: "POST",
        url: "/api/store/tickets",
        headers: { cookie: customerCookie },
        payload: {
          category,
          subject,
          message: "Testing v1.10.0 Wave 2 low priority and oldest/newest sorting behavior.",
        },
      });
      expect(res.statusCode).toBe(201);
      const data = res.json<{ id: string; ticketCode: string; priority: string }>();
      createdTicketIds.push(data.id);
      createdTicketCodes.push(data.ticketCode);
      return data;
    };

    const olderTicket = await createCustTicket("shipping_delivery", "W2 Older Shipping Inquiry");
    const newerTicket = await createCustTicket("size_exchange", "W2 Newer Size Exchange");

    // v1.10.0 Wave 9 (FR-1100-32): all incoming customer support tickets default to 'none' priority
    expect(olderTicket.priority).toBe("none");
    expect(newerTicket.priority).toBe("none");

    // Make timestamps cleanly separated so sort ordering is deterministic
    await migrator.query(
      "UPDATE commerce.support_tickets SET created_at = NOW() - INTERVAL '3 days' WHERE id = $1",
      [olderTicket.id]
    );
    await migrator.query(
      "UPDATE commerce.support_tickets SET created_at = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [newerTicket.id]
    );

    // Staff1 claims olderTicket and sets priority to 'low'
    const takeOlder = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${olderTicket.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": olderTicket.ticketCode },
    });
    expect(takeOlder.statusCode).toBe(200);

    const lowRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${olderTicket.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "low" },
    });
    expect(lowRes.statusCode).toBe(200);
    expect(lowRes.json<{ priority: string }>().priority).toBe("low");

    // Filter by priority=low returns olderTicket and excludes newerTicket
    const lowFilterRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets?priority=low",
      headers: { cookie: staff1Cookie },
    });
    expect(lowFilterRes.statusCode).toBe(200);
    const lowCodes = (lowFilterRes.json<{ tickets: Array<{ ticketCode: string }> }>().tickets).map(
      (t) => t.ticketCode
    );
    expect(lowCodes).toContain(olderTicket.ticketCode);
    expect(lowCodes).not.toContain(newerTicket.ticketCode);

    // Default sort (sort=newest) puts newerTicket before olderTicket
    const defaultNewestRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets",
      headers: { cookie: staff1Cookie },
    });
    expect(defaultNewestRes.statusCode).toBe(200);
    const newestCodes = (
      defaultNewestRes.json<{ tickets: Array<{ ticketCode: string }> }>().tickets
    ).map((t) => t.ticketCode);
    expect(newestCodes.indexOf(newerTicket.ticketCode)).toBeGreaterThanOrEqual(0);
    expect(newestCodes.indexOf(olderTicket.ticketCode)).toBeGreaterThanOrEqual(0);
    expect(newestCodes.indexOf(newerTicket.ticketCode)).toBeLessThan(
      newestCodes.indexOf(olderTicket.ticketCode)
    );

    // sort=oldest puts olderTicket before newerTicket
    const oldestRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets?sort=oldest",
      headers: { cookie: staff1Cookie },
    });
    expect(oldestRes.statusCode).toBe(200);
    const oldestCodes = (
      oldestRes.json<{ tickets: Array<{ ticketCode: string }> }>().tickets
    ).map((t) => t.ticketCode);
    expect(oldestCodes.indexOf(olderTicket.ticketCode)).toBeLessThan(
      oldestCodes.indexOf(newerTicket.ticketCode)
    );
  });

  it("auto-closes resolved tickets, locks priority edits with 409 TICKET_CLOSED, records Status Change History for all staff roles, and never leaks history to customer", async () => {
    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { cookie: customerCookie },
      payload: {
        category: "order_problem",
        subject: "W2 Lifecycle History & Priority Lock Check",
        message: "Checking full status history timeline and closed priority lock enforcement.",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{ id: string; ticketCode: string }>();
    createdTicketIds.push(created.id);
    createdTicketCodes.push(created.ticketCode);

    // 1. Basic Admin takes ticket -> open -> in_progress recorded with Basic Admin role
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": created.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json<{ status: string }>().status).toBe("in_progress");

    // 2. Active ticket allows owning admin priority change to 'low'
    const activeLow = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "low" },
    });
    expect(activeLow.statusCode).toBe(200);
    expect(activeLow.json<{ priority: string }>().priority).toBe("low");

    // 3. Owning admin marks Resolved -> atomically transitions to status='closed' with resolved_at & closed_at set
    const resolveRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}/status`,
      headers: { cookie: staff1Cookie },
      payload: { status: "resolved" },
    });
    expect(resolveRes.statusCode).toBe(200);
    const resolvedBody = resolveRes.json<{
      status: string;
      resolvedAt: string | null;
      closedAt: string | null;
      autoClosed: boolean;
    }>();
    expect(resolvedBody.status).toBe("closed");
    expect(resolvedBody.resolvedAt).toBeTruthy();
    expect(resolvedBody.closedAt).toBeTruthy();
    expect(resolvedBody.autoClosed).toBe(true);

    // Verify DB row is strictly 'closed' (never lingers as active 'resolved')
    const dbRow = await migrator.query<{ status: string; resolved_at: Date | null; closed_at: Date | null }>(
      "SELECT status, resolved_at, closed_at FROM commerce.support_tickets WHERE id = $1",
      [created.id]
    );
    expect(dbRow.rows[0]?.status).toBe("closed");
    expect(dbRow.rows[0]?.resolved_at).toBeTruthy();
    expect(dbRow.rows[0]?.closed_at).toBeTruthy();

    // 4. Priority edits on closed ticket rejected with HTTP 409 TICKET_CLOSED (both /priority and meta PATCH)
    const closedPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "urgent" },
    });
    expect(closedPriority.statusCode).toBe(409);
    expect(closedPriority.json<{ error: string }>().error).toBe("TICKET_CLOSED");

    const closedMetaPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "high" },
    });
    expect(closedMetaPriority.statusCode).toBe(409);
    expect(closedMetaPriority.json<{ error: string }>().error).toBe("TICKET_CLOSED");

    // 5. Legacy 'resolved' DB row ALSO rejects priority edits with HTTP 409 TICKET_CLOSED
    await migrator.query("UPDATE commerce.support_tickets SET status = 'resolved' WHERE id = $1", [
      created.id,
    ]);
    const legacyResolvedPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "high" },
    });
    expect(legacyResolvedPriority.statusCode).toBe(409);
    expect(legacyResolvedPriority.json<{ error: string }>().error).toBe("TICKET_CLOSED");
    await migrator.query("UPDATE commerce.support_tickets SET status = 'closed' WHERE id = $1", [
      created.id,
    ]);

    // 6. Status Change History readable on GET /api/ops/tickets/:ticketCode by Basic Admin, Admin Manager, and Developer (no staff PII leaked)
    for (const [roleLabel, cookie] of [
      ["Basic Admin", staff1Cookie],
      ["Admin Manager", managerCookie],
      ["Developer", devCookie],
    ] as const) {
      const detailRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/tickets/${created.ticketCode}`,
        headers: { cookie },
      });
      expect(detailRes.statusCode, `${roleLabel} should read ticket detail`).toBe(200);
      expect(detailRes.body).not.toContain(STAFF1_EMAIL);
      expect(detailRes.body).not.toContain(MANAGER_EMAIL);
      const history = detailRes.json<{ ticket: { statusHistory: StatusHistoryEntry[] } }>().ticket
        .statusHistory;
      expect(Array.isArray(history)).toBe(true);
      expect(history.length).toBeGreaterThanOrEqual(4);

      expect(history[0]).toMatchObject({
        fromStatus: null,
        toStatus: "open",
        actorDisplayName: "Customer",
      });
      const takeEvent = history.find((h) => h.fromStatus === "open" && h.toStatus === "in_progress");
      expect(takeEvent).toBeTruthy();
      expect(takeEvent?.actorDisplayName).toBe("Budi Santoso");
      expect(takeEvent?.actorRole).toBe("Basic Admin");

      const resolvedEvent = history.find(
        (h) => h.fromStatus === "in_progress" && h.toStatus === "resolved"
      );
      expect(resolvedEvent).toBeTruthy();
      expect(resolvedEvent?.actorDisplayName).toBe("Budi Santoso");
      expect(resolvedEvent?.actorRole).toBe("Basic Admin");

      const closedEvent = history.find((h) => h.fromStatus === "resolved" && h.toStatus === "closed");
      expect(closedEvent).toBeTruthy();
      expect(closedEvent?.actorDisplayName).toBe("Budi Santoso");
      expect(closedEvent?.actorRole).toBe("Basic Admin");
    }

    // Basic Admin remains strictly 403 on Management & Audit endpoints
    const basicAudit = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/audit/orders",
      headers: { cookie: staff1Cookie },
    });
    expect(basicAudit.statusCode).toBe(403);

    // 7. Customer endpoint NEVER exposes statusHistory or internal notes
    const custDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${created.ticketCode}`,
      headers: { cookie: customerCookie },
    });
    expect(custDetail.statusCode).toBe(200);
    expect(custDetail.body).not.toContain("statusHistory");
    expect(custDetail.body).not.toContain("support_ticket_status_history");
    expect(custDetail.body).not.toContain("Basic Admin");
  });
});
