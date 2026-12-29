import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  MarkNotificationReadSchema,
  NotificationCategorySchema,
  OrderStatusSchema,
  type NotificationCategory,
} from "@aus/shared/contracts/common";
import { formatDateLongWib, formatDateWib } from "@aus/shared/utils/format";
import { escapeLike, parseOrThrow } from "../../common/index.js";
import type { StaffAuthRealm } from "../auth-realm.js";
import {
  deriveNotificationCategory,
  emitNearExpiryPromoNotifications,
} from "../notifications.js";
import {
  activeProductSql,
  lowStockVariantSql,
  netRevenueExprSql,
  netRevenueOrderSql,
  orderSettledWibDateSql,
  TODAY_WIB_DATE_SQL,
  unprocessedPaidOrderSql,
  unreadGeneralChatSql,
} from "../kpi-predicates.js";

export interface DashboardNotificationsDeps {
  pool: Pool;
  realm: StaffAuthRealm;
}

const DashboardBucketSchema = z.enum([
  "active_all",
  "not_processed",
  "pending_payment",
  "packing",
  "shipping",
  "refund_exchange_active",
  "delivered",
  "cancelled",
]);

const YmdDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const DashboardQuerySchema = z.object({
  bucket: DashboardBucketSchema.default("active_all"),
  q: z.string().trim().max(80).optional(),
  range: z.enum(["7d", "8d", "14d", "30d"]).default("14d"),
  dateFrom: YmdDateSchema.optional(),
  dateTo: YmdDateSchema.optional(),
  status: OrderStatusSchema.optional(),
  orderDateFrom: YmdDateSchema.optional(),
  orderDateTo: YmdDateSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(8),
});

const DEV_ONLY_NOTIFICATION_EVENTS = new Set([
  "PII_ACCESS_REQUESTED",
  "PII_ACCESS_GRANTED",
  "PII_ACCESS_REVOKED",
  "FEE_CONFIG_UPDATED",
  "SESSION_IDLE_TIMEOUT_SUMMARY",
]);

const NotificationsQuerySchema = z.object({
  category: NotificationCategorySchema.optional(),
});

export async function registerDashboardAndNotificationRoutes(
  app: FastifyInstance,
  deps: DashboardNotificationsDeps
): Promise<void> {
  const dashboardHandler = async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply
  ) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(DashboardQuerySchema, req.query ?? {});

    const rangeDays = Number(query.range.replace("d", "")) || 14;
    const hasCustomRevenueRange = Boolean(query.dateFrom && query.dateTo && query.dateFrom <= query.dateTo);
    const settledWibDate = orderSettledWibDateSql("o");
    const revenueExpr = netRevenueExprSql("o");
    const paidOrderClause = netRevenueOrderSql("o");
    const revenueSeriesQuery = hasCustomRevenueRange
      ? deps.pool.query<{ day_ymd: string; net_idr: string }>(
          `WITH days AS (
             SELECT generate_series($1::date, $2::date, INTERVAL '1 day')::date AS d
           )
           SELECT
             TO_CHAR(days.d, 'YYYY-MM-DD') AS day_ymd,
             COALESCE(SUM(${revenueExpr}), 0)::bigint::text AS net_idr
           FROM days
           LEFT JOIN commerce.orders o
             ON ${settledWibDate} = days.d
            AND ${paidOrderClause}
           GROUP BY days.d
           ORDER BY days.d ASC`,
          [query.dateFrom, query.dateTo]
        )
      : deps.pool.query<{ day_ymd: string; net_idr: string }>(
          `WITH days AS (
             SELECT generate_series(
               ${TODAY_WIB_DATE_SQL} - ($1::int - 1),
               ${TODAY_WIB_DATE_SQL},
               INTERVAL '1 day'
             )::date AS d
           )
           SELECT
             TO_CHAR(days.d, 'YYYY-MM-DD') AS day_ymd,
             COALESCE(SUM(${revenueExpr}), 0)::bigint::text AS net_idr
           FROM days
           LEFT JOIN commerce.orders o
             ON ${settledWibDate} = days.d
            AND ${paidOrderClause}
           GROUP BY days.d
           ORDER BY days.d ASC`,
          [rangeDays]
        );
    const [
      statusCountsRes,
      unprocessedPaidRes,
      activeReturnOrdersRes,
      todaysOrdersRes,
      revenueDeltaRes,
      revenueSeriesRes,
      genderBreakdownRes,
      topProductsRes,
      activeStaffRes,
      unreadChatsRes,
      lowStockCountRes,
      lowStockRes,
    ] = await Promise.all([
      deps.pool.query<{ status: string; count: number }>(
        "SELECT status, COUNT(*)::int AS count FROM commerce.orders GROUP BY status"
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM commerce.orders o WHERE ${unprocessedPaidOrderSql("o")}`
      ),
      deps.pool.query<{ order_id: string }>(
        `SELECT DISTINCT order_id FROM commerce.return_exchange_requests
         WHERE status NOT IN ('rejected','completed','refunded','delivered','exchanged')`
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM commerce.orders o
         WHERE ${orderSettledWibDateSql("o")} = ${TODAY_WIB_DATE_SQL}`
      ),
      deps.pool.query<{ today_net: string; yesterday_net: string }>(
        `SELECT
           COALESCE(SUM(${revenueExpr})
             FILTER (WHERE ${settledWibDate} = ${TODAY_WIB_DATE_SQL}), 0)::bigint::text AS today_net,
           COALESCE(SUM(${revenueExpr})
             FILTER (WHERE ${settledWibDate} = ${TODAY_WIB_DATE_SQL} - 1), 0)::bigint::text AS yesterday_net
         FROM commerce.orders o
         WHERE ${paidOrderClause}`
      ),
      revenueSeriesQuery,
      deps.pool.query<{ bucket: string; units: number; net_idr: string }>(
        `SELECT
           CASE
             WHEN oi.gender_snapshot = 'women' THEN 'Womens'
             WHEN oi.gender_snapshot = 'kids' THEN 'Kids'
             ELSE 'Mens'
           END AS bucket,
           COALESCE(SUM(oi.quantity), 0)::int AS units,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS net_idr
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         WHERE ${paidOrderClause}
         GROUP BY bucket`
      ),
      deps.pool.query<{
        product_id: string;
        name: string;
        brand: string;
        image: string | null;
        units: number;
        revenue_idr: string;
      }>(
        `SELECT
           p.id AS product_id,
           p.name,
           p.brand,
           p.images_json->>0 AS image,
           COALESCE(SUM(oi.quantity), 0)::int AS units,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS revenue_idr
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         JOIN commerce.products p ON p.id = oi.product_id
         WHERE ${paidOrderClause}
           AND ${activeProductSql("p")}
         GROUP BY p.id, p.name, p.brand, p.images_json
         ORDER BY units DESC, revenue_idr DESC, p.name ASC
         LIMIT 5`
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM auth_staff.staff_accounts
         WHERE status = 'active'
           AND presence_status = 'online'
           AND last_seen_at >= NOW() - INTERVAL '90 seconds'`
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM commerce.chat_threads ct
         LEFT JOIN LATERAL (
           SELECT id, sender_type
           FROM commerce.chat_messages
           WHERE thread_id = ct.id
           ORDER BY created_at DESC
           LIMIT 1
         ) lm ON TRUE
         WHERE ${unreadGeneralChatSql("ct", "lm")}`
      ),
      deps.pool.query<{ variants_count: number; products_count: number }>(
        `SELECT
           COUNT(*)::int AS variants_count,
           COUNT(DISTINCT p.id)::int AS products_count
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE ${lowStockVariantSql("p", "pv")}`
      ),
      deps.pool.query<{
        variant_id: string;
        product_id: string;
        sku_base_code: string;
        product_name: string;
        brand: string;
        colorway: string;
        size_eu: string | number;
        stock_available: number;
        low_stock_threshold: number;
      }>(
        `SELECT
           pv.id AS variant_id,
           p.id AS product_id,
           p.sku_base_code,
           p.name AS product_name,
           p.brand,
           pv.colorway,
           pv.size_eu,
           pv.stock_available,
           pv.low_stock_threshold
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE ${lowStockVariantSql("p", "pv")}
         ORDER BY pv.stock_available ASC, p.name ASC
         LIMIT 50`
      ),
    ]);

    const byStatus = new Map<string, number>();
    for (const r of statusCountsRes.rows) {
      byStatus.set(r.status, r.count);
    }
    const countOf = (...statuses: string[]) =>
      statuses.reduce((acc, s) => acc + (byStatus.get(s) ?? 0), 0);

    const unprocessedPaidCount = unprocessedPaidRes.rows[0]?.count ?? 0;
    const activeReturnOrderIds = activeReturnOrdersRes.rows.map((r) => r.order_id);
    const bucketCounts = {
      all: Array.from(byStatus.values()).reduce((acc, n) => acc + n, 0),
      active_all: countOf("pending_payment", "paid", "packing", "shipped"),
      not_processed: unprocessedPaidCount,
      pending_payment: countOf("pending_payment"),
      packing: countOf("packing"),
      shipping: countOf("shipped"),
      refund_exchange_active: activeReturnOrderIds.length,
      delivered: countOf("delivered"),
      cancelled: countOf("cancelled", "refunded"),
    };

    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status) {
      params.push(query.status);
      where.push(`o.status = $${params.length}`);
    } else if (query.bucket === "active_all") {
      where.push("o.status IN ('pending_payment','paid','packing','shipped')");
    } else if (query.bucket === "not_processed") {
      where.push(unprocessedPaidOrderSql("o"));
    } else if (query.bucket === "pending_payment") {
      where.push("o.status = 'pending_payment'");
    } else if (query.bucket === "packing") {
      where.push("o.status = 'packing'");
    } else if (query.bucket === "shipping") {
      where.push("o.status = 'shipped'");
    } else if (query.bucket === "refund_exchange_active") {
      if (activeReturnOrderIds.length === 0) {
        where.push("1 = 0");
      } else {
        params.push(activeReturnOrderIds);
        where.push(`o.id = ANY($${params.length}::text[])`);
      }
    } else if (query.bucket === "delivered") {
      where.push("o.status = 'delivered'");
    } else if (query.bucket === "cancelled") {
      where.push("o.status IN ('cancelled','refunded')");
    }

    if (query.orderDateFrom) {
      params.push(query.orderDateFrom);
      where.push(`(o.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $${params.length}::date`);
    }
    if (query.orderDateTo) {
      params.push(query.orderDateTo);
      where.push(`(o.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $${params.length}::date`);
    }

    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(o.lookup_code ILIKE $${params.length} ESCAPE '\\' OR o.shipping_province ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const countRes = await deps.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM commerce.orders o ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
    const safePage = Math.min(query.page, totalPages);
    const offset = (safePage - 1) * query.pageSize;

    const ordersRes = await deps.pool.query<{
      id: string;
      order_token: string;
      lookup_code: string;
      status: string;
      payment_channel: string;
      payment_status: string;
      total_payment_idr: string | number;
      courier_name_snapshot: string;
      courier_tier_snapshot: string;
      awb_tracking_number: string | null;
      shipping_province: string;
      created_at: Date;
      product_name: string | null;
      product_image: string | null;
    }>(
      `SELECT
         o.id, o.order_token, o.lookup_code, o.status, o.payment_channel, o.payment_status,
         o.total_payment_idr, o.courier_name_snapshot, o.courier_tier_snapshot,
         o.awb_tracking_number, o.shipping_province, o.created_at,
         pi.product_name_snapshot AS product_name,
         pi.image_url AS product_image
       FROM commerce.orders o
       LEFT JOIN LATERAL (
         SELECT oi.product_name_snapshot, p.images_json->>0 AS image_url
         FROM commerce.order_items oi
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE oi.order_id = o.id
         ORDER BY oi.id ASC
         LIMIT 1
       ) pi ON TRUE
       ${whereSql}
       ORDER BY o.created_at DESC, o.id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, offset]
    );

    const todayNet = Number(revenueDeltaRes.rows[0]?.today_net ?? "0");
    const yesterdayNet = Number(revenueDeltaRes.rows[0]?.yesterday_net ?? "0");
    const revenueDeltaPercent =
      yesterdayNet > 0
        ? Math.round(((todayNet - yesterdayNet) / yesterdayNet) * 1000) / 10
        : todayNet > 0
          ? 100
          : 0;

    const genderMap = new Map(genderBreakdownRes.rows.map((r) => [r.bucket, r]));
    const genderBreakdown = (["Mens", "Womens", "Kids"] as const).map((label) => ({
      gender: label === "Mens" ? "men" : label === "Womens" ? "women" : "kids",
      label,
      units: genderMap.get(label)?.units ?? 0,
      netIdr: Number(genderMap.get(label)?.net_idr ?? "0"),
    }));

    return {
      bucket: query.bucket,
      range: query.range,
      asOfWib: formatDateWib(new Date(), true),
      asOfDateWib: formatDateLongWib(new Date()),
      bucketCounts,
      pagination: {
        page: safePage,
        pageSize: query.pageSize,
        total,
        totalPages,
      },
      summary: {
        todaysOrdersCount: todaysOrdersRes.rows[0]?.count ?? 0,
        todayNetRevenueIdr: todayNet,
        yesterdayNetRevenueIdr: yesterdayNet,
        revenueDeltaPercent,
        unprocessedOrdersCount: unprocessedPaidCount,
        activeReturnsCount: activeReturnOrderIds.length,
        lowStockVariantsCount: lowStockCountRes.rows[0]?.variants_count ?? 0,
        lowStockProductsCount: lowStockCountRes.rows[0]?.products_count ?? 0,
        unreadChatsCount: unreadChatsRes.rows[0]?.count ?? 0,
        activeStaffCount: activeStaffRes.rows[0]?.count ?? 0,
      },
      revenueSeries: revenueSeriesRes.rows.map((r) => ({
        date: r.day_ymd,
        label: formatDateWib(`${r.day_ymd}T00:00:00+07:00`, false).slice(0, 6),
        netRevenueIdr: Number(r.net_idr),
      })),
      topProducts: topProductsRes.rows.map((p) => ({
        productId: p.product_id,
        name: p.name,
        brand: p.brand,
        image: p.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        units: p.units,
        revenueIdr: Number(p.revenue_idr),
      })),
      genderBreakdown,
      orders: ordersRes.rows.map((o) => ({
        id: o.id,
        orderToken: o.order_token,
        lookupCode: o.lookup_code,
        status: o.status,
        paymentChannel: o.payment_channel,
        paymentStatus: o.payment_status,
        totalPaymentIdr: Number(o.total_payment_idr),
        courierName: o.courier_name_snapshot,
        courierTier: o.courier_tier_snapshot,
        awb: o.awb_tracking_number,
        shippingProvince: o.shipping_province,
        productName: o.product_name ?? undefined,
        image: o.product_image ?? undefined,
        createdAt: new Date(o.created_at).toISOString(),
        createdAtWib: formatDateWib(o.created_at, false),
      })),
      lowStockAlerts: lowStockRes.rows.map((v) => ({
        variantId: v.variant_id,
        productId: v.product_id,
        skuBaseCode: v.sku_base_code,
        productName: v.product_name,
        brand: v.brand,
        colorway: v.colorway,
        sizeEu: Number(v.size_eu),
        stockAvailable: v.stock_available,
        lowStockThreshold: v.low_stock_threshold,
      })),
    };
  };

  app.get("/api/ops/dashboard", dashboardHandler);
  app.get("/api/ops/dashboard/overview", dashboardHandler);

  function allowedRecipientTargets(staffId: string, role: string): string[] {
    if (role === "developer") {
      return [staffId, "role:developer", "role:staff_managers_devs"];
    }
    if (role === "admin_manager") {
      return [staffId, "role:admin_manager", "role:ops_staff", "role:staff_managers_devs"];
    }
    return [staffId, "role:ordinary_admin", "role:ops_staff"];
  }

  app.get("/api/ops/notifications", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(NotificationsQuerySchema, req.query ?? {});
    const targets = allowedRecipientTargets(staff.id, staff.role);

    if (staff.role !== "developer") {
      await emitNearExpiryPromoNotifications(deps.pool).catch(() => undefined);
    }

    const [opsRes, legacyRes] = await Promise.all([
      deps.pool.query<{
        id: string;
        category: string;
        event_type: string;
        title: string;
        body: string;
        link_path: string | null;
        read_at: Date | null;
        created_at: Date;
      }>(
        `SELECT id, category, event_type, title, body, link_path, read_at, created_at
         FROM ops.notifications
         WHERE recipient_scope = ANY($1::text[])
            OR recipient_staff_id = $2
         ORDER BY created_at DESC
         LIMIT 100`,
        [targets, staff.id]
      ),
      deps.pool.query<{
        id: string;
        event_type: string;
        title: string;
        body: string;
        link_path: string | null;
        read_at: Date | null;
        created_at: Date;
      }>(
        `SELECT id, event_type, title, body, link_path, read_at, created_at
         FROM commerce.notifications
         WHERE recipient_type = 'staff' AND recipient_id = ANY($1::text[])
         ORDER BY created_at DESC
         LIMIT 50`,
        [targets]
      ),
    ]);

    const merged = [
      ...opsRes.rows.map((n) => ({
        id: n.id,
        category: (NotificationCategorySchema.safeParse(n.category).success
          ? n.category
          : deriveNotificationCategory(n.event_type)) as NotificationCategory,
        eventType: n.event_type,
        title: n.title,
        body: n.body,
        linkPath: n.link_path,
        isRead: Boolean(n.read_at),
        createdAt: new Date(n.created_at).toISOString(),
        createdAtWib: formatDateWib(n.created_at, true),
        createdMs: new Date(n.created_at).getTime(),
      })),
      ...legacyRes.rows.map((n) => ({
        id: n.id,
        category: deriveNotificationCategory(n.event_type),
        eventType: n.event_type,
        title: n.title,
        body: n.body,
        linkPath: n.link_path,
        isRead: Boolean(n.read_at),
        createdAt: new Date(n.created_at).toISOString(),
        createdAtWib: formatDateWib(n.created_at, true),
        createdMs: new Date(n.created_at).getTime(),
      })),
    ]
      .filter((n) => {
        if (staff.role === "ordinary_admin" && (n.category === "reports" || n.category === "pii_vault")) {
          return false;
        }
        if (staff.role !== "developer" && DEV_ONLY_NOTIFICATION_EVENTS.has(n.eventType)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdMs - a.createdMs);

    const categoryCounts: Record<string, number> = {};
    const grouped: Record<string, Array<Omit<(typeof merged)[number], "createdMs">>> = {};
    for (const item of merged) {
      const { createdMs: _ms, ...clean } = item;
      void _ms;
      if (!item.isRead) {
        categoryCounts[item.category] = (categoryCounts[item.category] ?? 0) + 1;
      }
      grouped[item.category] = [...(grouped[item.category] ?? []), clean];
    }

    const filtered = query.category
      ? merged.filter((n) => n.category === query.category)
      : merged;
    const notifications = filtered.map(({ createdMs: _ms, ...clean }) => {
      void _ms;
      return clean;
    });

    const unreadCount = merged.filter((n) => !n.isRead).length;
    return {
      unreadCount,
      categoryCounts,
      grouped,
      notifications,
    };
  });

  const markSingleRead = async (staffId: string, role: string, notificationId: string) => {
    const targets = allowedRecipientTargets(staffId, role);
    await Promise.all([
      deps.pool.query(
        `UPDATE ops.notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND (recipient_scope = ANY($2::text[]) OR recipient_staff_id = $3)`,
        [notificationId, targets, staffId]
      ),
      deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND recipient_type = 'staff' AND recipient_id = ANY($2::text[])`,
        [notificationId, targets]
      ),
    ]);
  };

  const markAllRead = async (staffId: string, role: string) => {
    const targets = allowedRecipientTargets(staffId, role);
    await Promise.all([
      deps.pool.query(
        `UPDATE ops.notifications
         SET read_at = NOW()
         WHERE (recipient_scope = ANY($1::text[]) OR recipient_staff_id = $2) AND read_at IS NULL`,
        [targets, staffId]
      ),
      deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = NOW()
         WHERE recipient_type = 'staff' AND recipient_id = ANY($1::text[]) AND read_at IS NULL`,
        [targets]
      ),
    ]);
  };

  app.post<{ Params: { id: string } }>("/api/ops/notifications/:id/read", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    await markSingleRead(staff.id, staff.role, req.params.id);
    return { updated: true };
  });

  app.post("/api/ops/notifications/read-all", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    await markAllRead(staff.id, staff.role);
    return { updated: true };
  });

  app.patch("/api/ops/notifications/read", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const body = parseOrThrow(MarkNotificationReadSchema, req.body);

    if (body.mode === "single") {
      await markSingleRead(staff.id, staff.role, body.notificationId);
    } else {
      await markAllRead(staff.id, staff.role);
    }

    return { updated: true };
  });
}
