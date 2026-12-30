import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  NonSequentialIdSchema,
  PaymentChannelSchema,
  PaymentMethodSchema,
  derivePaymentMethodFromChannel,
  type PaymentChannel,
} from "@aus/shared/contracts/common";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import { buildProductPath } from "@aus/shared/utils/ids";
import { buildPrintableHtmlReport } from "@aus/shared/utils/reportHtml";
import {
  AppError,
  decryptPii,
  escapeLike,
  generateLookupCode,
  generateNonSequentialId,
  summarizeIp,
  type AppEnv,
  type IStorageAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";
import { restoreUnpaidOrderResources } from "./cart-checkout.js";

const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const PHOTO_UPLOAD_BODY_LIMIT = 9 * 1024 * 1024;
const MAX_PHOTOS_COUNT = 3;

const ProofPhotoSchema = z.object({
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(80).optional(),
  dataBase64: z.string().min(4).max(3_200_000),
});

const OrdersQuerySchema = z.object({
  tab: z
    .enum(["all", "ongoing", "awaiting_payment", "succeed", "completed", "cancelled"])
    .default("all"),
  paymentChannel: PaymentChannelSchema.optional(),
  paymentMethod: PaymentMethodSchema.optional(),
  dateRange: z.enum(["all", "30d", "6m", "1y"]).default("all"),
  q: z.string().trim().max(80).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

const CancelOrderSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

const ReviewCreateSchema = z.object({
  orderId: NonSequentialIdSchema,
  productId: NonSequentialIdSchema,
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).default(""),
  photos: z.array(ProofPhotoSchema).max(MAX_PHOTOS_COUNT).optional(),
});

const ReturnCreateSchema = z.object({
  orderId: NonSequentialIdSchema,
  orderItemId: NonSequentialIdSchema,
  requestType: z.enum(["refund", "size_exchange"]),
  requestedVariantId: NonSequentialIdSchema.optional(),
  reason: z.string().trim().min(10).max(500),
  proofPhotos: z.array(ProofPhotoSchema).max(MAX_PHOTOS_COUNT).optional(),
});

const ACTIVE_RETURN_STATUSES = new Set([
  "requested",
  "approved",
  "return_shipped",
  "return_received",
  "replacement_shipped",
  "pending_review",
  "on_going",
  "reviewing",
  "done_review",
  "packing",
  "shipping",
]);

interface OrderRow {
  id: string;
  order_token: string;
  lookup_code: string;
  user_id: string;
  status: "pending_payment" | "paid" | "packing" | "shipped" | "delivered" | "cancelled" | "refunded";
  payment_method?: string | null;
  payment_channel: string;
  payment_status: "unpaid" | "paid" | "expired" | "refunded";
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
  service_charge_type_snapshot: string;
  service_charge_value_snapshot: number;
  service_charge_amount_idr: string | number;
  tax_mode_snapshot: "exclusive" | "inclusive";
  tax_rate_percent_snapshot: string | number;
  tax_amount_idr: string | number;
  total_payment_idr: string | number;
  courier_name_snapshot: string;
  courier_tier_snapshot: string;
  tracking_url_template_snapshot: string | null;
  awb_tracking_number: string | null;
  shipping_province: string;
  shipping_snapshot_enc: string;
  customer_notes?: string | null;
  order_notes: string | null;
  cancel_reason: string | null;
  restored_to_cart_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface OrderItemRow {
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
  first_image?: string | null;
  compare_at_price_idr?: number | null;
  seo_slug?: string | null;
  public_id_a?: string | null;
  public_id_b?: string | null;
}

interface OrderNotifRow {
  event_type: string;
  title: string;
  body: string;
  link_path: string | null;
  created_at: Date;
}

interface CourierMetaRow {
  courier_name: string;
  tier_name: string;
  tracking_url_template: string | null;
  eta_min_days: number;
  eta_max_days: number;
}

interface ReturnRow {
  id: string;
  request_code: string;
  order_id: string;
  order_item_id: string;
  request_type: "refund" | "size_exchange";
  requested_variant_id: string | null;
  reason: string;
  proof_photos_json: string[];
  status: string;
  customer_return_awb: string | null;
  replacement_awb: string | null;
  created_at: Date;
  updated_at: Date;
}

const PAYMENT_CHANNEL_LABELS: Record<string, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  qris: "QRIS",
  va_bca: "BCA Virtual Account",
  va_bni: "BNI Virtual Account",
  va_bri: "BRI Virtual Account",
  va_mandiri: "Mandiri Virtual Account",
  va_permata: "Permata Virtual Account",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

function formatPaymentLabel(channel: string): string {
  return PAYMENT_CHANNEL_LABELS[channel] ?? channel.toUpperCase().replace(/_/g, " ");
}

function orderBucket(
  status: OrderRow["status"],
  _hasActiveReturn: boolean
): "awaiting_payment" | "ongoing" | "completed" | "cancelled" {
  if (status === "cancelled" || status === "refunded") return "cancelled";
  if (status === "pending_payment") return "awaiting_payment";
  if (status === "delivered") return "completed";
  return "ongoing";
}

function formatCustomerOrderStatusLabel(status: OrderRow["status"]): string {
  switch (status) {
    case "pending_payment":
      return "Pending Payment";
    case "paid":
      return "Awaiting Packing";
    case "packing":
      return "Packing";
    case "shipped":
      return "In Transit · Shipping";
    case "delivered":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    case "refunded":
      return "Refunded";
  }
}

function computeCancelWindow(order: Pick<OrderRow, "status" | "payment_status" | "payment_expires_at">): {
  cancelAllowed: boolean;
  cancelReasonDisabled: string | null;
} {
  if (order.status === "pending_payment" && order.payment_status === "unpaid") {
    if (!order.payment_expires_at || order.payment_expires_at.getTime() > Date.now()) {
      return { cancelAllowed: true, cancelReasonDisabled: null };
    }
    return {
      cancelAllowed: false,
      cancelReasonDisabled:
        "The payment window for this order has expired and it can no longer be cancelled manually.",
    };
  }
  if (order.status === "paid" || order.status === "packing") {
    return {
      cancelAllowed: false,
      cancelReasonDisabled:
        "Can't cancel order: payment is complete and your order is being prepared. Submit a support ticket if you need help.",
    };
  }
  if (order.status === "shipped") {
    return {
      cancelAllowed: false,
      cancelReasonDisabled:
        "Can't cancel order: payment is complete and your order is in transit. For size exchange or return, submit a ticket after delivery.",
    };
  }
  if (order.status === "delivered") {
    return {
      cancelAllowed: false,
      cancelReasonDisabled:
        "This order has been delivered. For size exchange or return within 7 days, submit a support ticket.",
    };
  }
  return {
    cancelAllowed: false,
    cancelReasonDisabled: "This order is already closed.",
  };
}

function buildSafeTrackingUrl(template: string | null, awb: string | null): string | null {
  if (!awb || !awb.trim() || !template || !template.startsWith("https://")) return null;
  if (!template.includes("{awb}")) return null;
  return template.replace("{awb}", encodeURIComponent(awb.trim()));
}

const ETA_DAY_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function formatEtaRange(
  order: Pick<OrderRow, "status" | "paid_at" | "created_at">,
  meta: CourierMetaRow | undefined
): string | null {
  if (order.status === "cancelled" || order.status === "refunded" || order.status === "delivered") {
    return null;
  }
  const minDays = meta?.eta_min_days ?? 2;
  const maxDays = meta?.eta_max_days ?? 4;
  const anchorMs = (order.paid_at ?? order.created_at).getTime();
  const minParts = ETA_DAY_FMT.formatToParts(new Date(anchorMs + minDays * 86_400_000));
  const maxParts = ETA_DAY_FMT.formatToParts(new Date(anchorMs + maxDays * 86_400_000));
  const part = (list: Intl.DateTimeFormatPart[], t: string) => list.find((p) => p.type === t)?.value ?? "";
  const d1 = part(minParts, "day");
  const m1 = part(minParts, "month");
  const y1 = part(minParts, "year");
  const d2 = part(maxParts, "day");
  const m2 = part(maxParts, "month");
  const y2 = part(maxParts, "year");
  if (d1 === d2 && m1 === m2 && y1 === y2) return `${d1} ${m1} ${y1}`;
  if (m1 === m2 && y1 === y2) return `${d1} – ${d2} ${m2} ${y2}`;
  return `${d1} ${m1} – ${d2} ${m2} ${y2}`;
}

function buildProductPathSafe(item: OrderItemRow): string | null {
  if (!item.seo_slug || !item.public_id_a || !item.public_id_b) return null;
  const origin = item.brand_origin_snapshot === "imported" ? "imported" : "local";
  return buildProductPath(origin, item.seo_slug, item.public_id_a, item.public_id_b);
}

function channelsForPaymentMethod(method: string): PaymentChannel[] {
  return PaymentChannelSchema.options.filter((ch) => derivePaymentMethodFromChannel(ch) === method);
}

function sanitizeCustomerCopy(raw: string): string {
  return raw.replace(/\bshipped via\b/gi, "In transit via").replace(/\bshipped\b/gi, "in transit");
}

function buildTimelineAndSteps(order: OrderRow, notifRows: OrderNotifRow[]) {
  const stepTimestamps: {
    pending_payment: string | null;
    awaiting_packing: string | null;
    packing: string | null;
    shipping: string | null;
    delivered: string | null;
    cancelled: string | null;
    refunded: string | null;
  } = {
    pending_payment: order.created_at.toISOString(),
    awaiting_packing: order.paid_at ? order.paid_at.toISOString() : null,
    packing: null,
    shipping: null,
    delivered: order.delivered_at ? order.delivered_at.toISOString() : null,
    cancelled: null,
    refunded: null,
  };

  for (const n of notifRows) {
    const tLower = n.title.toLowerCase();
    const iso = n.created_at.toISOString();
    if (n.event_type === "ORDER_STATUS_UPDATED" && tLower.includes("is now paid") && !stepTimestamps.awaiting_packing) {
      stepTimestamps.awaiting_packing = iso;
    } else if (n.event_type === "ORDER_STATUS_UPDATED" && tLower.includes("is now packing") && !stepTimestamps.packing) {
      stepTimestamps.packing = iso;
    } else if ((n.event_type === "ORDER_SHIPPED" || tLower.includes("is now shipped")) && !stepTimestamps.shipping) {
      stepTimestamps.shipping = iso;
    } else if (n.event_type === "ORDER_DELIVERED" && !stepTimestamps.delivered) {
      stepTimestamps.delivered = iso;
    } else if (n.event_type === "ORDER_CANCELLED" && !stepTimestamps.cancelled) {
      stepTimestamps.cancelled = iso;
    } else if (n.event_type === "ORDER_STATUS_UPDATED" && tLower.includes("is now refunded") && !stepTimestamps.refunded) {
      stepTimestamps.refunded = iso;
    }
  }

  if (!stepTimestamps.packing && (order.status === "packing" || order.status === "shipped" || order.status === "delivered")) {
    stepTimestamps.packing = order.updated_at.toISOString();
  }
  if (!stepTimestamps.shipping && (order.status === "shipped" || order.status === "delivered")) {
    stepTimestamps.shipping = order.updated_at.toISOString();
  }
  if (!stepTimestamps.cancelled && order.status === "cancelled") {
    stepTimestamps.cancelled = order.updated_at.toISOString();
  }
  if (!stepTimestamps.refunded && order.status === "refunded") {
    stepTimestamps.refunded = order.updated_at.toISOString();
  }

  const events: Array<{ label: string; title: string; detail: string; at: string; done: boolean }> = [
    {
      label: "Order Created",
      title: "Order Created",
      detail: `Order ${order.lookup_code} created, awaiting payment.`,
      at: order.created_at.toISOString(),
      done: true,
    },
  ];
  if (stepTimestamps.awaiting_packing) {
    events.push({
      label: "Payment Completed",
      title: "Payment Completed",
      detail: `Payment verified via ${formatPaymentLabel(order.payment_channel)} (${formatIdr(Number(order.total_payment_idr))}).`,
      at: stepTimestamps.awaiting_packing,
      done: true,
    });
  }
  if (stepTimestamps.packing && ["packing", "shipped", "delivered"].includes(order.status)) {
    events.push({
      label: "Order Packed",
      title: "Order Packed",
      detail: `Package packed and prepared for ${order.courier_name_snapshot} ${order.courier_tier_snapshot} pickup.`,
      at: stepTimestamps.packing,
      done: true,
    });
  }
  if (stepTimestamps.shipping && ["shipped", "delivered"].includes(order.status)) {
    events.push({
      label: "In Transit · Shipping",
      title: "In Transit · Shipping",
      detail: order.awb_tracking_number
        ? `Handed over to ${order.courier_name_snapshot} ${order.courier_tier_snapshot} (AWB: ${order.awb_tracking_number}).`
        : `Dispatched via ${order.courier_name_snapshot} ${order.courier_tier_snapshot}.`,
      at: stepTimestamps.shipping,
      done: true,
    });
  }
  if (stepTimestamps.delivered && order.status === "delivered") {
    events.push({
      label: "Delivered",
      title: "Delivered",
      detail: "Package delivered — 7-day return & verified review unlocked.",
      at: stepTimestamps.delivered,
      done: true,
    });
  }
  if (stepTimestamps.cancelled && (order.status === "cancelled" || (order.status === "refunded" && stepTimestamps.cancelled !== stepTimestamps.refunded))) {
    events.push({
      label: "Cancelled",
      title: "Cancelled",
      detail: sanitizeCustomerCopy(order.cancel_reason ?? "Order cancelled."),
      at: stepTimestamps.cancelled,
      done: true,
    });
  }
  if (stepTimestamps.refunded && order.status === "refunded") {
    events.push({
      label: "Refunded",
      title: "Refunded",
      detail: sanitizeCustomerCopy(order.cancel_reason ?? "Refund completed for this order."),
      at: stepTimestamps.refunded,
      done: true,
    });
  }

  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { events, stepTimestamps };
}

function decryptShippingSnapshot(enc: string, keyHex: string) {
  try {
    const parsed = JSON.parse(decryptPii(enc, keyHex)) as Record<string, unknown>;
    const lat = typeof parsed.lat === "number" ? parsed.lat : null;
    const lng = typeof parsed.lng === "number" ? parsed.lng : null;
    return {
      shippingCoordinates: lat !== null && lng !== null ? { lat, lng } : null,
      shippingAddress: {
        label: typeof parsed.label === "string" ? parsed.label : null,
        name: typeof parsed.name === "string" ? parsed.name : null,
        phone: typeof parsed.phone === "string" ? parsed.phone : null,
        address: typeof parsed.address === "string" ? parsed.address : null,
        district: typeof parsed.district === "string" ? parsed.district : null,
        city: typeof parsed.city === "string" ? parsed.city : null,
        province: typeof parsed.province === "string" ? parsed.province : null,
        postalCode: typeof parsed.postalCode === "string" ? parsed.postalCode : null,
      },
    };
  } catch {
    return { shippingCoordinates: null, shippingAddress: null };
  }
}

function decodeBase64Strict(raw: string): { buffer: Buffer; dataUrlMime?: string } {
  const mimeMatch = /^data:([^;]+);base64,/i.exec(raw.trim());
  const cleaned = raw.replace(/^data:[^;]+;base64,/i, "").trim();
  if (cleaned.length === 0) {
    throw new AppError(422, "EMPTY_FILE", "Uploaded image data is empty");
  }
  return {
    buffer: Buffer.from(cleaned, "base64"),
    dataUrlMime: mimeMatch?.[1]?.trim().toLowerCase(),
  };
}

async function saveProofImages(
  storage: IStorageAdapter,
  photos: z.infer<typeof ProofPhotoSchema>[] | undefined,
  folder: "returns" | "reviews"
): Promise<string[]> {
  if (!photos || photos.length === 0) return [];
  const savedKeys: string[] = [];
  try {
    for (const photo of photos) {
      const decoded = decodeBase64Strict(photo.dataBase64);
      const stored = await storage.saveImage({
        buffer: decoded.buffer,
        originalFilename: photo.filename,
        declaredMimeType: photo.mimeType ?? decoded.dataUrlMime,
        folder,
      });
      savedKeys.push(stored.storageKey);
    }
    return savedKeys;
  } catch (err) {
    await Promise.allSettled(savedKeys.map((k) => storage.deleteFile(k)));
    throw err;
  }
}

export interface OrdersReviewsReturnsDeps {
  env: AppEnv;
  pool: Pool;
  realm: CustomerAuthRealm;
  storage: IStorageAdapter;
}

export async function registerOrdersReviewsReturnsRoutes(
  app: FastifyInstance,
  deps: OrdersReviewsReturnsDeps
): Promise<void> {
  // FR-10: Customer-scoped order list with status tabs & filters
  app.get("/api/store/orders", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = OrdersQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid order query parameters"
      );
    }
    const q = parsed.data;

    const params: unknown[] = [user.id];
    const conds: string[] = ["o.user_id = $1"];
    if (q.paymentChannel) {
      params.push(q.paymentChannel);
      conds.push(`o.payment_channel = $${params.length}`);
    } else if (q.paymentMethod) {
      const channels = channelsForPaymentMethod(q.paymentMethod);
      if (channels.length > 0) {
        params.push(channels);
        conds.push(`o.payment_channel = ANY($${params.length}::text[])`);
      }
    }
    if (q.q && q.q.length > 0) {
      params.push(escapeLike(q.q));
      const idx = params.length;
      conds.push(
        `(o.lookup_code ILIKE '%' || $${idx} || '%' ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM commerce.order_items oi_q
            WHERE oi_q.order_id = o.id
              AND (oi_q.product_name_snapshot ILIKE '%' || $${idx} || '%' ESCAPE '\\'
                OR oi_q.brand_snapshot ILIKE '%' || $${idx} || '%' ESCAPE '\\')
          ))`
      );
    }
    if (q.dateRange !== "all") {
      const days = q.dateRange === "30d" ? 30 : q.dateRange === "6m" ? 183 : 365;
      params.push(new Date(Date.now() - days * 86_400_000).toISOString());
      conds.push(`o.created_at >= $${params.length}::timestamptz`);
    }
    if (q.dateFrom && !Number.isNaN(Date.parse(q.dateFrom))) {
      params.push(new Date(q.dateFrom).toISOString());
      conds.push(`o.created_at >= $${params.length}::timestamptz`);
    }
    if (q.dateTo && !Number.isNaN(Date.parse(q.dateTo))) {
      params.push(new Date(q.dateTo).toISOString());
      conds.push(`o.created_at <= $${params.length}::timestamptz`);
    }

    const ordersRes = await deps.pool.query<OrderRow>(
      `SELECT o.* FROM commerce.orders o
       WHERE ${conds.join(" AND ")}
       ORDER BY o.created_at DESC`,
      params
    );

    const orderIds = ordersRes.rows.map((o) => o.id);
    const linkPaths = ordersRes.rows.map((o) => `/orders/${o.order_token}`);
    const activeReturnOrderIds = new Set<string>();
    const itemsByOrder = new Map<string, OrderItemRow[]>();
    const notifsByPath = new Map<string, OrderNotifRow[]>();
    const reviewsByOrder = new Map<string, string[]>();
    const courierMetaMap = new Map<string, CourierMetaRow>();

    if (orderIds.length > 0) {
      const [retRes, itemsRes, notifRes, revRes, courierRes] = await Promise.all([
        deps.pool.query<{ order_id: string; status: string }>(
          "SELECT order_id, status FROM commerce.return_exchange_requests WHERE order_id = ANY($1::text[])",
          [orderIds]
        ),
        deps.pool.query<OrderItemRow>(
          `SELECT oi.*, p.images_json->>0 AS first_image, p.compare_at_price_idr,
                  p.seo_slug, p.public_id_a, p.public_id_b
           FROM commerce.order_items oi
           LEFT JOIN commerce.products p ON p.id = oi.product_id
           WHERE oi.order_id = ANY($1::text[])
           ORDER BY oi.id ASC`,
          [orderIds]
        ),
        deps.pool.query<OrderNotifRow>(
          `SELECT event_type, title, body, link_path, created_at
           FROM commerce.notifications
           WHERE recipient_type = 'customer'
             AND recipient_id = $1
             AND link_path = ANY($2::text[])
             AND event_type IN ('ORDER_SHIPPED','ORDER_DELIVERED','ORDER_CANCELLED','ORDER_STATUS_UPDATED')
           ORDER BY created_at DESC`,
          [user.id, linkPaths]
        ),
        deps.pool.query<{ order_id: string; product_id: string }>(
          "SELECT order_id, product_id FROM commerce.reviews WHERE user_id = $1 AND order_id = ANY($2::text[])",
          [user.id, orderIds]
        ),
        deps.pool.query<CourierMetaRow>(
          `SELECT c.courier_name, t.tier_name, c.tracking_url_template, t.eta_min_days, t.eta_max_days
           FROM commerce.courier_service_tiers t
           JOIN commerce.couriers c ON c.id = t.courier_id`
        ),
      ]);
      for (const r of retRes.rows) {
        if (ACTIVE_RETURN_STATUSES.has(r.status)) activeReturnOrderIds.add(r.order_id);
      }
      for (const item of itemsRes.rows) {
        const list = itemsByOrder.get(item.order_id) ?? [];
        list.push(item);
        itemsByOrder.set(item.order_id, list);
      }
      for (const n of notifRes.rows) {
        if (!n.link_path) continue;
        const list = notifsByPath.get(n.link_path) ?? [];
        list.push(n);
        notifsByPath.set(n.link_path, list);
      }
      for (const rv of revRes.rows) {
        const list = reviewsByOrder.get(rv.order_id) ?? [];
        list.push(rv.product_id);
        reviewsByOrder.set(rv.order_id, list);
      }
      for (const cm of courierRes.rows) {
        courierMetaMap.set(`${cm.courier_name.toLowerCase()}::${cm.tier_name.toLowerCase()}`, cm);
      }
    }

    const mappedAll = ordersRes.rows.map((o) => {
      const bucket = orderBucket(o.status, activeReturnOrderIds.has(o.id));
      const orderItems = itemsByOrder.get(o.id) ?? [];
      const notifRows = notifsByPath.get(`/orders/${o.order_token}`) ?? [];
      const { events, stepTimestamps } = buildTimelineAndSteps(o, notifRows);
      const cancelWin = computeCancelWindow(o);
      const meta = courierMetaMap.get(
        `${o.courier_name_snapshot.toLowerCase()}::${o.courier_tier_snapshot.toLowerCase()}`
      );
      const latestEv = events[0] ?? null;
      const primaryRow = orderItems[0] ?? null;
      const secondaryRow = orderItems[1] ?? null;
      const itemCount = orderItems.reduce((s, i) => s + i.quantity, 0);

      return {
        orderId: o.id,
        orderToken: o.order_token,
        lookupCode: o.lookup_code,
        orderCode: o.lookup_code,
        status: o.status,
        statusLabel: formatCustomerOrderStatusLabel(o.status),
        paymentStatus: o.payment_status,
        paymentMethod: o.payment_method ?? derivePaymentMethodFromChannel(o.payment_channel as PaymentChannel) ?? null,
        paymentChannel: o.payment_channel,
        paymentLabel: formatPaymentLabel(o.payment_channel),
        bucket,
        courierName: o.courier_name_snapshot,
        courierTier: o.courier_tier_snapshot,
        awbTrackingNumber: o.awb_tracking_number,
        awbCode: o.awb_tracking_number,
        estDeliveryLabel: formatEtaRange(o, meta),
        paymentExpiresAt: o.payment_expires_at.toISOString(),
        cancelAllowed: cancelWin.cancelAllowed,
        cancelReasonDisabled: cancelWin.cancelReasonDisabled,
        customerNotes: o.customer_notes ?? o.order_notes ?? null,
        orderNotes: o.order_notes ?? null,
        cancelReason: o.cancel_reason ?? null,
        restoredToCartAt: o.restored_to_cart_at ? o.restored_to_cart_at.toISOString() : null,
        totalPaymentIdr: Number(o.total_payment_idr),
        totalIdr: Number(o.total_payment_idr),
        itemCount,
        secondaryItemThumb: secondaryRow?.first_image ?? null,
        primaryItem: primaryRow
          ? {
              productId: primaryRow.product_id,
              title: primaryRow.product_name_snapshot,
              brand: primaryRow.brand_snapshot,
              image: primaryRow.first_image ?? null,
              sizeEu: Number(primaryRow.size_eu_snapshot),
              qty: primaryRow.quantity,
              slug: primaryRow.seo_slug ?? null,
              productPath: buildProductPathSafe(primaryRow),
            }
          : null,
        items: orderItems.map((i) => ({
          id: i.id,
          productId: i.product_id,
          variantId: i.variant_id,
          productName: i.product_name_snapshot,
          brand: i.brand_snapshot,
          colorway: i.colorway_snapshot,
          sizeEu: Number(i.size_eu_snapshot),
          unitPriceIdr: Number(i.unit_price_idr),
          compareAtPriceIdr:
            i.compare_at_price_idr !== null && i.compare_at_price_idr !== undefined
              ? Number(i.compare_at_price_idr)
              : null,
          quantity: i.quantity,
          itemNote: i.item_note,
          image: i.first_image ?? null,
          productPath: buildProductPathSafe(i),
        })),
        latestTrackingEvent: latestEv
          ? { title: latestEv.title, detail: latestEv.detail, at: latestEv.at }
          : null,
        reviewedProductIds: reviewsByOrder.get(o.id) ?? [],
        stepTimestamps,
        timeline: events,
        paidAt: o.paid_at ? o.paid_at.toISOString() : null,
        deliveredAt: o.delivered_at ? o.delivered_at.toISOString() : null,
        cancelledAt: stepTimestamps.cancelled,
        refundedAt: stepTimestamps.refunded,
        createdAt: o.created_at.toISOString(),
        updatedAt: o.updated_at.toISOString(),
      };
    });

    const tabCounts = {
      all: mappedAll.length,
      ongoing: mappedAll.filter((o) => o.bucket === "ongoing").length,
      awaiting_payment: mappedAll.filter((o) => o.bucket === "awaiting_payment").length,
      completed: mappedAll.filter((o) => o.bucket === "completed").length,
      cancelled: mappedAll.filter((o) => o.bucket === "cancelled").length,
    };

    const normalizedTab = q.tab === "succeed" ? "completed" : q.tab;
    const filtered = mappedAll.filter((o) => normalizedTab === "all" || o.bucket === normalizedTab);

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / q.pageSize));
    const safePage = Math.min(q.page, totalPages);
    const start = (safePage - 1) * q.pageSize;
    const formatted = filtered.slice(start, start + q.pageSize);

    return {
      orders: formatted,
      total,
      page: safePage,
      pageSize: q.pageSize,
      totalPages,
      tabCounts,
      pagination: {
        page: safePage,
        pageSize: q.pageSize,
        total,
        totalPages,
      },
    };
  });

  // FR-10 + v1.9.0 W2: Strict owner-only order detail (:orderToken accepts orderToken or lookupCode)
  app.get<{ Params: { orderToken: string } }>("/api/store/orders/:orderToken", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const orderRef = req.params.orderToken.trim();
    const res = await deps.pool.query<OrderRow>(
      `SELECT * FROM commerce.orders
       WHERE (order_token = $1 OR UPPER(lookup_code) = UPPER($1)) AND user_id = $2
       LIMIT 1`,
      [orderRef, user.id]
    );
    const order = res.rows[0];
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    const [itemsRes, returnsRes, notifRes, revRes, courierRes] = await Promise.all([
      deps.pool.query<OrderItemRow>(
        `SELECT oi.*, p.images_json->>0 AS first_image, p.compare_at_price_idr,
                p.seo_slug, p.public_id_a, p.public_id_b
         FROM commerce.order_items oi
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE oi.order_id = $1
         ORDER BY oi.id ASC`,
        [order.id]
      ),
      deps.pool.query<ReturnRow>(
        `SELECT id, request_code, order_id, order_item_id, request_type, requested_variant_id,
                reason, proof_photos_json, status, customer_return_awb, replacement_awb, created_at, updated_at
         FROM commerce.return_exchange_requests
         WHERE order_id = $1
         ORDER BY created_at DESC`,
        [order.id]
      ),
      deps.pool.query<OrderNotifRow>(
        `SELECT event_type, title, body, link_path, created_at
         FROM commerce.notifications
         WHERE recipient_type = 'customer'
           AND recipient_id = $1
           AND link_path = $2
           AND event_type IN ('ORDER_SHIPPED','ORDER_DELIVERED','ORDER_CANCELLED','ORDER_STATUS_UPDATED')
         ORDER BY created_at DESC`,
        [user.id, `/orders/${order.order_token}`]
      ),
      deps.pool.query<{ product_id: string }>(
        "SELECT product_id FROM commerce.reviews WHERE user_id = $1 AND order_id = $2",
        [user.id, order.id]
      ),
      deps.pool.query<CourierMetaRow>(
        `SELECT c.courier_name, t.tier_name, c.tracking_url_template, t.eta_min_days, t.eta_max_days
         FROM commerce.courier_service_tiers t
         JOIN commerce.couriers c ON c.id = t.courier_id
         WHERE LOWER(c.courier_name) = LOWER($1) AND LOWER(t.tier_name) = LOWER($2)
         LIMIT 1`,
        [order.courier_name_snapshot, order.courier_tier_snapshot]
      ),
    ]);

    const hasActiveReturn = returnsRes.rows.some((r) => ACTIVE_RETURN_STATUSES.has(r.status));
    const { shippingCoordinates, shippingAddress } = decryptShippingSnapshot(
      order.shipping_snapshot_enc,
      deps.env.PII_ENCRYPTION_KEY_HEX
    );
    const courierMeta = courierRes.rows[0];
    const trackingTemplate = order.tracking_url_template_snapshot ?? courierMeta?.tracking_url_template ?? null;
    const { events, stepTimestamps } = buildTimelineAndSteps(order, notifRes.rows);
    const cancelWin = computeCancelWindow(order);
    const estArrival = formatEtaRange(order, courierMeta);

    return {
      orderId: order.id,
      orderToken: order.order_token,
      lookupCode: order.lookup_code,
      orderCode: order.lookup_code,
      status: order.status,
      statusLabel: formatCustomerOrderStatusLabel(order.status),
      paymentStatus: order.payment_status,
      paymentMethod: order.payment_method ?? derivePaymentMethodFromChannel(order.payment_channel as PaymentChannel) ?? null,
      paymentChannel: order.payment_channel,
      paymentLabel: formatPaymentLabel(order.payment_channel),
      paymentReferenceCode: order.payment_reference_code,
      paymentExpiresAt: order.payment_expires_at.toISOString(),
      cancelAllowed: cancelWin.cancelAllowed,
      cancelReasonDisabled: cancelWin.cancelReasonDisabled,
      bucket: orderBucket(order.status, hasActiveReturn),
      pricing: {
        merchandiseSubtotalIdr: Number(order.merchandise_subtotal_idr),
        subtotalIdr: Number(order.merchandise_subtotal_idr),
        couponCode: order.coupon_code_snapshot,
        discountAmountIdr: Number(order.discount_amount_idr),
        couponDiscountIdr: Number(order.discount_amount_idr),
        netMerchandiseIdr: Number(order.net_merchandise_idr),
        shippingFeeIdr: Number(order.shipping_fee_idr),
        serviceChargeType: order.service_charge_type_snapshot,
        serviceChargeValue: order.service_charge_value_snapshot,
        serviceChargeAmountIdr: Number(order.service_charge_amount_idr),
        taxMode: order.tax_mode_snapshot,
        taxRatePercent: Number(order.tax_rate_percent_snapshot),
        taxAmountIdr: Number(order.tax_amount_idr),
        totalPaymentIdr: Number(order.total_payment_idr),
        totalPaidIdr: Number(order.total_payment_idr),
      },
      courier: {
        name: order.courier_name_snapshot,
        tier: order.courier_tier_snapshot,
        awbTrackingNumber: order.awb_tracking_number,
        awbCode: order.awb_tracking_number,
        trackingUrlTemplate: trackingTemplate,
        trackingUrl: buildSafeTrackingUrl(trackingTemplate, order.awb_tracking_number),
        estArrival,
      },
      shippingProvince: order.shipping_province,
      shippingCoordinates,
      shippingAddress,
      customerNotes: order.customer_notes ?? order.order_notes ?? null,
      orderNotes: order.order_notes ?? null,
      cancelReason: order.cancel_reason,
      restoredToCartAt: order.restored_to_cart_at ? order.restored_to_cart_at.toISOString() : null,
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
        image: i.first_image ?? null,
        slug: i.seo_slug ?? null,
        productPath: buildProductPathSafe(i),
      })),
      returns: returnsRes.rows.map((r) => ({
        id: r.id,
        requestCode: r.request_code,
        orderItemId: r.order_item_id,
        requestType: r.request_type,
        requestedVariantId: r.requested_variant_id,
        reason: r.reason,
        proofPhotos: Array.isArray(r.proof_photos_json) ? r.proof_photos_json : [],
        status: r.status,
        customerReturnAwb: r.customer_return_awb,
        replacementAwb: r.replacement_awb,
        createdAt: r.created_at.toISOString(),
      })),
      reviewedProductIds: revRes.rows.map((rv) => rv.product_id),
      stepTimestamps,
      timeline: events,
      paidAt: order.paid_at ? order.paid_at.toISOString() : null,
      deliveredAt: order.delivered_at ? order.delivered_at.toISOString() : null,
      cancelledAt: stepTimestamps.cancelled,
      refundedAt: stepTimestamps.refunded,
      createdAt: order.created_at.toISOString(),
      updatedAt: order.updated_at.toISOString(),
    };
  });

  // v1.9.0 W2: Safe owner-only printable HTML invoice download (nosniff, attachment, zero PII leaks)
  app.get<{ Params: { orderToken: string } }>(
    "/api/store/orders/:orderToken/invoice",
    async (req, reply) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const orderRef = req.params.orderToken.trim();
      const res = await deps.pool.query<OrderRow>(
        `SELECT * FROM commerce.orders
         WHERE (order_token = $1 OR UPPER(lookup_code) = UPPER($1)) AND user_id = $2
         LIMIT 1`,
        [orderRef, user.id]
      );
      const order = res.rows[0];
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      const itemsRes = await deps.pool.query<OrderItemRow>(
        "SELECT * FROM commerce.order_items WHERE order_id = $1 ORDER BY id ASC",
        [order.id]
      );
      const { shippingAddress } = decryptShippingSnapshot(
        order.shipping_snapshot_enc,
        deps.env.PII_ENCRYPTION_KEY_HEX
      );
      const destinationSummary = [
        shippingAddress?.name,
        shippingAddress?.city,
        order.shipping_province,
        shippingAddress?.postalCode,
      ]
        .filter(Boolean)
        .join(" · ");

      const html = buildPrintableHtmlReport({
        title: `Alpha Universal Sneakers — Invoice ${order.lookup_code}`,
        subtitle: `Customer Order Receipt · Status: ${formatCustomerOrderStatusLabel(order.status)}`,
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Order Code", value: order.lookup_code },
          { label: "Order Date (WIB)", value: formatDateWib(order.created_at, true) },
          { label: "Payment Method", value: `${formatPaymentLabel(order.payment_channel)} (${order.payment_status.toUpperCase()})` },
          { label: "Courier / AWB", value: `${order.courier_name_snapshot} ${order.courier_tier_snapshot} · ${order.awb_tracking_number ?? "Pending AWB"}` },
          { label: "Destination", value: destinationSummary || order.shipping_province },
          { label: "Subtotal", value: formatIdr(Number(order.merchandise_subtotal_idr)) },
          { label: "Discount", value: Number(order.discount_amount_idr) > 0 ? `-${formatIdr(Number(order.discount_amount_idr))}${order.coupon_code_snapshot ? ` (${order.coupon_code_snapshot})` : ""}` : "Rp 0" },
          { label: "Shipping Fee", value: formatIdr(Number(order.shipping_fee_idr)) },
          { label: "Service Charge", value: formatIdr(Number(order.service_charge_amount_idr)) },
          { label: `Tax (${Number(order.tax_rate_percent_snapshot)}%)`, value: formatIdr(Number(order.tax_amount_idr)) },
          { label: "Total Paid", value: formatIdr(Number(order.total_payment_idr)) },
        ],
        headers: ["Product", "Brand", "Color", "EU Size", "Qty", "Unit Price", "Line Total"],
        rows: itemsRes.rows.map((i) => [
          i.product_name_snapshot,
          i.brand_snapshot,
          i.colorway_snapshot,
          `EU ${Number(i.size_eu_snapshot)}`,
          i.quantity,
          formatIdr(Number(i.unit_price_idr)),
          formatIdr(Number(i.unit_price_idr) * i.quantity),
        ]),
        footerNote:
          "Alpha Universal Sneakers · Customer copy omits email, phone, and street address for your privacy.",
      });

      const safeFilenameCode = order.lookup_code.replace(/[^A-Z0-9-]/gi, "");
      return reply
        .header("Content-Type", "text/html; charset=utf-8")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Disposition", `attachment; filename="AUS-Invoice-${safeFilenameCode}.html"`)
        .header("Cache-Control", "private, no-store")
        .header(
          "Content-Security-Policy",
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
        )
        .send(html);
    }
  );

  // FR-10 / v1.4.0 W1 (#3): Manual cancel strictly while unpaid —
  // atomically cancels order and releases reserved stock/coupon WITHOUT restoring items into cart.
  // Legacy commerce.orders.restored_to_cart_at column remains untouched (expand-and-contract).
  app.post<{ Params: { orderToken: string } }>(
    "/api/store/orders/:orderToken/cancel",
    async (req) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const parsed = CancelOrderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid cancel payload");
      }

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const ordRes = await client.query<OrderRow>(
          `SELECT * FROM commerce.orders
           WHERE (order_token = $1 OR UPPER(lookup_code) = UPPER($1)) AND user_id = $2
           LIMIT 1 FOR UPDATE`,
          [req.params.orderToken.trim(), user.id]
        );
        const order = ordRes.rows[0];
        if (!order) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        if (order.status !== "pending_payment" || order.payment_status !== "unpaid") {
          throw new AppError(
            409,
            "ORDER_NOT_CANCELLABLE",
            "Only unpaid orders awaiting payment can be cancelled directly"
          );
        }
        // Locked decision 2A: customer cancel strictly allowed before payment_expires_at
        if (order.payment_expires_at && order.payment_expires_at.getTime() <= Date.now()) {
          throw new AppError(
            422,
            "PAYMENT_WINDOW_EXPIRED",
            "The payment window for this order has expired and it can no longer be cancelled manually"
          );
        }

        const reason = parsed.data.reason || "Cancelled by customer before payment";
        const updRes = await client.query<{ updated_at: Date }>(
          `UPDATE commerce.orders
           SET status = 'cancelled',
               payment_status = 'expired',
               cancel_reason = $2,
               updated_at = NOW()
           WHERE id = $1 AND status = 'pending_payment' AND payment_status = 'unpaid'
           RETURNING updated_at`,
          [order.id, reason]
        );
        if (!updRes.rows[0]) {
          throw new AppError(409, "ORDER_NOT_CANCELLABLE", "Order was already cancelled");
        }

        await restoreUnpaidOrderResources(client, order.id, order.coupon_id);

        await client.query(
          `INSERT INTO ops.audit_logs (
             id, actor_id, actor_role, event_type, target_type, target_id, before_json, after_json, ip_summary, reason
           ) VALUES ($1,$2,'system','ORDER_CANCELLED_BY_CUSTOMER','order',$3,$4::jsonb,$5::jsonb,$6,$7)`,
          [
            `aud_${generateNonSequentialId(16)}`,
            user.id,
            order.id,
            JSON.stringify({ status: "pending_payment", paymentStatus: "unpaid" }),
            JSON.stringify({
              status: "cancelled",
              paymentStatus: "expired",
            }),
            summarizeIp(req.ip),
            reason,
          ]
        );
        await client.query("COMMIT");

        return {
          orderId: order.id,
          orderToken: order.order_token,
          lookupCode: order.lookup_code,
          status: "cancelled",
          paymentStatus: "expired",
          cancelledAt: updRes.rows[0].updated_at.toISOString(),
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // FR-12: Verified-buyer-only 5-star review + atomic aggregate rating update
  app.post(
    "/api/store/reviews",
    { bodyLimit: PHOTO_UPLOAD_BODY_LIMIT },
    async (req, reply) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const parsed = ReviewCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          422,
          "VALIDATION_ERROR",
          parsed.error.issues[0]?.message ?? "Invalid review payload"
        );
      }
      const data = parsed.data;

      // Verify ownership + delivered status + product included in order
      const eligibility = await deps.pool.query<{ order_id: string }>(
        `SELECT o.id AS order_id
         FROM commerce.orders o
         JOIN commerce.order_items oi ON oi.order_id = o.id
         WHERE o.id = $1 AND o.user_id = $2 AND o.status = 'delivered' AND oi.product_id = $3
         LIMIT 1`,
        [data.orderId, user.id, data.productId]
      );
      if (!eligibility.rows[0]) {
        throw new AppError(
          403,
          "VERIFIED_PURCHASE_REQUIRED",
          "Only customers with a delivered order containing this product can submit a review"
        );
      }

      const photoKeys = await saveProofImages(deps.storage, data.photos, "reviews");
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const reviewId = `rev_${generateNonSequentialId(16)}`;
        const insertRes = await client.query<{
          id: string;
          rating: number;
          comment: string;
          created_at: Date;
        }>(
          `INSERT INTO commerce.reviews (id, order_id, product_id, user_id, rating, comment, photos_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
           RETURNING id, rating, comment, created_at`,
          [
            reviewId,
            data.orderId,
            data.productId,
            user.id,
            data.rating,
            data.comment,
            JSON.stringify(photoKeys),
          ]
        );

        const prodRes = await client.query<{ rating_avg: string; rating_count: number }>(
          "SELECT rating_avg, rating_count FROM commerce.products WHERE id = $1 FOR UPDATE",
          [data.productId]
        );
        const prevCount = prodRes.rows[0]?.rating_count ?? 0;
        const prevAvg = Number(prodRes.rows[0]?.rating_avg ?? 0);
        const nextCount = prevCount + 1;
        const nextAvg = Math.round(((prevAvg * prevCount + data.rating) / nextCount) * 10) / 10;
        await client.query(
          `UPDATE commerce.products
           SET rating_avg = $2::numeric, rating_count = $3, updated_at = NOW()
           WHERE id = $1`,
          [data.productId, nextAvg.toFixed(1), nextCount]
        );

        await client.query("COMMIT");
        const row = insertRes.rows[0]!;
        return reply.status(201).send({
          id: row.id,
          orderId: data.orderId,
          productId: data.productId,
          rating: row.rating,
          comment: row.comment,
          photos: photoKeys,
          verified: true,
          createdAt: row.created_at.toISOString(),
        });
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        await Promise.allSettled(photoKeys.map((k) => deps.storage.deleteFile(k)));
        if ((err as { code?: string }).code === "23505") {
          throw new AppError(
            409,
            "REVIEW_ALREADY_EXISTS",
            "You have already reviewed this product for this order"
          );
        }
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // FR-13: Customer return/exchange list (strictly own requests)
  app.get("/api/store/returns", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<ReturnRow & { lookup_code: string; order_token: string }>(
      `SELECT r.*, o.lookup_code, o.order_token
       FROM commerce.return_exchange_requests r
       JOIN commerce.orders o ON o.id = r.order_id
       WHERE r.user_id = $1
       ORDER BY r.created_at DESC`,
      [user.id]
    );
    return {
      returns: res.rows.map((r) => ({
        id: r.id,
        requestCode: r.request_code,
        orderId: r.order_id,
        orderToken: r.order_token,
        orderLookupCode: r.lookup_code,
        orderItemId: r.order_item_id,
        requestType: r.request_type,
        requestedVariantId: r.requested_variant_id,
        reason: r.reason,
        proofPhotos: Array.isArray(r.proof_photos_json) ? r.proof_photos_json : [],
        status: r.status,
        createdAt: r.created_at.toISOString(),
      })),
    };
  });

  // FR-13: 7-day return/refund & size exchange submission with magic-byte upload validation
  app.post(
    "/api/store/returns",
    { bodyLimit: PHOTO_UPLOAD_BODY_LIMIT },
    async (req, reply) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const parsed = ReturnCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          422,
          "VALIDATION_ERROR",
          parsed.error.issues[0]?.message ?? "Invalid return/exchange request"
        );
      }
      const data = parsed.data;

      const ownership = await deps.pool.query<{
        order_status: string;
        delivered_at: Date | null;
        product_id: string;
      }>(
        `SELECT o.status AS order_status, o.delivered_at, oi.product_id
         FROM commerce.orders o
         JOIN commerce.order_items oi ON oi.order_id = o.id
         WHERE o.id = $1 AND o.user_id = $2 AND oi.id = $3
         LIMIT 1`,
        [data.orderId, user.id, data.orderItemId]
      );
      const match = ownership.rows[0];
      if (!match) {
        throw new AppError(404, "ORDER_ITEM_NOT_FOUND", "Order item not found");
      }
      if (match.order_status !== "delivered" || !match.delivered_at) {
        throw new AppError(
          422,
          "ORDER_NOT_DELIVERED",
          "Returns and exchanges are only eligible for delivered orders"
        );
      }
      if (Date.now() - match.delivered_at.getTime() > RETURN_WINDOW_MS) {
        throw new AppError(
          422,
          "RETURN_WINDOW_EXPIRED",
          "The 7-day return and size-exchange window from delivery has closed"
        );
      }

      if (data.requestType === "size_exchange") {
        if (!data.requestedVariantId) {
          throw new AppError(
            422,
            "REQUESTED_VARIANT_REQUIRED",
            "Select a replacement EU shoe size variant for size exchange"
          );
        }
        const varRes = await deps.pool.query<{ id: string }>(
          "SELECT id FROM commerce.product_variants WHERE id = $1 AND product_id = $2 AND is_active = TRUE LIMIT 1",
          [data.requestedVariantId, match.product_id]
        );
        if (!varRes.rows[0]) {
          throw new AppError(
            422,
            "INVALID_EXCHANGE_VARIANT",
            "Replacement variant must belong to the same shoe product"
          );
        }
      }

      const activeDup = await deps.pool.query<{ id: string }>(
        `SELECT id FROM commerce.return_exchange_requests
         WHERE order_item_id = $1 AND status <> 'rejected'
         LIMIT 1`,
        [data.orderItemId]
      );
      if (activeDup.rows[0]) {
        throw new AppError(
          409,
          "RETURN_ALREADY_EXISTS",
          "An active return or exchange request already exists for this order item"
        );
      }

      const proofKeys = await saveProofImages(deps.storage, data.proofPhotos, "returns");
      const id = `ret_${generateNonSequentialId(16)}`;
      const requestCode = generateLookupCode("RET", 6);

      try {
        const inserted = await deps.pool.query<ReturnRow>(
          `INSERT INTO commerce.return_exchange_requests (
             id, request_code, order_id, order_item_id, user_id,
             request_type, requested_variant_id, reason, proof_photos_json, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'requested')
           RETURNING *`,
          [
            id,
            requestCode,
            data.orderId,
            data.orderItemId,
            user.id,
            data.requestType,
            data.requestType === "size_exchange" ? data.requestedVariantId ?? null : null,
            data.reason,
            JSON.stringify(proofKeys),
          ]
        );
        const row = inserted.rows[0]!;
        return reply.status(201).send({
          id: row.id,
          requestCode: row.request_code,
          orderId: row.order_id,
          orderItemId: row.order_item_id,
          requestType: row.request_type,
          requestedVariantId: row.requested_variant_id,
          reason: row.reason,
          proofPhotos: proofKeys,
          status: row.status,
          createdAt: row.created_at.toISOString(),
        });
      } catch (err) {
        await Promise.allSettled(proofKeys.map((k) => deps.storage.deleteFile(k)));
        throw err;
      }
    }
  );
}
