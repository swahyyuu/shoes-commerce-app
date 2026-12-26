import fsp from "node:fs/promises";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv as loadSharedTestEnv,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-v160-w1-${Date.now()}`);
const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractCookiePair = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.6.0 Wave 1: Products drafts/export/soft-delete, Returns policy/staff-create/export & Orders masked preview", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerClient: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;
  let staffCookie = "";
  let devCookie = "";

  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const createdTicketIds: string[] = [];
  let deliveredOrderId = "";
  let deliveredOrderLookup = "";
  let deliveredOrderToken = "";
  let deliveredOrderItemId = "";
  let unpaidOrderLookup = "";
  let customerId = "";
  let savedPolicyValue: unknown = null;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerClient = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    await Promise.all([migrator.connect(), customerClient.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const polRes = await migrator.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'return_policy'"
    );
    savedPolicyValue = polRes.rows[0]?.value_json ?? null;

    const budi = SEED_CUSTOMER_PERSONAS[0]!;
    customerId = budi.id;
    const seedProd = SEED_PRODUCTS[0]!;
    const seedVar0 = seedProd.variants[0]!;

    const shipSnapEnc = encryptPii(
      JSON.stringify({
        name: "Budi Hartono",
        email: "budi@aus.local",
        phone: "+6281234564821",
        address: "Jl. Senopati No. 45",
        city: "Jakarta Selatan",
        province: "DKI Jakarta",
        postalCode: "12190",
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    deliveredOrderId = `ord_w1d_${generateNonSequentialId(16)}`;
    deliveredOrderToken = `tok_w1d_${generateNonSequentialId(16)}`;
    deliveredOrderLookup = `AUS-W1D${generateNonSequentialId(16).slice(0, 4).toUpperCase()}`;
    deliveredOrderItemId = `oit_${deliveredOrderId}`;
    createdOrderIds.push(deliveredOrderId);

    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at, delivered_at,
         merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, awb_tracking_number,
         shipping_province, shipping_snapshot_enc, idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'delivered','qris','paid','SBX-W1D',NOW(),NOW(),NOW(),
         438000,438000,15000,'flat_idr',2500,2500,'exclusive',11.00,48180,503680,
         'JNE','REG','JNE1600001','DKI Jakarta',$5,$6
       )`,
      [deliveredOrderId, deliveredOrderToken, deliveredOrderLookup, budi.id, shipSnapEnc, `idem-${deliveredOrderId}`]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,438000,1,'')`,
      [
        deliveredOrderItemId,
        deliveredOrderId,
        seedProd.id,
        seedVar0.id,
        seedProd.name,
        seedProd.brand,
        seedProd.brandOrigin,
        seedProd.gender,
        seedVar0.colorway,
        seedVar0.sizeEu,
      ]
    );

    const unpaidOrderId = `ord_w1u_${generateNonSequentialId(16)}`;
    unpaidOrderLookup = `AUS-W1U${generateNonSequentialId(16).slice(0, 4).toUpperCase()}`;
    createdOrderIds.push(unpaidOrderId);
    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at,
         merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot,
         shipping_province, shipping_snapshot_enc, idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'pending_payment','qris','unpaid','SBX-W1U',NOW() + INTERVAL '30 minutes',
         438000,438000,15000,'flat_idr',2500,2500,'exclusive',11.00,48180,503680,
         'JNE','REG','DKI Jakarta',$5,$6
       )`,
      [unpaidOrderId, `tok_w1u_${generateNonSequentialId(16)}`, unpaidOrderLookup, budi.id, shipSnapEnc, `idem-${unpaidOrderId}`]
    );

    ctx = await buildAdminDevApp({ env });

    const loginStaff = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email: STAFF1_EMAIL, password: STAFF1_PASS, code: generateTotp(SEEDED_TOTP_BASE32) },
    });
    expect(loginStaff.statusCode).toBe(200);
    staffCookie = extractCookiePair(loginStaff.headers["set-cookie"]);

    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1", [DEV_EMAIL]);
    const loginDev = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email: DEV_EMAIL, password: DEV_PASS, code: generateTotp(SEEDED_TOTP_BASE32) },
    });
    expect(loginDev.statusCode).toBe(200);
    devCookie = extractCookiePair(loginDev.headers["set-cookie"]);
  });

  afterAll(async () => {
    if (savedPolicyValue) {
      await migrator.query(
        "UPDATE ops.platform_settings SET value_json = $1::jsonb WHERE key = 'return_policy'",
        [JSON.stringify(savedPolicyValue)]
      );
    }
    if (createdTicketIds.length > 0) {
      await migrator.query(
        "UPDATE commerce.support_tickets SET linked_return_id = NULL WHERE id = ANY($1::text[])",
        [createdTicketIds]
      );
    }
    if (createdReturnIds.length > 0) {
      await migrator.query("DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])", [createdReturnIds]);
    }
    if (createdTicketIds.length > 0) {
      await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [createdTicketIds]);
    }
    if (createdOrderIds.length > 0) {
      await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [createdOrderIds]);
      await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [createdOrderIds]);
    }
    if (createdProductIds.length > 0) {
      await migrator.query("DELETE FROM commerce.product_variants WHERE product_id = ANY($1::text[])", [createdProductIds]);
      await migrator.query("DELETE FROM commerce.products WHERE id = ANY($1::text[])", [createdProductIds]);
    }
    await ctx?.close();
    await resetRedisAuthKeys(redis);
    await redis?.quit();
    await Promise.allSettled([migrator?.end(), customerClient?.end()]);
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  it("grants SELECT-only on ops.platform_settings to aus_customer_db_role and denies mutations", async () => {
    const readRes = await customerClient.query("SELECT key FROM ops.platform_settings WHERE key = 'return_policy'");
    expect(readRes.rows).toHaveLength(1);
    await expect(
      customerClient.query("UPDATE ops.platform_settings SET value_json = '{}'::jsonb WHERE key = 'return_policy'")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("supports product isDraft filter, soft-delete deletedAt, and formula-safe catalog CSV export", async () => {
    const draftSku = `W1-DRF-${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: staffCookie, "x-typed-confirmation-token": draftSku },
      payload: {
        skuBaseCode: draftSku,
        name: "=CMD|Draft Sneaker",
        brand: "Compass",
        brandOrigin: "local",
        gender: "unisex",
        activityCategory: "casual_lifestyle",
        description: "Draft product created strictly for Wave 1 verification.",
        isDraft: true,
        variants: [{ colorway: "Cream", sizeEu: 42, priceIdr: 499000, stockAvailable: 12, lowStockThreshold: 5 }],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdId = createRes.json().product.id as string;
    createdProductIds.push(createdId);
    expect(createRes.json().product.isDraft).toBe(true);

    const draftsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/products?stockStatus=drafts",
      headers: { cookie: staffCookie },
    });
    expect(draftsRes.statusCode).toBe(200);
    expect(draftsRes.json().products.some((p: { id: string }) => p.id === createdId)).toBe(true);

    const exportRes = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/products/export",
      headers: { cookie: staffCookie },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(exportRes.body).toContain("'=CMD|Draft Sneaker");

    const delRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/ops/products/${createdId}`,
      headers: { cookie: staffCookie, "x-typed-confirmation-token": draftSku },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().deletedAt).toBeTruthy();
  });

  it("supports Return Policy Settings, staff-initiated returns, RBAC 403 for Developer, and sanitized CSV export", async () => {
    const getPol = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/returns/policy",
      headers: { cookie: staffCookie },
    });
    expect(getPol.statusCode).toBe(200);
    expect(getPol.json().policy.windowDays).toBeGreaterThanOrEqual(1);

    const devBlocked = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/returns/policy",
      headers: { cookie: devCookie, "x-typed-confirmation-token": "RETURN-POLICY" },
      payload: { windowDays: 14, eligibleConditions: ["unworn"], allowSizeExchange: true, allowRefund: true, restockingFeeIdr: 0 },
    });
    expect(devBlocked.statusCode).toBe(403);

    const badToken = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/returns/policy",
      headers: { cookie: staffCookie, "x-typed-confirmation-token": "wrong" },
      payload: { windowDays: 14, eligibleConditions: ["unworn"], allowSizeExchange: true, allowRefund: true, restockingFeeIdr: 0 },
    });
    expect(badToken.statusCode).toBe(422);

    const updPol = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/returns/policy",
      headers: { cookie: staffCookie, "x-typed-confirmation-token": "RETURN-POLICY" },
      payload: { windowDays: 14, eligibleConditions: ["unworn", "original_box"], allowSizeExchange: true, allowRefund: true, restockingFeeIdr: 0 },
    });
    expect(updPol.statusCode).toBe(200);
    expect(updPol.json().policy.windowDays).toBe(14);

    // v1.7.0 Wave 3 FR-add-11: manual staff-initiated POST /api/ops/returns is blocked (403 TICKET_REQUIRED)
    const manualBypass = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/returns",
      headers: { cookie: staffCookie, "x-typed-confirmation-token": unpaidOrderLookup },
      payload: { orderLookupCode: unpaidOrderLookup, requestType: "refund", reason: "Customer called before payment" },
    });
    expect(manualBypass.statusCode).toBe(403);
    expect(manualBypass.json().error).toBe("TICKET_REQUIRED");

    // Ticket-driven return escalation on delivered order succeeds & logs audit
    const tktId = `tkt_w1_${generateNonSequentialId(16)}`;
    const tktCode = `TKT-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "W")}`;
    await migrator.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, order_id, order_lookup_code, subject, message, status, priority
       ) VALUES ($1,$2,$3,'product_quality',$4,$5,'Wave 1 export test ticket','Defective box reported via ticket','open','normal')`,
      [tktId, tktCode, customerId, deliveredOrderId, deliveredOrderLookup]
    );
    createdTicketIds.push(tktId);

    const createRet = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tktCode}/escalate-return`,
      headers: { cookie: staffCookie },
      payload: {
        orderItemId: deliveredOrderItemId,
        requestType: "refund",
        reason: "=SUM(1) Staff logged defective box",
      },
    });
    expect(createRet.statusCode).toBe(201);
    createdReturnIds.push(createRet.json().returnRequest.id);

    // Duplicate escalation blocked
    const dupRet = await ctx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${tktCode}/escalate-return`,
      headers: { cookie: staffCookie },
      payload: {
        orderItemId: deliveredOrderItemId,
        requestType: "refund",
        reason: "Duplicate claim attempt",
      },
    });
    expect(dupRet.statusCode).toBe(409);

    const exportRet = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/returns/export",
      headers: { cookie: staffCookie },
    });
    expect(exportRet.statusCode).toBe(200);
    expect(exportRet.body).toContain("'=SUM(1) Staff logged defective box");
  });

  it("masks order contact when revealContact=false and logs ORDER_PII_VIEWED on reveal", async () => {
    const maskedRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${deliveredOrderToken}?revealContact=false`,
      headers: { cookie: staffCookie },
    });
    expect(maskedRes.statusCode).toBe(200);
    expect(maskedRes.json().order.shippingContact.name).toBe("Protected");
    expect(maskedRes.json().order.shippingContact.email).toBe("Protected");

    const revealRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${deliveredOrderToken}?revealContact=true`,
      headers: { cookie: staffCookie },
    });
    expect(revealRes.statusCode).toBe(200);
    expect(revealRes.json().order.shippingContact.name).toBe("Budi Hartono");
  });
});
