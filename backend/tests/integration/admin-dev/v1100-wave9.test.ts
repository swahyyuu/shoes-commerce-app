import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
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

describe("v1.10.0 Wave 9: Migration 026, Ticket None Priority & Exclusive Owner Lock, Return Evidence Double-Confirm & Sole 3A Urgent Re-Open, Assignee Filter", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let staff1Id = "";
  let staff1Name = "";
  let managerCookie = "";
  let managerId = "";
  let devCookie = "";
  let devId = "";
  let customerCookie = "";
  let budiId = "";

  const createdTicketIds: string[] = [];
  const createdTicketCodes: string[] = [];
  const createdReturnIds: string[] = [];
  const createdReturnCodes: string[] = [];
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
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
      const staff = res.json<{ staff: { id: string; fullName: string } }>().staff;
      return { cookie: extractStaffCookie(res.headers["set-cookie"]), id: staff.id, fullName: staff.fullName };
    };

    const s1 = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    staff1Cookie = s1.cookie;
    staff1Id = s1.id;
    staff1Name = s1.fullName;

    const mgr = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    managerCookie = mgr.cookie;
    managerId = mgr.id;

    const dev = await loginStaff(DEV_EMAIL, DEV_PASS);
    devCookie = dev.cookie;
    devId = dev.id;

    const cust = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(cust.statusCode).toBe(200);
    customerCookie = cust.cookie;

    const bRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    budiId = bRes.rows[0]!.id;
  });

  afterAll(async () => {
    try {
      for (const code of createdTicketCodes) {
        await migrator.query("DELETE FROM commerce.notifications WHERE link_path LIKE $1", [`%${code}%`]);
      }
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "UPDATE commerce.support_tickets SET linked_return_id = NULL, reopened_from_return_id = NULL WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
      if (createdReturnIds.length > 0) {
        await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])", [createdReturnIds]);
      }
      if (createdTicketIds.length > 0) {
        await migrator.query("DELETE FROM commerce.support_ticket_status_history WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [createdTicketIds]);
      }
      if (createdOrderIds.length > 0) {
        await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [createdOrderIds]);
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [createdOrderIds]);
      }
    } finally {
      await opsCtx?.close();
      await custCtx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  async function seedDeliveredOrder(suffix: string) {
    const orderId = `ord_w9_${suffix}_${generateNonSequentialId(16)}`;
    const token = `tok_w9_${suffix}_${generateNonSequentialId(16)}`;
    const lookupCode = `W9${suffix}`.slice(0, 10);
    const itemId = `oi_w9_${suffix}_${generateNonSequentialId(16)}`;

    const pvRes = await migrator.query<{
      product_id: string;
      variant_id: string;
      product_name: string;
      brand: string;
      origin: string;
      gender: string;
      colorway: string;
      size_eu: string;
      price_idr: number;
    }>(
      `SELECT p.id AS product_id, v.id AS variant_id, p.name AS product_name,
              p.brand, p.brand_origin AS origin, p.gender, v.colorway,
              v.size_eu::text, v.price_idr
       FROM commerce.products p
       JOIN commerce.product_variants v ON v.product_id = p.id
       WHERE p.archived_at IS NULL
       LIMIT 1`
    );
    const pv = pvRes.rows[0]!;

    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at, delivered_at,
         merchandise_subtotal_idr, discount_amount_idr, net_merchandise_idr,
         shipping_fee_idr, service_charge_type_snapshot, service_charge_value_snapshot,
         service_charge_amount_idr, tax_mode_snapshot, tax_rate_percent_snapshot,
         tax_amount_idr, total_payment_idr, courier_name_snapshot, courier_tier_snapshot,
         shipping_province, shipping_snapshot_enc, idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'delivered','va_bca','paid',
         $5, NOW() + INTERVAL '30 minutes', NOW() - INTERVAL '3 days', NOW() - INTERVAL '1 day',
         $6,0,$6,
         20000,'flat_idr',5000,
         5000,'exclusive',11,
         0,$6::bigint + 25000,'JNE','REG',
         'DKI Jakarta','enc_placeholder',$7
       )`,
      [
        orderId,
        token,
        lookupCode,
        budiId,
        `REF-${lookupCode}`,
        pv.price_idr,
        `idem_w9_${generateNonSequentialId(16)}`,
      ]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot,
         brand_snapshot, brand_origin_snapshot, gender_snapshot,
         colorway_snapshot, size_eu_snapshot, unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,'')`,
      [
        itemId,
        orderId,
        pv.product_id,
        pv.variant_id,
        pv.product_name,
        pv.brand,
        pv.origin,
        pv.gender,
        pv.colorway,
        Number(pv.size_eu),
        pv.price_idr,
      ]
    );
    createdOrderIds.push(orderId);
    return { orderId, token, lookupCode, itemId };
  }

  async function createCustomerTicketWithWebp(orderId: string | undefined, subject: string) {
    const pngBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 40, b: 40 } },
    })
      .png()
      .toBuffer();

    const boundary = `----AUSW9${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const parts: Buffer[] = [];
    const addField = (name: string, val: string) => {
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${val}\r\n`
        )
      );
    };
    addField("category", "product_defect");
    addField("subject", subject);
    addField(
      "message",
      "Outsole defect observed immediately upon unboxing; attaching complaint evidence image."
    );
    if (orderId) addField("orderId", orderId);
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="evidence"; filename="defect.png"\r\nContent-Type: image/png\r\n\r\n`
      )
    );
    parts.push(pngBuf);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

    const res = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: {
        cookie: customerCookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat(parts),
    });
    expect(res.statusCode).toBe(201);
    const data = res.json<{
      id: string;
      ticketCode: string;
      priority: string;
      attachments: Array<{ id: string; mimeType: string }>;
    }>();
    createdTicketIds.push(data.id);
    createdTicketCodes.push(data.ticketCode);
    return data;
  }

  it("applies migration 026 2x idempotently (count:26) with priority default 'none' and return evidence columns", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(26);
    expect(second.length).toBe(first.length);
    expect(second).toContain("026_v1100_ticket_none_priority_lock_and_return_evidence.sql");

    const colCheck = await migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'commerce' AND table_name = 'support_tickets'
         AND column_name IN ('priority_locked', 'reopened_from_return_id')`
    );
    expect(colCheck.rows.map((r) => r.column_name).sort()).toEqual([
      "priority_locked",
      "reopened_from_return_id",
    ]);

    const retCols = await migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'commerce' AND table_name = 'return_exchange_requests'
         AND column_name IN (
           'review_started_at', 'review_started_by_staff_id', 'evidence_verdict',
           'evidence_verdict_notes', 'evidence_verified_at', 'claimed_evidence_attachment_ids'
         )`
    );
    expect(retCols.rows.length).toBe(6);
  });

  it("FR-1100-32: defaults incoming customer ticket to priority 'none', locks exclusive owner (409 TICKET_ALREADY_ASSIGNED), enforces owner-only priority edits, and filters by assigneeQuery", async () => {
    const tkt = await createCustomerTicketWithWebp(undefined, "W9 Priority None & Owner Lock");
    expect(tkt.priority).toBe("none");

    // Unassigned priority edit rejected -> 409 TICKET_UNASSIGNED
    const unassRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "high" },
    });
    expect(unassRes.statusCode).toBe(409);
    expect(unassRes.json<{ error: string }>().error).toBe("TICKET_UNASSIGNED");

    // staff1 claims ticket atomically
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json<{ assigneeStaffId: string }>().assigneeStaffId).toBe(staff1Id);

    // Admin Manager takeover via /take rejected -> 409 TICKET_ALREADY_ASSIGNED
    const mgrTake = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    expect(mgrTake.statusCode).toBe(409);
    expect(mgrTake.json<{ error: string }>().error).toBe("TICKET_ALREADY_ASSIGNED");

    // Admin Manager reassign via PATCH rejected -> 409 TICKET_ALREADY_ASSIGNED
    const mgrReassign = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}`,
      headers: { cookie: managerCookie },
      payload: { assigneeStaffId: managerId },
    });
    expect(mgrReassign.statusCode).toBe(409);
    expect(mgrReassign.json<{ error: string }>().error).toBe("TICKET_ALREADY_ASSIGNED");

    // Developer takeover/reassign rejected -> 403
    const devReassign = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}`,
      headers: { cookie: devCookie },
      payload: { assigneeStaffId: devId },
    });
    expect(devReassign.statusCode).toBe(403);

    // Non-owner priority edit rejected -> 403 TICKET_NOT_OWNER
    const nonOwnerPrio = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/priority`,
      headers: { cookie: managerCookie },
      payload: { priority: "urgent" },
    });
    expect(nonOwnerPrio.statusCode).toBe(403);
    expect(nonOwnerPrio.json<{ error: string }>().error).toBe("TICKET_NOT_OWNER");

    // Owner updates priority to 'high' -> 200
    const ownerPrio = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "high" },
    });
    expect(ownerPrio.statusCode).toBe(200);
    expect(ownerPrio.json<{ priority: string }>().priority).toBe("high");

    // Filter by assigneeQuery matches staff1's display name
    const filterRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets?assigneeQuery=${encodeURIComponent(staff1Name)}&priority=high`,
      headers: { cookie: managerCookie },
    });
    expect(filterRes.statusCode).toBe(200);
    const matchedCodes = filterRes
      .json<{ tickets: Array<{ ticketCode: string }> }>()
      .tickets.map((t) => t.ticketCode);
    expect(matchedCodes).toContain(tkt.ticketCode);
  });

  it("FR-1100-31: carries over claimed .webp evidence to Return, locks checklist until Start Review, blocks direct reopen, and executes Option 3A sole Urgent re-open on invalid proof", async () => {
    const order = await seedDeliveredOrder("EV1");
    const tkt = await createCustomerTicketWithWebp(order.orderId, "W9 Return Evidence Carryover");
    expect(tkt.attachments.length).toBe(1);
    expect(tkt.attachments[0]!.mimeType).toBe("image/webp");

    // staff1 claims ticket and escalates to Return carrying over all ticket evidence
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);

    const escRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: {
        requestType: "refund",
        claimedAttachmentIds: [tkt.attachments[0]!.id],
      },
    });
    expect(escRes.statusCode).toBe(201);
    const ret = escRes.json<{ returnRequest: { id: string; returnCode: string } }>().returnRequest;
    createdReturnIds.push(ret.id);
    createdReturnCodes.push(ret.returnCode);

    // Return detail carries over claimed .webp attachment served via authenticated proxy with nosniff
    const retDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${ret.returnCode}`,
      headers: { cookie: staff1Cookie },
    });
    expect(retDetail.statusCode).toBe(200);
    const retData = retDetail.json<{
      returnRequest: {
        reviewStartedAt: string | null;
        evidenceAttachments: Array<{ id: string; url: string }>;
      };
    }>().returnRequest;
    expect(retData.reviewStartedAt).toBeNull();
    expect(retData.evidenceAttachments.length).toBe(1);

    const unauthImg = await opsCtx.app.inject({
      method: "GET",
      url: retData.evidenceAttachments[0]!.url,
    });
    expect(unauthImg.statusCode).toBe(401);

    const authImg = await opsCtx.app.inject({
      method: "GET",
      url: retData.evidenceAttachments[0]!.url,
      headers: { cookie: staff1Cookie },
    });
    expect(authImg.statusCode).toBe(200);
    expect(authImg.headers["content-type"]).toBe("image/webp");
    expect(authImg.headers["x-content-type-options"]).toBe("nosniff");

    // Submitting checklist/verdict BEFORE Start Review -> 409 RETURN_REVIEW_NOT_STARTED
    const prematureVerify = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
      payload: {
        verdict: "invalid",
        notes: "Blurry photo",
        checklist: { photos_verified: false },
      },
    });
    expect(prematureVerify.statusCode).toBe(409);
    expect(prematureVerify.json<{ error: string }>().error).toBe("RETURN_REVIEW_NOT_STARTED");

    // Close ticket directly, then prove direct manual reopen outside Return flow returns 409
    const resolveRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/status`,
      headers: { cookie: staff1Cookie },
      payload: { status: "resolved" },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json<{ status: string }>().status).toBe("closed");

    const manualReopen = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/status`,
      headers: { cookie: staff1Cookie },
      payload: { status: "in_progress" },
    });
    expect(manualReopen.statusCode).toBe(409);
    expect(manualReopen.json<{ error: string }>().error).toBe("TICKET_REOPEN_RETURN_ONLY");

    // Double-confirmed Start Review unlocks evidence verification
    const startRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: { typedConfirmationToken: "START REVIEW" },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json<{ returnRequest: { reviewStartedAt: string | null } }>().returnRequest.reviewStartedAt).toBeTruthy();

    // Option 3A: Mark proof INVALID -> atomically re-opens ticket with permanently locked Urgent priority
    const invalidRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
      payload: {
        verdict: "invalid",
        notes: "Defect area is out of focus; please attach a clear photo of the sole seam.",
        checklist: { photos_verified: false },
      },
    });
    expect(invalidRes.statusCode).toBe(200);
    const reopened = invalidRes.json<{
      reopenedTicket: { ticketCode: string; status: string; priority: string; priorityLocked: boolean } | null;
    }>().reopenedTicket;
    expect(reopened).toEqual({
      ticketCode: tkt.ticketCode,
      status: "in_progress",
      priority: "urgent",
      priorityLocked: true,
    });

    // Verify customer received system message + status history + audit logs for both scopes
    const custDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${tkt.ticketCode}`,
      headers: { cookie: customerCookie },
    });
    expect(custDetail.statusCode).toBe(200);
    expect(custDetail.json<{ ticket: { status: string } }>().ticket.status).toBe("in_progress");
    const custMsgs = custDetail.json<{ ticket: { messages: Array<{ body: string }> } }>().ticket.messages;
    expect(custMsgs.some((m) => m.body.includes("requires valid re-submission"))).toBe(true);

    const histRows = await migrator.query<{ to_status: string; note: string }>(
      "SELECT to_status, note FROM commerce.support_ticket_status_history WHERE ticket_id = $1 ORDER BY created_at DESC LIMIT 1",
      [tkt.id]
    );
    expect(histRows.rows[0]?.note).toContain("Re-opened (Urgent");

    const audRows = await migrator.query<{ event_type: string }>(
      "SELECT event_type FROM ops.audit_logs WHERE target_id = ANY($1::text[])",
      [[ret.returnCode, tkt.ticketCode]]
    );
    const audTypes = audRows.rows.map((r) => r.event_type);
    expect(audTypes).toContain("RETURN_EVIDENCE_VERIFIED_INVALID");
    expect(audTypes).toContain("SUPPORT_TICKET_REOPENED_FROM_RETURN");

    // Subsequent priority change even by OWNER returns 409 PRIORITY_LOCKED
    const lockedPrio = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/priority`,
      headers: { cookie: staff1Cookie },
      payload: { priority: "normal" },
    });
    expect(lockedPrio.statusCode).toBe(409);
    expect(lockedPrio.json<{ error: string }>().error).toBe("PRIORITY_LOCKED");

    // Cannot approve return while evidence verdict is invalid
    const blockedApprove = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${ret.returnCode}`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": ret.returnCode },
      payload: { status: "done_review" },
    });
    expect(blockedApprove.statusCode).toBe(409);
    expect(blockedApprove.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_INVALID");

    // Valid verdict succeeds without reopening another ticket
    const validRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY VALID" },
      payload: {
        verdict: "valid",
        notes: "Customer re-submitted clear proof.",
        checklist: {
          box_intact: true,
          tags_attached: true,
          unworn_condition: true,
          photos_verified: true,
          sku_size_matched: true,
        },
      },
    });
    expect(validRes.statusCode).toBe(200);
    expect(validRes.json<{ reopenedTicket: unknown }>().reopenedTicket).toBeNull();
  });
});
