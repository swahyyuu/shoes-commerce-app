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

describe("v1.7.0 Wave 4: multi-format exports (.csv/.html/.pdf), courier RBAC, products KPIs & rejected-return ticket re-submit", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";
  let customerCookie = "";
  let customerId = "";
  let sampleProductId = "";
  let sampleVariantId = "";

  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdCourierIds: string[] = [];
  const createdNotifIdsBefore = new Set<string>();

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const preNotifs = await migrator.query<{ id: string }>("SELECT id FROM ops.notifications");
    for (const r of preNotifs.rows) createdNotifIdsBefore.add(r.id);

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

    const vRow = await migrator.query<{ id: string; product_id: string }>(
      `SELECT pv.id, pv.product_id
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE p.archived_at IS NULL
       LIMIT 1`
    );
    sampleProductId = vRow.rows[0]!.product_id;
    sampleVariantId = vRow.rows[0]!.id;
  });

  afterAll(async () => {
    if (createdTicketIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
        [createdTicketIds]
      ).catch(() => undefined);
    }
    if (createdReturnIds.length > 0) {
      await migrator.query(
        "DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])",
        [createdReturnIds]
      ).catch(() => undefined);
    }
    if (createdOrderIds.length > 0) {
      await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [createdOrderIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [createdOrderIds]).catch(() => undefined);
    }
    if (createdCourierIds.length > 0) {
      await migrator.query("DELETE FROM commerce.courier_service_tiers WHERE courier_id = ANY($1::text[])", [createdCourierIds]).catch(() => undefined);
      await migrator.query("DELETE FROM commerce.couriers WHERE id = ANY($1::text[])", [createdCourierIds]).catch(() => undefined);
    }
    const postNotifs = await migrator.query<{ id: string }>("SELECT id FROM ops.notifications");
    const newNotifIds = postNotifs.rows.map((r) => r.id).filter((id) => !createdNotifIdsBefore.has(id));
    if (newNotifIds.length > 0) {
      await migrator.query("DELETE FROM ops.notifications WHERE id = ANY($1::text[])", [newNotifIds]).catch(() => undefined);
    }
    await opsCtx.close();
    await custCtx.close();
    redis.disconnect();
    await migrator.end();
  });

  it("blocks Basic Admin (403) and serves safe .csv, .html (escaped, zero <script>, nosniff), and .pdf exports with reports bell notifications", async () => {
    const startDate = "2026-12-01";
    const endDate = "2026-12-20";

    // Basic Admin blocked on all 3 formats for both Analytics & Reports exports
    for (const fmt of ["csv", "html", "pdf"] as const) {
      const a403 = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/analytics/export?startDate=${startDate}&endDate=${endDate}&format=${fmt}`,
        headers: { cookie: staff1Cookie },
      });
      expect(a403.statusCode).toBe(403);

      const r403 = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/reports/export",
        headers: { cookie: staff1Cookie },
        payload: { startDate, endDate, format: fmt },
      });
      expect(r403.statusCode).toBe(403);
    }

    // Seed an order with XSS/formula-like coupon string to prove escaping & neutralization
    const xssOrderId = `ord_w4_${generateNonSequentialId(16)}`;
    const xssOrderCode = `W4E-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    const enc = encryptPii(
      JSON.stringify({
        name: "Secret PII Name",
        email: "secret-pii@example.com",
        phone: "+62811999888777",
        address: "Jl. Rahasia 99",
        city: "Jakarta",
        province: "DKI Jakarta",
        postalCode: "12190",
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );
    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at,
         merchandise_subtotal_idr, discount_amount_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, coupon_code_snapshot,
         shipping_province, shipping_snapshot_enc, idempotency_key, created_at
       ) VALUES (
         $1,$2,$3,$4,'paid','qris','paid','SBX-W4',NOW() + INTERVAL '30 min',NOW(),
         500000,0,500000,15000,'flat_idr',2500,2500,'exclusive',11,55000,572500,
         'JNE','REG','=cmd|calc!<script>alert(1)</script>','DKI Jakarta',$5,$6,'2026-12-10T05:00:00.000Z'
       )`,
      [xssOrderId, `tok_w4_${generateNonSequentialId(16)}`, xssOrderCode, customerId, enc, `idem_w4_${generateNonSequentialId(16)}`]
    );
    createdOrderIds.push(xssOrderId);

    // Reports CSV: formula-neutralized + nosniff + attachment
    const rCsv = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate, endDate, format: "csv" },
    });
    expect(rCsv.statusCode).toBe(200);
    expect(String(rCsv.headers["x-content-type-options"])).toBe("nosniff");
    expect(String(rCsv.headers["content-disposition"])).toContain("attachment;");
    expect(rCsv.body).toContain("'=cmd|calc!<script>alert(1)</script>");

    // Reports HTML: entity-escaped, zero <script>, zero raw PII, nosniff, attachment
    const rHtml = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate, endDate, format: "html" },
    });
    expect(rHtml.statusCode).toBe(200);
    expect(String(rHtml.headers["content-type"])).toContain("text/html");
    expect(String(rHtml.headers["content-disposition"])).toContain("attachment;");
    expect(String(rHtml.headers["x-content-type-options"])).toBe("nosniff");
    expect(rHtml.body.toLowerCase()).not.toContain("<script");
    expect(rHtml.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(rHtml.body).not.toContain("Secret PII Name");
    expect(rHtml.body).not.toContain("secret-pii@example.com");

    // Reports PDF: valid PDF header + nosniff + attachment
    const rPdf = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate, endDate, format: "pdf" },
    });
    expect(rPdf.statusCode).toBe(200);
    expect(String(rPdf.headers["content-type"])).toContain("application/pdf");
    expect(String(rPdf.headers["x-content-type-options"])).toBe("nosniff");
    expect(rPdf.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Analytics HTML + PDF + CSV
    for (const fmt of ["csv", "html", "pdf"] as const) {
      const aRes = await opsCtx.app.inject({
        method: "GET",
        url: `/api/ops/analytics/export?startDate=${startDate}&endDate=${endDate}&format=${fmt}`,
        headers: { cookie: devCookie },
      });
      expect(aRes.statusCode).toBe(200);
      expect(String(aRes.headers["x-content-type-options"])).toBe("nosniff");
      expect(String(aRes.headers["content-disposition"])).toContain(`.${fmt}`);
      if (fmt === "html") expect(aRes.body.toLowerCase()).not.toContain("<script");
      if (fmt === "pdf") expect(aRes.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    }

    // Both Admin Manager & Developer bells see categorized 'reports' notifications
    for (const cookie of [managerCookie, devCookie]) {
      const bell = await opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/notifications",
        headers: { cookie },
      });
      expect(bell.statusCode).toBe(200);
      const data = bell.json() as {
        notifications: Array<{ category: string; eventType: string }>;
      };
      expect(data.notifications.some((n) => n.category === "reports" && n.eventType === "ANALYTICS_EXPORTED")).toBe(true);
      expect(data.notifications.some((n) => n.category === "reports" && n.eventType === "REPORT_GENERATED")).toBe(true);
    }
  });

  it("enforces Basic Admin 403 on technical courier mutations while allowing Admin Manager & Developer", async () => {
    const code = `W4${generateNonSequentialId(16).slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, "C")}`;
    const payload = {
      courierCode: code,
      courierName: "Wave 4 Courier",
      isActive: true,
      coverageRegion: "nationwide",
      trackingMode: "auto_awb",
      priority: 12,
      serviceTiers: [
        {
          tierName: "REG",
          pricingMode: "flat_idr",
          baseRateIdr: 16000,
          etaMinDays: 2,
          etaMaxDays: 4,
          isActive: true,
        },
      ],
      typedConfirmationToken: code,
    };

    const staffBlocked = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: staff1Cookie },
      payload,
    });
    expect(staffBlocked.statusCode).toBe(403);

    const rulesBlocked = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/settings",
      headers: { cookie: staff1Cookie },
      payload: {
        defaultRegion: "nationwide",
        autoAwbEnabled: true,
        freeShippingThresholdIdr: 1500000,
        insuranceRequiredAboveIdr: 2000000,
        typedConfirmationToken: "SHIPPING-RULES",
      },
    });
    expect(rulesBlocked.statusCode).toBe(403);

    const mgrOk = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload,
    });
    expect(mgrOk.statusCode).toBe(201);
    const createdId = (mgrOk.json() as { courier: { id: string } }).courier.id;
    createdCourierIds.push(createdId);

    const devOk = await opsCtx.app.inject({
      method: "PATCH",
      url: "/api/ops/couriers/settings",
      headers: { cookie: devCookie },
      payload: {
        defaultRegion: "nationwide",
        autoAwbEnabled: true,
        freeShippingThresholdIdr: 1500000,
        insuranceRequiredAboveIdr: 2000000,
        typedConfirmationToken: "SHIPPING-RULES",
      },
    });
    expect(devOk.statusCode).toBe(200);
  });

  it("returns live KPI counts from GET /api/ops/products", async () => {
    const res = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products",
      headers: { cookie: staff1Cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      products: unknown[];
      kpis: { total: number; active: number; lowStock: number; outOfStock: number; drafts: number };
    };
    expect(body.kpis.total).toBeGreaterThan(0);
    expect(body.kpis.active).toBeLessThanOrEqual(body.kpis.total);
    expect(typeof body.kpis.lowStock).toBe("number");
    expect(typeof body.kpis.outOfStock).toBe("number");
    expect(typeof body.kpis.drafts).toBe("number");
  });

  it("Wave 3 carry-over regression: customer re-submitting a Product Defect / Size Exchange ticket after a rejected return succeeds (201)", async () => {
    const orderId = `ord_w4r_${generateNonSequentialId(16)}`;
    const lookupCode = `WFR-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "R")}`;
    const itemId = `oit_w4r_${generateNonSequentialId(16)}`;
    const returnId = `ret_w4r_${generateNonSequentialId(16)}`;
    const returnCode = `RET-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "R")}`;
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
         'REF-W4R',NOW() + INTERVAL '30 min',NOW() - INTERVAL '3 days',NOW() - INTERVAL '2 days',
         750000,0,750000,20000,'flat_idr',2500,2500,'exclusive',11,82500,855000,
         'JNE','REG','DKI Jakarta',$5,$6
       )`,
      [orderId, `otk_w4r_${generateNonSequentialId(16)}`, lookupCode, customerId, enc, `idem_w4r_${generateNonSequentialId(16)}`]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,'Wave 4 Regression Sneaker','Compass','local','unisex','Black',42,750000,1,'')`,
      [itemId, orderId, sampleProductId, sampleVariantId]
    );
    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, return_code, order_id, order_item_id, user_id,
         request_type, reason, status, resolution_status
       ) VALUES ($1,$2,$2,$3,$4,$5,'refund','Initial photo blurry','rejected','rejected')`,
      [returnId, returnCode, orderId, itemId, customerId]
    );
    createdOrderIds.push(orderId);
    createdReturnIds.push(returnId);

    const resub = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { cookie: customerCookie },
      payload: {
        category: "product_defect",
        orderLookupCode: lookupCode,
        subject: "Re-submitted defect evidence",
        message: "Attaching clearer sole separation details after previous return rejection.",
      },
    });
    expect(resub.statusCode).toBe(201);
    const body = resub.json() as { id: string; orderLookupCode: string; status: string };
    expect(body.orderLookupCode).toBe(lookupCode);
    expect(body.status).toBe("open");
    createdTicketIds.push(body.id);
  });
});
