import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { NonSequentialIdSchema, PaymentChannelSchema } from "@aus/shared/contracts/common";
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

const MAX_CART_QTY = 10;

const OrdersQuerySchema = z.object({
  tab: z.enum(["all", "ongoing", "succeed", "cancelled"]).default("all"),
  paymentChannel: PaymentChannelSchema.optional(),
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

function orderBucket(
  status: OrderRow["status"],
  hasActiveReturn: boolean
): "ongoing" | "succeed" | "cancelled" {
  if (status === "cancelled" || status === "refunded") return "cancelled";
  if (status === "delivered" && !hasActiveReturn) return "succeed";
  return "ongoing";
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

function buildTimeline(order: OrderRow) {
  const events: Array<{ label: string; detail: string; at: string; done: boolean }> = [
    {
      label: "Order Placed",
      detail: `Order ${order.lookup_code} created`,
      at: order.created_at.toISOString(),
      done: true,
    },
  ];
  if (order.paid_at) {
    events.push({
      label: "Paid",
      detail: `Payment confirmed via ${order.payment_channel.toUpperCase()}`,
      at: order.paid_at.toISOString(),
      done: true,
    });
  }
  if (order.status === "packing" || order.status === "shipped" || order.status === "delivered") {
    events.push({
      label: "Packing",
      detail: `Preparing shipment with ${order.courier_name_snapshot} ${order.courier_tier_snapshot}`,
      at: order.updated_at.toISOString(),
      done: true,
    });
  }
  if (order.status === "shipped" || order.status === "delivered") {
    events.push({
      label: "Shipped",
      detail: order.awb_tracking_number
        ? `${order.courier_name_snapshot} AWB ${order.awb_tracking_number}`
        : `Dispatched via ${order.courier_name_snapshot}`,
      at: order.updated_at.toISOString(),
      done: true,
    });
  }
  if (order.status === "delivered" && order.delivered_at) {
    events.push({
      label: "Delivered",
      detail: "Package delivered — 7-day return & verified review unlocked",
      at: order.delivered_at.toISOString(),
      done: true,
    });
  }
  if (order.status === "cancelled" || order.status === "refunded") {
    events.push({
      label: order.status === "refunded" ? "Refunded" : "Cancelled",
      detail: order.cancel_reason ?? "Order closed",
      at: order.updated_at.toISOString(),
      done: true,
    });
  }
  return events;
}

function decodeBase64Strict(raw: string): Buffer {
  const cleaned = raw.replace(/^data:[^;]+;base64,/, "").trim();
  if (cleaned.length === 0) {
    throw new AppError(422, "EMPTY_FILE", "Uploaded image data is empty");
  }
  return Buffer.from(cleaned, "base64");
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
      const stored = await storage.saveImage({
        buffer: decodeBase64Strict(photo.dataBase64),
        originalFilename: photo.filename,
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
    }
    if (q.q && q.q.length > 0) {
      params.push(escapeLike(q.q));
      const idx = params.length;
      conds.push(
        `(o.lookup_code ILIKE '%' || $${idx} || '%' ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM commerce.order_items oi_q
            WHERE oi_q.order_id = o.id
              AND oi_q.product_name_snapshot ILIKE '%' || $${idx} || '%' ESCAPE '\\'
          ))`
      );
    }
    if (q.dateFrom && !Number.isNaN(Date.parse(q.dateFrom))) {
      params.push(new Date(q.dateFrom).toISOString());
      conds.push(`o.created_at >= $${params.length}`);
    }
    if (q.dateTo && !Number.isNaN(Date.parse(q.dateTo))) {
      params.push(new Date(q.dateTo).toISOString());
      conds.push(`o.created_at <= $${params.length}`);
    }

    const ordersRes = await deps.pool.query<OrderRow>(
      `SELECT o.* FROM commerce.orders o
       WHERE ${conds.join(" AND ")}
       ORDER BY o.created_at DESC`,
      params
    );

    const orderIds = ordersRes.rows.map((o) => o.id);
    const activeReturnOrderIds = new Set<string>();
    const itemsByOrder = new Map<string, OrderItemRow[]>();

    if (orderIds.length > 0) {
      const [retRes, itemsRes] = await Promise.all([
        deps.pool.query<{ order_id: string; status: string }>(
          "SELECT order_id, status FROM commerce.return_exchange_requests WHERE order_id = ANY($1::text[])",
          [orderIds]
        ),
        deps.pool.query<OrderItemRow>(
          `SELECT oi.*, p.images_json->>0 AS first_image, p.compare_at_price_idr
           FROM commerce.order_items oi
           LEFT JOIN commerce.products p ON p.id = oi.product_id
           WHERE oi.order_id = ANY($1::text[])
           ORDER BY oi.id ASC`,
          [orderIds]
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
    }

    const filtered = ordersRes.rows
      .map((o) => {
        const bucket = orderBucket(o.status, activeReturnOrderIds.has(o.id));
        return {
          orderId: o.id,
          orderToken: o.order_token,
          lookupCode: o.lookup_code,
          status: o.status,
          paymentStatus: o.payment_status,
          paymentMethod: o.payment_method ?? null,
          paymentChannel: o.payment_channel,
          bucket,
          courierName: o.courier_name_snapshot,
          courierTier: o.courier_tier_snapshot,
          awbTrackingNumber: o.awb_tracking_number,
          orderNotes: o.order_notes ?? null,
          cancelReason: o.cancel_reason ?? null,
          restoredToCartAt: o.restored_to_cart_at ? o.restored_to_cart_at.toISOString() : null,
          totalPaymentIdr: Number(o.total_payment_idr),
          itemCount: (itemsByOrder.get(o.id) ?? []).reduce((s, i) => s + i.quantity, 0),
          items: (itemsByOrder.get(o.id) ?? []).map((i) => ({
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
          })),
          timeline: buildTimeline(o),
          paidAt: o.paid_at ? o.paid_at.toISOString() : null,
          deliveredAt: o.delivered_at ? o.delivered_at.toISOString() : null,
          createdAt: o.created_at.toISOString(),
        };
      })
      .filter((o) => q.tab === "all" || o.bucket === q.tab);

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / q.pageSize));
    const safePage = Math.min(q.page, totalPages);
    const start = (safePage - 1) * q.pageSize;
    const formatted = filtered.slice(start, start + q.pageSize);

    return {
      orders: formatted,
      pagination: {
        page: safePage,
        pageSize: q.pageSize,
        total,
        totalPages,
      },
    };
  });

  // FR-10: Strict owner-only order detail / receipt / tracking (:orderToken Anti-IDOR)
  app.get<{ Params: { orderToken: string } }>("/api/store/orders/:orderToken", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<OrderRow>(
      "SELECT * FROM commerce.orders WHERE order_token = $1 AND user_id = $2 LIMIT 1",
      [req.params.orderToken, user.id]
    );
    const order = res.rows[0];
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    const [itemsRes, returnsRes] = await Promise.all([
      deps.pool.query<OrderItemRow>(
        `SELECT oi.*, p.images_json->>0 AS first_image, p.compare_at_price_idr
         FROM commerce.order_items oi
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE oi.order_id = $1
         ORDER BY oi.id ASC`,
        [order.id]
      ),
      deps.pool.query<ReturnRow>(
        "SELECT * FROM commerce.return_exchange_requests WHERE order_id = $1 ORDER BY created_at DESC",
        [order.id]
      ),
    ]);

    const hasActiveReturn = returnsRes.rows.some((r) => ACTIVE_RETURN_STATUSES.has(r.status));
    const { shippingCoordinates, shippingAddress } = decryptShippingSnapshot(
      order.shipping_snapshot_enc,
      deps.env.PII_ENCRYPTION_KEY_HEX
    );

    return {
      orderId: order.id,
      orderToken: order.order_token,
      lookupCode: order.lookup_code,
      status: order.status,
      paymentStatus: order.payment_status,
      paymentMethod: order.payment_method ?? null,
      paymentChannel: order.payment_channel,
      paymentReferenceCode: order.payment_reference_code,
      paymentExpiresAt: order.payment_expires_at.toISOString(),
      bucket: orderBucket(order.status, hasActiveReturn),
      pricing: {
        merchandiseSubtotalIdr: Number(order.merchandise_subtotal_idr),
        couponCode: order.coupon_code_snapshot,
        discountAmountIdr: Number(order.discount_amount_idr),
        netMerchandiseIdr: Number(order.net_merchandise_idr),
        shippingFeeIdr: Number(order.shipping_fee_idr),
        serviceChargeType: order.service_charge_type_snapshot,
        serviceChargeValue: order.service_charge_value_snapshot,
        serviceChargeAmountIdr: Number(order.service_charge_amount_idr),
        taxMode: order.tax_mode_snapshot,
        taxRatePercent: Number(order.tax_rate_percent_snapshot),
        taxAmountIdr: Number(order.tax_amount_idr),
        totalPaymentIdr: Number(order.total_payment_idr),
      },
      courier: {
        name: order.courier_name_snapshot,
        tier: order.courier_tier_snapshot,
        awbTrackingNumber: order.awb_tracking_number,
        trackingUrlTemplate: order.tracking_url_template_snapshot,
      },
      shippingProvince: order.shipping_province,
      shippingCoordinates,
      shippingAddress,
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
      timeline: buildTimeline(order),
      paidAt: order.paid_at ? order.paid_at.toISOString() : null,
      deliveredAt: order.delivered_at ? order.delivered_at.toISOString() : null,
      createdAt: order.created_at.toISOString(),
    };
  });

  // FR-10 / Wave 4 (#40, CONC-120-05): Manual cancel strictly while unpaid —
  // atomically restores stock, coupon, and cart items exactly once via FOR UPDATE + restored_to_cart_at guard.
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
          "SELECT * FROM commerce.orders WHERE order_token = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
          [req.params.orderToken, user.id]
        );
        const order = ordRes.rows[0];
        if (!order) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
        }
        if (
          order.status !== "pending_payment" ||
          order.payment_status !== "unpaid" ||
          order.restored_to_cart_at !== null
        ) {
          throw new AppError(
            409,
            "ORDER_NOT_CANCELLABLE",
            "Only unpaid orders awaiting payment can be cancelled directly"
          );
        }

        await restoreUnpaidOrderResources(client, order.id, order.coupon_id);

        // Fetch order line items sorted by variant_id ASC for deadlock-free upsert into cart
        const orderItemsRes = await client.query<{
          product_id: string;
          variant_id: string;
          product_name_snapshot: string;
          quantity: number;
          item_note: string;
        }>(
          `SELECT product_id, variant_id, product_name_snapshot, quantity, item_note
           FROM commerce.order_items
           WHERE order_id = $1
           ORDER BY variant_id ASC`,
          [order.id]
        );

        const adjustments: Array<{
          variantId: string;
          productName: string;
          requestedQty: number;
          restoredQty: number;
          reason: "out_of_stock" | "stock_clamped" | "max_cart_limit";
        }> = [];
        let restoredItemCount = 0;

        for (const item of orderItemsRes.rows) {
          const liveVarRes = await client.query<{
            stock_available: number;
            archived_at: Date | null;
          }>(
            `SELECT pv.stock_available, p.archived_at
             FROM commerce.product_variants pv
             JOIN commerce.products p ON p.id = pv.product_id
             WHERE pv.id = $1
             LIMIT 1`,
            [item.variant_id]
          );
          const liveVar = liveVarRes.rows[0];
          const liveStock = !liveVar || liveVar.archived_at !== null ? 0 : Math.max(0, liveVar.stock_available);

          if (liveStock <= 0) {
            adjustments.push({
              variantId: item.variant_id,
              productName: item.product_name_snapshot,
              requestedQty: item.quantity,
              restoredQty: 0,
              reason: "out_of_stock",
            });
            continue;
          }

          const existingCartRes = await client.query<{ id: string; quantity: number }>(
            "SELECT id, quantity FROM commerce.cart_items WHERE user_id = $1 AND variant_id = $2 LIMIT 1 FOR UPDATE",
            [user.id, item.variant_id]
          );
          const existingQty = existingCartRes.rows[0]?.quantity ?? 0;
          const targetTotal = Math.min(existingQty + item.quantity, liveStock, MAX_CART_QTY);
          const addedQty = Math.max(0, targetTotal - existingQty);

          if (targetTotal > 0 && addedQty > 0) {
            const cartItemId = existingCartRes.rows[0]?.id ?? `crt_${generateNonSequentialId(16)}`;
            await client.query(
              `INSERT INTO commerce.cart_items (id, user_id, variant_id, quantity, item_note, updated_at)
               VALUES ($1,$2,$3,$4,$5,NOW())
               ON CONFLICT (user_id, variant_id) DO UPDATE SET
                 quantity = EXCLUDED.quantity,
                 item_note = CASE WHEN commerce.cart_items.item_note = '' THEN EXCLUDED.item_note ELSE commerce.cart_items.item_note END,
                 updated_at = NOW()`,
              [cartItemId, user.id, item.variant_id, targetTotal, item.item_note ?? ""]
            );
            restoredItemCount += addedQty;
          }

          if (addedQty < item.quantity) {
            adjustments.push({
              variantId: item.variant_id,
              productName: item.product_name_snapshot,
              requestedQty: item.quantity,
              restoredQty: addedQty,
              reason:
                existingQty + item.quantity > MAX_CART_QTY && MAX_CART_QTY <= liveStock
                  ? "max_cart_limit"
                  : liveStock <= 0
                    ? "out_of_stock"
                    : "stock_clamped",
            });
          }
        }

        // Restore carried order note to customer cart notes if none currently saved
        if (order.order_notes) {
          await client.query(
            `UPDATE auth_customer.users
             SET cart_notes = CASE WHEN COALESCE(cart_notes, '') = '' THEN $2 ELSE cart_notes END,
                 updated_at = NOW()
             WHERE id = $1`,
            [user.id, order.order_notes]
          );
        }

        const reason = parsed.data.reason || "Cancelled by customer before payment";
        const updRes = await client.query<{ restored_to_cart_at: Date }>(
          `UPDATE commerce.orders
           SET status = 'cancelled',
               payment_status = 'expired',
               cancel_reason = $2,
               restored_to_cart_at = NOW(),
               updated_at = NOW()
           WHERE id = $1 AND restored_to_cart_at IS NULL
           RETURNING restored_to_cart_at`,
          [order.id, reason]
        );
        if (!updRes.rows[0]) {
          throw new AppError(409, "ORDER_NOT_CANCELLABLE", "Order was already cancelled");
        }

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
              restoredItemCount,
              adjustmentsCount: adjustments.length,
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
          restoredToCart: {
            itemCount: restoredItemCount,
            restoredAt: updRes.rows[0].restored_to_cart_at.toISOString(),
            adjustments,
          },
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
          "SELECT id FROM commerce.product_variants WHERE id = $1 AND product_id = $2 LIMIT 1",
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
