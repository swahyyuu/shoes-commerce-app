import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
  generateNonSequentialId,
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
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.11.0 Wave 1: Purge AUS-7R5K3B Stray Demo Rows & Canonical Shared Dashboard KPI Parity", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let managerCookie = "";
  let staff1Id = "";
  let budiId = "";

  let activeProductId = "";
  let activeVariantId = "";
  let activeVariantOrigStock = 10;
  let activeVariantOrigThreshold = 5;

  const createdOrderIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdVariantIds: string[] = [];
  const createdChatIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [MANAGER_EMAIL]
    );
    const loginRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: MANAGER_EMAIL,
        password: MANAGER_PASS,
        code: generateTotp(SEEDED_TOTP_BASE32, 0),
      },
    });
    expect(loginRes.statusCode).toBe(200);
    managerCookie = extractStaffCookie(loginRes.headers["set-cookie"]);

    const s1 = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_staff.staff_accounts WHERE email = 'staff1@aus.local' LIMIT 1"
    );
    staff1Id = s1.rows[0]!.id;

    const bRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    budiId = bRes.rows[0]!.id;

    const pRes = await migrator.query<{
      id: string;
      variant_id: string;
      stock_available: number;
      low_stock_threshold: number;
    }>(
      `SELECT p.id, v.id AS variant_id, v.stock_available, v.low_stock_threshold
       FROM commerce.products p
       JOIN commerce.product_variants v ON v.product_id = p.id
       WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND p.is_draft = FALSE
         AND v.stock_available > v.low_stock_threshold
       ORDER BY p.sku_base_code ASC, v.size_eu ASC
       LIMIT 1`
    );
    activeProductId = pRes.rows[0]!.id;
    activeVariantId = pRes.rows[0]!.variant_id;
    activeVariantOrigStock = pRes.rows[0]!.stock_available;
    activeVariantOrigThreshold = pRes.rows[0]!.low_stock_threshold;
  });

  afterAll(async () => {
    try {
      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = $2, low_stock_threshold = $3 WHERE id = $1",
        [activeVariantId, activeVariantOrigStock, activeVariantOrigThreshold]
      );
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
      if (createdVariantIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.product_variants WHERE id = ANY($1::text[])",
          [createdVariantIds]
        );
      }
      if (createdProductIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.products WHERE id = ANY($1::text[])",
          [createdProductIds]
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
      await resetRedisAuthKeys(redis);
    } finally {
      await opsCtx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  async function seedOrder(opts: {
    suffix: string;
    status: string;
    paymentStatus: string;
    netIdr: number;
    createdAtSql: string;
    paidAtSql: string | null;
    productId?: string;
    variantId?: string;
    quantity?: number;
  }) {
    const id = `ord_v1110_${opts.suffix}_${generateNonSequentialId(16)}`;
    const code = `V11-${opts.suffix.slice(0, 6).toUpperCase()}`;
    const qty = opts.quantity ?? 1;
    const svc = 2500;
    const tax = Math.round(opts.netIdr * 0.11);
    const ship = 15000;
    const total = opts.netIdr + svc + tax + ship;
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
         ${opts.paidAtSql ?? "NULL"},
         CASE WHEN $5 = 'delivered' THEN NOW() ELSE NULL END,
         $8,$8,$9,'flat_idr',2500,$10,'exclusive',11.00,$11,$12,'JNE','REG','DKI Jakarta',$13,$14,
         ${opts.createdAtSql}
       )`,
      [
        id,
        `tok_v1110_${generateNonSequentialId(16)}`,
        code,
        budiId,
        opts.status,
        opts.paymentStatus,
        `REF-${code}`,
        opts.netIdr,
        ship,
        svc,
        tax,
        total,
        shipEnc,
        `idem-${id}`,
      ]
    );
    await migrator.query(
      `INSERT INTO commerce.order_items (
         id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
         brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
         unit_price_idr, quantity, item_note
       ) VALUES ($1,$2,$3,$4,'V1110 Test Sneaker','TestBrand','local','men','Black',42,$5,$6,'')`,
      [
        `oit_${id}`,
        id,
        opts.productId ?? activeProductId,
        opts.variantId ?? activeVariantId,
        Math.round(opts.netIdr / qty),
        qty,
      ]
    );
    createdOrderIds.push(id);
    return { id, code, netContribution: opts.netIdr + svc + tax };
  }

  async function seedProduct(opts: {
    suffix: string;
    isDraft: boolean;
    archived: boolean;
    stock: number;
    threshold: number;
  }) {
    const pid = `prd_v1110_${opts.suffix}_${generateNonSequentialId(16)}`;
    const vid = `var_v1110_${opts.suffix}_${generateNonSequentialId(16)}`;
    await migrator.query(
      `INSERT INTO commerce.products (
         id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
         brand_origin, gender, activity_category, description, weight_grams,
         images_json, is_draft, archived_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,'TestBrand','local','men','casual_lifestyle',
         'Canonical KPI predicate test product',950,'["/shoes-catalog/nike-air-force-1-low/01-hero.webp"]'::jsonb,
         $7, CASE WHEN $8::boolean THEN NOW() ELSE NULL END
       )`,
      [
        pid,
        `pA${generateNonSequentialId(16)}`,
        `pB${generateNonSequentialId(16)}`,
        `v1110-${opts.suffix}`,
        `V11-${opts.suffix.toUpperCase()}`,
        `V1110 ${opts.suffix}`,
        opts.isDraft,
        opts.archived,
      ]
    );
    await migrator.query(
      `INSERT INTO commerce.product_variants (
         id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
         price_idr, stock_available, stock_reserved, low_stock_threshold
       ) VALUES ($1,$2,'Black',42,'9','8','27.3',1000000,$3,0,$4)`,
      [vid, pid, opts.stock, opts.threshold]
    );
    createdProductIds.push(pid);
    createdVariantIds.push(vid);
    return { pid, vid };
  }

  it("BUG-1110-01: removes AUS-7R5K3B and orphan ret_sbx_01 idempotently across 2x seed:demo runs while keeping sari@aus.local dormant and 3 core coupons", async () => {
    await runDemoSeed();
    await runDemoSeed();

    const strayRes = await migrator.query<{
      aus_7r5k3b_orders: number;
      orphan_ret_sbx_01: number;
      tkt_sbx_01_stray_ref: number;
      coupons: number;
      sari_dormant_days: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM commerce.orders WHERE lookup_code = 'AUS-7R5K3B' OR id = 'ord_sbx_dlvd_05') AS aus_7r5k3b_orders,
         (SELECT COUNT(*)::int FROM commerce.return_exchange_requests WHERE id = 'ret_sbx_01') AS orphan_ret_sbx_01,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE id = 'tkt_sbx_01' AND order_lookup_code = 'AUS-7R5K3B') AS tkt_sbx_01_stray_ref,
         (SELECT COUNT(*)::int FROM commerce.coupons) AS coupons,
         (SELECT EXTRACT(DAY FROM (NOW() - last_active_at))::int FROM auth_customer.users WHERE email_masked = 's***@aus.local') AS sari_dormant_days`
    );

    expect(strayRes.rows[0]?.aus_7r5k3b_orders).toBe(0);
    expect(strayRes.rows[0]?.orphan_ret_sbx_01).toBe(0);
    expect(strayRes.rows[0]?.tkt_sbx_01_stray_ref).toBe(0);
    expect(strayRes.rows[0]?.coupons).toBe(3);
    expect(strayRes.rows[0]?.sari_dormant_days).toBeGreaterThanOrEqual(30);
  });

  it("BUG-1110-02: enforces 1:1 canonical KPI parity across Orders, Products (draft/archived/OOS excluded), Chats (General vs Focus), Top Footwear Models (active only), and today's WIB Net Revenue graph point", async () => {
    const getDashboard = async () => {
      const res = await opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/dashboard?range=14d",
        headers: { cookie: managerCookie },
      });
      expect(res.statusCode).toBe(200);
      return res.json<{
        summary: {
          todayNetRevenueIdr: number;
          yesterdayNetRevenueIdr: number;
          unprocessedOrdersCount: number;
          lowStockVariantsCount: number;
          lowStockProductsCount: number;
          unreadChatsCount: number;
        };
        revenueSeries: Array<{ date: string; netRevenueIdr: number }>;
        topProducts: Array<{ productId: string; name: string; units: number; revenueIdr: number }>;
      }>();
    };

    const before = await getDashboard();

    // Orders: paid settled today WIB (counted in revenue + unprocessed), created yesterday & paid today WIB (counted in today's revenue!),
    // paid yesterday WIB (yesterday revenue + unprocessed), cancelled/refunded/shipped (not unprocessed; cancelled/refunded excluded from revenue)
    const ordPaidToday = await seedOrder({
      suffix: "PTOD",
      status: "paid",
      paymentStatus: "paid",
      netIdr: 400000,
      createdAtSql: "NOW()",
      paidAtSql: "NOW()",
      quantity: 1,
    });
    const ordSettledTodayFromYest = await seedOrder({
      suffix: "STOD",
      status: "packing",
      paymentStatus: "paid",
      netIdr: 300000,
      createdAtSql: "NOW() - INTERVAL '1 day'",
      paidAtSql: "NOW()",
      quantity: 1,
    });
    const ordPaidYest = await seedOrder({
      suffix: "PYST",
      status: "paid",
      paymentStatus: "paid",
      netIdr: 250000,
      createdAtSql: "NOW() - INTERVAL '1 day'",
      paidAtSql: "NOW() - INTERVAL '1 day'",
    });
    await seedOrder({
      suffix: "CANC",
      status: "cancelled",
      paymentStatus: "expired",
      netIdr: 999000,
      createdAtSql: "NOW()",
      paidAtSql: null,
    });
    await seedOrder({
      suffix: "RFND",
      status: "delivered",
      paymentStatus: "refunded",
      netIdr: 888000,
      createdAtSql: "NOW()",
      paidAtSql: "NOW()",
    });
    await seedOrder({
      suffix: "SHIP",
      status: "shipped",
      paymentStatus: "paid",
      netIdr: 500000,
      createdAtSql: "NOW() - INTERVAL '2 days'",
      paidAtSql: "NOW() - INTERVAL '2 days'",
    });

    // Products: draft low-stock (EXCLUDED), archived low-stock (EXCLUDED), active OOS=0 (EXCLUDED from low-stock),
    // active threshold boundary stock==threshold (INCLUDED), plus mutate 1 archived product with huge order qty (EXCLUDED from Top Footwear!)
    const archivedBig = await seedProduct({ suffix: "arch", isDraft: false, archived: true, stock: 2, threshold: 5 });
    await seedProduct({ suffix: "drft", isDraft: true, archived: false, stock: 2, threshold: 5 });
    await seedProduct({ suffix: "oos0", isDraft: false, archived: false, stock: 0, threshold: 5 });
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = low_stock_threshold WHERE id = $1",
      [activeVariantId]
    );
    await seedOrder({
      suffix: "ARCH",
      status: "delivered",
      paymentStatus: "paid",
      netIdr: 5000000,
      createdAtSql: "NOW() - INTERVAL '3 days'",
      paidAtSql: "NOW() - INTERVAL '3 days'",
      productId: archivedBig.pid,
      variantId: archivedBig.vid,
      quantity: 99,
    });

    // Chats: 1 unread general (INCLUDED), 1 Focus Mode unread (EXCLUDED from General Inbox count),
    // 1 resolved unread (EXCLUDED), 1 customer msg followed by staff reply (EXCLUDED)
    const mkChat = async (suffix: string, opts: { focus: boolean; status: string; lastSender: "customer" | "staff"; unanswered: boolean }) => {
      const id = `cht_v1110_${suffix}_${generateNonSequentialId(16)}`;
      await migrator.query(
        `INSERT INTO commerce.chat_threads (id, user_id, topic, focus_staff_id, status, unanswered_since, last_message_at)
         VALUES ($1,$2,'general_help',$3,$4,CASE WHEN $5::boolean THEN NOW() ELSE NULL END,NOW())`,
        [id, budiId, opts.focus ? staff1Id : null, opts.status, opts.unanswered]
      );
      await migrator.query(
        `INSERT INTO commerce.chat_messages (id, thread_id, sender_type, sender_id, sender_display_name, body)
         VALUES ($1,$2,$3,$4,$5,'v1.11.0 parity check')`,
        [`cmsg_${id}`, id, opts.lastSender, opts.lastSender === "staff" ? staff1Id : budiId, opts.lastSender === "staff" ? "Staff" : "Budi"]
      );
      createdChatIds.push(id);
    };
    await mkChat("genu", { focus: false, status: "open", lastSender: "customer", unanswered: true });
    await mkChat("focu", { focus: true, status: "open", lastSender: "customer", unanswered: true });
    await mkChat("resv", { focus: false, status: "resolved", lastSender: "customer", unanswered: false });
    await mkChat("repl", { focus: false, status: "waiting_customer", lastSender: "staff", unanswered: false });

    const after = await getDashboard();

    // Revenue delta & exact today graph point parity (paid today + settled today from yesterday; excludes cancelled & refunded)
    expect(after.summary.todayNetRevenueIdr).toBe(
      before.summary.todayNetRevenueIdr + ordPaidToday.netContribution + ordSettledTodayFromYest.netContribution
    );
    expect(after.summary.yesterdayNetRevenueIdr).toBe(
      before.summary.yesterdayNetRevenueIdr + ordPaidYest.netContribution
    );
    expect(after.revenueSeries.at(-1)?.netRevenueIdr).toBe(after.summary.todayNetRevenueIdr);

    // Unprocessed paid orders: exactly +2 (ordPaidToday + ordPaidYest; excludes packing/cancelled/refunded/shipped)
    expect(after.summary.unprocessedOrdersCount).toBe(before.summary.unprocessedOrdersCount + 2);
    const ordersRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/orders?status=paid&pageSize=1",
      headers: { cookie: managerCookie },
    });
    expect(ordersRes.statusCode).toBe(200);
    expect(after.summary.unprocessedOrdersCount).toBe(ordersRes.json<{ total: number }>().total);
    expect(after.summary.unprocessedOrdersCount).toBe(
      ordersRes.json<{ kpis: { awaitingPacking: number } }>().kpis.awaitingPacking
    );

    // Low-stock SKUs: strictly +1 active boundary variant (draft, archived, and OOS=0 excluded)
    expect(after.summary.lowStockVariantsCount).toBe(before.summary.lowStockVariantsCount + 1);
    const productsRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?stockStatus=low",
      headers: { cookie: managerCookie },
    });
    expect(productsRes.statusCode).toBe(200);
    const pJson = productsRes.json<{
      products: unknown[];
      kpis: { lowStock: number; lowStockVariants: number };
    }>();
    expect(after.summary.lowStockVariantsCount).toBe(pJson.kpis.lowStockVariants);
    expect(after.summary.lowStockProductsCount).toBe(pJson.kpis.lowStock);
    expect(after.summary.lowStockProductsCount).toBe(pJson.products.length);

    // Unread Customer Chats: strictly +1 General Inbox unanswered thread (Focus, resolved, staff-replied excluded)
    expect(after.summary.unreadChatsCount).toBe(before.summary.unreadChatsCount + 1);
    const chatsRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats?scope=general&generalStatus=unanswered",
      headers: { cookie: managerCookie },
    });
    expect(chatsRes.statusCode).toBe(200);
    expect(after.summary.unreadChatsCount).toBe(chatsRes.json<{ threads: unknown[] }>().threads.length);

    // Top Footwear Models excludes archived products even with 99 units sold
    expect(after.topProducts.some((p) => p.productId === archivedBig.pid)).toBe(false);
  });
});
