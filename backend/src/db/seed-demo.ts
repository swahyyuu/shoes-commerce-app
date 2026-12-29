import fs from "node:fs/promises";
import sharp from "sharp";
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
      unit_price: string | number;
      low_stock_threshold: number;
    }>(
      `SELECT p.id, p.name, p.brand, p.brand_origin, p.gender,
              v.id AS variant_id, v.colorway, v.size_eu,
              COALESCE(v.sale_price_idr, v.price_idr) AS unit_price,
              v.low_stock_threshold
       FROM commerce.products p
       JOIN LATERAL (
         SELECT id, colorway, size_eu, price_idr, sale_price_idr, low_stock_threshold
         FROM commerce.product_variants
         WHERE product_id = p.id
         ORDER BY size_eu ASC, id ASC
         LIMIT 1
       ) v ON TRUE
       WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND p.is_draft = FALSE
       ORDER BY p.sku_base_code ASC
       LIMIT 8`
    );
    if (prodRes.rows.length < 4) {
      throw new Error("Expected at least 4 active seeded products before running seed:demo.");
    }
    const products = prodRes.rows;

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

    // 4. Realistic Orders (7 orders: 2 paid TODAY WIB, 1 paid yesterday, 1 shipping, 1 delivered, 1 cancelled, 1 completed Return Delivered+Refunded)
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

    const demoOrders = [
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
        prodIdx: 0,
        qty: 2,
        dayOff: 0,
        hourWib: 1,
        province: "DKI Jakarta",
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
        prodIdx: 1,
        qty: 1,
        dayOff: 0,
        hourWib: 1,
        province: "Jawa Barat",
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
        prodIdx: 2,
        qty: 1,
        dayOff: -1,
        hourWib: 14,
        province: "Jawa Timur",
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
        prodIdx: 3,
        qty: 1,
        dayOff: -2,
        hourWib: 11,
        province: "Bali",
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
        prodIdx: 0,
        qty: 1,
        dayOff: -3,
        hourWib: 10,
        province: "DKI Jakarta",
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
        prodIdx: 2,
        qty: 1,
        dayOff: -4,
        hourWib: 16,
        province: "Banten",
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
        prodIdx: 3,
        qty: 1,
        dayOff: 0,
        hourWib: 0,
        province: "DI Yogyakarta",
      },
    ] as const;

    for (const o of demoOrders) {
      const p = products[o.prodIdx % products.length]!;
      const unitPrice = Number(p.unit_price);
      const subtotal = unitPrice * o.qty;
      const shipFee = 15000;
      const svcFee = 2500;
      const taxAmt = Math.round(subtotal * 0.11);
      const total = subtotal + shipFee + svcFee + taxAmt;
      const createdAt = wibDateIso(o.dayOff, o.hourWib);
      const paidAt = o.payStatus === "paid" || o.payStatus === "refunded" ? createdAt : null;
      const deliveredAt = o.status === "delivered" ? createdAt : null;

      await client.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at, delivered_at,
           merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, awb_tracking_number,
           shipping_province, shipping_snapshot_enc, idempotency_key, created_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz + INTERVAL '30 minutes',$10,$11,
           $12,$12,$13,'flat_idr',2500,$14,'exclusive',11.00,$15,$16,
           $17,$18,$19,$20,$21,$22,$9::timestamptz
         )
         ON CONFLICT (id) DO UPDATE SET
           created_at = EXCLUDED.created_at,
           paid_at = EXCLUDED.paid_at,
           delivered_at = EXCLUDED.delivered_at,
           status = EXCLUDED.status,
           payment_status = EXCLUDED.payment_status`,
        [
          o.id,
          o.token,
          o.code,
          budi.id,
          o.status,
          o.channel,
          o.payStatus,
          `DEMO-${o.code}`,
          createdAt,
          paidAt,
          deliveredAt,
          subtotal,
          shipFee,
          svcFee,
          taxAmt,
          total,
          o.courier,
          o.tier,
          o.awb,
          o.province,
          shipEnc,
          `demo-w10-idem-${o.id}`,
        ]
      );

      await client.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Demo showcase order')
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
          unitPrice,
          o.qty,
        ]
      );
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
    }

    // Link Return D 1:1 on the synced Delivered+Refunded order
    await client.query(
      `UPDATE commerce.orders
       SET source_return_request_id = 'ret_demo_w10_d',
           status = 'delivered',
           payment_status = 'refunded'
       WHERE id = 'ord_demo_w10_ret_done'`
    );

    await client.query("COMMIT");

    const result = {
      ordersCount: demoOrders.length,
      lowStockSkusUpdated: lowStockTargets.length,
      chatsCount: demoChats.length,
      ticketsCount: demoTickets.length,
      returnsCount: demoReturns.length,
      evidenceFilesCount: evidenceSpecs.length,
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
