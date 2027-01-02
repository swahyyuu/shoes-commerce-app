import fs from "node:fs/promises";
import sharp from "sharp";
import { SEED_COUPONS } from "@aus/shared/fixtures";
import { parseEnv } from "../common/env.js";
import { encryptPii } from "../common/crypto.js";
import { createRolePool } from "../common/db/pools.js";
import { createLogger } from "../common/logger.js";
import {
  LocalDiskStorageAdapter,
  saveTicketEvidenceWebp,
} from "../common/adapters/storage.js";

const logger = createLogger({ service: "db-seed-demo" });

function wibDateIso(daysOffsetFromToday: number, hourWib: number, minuteWib = 15): string {
  const now = new Date();
  const wibFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayWibYmd = wibFormatter.format(now); // YYYY-MM-DD in Asia/Jakarta
  const base = new Date(`${todayWibYmd}T00:00:00+07:00`);
  base.setUTCDate(base.getUTCDate() + daysOffsetFromToday);
  const targetWibYmd = wibFormatter.format(base);
  const hh = String(hourWib).padStart(2, "0");
  const mm = String(minuteWib).padStart(2, "0");
  return new Date(`${targetWibYmd}T${hh}:${mm}:00+07:00`).toISOString();
}

async function createSampleWebpBuffer(label: string, accentHex: string): Promise<Buffer> {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
      <rect width="800" height="600" fill="#F6F1EA" />
      <rect x="40" y="40" width="720" height="520" rx="24" fill="#FFFFFF" stroke="#E0D5C8" stroke-width="4" />
      <circle cx="400" cy="250" r="110" fill="${accentHex}" fill-opacity="0.16" />
      <rect x="260" y="210" width="280" height="80" rx="18" fill="${accentHex}" />
      <text x="400" y="260" font-family="sans-serif" font-size="28" font-weight="700" fill="#FFFFFF" text-anchor="middle">${label}</text>
      <text x="400" y="385" font-family="sans-serif" font-size="24" font-weight="600" fill="#2A221C" text-anchor="middle">Alpha Universal Sneakers — Inspection Evidence</text>
      <text x="400" y="425" font-family="monospace" font-size="18" fill="#6E5F54" text-anchor="middle">DEMO-EVIDENCE-WEBP · VERIFIED-FORMAT</text>
    </svg>
  `.trim();
  return sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer();
}

/** Known legacy stray demo records removed in v1.11.0 (BUG-1110-01). */
const LEGACY_STRAY_ORDER_CODES = ["AUS-7R5K3B"] as const;
const LEGACY_STRAY_ORDER_IDS = ["ord_sbx_dlvd_05"] as const;
const LEGACY_STRAY_RETURN_IDS = ["ret_sbx_01"] as const;

async function cleanupLegacyStrayDemoRows(client: import("pg").PoolClient): Promise<void> {
  // Re-parent rev_sbx_01 to delivered analytics order ord_anl_16 so Air Force 1 keeps all 12 reviews
  await client.query(
    `UPDATE commerce.reviews
     SET order_id = 'ord_anl_16'
     WHERE order_id = ANY($1::text[])
       AND EXISTS (SELECT 1 FROM commerce.orders WHERE id = 'ord_anl_16')`,
    [LEGACY_STRAY_ORDER_IDS]
  );

  // Unlink legacy tickets referencing stray order codes (keeps tkt_sbx_01 intact for DB-role checks)
  await client.query(
    `UPDATE commerce.support_tickets
     SET order_lookup_code = NULL,
         order_id = CASE WHEN order_id = ANY($2::text[]) THEN NULL ELSE order_id END
     WHERE order_lookup_code = ANY($1::text[]) OR order_id = ANY($2::text[])`,
    [LEGACY_STRAY_ORDER_CODES, LEGACY_STRAY_ORDER_IDS]
  );

  await client.query(
    `UPDATE commerce.support_tickets
     SET linked_return_id = NULL
     WHERE linked_return_id = ANY($1::text[])`,
    [LEGACY_STRAY_RETURN_IDS]
  );
  await client.query(
    `UPDATE commerce.support_tickets
     SET reopened_from_return_id = NULL
     WHERE reopened_from_return_id = ANY($1::text[])`,
    [LEGACY_STRAY_RETURN_IDS]
  );

  await client.query(
    `UPDATE commerce.orders
     SET source_return_request_id = NULL
     WHERE id = ANY($1::text[]) OR source_return_request_id = ANY($2::text[])`,
    [LEGACY_STRAY_ORDER_IDS, LEGACY_STRAY_RETURN_IDS]
  );

  await client.query(
    `DELETE FROM commerce.return_exchange_requests
     WHERE id = ANY($1::text[]) OR order_id = ANY($2::text[])`,
    [LEGACY_STRAY_RETURN_IDS, LEGACY_STRAY_ORDER_IDS]
  );

  await client.query(
    `DELETE FROM commerce.notifications
     WHERE body LIKE ANY($1::text[]) OR title LIKE ANY($1::text[])`,
    [LEGACY_STRAY_ORDER_CODES.map((c) => `%${c}%`)]
  );

  await client.query(
    `DELETE FROM commerce.order_items
     WHERE order_id = ANY($1::text[])`,
    [LEGACY_STRAY_ORDER_IDS]
  );

  await client.query(
    `DELETE FROM commerce.orders
     WHERE id = ANY($1::text[]) OR lookup_code = ANY($2::text[])`,
    [LEGACY_STRAY_ORDER_IDS, LEGACY_STRAY_ORDER_CODES]
  );
}

/**
 * Idempotent realistic showcase demo data seed (FR-1100-40).
 * Safe to re-run 2x: zero duplicate rows, never alters sari@aus.local dormant state,
 * never modifies core coupons count, and writes real .webp evidence files into UPLOAD_DIR.
 */
export async function runDemoSeed(): Promise<{
  ordersCount: number;
  lowStockSkusUpdated: number;
  chatsCount: number;
  ticketsCount: number;
  returnsCount: number;
  evidenceFilesCount: number;
  multiColorDemoProduct: {
    id: string;
    slug: string;
    name: string;
    activeColorways: string[];
    extraVariantsUpserted: number;
  };
}> {
  const env = parseEnv(process.env);
  const pool = createRolePool("migrator", env);
  const storage = new LocalDiskStorageAdapter(env.UPLOAD_DIR);
  const client = await pool.connect();

  try {
    // 1. Resolve existing active customer (Budi) and staff owner (staff1@aus.local)
    const custRes = await client.query<{
      id: string;
      full_name: string;
      email_masked: string;
      phone_masked: string;
    }>(
      `SELECT id, full_name, email_masked, phone_masked
       FROM auth_customer.users
       WHERE email_masked = 'b***@aus.local'
       LIMIT 1`
    );
    const budi = custRes.rows[0];
    if (!budi) {
      throw new Error("Core seed customer budi@aus.local not found. Run core seed first.");
    }

    const staffRes = await client.query<{ id: string; full_name: string; role: string }>(
      `SELECT id, full_name, role
       FROM auth_staff.staff_accounts
       WHERE email = 'staff1@aus.local' AND status = 'active'
       LIMIT 1`
    );
    const staff1 = staffRes.rows[0];
    if (!staff1) {
      throw new Error("Core seed staff staff1@aus.local not found. Run core seed first.");
    }

    const prodRes = await client.query<{
      id: string;
      name: string;
      brand: string;
      brand_origin: string;
      gender: string;
      variant_id: string;
      colorway: string;
      size_eu: string | number;
      price_idr: string | number;
      sale_price_idr: string | number | null;
      unit_price: string | number;
      low_stock_threshold: number;
    }>(
      `SELECT p.id, p.name, p.brand, p.brand_origin, p.gender,
              v.id AS variant_id, v.colorway, v.size_eu,
              v.price_idr, v.sale_price_idr,
              COALESCE(v.sale_price_idr, v.price_idr) AS unit_price,
              v.low_stock_threshold
       FROM commerce.products p
       JOIN LATERAL (
         SELECT id, colorway, size_eu, price_idr, sale_price_idr, low_stock_threshold
         FROM commerce.product_variants
         WHERE product_id = p.id AND is_active = TRUE
         ORDER BY size_eu ASC, id ASC
         LIMIT 1
       ) v ON TRUE
       WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND p.is_draft = FALSE
       ORDER BY p.sku_base_code ASC`
    );
    if (prodRes.rows.length < 4) {
      throw new Error("Expected at least 4 active seeded products before running seed:demo.");
    }
    const products = prodRes.rows;

    // Pick deterministic active products for promo showcase orders (strictly non-stackable!)
    const flashTargetCandidates = [
      products.find((p) => p.id === "prd_hok_ClfOr5P8t3JnK1W2" && p.sale_price_idr === null),
      products.find((p) => p.id === "prd_brk_BstTp9R3x5LqV1H8" && p.sale_price_idr === null),
      ...products.filter((p) => p.sale_price_idr === null),
      ...products,
    ].filter((p): p is NonNullable<typeof p> => Boolean(p));
    const flashTargets: typeof products = [];
    for (const cand of flashTargetCandidates) {
      if (!flashTargets.some((x) => x.id === cand.id)) {
        flashTargets.push(cand);
      }
      if (flashTargets.length >= 2) break;
    }
    const flashTargetIds = new Set(flashTargets.map((p) => p.id));
    const alphaProduct =
      products.find(
        (p) =>
          p.id === "prd_jrd_Aj1HiCh3R9w5TzL2" &&
          !flashTargetIds.has(p.id) &&
          Number(p.unit_price) >= 500000
      ) ??
      products.find((p) => !flashTargetIds.has(p.id) && Number(p.unit_price) >= 500000) ??
      products[0]!;
    const localProduct =
      products.find(
        (p) =>
          p.id === "prd_cnv_ChkHiBk8T2k5LqV7" &&
          p.brand_origin === "local" &&
          !flashTargetIds.has(p.id) &&
          Number(p.unit_price) >= 300000
      ) ??
      products.find(
        (p) =>
          p.brand_origin === "local" &&
          !flashTargetIds.has(p.id) &&
          Number(p.unit_price) >= 300000
      ) ??
      products.find((p) => p.brand_origin === "local") ??
      products[2]!;
    const flashOrderProduct = flashTargets[0]!;

    const couponRes = await client.query<{
      id: string;
      code: string;
      discount_type: "percentage" | "fixed_idr";
      discount_value: number;
      max_discount_idr: string | number | null;
      min_order_idr: string | number;
      global_usage_limit: number;
    }>(
      `SELECT id, code, discount_type, discount_value, max_discount_idr, min_order_idr, global_usage_limit
       FROM commerce.coupons
       WHERE code = ANY($1::text[])`,
      [["ALPHA10", "LOCAL50K"]]
    );
    const couponByCode = new Map(couponRes.rows.map((c) => [c.code, c]));

    // 2. Prepare clean .webp evidence images in UPLOAD_DIR (idempotent — reuse existing file if present)
    const evidenceSpecs = [
      { key: "ret_a_1", attId: "tka_demo_w10_a1", label: "BOX-CHECK", color: "#B54534", origName: "return-a-box-evidence.webp" },
      { key: "ret_a_2", attId: "tka_demo_w10_a2", label: "SOLE-VIEW", color: "#2D6A4F", origName: "return-a-sole-evidence.webp" },
      { key: "ret_b_1", attId: "tka_demo_w10_b1", label: "HEEL-STITCH", color: "#9C4221", origName: "return-b-heel-evidence.webp" },
      { key: "ret_c_1", attId: "tka_demo_w10_c1", label: "SIZE-TAG", color: "#1D4ED8", origName: "return-c-tag-evidence.webp" },
      { key: "ret_d_1", attId: "tka_demo_w10_d1", label: "COMPLETE-QC", color: "#4338CA", origName: "return-d-qc-evidence.webp" },
    ] as const;

    const existingAttRes = await client.query<{
      id: string;
      storage_key: string;
      original_name_sanitized: string;
      size_bytes: number;
      width: number;
      height: number;
    }>(
      `SELECT id, storage_key, original_name_sanitized, size_bytes, width, height
       FROM commerce.support_ticket_attachments
       WHERE id = ANY($1::text[])`,
      [evidenceSpecs.map((s) => s.attId)]
    );
    const existingAttById = new Map(existingAttRes.rows.map((r) => [r.id, r]));

    const storedEvidence: Record<
      string,
      { storageKey: string; originalNameSanitized: string; sizeBytes: number; width: number; height: number }
    > = {};
    for (const spec of evidenceSpecs) {
      const existing = existingAttById.get(spec.attId);
      let reusable = false;
      if (existing) {
        try {
          await fs.access(storage.resolveSafePath(existing.storage_key));
          reusable = true;
        } catch {
          reusable = false;
        }
      }
      if (existing && reusable) {
        storedEvidence[spec.key] = {
          storageKey: existing.storage_key,
          originalNameSanitized: existing.original_name_sanitized,
          sizeBytes: existing.size_bytes,
          width: existing.width,
          height: existing.height,
        };
      } else {
        const buf = await createSampleWebpBuffer(spec.label, spec.color);
        const saved = await saveTicketEvidenceWebp(storage, {
          buffer: buf,
          originalFilename: spec.origName,
          declaredMimeType: "image/webp",
        });
        storedEvidence[spec.key] = {
          storageKey: saved.storageKey,
          originalNameSanitized: saved.originalNameSanitized,
          sizeBytes: saved.sizeBytes,
          width: saved.width,
          height: saved.height,
        };
      }
    }

    await client.query("BEGIN");

    // 2b. Remove known legacy stray demo rows (e.g. AUS-7R5K3B, orphan ret_sbx_01) idempotently
    await cleanupLegacyStrayDemoRows(client);

    // 3. Ensure at least 2 real active product variant SKUs sit at/below low_stock_threshold (> 0)
    const lowStockTargets = [products[0]!.variant_id, products[1]!.variant_id];
    await client.query(
      `UPDATE commerce.product_variants
       SET stock_available = LEAST(GREATEST(1, low_stock_threshold - 2), 3),
           updated_at = NOW()
       WHERE id = ANY($1::text[])
         AND stock_available > low_stock_threshold`,
      [lowStockTargets]
    );

    // 3a. Persistent multi-color demo product (FR-1110-12 / 4A — core seed.ts untouched)
    // Primary "Triple White" stays first; extra colorways share the existing .webp gallery (no migration).
    const multiColorProductId = "prd_nke_Af1LwWh7K3m9PqR2";
    const multiColorCheck = await client.query<{ id: string; seo_slug: string; name: string }>(
      `SELECT id, seo_slug, name
       FROM commerce.products
       WHERE id = $1 AND archived_at IS NULL AND deleted_at IS NULL AND is_draft = FALSE
       LIMIT 1`,
      [multiColorProductId]
    );
    const extraColorwaySpecs = [
      { id: "var_af1Blk_40_K7mP2xLq", colorway: "Obsidian Black", sizeEu: 40, sizeUs: "7.5", sizeUk: "6.5", sizeCm: "26", priceIdr: 1599000, stock: 8 },
      { id: "var_af1Blk_41_K7mP2xLq", colorway: "Obsidian Black", sizeEu: 41, sizeUs: "8", sizeUk: "7", sizeCm: "26.5", priceIdr: 1599000, stock: 9 },
      { id: "var_af1Blk_42_K7mP2xLq", colorway: "Obsidian Black", sizeEu: 42, sizeUs: "9", sizeUk: "8", sizeCm: "27.5", priceIdr: 1599000, stock: 10 },
      { id: "var_af1Blk_43_K7mP2xLq", colorway: "Obsidian Black", sizeEu: 43, sizeUs: "10", sizeUk: "9", sizeCm: "28", priceIdr: 1599000, stock: 7 },
      { id: "var_af1Snd_40_K7mP2xLq", colorway: "Desert Sand", sizeEu: 40, sizeUs: "7.5", sizeUk: "6.5", sizeCm: "26", priceIdr: 1549000, stock: 0 },
      { id: "var_af1Snd_41_K7mP2xLq", colorway: "Desert Sand", sizeEu: 41, sizeUs: "8", sizeUk: "7", sizeCm: "26.5", priceIdr: 1549000, stock: 0 },
      { id: "var_af1Snd_42_K7mP2xLq", colorway: "Desert Sand", sizeEu: 42, sizeUs: "9", sizeUk: "8", sizeCm: "27.5", priceIdr: 1549000, stock: 0 },
    ] as const;
    let multiColorDemoProduct = {
      id: multiColorProductId,
      slug: "nike-air-force-1-low",
      name: "Air Force 1 Low Style — Triple White",
      activeColorways: [] as string[],
      extraVariantsUpserted: 0,
    };
    if (multiColorCheck.rows[0]) {
      const targetProd = multiColorCheck.rows[0];
      const baseTsRes = await client.query<{ base_ts: Date | null }>(
        `SELECT MIN(created_at) AS base_ts
         FROM commerce.product_variants
         WHERE product_id = $1 AND LOWER(colorway) = 'triple white'`,
        [targetProd.id]
      );
      const baseTs = baseTsRes.rows[0]?.base_ts ?? new Date();
      for (const spec of extraColorwaySpecs) {
        // Keep primary "Triple White" strictly first when sorting by created_at ASC even if core seed inserted all colorways in one transaction
        const offsetSeconds = spec.colorway === "Obsidian Black" ? 10 : 20;
        const orderedCreatedAt = new Date(baseTs.getTime() + offsetSeconds * 1000).toISOString();
        await client.query(
          `INSERT INTO commerce.product_variants (
             id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
             price_idr, sale_price_idr, stock_available, stock_reserved, low_stock_threshold, is_active, created_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             $8, NULL, $9, 0, 5, TRUE, $10::timestamptz
           )
           ON CONFLICT (product_id, colorway, size_eu) DO UPDATE SET
             size_us = EXCLUDED.size_us,
             size_uk = EXCLUDED.size_uk,
             size_cm = EXCLUDED.size_cm,
             price_idr = EXCLUDED.price_idr,
             sale_price_idr = NULL,
             stock_available = EXCLUDED.stock_available,
             low_stock_threshold = EXCLUDED.low_stock_threshold,
             is_active = TRUE,
             created_at = EXCLUDED.created_at,
             updated_at = NOW()`,
          [
            spec.id,
            targetProd.id,
            spec.colorway,
            spec.sizeEu,
            spec.sizeUs,
            spec.sizeUk,
            spec.sizeCm,
            spec.priceIdr,
            spec.stock,
            orderedCreatedAt,
          ]
        );
      }
      const cwRes = await client.query<{ colorway: string }>(
        `SELECT colorway
         FROM commerce.product_variants
         WHERE product_id = $1 AND is_active = TRUE
         GROUP BY colorway
         ORDER BY MIN(created_at) ASC, colorway ASC`,
        [targetProd.id]
      );
      multiColorDemoProduct = {
        id: targetProd.id,
        slug: targetProd.seo_slug,
        name: targetProd.name,
        activeColorways: cwRes.rows.map((r) => r.colorway),
        extraVariantsUpserted: extraColorwaySpecs.length,
      };
    }

    // 3b. Ensure 1 deterministic active demo Flash Sale exists (core seed.ts untouched)
    const demoFlashSaleId = "fls_demo_w6_spotlight";
    const demoFlashDiscountPct = 20;
    const demoFlashStartsAt = wibDateIso(-5, 0, 0);
    const demoFlashEndsAt = wibDateIso(14, 23, 59);
    await client.query(
      `INSERT INTO commerce.flash_sales (
         id, promo_slug, title, banner_subtitle, discount_percent,
         starts_at, ends_at, status, campaign_type, pricing_mode,
         show_on_homepage, is_draft, target_product_ids_json
       ) VALUES (
         $1,'w6-sneaker-spotlight','Year-End Sneaker Spotlight — 20% Off',
         'Limited-time 20% flash drop on active footwear (non-stackable with coupons)',
         $2,$3::timestamptz,$4::timestamptz,'active','flash_sale','uniform_percent',
         TRUE,FALSE,$5::jsonb
       )
       ON CONFLICT (id) DO UPDATE SET
         starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at,
         status = 'active',
         is_draft = FALSE,
         paused_at = NULL,
         discount_percent = EXCLUDED.discount_percent,
         target_product_ids_json = EXCLUDED.target_product_ids_json`,
      [
        demoFlashSaleId,
        demoFlashDiscountPct,
        demoFlashStartsAt,
        demoFlashEndsAt,
        JSON.stringify(flashTargets.map((p) => p.id)),
      ]
    );
    for (let i = 0; i < flashTargets.length; i++) {
      const fp = flashTargets[i]!;
      const promoPrice = Math.round((Number(fp.price_idr) * (100 - demoFlashDiscountPct)) / 100);
      await client.query(
        `INSERT INTO commerce.flash_sale_items (
           id, flash_sale_id, product_id, promo_price_idr, discount_percent
         ) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET
           product_id = EXCLUDED.product_id,
           promo_price_idr = EXCLUDED.promo_price_idr,
           discount_percent = EXCLUDED.discount_percent,
           updated_at = NOW()`,
        [`fsi_demo_w6_${i + 1}`, demoFlashSaleId, fp.id, promoPrice, demoFlashDiscountPct]
      );
    }

    // 4. Realistic Orders (12 orders covering EVERY OrderStatusSchema status + delivered+refunded,
    //    2 core coupon orders [ALPHA10, LOCAL50K], and 1 non-stackable active Flash-Sale order)
    const shipEnc = encryptPii(
      JSON.stringify({
        name: budi.full_name,
        email: "budi@aus.local",
        phone: "+6281234564821",
        address: "Jl. Senopati No. 45, Kebayoran Baru",
        city: "Jakarta Selatan",
        province: "DKI Jakarta",
        postalCode: "12190",
        lat: -6.2315,
        lng: 106.8091,
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    interface DemoOrderSpec {
      id: string;
      token: string;
      code: string;
      status: "pending_payment" | "paid" | "packing" | "shipped" | "delivered" | "cancelled" | "refunded";
      payStatus: "unpaid" | "paid" | "expired" | "refunded";
      channel: string;
      courier: string;
      tier: string;
      awb: string | null;
      product: (typeof products)[number];
      qty: number;
      dayOff: number;
      hourWib: number;
      minuteWib?: number;
      province: string;
      couponCode?: "ALPHA10" | "LOCAL50K";
      isFlashSale?: boolean;
      cancelReason?: string | null;
      note?: string;
    }

    const demoOrders: DemoOrderSpec[] = [
      {
        id: "ord_demo_w10_today_1",
        token: "tok_demo_w10_t1A8mQ",
        code: "DMO-W10T1A",
        status: "paid",
        payStatus: "paid",
        channel: "qris",
        courier: "JNE",
        tier: "YES",
        awb: null,
        product: products[0]!,
        qty: 2,
        dayOff: 0,
        hourWib: 1,
        province: "DKI Jakarta",
        note: "Demo showcase order — paid today WIB",
      },
      {
        id: "ord_demo_w10_today_2",
        token: "tok_demo_w10_t2B9nR",
        code: "DMO-W10T2B",
        status: "paid",
        payStatus: "paid",
        channel: "gopay",
        courier: "SiCepat",
        tier: "BEST",
        awb: null,
        product: products[1]!,
        qty: 1,
        dayOff: 0,
        hourWib: 1,
        minuteWib: 30,
        province: "Jawa Barat",
        note: "Demo showcase order — paid today WIB",
      },
      {
        id: "ord_demo_w10_yest_paid",
        token: "tok_demo_w10_y1C4pS",
        code: "DMO-W10Y1C",
        status: "paid",
        payStatus: "paid",
        channel: "va_bca",
        courier: "J&T Express",
        tier: "EZ",
        awb: null,
        product: products[2]!,
        qty: 1,
        dayOff: -1,
        hourWib: 14,
        province: "Jawa Timur",
        note: "Demo showcase order — paid yesterday WIB",
      },
      {
        id: "ord_demo_w10_ship",
        token: "tok_demo_w10_s1D7qT",
        code: "DMO-W10S1D",
        status: "shipped",
        payStatus: "paid",
        channel: "ovo",
        courier: "JNE",
        tier: "REG",
        awb: "JNEW10998811",
        product: products[3]!,
        qty: 1,
        dayOff: -2,
        hourWib: 11,
        province: "Bali",
        note: "Double-box protection requested",
      },
      {
        id: "ord_demo_w10_dlvd",
        token: "tok_demo_w10_d1E2rU",
        code: "DMO-W10D1E",
        status: "delivered",
        payStatus: "paid",
        channel: "va_mandiri",
        courier: "AnterAja",
        tier: "REG",
        awb: "ANTW10776655",
        product: products[0]!,
        qty: 1,
        dayOff: -3,
        hourWib: 10,
        province: "DKI Jakarta",
        note: "Completed delivery linked to return claims",
      },
      {
        id: "ord_demo_w10_canc",
        token: "tok_demo_w10_c1F5sV",
        code: "DMO-W10C1F",
        status: "cancelled",
        payStatus: "expired",
        channel: "dana",
        courier: "JNE",
        tier: "REG",
        awb: null,
        product: products[2]!,
        qty: 1,
        dayOff: -4,
        hourWib: 16,
        province: "Banten",
        cancelReason: "Payment window expired (30 minutes unpaid); stock restored.",
        note: "Cancelled after payment timeout",
      },
      {
        id: "ord_demo_w10_ret_done",
        token: "tok_demo_w10_r1G8tW",
        code: "DMO-W10R1G",
        status: "delivered",
        payStatus: "refunded",
        channel: "va_bca",
        courier: "SiCepat",
        tier: "REG",
        awb: "SCPW10443322",
        product: products[3]!,
        qty: 1,
        dayOff: 0,
        hourWib: 0,
        province: "DI Yogyakarta",
        note: "Synced 1:1 from completed Return D (Delivered + Refunded)",
      },
      {
        id: "ord_demo_w6_pend",
        token: "tok_demo_w6_p1N0aB",
        code: "DMO-W6PN01",
        status: "pending_payment",
        payStatus: "unpaid",
        channel: "va_bca",
        courier: "AnterAja",
        tier: "Regular",
        awb: null,
        product: products[1]!,
        qty: 1,
        dayOff: 0,
        hourWib: 0,
        minuteWib: 40,
        province: "Sumatera Utara",
        note: "Awaiting customer Virtual Account transfer",
      },
      {
        id: "ord_demo_w6_pack_cpn",
        token: "tok_demo_w6_p2C0cD",
        code: "DMO-W6PC02",
        status: "packing",
        payStatus: "paid",
        channel: "qris",
        courier: "SiCepat",
        tier: "BEST",
        awb: null,
        product: alphaProduct,
        qty: 1,
        dayOff: -1,
        hourWib: 9,
        province: "DKI Jakarta",
        couponCode: "ALPHA10",
        note: "Regular-priced pair using core coupon ALPHA10 (10%, capped Rp 150.000)",
      },
      {
        id: "ord_demo_w6_dlvd_loc",
        token: "tok_demo_w6_l3C0eF",
        code: "DMO-W6LC03",
        status: "delivered",
        payStatus: "paid",
        channel: "gopay",
        courier: "J&T Express",
        tier: "EZ",
        awb: "JNTW60554433",
        product: localProduct,
        qty: 1,
        dayOff: -2,
        hourWib: 13,
        province: "Jawa Barat",
        couponCode: "LOCAL50K",
        note: "Local-brand order using core coupon LOCAL50K (Rp 50.000 off)",
      },
      {
        id: "ord_demo_w6_flsh",
        token: "tok_demo_w6_f4S0gH",
        code: "DMO-W6FS04",
        status: "paid",
        payStatus: "paid",
        channel: "va_mandiri",
        courier: "JNE",
        tier: "YES",
        awb: null,
        product: flashOrderProduct,
        qty: 1,
        dayOff: -1,
        hourWib: 10,
        province: "Kalimantan Timur",
        isFlashSale: true,
        note: "Active Flash-Sale order (20% drop, strictly non-stackable with coupons)",
      },
      {
        id: "ord_demo_w6_rfnd",
        token: "tok_demo_w6_r5F0iJ",
        code: "DMO-W6RF05",
        status: "refunded",
        payStatus: "refunded",
        channel: "ovo",
        courier: "SiCepat",
        tier: "REG",
        awb: "SCPW60991122",
        product: products[2]!,
        qty: 1,
        dayOff: -2,
        hourWib: 15,
        province: "Sulawesi Selatan",
        cancelReason: "Full refund completed following approved defect claim.",
        note: "Refunded order excluded from Net Revenue",
      },
    ];

    for (const o of demoOrders) {
      const p = o.product;
      const baseUnitPrice = o.isFlashSale
        ? Math.round((Number(p.price_idr) * (100 - demoFlashDiscountPct)) / 100)
        : Number(p.unit_price);
      const subtotal = baseUnitPrice * o.qty;

      // Exact coupon calculation matching cart-checkout.ts computeLockedPricing
      const appliedCoupon = o.couponCode ? couponByCode.get(o.couponCode) ?? null : null;
      let discountAmt = 0;
      if (appliedCoupon && !o.isFlashSale) {
        if (appliedCoupon.discount_type === "percentage") {
          const raw = Math.round((subtotal * appliedCoupon.discount_value) / 100);
          discountAmt =
            appliedCoupon.max_discount_idr !== null
              ? Math.min(raw, Number(appliedCoupon.max_discount_idr))
              : raw;
        } else {
          discountAmt = Math.min(appliedCoupon.discount_value, subtotal);
        }
        discountAmt = Math.max(0, Math.min(discountAmt, subtotal));
      }
      const netMerchandise = subtotal - discountAmt;
      const shipFee = 15000;
      const svcFee = 2500;
      const taxAmt = Math.round(netMerchandise * 0.11);
      const total = netMerchandise + shipFee + svcFee + taxAmt;

      const createdAtMs = Date.parse(wibDateIso(o.dayOff, o.hourWib, o.minuteWib ?? 15));
      const nowMs = Date.now();
      const createdAt = new Date(Math.min(createdAtMs, nowMs - 60_000 * 10)).toISOString();
      const paidAt =
        o.payStatus === "paid" || o.payStatus === "refunded"
          ? new Date(Math.min(Date.parse(createdAt) + 3 * 60_000, nowMs - 60_000 * 6)).toISOString()
          : null;
      const deliveredAt =
        o.status === "delivered"
          ? new Date(Math.min(Date.parse(paidAt ?? createdAt) + 4 * 60_000, nowMs - 60_000 * 2)).toISOString()
          : null;
      const expiresAt =
        o.status === "pending_payment"
          ? new Date(nowMs + 25 * 60_000).toISOString()
          : new Date(Date.parse(createdAt) + 30 * 60_000).toISOString();

      await client.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at, delivered_at,
           merchandise_subtotal_idr, coupon_id, coupon_code_snapshot, discount_amount_idr,
           net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, awb_tracking_number,
           shipping_province, shipping_snapshot_enc, cancel_reason, customer_notes, order_notes,
           idempotency_key, created_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10,$11,
           $12,$13,$14,$15,$16,$17,'flat_idr',2500,$18,'exclusive',11.00,$19,$20,
           $21,$22,$23,$24,$25,$26,$27,$27,$28,$29::timestamptz
         )
         ON CONFLICT (id) DO UPDATE SET
           created_at = EXCLUDED.created_at,
           paid_at = EXCLUDED.paid_at,
           delivered_at = EXCLUDED.delivered_at,
           payment_expires_at = EXCLUDED.payment_expires_at,
           status = EXCLUDED.status,
           payment_status = EXCLUDED.payment_status,
           coupon_id = EXCLUDED.coupon_id,
           coupon_code_snapshot = EXCLUDED.coupon_code_snapshot,
           discount_amount_idr = EXCLUDED.discount_amount_idr,
           merchandise_subtotal_idr = EXCLUDED.merchandise_subtotal_idr,
           net_merchandise_idr = EXCLUDED.net_merchandise_idr,
           tax_amount_idr = EXCLUDED.tax_amount_idr,
           total_payment_idr = EXCLUDED.total_payment_idr,
           cancel_reason = EXCLUDED.cancel_reason`,
        [
          o.id,
          o.token,
          o.code,
          budi.id,
          o.status,
          o.channel,
          o.payStatus,
          `DEMO-${o.code}`,
          expiresAt,
          paidAt,
          deliveredAt,
          subtotal,
          appliedCoupon?.id ?? null,
          appliedCoupon?.code ?? null,
          discountAmt,
          netMerchandise,
          shipFee,
          svcFee,
          taxAmt,
          total,
          o.courier,
          o.tier,
          o.awb,
          o.province,
          shipEnc,
          o.cancelReason ?? null,
          o.note ?? "Demo showcase order",
          `demo-w10-idem-${o.id}`,
          createdAt,
        ]
      );

      await client.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO NOTHING`,
        [
          `oit_${o.id}`,
          o.id,
          p.id,
          p.variant_id,
          p.name,
          p.brand,
          p.brand_origin,
          p.gender,
          p.colorway,
          Number(p.size_eu),
          baseUnitPrice,
          o.qty,
          o.isFlashSale ? "Flash Sale 20% Off — non-stackable" : "Demo showcase order",
        ]
      );

      // Chronological append-only order status audit entries (idempotent ON CONFLICT DO NOTHING)
      const baseTs = Date.parse(paidAt ?? createdAt);
      const stepIso = (mins: number) =>
        new Date(Math.min(baseTs + mins * 60_000, nowMs - 10_000)).toISOString();

      const auditEvents: Array<{
        suffix: string;
        eventType: string;
        before: Record<string, unknown> | null;
        after: Record<string, unknown>;
        reason: string | null;
        at: string;
      }> = [];

      if (o.status === "packing" || o.status === "shipped" || o.status === "delivered" || o.status === "refunded") {
        auditEvents.push({
          suffix: "pack",
          eventType: "ORDER_STATUS_UPDATED",
          before: { status: "paid" },
          after: { status: "packing" },
          reason: o.couponCode ? `Coupon ${o.couponCode} verified; moved to packing` : "Moved to packing station",
          at: stepIso(1),
        });
      }
      if (o.status === "shipped" || o.status === "delivered" || o.status === "refunded") {
        auditEvents.push({
          suffix: "ship",
          eventType: "ORDER_SHIPPED",
          before: { status: "packing", awb: null },
          after: { status: "shipped", awb: o.awb },
          reason: `Dispatched via ${o.courier} ${o.tier}`,
          at: stepIso(2),
        });
      }
      if (o.status === "delivered") {
        auditEvents.push({
          suffix: "dlvd",
          eventType: "ORDER_DELIVERED",
          before: { status: "shipped" },
          after: { status: "delivered", awb: o.awb },
          reason: "Confirmed delivered by courier",
          at: stepIso(3),
        });
      }
      if (o.status === "delivered" && o.payStatus === "refunded") {
        auditEvents.push({
          suffix: "rfnd_sync",
          eventType: "ORDER_RETURN_UPDATED",
          before: { paymentStatus: "paid" },
          after: { status: "delivered", paymentStatus: "refunded", returnCode: "RET-W10DD4" },
          reason: "Synced 1:1 with completed Return D",
          at: stepIso(4),
        });
      }
      if (o.status === "cancelled") {
        auditEvents.push({
          suffix: "canc",
          eventType: "ORDER_CANCELLED",
          before: { status: "pending_payment" },
          after: { status: "cancelled" },
          reason: o.cancelReason ?? "Cancelled",
          at: stepIso(30),
        });
      }
      if (o.status === "refunded") {
        auditEvents.push({
          suffix: "rfnd",
          eventType: "ORDER_STATUS_UPDATED",
          before: { status: "delivered", paymentStatus: "paid" },
          after: { status: "refunded", paymentStatus: "refunded" },
          reason: o.cancelReason ?? "Full refund completed",
          at: stepIso(4),
        });
      }

      for (const ev of auditEvents) {
        await client.query(
          `INSERT INTO ops.audit_logs (
             id, actor_id, actor_role, event_type, target_type, target_id,
             before_json, after_json, ip_summary, reason, occurred_at
           ) VALUES ($1,$2,$3,$4,'order',$5,$6::jsonb,$7::jsonb,'127.0.0.1',$8,$9::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [
            `aud_demo_w6_${o.id}_${ev.suffix}`,
            staff1.id,
            staff1.role,
            ev.eventType,
            o.code,
            ev.before ? JSON.stringify(ev.before) : null,
            JSON.stringify(ev.after),
            ev.reason,
            ev.at,
          ]
        );
      }
    }

    // 4b. Reconcile core coupon global_used_count idempotently (baseline + demo orders, ZERO drift on re-run)
    for (const cpnCode of ["ALPHA10", "LOCAL50K"] as const) {
      const seedBaseline = SEED_COUPONS.find((c) => c.code === cpnCode)?.globalUsedCount;
      const cpnRow = couponByCode.get(cpnCode);
      if (cpnRow && typeof seedBaseline === "number") {
        await client.query(
          `UPDATE commerce.coupons
           SET global_used_count = LEAST(
                 global_usage_limit,
                 $2 + (SELECT COUNT(*)::int FROM commerce.orders WHERE coupon_id = $1 AND id LIKE 'ord_demo_w6_%')
               ),
               updated_at = NOW()
           WHERE id = $1`,
          [cpnRow.id, seedBaseline]
        );
      }
    }

    // 5. Realistic Customer Chats (5 threads: 2 unread general, 1 answered general, 1 resolved general, 1 Focus Mode owned by staff1)
    const demoChats = [
      {
        id: "cht_demo_w10_unread_1",
        topic: "product_inquiry",
        productId: products[0]!.id,
        assignedStaffId: null,
        focusStaffId: null,
        status: "open",
        unanswered: true,
        messages: [
          {
            id: "cmsg_demo_w10_u1_a",
            senderType: "customer",
            senderId: budi.id,
            senderName: budi.full_name,
            roleLabel: null,
            body: "Hi team! Is EU 42 still available in stock for immediate shipment today?",
            minutesAgo: 25,
          },
        ],
      },
      {
        id: "cht_demo_w10_unread_2",
        topic: "order_support",
        productId: products[1]!.id,
        assignedStaffId: null,
        focusStaffId: null,
        status: "open",
        unanswered: true,
        messages: [
          {
            id: "cmsg_demo_w10_u2_a",
            senderType: "customer",
            senderId: budi.id,
            senderName: budi.full_name,
            roleLabel: null,
            body: "Can I confirm double-box protection for my order DMO-W10T1A?",
            minutesAgo: 12,
          },
        ],
      },
      {
        id: "cht_demo_w10_ans_1",
        topic: "general_help",
        productId: null,
        assignedStaffId: staff1.id,
        focusStaffId: null,
        status: "waiting_customer",
        unanswered: false,
        messages: [
          {
            id: "cmsg_demo_w10_a1_a",
            senderType: "customer",
            senderId: budi.id,
            senderName: budi.full_name,
            roleLabel: null,
            body: "Do you ship via SiCepat BEST on weekends?",
            minutesAgo: 90,
          },
          {
            id: "cmsg_demo_w10_a1_b",
            senderType: "staff",
            senderId: staff1.id,
            senderName: staff1.full_name,
            roleLabel: "Staff",
            body: "Yes, Saturday pickups run until 15:00 WIB for Jakarta orders.",
            minutesAgo: 70,
          },
        ],
      },
      {
        id: "cht_demo_w10_res_1",
        topic: "general_help",
        productId: null,
        assignedStaffId: staff1.id,
        focusStaffId: null,
        status: "resolved",
        unanswered: false,
        messages: [
          {
            id: "cmsg_demo_w10_r1_a",
            senderType: "customer",
            senderId: budi.id,
            senderName: budi.full_name,
            roleLabel: null,
            body: "Thanks for confirming the insole measurements!",
            minutesAgo: 240,
          },
          {
            id: "cmsg_demo_w10_r1_b",
            senderType: "staff",
            senderId: staff1.id,
            senderName: staff1.full_name,
            roleLabel: "Staff",
            body: "Glad we could help! Marking this thread resolved.",
            minutesAgo: 230,
          },
        ],
      },
      {
        id: "cht_demo_w10_focus_1",
        topic: "order_support",
        productId: products[2]!.id,
        assignedStaffId: staff1.id,
        focusStaffId: staff1.id,
        status: "waiting_customer",
        unanswered: false,
        messages: [
          {
            id: "cmsg_demo_w10_f1_a",
            senderType: "customer",
            senderId: budi.id,
            senderName: budi.full_name,
            roleLabel: null,
            body: "I need priority courier tracking assistance for DMO-W10S1D.",
            minutesAgo: 45,
          },
          {
            id: "cmsg_demo_w10_f1_b",
            senderType: "staff",
            senderId: staff1.id,
            senderName: staff1.full_name,
            roleLabel: "Staff",
            body: "I have enabled Focus Mode on this chat and contacted JNE operations for a live ETA.",
            minutesAgo: 35,
          },
        ],
      },
    ] as const;

    for (const c of demoChats) {
      const oldestMin = Math.max(...c.messages.map((m) => m.minutesAgo));
      const latestMin = Math.min(...c.messages.map((m) => m.minutesAgo));
      await client.query(
        `INSERT INTO commerce.chat_threads (
           id, user_id, topic, product_id, assigned_staff_id, focus_staff_id,
           status, unanswered_since, created_at, last_message_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,
           CASE WHEN $8::boolean THEN NOW() - ($9::int * INTERVAL '1 minute') ELSE NULL END,
           NOW() - ($10::int * INTERVAL '1 minute'),
           NOW() - ($9::int * INTERVAL '1 minute')
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          c.id,
          budi.id,
          c.topic,
          c.productId,
          c.assignedStaffId,
          c.focusStaffId,
          c.status,
          c.unanswered,
          latestMin,
          oldestMin,
        ]
      );

      for (const m of c.messages) {
        await client.query(
          `INSERT INTO commerce.chat_messages (
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() - ($8::int * INTERVAL '1 minute'))
           ON CONFLICT (id) DO NOTHING`,
          [m.id, c.id, m.senderType, m.senderId, m.senderName, m.roleLabel, m.body, m.minutesAgo]
        );
      }
    }

    // 6. Support Tickets (6 tickets: ZERO resting 'resolved' — 1 open none, 1 claimed high, 4 auto-closed linked to Returns A/B/C/D)
    const demoTickets = [
      {
        id: "tkt_demo_w10_open_1",
        code: "TKT-W10IN1",
        category: "order_problem",
        priority: "none",
        assigneeStaffId: null,
        assigneeName: null,
        orderId: "ord_demo_w10_today_1",
        orderCode: "DMO-W10T1A",
        subject: "Confirm gift box packaging note",
        message: "Hi, please ensure the extra gift wrap note is included inside my parcel.",
        status: "open",
        autoClosed: false,
      },
      {
        id: "tkt_demo_w10_claimed_1",
        code: "TKT-W10CL2",
        category: "shipping_delivery",
        priority: "high",
        assigneeStaffId: staff1.id,
        assigneeName: staff1.full_name,
        orderId: "ord_demo_w10_ship",
        orderCode: "DMO-W10S1D",
        subject: "Courier scan delay inquiry",
        message: "Tracking number JNEW10998811 has stayed at the sorting hub for 24 hours.",
        status: "in_progress",
        autoClosed: false,
      },
      {
        id: "tkt_demo_w10_ret_a",
        code: "TKT-W10RA1",
        category: "product_defect",
        priority: "high",
        assigneeStaffId: staff1.id,
        assigneeName: staff1.full_name,
        orderId: "ord_demo_w10_dlvd",
        orderCode: "DMO-W10D1E",
        subject: "Return A — Box corner crease claim",
        message: "Outer shoe box arrived creased; submitting inspection photos for return review.",
        status: "closed",
        autoClosed: true,
      },
      {
        id: "tkt_demo_w10_ret_b",
        code: "TKT-W10RB2",
        category: "product_defect",
        priority: "normal",
        assigneeStaffId: staff1.id,
        assigneeName: staff1.full_name,
        orderId: "ord_demo_w10_dlvd",
        orderCode: "DMO-W10D1E",
        subject: "Return B — Heel stitching inspection",
        message: "Found uneven stitching on the left heel tab; requesting evidence review.",
        status: "closed",
        autoClosed: true,
      },
      {
        id: "tkt_demo_w10_ret_c",
        code: "TKT-W10RC3",
        category: "size_exchange",
        priority: "normal",
        assigneeStaffId: staff1.id,
        assigneeName: staff1.full_name,
        orderId: "ord_demo_w10_dlvd",
        orderCode: "DMO-W10D1E",
        subject: "Return C — Exchange size approved",
        message: "Proof verified valid; proceeding with replacement pair packing.",
        status: "closed",
        autoClosed: true,
      },
      {
        id: "tkt_demo_w10_ret_d",
        code: "TKT-W10RD4",
        category: "size_exchange",
        priority: "normal",
        assigneeStaffId: staff1.id,
        assigneeName: staff1.full_name,
        orderId: "ord_demo_w10_ret_done",
        orderCode: "DMO-W10R1G",
        subject: "Return D — Completed exchange & refund sync",
        message: "Completed full done_review -> packing -> shipping -> delivered workflow.",
        status: "closed",
        autoClosed: true,
      },
    ] as const;

    for (const t of demoTickets) {
      await client.query(
        `INSERT INTO commerce.support_tickets (
           id, ticket_code, user_id, category, priority, assignee_staff_id, assignee_display_name,
           order_id, order_lookup_code, subject, message, status,
           in_progress_at, resolved_at, closed_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text,
           CASE WHEN $12::text IN ('in_progress','closed') THEN NOW() - INTERVAL '3 hours' ELSE NULL END,
           CASE WHEN $12::text = 'closed' THEN NOW() - INTERVAL '2 hours' ELSE NULL END,
           CASE WHEN $12::text = 'closed' THEN NOW() - INTERVAL '2 hours' + INTERVAL '1 second' ELSE NULL END
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          t.id,
          t.code,
          budi.id,
          t.category,
          t.priority,
          t.assigneeStaffId,
          t.assigneeName,
          t.orderId,
          t.orderCode,
          t.subject,
          t.message,
          t.status,
        ]
      );

      await client.query(
        `INSERT INTO commerce.support_ticket_status_history (
           id, ticket_id, from_status, to_status, actor_staff_id, actor_display_name, actor_role, note, created_at
         ) VALUES ($1,$2,NULL,'open',NULL,$3,'Customer','Support ticket submitted', NOW() - INTERVAL '5 hours')
         ON CONFLICT (id) DO NOTHING`,
        [`sth_demo_open_${t.id}`, t.id, budi.full_name]
      );

      if (t.status === "in_progress" || t.status === "closed") {
        await client.query(
          `INSERT INTO commerce.support_ticket_status_history (
             id, ticket_id, from_status, to_status, actor_staff_id, actor_display_name, actor_role, note, created_at
           ) VALUES ($1,$2,'open','in_progress',$3,$4,'Basic Admin','Claimed support ticket', NOW() - INTERVAL '3 hours')
           ON CONFLICT (id) DO NOTHING`,
          [`sth_demo_ip_${t.id}`, t.id, staff1.id, staff1.full_name]
        );
      }

      if (t.autoClosed) {
        await client.query(
          `INSERT INTO commerce.support_ticket_status_history (
             id, ticket_id, from_status, to_status, actor_staff_id, actor_display_name, actor_role, note, created_at
           ) VALUES
             ($1,$2,'in_progress','resolved',$3,$4,'Basic Admin','Marked resolved by staff', NOW() - INTERVAL '2 hours'),
             ($5,$2,'resolved','closed',$3,$4,'Basic Admin','Auto-closed upon resolution', NOW() - INTERVAL '2 hours' + INTERVAL '1 millisecond')
           ON CONFLICT (id) DO NOTHING`,
          [`sth_demo_res_${t.id}`, t.id, staff1.id, staff1.full_name, `sth_demo_cls_${t.id}`]
        );
      }
    }

    // 7. Attach real .webp evidence files to the 4 return-linked tickets
    const attLinks = [
      { id: "tka_demo_w10_a1", ticketId: "tkt_demo_w10_ret_a", specKey: "ret_a_1" },
      { id: "tka_demo_w10_a2", ticketId: "tkt_demo_w10_ret_a", specKey: "ret_a_2" },
      { id: "tka_demo_w10_b1", ticketId: "tkt_demo_w10_ret_b", specKey: "ret_b_1" },
      { id: "tka_demo_w10_c1", ticketId: "tkt_demo_w10_ret_c", specKey: "ret_c_1" },
      { id: "tka_demo_w10_d1", ticketId: "tkt_demo_w10_ret_d", specKey: "ret_d_1" },
    ] as const;

    for (const a of attLinks) {
      const ev = storedEvidence[a.specKey]!;
      await client.query(
        `INSERT INTO commerce.support_ticket_attachments (
           id, ticket_id, storage_key, original_name_sanitized, mime_type, size_bytes, width, height
         ) VALUES ($1,$2,$3,$4,'image/webp',$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET
           storage_key = EXCLUDED.storage_key,
           size_bytes = EXCLUDED.size_bytes,
           width = EXCLUDED.width,
           height = EXCLUDED.height`,
        [a.id, a.ticketId, ev.storageKey, ev.originalNameSanitized, ev.sizeBytes, ev.width, ev.height]
      );
    }

    // 8. Realistic 4 Returns (A: pending_review blank, B: reviewing blank, C: valid packing, D: delivered synced 1:1)
    const allChecked = JSON.stringify({
      box_intact: true,
      tags_attached: true,
      unworn_condition: true,
      photos_verified: true,
      sku_size_matched: true,
    });

    const demoReturns = [
      {
        id: "ret_demo_w10_a",
        code: "RET-W10AA1",
        ticketId: "tkt_demo_w10_ret_a",
        orderId: "ord_demo_w10_dlvd",
        orderItemId: "oit_ord_demo_w10_dlvd",
        type: "refund",
        status: "pending_review",
        reviewStartedAt: null as string | null,
        reviewStartedBy: null as string | null,
        checklist: "{}",
        verdict: null as string | null,
        verdictNotes: null as string | null,
        claimedAttIds: ["tka_demo_w10_a1", "tka_demo_w10_a2"],
        reason: "Outer box corner creased during delivery; awaiting review start.",
        awb: null as string | null,
      },
      {
        id: "ret_demo_w10_b",
        code: "RET-W10BB2",
        ticketId: "tkt_demo_w10_ret_b",
        orderId: "ord_demo_w10_dlvd",
        orderItemId: "oit_ord_demo_w10_dlvd",
        type: "refund",
        status: "reviewing",
        reviewStartedAt: wibDateIso(0, 0),
        reviewStartedBy: staff1.id,
        checklist: "{}",
        verdict: null as string | null,
        verdictNotes: null as string | null,
        claimedAttIds: ["tka_demo_w10_b1"],
        reason: "Heel stitching review started with blank checklist — ready for Valid or Invalid test.",
        awb: null as string | null,
      },
      {
        id: "ret_demo_w10_c",
        code: "RET-W10CC3",
        ticketId: "tkt_demo_w10_ret_c",
        orderId: "ord_demo_w10_dlvd",
        orderItemId: "oit_ord_demo_w10_dlvd",
        type: "size_exchange",
        status: "packing",
        reviewStartedAt: wibDateIso(-1, 10),
        reviewStartedBy: staff1.id,
        checklist: allChecked,
        verdict: "valid",
        verdictNotes: "All checklist items verified valid; ready to ship and deliver.",
        claimedAttIds: ["tka_demo_w10_c1"],
        reason: "Proof verified valid; replacement pair currently in packing.",
        awb: null as string | null,
      },
      {
        id: "ret_demo_w10_d",
        code: "RET-W10DD4",
        ticketId: "tkt_demo_w10_ret_d",
        orderId: "ord_demo_w10_ret_done",
        orderItemId: "oit_ord_demo_w10_ret_done",
        type: "size_exchange",
        status: "delivered",
        reviewStartedAt: wibDateIso(-2, 9),
        reviewStartedBy: staff1.id,
        checklist: allChecked,
        verdict: "valid",
        verdictNotes: "Verified valid and completed through delivered.",
        claimedAttIds: ["tka_demo_w10_d1"],
        reason: "Completed return lifecycle synced 1:1 as Delivered + Refunded.",
        awb: "SCPW10443322",
      },
    ] as const;

    for (const r of demoReturns) {
      await client.query(
        `INSERT INTO commerce.return_exchange_requests (
           id, request_code, return_code, source_ticket_id, order_id, order_item_id, user_id,
           request_type, reason, status, resolution_status, review_started_at, review_started_by_staff_id,
           evidence_checklist_json, evidence_verdict, evidence_verdict_notes,
           evidence_verified_at, evidence_verified_by_staff_id, claimed_evidence_attachment_ids, replacement_awb
         ) VALUES (
           $1,$2,$2,$3,$4,$5,$6,$7,$8,$9::text,
           CASE WHEN $9::text IN ('delivered','refunded') THEN $9::text ELSE NULL END,
           $10,$11,$12::jsonb,$13::text,$14,
           CASE WHEN $13::text IS NOT NULL THEN NOW() - INTERVAL '1 hour' ELSE NULL END,
           CASE WHEN $13::text = 'valid' THEN $11 ELSE NULL END,
           $15::jsonb,$16
         )
         ON CONFLICT (id) DO UPDATE
           SET evidence_verified_by_staff_id = COALESCE(
             commerce.return_exchange_requests.evidence_verified_by_staff_id,
             EXCLUDED.evidence_verified_by_staff_id
           )
         WHERE commerce.return_exchange_requests.evidence_verdict = 'valid'
           AND commerce.return_exchange_requests.evidence_verified_by_staff_id IS NULL`,
        [
          r.id,
          r.code,
          r.ticketId,
          r.orderId,
          r.orderItemId,
          budi.id,
          r.type,
          r.reason,
          r.status,
          r.reviewStartedAt,
          r.reviewStartedBy,
          r.checklist,
          r.verdict,
          r.verdictNotes,
          JSON.stringify(r.claimedAttIds),
          r.awb,
        ]
      );

      await client.query(
        `UPDATE commerce.support_tickets
         SET linked_return_id = COALESCE(linked_return_id, $2)
         WHERE id = $1`,
        [r.ticketId, r.id]
      );

      // Populate chronological return_status_history rows idempotently (works on fresh & existing DBs)
      const retHist: Array<{
        suffix: string;
        fromStatus: string | null;
        toStatus: string;
        eventType: string;
        note: string;
        actorId: string | null;
        actorName: string;
        actorRole: string;
        at: string;
      }> = [
        {
          suffix: "created",
          fromStatus: null,
          toStatus: "pending_review",
          eventType: "created",
          note: "Escalated from closed support ticket to returns queue",
          actorId: staff1.id,
          actorName: staff1.full_name,
          actorRole: "Basic Admin",
          at: wibDateIso(-3, 9, 0),
        },
      ];
      if (r.reviewStartedAt) {
        retHist.push({
          suffix: "review_started",
          fromStatus: "pending_review",
          toStatus: "reviewing",
          eventType: "review_started",
          note: "Review started to unlock evidence verification checklist",
          actorId: staff1.id,
          actorName: staff1.full_name,
          actorRole: "Basic Admin",
          at: wibDateIso(-2, 10, 0),
        });
      }
      if (r.verdict === "valid") {
        retHist.push({
          suffix: "valid",
          fromStatus: "reviewing",
          toStatus: "done_review",
          eventType: "evidence_valid_locked",
          note: r.verdictNotes ?? "Evidence verified valid and locked",
          actorId: staff1.id,
          actorName: staff1.full_name,
          actorRole: "Basic Admin",
          at: wibDateIso(-2, 11, 0),
        });
      }
      if (r.status === "packing" || r.status === "delivered") {
        retHist.push({
          suffix: "packing",
          fromStatus: "done_review",
          toStatus: "packing",
          eventType: "moved_to_packing",
          note: "Replacement pair assigned to packing station",
          actorId: staff1.id,
          actorName: staff1.full_name,
          actorRole: "Basic Admin",
          at: wibDateIso(-1, 12, 0),
        });
      }
      if (r.status === "delivered") {
        retHist.push(
          {
            suffix: "shipping",
            fromStatus: "packing",
            toStatus: "shipping",
            eventType: "shipped",
            note: `Dispatched replacement pair with AWB ${r.awb ?? "SCPW10443322"}`,
            actorId: staff1.id,
            actorName: staff1.full_name,
            actorRole: "Basic Admin",
            at: wibDateIso(-1, 15, 0),
          },
          {
            suffix: "delivered",
            fromStatus: "shipping",
            toStatus: "delivered",
            eventType: "delivered",
            note: "Delivered and synced 1:1 to order DMO-W10R1G (Delivered + Refunded)",
            actorId: staff1.id,
            actorName: staff1.full_name,
            actorRole: "Basic Admin",
            at: wibDateIso(0, 0, 10),
          }
        );
      }

      for (const h of retHist) {
        await client.query(
          `INSERT INTO commerce.return_status_history (
             id, return_request_id, from_status, to_status, event_type, note,
             actor_staff_id, actor_name, actor_role, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [
            `rsh_demo_w6_${r.id}_${h.suffix}`,
            r.id,
            h.fromStatus,
            h.toStatus,
            h.eventType,
            h.note,
            h.actorId,
            h.actorName,
            h.actorRole,
            h.at,
          ]
        );
      }
    }

    // Link Return D 1:1 on the synced Delivered+Refunded order
    await client.query(
      `UPDATE commerce.orders
       SET source_return_request_id = 'ret_demo_w10_d',
           status = 'delivered',
           payment_status = 'refunded'
       WHERE id = 'ord_demo_w10_ret_done'`
    );

    // 7. v1.13.0 Wave 1 (FR-add-C12): Idempotent Customer Notification Center fixtures for budi@aus.local
    const demoCustomerNotifications: Array<{
      id: string;
      category: "orders_shipping" | "returns_refunds" | "support_chat" | "account_security";
      title: string;
      body: string;
      deepLinkPath: string;
      entityRef: string | null;
      isRead: boolean;
      dayOff: number;
      hourWib: number;
      minuteWib: number;
    }> = [
      {
        id: "cntf_demo_w1_ord_ship01",
        category: "orders_shipping",
        title: "Order DMO-W10S1D Shipped",
        body: "Your sneakers are on the way via JNE REG with tracking AWB JNEW10998811.",
        deepLinkPath: "/account/orders/DMO-W10S1D",
        entityRef: "DMO-W10S1D",
        isRead: false,
        dayOff: 0,
        hourWib: 1,
        minuteWib: 45,
      },
      {
        id: "cntf_demo_w1_ord_pack02",
        category: "orders_shipping",
        title: "Order DMO-W6PC02 Packing Started",
        body: "Our Jakarta fulfillment team is packing your order with double-box protection.",
        deepLinkPath: "/account/orders/DMO-W6PC02",
        entityRef: "DMO-W6PC02",
        isRead: false,
        dayOff: 0,
        hourWib: 1,
        minuteWib: 15,
      },
      {
        id: "cntf_demo_w1_ret_rev03",
        category: "returns_refunds",
        title: "Return Claim Approved",
        body: "Your evidence inspection passed verification and replacement packing is queued.",
        deepLinkPath: "/account/orders/DMO-W10R1G",
        entityRef: "DMO-W10R1G",
        isRead: false,
        dayOff: 0,
        hourWib: 0,
        minuteWib: 50,
      },
      {
        id: "cntf_demo_w1_chat_rep04",
        category: "support_chat",
        title: "New Reply in Product Live Chat",
        body: "Support confirmed the EU 42 sizing fit and 7-day size exchange window.",
        deepLinkPath: "/chat",
        entityRef: "cht_demo_w10_1",
        isRead: false,
        dayOff: -1,
        hourWib: 16,
        minuteWib: 20,
      },
      {
        id: "cntf_demo_w1_sec_login05",
        category: "account_security",
        title: "New Device Sign-In Confirmed",
        body: "A verified sign-in was recorded for your account. Review active sessions anytime.",
        deepLinkPath: "/settings/privacy",
        entityRef: null,
        isRead: false,
        dayOff: -1,
        hourWib: 11,
        minuteWib: 10,
      },
      {
        id: "cntf_demo_w1_tkt_upd06",
        category: "support_chat",
        title: "Support Ticket Updated",
        body: "A support specialist posted an update on your delivery inquiry ticket.",
        deepLinkPath: "/account/support",
        entityRef: null,
        isRead: true,
        dayOff: -2,
        hourWib: 15,
        minuteWib: 5,
      },
      {
        id: "cntf_demo_w1_ret_rfnd07",
        category: "returns_refunds",
        title: "Refund Completed for DMO-W6RF05",
        body: "Your approved return refund has been finalized to your original payment rail.",
        deepLinkPath: "/account/orders/DMO-W6RF05",
        entityRef: "DMO-W6RF05",
        isRead: true,
        dayOff: -2,
        hourWib: 12,
        minuteWib: 30,
      },
      {
        id: "cntf_demo_w1_ord_dlvd08",
        category: "orders_shipping",
        title: "Order DMO-W10D1E Delivered",
        body: "Your delivery was marked received. You can now leave a verified buyer review.",
        deepLinkPath: "/account/orders/DMO-W10D1E",
        entityRef: "DMO-W10D1E",
        isRead: true,
        dayOff: -3,
        hourWib: 14,
        minuteWib: 0,
      },
    ];

    for (const n of demoCustomerNotifications) {
      const createdIso = new Date(
        Math.min(Date.parse(wibDateIso(n.dayOff, n.hourWib, n.minuteWib)), Date.now() - 60_000)
      ).toISOString();
      const readAtIso = n.isRead ? createdIso : null;
      await client.query(
        `INSERT INTO commerce.customer_notifications (
           id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10::timestamptz)
         ON CONFLICT (id) DO UPDATE SET
           category = EXCLUDED.category,
           title = EXCLUDED.title,
           body = EXCLUDED.body,
           deep_link_path = EXCLUDED.deep_link_path,
           entity_ref = EXCLUDED.entity_ref`,
        [
          n.id,
          budi.id,
          n.category,
          n.title,
          n.body,
          n.deepLinkPath,
          n.entityRef,
          n.isRead,
          readAtIso,
          createdIso,
        ]
      );
    }

    await client.query("COMMIT");

    const result = {
      ordersCount: demoOrders.length,
      lowStockSkusUpdated: lowStockTargets.length,
      chatsCount: demoChats.length,
      ticketsCount: demoTickets.length,
      returnsCount: demoReturns.length,
      evidenceFilesCount: evidenceSpecs.length,
      multiColorDemoProduct,
    };
    logger.info({ event: "DEMO_SEED_COMPLETED", ...result });
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

const isDirectRun =
  typeof process.argv[1] === "string" &&
  (process.argv[1].endsWith("seed-demo.ts") || process.argv[1].endsWith("seed-demo.js"));

if (isDirectRun) {
  runDemoSeed().catch((err) => {
    logger.error({
      event: "DEMO_SEED_FAILED",
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
