import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { Redis } from "ioredis";
import { z } from "zod";
import {
  buildCouponTermsSummaryList,
  CheckoutSubmitSchema,
} from "@aus/shared/contracts/checkout";
import {
  CART_ITEM_NOTE_MAX_LENGTH,
  NonSequentialIdSchema,
  defaultChannelForPaymentMethod,
  derivePaymentMethodFromChannel,
  type PaymentChannel,
  type PaymentMethod,
} from "@aus/shared/contracts/common";
import { formatIdr } from "@aus/shared/utils/format";
import {
  AppError,
  buildProductPath,
  decryptPii,
  encryptPii,
  generateLookupCode,
  generateNonSequentialId,
  sha256Hex,
  summarizeIp,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IPaymentGatewayAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";

const MAX_CART_QTY = 10;
const PAYMENT_HOLD_MS = 30 * 60 * 1000;
const IDEMPOTENCY_TTL_SECONDS = 86_400;

const CartNotesSchema = z.object({
  notes: z.string().max(500).transform((s) => s.trim()),
});

const CartAddSchema = z.object({
  variantId: NonSequentialIdSchema,
  quantity: z.number().int().min(1).max(MAX_CART_QTY),
  itemNote: z.string().trim().max(CART_ITEM_NOTE_MAX_LENGTH).optional(),
});

const CartPatchSchema = z
  .object({
    quantity: z.number().int().min(1).max(MAX_CART_QTY).optional(),
    itemNote: z.string().trim().max(CART_ITEM_NOTE_MAX_LENGTH).optional(),
  })
  .refine((v) => v.quantity !== undefined || v.itemNote !== undefined, {
    message: "Provide quantity or itemNote to update",
  });

const WebhookPayloadSchema = z.object({
  orderToken: z.string().min(8).max(80),
  event: z.enum(["paid", "expired"]),
  amountIdr: z.number().int().nonnegative().optional(),
});

interface CartJoinRow {
  cart_item_id: string;
  variant_id: string;
  product_id: string;
  quantity: number;
  item_note: string;
  colorway: string;
  size_eu: string | number;
  price_idr: string | number;
  sale_price_idr: string | number | null;
  stock_available: number;
  is_active: boolean;
  product_name: string;
  brand: string;
  brand_origin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  activity_category?: string | null;
  seo_slug: string;
  public_id_a: string;
  public_id_b: string;
  sku_base_code: string;
  weight_grams: number;
  images_json: string[];
  compare_at_price_idr: number | null;
  archived_at: Date | null;
}

interface FlashSaleRow {
  id: string;
  discount_percent: number;
  target_product_ids_json: string[];
  items?: Array<{ product_id: string; promo_price_idr: number | null; discount_percent: number | null }>;
}

interface CouponRow {
  id: string;
  code: string;
  terms_summary: string;
  discount_type: "percentage" | "fixed_idr";
  discount_value: number;
  max_discount_idr: string | number | null;
  min_order_idr: string | number;
  min_buy_idr?: string | number | null;
  min_qty?: number | null;
  applicable_product_ids?: string[] | null;
  applicable_categories?: string[] | null;
  first_order_only?: boolean | null;
  max_uses_per_customer?: number | null;
  customer_note?: string | null;
  terms_json?: {
    firstOrderOnly?: boolean;
    perCustomerLimit?: number;
    customRules?: string;
  } | null;
  scope_origin: "local" | "imported" | null;
  scope_gender: "men" | "women" | "unisex" | "kids" | null;
  scope_brand: string | null;
  per_user_limit: number;
  global_usage_limit: number;
  global_used_count: number;
  starts_at: Date;
  expires_at: Date;
  is_active: boolean;
  is_draft?: boolean;
}

interface FeeConfigRow {
  tax_enabled: boolean;
  tax_rate_percent: string | number;
  tax_mode: "exclusive" | "inclusive";
  service_charge_enabled: boolean;
  service_charge_type: "flat_idr" | "percentage";
  service_charge_value: number;
  service_charge_label: string;
  service_charge_taxable: boolean;
}

interface OrderRow {
  id: string;
  order_token: string;
  lookup_code: string;
  user_id: string;
  status: "pending_payment" | "paid" | "packing" | "shipped" | "delivered" | "cancelled" | "refunded";
  payment_method: PaymentMethod | null;
  payment_channel: PaymentChannel;
  payment_status: "unpaid" | "paid" | "expired" | "refunded";
  payment_reference_code: string;
  payment_expires_at: Date;
  paid_at: Date | null;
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
  shipping_province: string;
  shipping_snapshot_enc: string;
  order_notes: string | null;
  restored_to_cart_at: Date | null;
  idempotency_key: string;
  created_at: Date;
}

interface AddressRow {
  id: string;
  label: string;
  recipient_name_enc: string;
  recipient_phone_enc: string;
  province: string;
  city: string;
  district: string;
  postal_code: string;
  street_address_enc: string;
  latitude_enc: string;
  longitude_enc: string;
}

interface CourierTierRow {
  tier_id: string;
  tier_name: string;
  pricing_mode: "flat_idr" | "per_kg_idr";
  base_rate_idr: string | number;
  eta_min_days: number;
  eta_max_days: number;
  courier_name: string;
  tracking_url_template: string | null;
}

interface PricedLineItem {
  productId: string;
  variantId: string;
  productName: string;
  brand: string;
  brandOrigin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  activityCategory?: string | null;
  colorway: string;
  sizeEu: number;
  weightGrams: number;
  unitPriceIdr: number;
  quantity: number;
  itemNote: string;
}

function rejectCouponStacking(rawBody: unknown): void {
  if (!rawBody || typeof rawBody !== "object") return;
  const obj = rawBody as Record<string, unknown>;
  if (Array.isArray(obj.couponCodes) && obj.couponCodes.length > 1) {
    throw new AppError(
      422,
      "COUPON_STACKING_NOT_ALLOWED",
      "Only one coupon may be applied per order"
    );
  }
  if (typeof obj.couponCode === "string" && /[,;\s]+/.test(obj.couponCode.trim())) {
    throw new AppError(
      422,
      "COUPON_STACKING_NOT_ALLOWED",
      "Only one coupon may be applied per order"
    );
  }
}

function parseSingleCouponCode(rawBody: unknown): string {
  rejectCouponStacking(rawBody);
  const obj = (rawBody ?? {}) as Record<string, unknown>;
  const raw =
    typeof obj.couponCode === "string"
      ? obj.couponCode
      : Array.isArray(obj.couponCodes) && typeof obj.couponCodes[0] === "string"
        ? obj.couponCodes[0]
        : "";
  const code = raw.trim().toUpperCase();
  if (code.length < 3 || code.length > 32 || !/^[A-Z0-9-]+$/.test(code)) {
    throw new AppError(422, "VALIDATION_ERROR", "Coupon code must be 3–32 alphanumeric characters");
  }
  return code;
}

function computeEffectiveUnitPrice(
  priceIdr: number,
  salePriceIdr: number | null,
  productId: string,
  activeFlashSales: FlashSaleRow[]
): number {
  let effective = salePriceIdr !== null ? Math.min(priceIdr, salePriceIdr) : priceIdr;
  for (const fs of activeFlashSales) {
    const item = fs.items?.find((it) => it.product_id === productId);
    if (item && item.promo_price_idr && item.promo_price_idr > 0) {
      if (item.promo_price_idr < effective) effective = item.promo_price_idr;
      continue;
    }
    if (Array.isArray(fs.target_product_ids_json) && fs.target_product_ids_json.includes(productId)) {
      const pct = item?.discount_percent ?? fs.discount_percent;
      const flashPrice = Math.round((priceIdr * (100 - pct)) / 100);
      if (flashPrice > 0 && flashPrice < effective) {
        effective = flashPrice;
      }
    }
  }
  return effective;
}

async function loadActiveFlashSales(db: Pool | PoolClient): Promise<FlashSaleRow[]> {
  const res = await db.query<FlashSaleRow>(
    `SELECT id, discount_percent, target_product_ids_json
     FROM commerce.flash_sales
     WHERE status = 'active'
       AND COALESCE(is_draft, FALSE) = FALSE
       AND paused_at IS NULL
       AND starts_at <= NOW()
       AND ends_at >= NOW()`
  );
  if (res.rows.length === 0) return [];
  const itemRes = await db.query<{
    flash_sale_id: string;
    product_id: string;
    promo_price_idr: string | null;
    discount_percent: number | null;
  }>(
    `SELECT flash_sale_id, product_id, promo_price_idr::text, discount_percent
     FROM commerce.flash_sale_items
     WHERE flash_sale_id = ANY($1::text[])`,
    [res.rows.map((r) => r.id)]
  );
  const byFs = new Map<string, Array<{ product_id: string; promo_price_idr: number | null; discount_percent: number | null }>>();
  for (const it of itemRes.rows) {
    const arr = byFs.get(it.flash_sale_id) ?? [];
    arr.push({
      product_id: it.product_id,
      promo_price_idr: it.promo_price_idr ? Number(it.promo_price_idr) : null,
      discount_percent: it.discount_percent,
    });
    byFs.set(it.flash_sale_id, arr);
  }
  return res.rows.map((r) => ({ ...r, items: byFs.get(r.id) ?? [] }));
}

async function loadActiveFeeConfig(db: Pool | PoolClient): Promise<FeeConfigRow> {
  const res = await db.query<FeeConfigRow>(
    "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config' LIMIT 1"
  );
  if (!res.rows[0]) {
    throw new AppError(500, "FEE_CONFIG_MISSING", "Active fee configuration is not initialized");
  }
  return res.rows[0];
}

function computeLockedPricing(
  lines: PricedLineItem[],
  discountAmountIdr: number,
  shippingFeeIdr: number,
  fee: FeeConfigRow
) {
  const merchandiseSubtotalIdr = lines.reduce(
    (sum, line) => sum + line.unitPriceIdr * line.quantity,
    0
  );
  const clampedDiscount = Math.max(0, Math.min(Math.round(discountAmountIdr), merchandiseSubtotalIdr));
  const netMerchandiseIdr = merchandiseSubtotalIdr - clampedDiscount;
  const safeShippingFee = Math.max(0, Math.round(shippingFeeIdr));

  const serviceChargeAmountIdr = fee.service_charge_enabled
    ? fee.service_charge_type === "flat_idr"
      ? fee.service_charge_value
      : Math.round((netMerchandiseIdr * fee.service_charge_value) / 100)
    : 0;

  const taxableBase =
    netMerchandiseIdr + (fee.service_charge_taxable ? serviceChargeAmountIdr : 0);
  const taxRatePercent = Number(fee.tax_rate_percent);

  let taxAmountIdr = 0;
  if (fee.tax_enabled && taxRatePercent > 0) {
    if (fee.tax_mode === "exclusive") {
      taxAmountIdr = Math.round((taxableBase * taxRatePercent) / 100);
    } else {
      taxAmountIdr = Math.round(taxableBase - taxableBase / (1 + taxRatePercent / 100));
    }
  }

  const totalPaymentIdr =
    netMerchandiseIdr +
    safeShippingFee +
    serviceChargeAmountIdr +
    (fee.tax_mode === "exclusive" ? taxAmountIdr : 0);

  return {
    merchandiseSubtotalIdr,
    discountAmountIdr: clampedDiscount,
    netMerchandiseIdr,
    shippingFeeIdr: safeShippingFee,
    serviceChargeType: fee.service_charge_type,
    serviceChargeValue: fee.service_charge_value,
    serviceChargeLabel: fee.service_charge_label,
    serviceChargeAmountIdr,
    taxMode: fee.tax_mode,
    taxRatePercent,
    taxAmountIdr,
    totalPaymentIdr,
  };
}

async function validateSingleCoupon(
  db: Pool | PoolClient,
  couponCode: string,
  userId: string,
  lines: PricedLineItem[],
  forUpdate: boolean
): Promise<{ coupon: CouponRow; discountAmountIdr: number }> {
  const lockSql = forUpdate ? " FOR UPDATE" : "";
  const res = await db.query<CouponRow>(
    `SELECT * FROM commerce.coupons WHERE UPPER(code) = $1 LIMIT 1${lockSql}`,
    [couponCode]
  );
  const coupon = res.rows[0];
  if (!coupon) {
    throw new AppError(422, "COUPON_NOT_FOUND", `Coupon "${couponCode}" was not found`);
  }
  if (coupon.is_draft) {
    throw new AppError(422, "COUPON_DRAFT", `Coupon "${coupon.code}" is a draft and cannot be redeemed`);
  }
  if (!coupon.is_active) {
    throw new AppError(422, "COUPON_INACTIVE", `Coupon "${coupon.code}" is currently inactive`);
  }

  const now = Date.now();
  if (now < coupon.starts_at.getTime() || now > coupon.expires_at.getTime()) {
    throw new AppError(
      422,
      "COUPON_EXPIRED",
      `Coupon "${coupon.code}" is outside its valid redemption window`
    );
  }
  if (coupon.global_used_count >= coupon.global_usage_limit) {
    throw new AppError(422, "COUPON_LIMIT_REACHED", `Coupon "${coupon.code}" has reached its usage limit`);
  }

  // v1.8.0 locked rule: coupons are non-stackable with flash-sale items
  const activeFlashSales = await loadActiveFlashSales(db);
  if (activeFlashSales.length > 0) {
    const flashProductIds = new Set<string>();
    for (const fs of activeFlashSales) {
      for (const pid of fs.target_product_ids_json ?? []) flashProductIds.add(pid);
      for (const it of fs.items ?? []) flashProductIds.add(it.product_id);
    }
    const hasFlashItem = lines.some((l) => flashProductIds.has(l.productId));
    if (hasFlashItem) {
      throw new AppError(
        422,
        "COUPON_FLASH_SALE_NON_STACKABLE",
        "Coupons cannot be stacked with active Flash Sale items"
      );
    }
  }

  const termsJson = coupon.terms_json && typeof coupon.terms_json === "object" ? coupon.terms_json : {};
  const maxPerCustomerCol =
    coupon.max_uses_per_customer !== null && coupon.max_uses_per_customer !== undefined
      ? Number(coupon.max_uses_per_customer)
      : coupon.per_user_limit;
  const effectivePerUserLimit =
    typeof termsJson.perCustomerLimit === "number" && termsJson.perCustomerLimit >= 1
      ? Math.min(maxPerCustomerCol, termsJson.perCustomerLimit)
      : maxPerCustomerCol;

  const userUsedRes = await db.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM commerce.orders
     WHERE user_id = $1 AND coupon_id = $2 AND status NOT IN ('cancelled','refunded')`,
    [userId, coupon.id]
  );
  if ((userUsedRes.rows[0]?.count ?? 0) >= effectivePerUserLimit) {
    throw new AppError(
      422,
      "COUPON_USER_LIMIT_REACHED",
      `Coupon "${coupon.code}" has already reached the maximum of ${effectivePerUserLimit} redemption(s) for your account`
    );
  }

  const isFirstOrderOnly = Boolean(coupon.first_order_only) || termsJson.firstOrderOnly === true;
  if (isFirstOrderOnly) {
    const priorRes = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM commerce.orders
       WHERE user_id = $1 AND status NOT IN ('cancelled','refunded')`,
      [userId]
    );
    if ((priorRes.rows[0]?.count ?? 0) > 0) {
      throw new AppError(
        422,
        "COUPON_FIRST_ORDER_ONLY",
        `Coupon "${coupon.code}" is valid for first-time orders only`
      );
    }
  }

  const applicableProducts = Array.isArray(coupon.applicable_product_ids)
    ? new Set(coupon.applicable_product_ids.filter((id) => typeof id === "string" && id.trim().length > 0))
    : new Set<string>();
  const applicableCategories = Array.isArray(coupon.applicable_categories)
    ? new Set(
        coupon.applicable_categories
          .filter((c) => typeof c === "string" && c.trim().length > 0)
          .map((c) => c.trim().toLowerCase().replace(/\s+/g, "_"))
      )
    : new Set<string>();

  let merchandiseSubtotal = 0;
  let eligibleSubtotal = 0;
  let eligibleQty = 0;
  for (const line of lines) {
    const lineTotal = line.unitPriceIdr * line.quantity;
    merchandiseSubtotal += lineTotal;
    const lineCategory = (line.activityCategory ?? "").trim().toLowerCase().replace(/\s+/g, "_");
    const matchesProduct = applicableProducts.size === 0 || applicableProducts.has(line.productId);
    const matchesCategory =
      applicableCategories.size === 0 || (lineCategory.length > 0 && applicableCategories.has(lineCategory));
    const matchesOrigin = !coupon.scope_origin || line.brandOrigin === coupon.scope_origin;
    const matchesGender = !coupon.scope_gender || line.gender === coupon.scope_gender;
    const matchesBrand =
      !coupon.scope_brand || line.brand.toLowerCase() === coupon.scope_brand.toLowerCase();
    if (matchesProduct && matchesCategory && matchesOrigin && matchesGender && matchesBrand) {
      eligibleSubtotal += lineTotal;
      eligibleQty += line.quantity;
    }
  }

  if (eligibleSubtotal === 0) {
    throw new AppError(
      422,
      "COUPON_SCOPE_MISMATCH",
      applicableProducts.size > 0
        ? `Coupon "${coupon.code}" only applies to selected specific product(s)`
        : applicableCategories.size > 0
          ? `Coupon "${coupon.code}" only applies to selected category items (${[...applicableCategories].map((c) => c.replace(/_/g, " ")).join(", ")})`
          : `Coupon "${coupon.code}" does not apply to the items in your cart`
    );
  }

  const minQty = coupon.min_qty !== null && coupon.min_qty !== undefined ? Number(coupon.min_qty) : null;
  if (minQty !== null && minQty >= 1 && eligibleQty < minQty) {
    throw new AppError(
      422,
      "COUPON_MIN_QTY_UNMET",
      `Coupon "${coupon.code}" requires at least ${minQty} eligible item${minQty === 1 ? "" : "s"} in your cart`
    );
  }

  const minOrder = Math.max(Number(coupon.min_buy_idr ?? 0), Number(coupon.min_order_idr ?? 0));
  if (eligibleSubtotal < minOrder) {
    throw new AppError(
      422,
      "COUPON_MIN_ORDER_UNMET",
      `Coupon "${coupon.code}" requires a minimum eligible purchase of ${formatIdr(minOrder)}`
    );
  }

  const maxDiscount =
    coupon.max_discount_idr !== null ? Number(coupon.max_discount_idr) : Number.MAX_SAFE_INTEGER;
  const rawDiscount =
    coupon.discount_type === "fixed_idr"
      ? coupon.discount_value
      : Math.min(Math.round((eligibleSubtotal * coupon.discount_value) / 100), maxDiscount);

  return {
    coupon,
    discountAmountIdr: Math.max(0, Math.min(rawDiscount, merchandiseSubtotal)),
  };
}

/**
 * Shared atomic helper to restore reserved stock & coupon quota for an unpaid order.
 * Always locks variants in deterministic sorted variant_id ASC order to prevent deadlocks.
 */
export async function restoreUnpaidOrderResources(
  client: PoolClient,
  orderId: string,
  couponId: string | null
): Promise<void> {
  const itemsRes = await client.query<{ variant_id: string; quantity: number }>(
    `SELECT variant_id, quantity FROM commerce.order_items
     WHERE order_id = $1 ORDER BY variant_id ASC`,
    [orderId]
  );

  for (const item of itemsRes.rows) {
    await client.query(
      `UPDATE commerce.product_variants
       SET stock_available = stock_available + $2,
           stock_reserved = GREATEST(0, stock_reserved - $2),
           updated_at = NOW()
       WHERE id = $1`,
      [item.variant_id, item.quantity]
    );
  }

  if (couponId) {
    await client.query(
      `UPDATE commerce.coupons
       SET global_used_count = GREATEST(0, global_used_count - 1),
           updated_at = NOW()
       WHERE id = $1`,
      [couponId]
    );
  }
}

function buildOrderResponse(
  order: OrderRow,
  payment: Awaited<ReturnType<IPaymentGatewayAdapter["createPaymentInstruction"]>>,
  shippingCoords: { lat: number; lng: number } | null
) {
  return {
    orderId: order.id,
    orderToken: order.order_token,
    lookupCode: order.lookup_code,
    status: order.status,
    paymentMethod: order.payment_method ?? derivePaymentMethodFromChannel(order.payment_channel),
    paymentChannel: order.payment_channel,
    paymentStatus: order.payment_status,
    pricing: {
      merchandiseSubtotalIdr: Number(order.merchandise_subtotal_idr),
      discountAmountIdr: Number(order.discount_amount_idr),
      netMerchandiseIdr: Number(order.net_merchandise_idr),
      shippingFeeIdr: Number(order.shipping_fee_idr),
      serviceChargeAmountIdr: Number(order.service_charge_amount_idr),
      taxMode: order.tax_mode_snapshot,
      taxRatePercent: Number(order.tax_rate_percent_snapshot),
      taxAmountIdr: Number(order.tax_amount_idr),
      totalPaymentIdr: Number(order.total_payment_idr),
      couponCode: order.coupon_code_snapshot,
    },
    courier: {
      name: order.courier_name_snapshot,
      tier: order.courier_tier_snapshot,
    },
    shippingProvince: order.shipping_province,
    shippingCoordinates: shippingCoords,
    orderNotes: order.order_notes ?? null,
    payment,
    createdAt: order.created_at.toISOString(),
  };
}

function extractShippingCoords(enc: string, keyHex: string): { lat: number; lng: number } | null {
  try {
    const parsed = JSON.parse(decryptPii(enc, keyHex)) as { lat?: number; lng?: number };
    if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
      return { lat: parsed.lat, lng: parsed.lng };
    }
    return null;
  } catch {
    return null;
  }
}

function canonicalCheckoutHash(input: {
  addressId: string;
  courierServiceId: string;
  paymentMethod?: PaymentMethod | null;
  paymentChannel: PaymentChannel;
  couponCode?: string;
  itemNotes?: Record<string, string>;
  orderNotes?: string;
}): string {
  const sortedNotes = Object.entries(input.itemNotes ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return sha256Hex(
    JSON.stringify({
      addressId: input.addressId,
      courierServiceId: input.courierServiceId,
      paymentMethod: input.paymentMethod ?? null,
      paymentChannel: input.paymentChannel,
      couponCode: input.couponCode ?? null,
      itemNotes: sortedNotes,
      orderNotes: input.orderNotes?.trim() || null,
    })
  );
}

export interface CartCheckoutRouteDeps {
  env: AppEnv;
  pool: Pool;
  redis: Redis;
  realm: CustomerAuthRealm;
  paymentGateway: IPaymentGatewayAdapter;
  notifications: INotificationDeliveryAdapter;
}

export async function registerCartCheckoutRoutes(
  app: FastifyInstance,
  deps: CartCheckoutRouteDeps
): Promise<void> {
  const idemRedisKey = (userId: string, key: string) =>
    `idem:checkout:${userId}:${sha256Hex(key)}`;

  async function loadUserCartRows(db: Pool | PoolClient, userId: string): Promise<CartJoinRow[]> {
    const res = await db.query<CartJoinRow>(
      `SELECT ci.id AS cart_item_id, ci.variant_id, ci.quantity, ci.item_note,
              pv.product_id, pv.colorway, pv.size_eu, pv.price_idr, pv.sale_price_idr,
              pv.stock_available, pv.is_active,
              p.name AS product_name, p.brand, p.brand_origin, p.gender, p.activity_category,
              p.seo_slug, p.public_id_a, p.public_id_b, p.sku_base_code,
              p.weight_grams, p.images_json, p.compare_at_price_idr, p.archived_at
       FROM commerce.cart_items ci
       JOIN commerce.product_variants pv ON pv.id = ci.variant_id
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE ci.user_id = $1
       ORDER BY ci.variant_id ASC`,
      [userId]
    );
    return res.rows;
  }

  async function transitionOrderPayment(input: {
    orderToken: string;
    event: "paid" | "expired";
    amountIdr?: number;
    ipSummary: string;
    actorRole: "system";
  }): Promise<{
    ok: true;
    orderId: string;
    orderToken: string;
    lookupCode: string;
    status: string;
    paymentStatus: string;
    transitioned: boolean;
    idempotent: boolean;
    lateCallback: boolean;
    notifyEmail?: { userId: string; lookupCode: string; totalIdr: number; channel: PaymentChannel };
  }> {
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const ordRes = await client.query<OrderRow>(
        "SELECT * FROM commerce.orders WHERE order_token = $1 LIMIT 1 FOR UPDATE",
        [input.orderToken]
      );
      const order = ordRes.rows[0];
      if (!order) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      if (input.event === "paid") {
        // Reject tampered or underpaid amounts before mutating order/stock state.
        if (
          input.amountIdr !== undefined &&
          input.amountIdr !== Number(order.total_payment_idr)
        ) {
          await client.query(
            `INSERT INTO ops.audit_logs (
               id, actor_id, actor_role, event_type, target_type, target_id, after_json, ip_summary, reason
             ) VALUES ($1,'payment_gateway',$2,'PAYMENT_AMOUNT_MISMATCH','order',$3,$4::jsonb,$5,'Webhook amountIdr did not match order total')`,
            [
              `aud_${generateNonSequentialId(16)}`,
              input.actorRole,
              order.id,
              JSON.stringify({
                expectedIdr: Number(order.total_payment_idr),
                receivedIdr: input.amountIdr,
              }),
              input.ipSummary,
            ]
          );
          await client.query("COMMIT");
          throw new AppError(
            422,
            "PAYMENT_AMOUNT_MISMATCH",
            "Payment webhook amount does not match order total"
          );
        }

        // Already paid — idempotent no-op (zero duplicate audits/notifications/stock mutations)
        if (order.payment_status === "paid") {
          await client.query("COMMIT");
          return {
            ok: true,
            orderId: order.id,
            orderToken: order.order_token,
            lookupCode: order.lookup_code,
            status: order.status,
            paymentStatus: order.payment_status,
            transitioned: false,
            idempotent: true,
            lateCallback: false,
          };
        }

        // Cancelled/refunded/expired order — safe late-callback handling (zero stock mutation)
        const isExpiredUnpaid =
          order.status === "pending_payment" && order.payment_expires_at.getTime() < Date.now();
        if (order.status !== "pending_payment" || isExpiredUnpaid) {
          if (isExpiredUnpaid) {
            await restoreUnpaidOrderResources(client, order.id, order.coupon_id);
            await client.query(
              `UPDATE commerce.orders
               SET status = 'cancelled', payment_status = 'expired',
                   cancel_reason = 'Payment window expired (30m)', updated_at = NOW()
               WHERE id = $1`,
              [order.id]
            );
          }
          await client.query(
            `INSERT INTO ops.audit_logs (
               id, actor_id, actor_role, event_type, target_type, target_id, after_json, ip_summary, reason
             ) VALUES ($1,'payment_gateway',$2,'PAYMENT_LATE_CALLBACK_IGNORED','order',$3,$4::jsonb,$5,'Late paid callback on non-payable order')`,
            [
              `aud_${generateNonSequentialId(16)}`,
              input.actorRole,
              order.id,
              JSON.stringify({ orderToken: order.order_token, previousStatus: order.status }),
              input.ipSummary,
            ]
          );
          await client.query("COMMIT");
          return {
            ok: true,
            orderId: order.id,
            orderToken: order.order_token,
            lookupCode: order.lookup_code,
            status: "cancelled",
            paymentStatus: "expired",
            transitioned: false,
            idempotent: true,
            lateCallback: true,
          };
        }

        // Valid transition: pending_payment -> paid (release stock_reserved counter cleanly)
        const itemsRes = await client.query<{ variant_id: string; quantity: number }>(
          `SELECT variant_id, quantity FROM commerce.order_items
           WHERE order_id = $1 ORDER BY variant_id ASC`,
          [order.id]
        );
        for (const item of itemsRes.rows) {
          await client.query(
            `UPDATE commerce.product_variants
             SET stock_reserved = GREATEST(0, stock_reserved - $2), updated_at = NOW()
             WHERE id = $1`,
            [item.variant_id, item.quantity]
          );
        }

        await client.query(
          `UPDATE commerce.orders
           SET status = 'paid', payment_status = 'paid', paid_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [order.id]
        );
        await client.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'customer',$2,'ORDER_PAID',$3,$4,$5)`,
          [
            `ntf_${generateNonSequentialId(16)}`,
            order.user_id,
            `Payment Confirmed — ${order.lookup_code}`,
            `We received ${formatIdr(Number(order.total_payment_idr))}. Your sneakers are queued for packing.`,
            `/orders/${order.order_token}`,
          ]
        );
        await client.query(
          `INSERT INTO ops.audit_logs (
             id, actor_id, actor_role, event_type, target_type, target_id, before_json, after_json, ip_summary
           ) VALUES ($1,'payment_gateway',$2,'ORDER_PAID','order',$3,$4::jsonb,$5::jsonb,$6)`,
          [
            `aud_${generateNonSequentialId(16)}`,
            input.actorRole,
            order.id,
            JSON.stringify({ status: "pending_payment", paymentStatus: "unpaid" }),
            JSON.stringify({
              status: "paid",
              paymentStatus: "paid",
              totalPaymentIdr: Number(order.total_payment_idr),
            }),
            input.ipSummary,
          ]
        );

        await client.query("COMMIT");
        return {
          ok: true,
          orderId: order.id,
          orderToken: order.order_token,
          lookupCode: order.lookup_code,
          status: "paid",
          paymentStatus: "paid",
          transitioned: true,
          idempotent: false,
          lateCallback: false,
          notifyEmail: {
            userId: order.user_id,
            lookupCode: order.lookup_code,
            totalIdr: Number(order.total_payment_idr),
            channel: order.payment_channel,
          },
        };
      }

      // event === "expired"
      if (order.status !== "pending_payment") {
        await client.query("COMMIT");
        return {
          ok: true,
          orderId: order.id,
          orderToken: order.order_token,
          lookupCode: order.lookup_code,
          status: order.status,
          paymentStatus: order.payment_status,
          transitioned: false,
          idempotent: true,
          lateCallback: false,
        };
      }

      await restoreUnpaidOrderResources(client, order.id, order.coupon_id);
      await client.query(
        `UPDATE commerce.orders
         SET status = 'cancelled', payment_status = 'expired',
             cancel_reason = 'Payment expired', updated_at = NOW()
         WHERE id = $1`,
        [order.id]
      );
      await client.query("COMMIT");
      return {
        ok: true,
        orderId: order.id,
        orderToken: order.order_token,
        lookupCode: order.lookup_code,
        status: "cancelled",
        paymentStatus: "expired",
        transitioned: true,
        idempotent: false,
        lateCallback: false,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // Public Indonesian couriers & active service tiers
  app.get("/api/store/couriers", async () => {
    const res = await deps.pool.query<{
      id: string;
      courier_code: string;
      courier_name: string;
      tracking_url_template: string | null;
      tier_id: string;
      tier_name: string;
      pricing_mode: "flat_idr" | "per_kg_idr";
      base_rate_idr: string | number;
      eta_min_days: number;
      eta_max_days: number;
    }>(
      `SELECT c.id, c.courier_code, c.courier_name, c.tracking_url_template,
              t.id AS tier_id, t.tier_name, t.pricing_mode, t.base_rate_idr,
              t.eta_min_days, t.eta_max_days
       FROM commerce.couriers c
       JOIN commerce.courier_service_tiers t ON t.courier_id = c.id
       WHERE c.storefront_status = 'live' AND c.is_active = TRUE AND c.deleted_at IS NULL AND t.is_active = TRUE
       ORDER BY c.courier_name ASC, t.base_rate_idr ASC`
    );

    const byId = new Map<
      string,
      {
        id: string;
        courierCode: string;
        courierName: string;
        trackingUrlTemplate: string | null;
        serviceTiers: Array<{
          id: string;
          tierName: string;
          pricingMode: "flat_idr" | "per_kg_idr";
          baseRateIdr: number;
          etaMinDays: number;
          etaMaxDays: number;
        }>;
      }
    >();
    for (const r of res.rows) {
      const existing = byId.get(r.id) ?? {
        id: r.id,
        courierCode: r.courier_code,
        courierName: r.courier_name,
        trackingUrlTemplate: r.tracking_url_template,
        serviceTiers: [],
      };
      existing.serviceTiers.push({
        id: r.tier_id,
        tierName: r.tier_name,
        pricingMode: r.pricing_mode,
        baseRateIdr: Number(r.base_rate_idr),
        etaMinDays: r.eta_min_days,
        etaMaxDays: r.eta_max_days,
      });
      byId.set(r.id, existing);
    }
    return { couriers: [...byId.values()] };
  });

  // FR-08: Customer-scoped Cart CRUD
  app.get("/api/store/cart", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const [rows, flashSales, fee, noteRes] = await Promise.all([
      loadUserCartRows(deps.pool, user.id),
      loadActiveFlashSales(deps.pool),
      loadActiveFeeConfig(deps.pool),
      deps.pool.query<{ cart_notes: string | null }>(
        "SELECT cart_notes FROM auth_customer.users WHERE id = $1 LIMIT 1",
        [user.id]
      ),
    ]);

    const lines: PricedLineItem[] = rows.map((r) => ({
      productId: r.product_id,
      variantId: r.variant_id,
      productName: r.product_name,
      brand: r.brand,
      brandOrigin: r.brand_origin,
      gender: r.gender,
      activityCategory: r.activity_category ?? null,
      colorway: r.colorway,
      sizeEu: Number(r.size_eu),
      weightGrams: r.weight_grams,
      unitPriceIdr: computeEffectiveUnitPrice(
        Number(r.price_idr),
        r.sale_price_idr !== null ? Number(r.sale_price_idr) : null,
        r.product_id,
        flashSales
      ),
      quantity: r.quantity,
      itemNote: r.item_note,
    }));
    const pricing = computeLockedPricing(lines, 0, 0, fee);

    return {
      items: rows.map((r, i) => ({
        id: r.cart_item_id,
        productId: r.product_id,
        variantId: r.variant_id,
        productName: r.product_name,
        brand: r.brand,
        brandOrigin: r.brand_origin,
        gender: r.gender,
        colorway: r.colorway,
        sizeEu: Number(r.size_eu),
        priceIdr: Number(r.price_idr),
        salePriceIdr: r.sale_price_idr !== null ? Number(r.sale_price_idr) : null,
        compareAtPriceIdr:
          r.compare_at_price_idr !== null && r.compare_at_price_idr !== undefined
            ? Number(r.compare_at_price_idr)
            : null,
        effectiveUnitPriceIdr: lines[i]!.unitPriceIdr,
        stockAvailable: r.stock_available,
        isActive: r.is_active,
        archived: r.archived_at !== null || !r.is_active,
        image: Array.isArray(r.images_json) ? (r.images_json[0] ?? null) : null,
        productPath: buildProductPath(r.brand_origin, r.seo_slug, r.public_id_a, r.public_id_b),
        quantity: r.quantity,
        itemNote: r.item_note,
        lineTotalIdr: lines[i]!.unitPriceIdr * r.quantity,
      })),
      cartNotes: noteRes.rows[0]?.cart_notes ?? "",
      pricing,
    };
  });

  // Wave 4 (#38): Persisted order-level customer cart notes
  app.put("/api/store/cart/notes", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = CartNotesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Cart notes must be 500 characters or fewer"
      );
    }
    const res = await deps.pool.query<{ cart_notes: string | null }>(
      `UPDATE auth_customer.users
       SET cart_notes = NULLIF($2, ''), updated_at = NOW()
       WHERE id = $1 AND status = 'active'
       RETURNING cart_notes`,
      [user.id, parsed.data.notes]
    );
    return { cartNotes: res.rows[0]?.cart_notes ?? "" };
  });

  app.post("/api/store/cart/items", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = CartAddSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid cart item payload"
      );
    }

    const vRes = await deps.pool.query<{
      id: string;
      stock_available: number;
      is_active: boolean;
      archived_at: Date | null;
    }>(
      `SELECT pv.id, pv.stock_available, pv.is_active, p.archived_at
       FROM commerce.product_variants pv
       JOIN commerce.products p ON p.id = pv.product_id
       WHERE pv.id = $1 LIMIT 1`,
      [parsed.data.variantId]
    );
    const variant = vRes.rows[0];
    if (!variant) {
      throw new AppError(404, "VARIANT_NOT_FOUND", "Product variant not found");
    }
    if (variant.archived_at !== null) {
      throw new AppError(422, "PRODUCT_ARCHIVED", "This product is no longer available");
    }
    if (!variant.is_active) {
      throw new AppError(409, "VARIANT_INACTIVE", "This color option is no longer available.");
    }
    if (variant.stock_available < parsed.data.quantity) {
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        `Only ${variant.stock_available} pair(s) available`
      );
    }

    const existing = await deps.pool.query<{ id: string; quantity: number }>(
      "SELECT id, quantity FROM commerce.cart_items WHERE user_id = $1 AND variant_id = $2 LIMIT 1",
      [user.id, variant.id]
    );
    const nextQty = (existing.rows[0]?.quantity ?? 0) + parsed.data.quantity;
    if (nextQty > MAX_CART_QTY) {
      throw new AppError(422, "MAX_QTY_EXCEEDED", `Maximum ${MAX_CART_QTY} pairs per variant`);
    }
    if (nextQty > variant.stock_available) {
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        `Only ${variant.stock_available} pair(s) available`
      );
    }

    const id = existing.rows[0]?.id ?? `crt_${generateNonSequentialId(16)}`;
    const note = parsed.data.itemNote ?? "";
    const res = await deps.pool.query<{ id: string; variant_id: string; quantity: number; item_note: string }>(
      `INSERT INTO commerce.cart_items (id, user_id, variant_id, quantity, item_note, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (user_id, variant_id) DO UPDATE SET
         quantity = EXCLUDED.quantity,
         item_note = CASE WHEN $5 = '' THEN commerce.cart_items.item_note ELSE EXCLUDED.item_note END,
         updated_at = NOW()
       RETURNING id, variant_id, quantity, item_note`,
      [id, user.id, variant.id, nextQty, note]
    );
    const row = res.rows[0]!;
    return reply.status(201).send({
      id: row.id,
      variantId: row.variant_id,
      quantity: row.quantity,
      itemNote: row.item_note,
    });
  });

  app.patch<{ Params: { variantId: string } }>("/api/store/cart/items/:variantId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const parsed = CartPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid cart update"
      );
    }

    if (parsed.data.quantity !== undefined) {
      const vRes = await deps.pool.query<{ stock_available: number; is_active: boolean; archived_at: Date | null }>(
        `SELECT pv.stock_available, pv.is_active, p.archived_at
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE pv.id = $1 LIMIT 1`,
        [req.params.variantId]
      );
      const variant = vRes.rows[0];
      if (!variant) throw new AppError(404, "VARIANT_NOT_FOUND", "Product variant not found");
      if (variant.archived_at !== null) {
        throw new AppError(422, "PRODUCT_ARCHIVED", "This product is no longer available");
      }
      if (!variant.is_active) {
        throw new AppError(409, "VARIANT_INACTIVE", "This color option is no longer available.");
      }
      if (parsed.data.quantity > variant.stock_available) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Only ${variant.stock_available} pair(s) available`
        );
      }
    }

    const res = await deps.pool.query<{ id: string; variant_id: string; quantity: number; item_note: string }>(
      `UPDATE commerce.cart_items
       SET quantity = COALESCE($3, quantity),
           item_note = COALESCE($4, item_note),
           updated_at = NOW()
       WHERE user_id = $1 AND variant_id = $2
       RETURNING id, variant_id, quantity, item_note`,
      [user.id, req.params.variantId, parsed.data.quantity ?? null, parsed.data.itemNote ?? null]
    );
    if (!res.rows[0]) {
      throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
    }
    return {
      id: res.rows[0].id,
      variantId: res.rows[0].variant_id,
      quantity: res.rows[0].quantity,
      itemNote: res.rows[0].item_note,
    };
  });

  app.delete<{ Params: { variantId: string } }>("/api/store/cart/items/:variantId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query(
      "DELETE FROM commerce.cart_items WHERE user_id = $1 AND variant_id = $2",
      [user.id, req.params.variantId]
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
    }
    return { deleted: true };
  });

  // v1.4.0 W1 (#21) & v1.10.0 W3 (#10): Public active promo codes, checklist summary & customer notes (zero internal usage counts / PII)
  app.get("/api/store/coupons", async () => {
    const res = await deps.pool.query<CouponRow>(
      `SELECT id, code, terms_summary, discount_type, discount_value,
              max_discount_idr, min_order_idr, min_buy_idr, min_qty,
              applicable_product_ids, applicable_categories, first_order_only,
              max_uses_per_customer, customer_note, terms_json,
              scope_origin, scope_gender, scope_brand,
              per_user_limit, global_usage_limit, global_used_count,
              starts_at, expires_at, is_active
       FROM commerce.coupons
       WHERE is_active = TRUE
         AND is_draft = FALSE
         AND starts_at <= NOW()
         AND expires_at >= NOW()
         AND global_used_count < global_usage_limit
       ORDER BY min_order_idr ASC, code ASC`
    );

    return {
      coupons: res.rows.map((c) => {
        const minBuy = Math.max(Number(c.min_buy_idr ?? 0), Number(c.min_order_idr ?? 0));
        const minQty = c.min_qty !== null && c.min_qty !== undefined ? Number(c.min_qty) : null;
        const applicableProductIds = Array.isArray(c.applicable_product_ids)
          ? c.applicable_product_ids
          : [];
        const applicableCategories = Array.isArray(c.applicable_categories)
          ? c.applicable_categories
          : [];
        const firstOrderOnly =
          Boolean(c.first_order_only) || Boolean(c.terms_json?.firstOrderOnly);
        const maxUsesPerCustomer =
          c.max_uses_per_customer !== null && c.max_uses_per_customer !== undefined
            ? Number(c.max_uses_per_customer)
            : c.per_user_limit;
        const customerNote =
          typeof c.customer_note === "string" && c.customer_note.trim().length > 0
            ? c.customer_note.trim()
            : null;
        return {
          code: c.code,
          termsSummary: c.terms_summary,
          discountType: c.discount_type,
          discountValue: c.discount_value,
          maxDiscountIdr: c.max_discount_idr !== null ? Number(c.max_discount_idr) : null,
          minOrderIdr: minBuy,
          minBuyIdr: minBuy,
          minQty,
          applicableProductIds,
          applicableCategories,
          firstOrderOnly,
          maxUsesPerCustomer,
          customerNote,
          termsSummaryList: buildCouponTermsSummaryList({
            minBuyIdr: minBuy,
            minQty,
            applicableProductIds,
            applicableCategories,
            firstOrderOnly,
            maxUsesPerCustomer,
            scopeOrigin: c.scope_origin,
            scopeGender: c.scope_gender,
            scopeBrand: c.scope_brand,
          }),
          scopeOrigin: c.scope_origin,
          scopeGender: c.scope_gender,
          scopeBrand: c.scope_brand,
          perUserLimit: maxUsesPerCustomer,
          startsAt: c.starts_at.toISOString(),
          expiresAt: c.expires_at.toISOString(),
        };
      }),
    };
  });

  // FR-08: Single non-stackable coupon validation
  app.post("/api/store/coupons/validate", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const couponCode = parseSingleCouponCode(req.body);

    const [rows, flashSales] = await Promise.all([
      loadUserCartRows(deps.pool, user.id),
      loadActiveFlashSales(deps.pool),
    ]);
    if (rows.length === 0) {
      throw new AppError(422, "EMPTY_CART", "Add items to your cart before applying a coupon");
    }

    const lines: PricedLineItem[] = rows.map((r) => ({
      productId: r.product_id,
      variantId: r.variant_id,
      productName: r.product_name,
      brand: r.brand,
      brandOrigin: r.brand_origin,
      gender: r.gender,
      activityCategory: r.activity_category ?? null,
      colorway: r.colorway,
      sizeEu: Number(r.size_eu),
      weightGrams: r.weight_grams,
      unitPriceIdr: computeEffectiveUnitPrice(
        Number(r.price_idr),
        r.sale_price_idr !== null ? Number(r.sale_price_idr) : null,
        r.product_id,
        flashSales
      ),
      quantity: r.quantity,
      itemNote: r.item_note,
    }));

    const { coupon, discountAmountIdr } = await validateSingleCoupon(
      deps.pool,
      couponCode,
      user.id,
      lines,
      false
    );

    const customerNote =
      typeof coupon.customer_note === "string" && coupon.customer_note.trim().length > 0
        ? coupon.customer_note.trim()
        : null;
    const minBuy = Math.max(Number(coupon.min_buy_idr ?? 0), Number(coupon.min_order_idr ?? 0));
    const minQty = coupon.min_qty !== null && coupon.min_qty !== undefined ? Number(coupon.min_qty) : null;
    const applicableProductIds = Array.isArray(coupon.applicable_product_ids) ? coupon.applicable_product_ids : [];
    const applicableCategories = Array.isArray(coupon.applicable_categories) ? coupon.applicable_categories : [];
    const firstOrderOnly = Boolean(coupon.first_order_only) || Boolean(coupon.terms_json?.firstOrderOnly);
    const maxUsesPerCustomer =
      coupon.max_uses_per_customer !== null && coupon.max_uses_per_customer !== undefined
        ? Number(coupon.max_uses_per_customer)
        : coupon.per_user_limit;

    return {
      valid: true,
      couponCode: coupon.code,
      termsSummary: coupon.terms_summary,
      customerNote,
      termsSummaryList: buildCouponTermsSummaryList({
        minBuyIdr: minBuy,
        minQty,
        applicableProductIds,
        applicableCategories,
        firstOrderOnly,
        maxUsesPerCustomer,
        scopeOrigin: coupon.scope_origin,
        scopeGender: coupon.scope_gender,
        scopeBrand: coupon.scope_brand,
      }),
      discountAmountIdr,
    };
  });

  // FR-09: ACID concurrent checkout with Idempotency-Key & deterministic SELECT ... FOR UPDATE
  app.post("/api/store/checkout", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const rawIdemKey = req.headers["idempotency-key"];
    const idempotencyKey = typeof rawIdemKey === "string" ? rawIdemKey.trim() : "";
    if (!/^[\x21-\x7e]{16,128}$/.test(idempotencyKey)) {
      throw new AppError(
        422,
        "IDEMPOTENCY_KEY_REQUIRED",
        "A valid Idempotency-Key header (16–128 ASCII chars) is required"
      );
    }

    rejectCouponStacking(req.body);
    const parsed = CheckoutSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid checkout payload"
      );
    }
    const payload = parsed.data;
    const resolvedChannel: PaymentChannel =
      payload.paymentChannel ?? defaultChannelForPaymentMethod(payload.paymentMethod!);
    const resolvedMethod: PaymentMethod | null =
      payload.paymentMethod ?? derivePaymentMethodFromChannel(resolvedChannel);
    const payloadHash = canonicalCheckoutHash({
      addressId: payload.addressId,
      courierServiceId: payload.courierServiceId,
      paymentMethod: resolvedMethod,
      paymentChannel: resolvedChannel,
      couponCode: payload.couponCode,
      itemNotes: payload.itemNotes,
      orderNotes: payload.orderNotes,
    });

    const client = await deps.pool.connect();
    let orderEmailTarget: {
      email: string;
      lookupCode: string;
      totalIdr: number;
      channel: PaymentChannel;
      referenceCode: string;
      expiresAt: string;
    } | null = null;
    let replayed = false;
    let responseBody: ReturnType<typeof buildOrderResponse>;

    try {
      await client.query("BEGIN");

      // Serialize concurrent retries sharing the same (user, idempotencyKey) BEFORE checking orders/stock
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [
        user.id,
        idempotencyKey,
      ]);

      const existingOrdRes = await client.query<OrderRow>(
        "SELECT * FROM commerce.orders WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1",
        [user.id, idempotencyKey]
      );
      if (existingOrdRes.rows[0]) {
        const existing = existingOrdRes.rows[0];
        const savedHash = await deps.redis.get(idemRedisKey(user.id, idempotencyKey));
        const mismatch = savedHash
          ? savedHash !== payloadHash
          : existing.payment_channel !== resolvedChannel ||
            (existing.payment_method ?? null) !== resolvedMethod ||
            (existing.coupon_code_snapshot ?? null) !== (payload.couponCode ?? null);
        if (mismatch) {
          throw new AppError(
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
            "Idempotency-Key was already used with a different checkout payload"
          );
        }

        const instruction = await deps.paymentGateway.createPaymentInstruction({
          orderToken: existing.order_token,
          lookupCode: existing.lookup_code,
          channel: existing.payment_channel,
          amountIdr: Number(existing.total_payment_idr),
          expiresAt: existing.payment_expires_at,
        });
        instruction.referenceCode = existing.payment_reference_code;
        responseBody = buildOrderResponse(
          existing,
          instruction,
          extractShippingCoords(existing.shipping_snapshot_enc, deps.env.PII_ENCRYPTION_KEY_HEX)
        );
        replayed = true;
        await client.query("COMMIT");
      } else {
        // v1.5.0 W1 (#1, AUTH-150-01): require a valid saved phone number on the owning customer's profile before placing a new order
        const phoneRes = await client.query<{ phone_enc: string | null }>(
          "SELECT phone_enc FROM auth_customer.users WHERE id = $1 LIMIT 1",
          [user.id]
        );
        const savedPhoneRaw = phoneRes.rows[0]?.phone_enc
          ? decryptPii(phoneRes.rows[0].phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX).trim().replace(/[\s-]/g, "")
          : "";
        if (!/^(\+628|08)\d{8,13}$/.test(savedPhoneRaw)) {
          throw new AppError(
            422,
            "PHONE_REQUIRED",
            "Please add a phone number to your profile before placing an order."
          );
        }

        // Load cart items (sorted by variant_id ASC)
        const cartRes = await client.query<{ variant_id: string; quantity: number; item_note: string }>(
          `SELECT variant_id, quantity, item_note
           FROM commerce.cart_items WHERE user_id = $1 ORDER BY variant_id ASC`,
          [user.id]
        );
        if (cartRes.rows.length === 0) {
          throw new AppError(422, "EMPTY_CART", "Your cart is empty");
        }

        // Validate customer-owned shipping address
        const addrRes = await client.query<AddressRow>(
          "SELECT * FROM commerce.customer_addresses WHERE id = $1 AND user_id = $2 LIMIT 1",
          [payload.addressId, user.id]
        );
        const address = addrRes.rows[0];
        if (!address) {
          throw new AppError(404, "ADDRESS_NOT_FOUND", "Selected shipping address not found");
        }

        // Validate active courier tier
        const tierRes = await client.query<CourierTierRow>(
          `SELECT t.id AS tier_id, t.tier_name, t.pricing_mode, t.base_rate_idr,
                  t.eta_min_days, t.eta_max_days,
                  c.courier_name, c.tracking_url_template
           FROM commerce.courier_service_tiers t
           JOIN commerce.couriers c ON c.id = t.courier_id
           WHERE t.id = $1 AND t.is_active = TRUE AND c.storefront_status = 'live' AND c.is_active = TRUE AND c.deleted_at IS NULL
           LIMIT 1`,
          [payload.courierServiceId]
        );
        const courierTier = tierRes.rows[0];
        if (!courierTier) {
          throw new AppError(422, "INVALID_COURIER_TIER", "Selected courier service tier is unavailable");
        }

        const feeConfig = await loadActiveFeeConfig(client);
        const activeFlashSales = await loadActiveFlashSales(client);

        // Lock product variants in deterministic sorted ID order to eliminate deadlocks
        const variantIds = cartRes.rows.map((c) => c.variant_id).sort();
        const lockedVariantsRes = await client.query<{
          id: string;
          product_id: string;
          colorway: string;
          size_eu: string | number;
          price_idr: string | number;
          sale_price_idr: string | number | null;
          stock_available: number;
          is_active: boolean;
          product_name: string;
          brand: string;
          brand_origin: "local" | "imported";
          gender: "men" | "women" | "unisex" | "kids";
          activity_category: string | null;
          weight_grams: number;
          archived_at: Date | null;
        }>(
          `SELECT pv.id, pv.product_id, pv.colorway, pv.size_eu, pv.price_idr,
                  pv.sale_price_idr, pv.stock_available, pv.is_active,
                  p.name AS product_name, p.brand, p.brand_origin, p.gender, p.activity_category,
                  p.weight_grams, p.archived_at
           FROM commerce.product_variants pv
           JOIN commerce.products p ON p.id = pv.product_id
           WHERE pv.id = ANY($1::text[])
           ORDER BY pv.id ASC
           FOR UPDATE OF pv`,
          [variantIds]
        );

        const variantMap = new Map(lockedVariantsRes.rows.map((v) => [v.id, v]));
        const lines: PricedLineItem[] = [];

        for (const cartItem of cartRes.rows) {
          const v = variantMap.get(cartItem.variant_id);
          if (!v || v.archived_at !== null) {
            throw new AppError(422, "PRODUCT_UNAVAILABLE", "An item in your cart is no longer available");
          }
          if (!v.is_active) {
            throw new AppError(
              409,
              "VARIANT_INACTIVE",
              `The selected color option (${v.colorway}) for ${v.product_name} is no longer available.`
            );
          }
          if (v.stock_available < cartItem.quantity) {
            throw new AppError(
              409,
              "INSUFFICIENT_STOCK",
              `Insufficient stock for ${v.product_name} (EU ${Number(v.size_eu)})`
            );
          }
          const unitPriceIdr = computeEffectiveUnitPrice(
            Number(v.price_idr),
            v.sale_price_idr !== null ? Number(v.sale_price_idr) : null,
            v.product_id,
            activeFlashSales
          );
          lines.push({
            productId: v.product_id,
            variantId: v.id,
            productName: v.product_name,
            brand: v.brand,
            brandOrigin: v.brand_origin,
            gender: v.gender,
            activityCategory: v.activity_category ?? null,
            colorway: v.colorway,
            sizeEu: Number(v.size_eu),
            weightGrams: v.weight_grams,
            unitPriceIdr,
            quantity: cartItem.quantity,
            itemNote: (payload.itemNotes?.[v.id] ?? cartItem.item_note ?? "").trim().slice(0, CART_ITEM_NOTE_MAX_LENGTH),
          });
        }

        const totalWeightGrams = lines.reduce((sum, l) => sum + l.weightGrams * l.quantity, 0);
        const shippingFeeIdr =
          courierTier.pricing_mode === "flat_idr"
            ? Number(courierTier.base_rate_idr)
            : Math.max(1, Math.ceil(totalWeightGrams / 1000)) * Number(courierTier.base_rate_idr);

        let appliedCoupon: CouponRow | null = null;
        let discountAmountIdr = 0;
        if (payload.couponCode) {
          const validated = await validateSingleCoupon(
            client,
            payload.couponCode,
            user.id,
            lines,
            true
          );
          appliedCoupon = validated.coupon;
          discountAmountIdr = validated.discountAmountIdr;
        }

        const pricing = computeLockedPricing(lines, discountAmountIdr, shippingFeeIdr, feeConfig);

        // Atomic stock hold decrement (sorted variant_id ASC)
        for (const line of lines) {
          const upd = await client.query(
            `UPDATE commerce.product_variants
             SET stock_available = stock_available - $2,
                 stock_reserved = stock_reserved + $2,
                 updated_at = NOW()
             WHERE id = $1 AND stock_available >= $2`,
            [line.variantId, line.quantity]
          );
          if (upd.rowCount !== 1) {
            throw new AppError(409, "INSUFFICIENT_STOCK", "Stock exhausted during checkout");
          }
        }

        if (appliedCoupon) {
          const cpnUpd = await client.query(
            `UPDATE commerce.coupons
             SET global_used_count = global_used_count + 1, updated_at = NOW()
             WHERE id = $1 AND global_used_count < global_usage_limit`,
            [appliedCoupon.id]
          );
          if (cpnUpd.rowCount !== 1) {
            throw new AppError(409, "COUPON_LIMIT_REACHED", "Coupon quota was just exhausted");
          }
        }

        const orderId = `ord_${generateNonSequentialId(16)}`;
        const orderToken = `ord_tkn_${generateNonSequentialId(20)}`;
        const lookupCode = generateLookupCode("AUS", 6);
        const expiresAt = new Date(Date.now() + PAYMENT_HOLD_MS);

        const instruction = await deps.paymentGateway.createPaymentInstruction({
          orderToken,
          lookupCode,
          channel: resolvedChannel,
          amountIdr: pricing.totalPaymentIdr,
          expiresAt,
        });

        const lat = Number(decryptPii(address.latitude_enc, deps.env.PII_ENCRYPTION_KEY_HEX));
        const lng = Number(decryptPii(address.longitude_enc, deps.env.PII_ENCRYPTION_KEY_HEX));
        const customerEmail = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
        const shippingSnapshotEnc = encryptPii(
          JSON.stringify({
            label: address.label,
            name: decryptPii(address.recipient_name_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
            email: customerEmail,
            phone: decryptPii(address.recipient_phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
            address: decryptPii(address.street_address_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
            district: address.district,
            city: address.city,
            province: address.province,
            postalCode: address.postal_code,
            lat,
            lng,
          }),
          deps.env.PII_ENCRYPTION_KEY_HEX
        );

        const userNoteRes = await client.query<{ cart_notes: string | null }>(
          "SELECT cart_notes FROM auth_customer.users WHERE id = $1 LIMIT 1",
          [user.id]
        );
        const orderNotes =
          payload.orderNotes !== undefined
            ? payload.orderNotes.trim() || null
            : (userNoteRes.rows[0]?.cart_notes?.trim() || null);

        const insertedOrderRes = await client.query<OrderRow>(
          `INSERT INTO commerce.orders (
             id, order_token, lookup_code, user_id, status, payment_method, payment_channel, payment_status,
             payment_reference_code, payment_expires_at,
             merchandise_subtotal_idr, coupon_id, coupon_code_snapshot, discount_amount_idr,
             net_merchandise_idr, shipping_fee_idr,
             service_charge_type_snapshot, service_charge_value_snapshot, service_charge_amount_idr,
             tax_mode_snapshot, tax_rate_percent_snapshot, tax_amount_idr, total_payment_idr,
             courier_name_snapshot, courier_tier_snapshot, tracking_url_template_snapshot,
             shipping_province, shipping_snapshot_enc, order_notes, customer_notes, idempotency_key
           ) VALUES (
             $1,$2,$3,$4,'pending_payment',$5,$6,'unpaid',$7,$8,
             $9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$27,$28
           ) RETURNING *`,
          [
            orderId,
            orderToken,
            lookupCode,
            user.id,
            resolvedMethod,
            resolvedChannel,
            instruction.referenceCode,
            expiresAt.toISOString(),
            pricing.merchandiseSubtotalIdr,
            appliedCoupon?.id ?? null,
            appliedCoupon?.code ?? null,
            pricing.discountAmountIdr,
            pricing.netMerchandiseIdr,
            pricing.shippingFeeIdr,
            pricing.serviceChargeType,
            pricing.serviceChargeValue,
            pricing.serviceChargeAmountIdr,
            pricing.taxMode,
            pricing.taxRatePercent,
            pricing.taxAmountIdr,
            pricing.totalPaymentIdr,
            courierTier.courier_name,
            courierTier.tier_name,
            courierTier.tracking_url_template,
            address.province,
            shippingSnapshotEnc,
            orderNotes,
            idempotencyKey,
          ]
        );

        for (const line of lines) {
          await client.query(
            `INSERT INTO commerce.order_items (
               id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
               brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
               unit_price_idr, quantity, item_note
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              `oit_${generateNonSequentialId(16)}`,
              orderId,
              line.productId,
              line.variantId,
              line.productName,
              line.brand,
              line.brandOrigin,
              line.gender,
              line.colorway,
              line.sizeEu,
              line.unitPriceIdr,
              line.quantity,
              line.itemNote,
            ]
          );
        }

        await client.query("DELETE FROM commerce.cart_items WHERE user_id = $1", [user.id]);
        await client.query(
          "UPDATE auth_customer.users SET cart_notes = NULL, updated_at = NOW() WHERE id = $1",
          [user.id]
        );
        await client.query(
          `INSERT INTO ops.audit_logs (
             id, actor_id, actor_role, event_type, target_type, target_id, after_json, ip_summary
           ) VALUES ($1,$2,'system','ORDER_CREATED','order',$3,$4::jsonb,$5)`,
          [
            `aud_${generateNonSequentialId(16)}`,
            user.id,
            orderId,
            JSON.stringify({
              lookupCode,
              totalPaymentIdr: pricing.totalPaymentIdr,
              paymentMethod: resolvedMethod,
              paymentChannel: resolvedChannel,
              couponCode: appliedCoupon?.code ?? null,
            }),
            summarizeIp(req.ip),
          ]
        );

        await client.query("COMMIT");
        await deps.redis.set(idemRedisKey(user.id, idempotencyKey), payloadHash, "EX", IDEMPOTENCY_TTL_SECONDS);

        responseBody = buildOrderResponse(insertedOrderRes.rows[0]!, instruction, { lat, lng });
        orderEmailTarget = {
          email: customerEmail,
          lookupCode,
          totalIdr: pricing.totalPaymentIdr,
          channel: resolvedChannel,
          referenceCode: instruction.referenceCode,
          expiresAt: expiresAt.toISOString(),
        };
      }
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    if (orderEmailTarget) {
      void deps.notifications
        .sendEmail({
          to: orderEmailTarget.email,
          subject: `Alpha Universal Sneakers — Order ${orderEmailTarget.lookupCode} Created`,
          text: [
            `Your order ${orderEmailTarget.lookupCode} is awaiting payment (30-minute stock hold).`,
            `Total: ${formatIdr(orderEmailTarget.totalIdr)}`,
            `Channel: ${orderEmailTarget.channel.toUpperCase()}`,
            `Sandbox Reference: ${orderEmailTarget.referenceCode}`,
            `Expires: ${orderEmailTarget.expiresAt}`,
          ].join("\n"),
        })
        .catch((err) => {
          req.log.warn({ event: "ORDER_EMAIL_FAILED", errMsg: err instanceof Error ? err.message : String(err) });
        });
    }

    if (replayed) {
      reply.header("Idempotent-Replayed", "true");
    }
    return reply.status(201).send(responseBody);
  });

  // FR-09: Payment instructions (Anti-IDOR owner check)
  app.get<{ Params: { orderToken: string } }>("/api/store/pay/:orderToken", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<OrderRow>(
      "SELECT * FROM commerce.orders WHERE order_token = $1 AND user_id = $2 LIMIT 1",
      [req.params.orderToken, user.id]
    );
    const order = res.rows[0];
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }
    const instruction = await deps.paymentGateway.createPaymentInstruction({
      orderToken: order.order_token,
      lookupCode: order.lookup_code,
      channel: order.payment_channel,
      amountIdr: Number(order.total_payment_idr),
      expiresAt: order.payment_expires_at,
    });
    instruction.referenceCode = order.payment_reference_code;
    return {
      orderId: order.id,
      orderToken: order.order_token,
      lookupCode: order.lookup_code,
      status: order.status,
      paymentStatus: order.payment_status,
      payment: instruction,
    };
  });

  // FR-09: Sandbox simulate pay (disabled in production)
  app.post<{ Params: { orderToken: string } }>("/api/store/pay/:orderToken/simulate", async (req) => {
    if (deps.env.APP_ENV === "production") {
      throw new AppError(403, "SANDBOX_DISABLED", "Payment simulation is disabled in production");
    }
    const { user } = await deps.realm.requireCustomerSession(req);
    const own = await deps.pool.query<{ id: string }>(
      "SELECT id FROM commerce.orders WHERE order_token = $1 AND user_id = $2 LIMIT 1",
      [req.params.orderToken, user.id]
    );
    if (!own.rows[0]) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }
    const result = await transitionOrderPayment({
      orderToken: req.params.orderToken,
      event: "paid",
      ipSummary: summarizeIp(req.ip),
      actorRole: "system",
    });
    if (result.notifyEmail) {
      const email = decryptPii(user.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
      void deps.notifications
        .sendEmail({
          to: email,
          subject: `Alpha Universal Sneakers — Payment Confirmed (${result.notifyEmail.lookupCode})`,
          text: `Payment of ${formatIdr(result.notifyEmail.totalIdr)} for order ${result.notifyEmail.lookupCode} is confirmed.`,
        })
        .catch(() => undefined);
    }
    const { notifyEmail: _omit, ...body } = result;
    return body;
  });

  // FR-09: Encapsulated signed webhook endpoint preserving exact raw JSON body for HMAC-SHA256 verification
  await app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      "application/json",
      { parseAs: "string" },
      (_req, payload, done) => {
        done(null, payload);
      }
    );

    webhookApp.post("/api/store/pay/webhook", async (req) => {
      const rawBody = typeof req.body === "string" ? req.body : "";
      const sigHeader = req.headers["x-payment-signature"];
      const signature = typeof sigHeader === "string" ? sigHeader : undefined;

      if (!deps.paymentGateway.verifyWebhookSignature(rawBody, signature)) {
        throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Invalid payment webhook signature");
      }

      let jsonObj: unknown;
      try {
        jsonObj = JSON.parse(rawBody);
      } catch {
        throw new AppError(400, "INVALID_JSON", "Malformed JSON webhook payload");
      }

      const parsed = WebhookPayloadSchema.safeParse(jsonObj);
      if (!parsed.success) {
        throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid webhook payload");
      }

      const result = await transitionOrderPayment({
        orderToken: parsed.data.orderToken,
        event: parsed.data.event,
        amountIdr: parsed.data.amountIdr,
        ipSummary: summarizeIp(req.ip),
        actorRole: "system",
      });

      if (result.notifyEmail) {
        const userRes = await deps.pool.query<{ email_enc: string }>(
          "SELECT email_enc FROM auth_customer.users WHERE id = $1 LIMIT 1",
          [result.notifyEmail.userId]
        );
        if (userRes.rows[0]) {
          const email = decryptPii(userRes.rows[0].email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
          void deps.notifications
            .sendEmail({
              to: email,
              subject: `Alpha Universal Sneakers — Payment Confirmed (${result.notifyEmail.lookupCode})`,
              text: `Payment of ${formatIdr(result.notifyEmail.totalIdr)} for order ${result.notifyEmail.lookupCode} is confirmed.`,
            })
            .catch(() => undefined);
        }
      }

      const { notifyEmail: _omit, ...body } = result;
      return body;
    });
  });
}
