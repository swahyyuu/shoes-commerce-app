/**
 * Canonical SQL predicates shared across Admin Dashboard KPIs, Top Footwear Models,
 * Net Revenue series, Orders, Products, and Chats so summary cards and list views
 * never drift.
 */

export const WIB_TIMEZONE = "Asia/Jakarta";

/** Current calendar date in Asia/Jakarta (WIB). */
export const TODAY_WIB_DATE_SQL = `(NOW() AT TIME ZONE '${WIB_TIMEZONE}')::date`;

/** Calendar date (WIB) when an order settled/was paid (falls back to created_at only if paid_at is NULL). */
export function orderSettledWibDateSql(alias = "o"): string {
  return `(COALESCE(${alias}.paid_at, ${alias}.created_at) AT TIME ZONE '${WIB_TIMEZONE}')::date`;
}

/** Paid, non-cancelled, non-refunded orders counted in Net Revenue, Top Models, and Gender breakdown. */
export function netRevenueOrderSql(alias = "o"): string {
  return `${alias}.status IN ('paid','packing','shipped','delivered') AND ${alias}.payment_status = 'paid'`;
}

/** Net paid revenue expression in IDR (merchandise after discount + service fee + tax; excludes shipping). */
export function netRevenueExprSql(alias = "o"): string {
  return `(${alias}.net_merchandise_idr + ${alias}.service_charge_amount_idr + ${alias}.tax_amount_idr)`;
}

/** Active paid orders awaiting packing assignment (shared between Dashboard KPI & /admin/orders). */
export function unprocessedPaidOrderSql(alias = "o"): string {
  return `${alias}.status = 'paid' AND ${alias}.payment_status = 'paid'`;
}

/** Active, non-archived, non-draft, non-deleted storefront product. */
export function activeProductSql(alias = "p"): string {
  return `${alias}.archived_at IS NULL AND ${alias}.deleted_at IS NULL AND ${alias}.is_draft = FALSE`;
}

/** Strictly low-stock active variant SKUs (1..low_stock_threshold); 0-stock & inactive SKUs excluded. */
export function lowStockVariantSql(productAlias = "p", variantAlias = "pv"): string {
  return `${activeProductSql(productAlias)} AND ${variantAlias}.is_active = TRUE AND ${variantAlias}.stock_available > 0 AND ${variantAlias}.stock_available <= ${variantAlias}.low_stock_threshold`;
}

/** Out-of-stock active variant SKUs (stock_available = 0) on active products. */
export function outOfStockVariantSql(productAlias = "p", variantAlias = "pv"): string {
  return `${activeProductSql(productAlias)} AND ${variantAlias}.is_active = TRUE AND ${variantAlias}.stock_available = 0`;
}

/**
 * Unread/unanswered customer chat threads in the General Inbox (excludes Focus Mode threads,
 * matching /admin/chats/general Unanswered tab 1:1).
 * Auto-Reply messages do NOT answer a thread; only a human staff reply clears it.
 * Requires LATERAL alias `lastMsgAlias` exposing `(id, sender_type)`.
 */
export function unreadGeneralChatSql(threadAlias = "ct", lastMsgAlias = "lm"): string {
  return `${threadAlias}.focus_staff_id IS NULL AND ${threadAlias}.status NOT IN ('resolved', 'closed') AND (${threadAlias}.unanswered_since IS NOT NULL OR ${lastMsgAlias}.sender_type IN ('customer', 'auto_reply') OR (${lastMsgAlias}.id IS NULL AND ${threadAlias}.status = 'open'))`;
}
