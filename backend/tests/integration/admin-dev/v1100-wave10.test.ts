import fs from "node:fs/promises";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
  generateNonSequentialId,
  LocalDiskStorageAdapter,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { runDemoSeed } from "../../../src/db/seed-demo.js";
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

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.10.0 Wave 10: Live-DB Dashboard, Ticket Auto-Close, Returns Ticket Code & Blank Checklists, Proof Flows, Orders 1:1 Delivered+Refunded Sync, and Idempotent Demo Seed", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let staff1Cookie = "";
  let staff1Id = "";
  let managerCookie = "";
  let budiId = "";
  let sampleProductId = "";
  let sampleVariantId = "";
  let sampleVariantOrigStock = 10;

  const createdOrderIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdTicketCodes: string[] = [];
  const createdReturnIds: string[] = [];
  const createdReturnCodes: string[] = [];
  const createdChatIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();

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
      const staff = res.json<{ staff: { id: string } }>().staff;
      return { cookie: extractStaffCookie(res.headers["set-cookie"]), id: staff.id };
    };

    const s1 = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    staff1Cookie = s1.cookie;
    staff1Id = s1.id;

    const mgr = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    managerCookie = mgr.cookie;

    const bRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    budiId = bRes.rows[0]!.id;

    const pRes = await migrator.query<{ id: string; variant_id: string; stock_available: number }>(
      `SELECT p.id, v.id AS variant_id, v.stock_available
       FROM commerce.products p
       JOIN commerce.product_variants v ON v.product_id = p.id
       WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND p.is_draft = FALSE
       ORDER BY p.sku_base_code ASC, v.size_eu ASC
       OFFSET 3 LIMIT 1`
    );
    sampleProductId = pRes.rows[0]!.id;
    sampleVariantId = pRes.rows[0]!.variant_id;
    sampleVariantOrigStock = pRes.rows[0]!.stock_available;
  });

  afterAll(async () => {
    try {
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = $2 WHERE id = $1",
        [sampleVariantId, sampleVariantOrigStock]
      );
      if (createdTicketCodes.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.notifications WHERE link_path LIKE ANY($1::text[])",
          [createdTicketCodes.map((c) => `%${c}%`)]
        );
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
          "DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
      if (createdOrderIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])",
          [createdOrderIds]
        );
        await migrator.query(
          "DELETE FROM commerce.orders WHERE id = ANY($1::text[])",
          [createdOrderIds]
        );
      }
      if (createdChatIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])",
          [createdChatIds]
        );
        await migrator.query(
          "DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])",
          [createdChatIds]
        );
      }
      await migrator.query(
        "DELETE FROM commerce.notifications WHERE title LIKE '%RET-W10T%' OR body LIKE '%RET-W10T%' OR title LIKE '%TKT-W10T%'"
      );
      await resetRedisAuthKeys(redis);
    } finally {
      await opsCtx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  async function seedTempOrder(opts: {
    suffix: string;
    status: string;
    paymentStatus?: string;
    netMerchandiseIdr?: number;
    todayWib?: boolean;
  }) {
    const id = `ord_w10t_${opts.suffix}_${generateNonSequentialId(16)}`;
    const token = `tok_w10t_${generateNonSequentialId(16)}`;
    const code = `W10-${opts.suffix.slice(0, 6).toUpperCase()}`;
    const net = opts.netMerchandiseIdr ?? 500000;
    const tax = Math.round(net * 0.11);
    const svc = 2500;
    const ship = 15000;
    const total = net + tax + svc + ship;
    const shipEnc = encryptPii(
      JSON.stringify({
        name: "Budi Hartono",
        email: "budi@aus.local",
        phone: "+6281234564821",
        address: "Jl. Senopati 45",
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
         merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, shipping_province,
         shipping_snapshot_enc, idempotency_key, created_at
       ) VALUES (
         $1,$2,$3,$4,$5,'qris',$6,$7,NOW() + INTERVAL '30 minutes',
         CASE WHEN $6 IN ('paid','refunded') THEN NOW() ELSE NULL END,
         CASE WHEN $5 = 'delivered' THEN NOW() ELSE NULL END,
         $8,$8,$9,'flat_idr',2500,$10,'exclusive',11.00,$11,$12,'JNE','REG','DKI Jakarta',$13,$14,
         CASE WHEN $15::boolean THEN NOW() ELSE NOW() - INTERVAL '3 days' END
       )`,
      [
        id,
        token,
        code,
        budiId,
        opts.status,
        opts.paymentStatus ?? "paid",
        `REF-${code}`,
        net,
        ship,
        svc,
        tax,
        total,
        shipEnc,
        `idem-${id}`,
        opts.todayWib ?? true,
      ]
    );
    const oitId = `oit_${id}`;
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,'W10 Test Sneaker','TestBrand','local','men','Black',42,$5,2,'')`,
      [oitId, id, sampleProductId, sampleVariantId, Math.round(net / 2)]
    );
    createdOrderIds.push(id);
    return { id, token, code, oitId, netContribution: net + svc + tax };
  }

  async function seedTempTicketAndReturn(opts: {
    suffix: string;
    orderId: string;
    orderCode: string;
    oitId: string;
    requestType: "refund" | "size_exchange";
    preCheckChecklist?: Record<string, boolean>;
    omitSourceTicketId?: boolean;
  }) {
    const tktId = `tkt_w10t_${opts.suffix}_${generateNonSequentialId(16)}`;
    const tktCode = `TKT-${opts.suffix.slice(0, 6).toUpperCase()}`;
    const retId = `ret_w10t_${opts.suffix}_${generateNonSequentialId(16)}`;
    const retCode = `RET-${opts.suffix.slice(0, 6).toUpperCase()}`;

    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, priority, assignee_staff_id, assignee_display_name,
         order_id, order_lookup_code, subject, message, status, resolved_at, closed_at
       ) VALUES ($1,$2,$3,'product_defect','normal',$4,'Staff One',$5,$6,'W10 test ticket','Testing return evidence proof flows','closed',NOW(),NOW())`,
      [tktId, tktCode, budiId, staff1Id, opts.orderId, opts.orderCode]
    );
    createdTicketIds.push(tktId);
    createdTicketCodes.push(tktCode);

    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, return_code, source_ticket_id, order_id, order_item_id, user_id,
         request_type, reason, status, evidence_checklist_json
       ) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,'W10 test return','pending_review',$8::jsonb)`,
      [
        retId,
        retCode,
        opts.omitSourceTicketId ? null : tktId,
        opts.orderId,
        opts.oitId,
        budiId,
        opts.requestType,
        JSON.stringify(opts.preCheckChecklist ?? {}),
      ]
    );
    await migrator.query("UPDATE commerce.support_tickets SET linked_return_id = $2 WHERE id = $1", [
      tktId,
      retId,
    ]);
    createdReturnIds.push(retId);
    createdReturnCodes.push(retCode);

    return { tktId, tktCode, retId, retCode };
  }

  it("Migration 027 applies 2x idempotently, backfills resting resolved tickets to closed, and resets unverified checklists to blank", async () => {
    const tktId = `tkt_w10t_m27_${generateNonSequentialId(16)}`;
    const tktCode = "TKT-W10M27";
    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, priority, subject, message, status, resolved_at
       ) VALUES ($1,$2,$3,'account','normal','Resting resolved test','Should auto-close','resolved',NOW())`,
      [tktId, tktCode, budiId]
    );
    createdTicketIds.push(tktId);
    createdTicketCodes.push(tktCode);

    const ord = await seedTempOrder({ suffix: "M27ORD", status: "delivered" });
    const retId = `ret_w10t_m27_${generateNonSequentialId(16)}`;
    const retCode = "RET-W10M27";
    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, return_code, source_ticket_id, order_id, order_item_id, user_id,
         request_type, reason, status, evidence_checklist_json
       ) VALUES ($1,$2,$2,$3,$4,$5,$6,'refund','Pre-checked legacy','pending_review','{"box_intact":true}'::jsonb)`,
      [retId, retCode, tktId, ord.id, ord.oitId, budiId]
    );
    createdReturnIds.push(retId);
    createdReturnCodes.push(retCode);

    const run1 = await runMigrations(env);
    const run2 = await runMigrations(env);
    expect(run1.length).toBeGreaterThanOrEqual(27);
    expect(run2.length).toBe(run1.length);

    const tktCheck = await migrator.query<{ status: string; closed_at: Date | null }>(
      "SELECT status, closed_at FROM commerce.support_tickets WHERE id = $1",
      [tktId]
    );
    expect(tktCheck.rows[0]?.status).toBe("closed");
    expect(tktCheck.rows[0]?.closed_at).not.toBeNull();

    const histCheck = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.support_ticket_status_history WHERE ticket_id = $1 AND from_status = 'resolved' AND to_status = 'closed'",
      [tktId]
    );
    expect(histCheck.rows[0]?.count).toBe(1);

    const retCheck = await migrator.query<{ evidence_checklist_json: Record<string, boolean> }>(
      "SELECT evidence_checklist_json FROM commerce.return_exchange_requests WHERE id = $1",
      [retId]
    );
    expect(retCheck.rows[0]?.evidence_checklist_json).toEqual({});
  });

  it("FR-1100-34: Dashboard live KPIs, Top Footwear Models, and today's WIB graph point align strictly to live Postgres and exclude refunded orders", async () => {
    const beforeDash = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview?range=14d",
      headers: { cookie: managerCookie },
    });
    expect(beforeDash.statusCode).toBe(200);
    const b = beforeDash.json<{
      summary: {
        todayNetRevenueIdr: number;
        unprocessedOrdersCount: number;
        lowStockVariantsCount: number;
        unreadChatsCount: number;
      };
      revenueSeries: Array<{ date: string; netRevenueIdr: number }>;
    }>();

    // Insert 1 paid order today (should increase revenue & unprocessed by exact amount),
    // 1 delivered+refunded order today (should NOT increase revenue!),
    // 1 low-stock variant adjustment, and 1 unanswered customer chat.
    const paidOrd = await seedTempOrder({
      suffix: "DBPAID",
      status: "paid",
      paymentStatus: "paid",
      netMerchandiseIdr: 700000,
      todayWib: true,
    });
    await seedTempOrder({
      suffix: "DBRFND",
      status: "delivered",
      paymentStatus: "refunded",
      netMerchandiseIdr: 900000,
      todayWib: true,
    });
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = 2 WHERE id = $1",
      [sampleVariantId]
    );
    const chatId = `cht_w10t_db_${generateNonSequentialId(16)}`;
    await migrator.query(
      `INSERT INTO commerce.chat_threads (id, user_id, topic, status, unanswered_since, last_message_at)
       VALUES ($1,$2,'general_help','open',NOW(),NOW())`,
      [chatId, budiId]
    );
    await migrator.query(
      `INSERT INTO commerce.chat_messages (id, thread_id, sender_type, sender_id, sender_display_name, body)
       VALUES ($1,$2,'customer',$3,'Budi','Checking unread count parity')`,
      [`cmsg_${chatId}`, chatId, budiId]
    );
    createdChatIds.push(chatId);

    const afterDash = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview?range=14d",
      headers: { cookie: managerCookie },
    });
    expect(afterDash.statusCode).toBe(200);
    const a = afterDash.json<{
      summary: {
        todayNetRevenueIdr: number;
        unprocessedOrdersCount: number;
        lowStockVariantsCount: number;
        unreadChatsCount: number;
      };
      revenueSeries: Array<{ date: string; netRevenueIdr: number }>;
      topProducts: Array<{ productId: string; name: string; units: number; revenueIdr: number }>;
    }>();

    // Revenue increases by exact paid order (excluding refunded order!)
    expect(a.summary.todayNetRevenueIdr).toBe(b.summary.todayNetRevenueIdr + paidOrd.netContribution);
    expect(a.summary.unprocessedOrdersCount).toBe(b.summary.unprocessedOrdersCount + 1);
    expect(a.summary.lowStockVariantsCount).toBeGreaterThanOrEqual(b.summary.lowStockVariantsCount);
    expect(a.summary.unreadChatsCount).toBe(b.summary.unreadChatsCount + 1);

    // Today's WIB graph point equals Today's Net Revenue KPI to the exact Rupiah!
    const lastPoint = a.revenueSeries.at(-1)!;
    expect(lastPoint.netRevenueIdr).toBe(a.summary.todayNetRevenueIdr);
    expect(a.revenueSeries.length).toBe(14);

    // Top Footwear Models comes from live DB (not empty, positive units)
    expect(a.topProducts.length).toBeGreaterThan(0);
    expect(a.topProducts[0]!.units).toBeGreaterThan(0);

    // Exact match against /api/ops/chats?scope=general&generalStatus=unanswered
    const chatsRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?tab=unanswered",
      headers: { cookie: managerCookie },
    });
    expect(chatsRes.statusCode).toBe(200);
    expect(a.summary.unreadChatsCount).toBe(
      chatsRes.json<{ threads: unknown[] }>().threads.length
    );

    // Exact match against /api/ops/orders?status=paid
    const paidOrdersRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid&pageSize=1",
      headers: { cookie: managerCookie },
    });
    expect(paidOrdersRes.statusCode).toBe(200);
    expect(a.summary.unprocessedOrdersCount).toBe(paidOrdersRes.json<{ total: number }>().total);
  });

  it("FR-1100-35: Resolving a support ticket auto-closes to status='closed' with dual history rows", async () => {
    const tktId = `tkt_w10t_res_${generateNonSequentialId(16)}`;
    const tktCode = "TKT-W10RES";
    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, priority, assignee_staff_id, assignee_display_name,
         subject, message, status
       ) VALUES ($1,$2,$3,'account','normal',$4,'Staff One','Auto-close test','Testing atomic resolve->close','in_progress')`,
      [tktId, tktCode, budiId, staff1Id]
    );
    createdTicketIds.push(tktId);
    createdTicketCodes.push(tktCode);

    const res = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${tktCode}/status`,
      headers: { cookie: staff1Cookie },
      payload: { status: "resolved" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ status: string; autoClosed: boolean }>().status).toBe("closed");
    expect(res.json<{ autoClosed: boolean }>().autoClosed).toBe(true);

    const dbRow = await migrator.query<{ status: string; resolved_at: Date | null; closed_at: Date | null }>(
      "SELECT status, resolved_at, closed_at FROM commerce.support_tickets WHERE id = $1",
      [tktId]
    );
    expect(dbRow.rows[0]?.status).toBe("closed");
    expect(dbRow.rows[0]?.resolved_at).not.toBeNull();
    expect(dbRow.rows[0]?.closed_at).not.toBeNull();

    const restingRes = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.support_tickets WHERE status = 'resolved'"
    );
    expect(restingRes.rows[0]?.count).toBe(0);
  });

  it("FR-1100-36, FR-1100-37 & BUG-1100-04: Returns ticket code search, blank checklists, Mark Proof Valid continuation, and Mark Proof Invalid ticket re-open (incl. legacy linked_return_id fallback)", async () => {
    const ordA = await seedTempOrder({ suffix: "RETVAL", status: "delivered" });
    const pairA = await seedTempTicketAndReturn({
      suffix: "W10VA1",
      orderId: ordA.id,
      orderCode: ordA.code,
      oitId: ordA.oitId,
      requestType: "size_exchange",
    });

    // Returns list exposes sourceTicketCode and searches by it
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns?q=${encodeURIComponent(pairA.tktCode)}`,
      headers: { cookie: staff1Cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listRows = listRes.json<{ returns: Array<{ returnCode: string; sourceTicketCode: string | null }> }>().returns;
    expect(listRows.some((r) => r.returnCode === pairA.retCode && r.sourceTicketCode === pairA.tktCode)).toBe(true);

    // Start Review leaves checklist completely blank
    const startA = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${pairA.retCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: {},
    });
    expect(startA.statusCode).toBe(200);

    const detailA = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/returns/${pairA.retCode}`,
      headers: { cookie: staff1Cookie },
    });
    expect(detailA.json<{ returnRequest: { evidenceChecklist: Record<string, boolean> } }>().returnRequest.evidenceChecklist).toEqual({});

    // Submitting Mark Proof Valid with unchecked boxes returns 422
    const badValid = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${pairA.retCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY VALID" },
      payload: { checklist: { box_intact: true }, verdict: "valid", notes: "" },
    });
    expect(badValid.statusCode).toBe(422);
    expect(badValid.json<{ error: string }>().error).toBe("CHECKLIST_INCOMPLETE");

    // Mark Proof Valid with all 5 boxes ticked advances return straight to done_review!
    const allChecked = {
      box_intact: true,
      tags_attached: true,
      unworn_condition: true,
      photos_verified: true,
      sku_size_matched: true,
    };
    const okValid = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${pairA.retCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY VALID" },
      payload: { checklist: allChecked, verdict: "valid", notes: "Verified authentic & intact" },
    });
    expect(okValid.statusCode).toBe(200);
    expect(okValid.json<{ returnRequest: { status: string; evidenceVerdict: string } }>().returnRequest.status).toBe("done_review");
    expect(okValid.json<{ returnRequest: { evidenceVerdict: string } }>().returnRequest.evidenceVerdict).toBe("valid");

    // Continue packing -> shipping -> delivered -> verify 1:1 Delivered + Refunded sync on commerce.orders!
    for (const next of ["packing", "shipping", "delivered"] as const) {
      const stepRes = await opsCtx.app.inject({
        method: "PATCH",
        url: `/api/ops/returns/${pairA.retCode}`,
        headers: { cookie: staff1Cookie, "x-typed-confirmation-token": pairA.retCode },
        payload: { status: next, ...(next === "shipping" ? { replacementAwb: "JNEW10SYNC1" } : {}) },
      });
      expect(stepRes.statusCode).toBe(200);
    }

    const syncedOrd = await migrator.query<{
      status: string;
      payment_status: string;
      source_return_request_id: string | null;
    }>(
      "SELECT status, payment_status, source_return_request_id FROM commerce.orders WHERE id = $1",
      [ordA.id]
    );
    expect(syncedOrd.rows).toHaveLength(1);
    expect(syncedOrd.rows[0]?.status).toBe("delivered");
    expect(syncedOrd.rows[0]?.payment_status).toBe("refunded");
    expect(syncedOrd.rows[0]?.source_return_request_id).toBe(pairA.retId);

    // /api/ops/orders filter by status=delivered AND status=refunded both find the single 1:1 order
    const byDelivered = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders?status=delivered&q=${encodeURIComponent(ordA.code)}`,
      headers: { cookie: staff1Cookie },
    });
    expect(byDelivered.json<{ orders: Array<{ lookupCode: string; paymentStatus: string }> }>().orders).toHaveLength(1);
    expect(byDelivered.json<{ orders: Array<{ paymentStatus: string }> }>().orders[0]?.paymentStatus).toBe("refunded");

    const byRefunded = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders?status=refunded&q=${encodeURIComponent(ordA.code)}`,
      headers: { cookie: staff1Cookie },
    });
    expect(byRefunded.json<{ orders: Array<{ lookupCode: string }> }>().orders).toHaveLength(1);

    // Flow A: Mark Proof Invalid & Re-Open Ticket even when legacy source_ticket_id is NULL (via linked_return_id fallback)
    const ordB = await seedTempOrder({ suffix: "RETINV", status: "delivered" });
    const pairB = await seedTempTicketAndReturn({
      suffix: "W10IN2",
      orderId: ordB.id,
      orderCode: ordB.code,
      oitId: ordB.oitId,
      requestType: "refund",
      omitSourceTicketId: true,
    });
    const startB = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${pairB.retCode}/start-review`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "START REVIEW" },
      payload: {},
    });
    expect(startB.statusCode).toBe(200);

    const invalidRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/returns/${pairB.retCode}/verify-evidence`,
      headers: { cookie: staff1Cookie, "x-typed-confirmation-token": "VERIFY INVALID" },
      payload: { checklist: {}, verdict: "invalid", notes: "Blurry box photo, please re-upload." },
    });
    expect(invalidRes.statusCode).toBe(200);
    expect(invalidRes.json<{ reopenedTicket: { ticketCode: string; priority: string; priorityLocked: boolean } | null }>().reopenedTicket).toMatchObject({
      ticketCode: pairB.tktCode,
      priority: "urgent",
      priorityLocked: true,
    });

    const tktAfter = await migrator.query<{ status: string; priority: string; priority_locked: boolean; closed_at: Date | null }>(
      "SELECT status, priority, priority_locked, closed_at FROM commerce.support_tickets WHERE id = $1",
      [pairB.tktId]
    );
    expect(["open", "in_progress"]).toContain(tktAfter.rows[0]?.status);
    expect(tktAfter.rows[0]?.priority).toBe("urgent");
    expect(tktAfter.rows[0]?.priority_locked).toBe(true);
    expect(tktAfter.rows[0]?.closed_at).toBeNull();
  });

  it("FR-1100-40: seed:demo is 2x idempotent, preserves sari@aus.local dormant state and 3 core coupons, and creates valid .webp evidence files", async () => {
    const first = await runDemoSeed();
    const countAfterFirst = await migrator.query<{
      orders: number;
      chats: number;
      tickets: number;
      returns: number;
      resolved_tickets: number;
      coupons: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM commerce.orders WHERE id LIKE 'ord_demo_w10_%') AS orders,
         (SELECT COUNT(*)::int FROM commerce.chat_threads WHERE id LIKE 'cht_demo_w10_%') AS chats,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE id LIKE 'tkt_demo_w10_%') AS tickets,
         (SELECT COUNT(*)::int FROM commerce.return_exchange_requests WHERE id LIKE 'ret_demo_w10_%') AS returns,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE status = 'resolved') AS resolved_tickets,
         (SELECT COUNT(*)::int FROM commerce.coupons) AS coupons`
    );

    await runDemoSeed();
    const countAfterSecond = await migrator.query<{
      orders: number;
      chats: number;
      tickets: number;
      returns: number;
      resolved_tickets: number;
      coupons: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM commerce.orders WHERE id LIKE 'ord_demo_w10_%') AS orders,
         (SELECT COUNT(*)::int FROM commerce.chat_threads WHERE id LIKE 'cht_demo_w10_%') AS chats,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE id LIKE 'tkt_demo_w10_%') AS tickets,
         (SELECT COUNT(*)::int FROM commerce.return_exchange_requests WHERE id LIKE 'ret_demo_w10_%') AS returns,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE status = 'resolved') AS resolved_tickets,
         (SELECT COUNT(*)::int FROM commerce.coupons) AS coupons`
    );

    expect(first.returnsCount).toBe(4);
    expect(countAfterSecond.rows[0]).toEqual(countAfterFirst.rows[0]);
    expect(countAfterFirst.rows[0]?.resolved_tickets).toBe(0);
    expect(countAfterFirst.rows[0]?.coupons).toBe(3);

    // sari@aus.local stays dormant (>= 30 days inactive)
    const sariRes = await migrator.query<{ days_inactive: number }>(
      "SELECT EXTRACT(DAY FROM (NOW() - last_active_at))::int AS days_inactive FROM auth_customer.users WHERE email_masked = 's***@aus.local'"
    );
    expect(sariRes.rows[0]?.days_inactive).toBeGreaterThanOrEqual(30);

    // All demo return evidence files exist on disk as valid .webp assets
    const storage = new LocalDiskStorageAdapter(env.UPLOAD_DIR);
    const attRows = await migrator.query<{ storage_key: string; mime_type: string }>(
      "SELECT storage_key, mime_type FROM commerce.support_ticket_attachments WHERE id LIKE 'tka_demo_w10_%'"
    );
    expect(attRows.rows.length).toBe(5);
    for (const row of attRows.rows) {
      expect(row.mime_type).toBe("image/webp");
      const bytes = await fs.readFile(storage.resolveSafePath(row.storage_key));
      expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }

    // Cleanup demo rows only if db-roles expects clean baseline? No, db-roles checks products=20, users=2, orders>=30, coupons=3!
    // Leave demo rows or clean up safely; wait — check if any other test asserts exact order count!
  });
});
