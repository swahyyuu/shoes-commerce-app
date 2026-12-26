import type { Pool, PoolClient } from "pg";
import type { NotificationCategory } from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "../common/index.js";

type DbQueryable = Pool | PoolClient;

export type OpsNotificationScope =
  | "role:ops_staff"
  | "role:ordinary_admin"
  | "role:admin_manager"
  | "role:developer"
  | "role:staff_managers_devs"
  | "staff";

export interface EmitOpsNotificationInput {
  recipientScope: OpsNotificationScope;
  recipientStaffId?: string | null;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  linkPath?: string | null;
  metadata?: Record<string, unknown>;
}

export function deriveNotificationCategory(eventType: string): NotificationCategory {
  const upper = eventType.toUpperCase();
  if (upper.startsWith("PII_") || upper.includes("BREAK_GLASS")) return "pii_vault";
  if (upper.startsWith("REPORT_") || upper.includes("ANALYTICS_EXPORT")) return "reports";
  if (upper.startsWith("FLASH_SALE") || upper.startsWith("PROMO_")) return "flash_sales";
  if (upper.startsWith("COUPON_")) return "coupons";
  if (upper.startsWith("PRODUCT_") || upper.includes("LOW_STOCK") || upper.includes("CSV_IMPORT")) {
    return "products";
  }
  if (upper.startsWith("TICKET_")) return "tickets";
  if (upper.startsWith("RETURN_") || upper.includes("EXCHANGE")) return "returns";
  if (upper.startsWith("CHAT_")) return "chats";
  return "orders";
}

export async function emitOpsNotification(
  db: DbQueryable,
  input: EmitOpsNotificationInput
): Promise<string> {
  const id = `ontf_${generateNonSequentialId(18)}`;
  await db.query(
    `INSERT INTO ops.notifications (
       id, recipient_scope, recipient_staff_id, category, event_type,
       title, body, link_path, metadata_json
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [
      id,
      input.recipientScope,
      input.recipientStaffId ?? null,
      input.category,
      input.eventType,
      input.title,
      input.body,
      input.linkPath ?? null,
      JSON.stringify(input.metadata ?? {}),
    ]
  );
  return id;
}

/**
 * Idempotently emits near-expiry notifications (<= 48h left, not yet expired)
 * for active coupons and flash sales so operators see them until expiry.
 */
export async function emitNearExpiryPromoNotifications(pool: Pool): Promise<void> {
  const [couponsRes, salesRes] = await Promise.all([
    pool.query<{ id: string; code: string; expires_at: Date }>(
      `SELECT id, code, expires_at
       FROM commerce.coupons
       WHERE is_active = TRUE AND COALESCE(is_draft, FALSE) = FALSE
         AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '48 hours'
       LIMIT 20`
    ),
    pool.query<{ id: string; promo_slug: string; title: string; ends_at: Date }>(
      `SELECT id, promo_slug, title, ends_at
       FROM commerce.flash_sales
       WHERE status IN ('scheduled', 'active') AND paused_at IS NULL
         AND ends_at > NOW() AND ends_at <= NOW() + INTERVAL '48 hours'
       LIMIT 20`
    ),
  ]);

  const bucketDay = new Date().toISOString().slice(0, 10);

  for (const c of couponsRes.rows) {
    const existing = await pool.query(
      `SELECT 1 FROM ops.notifications
       WHERE event_type = 'COUPON_NEAR_EXPIRY'
         AND metadata_json->>'couponId' = $1
         AND metadata_json->>'day' = $2
       LIMIT 1`,
      [c.id, bucketDay]
    );
    if (existing.rowCount && existing.rowCount > 0) continue;
    await emitOpsNotification(pool, {
      recipientScope: "role:ops_staff",
      category: "coupons",
      eventType: "COUPON_NEAR_EXPIRY",
      title: `Coupon Expiring Soon · ${c.code}`,
      body: `Coupon ${c.code} expires within 48 hours.`,
      linkPath: "/admin/coupons",
      metadata: { couponId: c.id, code: c.code, day: bucketDay },
    });
  }

  for (const s of salesRes.rows) {
    const existing = await pool.query(
      `SELECT 1 FROM ops.notifications
       WHERE event_type = 'FLASH_SALE_NEAR_EXPIRY'
         AND metadata_json->>'flashSaleId' = $1
         AND metadata_json->>'day' = $2
       LIMIT 1`,
      [s.id, bucketDay]
    );
    if (existing.rowCount && existing.rowCount > 0) continue;
    await emitOpsNotification(pool, {
      recipientScope: "role:ops_staff",
      category: "flash_sales",
      eventType: "FLASH_SALE_NEAR_EXPIRY",
      title: `Flash Sale Ending Soon · ${s.promo_slug}`,
      body: `${s.title} ends within 48 hours.`,
      linkPath: "/admin/flash-sales",
      metadata: { flashSaleId: s.id, promoSlug: s.promo_slug, day: bucketDay },
    });
  }
}
