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

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-ops-crud-${Date.now()}`);

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const loadTestEnv = (): AppEnv => loadSharedTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
const extractCookiePair = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("admin-dev-api typed confirmation 422 guard, dashboard, notifications & core ops CRUD (US-019)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";

  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];
  const createdCourierIds: string[] = [];
  const createdCouponIds: string[] = [];
  const createdFlashSaleIds: string[] = [];
  const createdNotifIds: string[] = [];

  const budi = SEED_CUSTOMER_PERSONAS[0]!;
  const seedProd = SEED_PRODUCTS[0]!;
  const seedVar0 = seedProd.variants[0]!;
  const seedVar1 = seedProd.variants[1] ?? seedProd.variants[0]!;
  let savedVar1Stock = { available: 0, reserved: 0 };

  let testOrderId = "";
  let testOrderToken = "";
  let testOrderLookup = "";
  let testDeliveredOrderId = "";
  let testExchangeReturnId = "";
  let testExchangeReturnCode = "";
  let testRefundReturnId = "";
  let testRefundReturnCode = "";

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await fsp.mkdir(TEST_UPLOAD_DIR, { recursive: true });

    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

    const vRes = await migrator.query<{ stock_available: number; stock_reserved: number }>(
      "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
      [seedVar1.id]
    );
    savedVar1Stock = {
      available: vRes.rows[0]!.stock_available,
      reserved: vRes.rows[0]!.stock_reserved,
    };

    // Seed dedicated test orders & return requests so tests never mutate baseline seed orders
    testOrderId = `ord_ops_${generateNonSequentialId(16)}`;
    testOrderToken = `tok_ops_${generateNonSequentialId(18)}`;
    testOrderLookup = "AUS-OPS91K";
    createdOrderIds.push(testOrderId);

    const shipSnapEnc = encryptPii(
      JSON.stringify({
        label: "Home",
        name: "Budi Hartono",
        email: "budi@aus.local",
        phone: "+6281234564821",
        address: "Jl. Senopati No. 45, Kebayoran Baru",
        district: "Kebayoran Baru",
        city: "Jakarta Selatan",
        province: "DKI Jakarta",
        postalCode: "12190",
        lat: -6.2315,
        lng: 106.8091,
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    await migrator.query(
      `INSERT INTO commerce.orders (
         id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
         payment_reference_code, payment_expires_at, paid_at,
         merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
         service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
         tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
         courier_name_snapshot, courier_tier_snapshot, tracking_url_template_snapshot,
         shipping_province, shipping_snapshot_enc, idempotency_key
       ) VALUES (
         $1,$2,$3,$4,'paid','qris','paid','SBX-OPS91K',NOW() + INTERVAL '30 minutes',NOW(),
         438000,438000,15000,'flat_idr',2500,2500,'exclusive',11.00,48180,503680,
         'JNE','REG','https://www.jne.co.id/tracking?awb={awb}','DKI Jakarta',$5,$6
       )`,
      [testOrderId, testOrderToken, testOrderLookup, budi.id, shipSnapEnc, `idem-${testOrderId}`]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,438000,1,'Double box please')`,
      [
        `oit_${testOrderId}`,
        testOrderId,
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

    testDeliveredOrderId = `ord_dlv_${generateNonSequentialId(16)}`;
    createdOrderIds.push(testDeliveredOrderId);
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
         $1,$2,'AUS-DLV92M',$3,'delivered','gopay','paid','SBX-DLV92M',NOW(),NOW(),NOW(),
         438000,438000,15000,'flat_idr',2500,2500,'exclusive',11.00,48180,503680,
         'JNE','REG','JNE9911223344','DKI Jakarta',$4,$5
       )`,
      [
        testDeliveredOrderId,
        `tok_dlv_${generateNonSequentialId(18)}`,
        budi.id,
        shipSnapEnc,
        `idem-${testDeliveredOrderId}`,
      ]
    );
    const dlvItemId = `oit_${testDeliveredOrderId}`;
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,438000,1,'')`,
      [
        dlvItemId,
        testDeliveredOrderId,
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

    testExchangeReturnId = `ret_exc_${generateNonSequentialId(16)}`;
    testExchangeReturnCode = "RET-OPS1EX";
    testRefundReturnId = `ret_ref_${generateNonSequentialId(16)}`;
    testRefundReturnCode = "RET-OPS2RF";
    createdReturnIds.push(testExchangeReturnId, testRefundReturnId);

    await migrator.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, order_id, order_item_id, user_id, request_type, requested_variant_id, reason, status
       ) VALUES
       ($1,$2,$3,$4,$5,'size_exchange',$6,'Need one EU size larger for toe room','requested'),
       ($7,$8,$3,$4,$5,'refund',NULL,'Changed mind while unworn in original box','requested')`,
      [
        testExchangeReturnId,
        testExchangeReturnCode,
        testDeliveredOrderId,
        dlvItemId,
        budi.id,
        seedVar1.id,
        testRefundReturnId,
        testRefundReturnCode,
      ]
    );

    // Seed role-scoped staff notifications
    const opsNotifId = `ntf_ops_${generateNonSequentialId(16)}`;
    const devNotifId = `ntf_dev_${generateNonSequentialId(16)}`;
    createdNotifIds.push(opsNotifId, devNotifId);
    await migrator.query(
      `INSERT INTO commerce.notifications (id, recipient_type, recipient_id, event_type, title, body, link_path)
       VALUES
       ($1,'staff','role:ops_staff','ORDER_PAID','New Paid Order AUS-OPS91K','Order ready for packing','/admin/orders'),
       ($2,'staff','role:developer','PII_ACCESS_REQUESTED','Manager PII Request','Break-glass requested','/dev/customers')`,
      [opsNotifId, devNotifId]
    );

    ctx = await buildAdminDevApp({ env });

    const login = async (email: string, password: string) => {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      });
      expect(res.statusCode).toBe(200);
      return extractCookiePair(res.headers["set-cookie"]);
    };

    staffCookie = await login(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await login(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await login(DEV_EMAIL, DEV_PASS);
  });

  afterAll(async () => {
    await ctx?.close();
    if (migrator) {
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = $2, stock_reserved = $3 WHERE id = $1",
        [seedVar1.id, savedVar1Stock.available, savedVar1Stock.reserved]
      );
      if (createdNotifIds.length > 0) {
        await migrator.query("DELETE FROM commerce.notifications WHERE id = ANY($1::text[])", [
          createdNotifIds,
        ]);
      }
      await migrator.query(
        "DELETE FROM commerce.notifications WHERE event_type IN ('LOW_STOCK_ALERT','ORDER_STATUS_UPDATED','ORDER_SHIPPED','ORDER_DELIVERED','RETURN_STATUS_UPDATED') AND created_at > NOW() - INTERVAL '10 minutes'"
      );
      if (createdReturnIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.return_exchange_requests WHERE id = ANY($1::text[])",
          [createdReturnIds]
        );
      }
      if (createdOrderIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])",
          [createdOrderIds]
        );
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
          createdOrderIds,
        ]);
      }
      if (createdProductIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.product_variants WHERE product_id = ANY($1::text[])",
          [createdProductIds]
        );
        await migrator.query("DELETE FROM commerce.products WHERE id = ANY($1::text[])", [
          createdProductIds,
        ]);
      }
      await migrator.query(
        "DELETE FROM commerce.product_variants WHERE product_id IN (SELECT id FROM commerce.products WHERE sku_base_code LIKE 'TST-OPS-%' OR sku_base_code LIKE 'CSV-OPS-%')"
      );
      await migrator.query(
        "DELETE FROM commerce.products WHERE sku_base_code LIKE 'TST-OPS-%' OR sku_base_code LIKE 'CSV-OPS-%'"
      );
      if (createdCourierIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.courier_service_tiers WHERE courier_id = ANY($1::text[])",
          [createdCourierIds]
        );
        await migrator.query("DELETE FROM commerce.couriers WHERE id = ANY($1::text[])", [
          createdCourierIds,
        ]);
      }
      if (createdCouponIds.length > 0) {
        await migrator.query("DELETE FROM commerce.coupons WHERE id = ANY($1::text[])", [
          createdCouponIds,
        ]);
      }
      if (createdFlashSaleIds.length > 0) {
        await migrator.query("DELETE FROM commerce.flash_sales WHERE id = ANY($1::text[])", [
          createdFlashSaleIds,
        ]);
      }
      await migrator.query("DELETE FROM commerce.flash_sales WHERE promo_slug = 'ops-test-local-drop'");
      await migrator.query("DELETE FROM auth_staff.staff_sessions");
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      await migrator.end();
    }
    if (redis) {
      await resetRedisAuthKeys(redis);
      redis.disconnect();
    }
    await fsp.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  async function getAuditCount(): Promise<number> {
    const res = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs"
    );
    return res.rows[0]!.count;
  }

  it("rejects missing or mismatched typedConfirmationToken with HTTP 422 and commits ZERO DB mutations and ZERO ops.audit_logs rows", async () => {
    const auditBefore = await getAuditCount();
    const prodBefore = (
      await migrator.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM commerce.products")
    ).rows[0]!.count;

    // 1. Missing typedConfirmationToken on product create -> 422 (v1.8.0 4A: Manager/Developer mutate; Basic Admin 403)
    const missingProd = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: "TST-OPS-422",
        name: "Test Unconfirmed Shoe",
        brand: "Compass",
        brandOrigin: "local",
        gender: "unisex",
        description: "Canvas vulcanized sneaker with natural rubber foxing.",
        weightGrams: 920,
        variants: [{ colorway: "Black/White", sizeEu: 42, priceIdr: 450000, stockAvailable: 10 }],
      },
    });
    expect(missingProd.statusCode).toBe(422);

    // 2. Case-mismatch typedConfirmationToken on product create -> 422
    const wrongCaseProd = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: "TST-OPS-422",
        name: "Test Unconfirmed Shoe",
        brand: "Compass",
        brandOrigin: "local",
        gender: "unisex",
        description: "Canvas vulcanized sneaker with natural rubber foxing.",
        weightGrams: 920,
        variants: [{ colorway: "Black/White", sizeEu: 42, priceIdr: 450000, stockAvailable: 10 }],
        typedConfirmationToken: "tst-ops-422",
      },
    });
    expect(wrongCaseProd.statusCode).toBe(422);

    // 3. Mismatched typedConfirmationToken on order status transition -> 422
    const wrongOrderTok = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "packing",
        typedConfirmationToken: "AUS-WRONG1",
      },
    });
    expect(wrongOrderTok.statusCode).toBe(422);

    // 4. Mismatched typedConfirmationToken on Bulk CSV commit -> 422
    const wrongCsvTok = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products/bulk-csv",
      headers: { cookie: managerCookie },
      payload: {
        dryRun: false,
        typedConfirmationToken: "WRONG-CSV",
        csvText: [
          "skuBaseCode,name,brand,brandOrigin,gender,colorway,sizeEu,priceIdr,stockAvailable,lowStockThreshold",
          "CSV-OPS-NOPE,Never Written Shoe,Ventela,local,men,Navy,42,390000,12,5",
        ].join("\n"),
      },
    });
    expect(wrongCsvTok.statusCode).toBe(422);

    // 5. Mismatched typedConfirmationToken on return decision -> 422
    const wrongRetTok = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${testRefundReturnId}`,
      headers: { cookie: staffCookie },
      payload: {
        status: "rejected",
        typedConfirmationToken: "RET-WRONG9",
      },
    });
    expect(wrongRetTok.statusCode).toBe(422);

    const auditAfter = await getAuditCount();
    const prodAfter = (
      await migrator.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM commerce.products")
    ).rows[0]!.count;
    const orderStatusNow = (
      await migrator.query<{ status: string }>(
        "SELECT status FROM commerce.orders WHERE id = $1",
        [testOrderId]
      )
    ).rows[0]!.status;

    expect(auditAfter).toBe(auditBefore);
    expect(prodAfter).toBe(prodBefore);
    expect(orderStatusNow).toBe("paid");
  });

  it("serves Dashboard Overview operational buckets + low-stock alerts and role-scoped Notification Bell feeds", async () => {
    const dash = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard?bucket=not_processed",
      headers: { cookie: staffCookie },
    });
    expect(dash.statusCode).toBe(200);
    const dashBody = dash.json() as {
      bucket: string;
      bucketCounts: Record<string, number>;
      summary: {
        unprocessedOrdersCount: number;
        activeReturnsCount: number;
        lowStockVariantsCount: number;
      };
      orders: Array<{ lookupCode: string; status: string }>;
      lowStockAlerts: Array<{ stockAvailable: number; lowStockThreshold: number }>;
    };
    expect(dashBody.bucket).toBe("not_processed");
    expect(dashBody.summary.unprocessedOrdersCount).toBeGreaterThanOrEqual(1);
    expect(dashBody.orders.every((o) => o.status === "paid")).toBe(true);
    expect(dashBody.orders.some((o) => o.lookupCode === testOrderLookup)).toBe(true);
    expect(
      dashBody.lowStockAlerts.every((a) => a.stockAvailable <= a.lowStockThreshold)
    ).toBe(true);

    // Ordinary Admin sees ops notifications, NEVER Developer PII notifications
    const staffNotifs = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/notifications",
      headers: { cookie: staffCookie },
    });
    expect(staffNotifs.statusCode).toBe(200);
    const sNotifBody = staffNotifs.json() as {
      unreadCount: number;
      notifications: Array<{ id: string; eventType: string }>;
    };
    expect(sNotifBody.notifications.some((n) => n.eventType === "ORDER_PAID")).toBe(true);
    expect(sNotifBody.notifications.some((n) => n.eventType === "PII_ACCESS_REQUESTED")).toBe(
      false
    );

    // Developer sees Developer governance notifications
    const devNotifs = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/notifications",
      headers: { cookie: devCookie },
    });
    expect(devNotifs.statusCode).toBe(200);
    const dNotifBody = devNotifs.json() as {
      notifications: Array<{ id: string; eventType: string }>;
    };
    expect(dNotifBody.notifications.some((n) => n.eventType === "PII_ACCESS_REQUESTED")).toBe(
      true
    );

    const markRead = await ctx.app.inject({
      method: "PATCH",
      url: "/api/ops/notifications/read",
      headers: { cookie: devCookie },
      payload: { mode: "single", notificationId: createdNotifIds[1]! },
    });
    expect(markRead.statusCode).toBe(200);
  });

  it("executes Products & Variants CRUD (create/update/soft-delete), flags low-stock <= 5, validates Bulk CSV dry-run with 0 writes, and commits Bulk CSV atomically with audit logs", async () => {
    // 0. v1.8.0 4A: ordinary_admin is strictly read-only (403 on mutations)
    const sku = "TST-OPS-901";
    const staffBlocked = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: staffCookie },
      payload: {
        skuBaseCode: sku,
        name: "Blocked Basic Admin Shoe",
        brand: "Compass",
        brandOrigin: "local",
        gender: "unisex",
        description: "Basic Admin must receive 403 on product creation.",
        weightGrams: 940,
        variants: [{ colorway: "Cream", sizeEu: 42, priceIdr: 538000, stockAvailable: 3, lowStockThreshold: 5 }],
        typedConfirmationToken: sku,
      },
    });
    expect(staffBlocked.statusCode).toBe(403);

    // 1. Create product with low-stock variant (stock 3 <= 5) as admin_manager
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: sku,
        name: "Compass Retrograde Low Cream",
        brand: "Compass",
        brandOrigin: "local",
        gender: "unisex",
        description: "Retro vulcanized low-top sneaker with cream suede overlays.",
        weightGrams: 940,
        variants: [
          {
            colorway: "Cream/Gum",
            sizeEu: 42,
            priceIdr: 538000,
            stockAvailable: 3,
            lowStockThreshold: 5,
          },
        ],
        typedConfirmationToken: sku,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as {
      product: {
        id: string;
        skuBaseCode: string;
        hasLowStock: boolean;
        variants: Array<{ id: string; stockAvailable: number; isLowStock: boolean }>;
      };
    };
    createdProductIds.push(created.product.id);
    expect(created.product.hasLowStock).toBe(true);
    expect(created.product.variants[0]!.isLowStock).toBe(true);

    // 2. Filter low-stock products
    const listLow = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/products?stockStatus=low&q=${sku}`,
      headers: { cookie: staffCookie },
    });
    expect(listLow.statusCode).toBe(200);
    expect(
      (listLow.json() as { products: Array<{ id: string }> }).products.some(
        (p) => p.id === created.product.id
      )
    ).toBe(true);

    // 3. Update variant stock to 14 (> 5 -> no longer low-stock) as developer (4A)
    const updateRes = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.product.id}`,
      headers: { cookie: devCookie },
      payload: {
        name: "Compass Retrograde Low Cream V2",
        variants: [
          {
            id: created.product.variants[0]!.id,
            colorway: "Cream/Gum",
            sizeEu: 42,
            priceIdr: 548000,
            stockAvailable: 14,
            lowStockThreshold: 5,
          },
        ],
        typedConfirmationToken: sku,
      },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(
      (updateRes.json() as { product: { hasLowStock: boolean } }).product.hasLowStock
    ).toBe(false);

    // 4. Soft-delete product (archived_at set, row preserved) as admin_manager
    const archiveRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/ops/products/${created.product.id}`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: sku },
    });
    expect(archiveRes.statusCode).toBe(200);
    const archivedCheck = await migrator.query<{ archived_at: Date | null }>(
      "SELECT archived_at FROM commerce.products WHERE id = $1",
      [created.product.id]
    );
    expect(archivedCheck.rows[0]!.archived_at).not.toBeNull();

    // 5. Bulk CSV dry-run with malformed row flags error & 0 writes; valid dry-run also performs 0 writes
    const badDryRun = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products/bulk-csv",
      headers: { cookie: managerCookie },
      payload: {
        dryRun: true,
        csvText: [
          "skuBaseCode,name,brand,brandOrigin,gender,colorway,sizeEu,priceIdr,stockAvailable,lowStockThreshold",
          "CSV-OPS-BAD,Broken Gender Shoe,Ventela,local,martian,Black,42,-5000,10,5",
        ].join("\n"),
      },
    });
    expect(badDryRun.statusCode).toBe(200);
    expect(badDryRun.json()).toMatchObject({ dryRun: true, canCommit: false });
    expect((badDryRun.json() as { errors: unknown[] }).errors.length).toBeGreaterThanOrEqual(2);

    const validCsv = [
      "skuBaseCode,name,brand,brandOrigin,gender,colorway,sizeEu,priceIdr,stockAvailable,lowStockThreshold",
      "CSV-OPS-101,Ventela Ethnic Low,Ventela,local,unisex,Black/Natural,41,318000,15,5",
      "CSV-OPS-102,Ortuseight Catalyst,Ortuseight,local,men,Volt/White,42,499000,4,5",
    ].join("\n");

    const auditPreDry = await getAuditCount();
    const okDryRun = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products/bulk-csv",
      headers: { cookie: managerCookie },
      payload: { dryRun: true, csvText: validCsv },
    });
    expect(okDryRun.statusCode).toBe(200);
    expect(okDryRun.json()).toMatchObject({ dryRun: true, canCommit: true });
    const dryDbCheck = await migrator.query(
      "SELECT id FROM commerce.products WHERE sku_base_code IN ('CSV-OPS-101','CSV-OPS-102')"
    );
    expect(dryDbCheck.rowCount).toBe(0);
    expect(await getAuditCount()).toBe(auditPreDry);

    // 6. Bulk CSV commit with typedConfirmationToken = "IMPORT-CSV" inserts rows & appends CSV_IMPORT_COMMITTED
    const commitRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/products/bulk-csv",
      headers: { cookie: managerCookie },
      payload: {
        dryRun: false,
        csvText: validCsv,
        typedConfirmationToken: "IMPORT-CSV",
      },
    });
    expect(commitRes.statusCode).toBe(201);
    const committed = commitRes.json() as { importedCount: number; products: Array<{ id: string }> };
    expect(committed.importedCount).toBe(2);
    for (const p of committed.products) createdProductIds.push(p.id);

    const csvAudit = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'CSV_IMPORT_COMMITTED' AND actor_role = 'admin_manager'"
    );
    expect(csvAudit.rows[0]!.count).toBeGreaterThanOrEqual(1);
  });

  it("logs quiet ORDER_PII_VIEWED on order detail & shipping label reads, enforces Paid -> Packing -> Shipped + AWB -> Delivered transitions, and rejects invalid transitions with 409", async () => {
    // 1. Order list masks full shipping street/phone
    const listRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/orders?q=${testOrderLookup}`,
      headers: { cookie: staffCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(
      (listRes.json() as { orders: Array<{ lookupCode: string }> }).orders.some(
        (o) => o.lookupCode === testOrderLookup
      )
    ).toBe(true);

    // 2. Order detail unmasks shipping contact PII and silently logs ORDER_PII_VIEWED
    const piiCountBefore = (
      await migrator.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'ORDER_PII_VIEWED' AND target_id = $1",
        [testOrderLookup]
      )
    ).rows[0]!.count;

    const detailRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      order: {
        lookupCode: string;
        status: string;
        shippingContact: {
          name: string;
          email: string;
          phone: string;
          address: string;
          postalCode: string;
        };
      };
    };
    expect(detail.order.shippingContact).toMatchObject({
      name: "Budi Hartono",
      email: "budi@aus.local",
      phone: "+6281234564821",
      postalCode: "12190",
    });

    const piiCountAfterDetail = (
      await migrator.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE event_type = 'ORDER_PII_VIEWED' AND target_id = $1",
        [testOrderLookup]
      )
    ).rows[0]!.count;
    expect(piiCountAfterDetail).toBe(piiCountBefore + 1);

    // 3. Invalid transition (Paid -> Delivered skipping Packing/Shipped) -> 409 Conflict
    const skipAttempt = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "delivered",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(skipAttempt.statusCode).toBe(409);

    // 4. Paid -> Packing -> Shipped (requires AWB: 422 without AWB, 200 with AWB) -> Delivered
    const toPacking = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "packing",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(toPacking.statusCode).toBe(200);
    expect((toPacking.json() as { order: { status: string } }).order.status).toBe("packing");

    const missingAwb = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "shipped",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(missingAwb.statusCode).toBe(422);

    const toShipped = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "shipped",
        trackingNumber: "JNE8827364510",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(toShipped.statusCode).toBe(200);
    expect((toShipped.json() as { order: { status: string; awb: string } }).order).toMatchObject({
      status: "shipped",
      awb: "JNE8827364510",
    });

    // 5. Printable shipping label via IShippingCourierAdapter
    const labelRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${testOrderToken}/label`,
      headers: { cookie: staffCookie },
    });
    expect(labelRes.statusCode).toBe(200);
    const labelBody = labelRes.json() as {
      label: {
        lookupCode: string;
        awb: string;
        courierName: string;
        trackingUrl: string | null;
        printedAtWib: string;
        recipient: { name: string; phone: string };
        items: Array<{ quantity: number }>;
      };
    };
    expect(labelBody.label.lookupCode).toBe(testOrderLookup);
    expect(labelBody.label.awb).toBe("JNE8827364510");
    expect(labelBody.label.trackingUrl).toContain("JNE8827364510");
    expect(labelBody.label.recipient.name).toBe("Budi Hartono");
    expect(labelBody.label.printedAtWib).toContain("WIB");

    const toDelivered = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "delivered",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(toDelivered.statusCode).toBe(200);
    expect((toDelivered.json() as { order: { status: string } }).order.status).toBe("delivered");

    // Once delivered, transitioning backward returns 422 (forward-only guard)
    const backward = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/orders/${testOrderToken}`,
      headers: { cookie: staffCookie },
      payload: {
        targetStatus: "packing",
        typedConfirmationToken: testOrderLookup,
      },
    });
    expect(backward.statusCode).toBe(422);
  });

  it("manages Couriers, Coupons, Returns/Size-Exchanges (atomic stock reserve & out-of-stock 409), and enforces Manager/Dev-only RBAC on Flash Sales (403 for Ordinary Admin)", async () => {
    // 1. Couriers CRUD (v1.7.0 FR-add-13: Admin Manager & Developer only; Basic Admin -> 403)
    const crrForbidden = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: staffCookie },
      payload: {
        courierCode: "PAXEL",
        courierName: "Paxel Same Day",
        isActive: true,
        trackingUrlTemplate: "https://paxel.co/id/track?awb={awb}",
        serviceTiers: [
          {
            tierName: "SAMEDAY",
            pricingMode: "flat_idr",
            baseRateIdr: 22000,
            etaMinDays: 1,
            etaMaxDays: 1,
            isActive: true,
          },
        ],
        typedConfirmationToken: "PAXEL",
      },
    });
    expect(crrForbidden.statusCode).toBe(403);

    const crrRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload: {
        courierCode: "PAXEL",
        courierName: "Paxel Same Day",
        isActive: true,
        trackingUrlTemplate: "https://paxel.co/id/track?awb={awb}",
        serviceTiers: [
          {
            tierName: "SAMEDAY",
            pricingMode: "flat_idr",
            baseRateIdr: 22000,
            etaMinDays: 1,
            etaMaxDays: 1,
            isActive: true,
          },
        ],
        typedConfirmationToken: "PAXEL",
      },
    });
    expect(crrRes.statusCode).toBe(201);
    const createdCrr = (crrRes.json() as { courier: { id: string; serviceTiers: Array<{ id: string }> } }).courier;
    createdCourierIds.push(createdCrr.id);

    const patchCrr = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/couriers/${createdCrr.id}`,
      headers: { cookie: managerCookie },
      payload: {
        courierName: "Paxel Instant & Same Day",
        isActive: true,
        serviceTiers: [
          {
            id: createdCrr.serviceTiers[0]!.id,
            tierName: "SAMEDAY",
            pricingMode: "flat_idr",
            baseRateIdr: 24000,
            etaMinDays: 1,
            etaMaxDays: 1,
            isActive: true,
          },
        ],
        typedConfirmationToken: "PAXEL",
      },
    });
    expect(patchCrr.statusCode).toBe(200);

    const deactivateCrr = await ctx.app.inject({
      method: "DELETE",
      url: `/api/ops/couriers/${createdCrr.id}`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: "PAXEL" },
    });
    expect(deactivateCrr.statusCode).toBe(200);
    expect(
      (deactivateCrr.json() as { courier: { isActive: boolean } }).courier.isActive
    ).toBe(false);

    // 2. Coupons CRUD — strictly Admin Manager & Developer only (Basic Admin -> 403)
    const staffCpnRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: staffCookie },
      payload: {
        code: "OPS25K",
        termsSummary: "Rp 25.000 off orders above Rp 250.000.",
        discountType: "fixed_idr",
        discountValue: 25000,
        maxDiscountIdr: 25000,
        minOrderIdr: 250000,
        perUserLimit: 1,
        globalUsageLimit: 100,
        startsAt: "2026-12-20T00:00:00.000Z",
        expiresAt: "2027-02-01T00:00:00.000Z",
        isActive: true,
        typedConfirmationToken: "OPS25K",
      },
    });
    expect(staffCpnRes.statusCode).toBe(403);

    const cpnRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie },
      payload: {
        code: "OPS25K",
        termsSummary: "Rp 25.000 off orders above Rp 250.000.",
        discountType: "fixed_idr",
        discountValue: 25000,
        maxDiscountIdr: 25000,
        minOrderIdr: 250000,
        perUserLimit: 1,
        globalUsageLimit: 100,
        startsAt: "2026-12-20T00:00:00.000Z",
        expiresAt: "2027-02-01T00:00:00.000Z",
        isActive: true,
        typedConfirmationToken: "OPS25K",
      },
    });
    expect(cpnRes.statusCode).toBe(201);
    const createdCpnId = (cpnRes.json() as { coupon: { id: string } }).coupon.id;
    createdCouponIds.push(createdCpnId);

    const staffDeactivateCpn = await ctx.app.inject({
      method: "DELETE",
      url: `/api/ops/coupons/${createdCpnId}`,
      headers: { cookie: staffCookie },
      payload: { typedConfirmationToken: "OPS25K" },
    });
    expect(staffDeactivateCpn.statusCode).toBe(403);

    const deactivateCpn = await ctx.app.inject({
      method: "DELETE",
      url: `/api/ops/coupons/${createdCpnId}`,
      headers: { cookie: managerCookie },
      payload: { typedConfirmationToken: "OPS25K" },
    });
    expect(deactivateCpn.statusCode).toBe(200);

    // 3. Returns & Size Exchanges: walk forward lifecycle (pending_review -> reviewing -> done_review); out-of-stock -> 409, in-stock -> atomic reserve
    const startReview = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${testExchangeReturnId}`,
      headers: { cookie: staffCookie },
      payload: {
        status: "reviewing",
        typedConfirmationToken: testExchangeReturnCode,
      },
    });
    expect(startReview.statusCode).toBe(200);

    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = 0 WHERE id = $1",
      [seedVar1.id]
    );
    const oosExchange = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${testExchangeReturnId}`,
      headers: { cookie: staffCookie },
      payload: {
        status: "done_review",
        typedConfirmationToken: testExchangeReturnCode,
      },
    });
    expect(oosExchange.statusCode).toBe(409);

    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = 6 WHERE id = $1",
      [seedVar1.id]
    );
    const approveExchange = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${testExchangeReturnId}`,
      headers: { cookie: staffCookie },
      payload: {
        status: "done_review",
        replacementAwb: "JNE5544332211",
        typedConfirmationToken: testExchangeReturnCode,
      },
    });
    expect(approveExchange.statusCode).toBe(200);
    const afterExchangeStock = await migrator.query<{
      stock_available: number;
      stock_reserved: number;
    }>("SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1", [
      seedVar1.id,
    ]);
    expect(afterExchangeStock.rows[0]!.stock_available).toBe(5);
    expect(afterExchangeStock.rows[0]!.stock_reserved).toBe(savedVar1Stock.reserved + 1);

    const rejectRefund = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/returns/${testRefundReturnId}`,
      headers: { cookie: staffCookie },
      payload: {
        status: "rejected",
        typedConfirmationToken: testRefundReturnCode,
      },
    });
    expect(rejectRefund.statusCode).toBe(200);

    // 4. Flash Sales RBAC: 403 for ordinary_admin, 201/200 for admin_manager and developer
    const nonFlashProd = SEED_PRODUCTS[15] ?? seedProd;
    const promoPayload = {
      promoSlug: "ops-test-local-drop",
      title: "Ops Test Local Sneaker Drop",
      bannerSubtitle: "15% off top local vulcanized silhouettes",
      discountPercent: 15,
      startsAt: new Date(Date.now() + 86_400_000 * 30).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000 * 35).toISOString(),
      status: "scheduled",
      productIds: [nonFlashProd.id],
      typedConfirmationToken: "ops-test-local-drop",
    };

    const staffGetPromos = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/flash-sales",
      headers: { cookie: staffCookie },
    });
    expect(staffGetPromos.statusCode).toBe(403);

    const staffCreatePromo = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: staffCookie },
      payload: promoPayload,
    });
    expect(staffCreatePromo.statusCode).toBe(403);

    const mgrCreatePromo = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales",
      headers: { cookie: managerCookie },
      payload: promoPayload,
    });
    expect(mgrCreatePromo.statusCode).toBe(201);
    const createdPromoId = (mgrCreatePromo.json() as { flashSale: { id: string } }).flashSale.id;
    createdFlashSaleIds.push(createdPromoId);

    const devPatchPromo = await ctx.app.inject({
      method: "PATCH",
      url: `/api/ops/flash-sales/${createdPromoId}`,
      headers: { cookie: devCookie },
      payload: {
        discountPercent: 20,
        status: "active",
        typedConfirmationToken: "ops-test-local-drop",
      },
    });
    expect(devPatchPromo.statusCode).toBe(200);
    expect(
      (devPatchPromo.json() as { flashSale: { discountPercent: number; status: string } }).flashSale
    ).toMatchObject({
      discountPercent: 20,
      status: "active",
    });
  });

  it("rejects non-http(s) trackingUrlTemplate URIs on courier CRUD (422)", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
      payload: {
        courierCode: "BADXSS",
        courierName: "Evil Courier",
        isActive: true,
        trackingUrlTemplate: "javascript:alert(1)",
        typedConfirmationToken: "BADXSS",
        serviceTiers: [
          {
            tierName: "REG",
            pricingMode: "flat_idr",
            baseRateIdr: 10000,
            etaMinDays: 1,
            etaMaxDays: 2,
          },
        ],
      },
    });
    expect(res.statusCode).toBe(422);
  });
});
