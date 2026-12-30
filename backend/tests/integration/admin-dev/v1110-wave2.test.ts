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

describe("v1.11.0 Wave 2: Migration 028, Return Unlist & Same-Code Re-List, Post-Valid 409 Lock [2A], Verifier Stamp & Unified Ticket-to-Return Timeline", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let staff1Id = "";
  let staff1Name = "";
  let managerCookie = "";
  let devCookie = "";
  let customerCookie = "";
  let budiId = "";

  const createdTicketIds: string[] = [];
  const createdTicketCodes: string[] = [];
  const createdReturnIds: string[] = [];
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
      return {
        cookie: extractStaffCookie(res.headers["set-cookie"]),
        id: staff.id,
        fullName: staff.fullName,
      };
    };

    const s1 = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    staff1Cookie = s1.cookie;
    staff1Id = s1.id;
    staff1Name = s1.fullName;

    const mgr = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    managerCookie = mgr.cookie;

    const dev = await loginStaff(DEV_EMAIL, DEV_PASS);
    devCookie = dev.cookie;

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
        await migrator.query("DELETE FROM commerce.notifications WHERE link_path LIKE $1", [
          `%${code}%`,
        ]);
      }
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "UPDATE commerce.support_tickets SET linked_return_id = NULL, reopened_from_return_id = NULL WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
      if (createdOrderIds.length > 0) {
        await migrator.query(
          "UPDATE commerce.orders SET source_return_request_id = NULL WHERE id = ANY($1::text[])",
          [createdOrderIds]
        );
      }
      if (createdReturnIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.return_status_history WHERE return_request_id = ANY($1::text[])",
          [createdReturnIds]
        );
        await migrator.query(
          "DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])",
          [createdReturnIds]
        );
      }
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.support_ticket_status_history WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = ANY($1::text[])",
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
      if (createdOrderIds.length > 0) {
        await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [
          createdOrderIds,
        ]);
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
          createdOrderIds,
        ]);
      }
      await resetRedisAuthKeys(redis);
    } finally {
      await opsCtx?.close();
      await custCtx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  async function seedDeliveredOrder(suffix: string) {
    const orderId = `ord_w11w2_${suffix}_${generateNonSequentialId(16)}`;
    const token = `tok_w11w2_${suffix}_${generateNonSequentialId(16)}`;
    const lookupCode = `W2${suffix}`.slice(0, 10).toUpperCase();
    const itemId = `oi_w11w2_${suffix}_${generateNonSequentialId(16)}`;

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
        `idem_w11w2_${generateNonSequentialId(16)}`,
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

  async function createCustomerTicketWithWebp(orderId: string, subject: string) {
    const pngBuf = await sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 220, g: 100, b: 60 } },
    })
      .png()
      .toBuffer();

    const boundary = `----AUSW11W2${Date.now()}${Math.floor(Math.random() * 1000)}`;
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
    addField("message", "Attaching complaint proof image for return review lifecycle verification.");
    addField("orderId", orderId);
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="evidence"; filename="proof.png"\r\nContent-Type: image/png\r\n\r\n`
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
      attachments: Array<{ id: string }>;
    }>();
    createdTicketIds.push(data.id);
    createdTicketCodes.push(data.ticketCode);
    return data;
  }

  it("applies migration 028 2x idempotently (count:28) with listed_in_returns_queue, evidence_verified_by_staff_id, and return_status_history table", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(28);
    expect(second.length).toBe(first.length);
    expect(second).toContain("028_v1110_return_relist_and_verifier_stamp.sql");

    const cols = await migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'commerce' AND table_name = 'return_exchange_requests'
         AND column_name IN ('listed_in_returns_queue', 'evidence_verified_by_staff_id')`
    );
    expect(cols.rows.map((r) => r.column_name).sort()).toEqual([
      "evidence_verified_by_staff_id",
      "listed_in_returns_queue",
    ]);

    const tbl = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM information_schema.tables
       WHERE table_schema = 'commerce' AND table_name = 'return_status_history'`
    );
    expect(tbl.rows[0]?.count).toBe(1);
  });

  it("FR-1110-02 (#4): unlists invalid-evidence return from active queue while preserving direct detail, and re-lists exact same RET-... code on re-escalation with blank checklist and auto-closed ticket", async () => {
    const ord = await seedDeliveredOrder("RELIST1");
    const tkt = await createCustomerTicketWithWebp(ord.orderId, "W11W2 Unlist and Same-Code Relist");

    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);

    const esc1 = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: {
        requestType: "refund",
        claimedAttachmentIds: [tkt.attachments[0]!.id],
      },
    });
    expect(esc1.statusCode).toBe(201);
    const ret1 = esc1.json<{ returnRequest: { id: string; returnCode: string } }>().returnRequest;
    createdReturnIds.push(ret1.id);

    // Start review & mark proof invalid -> unlisted from GET /api/ops/returns
    const start1 = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret1.returnCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: { typedConfirmationToken: "START REVIEW" },
    });
    expect(start1.statusCode).toBe(200);

    const invRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret1.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
      payload: {
        verdict: "invalid",
        notes: "Photo is too dark; please upload clear natural-light photo.",
        checklist: { photos_verified: false },
      },
    });
    expect(invRes.statusCode).toBe(200);
    expect(invRes.json<{ returnRequest: { listedInReturnsQueue: boolean } }>().returnRequest.listedInReturnsQueue).toBe(false);
    expect(invRes.json<{ reopenedTicket: { priority: string; priorityLocked: boolean } }>().reopenedTicket).toMatchObject({
      priority: "urgent",
      priorityLocked: true,
    });

    // Excluded from active list & KPI counts
    const listAfterInvalid = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns?q=${encodeURIComponent(ret1.returnCode)}`,
      headers: { cookie: staff1Cookie },
    });
    expect(listAfterInvalid.statusCode).toBe(200);
    expect(listAfterInvalid.json<{ returns: unknown[]; total: number }>().total).toBe(0);

    // Preserved via direct GET /api/ops/returns/:returnId
    const directUnlisted = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${ret1.returnCode}`,
      headers: { cookie: staff1Cookie },
    });
    expect(directUnlisted.statusCode).toBe(200);
    expect(directUnlisted.json<{ returnRequest: { listedInReturnsQueue: boolean; returnCode: string } }>().returnRequest).toMatchObject({
      returnCode: ret1.returnCode,
      listedInReturnsQueue: false,
    });

    // Ticket detail exposes linkedReturnListed=false & canEscalateToReturn=true
    const tktDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${tkt.ticketCode}`,
      headers: { cookie: staff1Cookie },
    });
    expect(tktDetail.statusCode).toBe(200);
    expect(tktDetail.json<{ ticket: { linkedReturnListed: boolean; canEscalateToReturn: boolean } }>().ticket).toMatchObject({
      linkedReturnListed: false,
      canEscalateToReturn: true,
    });

    // Re-escalate ticket -> re-lists EXACT SAME RET-... code (no duplicate row!), blank checklist, auto-closes ticket
    const esc2 = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: {
        requestType: "refund",
        claimedAttachmentIds: [tkt.attachments[0]!.id],
      },
    });
    expect(esc2.statusCode).toBe(200);
    const esc2Json = esc2.json<{
      relisted: boolean;
      ticketStatus: string;
      returnRequest: { id: string; returnCode: string; status: string; listedInReturnsQueue: boolean };
    }>();
    expect(esc2Json.relisted).toBe(true);
    expect(esc2Json.ticketStatus).toBe("closed");
    expect(esc2Json.returnRequest.id).toBe(ret1.id);
    expect(esc2Json.returnRequest.returnCode).toBe(ret1.returnCode);
    expect(esc2Json.returnRequest.status).toBe("pending_review");
    expect(esc2Json.returnRequest.listedInReturnsQueue).toBe(true);

    // No duplicate row created in DB
    const rowCountRes = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.return_exchange_requests WHERE source_ticket_id = $1",
      [tkt.id]
    );
    expect(rowCountRes.rows[0]?.count).toBe(1);

    // Active list shows it again with blank checklist & null reviewStartedAt
    const listAfterRelist = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns?q=${encodeURIComponent(ret1.returnCode)}`,
      headers: { cookie: staff1Cookie },
    });
    expect(listAfterRelist.json<{ total: number }>().total).toBe(1);

    const directRelisted = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${ret1.returnCode}`,
      headers: { cookie: staff1Cookie },
    });
    const relistedData = directRelisted.json<{
      returnRequest: {
        reviewStartedAt: string | null;
        evidenceVerdict: string | null;
        evidenceChecklist: Record<string, boolean>;
        evidenceVerifiedByStaffId: string | null;
        historyTimeline: Array<{ source: string; eventType: string }>;
      };
    }>().returnRequest;
    expect(relistedData.reviewStartedAt).toBeNull();
    expect(relistedData.evidenceVerdict).toBeNull();
    expect(relistedData.evidenceChecklist).toEqual({});
    expect(relistedData.evidenceVerifiedByStaffId).toBeNull();
    expect(relistedData.historyTimeline.some((h) => h.eventType === "evidence_invalid_reopened")).toBe(true);
    expect(relistedData.historyTimeline.some((h) => h.eventType === "relisted_from_ticket")).toBe(true);
  });

  it("FR-1110-03 & BUG-1110-04 (#5, #7): persists verifier staff stamp, enforces permanent 409 RETURN_EVIDENCE_LOCKED [2A], keeps fulfillment active, and serves unified Ticket-to-Return timeline to all staff roles without exposing ops.audit_logs", async () => {
    const ord = await seedDeliveredOrder("LOCK2A");
    const tkt = await createCustomerTicketWithWebp(ord.orderId, "W11W2 Post-Valid Lock & Stamp");

    await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });

    const escRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "size_exchange" },
    });
    expect(escRes.statusCode).toBe(201);
    const ret = escRes.json<{ returnRequest: { id: string; returnCode: string } }>().returnRequest;
    createdReturnIds.push(ret.id);

    await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: { typedConfirmationToken: "START REVIEW" },
    });

    const allChecked = {
      box_intact: true,
      tags_attached: true,
      unworn_condition: true,
      photos_verified: true,
      sku_size_matched: true,
    };
    const validRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY VALID" },
      payload: { checklist: allChecked, verdict: "valid", notes: "Authentic & unworn verified." },
    });
    expect(validRes.statusCode).toBe(200);
    expect(validRes.json<{
      returnRequest: {
        status: string;
        evidenceVerifiedByStaffId: string;
        evidenceVerifiedByName: string;
        evidenceVerifiedByRole: string;
        evidenceVerifiedAt: string;
      };
    }>().returnRequest).toMatchObject({
      status: "done_review",
      evidenceVerifiedByStaffId: staff1Id,
      evidenceVerifiedByName: staff1Name,
      evidenceVerifiedByRole: "Basic Admin",
    });

    // Hard server-side 409 lock on repeat start-review, verify-evidence, and checklist PATCH
    const repeatStart = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: { typedConfirmationToken: "START REVIEW" },
    });
    expect(repeatStart.statusCode).toBe(409);
    expect(repeatStart.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");

    const repeatVerify = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
      payload: { checklist: { box_intact: false }, verdict: "invalid", notes: "Attempt overwrite" },
    });
    expect(repeatVerify.statusCode).toBe(409);
    expect(repeatVerify.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");

    const patchChecklist = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${ret.returnCode}`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": ret.returnCode },
      payload: { evidenceChecklist: { ...allChecked, box_intact: false } },
    });
    expect(patchChecklist.statusCode).toBe(409);
    expect(patchChecklist.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");

    // Fulfillment progression remains ALLOWED (2A): packing -> shipping -> delivered (1:1 order sync)
    for (const next of ["packing", "shipping", "delivered"] as const) {
      const stepRes = await opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${ret.returnCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": ret.returnCode },
        payload: { status: next, ...(next === "shipping" ? { replacementAwb: "SCPW11W2LOCK" } : {}) },
      });
      expect(stepRes.statusCode).toBe(200);
    }

    const syncedOrd = await migrator.query<{ status: string; payment_status: string }>(
      "SELECT status, payment_status FROM commerce.orders WHERE id = $1",
      [ord.orderId]
    );
    expect(syncedOrd.rows[0]).toEqual({ status: "delivered", payment_status: "refunded" });

    // All 3 staff roles can read unified Ticket-to-Return timeline with zero staff email leak
    for (const cookie of [staff1Cookie, managerCookie, devCookie]) {
      const detailRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/returns/${ret.returnCode}`,
        headers: { cookie },
      });
      expect(detailRes.statusCode).toBe(200);
      const bodyStr = detailRes.body;
      expect(bodyStr).not.toContain(STAFF1_EMAIL);

      const retData = detailRes.json<{
        returnRequest: {
          evidenceVerifiedByName: string;
          evidenceVerifiedByRole: string;
          evidenceVerifiedAt: string;
          historyTimeline: Array<{ source: "ticket" | "return"; eventType: string }>;
        };
      }>().returnRequest;
      expect(retData.evidenceVerifiedByName).toBe(staff1Name);
      expect(retData.evidenceVerifiedByRole).toBe("Basic Admin");
      expect(retData.evidenceVerifiedAt).toBeTruthy();

      const sources = new Set(retData.historyTimeline.map((h) => h.source));
      expect(sources.has("ticket")).toBe(true);
      expect(sources.has("return")).toBe(true);

      const events = retData.historyTimeline.map((h) => h.eventType);
      expect(events).toContain("created");
      expect(events).toContain("review_started");
      expect(events).toContain("evidence_valid_locked");
      expect(events).toContain("moved_to_packing");
      expect(events).toContain("shipped");
      expect(events).toContain("delivered");
    }
  });

  it("FR-1110-07 (V1110-W4, Decision 1A): rejects start-review, verify-evidence, and checklist PATCH with HTTP 409 RETURN_EVIDENCE_LOCKED across all post-review statuses even if evidence_verdict is NULL", async () => {
    const ord = await seedDeliveredOrder("W4LOCK");
    const tkt = await createCustomerTicketWithWebp(ord.orderId, "W11W4 Post-Review Status Lock Parity");

    await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/take`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": tkt.ticketCode },
    });
    const escRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tkt.ticketCode}/escalate-return`,
      headers: { cookie: staff1Cookie },
      payload: { requestType: "refund" },
    });
    expect(escRes.statusCode).toBe(201);
    const ret = escRes.json<{ returnRequest: { id: string; returnCode: string } }>().returnRequest;
    createdReturnIds.push(ret.id);

    const postReviewStatuses = [
      "done_review",
      "packing",
      "shipping",
      "delivered",
      "refunded",
    ] as const;

    for (const status of postReviewStatuses) {
      await migrator.query(
        `UPDATE commerce.return_exchange_requests
         SET status = $2, evidence_verdict = NULL, review_started_at = NOW()
         WHERE id = $1`,
        [ret.id, status]
      );

      const startRes = await opsCtx.app.inject({
        method: "POST",
        url: `/api/ops/returns/${ret.returnCode}/start-review`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
        payload: { typedConfirmationToken: "START REVIEW" },
      });
      expect(startRes.statusCode, `start-review locked at ${status}`).toBe(409);
      expect(startRes.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");

      const verifyRes = await opsCtx.app.inject({
        method: "POST",
        url: `/api/ops/returns/${ret.returnCode}/verify-evidence`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
        payload: {
          checklist: { box_intact: false },
          verdict: "invalid",
          notes: "Attempt overwrite on post-review status",
        },
      });
      expect(verifyRes.statusCode, `verify-evidence locked at ${status}`).toBe(409);
      expect(verifyRes.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");

      const patchRes = await opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${ret.returnCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": ret.returnCode },
        payload: { evidenceChecklist: { box_intact: true } },
      });
      expect(patchRes.statusCode, `checklist PATCH locked at ${status}`).toBe(409);
      expect(patchRes.json<{ error: string }>().error).toBe("RETURN_EVIDENCE_LOCKED");
    }

    // Confirm fulfillment progression remains allowed when advancing from done_review -> packing -> shipping -> refunded
    await migrator.query(
      `UPDATE commerce.return_exchange_requests
       SET status = 'done_review', evidence_verdict = 'valid', review_started_at = NOW()
       WHERE id = $1`,
      [ret.id]
    );
    for (const next of ["packing", "shipping", "refunded"] as const) {
      const stepRes = await opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${ret.returnCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": ret.returnCode },
        payload: { status: next, ...(next === "shipping" ? { replacementAwb: "SCPW11W4LOCK" } : {}) },
      });
      expect(stepRes.statusCode, `fulfillment step ${next}`).toBe(200);
    }
  });
});
