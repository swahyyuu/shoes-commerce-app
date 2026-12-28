import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
  generateNonSequentialId,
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

describe("v1.7.0 Wave 3: tickets ownership & escalation, ticket-driven returns/exchanges (4A), chat focus & audit", () => {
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
  let customerId = "";
  let sampleProductId = "";
  let sampleVariantId = "";
  let exchangeVariantId = "";

  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdThreadIds: string[] = [];
  const createdAuditTargetIds: string[] = [];

  async function seedDeliveredOrder(suffix: string): Promise<{ id: string; token: string; lookupCode: string; itemId: string }> {
    const id = `ord_w3_${generateNonSequentialId(16)}`;
    const token = `otk_w3_${generateNonSequentialId(16)}`;
    const lookupCode = `W3X-${suffix.toUpperCase().slice(0, 6).padEnd(6, "0")}`;
    const itemId = `oit_w3_${generateNonSequentialId(16)}`;
    const enc = encryptPii(
      JSON.stringify({
        name: "Budi Hartono",
        email: CUSTOMER_EMAIL,
        phone: "+6281234564821",
        address: "Jl. Senopati 10",
        city: "Jakarta Selatan",
        province: "DKI Jakarta",
        postalCode: "12190",
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at, delivered_at,
         merchandise_subtotal_idr, discount_amount_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, shipping_province, shipping_snapshot_enc,
         idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'delivered','qris','paid',
         'REF-W3',NOW() + INTERVAL '30 min',NOW() - INTERVAL '2 days',NOW() - INTERVAL '1 day',
         1000000,0,1000000,25000,'flat_idr',2500,2500,'exclusive',11,110000,1137500,
         'JNE','REG','DKI Jakarta',$5,$6
       )`,
      [id, token, lookupCode, customerId, enc, `idem_w3_${generateNonSequentialId(16)}`]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,'Wave 3 Test Shoe','Nike','imported','men','White',42,1000000,1,'')`,
      [itemId, id, sampleProductId, sampleVariantId]
    );
    createdOrderIds.push(id);
    createdAuditTargetIds.push(lookupCode);
    return { id, token, lookupCode, itemId };
  }

  async function seedTicket(opts: {
    category: string;
    orderId?: string | null;
    orderLookupCode?: string | null;
    subject: string;
  }): Promise<{ id: string; ticketCode: string }> {
    const id = `tkt_w3_${generateNonSequentialId(16)}`;
    const ticketCode = `TKT-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "W")}`;
    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, order_id, order_lookup_code, subject, message, status, priority
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Wave 3 test ticket message body','open','normal')`,
      [id, ticketCode, customerId, opts.category, opts.orderId ?? null, opts.orderLookupCode ?? null, opts.subject]
    );
    createdTicketIds.push(id);
    createdAuditTargetIds.push(ticketCode);
    return { id, ticketCode };
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });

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
    staff1Id = sRows.rows.find((r) => r.email === STAFF1_EMAIL)!.id;
    managerId = sRows.rows.find((r) => r.email === MANAGER_EMAIL)!.id;

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    customerCookie = custLogin.cookie;

    const cRow = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    customerId = cRow.rows[0]!.id;

    const vRows = await migrator.query<{ id: string; product_id: string }>(
      `SELECT pv.id, pv.product_id
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE p.archived_at IS NULL AND pv.stock_available >= 2
       ORDER BY pv.product_id, pv.size_eu ASC
       LIMIT 2`
    );
    sampleProductId = vRows.rows[0]!.product_id;
    sampleVariantId = vRows.rows[0]!.id;
    exchangeVariantId = vRows.rows[1]?.id ?? vRows.rows[0]!.id;
  });

  afterAll(async () => {
    if (createdAuditTargetIds.length > 0) {
      await migrator.query("DELETE FROM ops.audit_logs WHERE target_id = ANY($1::text[])", [createdAuditTargetIds]).catch(() => undefined);
    }
    if (createdThreadIds.length > 0) {
      await migrator.query("DELETE FROM ops.audit_logs WHERE target_id = ANY($1::text[])", [createdThreadIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])", [createdThreadIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])", [createdThreadIds]).catch(() => undefined);
    }
    if (createdTicketIds.length > 0) {
      await migrator.query("UPDATE commerce.support_tickets SET linked_return_id = NULL WHERE id = ANY($1::text[])", [createdTicketIds]).catch(() => undefined);
    }
    if (createdReturnIds.length > 0) {
      await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])", [createdReturnIds]).catch(() => undefined);
    }
    if (createdTicketIds.length > 0) {
      await migrator.query("DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])", [createdTicketIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [createdTicketIds]).catch(() => undefined);
    }
    if (createdOrderIds.length > 0) {
      await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [createdOrderIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [createdOrderIds]).catch(() => undefined);
    }
    await opsCtx?.close();
    await custCtx?.close();
    redis?.disconnect();
    await migrator?.end();
  });

  it("FR-add-10: enforces single-admin ticket ownership, explicit audited reassignment, internal notes privacy & Developer 403", async () => {
    const tkt = await seedTicket({ category: "product_quality", subject: "Sole stitching check" });

    // 0. Unassigned reply is locked (v1.8.0 FR-180-09)
    const unassigned = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Replying before claim should fail." },
    });
    expect(unassigned.statusCode).toBe(409);

    // 1. staff1 claims via Take Support Ticket, then replies
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json().status).toBe("in_progress");

    const firstReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Hi, I am reviewing your stitching issue now." },
    });
    expect(firstReply.statusCode).toBe(201);

    // 2. Different admin (manager) is blocked with 409 TICKET_OWNED_BY_OTHER_ADMIN
    const blockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Trying to hijack reply" },
    });
    expect(blockedReply.statusCode).toBe(409);
    expect(blockedReply.json().error).toBe("TICKET_OWNED_BY_OTHER_ADMIN");

    const blockedStatus = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}/status`,
      headers: { cookie: managerCookie },
      payload: { status: "resolved" },
    });
    expect(blockedStatus.statusCode).toBe(409);

    // 3. Developer stays strictly read-only -> 403
    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: devCookie },
      payload: { body: "Dev cannot reply" },
    });
    expect(devReply.statusCode).toBe(403);

    // 4. staff1 adds staff-only internal note -> hidden from customer!
    const noteRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "INTERNAL-QA-SECRET-NOTE", isInternal: true },
    });
    expect(noteRes.statusCode).toBe(201);
    expect(noteRes.json().message.isInternal).toBe(true);

    const custDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${tkt.ticketCode}`,
      headers: { cookie: customerCookie },
    });
    expect(custDetail.statusCode).toBe(200);
    const custBodies = (custDetail.json().ticket.messages as Array<{ body: string }>).map((m) => m.body);
    expect(custBodies).not.toContain("INTERNAL-QA-SECRET-NOTE");

    // 5. Explicit reassignment logs SUPPORT_TICKET_REASSIGNED and unlocks manager
    const reassign = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tkt.ticketCode}`,
      headers: { cookie: staff1Cookie },
      payload: { assigneeStaffId: managerId },
    });
    expect(reassign.statusCode).toBe(200);

    const mgrReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Manager taking over now." },
    });
    expect(mgrReply.statusCode).toBe(201);

    const auditCheck = await migrator.query(
      "SELECT 1 FROM ops.audit_logs WHERE target_id = $1 AND event_type = 'SUPPORT_TICKET_REASSIGNED' LIMIT 1",
      [tkt.ticketCode]
    );
    expect(auditCheck.rowCount).toBe(1);
  });

  it("FR-add-10 & FR-add-11: blocks manual POST /api/ops/returns bypass & runs ticket-driven Refund lifecycle to unified order timeline", async () => {
    const order = await seedDeliveredOrder("REF001");

    // Manual admin return bypass must be blocked
    const manualBypass = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/returns",
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": order.lookupCode },
      payload: {
        orderLookupCode: order.lookupCode,
        requestType: "refund",
        reason: "Trying to bypass support ticket gate",
      },
    });
    expect(manualBypass.statusCode).toBe(403);
    expect(manualBypass.json().error).toBe("TICKET_REQUIRED");

    // Non-escalatable ticket category rejected
    const acctTkt = await seedTicket({ category: "account", subject: "Password reset help" });
    const badEsc = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${acctTkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "refund" },
    });
    expect(badEsc.statusCode).toBe(422);

    // Defect ticket escalates to Return (pending_review)
    const defTkt = await seedTicket({
      category: "product_quality",
      orderId: order.id,
      orderLookupCode: order.lookupCode,
      subject: "Defective glue seam on left shoe",
    });
    const escRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${defTkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "refund", reason: "Verified manufacturing defect" },
    });
    expect(escRes.statusCode).toBe(201);
    const { id: retId, returnCode } = escRes.json().returnRequest as { id: string; returnCode: string };
    createdReturnIds.push(retId);
    createdAuditTargetIds.push(returnCode);
    expect(returnCode).toMatch(/^RET-[A-Z0-9]{6}$/);

    // Duplicate escalation rejected 409
    const dupEsc = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${defTkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "refund" },
    });
    expect(dupEsc.statusCode).toBe(409);

    // Review detail page endpoint returns order + ticket + checklist
    const detailRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${returnCode}`,
      headers: { cookie: staff1Cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().returnRequest.sourceTicketCode).toBe(defTkt.ticketCode);

    const step = async (status: string, extra: Record<string, unknown> = {}) =>
      opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${returnCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": returnCode },
        payload: { status, ...extra },
      });

    // Forward-only refund lifecycle: pending_review -> reviewing -> done_review -> packing -> shipping -> refunded
    expect((await step("done_review")).statusCode).toBe(422); // skip blocked
    expect(
      (
        await step("reviewing", {
          reviewNotes: "Received pair for QC inspection",
          evidenceChecklist: { box_intact: true, tags_attached: true, photos_verified: true },
        })
      ).statusCode
    ).toBe(200);
    expect((await step("done_review")).statusCode).toBe(200);
    expect((await step("pending_review")).statusCode).toBe(422); // backward blocked
    expect((await step("packing")).statusCode).toBe(200);
    expect((await step("shipping", { replacementAwb: "JNERET123456" })).statusCode).toBe(200);
    expect((await step("delivered")).statusCode).toBe(422); // refund must end at refunded, not delivered
    expect((await step("exchanged")).statusCode).toBe(422); // legacy exchanged rejected
    const doneRes = await step("refunded");
    expect(doneRes.statusCode).toBe(200);

    // Parent order synced to refunded & unified timeline includes return events
    const ordRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${order.token}?revealContact=false`,
      headers: { cookie: staff1Cookie },
    });
    expect(ordRes.statusCode).toBe(200);
    expect(ordRes.json().order.status).toBe("refunded");
    const timelineLabels = (ordRes.json().order.timeline as Array<{ label: string }>).map((t) => t.label).join(" | ");
    expect(timelineLabels).toContain(returnCode);
  });

  it("FR-add-11 / FR-180-06 (5A+): Size Exchange ticket terminates at Delivered & keeps request_type='size_exchange'", async () => {
    const order = await seedDeliveredOrder("EXC002");
    const szTkt = await seedTicket({
      category: "sizing",
      orderId: order.id,
      orderLookupCode: order.lookupCode,
      subject: "Need size exchange EU 42 to EU 43",
    });
    const escRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${szTkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "size_exchange", requestedVariantId: exchangeVariantId },
    });
    expect(escRes.statusCode).toBe(201);
    const { id: retId, returnCode } = escRes.json().returnRequest as { id: string; returnCode: string };
    createdReturnIds.push(retId);
    createdAuditTargetIds.push(returnCode);

    const step = (status: string) =>
      opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${returnCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": returnCode },
        payload: { status },
      });

    expect((await step("reviewing")).statusCode).toBe(200);
    expect((await step("done_review")).statusCode).toBe(200);
    expect((await step("packing")).statusCode).toBe(200);
    expect((await step("shipping")).statusCode).toBe(200);
    expect((await step("refunded")).statusCode).toBe(422); // exchange must end at delivered
    expect((await step("exchanged")).statusCode).toBe(422); // exchanged removed
    expect((await step("delivered")).statusCode).toBe(200);

    const ordCheck = await migrator.query<{ status: string }>(
      "SELECT status FROM commerce.orders WHERE id = $1",
      [order.id]
    );
    expect(ordCheck.rows[0]?.status).toBe("delivered");
  });

  it("FR-add-12: Customer Chats unanswered flag, Focus Mode, WebP product card & paginated Chat Audit (Basic Admin 403)", async () => {
    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: customerCookie },
      payload: {
        topic: "product_inquiry",
        productId: sampleProductId,
        body: "Is this sneaker true to size?",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const threadId = createRes.json().thread.id as string;
    createdThreadIds.push(threadId);
    createdAuditTargetIds.push(threadId);

    // Appears as Unanswered with WebP product image metadata
    const listBefore = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?tab=unanswered",
      headers: { cookie: staff1Cookie },
    });
    expect(listBefore.statusCode).toBe(200);
    const found = (listBefore.json().threads as Array<Record<string, unknown>>).find((t) => t.id === threadId);
    expect(found).toBeTruthy();
    expect(found?.isUnanswered).toBe(true);
    expect(found?.productName).toBeTruthy();

    // Developer cannot enable Focus Mode -> 403
    const devFocus = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: devCookie },
      payload: { focusMode: true },
    });
    expect(devFocus.statusCode).toBe(403);

    // staff1 enables Focus Mode -> appears in ?tab=focus
    const focusRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: staff1Cookie },
      payload: { focusMode: true },
    });
    expect(focusRes.statusCode).toBe(200);
    expect(focusRes.json().thread.focus_staff_id).toBe(staff1Id);

    // staff1 replies -> clears isUnanswered
    const replyRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Yes, true to EU sizing!" },
    });
    expect(replyRes.statusCode).toBe(201);

    const afterDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/chats/${threadId}`,
      headers: { cookie: staff1Cookie },
    });
    expect(afterDetail.statusCode).toBe(200);
    expect(afterDetail.json().thread.isUnanswered).toBe(false);

    // Basic Admin & Admin Manager blocked from Chat Audit -> 403 (FR-1100-30)
    for (const deniedCookie of [staff1Cookie, managerCookie]) {
      const deniedAudit = await opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/audit/chats",
        headers: { cookie: deniedCookie },
      });
      expect(deniedAudit.statusCode).toBe(403);
    }

    // Developer reads paginated Chat Audit with actorName & CHAT_FOCUSED / CHAT_REPLIED
    const devAudit = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/audit/chats?q=${encodeURIComponent(threadId)}&page=1&limit=10`,
      headers: { cookie: devCookie },
    });
    expect(devAudit.statusCode).toBe(200);
    expect(typeof devAudit.json().total).toBe("number");
    const events = (devAudit.json().entries as Array<{ eventType: string; actorName: string | null }>).map((e) => e.eventType);
    expect(events).toContain("CHAT_FOCUSED");
    expect(events).toContain("CHAT_REPLIED");
    expect((devAudit.json().entries as Array<{ actorName: string | null }>)[0]?.actorName).toBeTruthy();
  });
});
