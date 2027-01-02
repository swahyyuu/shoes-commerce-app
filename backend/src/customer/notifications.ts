import type { Pool } from "pg";
import {
  CUSTOMER_NOTIFICATION_CATEGORIES,
  NonSequentialIdSchema,
  type CustomerNotificationCategory,
} from "@aus/shared/contracts/common";
import {
  AppError,
  emitCustomerNotification,
  mapCustomerNotificationRow,
  parseOrThrow,
  type CustomerNotificationDto,
  type CustomerNotificationRow,
  type DbQueryable,
  type EmitCustomerNotificationInput,
} from "../common/index.js";

export {
  emitCustomerNotification,
  mapCustomerNotificationRow,
  type CustomerNotificationDto,
  type EmitCustomerNotificationInput,
};

export interface CustomerNotificationListQuery {
  categories: CustomerNotificationCategory[];
  page: number;
  limit: number;
  unreadOnly: boolean;
}

export interface CustomerNotificationListResult {
  items: CustomerNotificationDto[];
  notifications: CustomerNotificationDto[];
  total: number;
  unreadCount: number;
  unreadByCategory: Record<CustomerNotificationCategory, number>;
  page: number;
  limit: number;
  totalPages: number;
}

export async function getUnreadSummary(
  db: DbQueryable,
  customerId: string
): Promise<{
  unreadCount: number;
  unreadByCategory: Record<CustomerNotificationCategory, number>;
}> {
  const unreadByCategory: Record<CustomerNotificationCategory, number> = {
    orders_shipping: 0,
    returns_refunds: 0,
    support_chat: 0,
    account_security: 0,
  };
  const res = await db.query<{ category: CustomerNotificationCategory; count: number }>(
    `SELECT category, COUNT(*)::int AS count
     FROM commerce.customer_notifications
     WHERE customer_id = $1 AND is_read = FALSE
     GROUP BY category`,
    [customerId]
  );
  let unreadCount = 0;
  for (const row of res.rows) {
    if ((CUSTOMER_NOTIFICATION_CATEGORIES as readonly string[]).includes(row.category)) {
      unreadByCategory[row.category] = Number(row.count);
      unreadCount += Number(row.count);
    }
  }
  return { unreadCount, unreadByCategory };
}

export async function listCustomerNotifications(
  pool: Pool,
  customerId: string,
  query: CustomerNotificationListQuery
): Promise<CustomerNotificationListResult> {
  const where: string[] = ["customer_id = $1"];
  const params: unknown[] = [customerId];

  if (query.categories.length > 0) {
    params.push(query.categories);
    where.push(`category = ANY($${params.length}::text[])`);
  }
  if (query.unreadOnly) {
    where.push("is_read = FALSE");
  }

  const whereSql = where.join(" AND ");
  const offset = (query.page - 1) * query.limit;

  const [countRes, rowsRes, unreadSummary] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM commerce.customer_notifications WHERE ${whereSql}`,
      params
    ),
    pool.query<CustomerNotificationRow>(
      `SELECT id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at, created_at
       FROM commerce.customer_notifications
       WHERE ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.limit, offset]
    ),
    getUnreadSummary(pool, customerId),
  ]);

  const total = Number(countRes.rows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const items = rowsRes.rows.map(mapCustomerNotificationRow);

  return {
    items,
    notifications: items,
    total,
    unreadCount: unreadSummary.unreadCount,
    unreadByCategory: unreadSummary.unreadByCategory,
    page: query.page,
    limit: query.limit,
    totalPages,
  };
}

export async function getCustomerNotificationById(
  pool: Pool,
  customerId: string,
  rawNotificationId: string
): Promise<CustomerNotificationDto> {
  const notificationId = parseOrThrow(NonSequentialIdSchema, rawNotificationId);
  const res = await pool.query<CustomerNotificationRow>(
    `SELECT id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at, created_at
     FROM commerce.customer_notifications
     WHERE id = $1 AND customer_id = $2
     LIMIT 1`,
    [notificationId, customerId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  return mapCustomerNotificationRow(row);
}

export async function setCustomerNotificationReadState(
  pool: Pool,
  customerId: string,
  rawNotificationId: string,
  isRead: boolean
): Promise<{
  notification: CustomerNotificationDto;
  unreadCount: number;
  unreadByCategory: Record<CustomerNotificationCategory, number>;
}> {
  const notificationId = parseOrThrow(NonSequentialIdSchema, rawNotificationId);
  const res = await pool.query<CustomerNotificationRow>(
    `UPDATE commerce.customer_notifications
     SET is_read = $3,
         read_at = CASE WHEN $3 THEN COALESCE(read_at, NOW()) ELSE NULL END
     WHERE id = $1 AND customer_id = $2
     RETURNING id, customer_id, category, title, body, deep_link_path, entity_ref, is_read, read_at, created_at`,
    [notificationId, customerId, isRead]
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  const summary = await getUnreadSummary(pool, customerId);
  return {
    notification: mapCustomerNotificationRow(row),
    ...summary,
  };
}

export async function markAllCustomerNotificationsRead(
  pool: Pool,
  customerId: string,
  category?: CustomerNotificationCategory
): Promise<{
  updatedCount: number;
  unreadCount: number;
  unreadByCategory: Record<CustomerNotificationCategory, number>;
}> {
  const params: unknown[] = [customerId];
  let sql = `UPDATE commerce.customer_notifications
             SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
             WHERE customer_id = $1 AND is_read = FALSE`;
  if (category) {
    params.push(category);
    sql += ` AND category = $2`;
  }
  const upd = await pool.query(sql, params);
  const summary = await getUnreadSummary(pool, customerId);
  return {
    updatedCount: upd.rowCount ?? 0,
    ...summary,
  };
}
