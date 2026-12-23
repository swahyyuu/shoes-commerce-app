import {
  INDONESIAN_PROVINCES,
  SEED_ACTIVE_FLASH_SALE,
  SEED_ANALYTICS_30_DAYS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_CUSTOMER_PERSONAS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
  SEED_STAFF_PERSONAS,
} from "@aus/shared/fixtures";
import { parseEnv } from "../src/common/env.js";
import {
  computeBlindIndex,
  encryptPii,
  hashSecret,
  sha256Hex,
} from "../src/common/crypto.js";
import { createRolePool } from "../src/common/db/pools.js";
import { createLogger } from "../src/common/logger.js";

const logger = createLogger({ service: "db-seed" });

// Throwaway local-only fixture credentials matching Stage 1 @mock personas (NOT production secrets)
const DUMMY_STAFF_PASSWORDS: Record<string, string> = {
  "dev@aus.local": "DevLocal!Pass2026", // gitleaks:allow
  "dev2@aus.local": "DevLocal!Pass2026", // gitleaks:allow
  "manager@aus.local": "MgrLocal!Pass2026", // gitleaks:allow
  "manager2@aus.local": "MgrLocal!Pass2026", // gitleaks:allow
  "staff1@aus.local": "AdmLocal!Pass2026", // gitleaks:allow
  "staff2@aus.local": "AdmLocal!Pass2026", // gitleaks:allow
};
const DUMMY_CUSTOMER_PINS: Record<string, string> = {
  "budi@aus.local": "482917",
  "sari@aus.local": "593821",
};
const DUMMY_CUSTOMER_PASSWORDS: Record<string, string> = {
  "budi@aus.local": "CustLocal!Pass2026", // gitleaks:allow
  "sari@aus.local": "CustLocal!Pass2026", // gitleaks:allow
};
const DUMMY_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const DUMMY_BACKUP_CODES = [
  "AUS1-AA01", "AUS1-BB02", "AUS1-CC03", "AUS1-DD04",
  "AUS1-EE05", "AUS1-FF06", "AUS1-GG07", "AUS1-HH08",
];

async function runSeed() {
  const env = parseEnv(process.env);
  const pool = createRolePool("migrator", env);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Staff accounts (2 Developers, 2 Admin Managers, 2 Ordinary Admins — 1 TOTP-linked & 1 unlinked per role)
    for (const staff of SEED_STAFF_PERSONAS) {
      const dummyPw = DUMMY_STAFF_PASSWORDS[staff.email];
      const passwordHash = dummyPw ? await hashSecret(dummyPw) : null;
      const totpSecretEnc = staff.totpEnabled
        ? encryptPii(DUMMY_TOTP_BASE32, env.PII_ENCRYPTION_KEY_HEX)
        : null;

      await client.query(
        `INSERT INTO auth_staff.staff_accounts (
           id, full_name, username, email, password_hash, role, status, email_verified,
           totp_secret_enc, totp_pending_secret_enc, totp_enabled, totp_enrolled_at,
           theme_preference, presence_status, last_seen_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,CASE WHEN $10 THEN NOW() ELSE NULL END,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           username = EXCLUDED.username,
           email = EXCLUDED.email,
           password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role,
           status = EXCLUDED.status,
           email_verified = EXCLUDED.email_verified,
           totp_secret_enc = CASE
             WHEN EXCLUDED.totp_enabled THEN COALESCE(auth_staff.staff_accounts.totp_secret_enc, EXCLUDED.totp_secret_enc)
             ELSE NULL
           END,
           totp_pending_secret_enc = NULL,
           totp_enabled = EXCLUDED.totp_enabled,
           totp_enrolled_at = CASE
             WHEN EXCLUDED.totp_enabled THEN COALESCE(auth_staff.staff_accounts.totp_enrolled_at, NOW())
             ELSE NULL
           END,
           theme_preference = EXCLUDED.theme_preference,
           presence_status = EXCLUDED.presence_status,
           last_seen_at = EXCLUDED.last_seen_at,
           updated_at = NOW()`,
        [
          staff.id,
          staff.fullName,
          staff.username,
          staff.email,
          passwordHash,
          staff.role,
          staff.status,
          staff.emailVerified,
          totpSecretEnc,
          staff.totpEnabled,
          staff.themePreference,
          staff.presenceStatus,
          staff.lastSeenAt,
        ]
      );

      if (staff.totpEnabled) {
        for (let i = 0; i < DUMMY_BACKUP_CODES.length; i++) {
          const codeId = `bkp_${staff.id.slice(4, 12)}_${String(i + 1).padStart(2, "0")}`;
          const codeHash = await hashSecret(DUMMY_BACKUP_CODES[i]!);
          await client.query(
            `INSERT INTO auth_staff.totp_backup_codes (id, staff_id, code_hash)
             VALUES ($1,$2,$3)
             ON CONFLICT (id) DO NOTHING`,
            [codeId, staff.id, codeHash]
          );
        }
      }
    }

    // 2. Customers (1 active, 1 dormant >= 30d for FR-04 Email OTP gate)
    for (const cust of SEED_CUSTOMER_PERSONAS) {
      const emailEnc = encryptPii(cust.email, env.PII_ENCRYPTION_KEY_HEX);
      const emailHmac = computeBlindIndex(cust.email, env.PII_HMAC_KEY_HEX);
      const phoneEnc = encryptPii(cust.phone, env.PII_ENCRYPTION_KEY_HEX);
      const phoneHmac = computeBlindIndex(cust.phone, env.PII_HMAC_KEY_HEX);
      const custPasswordHash = await hashSecret(
        DUMMY_CUSTOMER_PASSWORDS[cust.email] ?? "CustLocal!Pass2026" // gitleaks:allow
      );
      const lastActiveSql = cust.isDormant30Days ? "NOW() - INTERVAL '45 days'" : "NOW() - INTERVAL '1 hour'";

      await client.query(
        `INSERT INTO auth_customer.users (
           id, full_name, email_enc, email_hmac, email_masked,
           phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
           email_verified, phone_verified,
           terms_version, terms_accepted_at, theme_preference, status, last_active_at, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE,TRUE,TRUE,$10,$11,$12,'active',${lastActiveSql},$13)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           email_masked = EXCLUDED.email_masked,
           phone_masked = EXCLUDED.phone_masked,
           password_hash = COALESCE(auth_customer.users.password_hash, EXCLUDED.password_hash),
           last_active_at = ${lastActiveSql},
           updated_at = NOW()`,
        [
          cust.id,
          cust.fullName,
          emailEnc,
          emailHmac,
          cust.emailMasked,
          phoneEnc,
          phoneHmac,
          cust.phoneMasked,
          custPasswordHash,
          cust.termsVersion,
          cust.termsAcceptedAt,
          cust.themePreference,
          cust.createdAt,
        ]
      );

      const pinHash = await hashSecret(DUMMY_CUSTOMER_PINS[cust.email] ?? "482917");
      await client.query(
        `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash)
         VALUES ($1,$2)
         ON CONFLICT (user_id) DO NOTHING`,
        [cust.id, pinHash]
      );
    }

    const budi = SEED_CUSTOMER_PERSONAS[0]!;
    const sari = SEED_CUSTOMER_PERSONAS[1]!;
    const staffAdmin = SEED_STAFF_PERSONAS.find((s) => s.email === "staff1@aus.local")!;

    // Addresses (encrypted PII + coordinates)
    const addresses = [
      {
        id: "adr_budi_jkt_K4mP9xLq",
        userId: budi.id,
        label: "Home — Jakarta Selatan",
        recipientName: budi.fullName,
        recipientPhone: budi.phone,
        province: "DKI Jakarta",
        city: "Jakarta Selatan",
        district: "Kebayoran Baru",
        postalCode: "12190",
        street: "Jl. Senopati No. 45, Kebayoran Baru",
        lat: "-6.2315",
        lng: "106.8091",
      },
      {
        id: "adr_sari_bdg_M7nQ2yWr",
        userId: sari.id,
        label: "Home — Bandung",
        recipientName: sari.fullName,
        recipientPhone: sari.phone,
        province: "Jawa Barat",
        city: "Kota Bandung",
        district: "Coblong",
        postalCode: "40132",
        street: "Jl. Ir. H. Juanda No. 88, Dago",
        lat: "-6.8851",
        lng: "107.6135",
      },
    ];
    for (const a of addresses) {
      await client.query(
        `INSERT INTO commerce.customer_addresses (
           id, user_id, label, recipient_name_enc, recipient_phone_enc,
           province, city, district, postal_code, street_address_enc,
           latitude_enc, longitude_enc, is_default
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          a.id,
          a.userId,
          a.label,
          encryptPii(a.recipientName, env.PII_ENCRYPTION_KEY_HEX),
          encryptPii(a.recipientPhone, env.PII_ENCRYPTION_KEY_HEX),
          a.province,
          a.city,
          a.district,
          a.postalCode,
          encryptPii(a.street, env.PII_ENCRYPTION_KEY_HEX),
          encryptPii(a.lat, env.PII_ENCRYPTION_KEY_HEX),
          encryptPii(a.lng, env.PII_ENCRYPTION_KEY_HEX),
        ]
      );
    }

    await client.query(
      `INSERT INTO commerce.attached_payment_methods (id, user_id, channel, masked_label, token_ref)
       VALUES ($1,$2,'gopay','GoPay •••• 4821','sbx_tok_gopay_budi_01')
       ON CONFLICT (id) DO NOTHING`,
      ["pay_budi_gopay_01", budi.id]
    );

    // 3. Archive legacy SVG placeholder products first so new 20 WebP models never collide on SKU or public_id pair,
    //    while keeping all historical order/review foreign keys 100% intact.
    await client.query(
      `UPDATE commerce.products
       SET archived_at = COALESCE(archived_at, NOW()),
           sku_base_code = CASE
             WHEN sku_base_code LIKE 'ARCH-%' THEN sku_base_code
             ELSE LEFT('ARCH-' || sku_base_code, 40)
           END,
           public_id_a = CASE
             WHEN public_id_a LIKE '0%' THEN public_id_a
             ELSE '0' || RIGHT(public_id_a, 18)
           END,
           updated_at = NOW()
       WHERE NOT (id = ANY($1::text[]))
         AND images_json::text LIKE '%/images/shoes/%.svg%'`,
      [SEED_PRODUCTS.map((p) => p.id)]
    );

    // Upsert all 20 real WebP catalog models & variants
    for (const p of SEED_PRODUCTS) {
      await client.query(
        `INSERT INTO commerce.products (
           id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
           brand_origin, gender, activity_category, description, weight_grams, images_json,
           compare_at_price_idr, rating_avg, rating_count, archived_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET
           public_id_a = EXCLUDED.public_id_a,
           public_id_b = EXCLUDED.public_id_b,
           seo_slug = EXCLUDED.seo_slug,
           sku_base_code = EXCLUDED.sku_base_code,
           name = EXCLUDED.name,
           brand = EXCLUDED.brand,
           brand_origin = EXCLUDED.brand_origin,
           gender = EXCLUDED.gender,
           activity_category = EXCLUDED.activity_category,
           description = EXCLUDED.description,
           weight_grams = EXCLUDED.weight_grams,
           images_json = EXCLUDED.images_json,
           compare_at_price_idr = EXCLUDED.compare_at_price_idr,
           rating_avg = EXCLUDED.rating_avg,
           rating_count = EXCLUDED.rating_count,
           archived_at = EXCLUDED.archived_at,
           updated_at = NOW()`,
        [
          p.id,
          p.publicIds.idA,
          p.publicIds.idB,
          p.seoSlug,
          p.skuBaseCode,
          p.name,
          p.brand,
          p.brandOrigin,
          p.gender,
          p.activityCategory,
          p.description,
          p.weightGrams,
          JSON.stringify(p.images),
          p.compareAtPriceIdr ?? null,
          p.ratingAvg,
          p.ratingCount,
          p.archivedAt,
        ]
      );

      for (const v of p.variants) {
        await client.query(
          `INSERT INTO commerce.product_variants (
             id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
             price_idr, sale_price_idr, stock_available, stock_reserved, low_stock_threshold
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO UPDATE SET
             price_idr = EXCLUDED.price_idr,
             sale_price_idr = EXCLUDED.sale_price_idr,
             updated_at = NOW()`,
          [
            v.id,
            p.id,
            v.colorway,
            v.sizeEu,
            v.sizeUs,
            v.sizeUk,
            v.sizeCm,
            v.priceIdr,
            v.salePriceIdr,
            v.stockAvailable,
            v.stockReserved,
            v.lowStockThreshold,
          ]
        );
      }
    }

    // 4. Indonesian couriers & service tiers
    for (const c of SEED_COURIERS) {
      await client.query(
        `INSERT INTO commerce.couriers (id, courier_code, courier_name, is_active, tracking_url_template)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET
           courier_name = EXCLUDED.courier_name,
           tracking_url_template = EXCLUDED.tracking_url_template,
           updated_at = NOW()`,
        [c.id, c.courierCode, c.courierName, c.isActive, c.trackingUrlTemplate]
      );
      for (const t of c.serviceTiers) {
        await client.query(
          `INSERT INTO commerce.courier_service_tiers (
             id, courier_id, tier_name, pricing_mode, base_rate_idr,
             eta_min_days, eta_max_days, is_active
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (id) DO UPDATE SET
             tier_name = EXCLUDED.tier_name,
             base_rate_idr = EXCLUDED.base_rate_idr`,
          [t.id, c.id, t.tierName, t.pricingMode, t.baseRateIdr, t.etaMinDays, t.etaMaxDays, t.isActive]
        );
      }
    }

    // 5. Coupons
    for (const c of SEED_COUPONS) {
      await client.query(
        `INSERT INTO commerce.coupons (
           id, code, terms_summary, discount_type, discount_value, max_discount_idr,
           min_order_idr, scope_origin, scope_gender, scope_brand,
           per_user_limit, global_usage_limit, global_used_count, starts_at, expires_at, is_active
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO NOTHING`,
        [
          c.id, c.code, c.termsSummary, c.discountType, c.discountValue, c.maxDiscountIdr,
          c.minOrderIdr, c.scopeOrigin, c.scopeGender, c.scopeBrand,
          c.perUserLimit, c.globalUsageLimit, c.globalUsedCount, c.startsAt, c.expiresAt, c.isActive,
        ]
      );
    }

    // 6. Default fee configuration (singleton)
    await client.query(
      `INSERT INTO ops.fee_configurations (
         id, tax_enabled, tax_rate_percent, tax_mode,
         service_charge_enabled, service_charge_type, service_charge_value,
         service_charge_label, service_charge_taxable, updated_by_staff_id
       ) VALUES ('active_fee_config',$1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO NOTHING`,
      [
        SEED_FEE_CONFIG.taxEnabled,
        SEED_FEE_CONFIG.taxRatePercent,
        SEED_FEE_CONFIG.taxMode,
        SEED_FEE_CONFIG.serviceChargeEnabled,
        SEED_FEE_CONFIG.serviceChargeType,
        SEED_FEE_CONFIG.serviceChargeValue,
        SEED_FEE_CONFIG.serviceChargeLabel,
        SEED_FEE_CONFIG.serviceChargeTaxable,
        SEED_STAFF_PERSONAS[0]!.id,
      ]
    );

    // 7. Active flash sale
    await client.query(
      `INSERT INTO commerce.flash_sales (
         id, promo_slug, title, banner_subtitle, discount_percent,
         starts_at, ends_at, status, target_product_ids_json
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         banner_subtitle = EXCLUDED.banner_subtitle,
         discount_percent = EXCLUDED.discount_percent,
         starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at,
         status = EXCLUDED.status,
         target_product_ids_json = EXCLUDED.target_product_ids_json`,
      [
        SEED_ACTIVE_FLASH_SALE.id,
        SEED_ACTIVE_FLASH_SALE.promoSlug,
        SEED_ACTIVE_FLASH_SALE.title,
        SEED_ACTIVE_FLASH_SALE.bannerSubtitle,
        SEED_ACTIVE_FLASH_SALE.discountPercent,
        SEED_ACTIVE_FLASH_SALE.startsAt,
        SEED_ACTIVE_FLASH_SALE.endsAt,
        SEED_ACTIVE_FLASH_SALE.status,
        JSON.stringify(SEED_ACTIVE_FLASH_SALE.targetProductIds),
      ]
    );

    // 8. Sample orders across statuses for Budi (All / On-Going / Succeed / Cancelled)
    const shipEnc = encryptPii(
      JSON.stringify({
        name: budi.fullName,
        email: budi.email,
        phone: budi.phone,
        address: "Jl. Senopati No. 45, Kebayoran Baru",
        city: "Jakarta Selatan",
        postalCode: "12190",
        lat: -6.2315,
        lng: 106.8091,
      }),
      env.PII_ENCRYPTION_KEY_HEX
    );

    const sampleStatuses = [
      { id: "ord_sbx_pend_01", tok: "tok_ord_pend_8K4P2M", code: "AUS-8K4P2M", status: "pending_payment", payStatus: "unpaid", ch: "va_bca", prodIdx: 0, awb: null, dayOff: 0 },
      { id: "ord_sbx_paid_02", tok: "tok_ord_paid_3N7Q5R", code: "AUS-3N7Q5R", status: "paid", payStatus: "paid", ch: "qris", prodIdx: 1, awb: null, dayOff: 1 },
      { id: "ord_sbx_pack_03", tok: "tok_ord_pack_6W2T9V", code: "AUS-6W2T9V", status: "packing", payStatus: "paid", ch: "gopay", prodIdx: 3, awb: null, dayOff: 2 },
      { id: "ord_sbx_ship_04", tok: "tok_ord_ship_4M9X1Z", code: "AUS-4M9X1Z", status: "shipped", payStatus: "paid", ch: "ovo", prodIdx: 7, awb: "JNE1092837465", dayOff: 4 },
      { id: "ord_sbx_dlvd_05", tok: "tok_ord_dlvd_7R5K3B", code: "AUS-7R5K3B", status: "delivered", payStatus: "paid", ch: "va_mandiri", prodIdx: 8, awb: "SCP9988776655", dayOff: 6 },
      { id: "ord_sbx_canc_06", tok: "tok_ord_canc_2P8H6J", code: "AUS-2P8H6J", status: "cancelled", payStatus: "expired", ch: "alfamart", prodIdx: 2, awb: null, dayOff: 9 },
    ] as const;

    for (const o of sampleStatuses) {
      const prod = SEED_PRODUCTS[o.prodIdx]!;
      const variant = prod.variants[0]!;
      const unitPrice = variant.salePriceIdr ?? variant.priceIdr;
      const shipFee = 15000;
      const svcFee = 2500;
      const taxAmt = Math.round(unitPrice * 0.11);
      const total = unitPrice + shipFee + svcFee + taxAmt;
      const createdAt = new Date(Date.UTC(2026, 11, 20 - o.dayOff, 5, 0, 0)).toISOString();
      const paidAt = o.payStatus === "paid" ? createdAt : null;
      const deliveredAt = o.status === "delivered" ? new Date(Date.UTC(2026, 11, 18, 8, 0, 0)).toISOString() : null;

      await client.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at, delivered_at,
           merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, awb_tracking_number,
           shipping_province, shipping_snapshot_enc, idempotency_key, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz + INTERVAL '30 minutes',$10,$11,$12,$12,$13,'flat_idr',2500,$14,'exclusive',11.00,$15,$16,'JNE','REG',$17,'DKI Jakarta',$18,$19,$9::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          o.id, o.tok, o.code, budi.id, o.status, o.ch, o.payStatus,
          `SBX-${o.code}`, createdAt, paidAt, deliveredAt,
          unitPrice, shipFee, svcFee, taxAmt, total, o.awb,
          shipEnc, `seed-idem-${o.id}`,
        ]
      );

      await client.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,'')
         ON CONFLICT (id) DO NOTHING`,
        [
          `oit_${o.id}`, o.id, prod.id, variant.id, prod.name, prod.brand,
          prod.brandOrigin, prod.gender, variant.colorway, variant.sizeEu, unitPrice,
        ]
      );
    }

    // Verified reviews, return request, support ticket, named-admin chat thread, notification
    await client.query(
      `INSERT INTO commerce.reviews (id, order_id, product_id, user_id, rating, comment, photos_json, media_urls, topics)
       VALUES (
         'rev_sbx_01','ord_sbx_dlvd_05',$1,$2,5,
         'Super clean leather and true to EU size. Fast double-boxed delivery!',
         $3::jsonb,$4::text[],$5::text[]
       )
       ON CONFLICT (id) DO UPDATE SET
         product_id = EXCLUDED.product_id,
         comment = EXCLUDED.comment,
         photos_json = EXCLUDED.photos_json,
         media_urls = EXCLUDED.media_urls,
         topics = EXCLUDED.topics`,
      [
        SEED_PRODUCTS[0]!.id,
        budi.id,
        JSON.stringify(["/shoes-catalog/nike-air-force-1-low/01-hero.webp"]),
        ["/shoes-catalog/nike-air-force-1-low/01-hero.webp"],
        ["sizing_fit", "quality", "delivery"],
      ]
    );

    await client.query(
      `INSERT INTO commerce.return_exchange_requests (
         id, request_code, order_id, order_item_id, user_id, request_type, reason, status
       ) VALUES ('ret_sbx_01','RET-5N9Q1X','ord_sbx_dlvd_05','oit_ord_sbx_dlvd_05',$1,'size_exchange','Prefer half size up for thick socks','requested')
       ON CONFLICT (id) DO NOTHING`,
      [budi.id]
    );

    await client.query(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, order_lookup_code, subject, message, status
       ) VALUES ('tkt_sbx_01','TKT-4M2P9L',$1,'sizing','AUS-7R5K3B','Size chart confirmation','Could you confirm EU 42 insole length in cm for Compass Gazelle?','open')
       ON CONFLICT (id) DO NOTHING`,
      [budi.id]
    );

    await client.query(
      `INSERT INTO commerce.chat_threads (
         id, user_id, topic, product_id, assigned_staff_id, status
       ) VALUES ('cht_sbx_01',$1,'product_inquiry',$2,$3,'waiting_customer')
       ON CONFLICT (id) DO NOTHING`,
      [budi.id, SEED_PRODUCTS[0]!.id, staffAdmin.id]
    );

    await client.query(
      `INSERT INTO commerce.chat_messages (
         id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
       ) VALUES
         ('cmsg_sbx_01','cht_sbx_01','customer',$1,$2,NULL,'Hi, is Compass Gazelle Low EU 42 true to size?'),
         ('cmsg_sbx_02','cht_sbx_01','staff',$3,$4,'Staff','Hi Budi! Yes, EU 42 runs true to size (27.5 cm insole).')
       ON CONFLICT (id) DO NOTHING`,
      [budi.id, budi.fullName, staffAdmin.id, staffAdmin.fullName]
    );

    await client.query(
      `INSERT INTO commerce.notifications (
         id, recipient_type, recipient_id, event_type, title, body, link_path
       ) VALUES ('ntf_sbx_01','customer',$1,'ORDER_SHIPPED','Order AUS-4M9X1Z Shipped','Your package is on the way via JNE (JNE1092837465).','/orders/tok_ord_ship_4M9X1Z')
       ON CONFLICT (id) DO NOTHING`,
      [budi.id]
    );

    // 9. Deterministic 30-day & 10-province analytics history
    const payChannels = ["gopay", "ovo", "dana", "va_bca", "va_mandiri", "qris", "indomaret"] as const;
    const genders = ["men", "women", "unisex", "kids"] as const;
    for (let i = 0; i < SEED_ANALYTICS_30_DAYS.length; i++) {
      const point = SEED_ANALYTICS_30_DAYS[i]!;
      const province = INDONESIAN_PROVINCES[i % INDONESIAN_PROVINCES.length]!;
      const prod = SEED_PRODUCTS[i % SEED_PRODUCTS.length]!;
      const variant = prod.variants[0]!;
      const ch = payChannels[i % payChannels.length]!;
      const ordId = `ord_anl_${String(i + 1).padStart(2, "0")}`;
      const ts = `${point.dateIso}T05:00:00.000Z`;
      const unitPrice = variant.salePriceIdr ?? variant.priceIdr;
      const taxAmt = Math.round(unitPrice * 0.11);
      const total = unitPrice + 15000 + 2500 + taxAmt;

      await client.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at, paid_at, delivered_at,
           merchandise_subtotal_idr, net_merchandise_idr, shipping_fee_idr,
           service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
           tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
           courier_name_snapshot, courier_tier_snapshot, shipping_province,
           shipping_snapshot_enc, idempotency_key, created_at
         ) VALUES ($1,$2,$3,$4,'delivered',$5,'paid',$6,$7::timestamptz + INTERVAL '30 minutes',$7::timestamptz,$7::timestamptz,$8,$8,15000,'flat_idr',2500,2500,'exclusive',11.00,$9,$10,'JNE','REG',$11,$12,$13,$7::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          ordId,
          `tok_anl_${String(i + 1).padStart(2, "0")}_xK9m`,
          `ANL-${String(i + 101)}`,
          budi.id,
          ch,
          `SBX-ANL-${String(i + 101)}`,
          ts,
          unitPrice,
          taxAmt,
          total,
          province,
          shipEnc,
          `seed-anl-${ordId}`,
        ]
      );

      await client.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity, item_note
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,'')
         ON CONFLICT (id) DO NOTHING`,
        [
          `oit_${ordId}`, ordId, prod.id, variant.id, prod.name, prod.brand,
          prod.brandOrigin, prod.gender, variant.colorway, variant.sizeEu, unitPrice,
        ]
      );

      await client.query(
        `INSERT INTO commerce.page_impressions (
           id, surface, gender_category, brand_origin, product_id, visitor_session_hash, occurred_at
         ) VALUES ($1,'product_detail',$2,$3,$4,$5,$6::timestamptz)
         ON CONFLICT (id) DO NOTHING`,
        [
          `imp_anl_${String(i + 1).padStart(2, "0")}`,
          genders[i % genders.length],
          prod.brandOrigin,
          prod.id,
          sha256Hex(`anon-day-${point.dateIso}-${i}`).slice(0, 24),
          ts,
        ]
      );
    }

    // Additional verified reviews bound to distinct delivered analytics orders so live fanned review deck shows 5 real rows
    // plus 11 more idempotent flagship reviews (12 total on Air Force 1 Low spanning 1–5 stars, topics & WebP photos)
    const extraReviews: Array<{
      id: string;
      orderId: string;
      productIdx: number;
      rating: number;
      comment: string;
      topics: string[];
      mediaUrls: string[];
      createdAt: string;
    }> = [
      {
        id: "rev_sbx_02", orderId: "ord_anl_01", productIdx: 1, rating: 5,
        comment: "Signature shell-toe looks sharp out of the box. Double-packed via JNE with zero box dents.",
        topics: ["design", "delivery"],
        mediaUrls: ["/shoes-catalog/adidas-superstar/01-hero.webp"],
        createdAt: "2026-12-19T06:00:00.000Z",
      },
      {
        id: "rev_sbx_03", orderId: "ord_anl_02", productIdx: 2, rating: 5,
        comment: "Metallic mesh breathes great on humid walks and the heel stability feels rock solid.",
        topics: ["comfort", "quality"],
        mediaUrls: ["/shoes-catalog/asics-gel-kayano/01-hero.webp"],
        createdAt: "2026-12-18T06:00:00.000Z",
      },
      {
        id: "rev_sbx_04", orderId: "ord_anl_03", productIdx: 3, rating: 5,
        comment: "Classic skate silhouette arrived in two days. True to EU 42 with comfy padded collar.",
        topics: ["comfort", "sizing_fit", "delivery"],
        mediaUrls: [],
        createdAt: "2026-12-17T06:00:00.000Z",
      },
      {
        id: "rev_sbx_05", orderId: "ord_anl_04", productIdx: 5, rating: 5,
        comment: "Rich red-black leather panels and neat stitching. Easily my favorite weekend pair.",
        topics: ["quality", "design"],
        mediaUrls: ["/shoes-catalog/air-jordan-1-retro-high/01-hero.webp"],
        createdAt: "2026-12-16T06:00:00.000Z",
      },
      // Flagship Air Force 1 Low (SEED_PRODUCTS[0]) — 11 additional rows (+ rev_sbx_01 = 12 total)
      {
        id: "rev_fls_01", orderId: "ord_anl_05", productIdx: 0, rating: 5,
        comment: "Crisp white finish pairs cleanly with denim and chinos. Zero glue stains on arrival.",
        topics: ["design", "quality"],
        mediaUrls: ["/shoes-catalog/nike-air-force-1-low/02-angle.webp"],
        createdAt: "2026-12-15T10:00:00.000Z",
      },
      {
        id: "rev_fls_02", orderId: "ord_anl_06", productIdx: 0, rating: 5,
        comment: "Wore them on a full day of errands and the cushioned sole stayed comfortable all evening.",
        topics: ["comfort"],
        mediaUrls: [],
        createdAt: "2026-12-14T10:00:00.000Z",
      },
      {
        id: "rev_fls_03", orderId: "ord_anl_07", productIdx: 0, rating: 5,
        comment: "Same-day dispatch and spotless outer box. Definitely ordering my next pair here.",
        topics: ["delivery"],
        mediaUrls: ["/shoes-catalog/nike-air-force-1-low/03-angle.webp"],
        createdAt: "2026-12-13T10:00:00.000Z",
      },
      {
        id: "rev_fls_04", orderId: "ord_anl_08", productIdx: 0, rating: 5,
        comment: "True to EU sizing with clean perforations and a sturdy stitched cupsole.",
        topics: ["sizing_fit", "quality"],
        mediaUrls: [],
        createdAt: "2026-12-12T10:00:00.000Z",
      },
      {
        id: "rev_fls_05", orderId: "ord_anl_09", productIdx: 0, rating: 5,
        comment: "Timeless everyday silhouette. Leather wipes clean easily after light rain.",
        topics: ["design", "comfort"],
        mediaUrls: ["/shoes-catalog/nike-air-force-1-low/04-angle.webp"],
        createdAt: "2026-12-11T10:00:00.000Z",
      },
      {
        id: "rev_fls_06", orderId: "ord_anl_10", productIdx: 0, rating: 4,
        comment: "Great build quality overall, though the leather needs a couple of wears to soften up.",
        topics: ["quality", "comfort"],
        mediaUrls: [],
        createdAt: "2026-12-10T10:00:00.000Z",
      },
      {
        id: "rev_fls_07", orderId: "ord_anl_11", productIdx: 0, rating: 4,
        comment: "Slightly roomy in the forefoot — half size down works nicely for narrow feet.",
        topics: ["sizing_fit"],
        mediaUrls: ["/shoes-catalog/nike-air-force-1-low/05-angle.webp"],
        createdAt: "2026-12-09T10:00:00.000Z",
      },
      {
        id: "rev_fls_08", orderId: "ord_anl_12", productIdx: 0, rating: 3,
        comment: "Nice look and crisp stitching, but courier took an extra day beyond the initial ETA.",
        topics: ["design", "delivery"],
        mediaUrls: [],
        createdAt: "2026-12-08T10:00:00.000Z",
      },
      {
        id: "rev_fls_09", orderId: "ord_anl_13", productIdx: 0, rating: 3,
        comment: "A bit heavier than my running trainers, still solid for casual weekend outfits.",
        topics: ["comfort"],
        mediaUrls: [],
        createdAt: "2026-12-07T10:00:00.000Z",
      },
      {
        id: "rev_fls_10", orderId: "ord_anl_14", productIdx: 0, rating: 2,
        comment: "Creased across the toe box faster than expected after two short wears.",
        topics: ["quality", "design"],
        mediaUrls: [],
        createdAt: "2026-12-06T10:00:00.000Z",
      },
      {
        id: "rev_fls_11", orderId: "ord_anl_15", productIdx: 0, rating: 1,
        comment: "Had to exchange EU 42 for EU 41 because the fit ran noticeably larger than expected.",
        topics: ["sizing_fit", "delivery"],
        mediaUrls: [],
        createdAt: "2026-12-05T10:00:00.000Z",
      },
    ];
    for (const rv of extraReviews) {
      await client.query(
        `INSERT INTO commerce.reviews (id, order_id, product_id, user_id, rating, comment, photos_json, media_urls, topics, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::text[],$9::text[],$10::timestamptz)
         ON CONFLICT (id) DO UPDATE SET
           rating = EXCLUDED.rating,
           comment = EXCLUDED.comment,
           photos_json = EXCLUDED.photos_json,
           media_urls = EXCLUDED.media_urls,
           topics = EXCLUDED.topics,
           created_at = EXCLUDED.created_at`,
        [
          rv.id,
          rv.orderId,
          SEED_PRODUCTS[rv.productIdx]!.id,
          budi.id,
          rv.rating,
          rv.comment,
          JSON.stringify(rv.mediaUrls),
          rv.mediaUrls,
          rv.topics,
          rv.createdAt,
        ]
      );
    }

    // 10. Baseline append-only audit entry (proves audit_logs exists and is readable by ops)
    await client.query(
      `INSERT INTO ops.audit_logs (
         id, actor_id, actor_role, event_type, target_type, target_id, after_json, ip_summary, reason
       ) VALUES ('aud_seed_init_01','system','system','SYSTEM_SEED_INITIALIZED','system','aus_local','{"version":"1.0.0"}'::jsonb,'127.0.0.1','Initial idempotent local seed')
       ON CONFLICT (id) DO NOTHING`
    );

    await client.query("COMMIT");
    logger.info({
      event: "SEED_COMPLETED",
      staff: SEED_STAFF_PERSONAS.length,
      customers: SEED_CUSTOMER_PERSONAS.length,
      products: SEED_PRODUCTS.length,
      couriers: SEED_COURIERS.length,
      coupons: SEED_COUPONS.length,
      analyticsDays: SEED_ANALYTICS_30_DAYS.length,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

runSeed().catch((err) => {
  logger.error({
    event: "SEED_FAILED",
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
