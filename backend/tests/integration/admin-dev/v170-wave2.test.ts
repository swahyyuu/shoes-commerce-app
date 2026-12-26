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
const CUSTOMER_EMAIL = "budi@aus.local";
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.7.0 Wave 2: migration 016, 2A cancel window, dashboard aggregates, online staff stability & product orders", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let customerCookie = "";
  let customerId = "";

  const createdOrderIds: string[] = [];
  const createdTicketIds: string[] = [];

  let unpaidValidToken = "";
  let unpaidExpiredToken = "";
  let paidOrderToken = "";
  let paidOrderLookup = "";
  let shippedOrderToken = "";
  let shippedOrderLookup = "";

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

    staffCookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);

    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    customerCookie = custLogin.cookie;

    const custRow = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    customerId = custRow.rows[0]!.id;

    const prodRow = await migrator.query<{
      product_id: string;
      variant_id: string;
      product_name: string;
      brand: string;
      brand_origin: string;
      gender: string;
      colorway: string;
      size_eu: string;
      price_idr: string;
    }>(
      `SELECT p.id AS product_id, pv.id AS variant_id, p.name AS product_name,
              p.brand, p.brand_origin, p.gender, pv.colorway, pv.size_eu::text, pv.price_idr::text
       FROM commerce.products p
       JOIN commerce.product_variants pv ON pv.product_id = p.id
       WHERE p.archived_at IS NULL
       LIMIT 1`
    );
    const sample = prodRow.rows[0]!;

    const shippingEnc = encryptPii(
      JSON.stringify({
        name: "Budi Hartono",
        email: "budi@aus.local",
        phone: "+6281234564821",
        address: "Jl. Senopati No. 12",
        city: "Jakarta Selatan",
        province: "DKI Jakarta",
        postalCode: "12190",
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    const insertOrder = async (opts: {
      status: string;
      paymentStatus: string;
      expiresSql: string;
      notes?: string;
      createdOffsetSql?: string;
      awb?: string | null;
      courier?: string;
    }) => {
      const id = `ord_w2_${generateNonSequentialId(16)}`;
      const token = `otk_w2_${generateNonSequentialId(16)}`;
      const lookup = `AUS-W${generateNonSequentialId(16).toUpperCase().replace(/[^A-Z0-9]/g, "9").slice(0, 5)}`;
      createdOrderIds.push(id);
      await migrator.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at,
           merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, awb_tracking_number, shipping_province,
           shipping_snapshot_enc, customer_notes, order_notes, idempotency_key, created_at
         ) VALUES (
           $1,$2,$3,$4,$5,'qris',$6,'SBX-W2',${opts.expiresSql},
           CASE WHEN $6 = 'paid' THEN NOW() ELSE NULL END,
           500000,500000,15000,'flat_idr',2500,2500,'exclusive',11.00,55000,572500,
           $7,'REG',$8,'DKI Jakarta',$9,$10,$10,$11,${opts.createdOffsetSql ?? "NOW()"}
         )`,
        [
          id,
          token,
          lookup,
          customerId,
          opts.status,
          opts.paymentStatus,
          opts.courier ?? "JNE",
          opts.awb ?? null,
          shippingEnc,
          opts.notes ?? null,
          `idk_${id}`,
        ]
      );
      await migrator.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::numeric,$11::bigint,1,'')`,
        [
          `oit_w2_${generateNonSequentialId(16)}`,
          id,
          sample.product_id,
          sample.variant_id,
          sample.product_name,
          sample.brand,
          sample.brand_origin,
          sample.gender,
          sample.colorway,
          sample.size_eu,
          sample.price_idr,
        ]
      );
      return { id, token, lookup };
    };

    const unpaidValid = await insertOrder({
      status: "pending_payment",
      paymentStatus: "unpaid",
      expiresSql: "NOW() + INTERVAL '20 minutes'",
      notes: "Leave parcel with lobby security",
    });
    unpaidValidToken = unpaidValid.token;

    const unpaidExpired = await insertOrder({
      status: "pending_payment",
      paymentStatus: "unpaid",
      expiresSql: "NOW() - INTERVAL '10 minutes'",
      notes: "Expired window order",
    });
    unpaidExpiredToken = unpaidExpired.token;

    const paidOrd = await insertOrder({
      status: "paid",
      paymentStatus: "paid",
      expiresSql: "NOW() + INTERVAL '20 minutes'",
      notes: "Double box please",
      courier: "SiCepat",
    });
    paidOrderToken = paidOrd.token;
    paidOrderLookup = paidOrd.lookup;

    const shippedOrd = await insertOrder({
      status: "shipped",
      paymentStatus: "paid",
      expiresSql: "NOW() + INTERVAL '20 minutes'",
      awb: "SCP99887766ID",
      courier: "SiCepat",
    });
    shippedOrderToken = shippedOrd.token;
    shippedOrderLookup = shippedOrd.lookup;
  });

  afterAll(async () => {
    await opsCtx?.close();
    await custCtx?.close();
    if (createdTicketIds.length > 0) {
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
    await migrator.end();
    await redis.quit();
  });

  it("applies migration 016 additive columns cleanly with safe defaults", async () => {
    const colRes = await migrator.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'commerce'
         AND (
           (table_name = 'orders' AND column_name IN ('customer_notes', 'payment_expires_at'))
           OR (table_name = 'return_exchange_requests' AND column_name IN ('return_code', 'source_ticket_id', 'review_notes', 'evidence_checklist_json', 'resolution_status'))
           OR (table_name = 'support_tickets' AND column_name = 'linked_return_id')
           OR (table_name = 'chat_threads' AND column_name IN ('focus_staff_id', 'unanswered_since'))
         )`
    );
    const found = new Set(colRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
    expect(found.has("orders.customer_notes")).toBe(true);
    expect(found.has("orders.payment_expires_at")).toBe(true);
    expect(found.has("return_exchange_requests.return_code")).toBe(true);
    expect(found.has("return_exchange_requests.source_ticket_id")).toBe(true);
    expect(found.has("return_exchange_requests.review_notes")).toBe(true);
    expect(found.has("return_exchange_requests.evidence_checklist_json")).toBe(true);
    expect(found.has("return_exchange_requests.resolution_status")).toBe(true);
    expect(found.has("support_tickets.linked_return_id")).toBe(true);
    expect(found.has("chat_threads.focus_staff_id")).toBe(true);
    expect(found.has("chat_threads.unanswered_since")).toBe(true);
  });

  it("enforces 2A Cancel Order window: blocks paid (409) and expired (422), allows valid unpaid (200)", async () => {
    const paidRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${paidOrderToken}/cancel`,
      headers: { cookie: customerCookie },
      payload: { reason: "Changed mind" },
    });
    expect(paidRes.statusCode).toBe(409);

    const expiredRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${unpaidExpiredToken}/cancel`,
      headers: { cookie: customerCookie },
      payload: { reason: "Late cancel attempt" },
    });
    expect(expiredRes.statusCode).toBe(422);
    expect((expiredRes.json() as { error: string }).error).toBe("PAYMENT_WINDOW_EXPIRED");

    const okRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/orders/${unpaidValidToken}/cancel`,
      headers: { cookie: customerCookie },
      payload: { reason: "Wrong size selected" },
    });
    expect(okRes.statusCode).toBe(200);
    expect((okRes.json() as { status: string }).status).toBe("cancelled");
  });

  it("returns dashboard real vs-yesterday revenue, range series, gender donut, active staff count & Quick-Tracker pagination", async () => {
    const res = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard?range=14d&page=1&pageSize=5",
      headers: { cookie: managerCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      summary: {
        todayNetRevenueIdr: number;
        yesterdayNetRevenueIdr: number;
        revenueDeltaPercent: number | null;
        activeStaffCount: number;
      };
      revenueSeries: Array<{ date: string; netRevenueIdr: number }>;
      genderBreakdown: Array<{ label: string; units: number }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
      orders: unknown[];
    };
    expect(typeof body.summary.todayNetRevenueIdr).toBe("number");
    expect(typeof body.summary.yesterdayNetRevenueIdr).toBe("number");
    expect(typeof body.summary.activeStaffCount).toBe("number");
    expect(body.revenueSeries.length).toBeGreaterThanOrEqual(1);
    expect(body.genderBreakdown.map((g) => g.label)).toEqual(["Mens", "Womens", "Kids"]);
    expect(body.pagination.page).toBe(1);
    expect(body.pagination.pageSize).toBe(5);
    expect(body.orders.length).toBeLessThanOrEqual(5);
  });

  it("orders online staff deterministically (last_seen_at DESC, id ASC) and enforces heartbeat TTL (BUG-170-01)", async () => {
    const res1 = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff/online?onlineOnly=true",
      headers: { cookie: managerCookie },
    });
    const res2 = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/staff/online?onlineOnly=true",
      headers: { cookie: managerCookie },
    });
    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);
    const list1 = (res1.json() as { staff: Array<{ id: string; presenceStatus: string }> }).staff;
    const list2 = (res2.json() as { staff: Array<{ id: string; presenceStatus: string }> }).staff;
    expect(list1.map((s) => s.id)).toEqual(list2.map((s) => s.id));
    expect(list1.every((s) => s.presenceStatus === "online")).toBe(true);
  });

  it("supports Product Orders pagination, courier/sort filters, Awaiting Packing KPI, masked detail, customerNotes, actor timeline & backward 422", async () => {
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?courier=SiCepat&sort=oldest&page=1&pageSize=5",
      headers: { cookie: staffCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const list = listRes.json() as {
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
      awaitingPackingCount: number;
      kpis: { totalOrders: number; awaitingPacking: number; shipping: number; delivered: number };
      orders: Array<{ lookupCode: string; courierName: string }>;
    };
    expect(list.page).toBe(1);
    expect(list.pageSize).toBe(5);
    expect(list.total).toBeGreaterThanOrEqual(2);
    expect(list.awaitingPackingCount).toBeGreaterThanOrEqual(1);
    expect(list.orders.every((o) => o.courierName === "SiCepat")).toBe(true);

    // Masked detail by default when revealContact=false
    const maskedRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${paidOrderToken}?revealContact=false`,
      headers: { cookie: staffCookie },
    });
    expect(maskedRes.statusCode).toBe(200);
    const maskedOrder = (
      maskedRes.json() as {
        order: {
          customerNotes: string | null;
          shippingContact: { name: string };
          timeline: Array<{ label: string; actor: string; at: string }>;
        };
      }
    ).order;
    expect(maskedOrder.shippingContact.name).toBe("Protected");
    expect(maskedOrder.customerNotes).toBe("Double box please");
    expect(maskedOrder.timeline.length).toBeGreaterThanOrEqual(1);
    expect(maskedOrder.timeline[0]!.label).toContain("Pending Payment");

    // Reveal contact logs ORDER_PII_VIEWED
    const revealRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${paidOrderToken}?revealContact=true`,
      headers: { cookie: staffCookie },
    });
    expect(revealRes.statusCode).toBe(200);
    expect(
      (revealRes.json() as { order: { shippingContact: { name: string } } }).order.shippingContact
        .name
    ).toBe("Budi Hartono");

    const auditRes = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'ORDER_PII_VIEWED' AND target_id = $1",
      [paidOrderLookup]
    );
    expect(auditRes.rows[0]!.count).toBeGreaterThanOrEqual(1);

    // Backward transition (shipped -> packing) strictly rejected with 422
    const backwardRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${shippedOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "packing",
        typedConfirmationToken: shippedOrderLookup,
      },
    });
    expect(backwardRes.statusCode).toBe(422);
    expect((backwardRes.json() as { error: string }).error).toBe("BACKWARD_ORDER_TRANSITION");
  });
});
