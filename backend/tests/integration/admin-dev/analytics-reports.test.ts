import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { inflateSync } from "node:zlib";
import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  encryptPii,
  generateNonSequentialId,
  parseEnv,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";

const WORKTREE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
);
const ENV_FILE = path.join(WORKTREE_ROOT, ".env");

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function decodeBase32(input: string): Buffer {
  const clean = input.replace(/=+$/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid Base32 char: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotp(secretBase32: string, stepOffset = 0): string {
  const step = Math.floor(Date.now() / 30_000) + stepOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeBase32(secretBase32)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function loadTestEnv(): AppEnv {
  if (!process.env.DATABASE_URL_MIGRATOR && fs.existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
  return parseEnv(process.env);
}

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const arr = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = arr.find((c) => c.trim().startsWith("aus_staff."));
  return found ? (found.split(";")[0] ?? "") : "";
}

async function resetRedisAuthKeys(redis: Redis) {
  const keys = [...(await redis.keys("rl:*")), ...(await redis.keys("totp:*"))];
  if (keys.length > 0) await redis.del(...keys);
}

function extractPdfText(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString("latin1");
  const chunks: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1]!, "latin1");
    try {
      const inflated = inflateSync(streamBytes).toString("latin1");
      chunks.push(inflated);
    } catch {
      chunks.push(match[1]!);
    }
  }
  return chunks.join("\n");
}

/** Decode PDF TJ hex text arrays (ignoring kerning numeric adjustments) to verify human-readable content. */
function decodePdfReadableText(pdfBuffer: Buffer): string {
  const content = extractPdfText(pdfBuffer);
  const lines: string[] = [];
  const tjRegex = /\[([\s\S]*?)\]\s*TJ/g;
  let m: RegExpExecArray | null;
  while ((m = tjRegex.exec(content)) !== null) {
    let line = "";
    const hexToken = /<([0-9A-Fa-f]+)>/g;
    let h: RegExpExecArray | null;
    while ((h = hexToken.exec(m[1]!)) !== null) {
      const hex = h[1]!;
      for (let i = 0; i < hex.length; i += 2) {
        const byte = parseInt(hex.slice(i, i + 2), 16);
        if (byte >= 32 && byte <= 126) line += String.fromCharCode(byte);
      }
    }
    if (line.trim()) lines.push(line);
  }
  return lines.join("\n");
}

describe("admin-dev-api analytics (aus_analytics_ro_role) & reconciled CSV/PDF reports (US-020)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: AdminDevAppInstance;

  let staffCookie = "";
  let managerCookie = "";
  let devCookie = "";

  const createdOrderIds: string[] = [];
  const createdImpressionIds: string[] = [];
  const createdCouponIds: string[] = [];

  // Isolated future-free window in Jan 2025 so seeded 2026 orders cannot interfere with exact reconciliation.
  const WIB_START = "2025-01-10";
  const WIB_END = "2025-01-11";

  let wibOrderBeforeMidnightId = "";
  let wibOrderAfterUtc17Id = "";
  let wibOrderLateUtc2359Id = "";
  let wibOrderCouponId = "";
  let testCouponId = "";
  const testCouponCode = `RPT${generateNonSequentialId(16).slice(0, 6).toUpperCase()}`;

  const expectedTotals = {
    orderCount: 0,
    merchandiseSubtotalIdr: 0,
    discountAmountIdr: 0,
    netMerchandiseIdr: 0,
    shippingFeeIdr: 0,
    serviceChargeAmountIdr: 0,
    taxAmountIdr: 0,
    totalPaymentIdr: 0,
  };

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");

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

    const budi = SEED_CUSTOMER_PERSONAS[0]!;
    const p0 = SEED_PRODUCTS[0]!;
    const p0v0 = p0.variants[0]!;
    const p1 = SEED_PRODUCTS[1]!;
    const p1v0 = p1.variants[0]!;

    // Create a dedicated test coupon for coupon performance stats
    testCouponId = `cpn_rpt_${generateNonSequentialId(16)}`;
    createdCouponIds.push(testCouponId);
    await migrator.query(
      `INSERT INTO commerce.coupons (
         id, code, terms_summary, discount_type, discount_value, max_discount_idr,
         min_order_idr, per_user_limit, global_usage_limit, global_used_count,
         starts_at, expires_at, is_active
       ) VALUES ($1,$2,'Report test coupon','fixed_idr',50000,50000,100000,10,100,1,$3,$4,TRUE)`,
      [testCouponId, testCouponCode, "2025-01-01T00:00:00Z", "2027-01-01T00:00:00Z"]
    );

    const shippingEnc = encryptPii(
      JSON.stringify({
        recipientName: "Budi Test",
        recipientEmail: "budi@aus.local",
        recipientPhone: "+6281234567890",
        streetAddress: "Jl. Sudirman No. 1",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        province: "DKI Jakarta",
        latitude: -6.22,
        longitude: 106.8,
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    const insertOrder = async (opts: {
      createdAtIso: string;
      status: string;
      paymentStatus: string;
      paymentChannel: string;
      province: string;
      subtotal: number;
      discount: number;
      shipping: number;
      serviceCharge: number;
      tax: number;
      couponId?: string | null;
      couponCode?: string | null;
      product: typeof p0;
      variant: typeof p0v0;
      qty: number;
    }) => {
      const id = `ord_anl_${generateNonSequentialId(16)}`;
      const token = `tok_${generateNonSequentialId(18)}`;
      const lookup = `AUS-${generateNonSequentialId(16).slice(0, 6).toUpperCase()}`;
      const net = opts.subtotal - opts.discount;
      const total = net + opts.shipping + opts.serviceCharge + opts.tax;
      createdOrderIds.push(id);

      await migrator.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at,
           merchandise_subtotal_idr, coupon_id, coupon_code_snapshot, discount_amount_idr,
           net_merchandise_idr, shipping_fee_idr, service_charge_type_snapshot,
           service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, shipping_province,
           shipping_snapshot_enc, idempotency_key, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz + INTERVAL '30 minutes',
           CASE WHEN $7 = 'paid' THEN $9::timestamptz ELSE NULL END,
           $10,$11,$12,$13,$14,$15,'flat_idr',2500,$16,'exclusive',11.00,$17,$18,
           'JNE','REG',$19,$20,$21,$9::timestamptz,$9::timestamptz
         )`,
        [
          id,
          token,
          lookup,
          budi.id,
          opts.status,
          opts.paymentChannel,
          opts.paymentStatus,
          `PAY-${lookup}`,
          opts.createdAtIso,
          opts.subtotal,
          opts.couponId ?? null,
          opts.couponCode ?? null,
          opts.discount,
          net,
          opts.shipping,
          opts.serviceCharge,
          opts.tax,
          total,
          opts.province,
          shippingEnc,
          `idem-${id}`,
        ]
      );

      await migrator.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'')`,
        [
          `ori_anl_${generateNonSequentialId(16)}`,
          id,
          opts.product.id,
          opts.variant.id,
          opts.product.name,
          opts.product.brand,
          opts.product.brandOrigin,
          opts.product.gender,
          opts.variant.colorway,
          opts.variant.sizeEu,
          opts.subtotal / opts.qty,
          opts.qty,
        ]
      );

      expectedTotals.orderCount += 1;
      expectedTotals.merchandiseSubtotalIdr += opts.subtotal;
      expectedTotals.discountAmountIdr += opts.discount;
      expectedTotals.netMerchandiseIdr += net;
      expectedTotals.shippingFeeIdr += opts.shipping;
      expectedTotals.serviceChargeAmountIdr += opts.serviceCharge;
      expectedTotals.taxAmountIdr += opts.tax;
      expectedTotals.totalPaymentIdr += total;

      return id;
    };

    // 1) 2025-01-10T16:59:59Z === 2025-01-10 23:59:59 WIB (stays on 10 Jan 2025)
    wibOrderBeforeMidnightId = await insertOrder({
      createdAtIso: "2025-01-10T16:59:59Z",
      status: "paid",
      paymentStatus: "paid",
      paymentChannel: "gopay",
      province: "DKI Jakarta",
      subtotal: 400000,
      discount: 0,
      shipping: 15000,
      serviceCharge: 2500,
      tax: 44000,
      product: p0,
      variant: p0v0,
      qty: 1,
    });

    // 2) 2025-01-10T17:00:00Z === 2025-01-11 00:00:00 WIB (rolls over to 11 Jan 2025!)
    wibOrderAfterUtc17Id = await insertOrder({
      createdAtIso: "2025-01-10T17:00:00Z",
      status: "delivered",
      paymentStatus: "paid",
      paymentChannel: "qris",
      province: "Jawa Barat",
      subtotal: 500000,
      discount: 0,
      shipping: 18000,
      serviceCharge: 2500,
      tax: 55000,
      product: p1,
      variant: p1v0,
      qty: 1,
    });

    // 3) 2025-01-10T23:59:00Z === 2025-01-11 06:59:00 WIB (rolls over to 11 Jan 2025!)
    wibOrderLateUtc2359Id = await insertOrder({
      createdAtIso: "2025-01-10T23:59:00Z",
      status: "delivered",
      paymentStatus: "paid",
      paymentChannel: "va_bca",
      province: "Jawa Timur",
      subtotal: 600000,
      discount: 50000,
      shipping: 20000,
      serviceCharge: 2500,
      tax: 60500,
      couponId: testCouponId,
      couponCode: testCouponCode,
      product: p0,
      variant: p0v0,
      qty: 1,
    });
    wibOrderCouponId = wibOrderLateUtc2359Id;

    // Seed anonymized page impressions across the WIB midnight boundary
    for (const imp of [
      { surface: "product_detail", gender: "men", origin: "local", at: "2025-01-10T16:30:00Z", sess: "sess-a" },
      { surface: "cart_add", gender: "men", origin: "local", at: "2025-01-10T16:40:00Z", sess: "sess-a" },
      { surface: "product_detail", gender: "women", origin: "imported", at: "2025-01-10T17:15:00Z", sess: "sess-b" },
      { surface: "catalog", gender: "men", origin: "local", at: "2025-01-10T23:50:00Z", sess: "sess-c" },
    ]) {
      const impId = `imp_anl_${generateNonSequentialId(16)}`;
      createdImpressionIds.push(impId);
      await migrator.query(
        `INSERT INTO commerce.page_impressions (id, surface, gender_category, brand_origin, product_id, visitor_session_hash, occurred_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)`,
        [impId, imp.surface, imp.gender, imp.origin, p0.id, imp.sess, imp.at]
      );
    }
  });

  afterAll(async () => {
    await ctx?.close();
    if (migrator) {
      if (createdOrderIds.length > 0) {
        await migrator.query("DELETE FROM commerce.order_items WHERE order_id = ANY($1::text[])", [
          createdOrderIds,
        ]);
        await migrator.query("DELETE FROM commerce.orders WHERE id = ANY($1::text[])", [
          createdOrderIds,
        ]);
      }
      if (createdImpressionIds.length > 0) {
        await migrator.query("DELETE FROM commerce.page_impressions WHERE id = ANY($1::text[])", [
          createdImpressionIds,
        ]);
      }
      if (createdCouponIds.length > 0) {
        await migrator.query("DELETE FROM commerce.coupons WHERE id = ANY($1::text[])", [
          createdCouponIds,
        ]);
      }
      await migrator.query("DELETE FROM auth_staff.staff_sessions");
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      await migrator.end();
    }
    if (redis) {
      await resetRedisAuthKeys(redis);
      redis.disconnect();
    }
  });

  it("executes analytics queries strictly on read-only aus_analytics_ro_role pool", async () => {
    const roleCheck = await ctx.analyticsPool.query<{ role: string }>("SELECT current_user AS role");
    expect(roleCheck.rows[0]?.role).toBe("aus_analytics_ro_role");

    await expect(
      ctx.analyticsPool.query(
        "INSERT INTO ops.audit_logs (id, actor_id, actor_role, event_type, target_type, target_id, ip_summary) VALUES ('x','x','system','X','x','x','127.0.0.1')"
      )
    ).rejects.toThrow();
  });

  it("blocks unauthenticated (401) and ordinary_admin (403) on all /api/ops/analytics/* and /api/ops/reports/* routes", async () => {
    const endpoints: Array<{ method: "GET" | "POST"; url: string; payload?: object }> = [
      { method: "GET", url: `/api/ops/analytics/overview?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/revenue?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/provinces?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/products?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/funnel?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/payments?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/analytics/coupons?startDate=${WIB_START}&endDate=${WIB_END}` },
      { method: "GET", url: `/api/ops/reports/preview?startDate=${WIB_START}&endDate=${WIB_END}` },
      {
        method: "POST",
        url: "/api/ops/reports/export",
        payload: { startDate: WIB_START, endDate: WIB_END, format: "csv" },
      },
      {
        method: "POST",
        url: "/api/ops/reports/export",
        payload: { startDate: WIB_START, endDate: WIB_END, format: "pdf" },
      },
    ];

    for (const ep of endpoints) {
      const unauth = await ctx.app.inject({
        method: ep.method,
        url: ep.url,
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(unauth.statusCode).toBe(401);

      const forbidden = await ctx.app.inject({
        method: ep.method,
        url: ep.url,
        headers: { cookie: staffCookie },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(forbidden.statusCode).toBe(403);
    }
  });

  it("rolls 17:00 UTC–23:59 UTC orders and impressions to next Asia/Jakarta (WIB) day and populates all 10 analytics datasets", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/analytics/overview?startDate=${WIB_START}&endDate=${WIB_END}`,
      headers: { cookie: managerCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      dateRange: { startDate: string; endDate: string; startDateWib: string; endDateWib: string };
      revenueSeries: Array<{
        date: string;
        labelWib: string;
        orderCount: number;
        netIdr: number;
        grossIdr: number;
      }>;
      topProducts: Array<{ productId: string; unitsSold: number; netIdr: number }>;
      provinces: Array<{ province: string; orderCount: number; netIdr: number }>;
      genderFunnel: Array<{ gender: string; views: number; addToCart: number; paidOrders: number }>;
      impressionsConversion: Array<{ date: string; labelWib: string; impressions: number; uniqueVisitors: number; paidOrders: number }>;
      paymentRails: Array<{ channel: string; count: number; totalIdr: number }>;
      originSplit: Array<{ origin: string; unitsSold: number; netIdr: number }>;
      euSizeDemand: Array<{ sizeEu: number; unitsSold: number }>;
      orderHealth: { daily: Array<{ date: string }>; returnStats: { totalRequests: number } };
      couponImpact: {
        withCoupon: { orderCount: number; aovIdr: number; discountTotalIdr: number };
        withoutCoupon: { orderCount: number; aovIdr: number };
        coupons: Array<{ code: string; usageCount: number; discountTotalIdr: number }>;
      };
    };

    expect(wibOrderBeforeMidnightId).toBeTruthy();
    expect(wibOrderAfterUtc17Id).toBeTruthy();
    expect(wibOrderLateUtc2359Id).toBeTruthy();
    expect(wibOrderCouponId).toBeTruthy();

    // Policy B: strictly DD Mon YYYY, zero numeric slash dates
    expect(body.dateRange.startDateWib).toBe("10 Jan 2025");
    expect(body.dateRange.endDateWib).toBe("11 Jan 2025");

    const day10 = body.revenueSeries.find((d) => d.date === "2025-01-10");
    const day11 = body.revenueSeries.find((d) => d.date === "2025-01-11");
    expect(day10).toMatchObject({
      date: "2025-01-10",
      labelWib: "10 Jan 2025",
      orderCount: 1,
      netIdr: 400000,
    });
    // 17:00 UTC + 23:59 UTC both roll into 11 Jan 2025 WIB!
    expect(day11).toMatchObject({
      date: "2025-01-11",
      labelWib: "11 Jan 2025",
      orderCount: 2,
      netIdr: 500000 + 550000,
    });

    // Impressions conversion follows the same WIB midnight rollover
    const imp10 = body.impressionsConversion.find((d) => d.date === "2025-01-10");
    const imp11 = body.impressionsConversion.find((d) => d.date === "2025-01-11");
    expect(imp10?.impressions).toBe(2);
    expect(imp11?.impressions).toBe(2);
    expect(imp10?.paidOrders).toBe(1);
    expect(imp11?.paidOrders).toBe(2);

    // Remaining analytics panels
    expect(body.provinces.length).toBeGreaterThanOrEqual(3);
    expect(body.provinces.some((p) => p.province === "DKI Jakarta" && p.orderCount === 1)).toBe(true);
    expect(body.provinces.some((p) => p.province === "Jawa Barat" && p.orderCount === 1)).toBe(true);
    expect(body.provinces.some((p) => p.province === "Jawa Timur" && p.orderCount === 1)).toBe(true);
    expect(body.topProducts.length).toBeGreaterThanOrEqual(1);
    expect(body.genderFunnel.length).toBe(4);
    expect(body.paymentRails.map((r) => r.channel).sort()).toEqual(["gopay", "qris", "va_bca"]);
    expect(body.originSplit.length).toBeGreaterThanOrEqual(1);
    expect(body.euSizeDemand.length).toBeGreaterThanOrEqual(1);
    expect(body.orderHealth.daily.length).toBe(2);
    expect(body.couponImpact.withCoupon.orderCount).toBe(1);
    expect(body.couponImpact.withCoupon.discountTotalIdr).toBe(50000);
    expect(body.couponImpact.withoutCoupon.orderCount).toBe(2);
    expect(body.couponImpact.coupons.some((c) => c.code === testCouponCode && c.usageCount === 1)).toBe(
      true
    );

    // Developer also receives 200 on analytics
    const devRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/analytics/revenue?startDate=${WIB_START}&endDate=${WIB_END}`,
      headers: { cookie: devCookie },
    });
    expect(devRes.statusCode).toBe(200);
  });

  it("rejects inverted or >365-day report ranges with 422", async () => {
    const inverted = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/reports/preview?startDate=2025-02-01&endDate=2025-01-01",
      headers: { cookie: managerCookie },
    });
    expect(inverted.statusCode).toBe(422);

    const tooWide = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate: "2023-01-01", endDate: "2025-01-01", format: "csv" },
    });
    expect(tooWide.statusCode).toBe(422);
  });

  it("exports reconciled CSV and pdfkit PDF reports with DD Mon YYYY dates and appends REPORT_GENERATED audit logs", async () => {
    const previewRes = await ctx.app.inject({
      method: "GET",
      url: `/api/ops/reports/preview?startDate=${WIB_START}&endDate=${WIB_END}`,
      headers: { cookie: managerCookie },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json() as {
      dateRange: { startDateWib: string; endDateWib: string };
      summary: typeof expectedTotals;
      orders: Array<{ createdAtWib: string; totalPaymentIdr: number }>;
    };
    expect(preview.summary).toEqual(expectedTotals);
    expect(preview.dateRange.startDateWib).toBe("10 Jan 2025");
    expect(preview.dateRange.endDateWib).toBe("11 Jan 2025");
    for (const o of preview.orders) {
      expect(o.createdAtWib).toMatch(/^\d{2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} WIB$/);
      expect(o.createdAtWib).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
    }

    // Export CSV
    const csvRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate: WIB_START, endDate: WIB_END, format: "csv" },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(String(csvRes.headers["content-type"])).toContain("text/csv");
    expect(String(csvRes.headers["content-disposition"])).toContain(
      `aus-sales-report-${WIB_START}-to-${WIB_END}.csv`
    );
    const csvText = csvRes.body;
    expect(csvText).toContain("10 Jan 2025");
    expect(csvText).toContain("11 Jan 2025");
    expect(csvText).not.toMatch(/\b\d{2}\/\d{2}\/\d{4}\b/);
    expect(csvText).toContain(String(expectedTotals.totalPaymentIdr));
    expect(csvText).toContain(String(expectedTotals.netMerchandiseIdr));
    expect(csvText).toContain(String(expectedTotals.taxAmountIdr));
    expect(csvText).toContain(String(expectedTotals.serviceChargeAmountIdr));

    // Verify CSV numeric rows sum exactly to expectedTotals.totalPaymentIdr (RFC 4180 quote-aware split)
    const splitCsvRow = (line: string): string[] => {
      const cells: string[] = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cur += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          cells.push(cur);
          cur = "";
        } else {
          cur += ch;
        }
      }
      cells.push(cur);
      return cells;
    };

    const lines = csvText.trim().split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => l.startsWith("order_lookup_code,"));
    expect(headerIdx).toBeGreaterThanOrEqual(0);
    const cols = splitCsvRow(lines[headerIdx]!);
    const totalColIdx = cols.indexOf("total_payment_idr");
    const dataRows = lines.slice(headerIdx + 1).filter((l) => l.startsWith("AUS-"));
    expect(dataRows).toHaveLength(expectedTotals.orderCount);
    const summedCsvTotal = dataRows.reduce((sum, row) => {
      const cells = splitCsvRow(row);
      return sum + Number(cells[totalColIdx]);
    }, 0);
    expect(summedCsvTotal).toBe(expectedTotals.totalPaymentIdr);

    // Export pdfkit PDF
    const pdfRes = await ctx.app.inject({
      method: "POST",
      url: "/api/ops/reports/export",
      headers: { cookie: managerCookie },
      payload: { startDate: WIB_START, endDate: WIB_END, format: "pdf" },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(String(pdfRes.headers["content-type"])).toContain("application/pdf");
    const pdfBuf = pdfRes.rawPayload;
    expect(pdfBuf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pdfText = decodePdfReadableText(pdfBuf);
    expect(pdfText).toContain("10 Jan 2025");
    expect(pdfText).toContain("11 Jan 2025");
    expect(pdfText).toContain(formatIdr(expectedTotals.totalPaymentIdr));
    expect(pdfText).toContain(formatDateWib("2025-01-10T17:00:00Z", false));

    // Immutable REPORT_GENERATED audit entries logged for BOTH CSV and PDF exports
    const auditRes = await migrator.query<{
      actor_role: string;
      after_json: { format: string; startDate: string; endDate: string; totalPaymentIdr: number };
    }>(
      `SELECT actor_role, after_json FROM ops.audit_logs
       WHERE event_type = 'REPORT_GENERATED'
         AND after_json->>'startDate' = $1
         AND after_json->>'endDate' = $2
       ORDER BY occurred_at DESC
       LIMIT 2`,
      [WIB_START, WIB_END]
    );
    expect(auditRes.rows).toHaveLength(2);
    const formats = auditRes.rows.map((r) => r.after_json.format).sort();
    expect(formats).toEqual(["csv", "pdf"]);
    for (const row of auditRes.rows) {
      expect(row.actor_role).toBe("admin_manager");
      expect(row.after_json.totalPaymentIdr).toBe(expectedTotals.totalPaymentIdr);
    }
  });
});
