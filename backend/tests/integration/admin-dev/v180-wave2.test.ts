import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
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
const CUSTOMER_EMAIL = "budi@aus.local";

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.8.0 Wave 2: migration 019 backfill, Dashboard filters, Orders tabs/ticket flags/3A/5A+ guards, Returns reviewing/delivered", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let staffCookie = "";
  let customerId = "";
  let sampleProductId = "";
  let sampleVariantId = "";

  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdAuditTargetIds: string[] = [];

  async function seedOrder(opts: {
    suffix: string;
    status: string;
    paymentStatus?: string;
    createdAtIso?: string;
  }) {
    const id = `ord_w2_${generateNonSequentialId(16)}`;
    const token = `otk_w2_${generateNonSequentialId(16)}`;
    const lookupCode = `W2X-${opts.suffix.toUpperCase().slice(0, 6).padEnd(6, "0")}`;
    const itemId = `oit_w2_${generateNonSequentialId(16)}`;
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
         idempotency_key, created_at
       ) VALUES (
         $1,$2,$3,$4,$5,'qris',$6,
         'REF-W2',NOW() + INTERVAL '30 min',
         CASE WHEN $5 IN ('paid','packing','shipped','delivered','exchanged') THEN NOW() - INTERVAL '2 days' ELSE NULL END,
         CASE WHEN $5 IN ('delivered','exchanged') THEN NOW() - INTERVAL '1 day' ELSE NULL END,
         1000000,0,1000000,25000,'flat_idr',2500,2500,'exclusive',11,110000,1137500,
         'JNE','REG','DKI Jakarta',$7,$8,COALESCE($9::timestamptz, NOW())
       )`,
      [
        id,
        token,
        lookupCode,
        customerId,
        opts.status,
        opts.paymentStatus ?? (opts.status === "pending_payment" ? "unpaid" : "paid"),
        enc,
        `idem_w2_${generateNonSequentialId(16)}`,
        opts.createdAtIso ?? null,
      ]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,'Wave 2 Test Shoe','Nike','imported','men','White',42,1000000,1,'')`,
      [itemId, id, sampleProductId, sampleVariantId]
    );
    createdOrderIds.push(id);
    createdAuditTargetIds.push(lookupCode);
    return { id, token, lookupCode, itemId };
  }

  async function seedTicketAndReturn(opts: {
    order: { id: string; lookupCode: string; itemId: string };
    requestType: "refund" | "size_exchange";
    returnStatus: string;
    category?: string;
  }) {
    const tktId = `tkt_w2_${generateNonSequentialId(16)}`;
    const ticketCode = `TKT-${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "W").slice(0, 6)}`;
    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, order_id, order_lookup_code, subject, message, status, priority
       ) VALUES ($1,$2,$3,$4,$5,$6,'Wave 2 ticket','Wave 2 ticket details body','in_progress','high')`,
      [
        tktId,
        ticketCode,
        customerId,
        opts.category ?? (opts.requestType === "size_exchange" ? "size_exchange" : "product_defect"),
        opts.order.id,
        opts.order.lookupCode,
      ]
    );
    createdTicketIds.push(tktId);
    createdAuditTargetIds.push(ticketCode);

    const retId = `ret_w2_${generateNonSequentialId(16)}`;
    const returnCode = `RET-${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "R").slice(0, 6)}`;
    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, return_code, source_ticket_id, order_id, order_item_id, user_id,
         request_type, reason, proof_photos_json, status, evidence_checklist_json
       ) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,'Wave 2 test return','[]'::jsonb,$8,'{}'::jsonb)`,
      [retId, returnCode, tktId, opts.order.id, opts.order.itemId, customerId, opts.requestType, opts.returnStatus]
    );
    await migrator.query(
      "UPDATE commerce.support_tickets SET linked_return_id = $2 WHERE id = $1",
      [tktId, retId]
    );
    createdReturnIds.push(retId);
    createdAuditTargetIds.push(returnCode);
    return { tktId, ticketCode, retId, returnCode };
  }

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    const cust = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    customerId = cust.rows[0]!.id;

    const prod = await migrator.query<{ id: string; variant_id: string }>(
      `SELECT p.id, pv.id AS variant_id
       FROM commerce.products p
       JOIN commerce.product_variants pv ON pv.product_id = p.id
       WHERE p.deleted_at IS NULL
       LIMIT 1`
    );
    sampleProductId = prod.rows[0]!.id;
    sampleVariantId = prod.rows[0]!.variant_id;

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [STAFF1_EMAIL]
    );
    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();

    const loginRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: STAFF1_EMAIL,
        password: STAFF1_PASS,
        code: generateTotp(SEEDED_TOTP_BASE32),
      },
    });
    expect(loginRes.statusCode).toBe(200);
    staffCookie = extractStaffCookie(loginRes.headers["set-cookie"]);
  });

  afterAll(async () => {
    if (createdReturnIds.length > 0) {
      await migrator.query("UPDATE commerce.support_tickets SET linked_return_id = NULL WHERE id = ANY($1::text[])", [
        createdTicketIds,
      ]);
      await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])", [
        createdReturnIds,
      ]);
    }
    if (createdTicketIds.length > 0) {
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [
        createdTicketIds,
      ]);
    }
    if (createdOrderIds.length > 0) {
      await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [
        createdOrderIds,
      ]);
      await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
        createdOrderIds,
      ]);
    }
    if (createdAuditTargetIds.length > 0) {
      await migrator.query("DELETE FROM ops.audit_logs WHERE target_id = ANY($1::text[])", [
        createdAuditTargetIds,
      ]).catch(() => undefined);
    }
    await opsCtx?.close();
    await redis?.quit();
    await migrator?.end();
  });

  it("migration 019 is idempotent 2x and backfills on_going->reviewing & exchanged->delivered", async () => {
    const legacyOrd = await seedOrder({ suffix: "MIG019", status: "exchanged" });
    const legacyRet = await seedTicketAndReturn({
      order: legacyOrd,
      requestType: "size_exchange",
      returnStatus: "on_going",
    });

    await runMigrations(env);
    await runMigrations(env);

    const ordCheck = await migrator.query<{ status: string }>(
      "SELECT status FROM commerce.orders WHERE id = $1",
      [legacyOrd.id]
    );
    expect(ordCheck.rows[0]?.status).toBe("delivered");

    const retCheck = await migrator.query<{ status: string; request_type: string }>(
      "SELECT status, request_type FROM commerce.return_exchange_requests WHERE id = $1",
      [legacyRet.retId]
    );
    expect(retCheck.rows[0]?.status).toBe("reviewing");
    expect(retCheck.rows[0]?.request_type).toBe("size_exchange");
  });

  it("FR-180-05: Cancelled is strictly terminal (422) and Refunded requires ticket return at done_review+ (422 without, 200 with)", async () => {
    const cancelledOrd = await seedOrder({ suffix: "CANC01", status: "cancelled", paymentStatus: "expired" });
    const tryPaid = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${cancelledOrd.token}/status`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": cancelledOrd.lookupCode },
      payload: { targetStatus: "paid" },
    });
    expect(tryPaid.statusCode).toBe(422);
    expect(tryPaid.json().error).toBe("ORDER_STATUS_TERMINAL");

    const tryRefundFromCancelled = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${cancelledOrd.token}/status`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": cancelledOrd.lookupCode },
      payload: { targetStatus: "refunded" },
    });
    expect(tryRefundFromCancelled.statusCode).toBe(422);
    expect(tryRefundFromCancelled.json().error).toBe("ORDER_STATUS_TERMINAL");

    // Delivered order WITHOUT ticket return -> 422 REFUND_REQUIRES_APPROVED_TICKET_REVIEW
    const plainDelivered = await seedOrder({ suffix: "NORET1", status: "delivered" });
    const tryRefundPlain = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${plainDelivered.token}/status`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": plainDelivered.lookupCode },
      payload: { targetStatus: "refunded" },
    });
    expect(tryRefundPlain.statusCode).toBe(422);
    expect(tryRefundPlain.json().error).toBe("REFUND_REQUIRES_APPROVED_TICKET_REVIEW");

    // Delivered order WITH ticket return still in reviewing (< done_review) -> still 422
    const reviewingOrd = await seedOrder({ suffix: "REVW01", status: "delivered" });
    await seedTicketAndReturn({
      order: reviewingOrd,
      requestType: "refund",
      returnStatus: "reviewing",
    });
    const tryRefundReviewing = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${reviewingOrd.token}/status`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": reviewingOrd.lookupCode },
      payload: { targetStatus: "refunded" },
    });
    expect(tryRefundReviewing.statusCode).toBe(422);
    expect(tryRefundReviewing.json().error).toBe("REFUND_REQUIRES_APPROVED_TICKET_REVIEW");

    // Delivered order WITH ticket return accepted at done_review -> 200 refunded
    const approvedOrd = await seedOrder({ suffix: "APPR01", status: "delivered" });
    await seedTicketAndReturn({
      order: approvedOrd,
      requestType: "refund",
      returnStatus: "done_review",
    });
    const detailCheck = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${approvedOrd.token}?revealContact=false`,
      headers: { cookie: staffCookie },
    });
    expect(detailCheck.statusCode).toBe(200);
    expect(detailCheck.json().order.canRefundViaTicket).toBe(true);
    expect(detailCheck.json().order.linkedReturnType).toBe("return");

    const okRefund = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${approvedOrd.token}/status`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": approvedOrd.lookupCode },
      payload: { targetStatus: "refunded" },
    });
    expect(okRefund.statusCode).toBe(200);
    expect(okRefund.json().order.status).toBe("refunded");
  });

  it("FR-180-05: GET /api/ops/orders separates storefront vs ticket_review tabs and filters ticketFlag across active & completed orders", async () => {
    const sfOrd = await seedOrder({ suffix: "SFONLY", status: "paid" });
    const activeExOrd = await seedOrder({ suffix: "ACTEXC", status: "delivered" });
    await seedTicketAndReturn({
      order: activeExOrd,
      requestType: "size_exchange",
      returnStatus: "reviewing",
    });
    const doneExOrd = await seedOrder({ suffix: "DONEXC", status: "delivered" });
    await seedTicketAndReturn({
      order: doneExOrd,
      requestType: "size_exchange",
      returnStatus: "delivered",
    });

    const ticketTab = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?tab=ticket_review&pageSize=50",
      headers: { cookie: staffCookie },
    });
    expect(ticketTab.statusCode).toBe(200);
    const ticketCodes = (ticketTab.json().orders as Array<{ lookupCode: string }>).map((o) => o.lookupCode);
    expect(ticketCodes).toContain(activeExOrd.lookupCode);
    expect(ticketCodes).not.toContain(sfOrd.lookupCode);
    expect(ticketCodes).not.toContain(doneExOrd.lookupCode);
    expect(ticketTab.json().tabCounts.ticketReview).toBeGreaterThanOrEqual(1);

    const sfTab = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?tab=storefront&pageSize=50",
      headers: { cookie: staffCookie },
    });
    expect(sfTab.statusCode).toBe(200);
    const sfCodes = (sfTab.json().orders as Array<{ lookupCode: string }>).map((o) => o.lookupCode);
    expect(sfCodes).toContain(sfOrd.lookupCode);
    expect(sfCodes).toContain(doneExOrd.lookupCode);
    expect(sfCodes).not.toContain(activeExOrd.lookupCode);

    const exFlag = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?ticketFlag=ticket_size_exchange&pageSize=50",
      headers: { cookie: staffCookie },
    });
    expect(exFlag.statusCode).toBe(200);
    const exRows = exFlag.json().orders as Array<{ lookupCode: string; linkedReturnType: string }>;
    expect(exRows.some((o) => o.lookupCode === doneExOrd.lookupCode && o.linkedReturnType === "size_exchange")).toBe(true);
    expect(exRows.some((o) => o.lookupCode === sfOrd.lookupCode)).toBe(false);
  });

  it("FR-180-04: Dashboard overview returns dynamic asOfDateWib and filters Net Revenue & Recent Incoming Orders by date range/status/code", async () => {
    const datedOrd = await seedOrder({
      suffix: "DSH999",
      status: "packing",
      createdAtIso: "2026-12-20T05:00:00.000Z",
    });

    const dashRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/dashboard/overview?dateFrom=2026-12-19&dateTo=2026-12-21&status=packing&q=${datedOrd.lookupCode}&orderDateFrom=2026-12-20&orderDateTo=2026-12-20`,
      headers: { cookie: staffCookie },
    });
    expect(dashRes.statusCode).toBe(200);
    const body = dashRes.json();
    expect(body.asOfDateWib).toMatch(/^\d{1,2}\s+[A-Z][a-z]+\s+\d{4}$/);
    expect((body.orders as Array<{ lookupCode: string }>).map((o) => o.lookupCode)).toEqual([
      datedOrd.lookupCode,
    ]);
  });

  it("FR-180-06: GET /api/ops/returns exposes reviewing & delivered KPIs (zero onGoing/exchanged keys)", async () => {
    const res = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/returns?status=reviewing",
      headers: { cookie: staffCookie },
    });
    expect(res.statusCode).toBe(200);
    const kpis = res.json().kpis as Record<string, unknown>;
    expect(typeof kpis.reviewing).toBe("number");
    expect(typeof kpis.delivered).toBe("number");
    expect(kpis.onGoing).toBeUndefined();
    expect(kpis.exchanged).toBeUndefined();
  });
});
