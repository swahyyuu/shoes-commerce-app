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

describe("v1.10.0 Wave 5: Multi-Value Checklist Filters & Chats Focus Tabs / Owner Lock", () => {
  let env: AppEnv;
  let migrator: Client;
  let opsDb: Client;
  let analyticsRoDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";
  let focusThreadId = "";
  let originalFocusStaffId: string | null = null;
  let originalStatus = "open";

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
    analyticsRoDb = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await analyticsRoDb.connect();
    redis = new Redis(env.REDIS_URL);

    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await resetRedisAuthKeys(redis);

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);

    // Ensure at least one chat thread exists for Focus Mode testing
    const existing = await opsDb.query<{
      id: string;
      focus_staff_id: string | null;
      status: string;
    }>(
      "SELECT id, focus_staff_id, status FROM commerce.chat_threads ORDER BY created_at DESC LIMIT 1"
    );
    if (existing.rows[0]) {
      focusThreadId = existing.rows[0].id;
      originalFocusStaffId = existing.rows[0].focus_staff_id;
      originalStatus = existing.rows[0].status;
      await opsDb.query("UPDATE commerce.chat_threads SET focus_staff_id = NULL WHERE id = $1", [
        focusThreadId,
      ]);
    } else {
      const cust = await opsDb.query<{ id: string }>(
        "SELECT id FROM auth_customer.users LIMIT 1"
      );
      focusThreadId = `cht_w5_${generateNonSequentialId(12)}`;
      await opsDb.query(
        `INSERT INTO commerce.chat_threads (id, user_id, topic, status, last_message_at, last_activity_at)
         VALUES ($1, $2, 'general_help', 'open', NOW(), NOW())`,
        [focusThreadId, cust.rows[0]!.id]
      );
    }
  });

  afterAll(async () => {
    if (focusThreadId && opsDb) {
      await opsDb
        .query("UPDATE commerce.chat_threads SET focus_staff_id = $2, status = $3 WHERE id = $1", [
          focusThreadId,
          originalFocusStaffId,
          originalStatus,
        ])
        .catch(() => undefined);
    }
    await opsCtx?.close().catch(() => undefined);
    await migrator?.end().catch(() => undefined);
    await opsDb?.end().catch(() => undefined);
    await analyticsRoDb?.end().catch(() => undefined);
    if (redis) {
      redis.disconnect();
    }
  });

  it("supports comma-separated, repeated, and single-value multi-filtering on /api/ops/orders and rejects invalid enum values", async () => {
    const single = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid",
      headers: { cookie: managerCookie },
    });
    expect(single.statusCode).toBe(200);

    const comma = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid,delivered&ticketFlag=storefront_only,ticket_return",
      headers: { cookie: managerCookie },
    });
    expect(comma.statusCode).toBe(200);
    const commaBody = comma.json() as { orders: Array<{ status: string }> };
    for (const o of commaBody.orders) {
      expect(["paid", "delivered"]).toContain(o.status);
    }

    const repeated = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid&status=shipped",
      headers: { cookie: managerCookie },
    });
    expect(repeated.statusCode).toBe(200);
    const repeatedBody = repeated.json() as { orders: Array<{ status: string }> };
    for (const o of repeatedBody.orders) {
      expect(["paid", "shipped"]).toContain(o.status);
    }

    const invalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid,INVALID_STATUS",
      headers: { cookie: managerCookie },
    });
    expect([400, 422]).toContain(invalid.statusCode);
  });

  it("supports multi-value OR-within / AND-across filtering on /api/ops/tickets and rejects invalid priority", async () => {
    const multi = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets?priority=low,high&status=open,in_progress,closed",
      headers: { cookie: managerCookie },
    });
    expect(multi.statusCode).toBe(200);
    const body = multi.json() as { tickets: Array<{ priority: string; status: string }> };
    for (const t of body.tickets) {
      expect(["low", "high"]).toContain(t.priority);
      expect(["open", "in_progress", "closed"]).toContain(t.status);
    }

    const invalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/tickets?priority=low,super_critical",
      headers: { cookie: managerCookie },
    });
    expect([400, 422]).toContain(invalid.statusCode);
  });

  it("supports multi-value filtering on /api/ops/products and rejects invalid origin", async () => {
    const res = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?origin=local,imported&gender=men&gender=women&stockStatus=in_stock,low,out",
      headers: { cookie: managerCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      products: Array<{ brandOrigin: string; gender: string }>;
    };
    for (const p of body.products) {
      expect(["local", "imported"]).toContain(p.brandOrigin);
      expect(["men", "women"]).toContain(p.gender);
    }

    const invalid = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?origin=local,martian",
      headers: { cookie: managerCookie },
    });
    expect([400, 422]).toContain(invalid.statusCode);
  });

  it("supports multi-value filtering on /api/ops/reports/preview (Reconciled Transactions) and /api/ops/audit/orders", async () => {
    const rep = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/reports/preview?startDate=2026-01-01&endDate=2026-12-31&status=paid,delivered&promoType=coupon,standard",
      headers: { cookie: managerCookie },
    });
    expect(rep.statusCode).toBe(200);
    const repBody = rep.json() as { orders: Array<{ status: string }> };
    for (const o of repBody.orders) {
      expect(["paid", "delivered"]).toContain(o.status);
    }

    const audMgrDenied = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/audit/orders?actorRole=ordinary_admin,admin_manager",
      headers: { cookie: managerCookie },
    });
    expect(audMgrDenied.statusCode).toBe(403);

    const aud = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/audit/orders?actorRole=ordinary_admin,admin_manager&eventType=ORDER_STATUS_UPDATED,ORDER_PACKED",
      headers: { cookie: devCookie },
    });
    expect(aud.statusCode).toBe(200);
    const audBody = aud.json() as {
      entries: Array<{ actorRole: string; eventType: string }>;
    };
    for (const e of audBody.entries) {
      expect(["ordinary_admin", "admin_manager"]).toContain(e.actorRole);
    }

    const audBad = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/audit/orders?actorRole=ordinary_admin,ghost_role",
      headers: { cookie: devCookie },
    });
    expect([400, 422]).toContain(audBad.statusCode);
  });

  it("enforces Chats Assigned Focus vs My Focus tabs, owner display name+role without secrets, and non-owner 403/409 locks", async () => {
    // 1. Basic Admin (staff1) enables Focus Mode on the chat
    const enableRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: true },
    });
    expect(enableRes.statusCode).toBe(200);

    // 2. Owner sees it in both my_focus and assigned_focus with role + name (no staff email leak)
    const ownerMyFocus = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?tab=my_focus",
      headers: { cookie: staff1Cookie },
    });
    expect(ownerMyFocus.statusCode).toBe(200);
    const ownerThreads = (
      ownerMyFocus.json() as {
        threads: Array<{
          id: string;
          focusStaffName: string | null;
          focusStaffRole: string | null;
        }>;
      }
    ).threads;
    const owned = ownerThreads.find((t) => t.id === focusThreadId);
    expect(owned).toBeTruthy();
    expect(owned!.focusStaffName).toBeTruthy();
    expect(owned!.focusStaffRole).toBe("ordinary_admin");
    expect(ownerMyFocus.body).not.toContain(STAFF1_EMAIL);

    // 3. Another admin (manager) sees it in assigned_focus, NOT in my_focus
    const mgrAssigned = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?tab=assigned_focus",
      headers: { cookie: managerCookie },
    });
    expect(mgrAssigned.statusCode).toBe(200);
    expect(
      (mgrAssigned.json() as { threads: Array<{ id: string }> }).threads.some(
        (t) => t.id === focusThreadId
      )
    ).toBe(true);
    expect(mgrAssigned.body).not.toContain(STAFF1_EMAIL);

    const mgrMyFocus = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?tab=my_focus",
      headers: { cookie: managerCookie },
    });
    expect(mgrMyFocus.statusCode).toBe(200);
    expect(
      (mgrMyFocus.json() as { threads: Array<{ id: string }> }).threads.some(
        (t) => t.id === focusThreadId
      )
    ).toBe(false);

    // 4. Developer can READ assigned_focus + detail, and cannot mutate (403)
    const devRead = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: devCookie },
    });
    expect(devRead.statusCode).toBe(200);
    expect(devRead.body).not.toContain(STAFF1_EMAIL);
    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${focusThreadId}/messages`,
      headers: { cookie: devCookie },
      payload: { body: "Should be blocked for dev" },
    });
    expect(devReply.statusCode).toBe(403);

    // 5. Non-owner Admin Manager gets 409 on reply, status change, and direct unfocus
    const mgrReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${focusThreadId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Non-owner reply attempt" },
    });
    expect(mgrReply.statusCode).toBe(409);

    const mgrClose = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: managerCookie },
      payload: { status: "resolved" },
    });
    expect(mgrClose.statusCode).toBe(409);

    const mgrUnfocus = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: managerCookie },
      payload: { focusMode: false },
    });
    expect(mgrUnfocus.statusCode).toBe(409);

    // 6. Owner CAN release focus cleanly
    const ownerRelease = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${focusThreadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: false },
    });
    expect(ownerRelease.statusCode).toBe(200);
  });
});
