import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { formatDateWib } from "@aus/shared/utils/format";
import { AppError, escapeLike } from "../../common/index.js";
import type { StaffAuthRealm } from "../auth-realm.js";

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

const DashboardQuerySchema = z.object({
  bucket: DashboardBucketSchema.default("active_all"),
  q: z.string().trim().max(80).optional(),
});

const MarkNotificationReadSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("single"),
    notificationId: z.string().min(4).max(64),
  }),
  z.object({
    mode: z.literal("all"),
  }),
]);

const DEV_ONLY_NOTIFICATION_EVENTS = new Set([
  "PII_ACCESS_REQUESTED",
  "PII_ACCESS_GRANTED",
  "PII_ACCESS_REVOKED",
  "FEE_CONFIG_UPDATED",
  "SESSION_IDLE_TIMEOUT_SUMMARY",
]);

function parseOrThrow<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid request parameters"
    );
  }
  return parsed.data;
}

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

    const [
      statusCountsRes,
      activeReturnOrdersRes,
      todaysOrdersRes,
      unreadChatsRes,
      lowStockRes,
    ] = await Promise.all([
      deps.pool.query<{ status: string; count: number }>(
        "SELECT status, COUNT(*)::int AS count FROM commerce.orders GROUP BY status"
      ),
      deps.pool.query<{ order_id: string }>(
        `SELECT DISTINCT order_id FROM commerce.return_exchange_requests
         WHERE status NOT IN ('rejected','completed','refunded')`
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM commerce.orders
         WHERE (created_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date`
      ),
      deps.pool.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM commerce.chat_threads WHERE status = 'open'"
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
         WHERE p.archived_at IS NULL AND pv.stock_available <= pv.low_stock_threshold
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

    const activeReturnOrderIds = activeReturnOrdersRes.rows.map((r) => r.order_id);
    const bucketCounts = {
      active_all: countOf("pending_payment", "paid", "packing", "shipped"),
      not_processed: countOf("paid"),
      pending_payment: countOf("pending_payment"),
      packing: countOf("packing"),
      shipping: countOf("shipped"),
      refund_exchange_active: activeReturnOrderIds.length,
      delivered: countOf("delivered"),
      cancelled: countOf("cancelled", "refunded"),
    };

    const params: unknown[] = [];
    const where: string[] = [];

    if (query.bucket === "active_all") {
      where.push("o.status IN ('pending_payment','paid','packing','shipped')");
    } else if (query.bucket === "not_processed") {
      where.push("o.status = 'paid'");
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

    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(o.lookup_code ILIKE $${params.length} ESCAPE '\\' OR o.shipping_province ILIKE $${params.length} ESCAPE '\\')`
      );
    }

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
    }>(
      `SELECT
         o.id, o.order_token, o.lookup_code, o.status, o.payment_channel, o.payment_status,
         o.total_payment_idr, o.courier_name_snapshot, o.courier_tier_snapshot,
         o.awb_tracking_number, o.shipping_province, o.created_at
       FROM commerce.orders o
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY o.created_at DESC
       LIMIT 30`,
      params
    );

    return {
      bucket: query.bucket,
      asOfWib: formatDateWib(new Date(), true),
      bucketCounts,
      summary: {
        todaysOrdersCount: todaysOrdersRes.rows[0]?.count ?? 0,
        unprocessedOrdersCount: bucketCounts.not_processed,
        activeReturnsCount: activeReturnOrderIds.length,
        lowStockVariantsCount: lowStockRes.rows.length,
        unreadChatsCount: unreadChatsRes.rows[0]?.count ?? 0,
      },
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
      return [staffId, "role:developer"];
    }
    return [staffId, `role:${role}`, "role:ops_staff"];
  }

  app.get("/api/ops/notifications", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const targets = allowedRecipientTargets(staff.id, staff.role);

    const res = await deps.pool.query<{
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
    );

    const filtered = res.rows.filter((n) => {
      if (staff.role !== "developer" && DEV_ONLY_NOTIFICATION_EVENTS.has(n.event_type)) {
        return false;
      }
      return true;
    });

    const unreadCount = filtered.filter((n) => !n.read_at).length;
    return {
      unreadCount,
      notifications: filtered.map((n) => ({
        id: n.id,
        eventType: n.event_type,
        title: n.title,
        body: n.body,
        linkPath: n.link_path,
        isRead: Boolean(n.read_at),
        createdAt: new Date(n.created_at).toISOString(),
        createdAtWib: formatDateWib(n.created_at, true),
      })),
    };
  });

  app.patch("/api/ops/notifications/read", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const body = parseOrThrow(MarkNotificationReadSchema, req.body);
    const targets = allowedRecipientTargets(staff.id, staff.role);

    if (body.mode === "single") {
      await deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND recipient_type = 'staff' AND recipient_id = ANY($2::text[])`,
        [body.notificationId, targets]
      );
    } else {
      await deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = NOW()
         WHERE recipient_type = 'staff' AND recipient_id = ANY($1::text[]) AND read_at IS NULL`,
        [targets]
      );
    }

    return { updated: true };
  });
}
