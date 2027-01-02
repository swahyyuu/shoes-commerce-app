import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  ACTIVE_RETURN_REVIEW_STATUSES,
  OrderStatusSchema,
  PaymentChannelSchema,
  REFUND_APPROVED_RETURN_STATUSES,
  isBackwardOrderTransition,
  isValidForwardOrderTransition,
  normalizeReturnStatus,
  type OrderStatus,
} from "@aus/shared/contracts/common";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  AppError,
  decryptPii,
  emitCustomerNotification,
  escapeLike,
  generateNonSequentialId,
  multiQueryEnumSchema,
  parseOrThrow,
  summarizeIp,
  type AppEnv,
  type IShippingCourierAdapter,
  type ShippingRecipientContact,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import type { StaffAuthRealm } from "../auth-realm.js";
import { unprocessedPaidOrderSql } from "../kpi-predicates.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";

export interface OrdersRoutesDeps {
  env: AppEnv;
  pool: Pool;
  realm: StaffAuthRealm;
  shippingAdapter: IShippingCourierAdapter;
}

interface OpsOrderRow {
  id: string;
  order_token: string;
  lookup_code: string;
  user_id: string;
  status: OrderStatus;
  payment_method?: string | null;
  payment_channel: string;
  payment_status: string;
  payment_reference_code: string;
  payment_expires_at: Date;
  paid_at: Date | null;
  delivered_at: Date | null;
  merchandise_subtotal_idr: string | number;
  coupon_id: string | null;
  coupon_code_snapshot: string | null;
  discount_amount_idr: string | number;
  net_merchandise_idr: string | number;
  shipping_fee_idr: string | number;
  service_charge_amount_idr: string | number;
  tax_amount_idr: string | number;
  total_payment_idr: string | number;
  courier_name_snapshot: string;
  courier_tier_snapshot: string;
  tracking_url_template_snapshot: string | null;
  awb_tracking_number: string | null;
  shipping_province: string;
  shipping_snapshot_enc: string;
  customer_notes?: string | null;
  order_notes?: string | null;
  cancel_reason: string | null;
  source_return_request_id?: string | null;
  created_at: Date;
  updated_at: Date;
  linked_return_code?: string | null;
  linked_return_type?: "refund" | "size_exchange" | null;
  linked_return_status?: string | null;
  linked_source_ticket_id?: string | null;
  linked_ticket_code?: string | null;
  is_flash_sale?: boolean;
  flash_sale_title?: string | null;
  flash_sale_discount_percent?: number | null;
  flash_sale_savings_idr?: string | number | null;
}

const ACTIVE_REVIEW_SQL = ACTIVE_RETURN_REVIEW_STATUSES.map((s) => `'${s}'`).join(",");
const REFUND_APPROVED_SQL = REFUND_APPROVED_RETURN_STATUSES.map((s) => `'${s}'`).join(",");

function deriveOrderTicketLink(row: {
  linked_return_code?: string | null;
  linked_return_type?: string | null;
  linked_return_status?: string | null;
  linked_source_ticket_id?: string | null;
  linked_ticket_code?: string | null;
}) {
  const hasReturn = Boolean(row.linked_return_code);
  const normStatus = row.linked_return_status ? normalizeReturnStatus(row.linked_return_status) : null;
  const isTicketLinked = Boolean(row.linked_source_ticket_id);
  const linkedReturnType: "return" | "size_exchange" | null = hasReturn
    ? row.linked_return_type === "size_exchange"
      ? "size_exchange"
      : "return"
    : null;
  const hasActiveTicketReview =
    hasReturn &&
    normStatus !== null &&
    normStatus !== "refunded" &&
    normStatus !== "delivered" &&
    normStatus !== "rejected";
  const canRefundViaTicket =
    isTicketLinked &&
    row.linked_return_type === "refund" &&
    normStatus !== null &&
    (normStatus === "done_review" || normStatus === "packing" || normStatus === "shipping");

  return {
    linkedReturnCode: row.linked_return_code ?? null,
    linkedReturnType,
    linkedReturnStatus: normStatus,
    linkedTicketCode: row.linked_ticket_code ?? null,
    hasActiveTicketReview,
    canRefundViaTicket,
  };
}

interface OpsOrderItemRow {
  id: string;
  order_id: string;
  product_id: string;
  variant_id: string;
  product_name_snapshot: string;
  brand_snapshot: string;
  brand_origin_snapshot: string;
  gender_snapshot: string;
  colorway_snapshot: string;
  size_eu_snapshot: string | number;
  unit_price_idr: string | number;
  quantity: number;
  item_note: string;
}

const OrdersListQuerySchema = z.object({
  status: multiQueryEnumSchema(OrderStatusSchema),
  tab: z.enum(["all", "storefront", "ticket_review"]).default("all"),
  ticketFlag: multiQueryEnumSchema(
    z.enum(["storefront_only", "ticket_return", "ticket_size_exchange"])
  ),
  paymentChannel: multiQueryEnumSchema(PaymentChannelSchema),
  courier: multiQueryEnumSchema(z.string().trim().min(1).max(60)),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

const OrderTransitionSchema = z.object({
  targetStatus: OrderStatusSchema,
  trackingNumber: z.string().trim().optional(),
  cancelReason: z.string().trim().max(300).optional(),
});

function decryptShippingContact(enc: string, keyHex: string, fallbackProvince: string): ShippingRecipientContact {
  const raw = JSON.parse(decryptPii(enc, keyHex)) as Record<string, unknown>;
  return {
    name: String(raw.name ?? ""),
    email: String(raw.email ?? ""),
    phone: String(raw.phone ?? ""),
    address: String(raw.address ?? ""),
    ...(typeof raw.district === "string" ? { district: raw.district } : {}),
    city: String(raw.city ?? ""),
    province: String(raw.province ?? fallbackProvince),
    postalCode: String(raw.postalCode ?? ""),
    ...(typeof raw.lat === "number" ? { lat: raw.lat } : {}),
    ...(typeof raw.lng === "number" ? { lng: raw.lng } : {}),
  };
}

export async function registerOrdersRoutes(
  app: FastifyInstance,
  deps: OrdersRoutesDeps
): Promise<void> {
  app.get("/api/ops/orders", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(OrdersListQuerySchema, req.query ?? {});

    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status && query.status.length > 0) {
      if (query.status.includes("refunded")) {
        params.push(query.status);
        where.push(`(o.status = ANY($${params.length}::text[]) OR o.payment_status = 'refunded')`);
      } else if (query.status.length === 1 && query.status[0] === "paid") {
        where.push(unprocessedPaidOrderSql("o"));
      } else {
        params.push(query.status);
        where.push(`o.status = ANY($${params.length}::text[])`);
      }
    }
    if (query.tab === "ticket_review") {
      where.push(
        `EXISTS (
           SELECT 1 FROM commerce.return_exchange_requests r_tab
           WHERE r_tab.order_id = o.id
             AND r_tab.status IN (${ACTIVE_REVIEW_SQL})
         )`
      );
    } else if (query.tab === "storefront") {
      where.push(
        `NOT EXISTS (
           SELECT 1 FROM commerce.return_exchange_requests r_tab
           WHERE r_tab.order_id = o.id
             AND r_tab.status IN (${ACTIVE_REVIEW_SQL})
         )`
      );
    }
    if (query.ticketFlag && query.ticketFlag.length > 0) {
      const flagConds: string[] = [];
      if (query.ticketFlag.includes("storefront_only")) {
        flagConds.push(
          `NOT EXISTS (
             SELECT 1 FROM commerce.return_exchange_requests r_flag
             WHERE r_flag.order_id = o.id
               AND r_flag.source_ticket_id IS NOT NULL
           )`
        );
      }
      if (query.ticketFlag.includes("ticket_return")) {
        flagConds.push(
          `EXISTS (
             SELECT 1 FROM commerce.return_exchange_requests r_flag
             WHERE r_flag.order_id = o.id
               AND r_flag.source_ticket_id IS NOT NULL
               AND r_flag.request_type = 'refund'
           )`
        );
      }
      if (query.ticketFlag.includes("ticket_size_exchange")) {
        flagConds.push(
          `EXISTS (
             SELECT 1 FROM commerce.return_exchange_requests r_flag
             WHERE r_flag.order_id = o.id
               AND r_flag.source_ticket_id IS NOT NULL
               AND r_flag.request_type = 'size_exchange'
           )`
        );
      }
      if (flagConds.length > 0) {
        where.push(`(${flagConds.join(" OR ")})`);
      }
    }
    if (query.paymentChannel && query.paymentChannel.length > 0) {
      params.push(query.paymentChannel);
      where.push(`o.payment_channel = ANY($${params.length}::text[])`);
    }
    if (query.courier && query.courier.length > 0) {
      params.push(query.courier.map((c) => c.toLowerCase()));
      where.push(`LOWER(o.courier_name_snapshot) = ANY($${params.length}::text[])`);
    }
    if (query.dateFrom && !Number.isNaN(Date.parse(query.dateFrom))) {
      params.push(new Date(query.dateFrom).toISOString());
      where.push(`o.created_at >= $${params.length}::timestamptz`);
    }
    if (query.dateTo && !Number.isNaN(Date.parse(query.dateTo))) {
      const toVal = /^\d{4}-\d{2}-\d{2}$/.test(query.dateTo)
        ? `${query.dateTo}T23:59:59.999+07:00`
        : query.dateTo;
      params.push(new Date(toVal).toISOString());
      where.push(`o.created_at <= $${params.length}::timestamptz`);
    }
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      const idx = params.length;
      where.push(
        `(o.lookup_code ILIKE $${idx} ESCAPE '\\'
          OR COALESCE(o.awb_tracking_number, '') ILIKE $${idx} ESCAPE '\\'
          OR o.shipping_province ILIKE $${idx} ESCAPE '\\'
          OR o.courier_name_snapshot ILIKE $${idx} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM commerce.order_items oi_s
            LEFT JOIN commerce.products p_s ON p_s.id = oi_s.product_id
            WHERE oi_s.order_id = o.id
              AND (oi_s.product_name_snapshot ILIKE $${idx} ESCAPE '\\'
                OR COALESCE(p_s.sku_base_code, '') ILIKE $${idx} ESCAPE '\\')
          ))`
      );
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const orderDir = query.sort === "oldest" ? "ASC" : "DESC";

    const [countRes, kpiRes, awaitingPackingRes, tabCountsRes] = await Promise.all([
      deps.pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM commerce.orders o ${whereSql}`,
        params
      ),
      deps.pool.query<{ status: string; count: number }>(
        "SELECT status, COUNT(*)::int AS count FROM commerce.orders GROUP BY status"
      ),
      deps.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM commerce.orders o WHERE ${unprocessedPaidOrderSql("o")}`
      ),
      deps.pool.query<{ ticket_review: number; storefront: number }>(
        `SELECT
           COUNT(*) FILTER (
             WHERE EXISTS (
               SELECT 1 FROM commerce.return_exchange_requests r_c
               WHERE r_c.order_id = o.id
                 AND r_c.status IN (${ACTIVE_REVIEW_SQL})
             )
           )::int AS ticket_review,
           COUNT(*) FILTER (
             WHERE NOT EXISTS (
               SELECT 1 FROM commerce.return_exchange_requests r_c
               WHERE r_c.order_id = o.id
                 AND r_c.status IN (${ACTIVE_REVIEW_SQL})
             )
           )::int AS storefront
         FROM commerce.orders o`
      ),
    ]);

    const statusCounts = new Map<string, number>();
    let totalOrders = 0;
    for (const r of kpiRes.rows) {
      statusCounts.set(r.status, r.count);
      totalOrders += r.count;
    }

    const total = countRes.rows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
    const safePage = Math.min(query.page, totalPages);
    const offset = (safePage - 1) * query.pageSize;

    const res = await deps.pool.query<OpsOrderRow>(
      `SELECT o.*,
              lr.return_code AS linked_return_code,
              lr.request_type AS linked_return_type,
              lr.status AS linked_return_status,
              lr.source_ticket_id AS linked_source_ticket_id,
              st.ticket_code AS linked_ticket_code,
              EXISTS (
                SELECT 1
                FROM commerce.order_items oi_fs
                JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi_fs.product_id
                JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
                WHERE oi_fs.order_id = o.id
                  AND fs.status IN ('active', 'ended')
                  AND COALESCE(fs.is_draft, FALSE) = FALSE
                  AND fs.starts_at <= o.created_at
                  AND fs.ends_at >= o.created_at
              ) AS is_flash_sale
       FROM commerce.orders o
       LEFT JOIN LATERAL (
         SELECT COALESCE(r.return_code, r.request_code) AS return_code,
                r.request_type, r.status, r.source_ticket_id
         FROM commerce.return_exchange_requests r
         WHERE r.order_id = o.id
         ORDER BY r.created_at DESC
         LIMIT 1
       ) lr ON TRUE
       LEFT JOIN commerce.support_tickets st ON st.id = lr.source_ticket_id
       ${whereSql}
       ORDER BY o.created_at ${orderDir}, o.id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, offset]
    );

    const awaitingPacking = awaitingPackingRes.rows[0]?.count ?? 0;

    return {
      page: safePage,
      pageSize: query.pageSize,
      total,
      totalPages,
      awaitingPackingCount: awaitingPacking,
      tabCounts: {
        storefront: tabCountsRes.rows[0]?.storefront ?? 0,
        ticketReview: tabCountsRes.rows[0]?.ticket_review ?? 0,
      },
      kpis: {
        totalOrders,
        awaitingPacking,
        shipping: statusCounts.get("shipped") ?? 0,
        delivered: statusCounts.get("delivered") ?? 0,
        pendingPayment: statusCounts.get("pending_payment") ?? 0,
        cancelled: (statusCounts.get("cancelled") ?? 0) + (statusCounts.get("refunded") ?? 0),
      },
      orders: res.rows.map((o) => {
        const ticketLink = deriveOrderTicketLink(o);
        return {
          id: o.id,
          orderToken: o.order_token,
          lookupCode: o.lookup_code,
          status: o.status,
          paymentMethod: o.payment_method ?? null,
          paymentChannel: o.payment_channel,
          paymentStatus: o.payment_status,
          couponCode: o.coupon_code_snapshot,
          discountAmountIdr: Number(o.discount_amount_idr),
          isFlashSale: !o.coupon_code_snapshot && Boolean(o.is_flash_sale),
          totalPaymentIdr: Number(o.total_payment_idr),
          courierName: o.courier_name_snapshot,
          courierTier: o.courier_tier_snapshot,
          awb: o.awb_tracking_number,
          shippingProvince: o.shipping_province,
          customerNotes: o.customer_notes ?? o.order_notes ?? null,
          createdAt: new Date(o.created_at).toISOString(),
          createdAtWib: formatDateWib(o.created_at, false),
          sourceReturnRequestId: o.source_return_request_id ?? null,
          ...ticketLink,
        };
      }),
    };
  });

  app.get<{ Params: { orderToken: string } }>(
    "/api/ops/orders/:orderToken",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply);
      const orderRes = await deps.pool.query<OpsOrderRow>(
        `SELECT o.*,
                lr.return_code AS linked_return_code,
                lr.request_type AS linked_return_type,
                lr.status AS linked_return_status,
                lr.source_ticket_id AS linked_source_ticket_id,
                st.ticket_code AS linked_ticket_code,
                fs_meta.title AS flash_sale_title,
                fs_meta.discount_percent AS flash_sale_discount_percent,
                COALESCE(fs_meta.savings_idr, 0) AS flash_sale_savings_idr,
                (fs_meta.title IS NOT NULL) AS is_flash_sale
         FROM commerce.orders o
         LEFT JOIN LATERAL (
           SELECT COALESCE(r.return_code, r.request_code) AS return_code,
                  r.request_type, r.status, r.source_ticket_id
           FROM commerce.return_exchange_requests r
           WHERE r.order_id = o.id
           ORDER BY r.created_at DESC
           LIMIT 1
         ) lr ON TRUE
         LEFT JOIN LATERAL (
           SELECT fs.title,
                  COALESCE(fsi.discount_percent, fs.discount_percent) AS discount_percent,
                  GREATEST(0, pv.price_idr - oi_fs.unit_price_idr) * oi_fs.quantity AS savings_idr
           FROM commerce.order_items oi_fs
           JOIN commerce.product_variants pv ON pv.id = oi_fs.variant_id
           JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi_fs.product_id
           JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
           WHERE oi_fs.order_id = o.id
             AND fs.status IN ('active', 'ended')
             AND COALESCE(fs.is_draft, FALSE) = FALSE
             AND fs.starts_at <= o.created_at
             AND fs.ends_at >= o.created_at
           ORDER BY fs.starts_at DESC
           LIMIT 1
         ) fs_meta ON TRUE
         LEFT JOIN commerce.support_tickets st ON st.id = lr.source_ticket_id
         WHERE o.order_token = $1
         LIMIT 1`,
        [req.params.orderToken]
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      const [itemsRes, auditRes] = await Promise.all([
        deps.pool.query<OpsOrderItemRow>(
          "SELECT * FROM commerce.order_items WHERE order_id = $1 ORDER BY id ASC",
          [order.id]
        ),
        deps.pool.query<{
          occurred_at: Date;
          event_type: string;
          actor_id: string;
          actor_role: string;
          actor_name: string | null;
          after_json: { status?: string; awb?: string | null } | null;
          reason: string | null;
        }>(
          `SELECT a.occurred_at, a.event_type, a.actor_id, a.actor_role,
                  sa.full_name AS actor_name, a.after_json, a.reason
           FROM ops.audit_logs a
           LEFT JOIN auth_staff.staff_accounts sa ON sa.id = a.actor_id
           WHERE a.target_id = $1
           ORDER BY a.occurred_at ASC`,
          [order.lookup_code]
        ),
      ]);

      const query = (req.query ?? {}) as { revealContact?: string };
      const shouldMask = query.revealContact === "false";

      const shippingContact = shouldMask
        ? {
            name: "Protected",
            email: "Protected",
            phone: "Protected",
            address: `Protected · ${order.shipping_province}`,
            city: "Protected",
            province: order.shipping_province,
            postalCode: "00000",
          }
        : decryptShippingContact(
            order.shipping_snapshot_enc,
            deps.env.PII_ENCRYPTION_KEY_HEX,
            order.shipping_province
          );

      // Quiet fulfillment contact audit log (FR-10 Policy) — only when PII is revealed/read
      if (!shouldMask) {
        await appendAuditLog(deps.pool, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "ORDER_PII_VIEWED",
          targetType: "order",
          targetId: order.lookup_code,
          beforeJson: null,
          afterJson: {
            orderId: order.id,
            orderToken: order.order_token,
            surface: query.revealContact === "true" ? "order_drawer_reveal" : "order_detail",
          },
          ipSummary: summarizeIp(req.ip),
        });
      }

      return {
        order: {
          id: order.id,
          orderToken: order.order_token,
          lookupCode: order.lookup_code,
          status: order.status,
          paymentMethod: order.payment_method ?? null,
          paymentChannel: order.payment_channel,
          paymentStatus: order.payment_status,
          merchandiseSubtotalIdr: Number(order.merchandise_subtotal_idr),
          couponCode: order.coupon_code_snapshot,
          discountAmountIdr: Number(order.discount_amount_idr),
          isFlashSale: !order.coupon_code_snapshot && Boolean(order.is_flash_sale),
          flashSaleTitle: !order.coupon_code_snapshot ? order.flash_sale_title ?? null : null,
          flashSaleDiscountPercent: !order.coupon_code_snapshot
            ? order.flash_sale_discount_percent ?? null
            : null,
          flashSaleSavingsIdr: !order.coupon_code_snapshot
            ? Number(order.flash_sale_savings_idr ?? 0)
            : 0,
          shippingFeeIdr: Number(order.shipping_fee_idr),
          serviceChargeAmountIdr: Number(order.service_charge_amount_idr),
          taxAmountIdr: Number(order.tax_amount_idr),
          totalPaymentIdr: Number(order.total_payment_idr),
          courierName: order.courier_name_snapshot,
          courierTier: order.courier_tier_snapshot,
          awb: order.awb_tracking_number,
          customerNotes: order.customer_notes ?? order.order_notes ?? null,
          cancelReason: order.cancel_reason,
          createdAt: new Date(order.created_at).toISOString(),
          createdAtWib: formatDateWib(order.created_at, true),
          paidAtWib: order.paid_at ? formatDateWib(order.paid_at, true) : null,
          deliveredAtWib: order.delivered_at ? formatDateWib(order.delivered_at, true) : null,
          ...deriveOrderTicketLink(order),
          shippingContact,
          timeline: [
            {
              label: `Pending Payment · Order ${order.lookup_code} placed`,
              actor: "Customer",
              actorRole: "customer",
              at: new Date(order.created_at).toISOString(),
              atWib: formatDateWib(order.created_at, true),
            },
            ...(order.paid_at
              ? [
                  {
                    label: "Awaiting Packing · Payment verified",
                    actor: "Payment System",
                    actorRole: "system",
                    at: new Date(order.paid_at).toISOString(),
                    atWib: formatDateWib(order.paid_at, true),
                  },
                ]
              : []),
            ...auditRes.rows.map((a) => {
              const roleLabel =
                a.actor_role === "developer"
                  ? "Developer"
                  : a.actor_role === "admin_manager"
                    ? "Admin Manager"
                    : a.actor_role === "ordinary_admin"
                      ? "Basic Admin"
                      : "System";
              const name = a.actor_name ?? a.actor_id;
              const label =
                a.event_type === "ORDER_PII_VIEWED"
                  ? "Shipping information revealed (ORDER_PII_VIEWED)"
                  : a.event_type === "ORDER_SHIPPED"
                    ? `Shipping${a.after_json?.awb ? ` · AWB ${a.after_json.awb}` : ""}`
                    : a.event_type === "ORDER_DELIVERED"
                      ? "Delivered"
                      : a.event_type === "ORDER_CANCELLED"
                        ? `Cancelled${a.reason ? ` · ${a.reason}` : ""}`
                        : a.event_type === "ORDER_RETURN_ESCALATED"
                          ? `Return Escalated · ${(a.after_json as { returnCode?: string } | null)?.returnCode ?? ""}`
                          : a.event_type === "ORDER_RETURN_UPDATED"
                            ? `Return ${(a.after_json as { returnCode?: string } | null)?.returnCode ?? ""} → ${String(a.after_json?.status ?? "").replace(/_/g, " ")}`
                            : a.after_json?.status
                              ? `Status updated to ${a.after_json.status.replace(/_/g, " ")}`
                              : a.event_type;
              return {
                label,
                actor: `${name} (${roleLabel})`,
                actorRole: a.actor_role,
                at: new Date(a.occurred_at).toISOString(),
                atWib: formatDateWib(a.occurred_at, true),
              };
            }),
          ],
          items: itemsRes.rows.map((i) => ({
            id: i.id,
            productId: i.product_id,
            variantId: i.variant_id,
            productName: i.product_name_snapshot,
            brand: i.brand_snapshot,
            brandOrigin: i.brand_origin_snapshot,
            gender: i.gender_snapshot,
            colorway: i.colorway_snapshot,
            sizeEu: Number(i.size_eu_snapshot),
            unitPriceIdr: Number(i.unit_price_idr),
            quantity: i.quantity,
            itemNote: i.item_note,
          })),
        },
      };
    }
  );

  const transitionOrderHandler = async (
    req: import("fastify").FastifyRequest<{ Params: { orderToken: string } }>,
    reply: import("fastify").FastifyReply
  ) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });

    const preRes = await deps.pool.query<OpsOrderRow>(
      "SELECT * FROM commerce.orders WHERE order_token = $1 LIMIT 1",
      [req.params.orderToken]
    );
    const preOrder = preRes.rows[0];
    if (!preOrder) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    assertTypedConfirmation(extractTypedConfirmationToken(req), preOrder.lookup_code);
    const body = parseOrThrow(OrderTransitionSchema, req.body);

    let cleanAwb: string | null = preOrder.awb_tracking_number;
    if (body.targetStatus === "shipped") {
      const candidateAwb = (body.trackingNumber ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9-]{6,40}$/.test(candidateAwb)) {
        throw new AppError(
          422,
          "AWB_REQUIRED",
          "A valid alphanumeric AWB/resi (6–40 characters) is required when marking an order Shipped"
        );
      }
      cleanAwb = candidateAwb;
    }

    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");

      const lockedRes = await client.query<OpsOrderRow>(
        "SELECT * FROM commerce.orders WHERE id = $1 FOR UPDATE",
        [preOrder.id]
      );
      const locked = lockedRes.rows[0]!;
      // v1.8.0 FR-180-05: Cancelled and Refunded are strictly terminal (422 on any transition out)
      if (locked.status === "cancelled" || locked.status === "refunded") {
        throw new AppError(
          422,
          "ORDER_STATUS_TERMINAL",
          `Order status "${locked.status}" is terminal and cannot transition to "${body.targetStatus}"`
        );
      }
      if (isBackwardOrderTransition(locked.status, body.targetStatus)) {
        throw new AppError(
          422,
          "BACKWARD_ORDER_TRANSITION",
          `Backward order transition from "${locked.status}" to "${body.targetStatus}" is forbidden`
        );
      }
      // v1.8.0 FR-180-05: Refunded is allowed ONLY when a linked support-ticket return reached done_review+
      if (body.targetStatus === "refunded") {
        const retCheck = await client.query<{ id: string }>(
          `SELECT id FROM commerce.return_exchange_requests
           WHERE order_id = $1
             AND source_ticket_id IS NOT NULL
             AND request_type = 'refund'
             AND status IN (${REFUND_APPROVED_SQL})
           LIMIT 1`,
          [locked.id]
        );
        if (!retCheck.rows[0]) {
          throw new AppError(
            422,
            "REFUND_REQUIRES_APPROVED_TICKET_REVIEW",
            "Order can only be marked Refunded after a linked support-ticket return request reaches Done Review."
          );
        }
      }
      if (!isValidForwardOrderTransition(locked.status, body.targetStatus)) {
        throw new AppError(
          409,
          "INVALID_ORDER_TRANSITION",
          `Cannot transition order from "${locked.status}" to "${body.targetStatus}"`
        );
      }

      if (
        body.targetStatus === "cancelled" &&
        (locked.status === "pending_payment" ||
          locked.status === "paid" ||
          locked.status === "packing")
      ) {
        const itemsRes = await client.query<OpsOrderItemRow>(
          "SELECT * FROM commerce.order_items WHERE order_id = $1",
          [locked.id]
        );
        for (const item of itemsRes.rows) {
          if (locked.status === "pending_payment") {
            await client.query(
              `UPDATE commerce.product_variants
               SET stock_available = stock_available + $2,
                   stock_reserved = GREATEST(0, stock_reserved - $2),
                   updated_at = NOW()
               WHERE id = $1`,
              [item.variant_id, item.quantity]
            );
          } else {
            await client.query(
              `UPDATE commerce.product_variants
               SET stock_available = stock_available + $2,
                   updated_at = NOW()
               WHERE id = $1`,
              [item.variant_id, item.quantity]
            );
          }
        }
        if (locked.coupon_id) {
          await client.query(
            `UPDATE commerce.coupons
             SET global_used_count = GREATEST(0, global_used_count - 1),
                 updated_at = NOW()
             WHERE id = $1`,
            [locked.coupon_id]
          );
        }
      }

      const nextPaymentStatus =
        body.targetStatus === "paid"
          ? "paid"
          : body.targetStatus === "refunded"
            ? "refunded"
            : body.targetStatus === "cancelled" && locked.payment_status === "unpaid"
              ? "expired"
              : locked.payment_status;

      const updRes = await client.query<OpsOrderRow>(
        `UPDATE commerce.orders
         SET status = $2,
             payment_status = $3,
             awb_tracking_number = $4,
             paid_at = CASE WHEN $2 = 'paid' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
             delivered_at = CASE WHEN $2 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
             cancel_reason = COALESCE($5, cancel_reason),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [locked.id, body.targetStatus, nextPaymentStatus, cleanAwb, body.cancelReason ?? null]
      );
      const updated = updRes.rows[0]!;

      const auditEvent =
        body.targetStatus === "shipped"
          ? "ORDER_SHIPPED"
          : body.targetStatus === "delivered"
            ? "ORDER_DELIVERED"
            : body.targetStatus === "cancelled"
              ? "ORDER_CANCELLED"
              : "ORDER_STATUS_UPDATED";

      await client.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'customer',$2,$3,$4,$5,$6)`,
        [
          `ntf_${generateNonSequentialId(18)}`,
          updated.user_id,
          auditEvent,
          `Order ${updated.lookup_code} is now ${updated.status.replace("_", " ")}`,
          cleanAwb && body.targetStatus === "shipped"
            ? `Shipped via ${updated.courier_name_snapshot} ${updated.courier_tier_snapshot} (AWB: ${cleanAwb}).`
            : `Your order status changed to ${updated.status.replace("_", " ")}.`,
          `/orders/${updated.order_token}`,
        ]
      );

      await emitCustomerNotification(client, {
        customerId: updated.user_id,
        category: "orders_shipping",
        title: `Order ${updated.lookup_code} is now ${updated.status.replace("_", " ")}`,
        body:
          cleanAwb && body.targetStatus === "shipped"
            ? `Shipped via ${updated.courier_name_snapshot} ${updated.courier_tier_snapshot} (AWB: ${cleanAwb}).`
            : `Your order status changed to ${updated.status.replace("_", " ")}.`,
        deepLinkPath: `/account/orders/${encodeURIComponent(updated.lookup_code)}`,
        entityRef: updated.lookup_code,
      });

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: auditEvent,
        targetType: "order",
        targetId: updated.lookup_code,
        beforeJson: {
          status: locked.status,
          awb: locked.awb_tracking_number,
        },
        afterJson: {
          status: updated.status,
          awb: updated.awb_tracking_number,
        },
        ipSummary,
        reason: body.cancelReason ?? null,
      });

      await client.query("COMMIT");
      return {
        order: {
          id: updated.id,
          orderToken: updated.order_token,
          lookupCode: updated.lookup_code,
          status: updated.status,
          paymentStatus: updated.payment_status,
          awb: updated.awb_tracking_number,
          deliveredAt: updated.delivered_at ? new Date(updated.delivered_at).toISOString() : null,
          updatedAtWib: formatDateWib(updated.updated_at, true),
        },
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  };

  app.patch<{ Params: { orderToken: string } }>(
    "/api/ops/orders/:orderToken",
    transitionOrderHandler
  );
  app.patch<{ Params: { orderToken: string } }>(
    "/api/ops/orders/:orderToken/status",
    transitionOrderHandler
  );

  app.get<{ Params: { orderToken: string } }>(
    "/api/ops/orders/:orderToken/label",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply);
      const orderRes = await deps.pool.query<OpsOrderRow>(
        `SELECT o.*,
                lr.return_code AS linked_return_code,
                lr.request_type AS linked_return_type,
                lr.status AS linked_return_status,
                lr.source_ticket_id AS linked_source_ticket_id,
                st.ticket_code AS linked_ticket_code,
                fs_meta.title AS flash_sale_title,
                fs_meta.discount_percent AS flash_sale_discount_percent,
                COALESCE(fs_meta.savings_idr, 0) AS flash_sale_savings_idr,
                (fs_meta.title IS NOT NULL) AS is_flash_sale
         FROM commerce.orders o
         LEFT JOIN LATERAL (
           SELECT COALESCE(r.return_code, r.request_code) AS return_code,
                  r.request_type, r.status, r.source_ticket_id
           FROM commerce.return_exchange_requests r
           WHERE r.order_id = o.id
           ORDER BY r.created_at DESC
           LIMIT 1
         ) lr ON TRUE
         LEFT JOIN LATERAL (
           SELECT fs.title,
                  COALESCE(fsi.discount_percent, fs.discount_percent) AS discount_percent,
                  GREATEST(0, pv.price_idr - oi_fs.unit_price_idr) * oi_fs.quantity AS savings_idr
           FROM commerce.order_items oi_fs
           JOIN commerce.product_variants pv ON pv.id = oi_fs.variant_id
           JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi_fs.product_id
           JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
           WHERE oi_fs.order_id = o.id
             AND fs.status IN ('active', 'ended')
             AND COALESCE(fs.is_draft, FALSE) = FALSE
             AND fs.starts_at <= o.created_at
             AND fs.ends_at >= o.created_at
           ORDER BY fs.starts_at DESC
           LIMIT 1
         ) fs_meta ON TRUE
         LEFT JOIN commerce.support_tickets st ON st.id = lr.source_ticket_id
         WHERE o.order_token = $1
         LIMIT 1`,
        [req.params.orderToken]
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      const itemsRes = await deps.pool.query<OpsOrderItemRow>(
        "SELECT * FROM commerce.order_items WHERE order_id = $1 ORDER BY id ASC",
        [order.id]
      );
      const recipient = decryptShippingContact(
        order.shipping_snapshot_enc,
        deps.env.PII_ENCRYPTION_KEY_HEX,
        order.shipping_province
      );

      const label = await deps.shippingAdapter.generateShippingLabel({
        orderId: order.id,
        lookupCode: order.lookup_code,
        orderCreatedAt: order.created_at,
        courierName: order.courier_name_snapshot,
        courierTier: order.courier_tier_snapshot,
        trackingUrlTemplate: order.tracking_url_template_snapshot,
        awbTrackingNumber: order.awb_tracking_number,
        totalPaymentIdr: Number(order.total_payment_idr),
        recipient,
        items: itemsRes.rows.map((i) => ({
          productName: i.product_name_snapshot,
          brand: i.brand_snapshot,
          colorway: i.colorway_snapshot,
          sizeEu: Number(i.size_eu_snapshot),
          quantity: i.quantity,
          unitPriceIdr: Number(i.unit_price_idr),
          itemNote: i.item_note,
        })),
      });

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "ORDER_PII_VIEWED",
        targetType: "order",
        targetId: order.lookup_code,
        beforeJson: null,
        afterJson: {
          orderId: order.id,
          orderToken: order.order_token,
          surface: "shipping_label",
        },
        ipSummary: summarizeIp(req.ip),
      });

      return { label };
    }
  );
}
