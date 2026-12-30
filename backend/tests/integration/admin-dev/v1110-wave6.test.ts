import fs from "node:fs/promises";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OrderStatusSchema } from "@aus/shared/contracts/common";
import { LocalDiskStorageAdapter, type AppEnv } from "../../../src/common/index.js";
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

describe("v1.11.0 Wave 6 (FR-1110-09): Expanded Idempotent Demo Customer Journeys", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let managerCookie = "";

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
  });

  afterAll(async () => {
    await Promise.allSettled([
      opsCtx?.close(),
      redis?.quit(),
      migrator?.end(),
    ]);
  });

  const snapshotCounts = async () => {
    const res = await migrator.query<{
      demo_orders: number;
      demo_order_items: number;
      demo_audit_logs: number;
      demo_chats: number;
      demo_chat_msgs: number;
      demo_tickets: number;
      demo_ticket_hist: number;
      demo_returns: number;
      demo_return_hist: number;
      demo_flash_sales: number;
      demo_flash_items: number;
      alpha10_used: number;
      local50k_used: number;
      coupons: number;
      users: number;
      resolved_tickets: number;
      aus_7r5k3b: number;
      sari_dormant_days: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM commerce.orders WHERE id LIKE 'ord_demo_%') AS demo_orders,
         (SELECT COUNT(*)::int FROM commerce.order_items WHERE order_id LIKE 'ord_demo_%') AS demo_order_items,
         (SELECT COUNT(*)::int FROM ops.audit_logs WHERE id LIKE 'aud_demo_%') AS demo_audit_logs,
         (SELECT COUNT(*)::int FROM commerce.chat_threads WHERE id LIKE 'cht_demo_%') AS demo_chats,
         (SELECT COUNT(*)::int FROM commerce.chat_messages WHERE id LIKE 'cmsg_demo_%') AS demo_chat_msgs,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE id LIKE 'tkt_demo_%') AS demo_tickets,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_status_history WHERE id LIKE 'sth_demo_%') AS demo_ticket_hist,
         (SELECT COUNT(*)::int FROM commerce.return_exchange_requests WHERE id LIKE 'ret_demo_%') AS demo_returns,
         (SELECT COUNT(*)::int FROM commerce.return_status_history WHERE id LIKE 'rsh_demo_%') AS demo_return_hist,
         (SELECT COUNT(*)::int FROM commerce.flash_sales WHERE id LIKE 'fls_demo_%') AS demo_flash_sales,
         (SELECT COUNT(*)::int FROM commerce.flash_sale_items WHERE id LIKE 'fsi_demo_%') AS demo_flash_items,
         (SELECT global_used_count FROM commerce.coupons WHERE code = 'ALPHA10') AS alpha10_used,
         (SELECT global_used_count FROM commerce.coupons WHERE code = 'LOCAL50K') AS local50k_used,
         (SELECT COUNT(*)::int FROM commerce.coupons) AS coupons,
         (SELECT COUNT(*)::int FROM auth_customer.users) AS users,
         (SELECT COUNT(*)::int FROM commerce.support_tickets WHERE status = 'resolved') AS resolved_tickets,
         (SELECT COUNT(*)::int FROM commerce.orders WHERE lookup_code = 'AUS-7R5K3B') AS aus_7r5k3b,
         (SELECT EXTRACT(DAY FROM (NOW() - last_active_at))::int FROM auth_customer.users WHERE email_masked = 's***@aus.local') AS sari_dormant_days`
    );
    return res.rows[0]!;
  };

  it("runDemoSeed() 2x is strictly idempotent with zero duplicate orders, promos, timelines, or inflated coupon usage", async () => {
    const firstRun = await runDemoSeed();
    const afterFirst = await snapshotCounts();

    const secondRun = await runDemoSeed();
    const afterSecond = await snapshotCounts();

    expect(secondRun).toEqual(firstRun);
    expect(afterSecond).toEqual(afterFirst);

    expect(afterFirst.demo_orders).toBeGreaterThanOrEqual(12);
    expect(afterFirst.demo_order_items).toBe(afterFirst.demo_orders);
    expect(afterFirst.demo_flash_sales).toBe(1);
    expect(afterFirst.demo_flash_items).toBeGreaterThanOrEqual(1);
    expect(afterFirst.demo_returns).toBe(4);
    expect(afterFirst.demo_return_hist).toBeGreaterThanOrEqual(13);
    expect(afterFirst.demo_audit_logs).toBeGreaterThanOrEqual(10);
    expect(afterFirst.coupons).toBe(3);
    expect(afterFirst.users).toBe(2);
    expect(afterFirst.resolved_tickets).toBe(0);
    expect(afterFirst.aus_7r5k3b).toBe(0);
    expect(afterFirst.sari_dormant_days).toBeGreaterThanOrEqual(30);
    // Coupon counts remain reconciled (baseline + 1 demo order each), never double-incremented
    expect(afterFirst.alpha10_used).toBe(85);
    expect(afterFirst.local50k_used).toBe(48);
  });

  it("covers every OrderStatusSchema enum value plus delivered+refunded sync and non-stackable coupon / flash-sale orders", async () => {
    const statusRes = await migrator.query<{ status: string; payment_status: string; cnt: number }>(
      `SELECT status, payment_status, COUNT(*)::int AS cnt
       FROM commerce.orders
       WHERE id LIKE 'ord_demo_%'
       GROUP BY status, payment_status`
    );
    const presentStatuses = new Set(statusRes.rows.map((r) => r.status));
    for (const st of OrderStatusSchema.options) {
      expect(presentStatuses.has(st), `Expected demo order with status=${st}`).toBe(true);
    }
    expect(
      statusRes.rows.some((r) => r.status === "delivered" && r.payment_status === "refunded")
    ).toBe(true);

    // Applied core coupon orders (ALPHA10 & LOCAL50K) with accurate math and ZERO flash-sale stacking
    const cpnRes = await migrator.query<{
      lookup_code: string;
      coupon_code_snapshot: string;
      merchandise_subtotal_idr: string;
      discount_amount_idr: string;
      net_merchandise_idr: string;
      tax_amount_idr: string;
      shipping_fee_idr: string;
      service_charge_amount_idr: string;
      total_payment_idr: string;
      order_token: string;
      is_flash_sale: boolean;
    }>(
      `SELECT o.lookup_code, o.coupon_code_snapshot,
              o.merchandise_subtotal_idr::text, o.discount_amount_idr::text,
              o.net_merchandise_idr::text, o.tax_amount_idr::text,
              o.shipping_fee_idr::text, o.service_charge_amount_idr::text,
              o.total_payment_idr::text, o.order_token,
              EXISTS (
                SELECT 1
                FROM commerce.order_items oi
                JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi.product_id
                JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
                WHERE oi.order_id = o.id
                  AND fs.starts_at <= o.created_at
                  AND fs.ends_at >= o.created_at
              ) AS is_flash_sale
       FROM commerce.orders o
       WHERE o.id LIKE 'ord_demo_%' AND o.coupon_code_snapshot IS NOT NULL
       ORDER BY o.coupon_code_snapshot ASC`
    );
    expect(cpnRes.rows.length).toBeGreaterThanOrEqual(2);
    const alpha = cpnRes.rows.find((r) => r.coupon_code_snapshot === "ALPHA10");
    const local = cpnRes.rows.find((r) => r.coupon_code_snapshot === "LOCAL50K");
    expect(alpha).toBeTruthy();
    expect(local).toBeTruthy();
    for (const row of [alpha!, local!]) {
      const sub = Number(row.merchandise_subtotal_idr);
      const disc = Number(row.discount_amount_idr);
      const net = Number(row.net_merchandise_idr);
      const tax = Number(row.tax_amount_idr);
      const ship = Number(row.shipping_fee_idr);
      const svc = Number(row.service_charge_amount_idr);
      const total = Number(row.total_payment_idr);
      expect(row.is_flash_sale).toBe(false);
      expect(net).toBe(sub - disc);
      expect(tax).toBe(Math.round(net * 0.11));
      expect(total).toBe(net + ship + svc + tax);
    }
    expect(Number(alpha!.discount_amount_idr)).toBe(150000);
    expect(Number(local!.discount_amount_idr)).toBe(50000);

    // Ops API exposes couponCode cleanly on list & detail
    const alphaDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${alpha!.order_token}?revealContact=false`,
      headers: { cookie: managerCookie },
    });
    expect(alphaDetail.statusCode).toBe(200);
    expect(alphaDetail.json<{ order: { couponCode: string; discountAmountIdr: number; isFlashSale: boolean } }>().order).toMatchObject({
      couponCode: "ALPHA10",
      discountAmountIdr: 150000,
      isFlashSale: false,
    });

    // Applied Flash-Sale order: strictly NON-STACKABLE (no coupon attached) + active window + discounted unit price
    const fsRes = await migrator.query<{
      lookup_code: string;
      order_token: string;
      coupon_id: string | null;
      coupon_code_snapshot: string | null;
      discount_amount_idr: string;
      unit_price_idr: string;
      orig_price_idr: string;
      fs_discount_percent: number;
      fs_status: string;
    }>(
      `SELECT o.lookup_code, o.order_token, o.coupon_id, o.coupon_code_snapshot,
              o.discount_amount_idr::text, oi.unit_price_idr::text,
              pv.price_idr::text AS orig_price_idr, fs.discount_percent AS fs_discount_percent,
              fs.status AS fs_status
       FROM commerce.orders o
       JOIN commerce.order_items oi ON oi.order_id = o.id
       JOIN commerce.product_variants pv ON pv.id = oi.variant_id
       JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi.product_id
       JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
       WHERE o.id = 'ord_demo_w6_flsh'`
    );
    expect(fsRes.rows.length).toBe(1);
    const fsRow = fsRes.rows[0]!;
    expect(fsRow.coupon_id).toBeNull();
    expect(fsRow.coupon_code_snapshot).toBeNull();
    expect(Number(fsRow.discount_amount_idr)).toBe(0);
    expect(fsRow.fs_status).toBe("active");
    expect(Number(fsRow.unit_price_idr)).toBe(
      Math.round((Number(fsRow.orig_price_idr) * (100 - fsRow.fs_discount_percent)) / 100)
    );

    const fsDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/orders/${fsRow.order_token}?revealContact=false`,
      headers: { cookie: managerCookie },
    });
    expect(fsDetail.statusCode).toBe(200);
    const fsOrderJson = fsDetail.json<{
      order: { couponCode: string | null; isFlashSale: boolean; flashSaleSavingsIdr: number };
    }>().order;
    expect(fsOrderJson.couponCode).toBeNull();
    expect(fsOrderJson.isFlashSale).toBe(true);
    expect(fsOrderJson.flashSaleSavingsIdr).toBeGreaterThan(0);
  });

  it("enforces is_active=TRUE variants, linked closed tickets with .webp evidence, chronological timelines, and Dashboard KPI parity", async () => {
    // 1. All demo order items reference is_active = TRUE variants
    const inactiveCheck = await migrator.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM commerce.order_items oi
       JOIN commerce.product_variants pv ON pv.id = oi.variant_id
       WHERE oi.order_id LIKE 'ord_demo_%' AND pv.is_active = FALSE`
    );
    expect(inactiveCheck.rows[0]?.cnt).toBe(0);

    // 2. Returns linked to closed tickets with valid .webp evidence + chronological return_status_history & ticket history
    const retRes = await migrator.query<{
      id: string;
      status: string;
      ticket_status: string;
      hist_count: number;
      tkt_hist_count: number;
      non_monotonic: number;
    }>(
      `SELECT r.id, r.status, st.status AS ticket_status,
              (SELECT COUNT(*)::int FROM commerce.return_status_history rsh WHERE rsh.return_request_id = r.id) AS hist_count,
              (SELECT COUNT(*)::int FROM commerce.support_ticket_status_history sth WHERE sth.ticket_id = st.id) AS tkt_hist_count,
              (SELECT COUNT(*)::int FROM (
                 SELECT created_at, LAG(created_at) OVER (ORDER BY created_at ASC, id ASC) AS prev_at
                 FROM commerce.return_status_history
                 WHERE return_request_id = r.id
               ) x WHERE x.prev_at IS NOT NULL AND x.created_at < x.prev_at) AS non_monotonic
       FROM commerce.return_exchange_requests r
       JOIN commerce.support_tickets st ON st.id = r.source_ticket_id
       WHERE r.id LIKE 'ret_demo_%'`
    );
    expect(retRes.rows.length).toBe(4);
    for (const r of retRes.rows) {
      expect(r.ticket_status).toBe("closed");
      expect(r.hist_count).toBeGreaterThanOrEqual(1);
      expect(r.tkt_hist_count).toBeGreaterThanOrEqual(4);
      expect(r.non_monotonic).toBe(0);
    }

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

    // 3. Exact Dashboard KPI parity across Orders, Products, Chats, and today's WIB Net Revenue graph point
    const [dashRes, ordRes, prodRes, chatRes] = await Promise.all([
      opsCtx.app.inject({ method: "GET", url: "/api/ops/dashboard?range=14d", headers: { cookie: managerCookie } }),
      opsCtx.app.inject({ method: "GET", url: "/api/ops/orders?status=paid&pageSize=1", headers: { cookie: managerCookie } }),
      opsCtx.app.inject({ method: "GET", url: "/api/ops/products?stockStatus=low", headers: { cookie: managerCookie } }),
      opsCtx.app.inject({ method: "GET", url: "/api/ops/chats?scope=general&generalStatus=unanswered", headers: { cookie: managerCookie } }),
    ]);
    expect(dashRes.statusCode).toBe(200);
    expect(ordRes.statusCode).toBe(200);
    expect(prodRes.statusCode).toBe(200);
    expect(chatRes.statusCode).toBe(200);

    const dash = dashRes.json<{
      summary: {
        todayNetRevenueIdr: number;
        unprocessedOrdersCount: number;
        lowStockVariantsCount: number;
        unreadChatsCount: number;
      };
      revenueSeries: Array<{ netRevenueIdr: number }>;
    }>();
    expect(dash.revenueSeries.at(-1)?.netRevenueIdr).toBe(dash.summary.todayNetRevenueIdr);
    expect(dash.summary.unprocessedOrdersCount).toBe(ordRes.json<{ total: number }>().total);
    expect(dash.summary.lowStockVariantsCount).toBe(prodRes.json<{ kpis: { lowStockVariants: number } }>().kpis.lowStockVariants);
    expect(dash.summary.unreadChatsCount).toBe(chatRes.json<{ threads: unknown[] }>().threads.length);
  });
});
