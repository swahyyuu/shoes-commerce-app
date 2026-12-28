import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildProductPath,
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

describe("v1.8.0 Wave 3: default_shoe_box, exclusive Focus Chat 2B + product URLs, Support Tickets claim/priority/ownership", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let staff1Id = "";
  let managerCookie = "";
  let managerId = "";
  let devCookie = "";
  let customerCookie = "";
  let sampleProduct: {
    id: string;
    brand_origin: "local" | "imported";
    seo_slug: string;
    public_id_a: string;
    public_id_b: string;
  };
  let originalShoeBox: unknown = null;

  const createdTicketIds: string[] = [];
  const createdThreadIds: string[] = [];
  const createdAuditTargetIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    const boxRow = await migrator.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'default_shoe_box' LIMIT 1"
    );
    originalShoeBox = boxRow.rows[0]?.value_json ?? null;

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

    const sRows = await migrator.query<{ id: string; email: string }>(
      "SELECT id, email FROM auth_staff.staff_accounts WHERE email = ANY($1::text[])",
      [[STAFF1_EMAIL, MANAGER_EMAIL]]
    );
    const staff1IdCheck = sRows.rows.find((r) => r.email === STAFF1_EMAIL)!.id;
    staff1Id = staff1IdCheck;
    managerId = sRows.rows.find((r) => r.email === MANAGER_EMAIL)!.id;

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    customerCookie = custLogin.cookie;

    const pRow = await migrator.query<{
      id: string;
      brand_origin: "local" | "imported";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
    }>(
      `SELECT id, brand_origin, seo_slug, public_id_a, public_id_b
       FROM commerce.products
       WHERE archived_at IS NULL
       LIMIT 1`
    );
    sampleProduct = pRow.rows[0]!;
  });

  afterAll(async () => {
    if (originalShoeBox !== null) {
      await migrator.query(
        "UPDATE ops.platform_settings SET value_json = $1::jsonb WHERE key = 'default_shoe_box'",
        [JSON.stringify(originalShoeBox)]
      ).catch(() => undefined);
    }
    await migrator.query(
      "DELETE FROM ops.audit_logs WHERE target_id = 'default_shoe_box'"
    ).catch(() => undefined);
    if (createdAuditTargetIds.length > 0) {
      await migrator.query(
        "DELETE FROM ops.audit_logs WHERE target_id = ANY($1::text[])",
        [createdAuditTargetIds]
      ).catch(() => undefined);
    }
    if (createdThreadIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])",
        [createdThreadIds]
      ).catch(() => undefined);
      await migrator.query(
        "DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])",
        [createdThreadIds]
      ).catch(() => undefined);
    }
    if (createdTicketIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])",
        [createdTicketIds]
      ).catch(() => undefined);
      await migrator.query(
        "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
        [createdTicketIds]
      ).catch(() => undefined);
    }
    await opsCtx?.close();
    await custCtx?.close();
    redis?.disconnect();
    await migrator?.end();
  });

  it("FR-180-07: migration 020 is 2x idempotent and gates default_shoe_box updates (Manager/Dev 200, Basic Admin 403, audit logged)", async () => {
    await runMigrations(env);
    await runMigrations(env);

    const basicRead = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/couriers/default-box",
      headers: { cookie: staff1Cookie },
    });
    expect(basicRead.statusCode).toBe(200);
    expect(basicRead.json().defaultShoeBox.lengthCm).toBeGreaterThan(0);

    // Basic Admin blocked from mutating settings
    const basicWrite = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/default_shoe_box",
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "DEFAULT-SHOE-BOX" },
      payload: { lengthCm: 35, widthCm: 24, heightCm: 14, weightGrams: 1250 },
    });
    expect(basicWrite.statusCode).toBe(403);

    // Validation rejects non-positive dimensions
    const badWrite = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/default_shoe_box",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "DEFAULT-SHOE-BOX" },
      payload: { lengthCm: 0, widthCm: 24, heightCm: 14, weightGrams: -5 },
    });
    expect(badWrite.statusCode).toBe(422);

    // Manager updates default_shoe_box -> 200 + audit diff
    const mgrWrite = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/default_shoe_box",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "DEFAULT-SHOE-BOX" },
      payload: { lengthCm: 35, widthCm: 24, heightCm: 14, weightGrams: 1250 },
    });
    expect(mgrWrite.statusCode).toBe(200);
    expect(mgrWrite.json().value).toEqual({
      lengthCm: 35,
      widthCm: 24,
      heightCm: 14,
      weightGrams: 1250,
    });

    // Developer can also update default_shoe_box
    const devWrite = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/settings/default_shoe_box",
      headers: { cookie: devCookie, "x-typed-confirmation-token": "DEFAULT-SHOE-BOX" },
      payload: { lengthCm: 33, widthCm: 23, heightCm: 13, weightGrams: 1100 },
    });
    expect(devWrite.statusCode).toBe(200);

    const audit = await migrator.query(
      "SELECT 1 FROM ops.audit_logs WHERE target_id = 'default_shoe_box' AND event_type = 'DEFAULT_SHOE_BOX_UPDATED' LIMIT 1"
    );
    expect(audit.rowCount).toBe(1);
  });

  it("FR-180-08 & BUG-180-02: enforces exclusive Focus Chat 2B lock (409), Admin Manager Reassign Focus (Chat Audit), Dev 403 & canonical productPath", async () => {
    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: customerCookie },
      payload: {
        topic: "product_inquiry",
        productId: sampleProduct.id,
        body: "Testing exclusive focus lock 2B and product URL!",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const threadId = createRes.json().thread.id as string;
    const expectedPath = buildProductPath(
      sampleProduct.brand_origin,
      sampleProduct.seo_slug,
      sampleProduct.public_id_a,
      sampleProduct.public_id_b
    );
    createdThreadIds.push(threadId);
    createdAuditTargetIds.push(threadId);
    expect(createRes.json().thread.productPath).toBe(expectedPath);

    const opsDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: staff1Cookie },
    });
    expect(opsDetail.statusCode).toBe(200);
    expect(opsDetail.json().thread.productPath).toBe(expectedPath);

    // staff1 enables Focus Chat
    const focusRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: true },
    });
    expect(focusRes.statusCode).toBe(200);
    expect(focusRes.json().thread.focus_staff_id).toBe(staff1Id);

    // Owner (staff1) can reply -> 201
    const ownerReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Owner replying under Focus lock." },
    });
    expect(ownerReply.statusCode).toBe(201);

    // Non-owner (manager) blocked from replying -> 409 CHAT_FOCUSED_BY_OTHER_ADMIN
    const blockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Trying to reply while staff1 holds focus." },
    });
    expect(blockedReply.statusCode).toBe(409);
    expect(blockedReply.json().error).toBe("CHAT_FOCUSED_BY_OTHER_ADMIN");

    // Non-owner cannot release focus directly -> 409
    const blockedUnfocus = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: managerCookie },
      payload: { focusMode: false },
    });
    expect(blockedUnfocus.statusCode).toBe(409);

    // Developer stays strictly read-only -> 403
    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: devCookie },
      payload: { body: "Dev cannot reply." },
    });
    expect(devReply.statusCode).toBe(403);

    // Non-manager (staff1) cannot call reassignFocusStaffId -> 403
    const staffReassign = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "REASSIGN-FOCUS" },
      payload: { reassignFocusStaffId: managerId },
    });
    expect(staffReassign.statusCode).toBe(403);

    // Admin Manager explicitly reassigns focus -> 200 + CHAT_FOCUS_REASSIGNED in Chat Audit
    const reassignRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": "REASSIGN-FOCUS" },
      payload: { reassignFocusStaffId: managerId },
    });
    expect(reassignRes.statusCode).toBe(200);
    expect(reassignRes.json().thread.focus_staff_id).toBe(managerId);

    // Previous owner (staff1) is now locked out -> 409
    const oldOwnerBlocked = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Old owner should be blocked." },
    });
    expect(oldOwnerBlocked.statusCode).toBe(409);
    expect(oldOwnerBlocked.json().error).toBe("CHAT_FOCUSED_BY_OTHER_ADMIN");

    const mgrAuditDenied = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/chats?q=${encodeURIComponent(threadId)}&page=1&limit=20`,
      headers: { cookie: managerCookie },
    });
    expect(mgrAuditDenied.statusCode).toBe(403);

    const auditRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/chats?q=${encodeURIComponent(threadId)}&page=1&limit=20`,
      headers: { cookie: devCookie },
    });
    expect(auditRes.statusCode).toBe(200);
    const events = (auditRes.json().entries as Array<{ eventType: string }>).map((e) => e.eventType);
    expect(events).toContain("CHAT_FOCUS_REASSIGNED");
  });

  it("FR-180-09: auto-priority defaults, unassigned reply lock (409), Take Support Ticket (in_progress sync), owner-only priority & internal notes", async () => {
    const createCustTicket = async (category: string, subject: string) => {
      const res = await custCtx.app.inject({
        method: "POST",
        url: "/api/store/tickets",
        headers: { cookie: customerCookie },
        payload: {
          category,
          subject,
          message: "Testing Wave 3 support ticket auto-priority and ownership flow.",
        },
      });
      expect(res.statusCode).toBe(201);
      const data = res.json() as { id: string; ticketCode: string; priority: string };
      createdTicketIds.push(data.id);
      createdAuditTargetIds.push(data.ticketCode);
      return data;
    };

    const szTicket = await createCustTicket("size_exchange", "Need EU 43 instead of EU 42");
    const dfTicket = await createCustTicket("product_defect", "Glue separation on outsole");
    const prTicket = await createCustTicket("product_problem", "Box torn inside parcel");
    const shTicket = await createCustTicket("shipping_delivery", "ETA check for Bandung");

    // v1.10.0 Wave 9 (FR-1100-32): all incoming customer tickets start with priority 'none'
    expect(szTicket.priority).toBe("none");
    expect(dfTicket.priority).toBe("none");
    expect(prTicket.priority).toBe("none");
    expect(shTicket.priority).toBe("none");

    // Unassigned reply & priority change -> 409 TICKET_NOT_CLAIMED
    const unassignedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTicket.ticketCode}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Trying to reply before claiming." },
    });
    expect(unassignedReply.statusCode).toBe(409);
    expect(unassignedReply.json().error).toBe("TICKET_NOT_CLAIMED");

    const unassignedPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${szTicket.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "urgent" },
    });
    expect(unassignedPriority.statusCode).toBe(409);
    expect(unassignedPriority.json().error).toBe("TICKET_UNASSIGNED");

    // Developer cannot take ticket -> 403
    const devTake = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTicket.ticketCode}/take`,
      headers: { cookie: devCookie, "x-typed-confirmation-token": szTicket.ticketCode },
    });
    expect(devTake.statusCode).toBe(403);

    // staff1 takes ticket -> assigns owner & flips status to in_progress on BOTH admin & customer
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTicket.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": szTicket.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json().status).toBe("in_progress");
    expect(takeRes.json().assigneeStaffId).toBe(staff1Id);

    // Customer immediately sees in_progress
    const custView = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${szTicket.ticketCode}`,
      headers: { cookie: customerCookie },
    });
    expect(custView.statusCode).toBe(200);
    expect(custView.json().ticket.status).toBe("in_progress");

    // Another admin cannot take, reply, or change priority
    const otherTake = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTicket.ticketCode}/take`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": szTicket.ticketCode },
    });
    expect(otherTake.statusCode).toBe(409);
    expect(otherTake.json().error).toBe("TICKET_ALREADY_ASSIGNED");

    const otherPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${szTicket.ticketCode}/priority`,
      headers: { cookie: managerCookie },
      payload: { priority: "urgent" },
    });
    expect(otherPriority.statusCode).toBe(403);
    expect(otherPriority.json().error).toBe("TICKET_NOT_OWNER");

    const devPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${szTicket.ticketCode}/priority`,
      headers: { cookie: devCookie },
      payload: { priority: "urgent" },
    });
    expect(devPriority.statusCode).toBe(403);

    // Owner updates priority (single valid option) -> 200 + audit log
    const invalidPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${szTicket.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "critical" },
    });
    expect(invalidPriority.statusCode).toBe(422);

    const ownerPriority = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${szTicket.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "urgent" },
    });
    expect(ownerPriority.statusCode).toBe(200);
    expect(ownerPriority.json().priority).toBe("urgent");

    // Owner adds public reply + internal note (hidden from customer)
    const noteRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTicket.ticketCode}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "W3-HIDDEN-INTERNAL-NOTE", isInternal: true },
    });
    expect(noteRes.statusCode).toBe(201);

    const custAfter = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${szTicket.ticketCode}`,
      headers: { cookie: customerCookie },
    });
    const bodies = (custAfter.json().ticket.messages as Array<{ body: string }>).map((m) => m.body);
    expect(bodies).not.toContain("W3-HIDDEN-INTERNAL-NOTE");

    const auditCheck = await migrator.query<{ event_type: string }>(
      "SELECT event_type FROM ops.audit_logs WHERE target_id = $1",
      [szTicket.ticketCode]
    );
    const auditEvents = auditCheck.rows.map((r) => r.event_type);
    expect(auditEvents).toContain("SUPPORT_TICKET_CLAIMED");
    expect(auditEvents).toContain("SUPPORT_TICKET_PRIORITY_UPDATED");

    // Suppress unused helper lint
    expect(generateNonSequentialId(16).length).toBe(16);
  });
});
