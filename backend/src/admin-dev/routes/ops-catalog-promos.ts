import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import PDFDocument from "pdfkit";
import { z } from "zod";
import {
  buildCouponTermsSummaryList,
  COUPON_CUSTOMER_NOTE_MAX_LENGTH,
} from "@aus/shared/contracts/checkout";
import {
  BrandOriginSchema,
  DiscountTypeSchema,
  GenderSchema,
  isValidForwardReturnTransition,
  normalizeReturnStatus,
  RETURN_EVIDENCE_CHECKLIST_ITEMS,
  type ReturnLifecycleStatus,
} from "@aus/shared/contracts/common";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import { strictNumberSchema } from "@aus/shared/utils/inputGuards";
import {
  AppError,
  clampCacheTtlSeconds,
  clampTimeoutMs,
  decryptPii,
  encryptPii,
  extractLast4,
  fetchExternalTracking,
  generateNonSequentialId,
  maskSecretPreview,
  parseMultiQueryParam,
  parseOrThrow,
  readPrivateWebp,
  resolveCourierRatesWithCacheAndFallback,
  savePromoBannerWebp,
  summarizeIp,
  testCourierApiConnection,
  type AppEnv,
  type INotificationDeliveryAdapter,
  type IShippingCourierAdapter,
  type IStorageAdapter,
  type NormalizedRateQuote,
  type ShippingApiProvider,
  type ShippingFetchFn,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import { buildCsv, type CsvCellValue } from "../csv.js";
import { buildPrintableHtmlReport } from "../report-export.js";
import type { StaffAuthRealm } from "../auth-realm.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";

export interface OpsCatalogPromosDeps {
  env?: AppEnv;
  pool: Pool;
  redis?: Redis;
  realm: StaffAuthRealm;
  shippingAdapter: IShippingCourierAdapter;
  shippingFetchFn?: ShippingFetchFn;
  storage?: IStorageAdapter;
  notifications?: INotificationDeliveryAdapter;
}

const ServiceTierInputSchema = z
  .object({
    id: z.string().min(8).max(40).optional(),
    tierName: z.string().trim().min(1).max(40),
    pricingMode: z.enum(["flat_idr", "per_kg_idr"]),
    baseRateIdr: strictNumberSchema("Base rate (IDR)", { int: true, min: 0 }),
    etaMinDays: strictNumberSchema("Min ETA days", { int: true, min: 1 }),
    etaMaxDays: strictNumberSchema("Max ETA days", { int: true, min: 1 }),
    isActive: z.boolean().default(true),
  })
  .refine((t) => t.etaMaxDays >= t.etaMinDays, {
    message: "etaMaxDays must be >= etaMinDays",
  });

const SafeHttpUrlSchema = z
  .string()
  .url()
  .refine(
    (v) => {
      try {
        const proto = new URL(v).protocol;
        return proto === "https:" || proto === "http:";
      } catch {
        return false;
      }
    },
    { message: "Tracking URL template must use http:// or https://" }
  );

const CourierRegionSchema = z.enum(["nationwide", "java_bali", "jabodetabek"]);
const CourierTrackingModeSchema = z.enum(["auto_awb", "manual_awb"]);
const CampaignTypeSchema = z.enum(["flash_sale", "promo_banner", "seasonal_drop"]);

const SafeBannerPathSchema = z
  .string()
  .trim()
  .max(260)
  .refine(
    (v) => v.startsWith("/") || v.startsWith("https://") || v.startsWith("http://"),
    { message: "Banner URL must be a relative path or http(s) URL" }
  );

const CreateCourierSchema = z.object({
  courierCode: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(16)
    .regex(/^[A-Z0-9_-]+$/),
  courierName: z.string().trim().min(2).max(60),
  isActive: z.boolean().default(true),
  trackingUrlTemplate: SafeHttpUrlSchema.nullable().optional(),
  coverageRegion: CourierRegionSchema.default("nationwide"),
  trackingMode: CourierTrackingModeSchema.default("auto_awb"),
  priority: z.number().int().min(1).max(99).default(10),
  notes: z.string().trim().max(120).nullable().optional(),
  serviceTiers: z.array(ServiceTierInputSchema).min(1),
});

const UpdateCourierSchema = z.object({
  courierName: z.string().trim().min(2).max(60).optional(),
  isActive: z.boolean().optional(),
  trackingUrlTemplate: SafeHttpUrlSchema.nullable().optional(),
  coverageRegion: CourierRegionSchema.optional(),
  trackingMode: CourierTrackingModeSchema.optional(),
  priority: z.number().int().min(1).max(99).optional(),
  notes: z.string().trim().max(120).nullable().optional(),
  serviceTiers: z.array(ServiceTierInputSchema).min(1).optional(),
});

const BulkCourierRatesSchema = z.object({
  updates: z
    .array(
      z.object({
        tierId: z.string().min(4).max(60),
        baseRateIdr: z.number().int().nonnegative(),
      })
    )
    .min(1)
    .max(100),
});

const CouponSettingsSchema = z.object({
  allowStacking: z.literal(false).default(false),
  defaultPerUserLimit: z.number().int().min(1).max(20),
  expiringSoonDays: z.number().int().min(1).max(180),
  defaultMinOrderIdr: z.number().int().min(0).max(50_000_000),
});

const PromoRulesSchema = z.object({
  maxDiscountPercent: z.number().int().min(1).max(80),
  maxConcurrentActive: z.number().int().min(1).max(20),
  requireBannerPreview: z.boolean(),
  allowCouponOverlap: z.boolean(),
});

const ShippingRulesSchema = z.object({
  defaultRegion: CourierRegionSchema,
  autoAwbEnabled: z.boolean(),
  freeShippingThresholdIdr: z.number().int().min(0).max(100_000_000),
  insuranceRequiredAboveIdr: z.number().int().min(0).max(100_000_000),
});

const DEFAULT_COUPON_SETTINGS = {
  allowStacking: false as const,
  defaultPerUserLimit: 1,
  expiringSoonDays: 30,
  defaultMinOrderIdr: 0,
};

const DEFAULT_PROMO_RULES = {
  maxDiscountPercent: 50,
  maxConcurrentActive: 3,
  requireBannerPreview: false,
  allowCouponOverlap: false,
};

const DEFAULT_SHIPPING_RULES = {
  defaultRegion: "nationwide" as const,
  autoAwbEnabled: true,
  freeShippingThresholdIdr: 1_500_000,
  insuranceRequiredAboveIdr: 2_000_000,
};

const DEFAULT_SHOE_BOX = {
  lengthCm: 33,
  widthCm: 23,
  heightCm: 13,
  weightGrams: 1100,
};

const CouponTermsJsonSchema = z
  .object({
    firstOrderOnly: z.boolean().optional(),
    perCustomerLimit: z.number().int().min(1).max(20).optional(),
    customRules: z.string().trim().max(300).optional(),
  })
  .default({});

const CouponReportFormatSchema = z.enum(["csv", "html", "pdf"]).default("csv");

const CreateCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/),
    termsSummary: z.string().trim().max(240).optional(),
    discountType: DiscountTypeSchema,
    discountValue: strictNumberSchema("Discount value", { int: true, min: 1 }),
    maxDiscountIdr: strictNumberSchema("Max discount (IDR)", { int: true, min: 0 }).nullable().optional(),
    minOrderIdr: strictNumberSchema("Minimum order (IDR)", { int: true, min: 0 }).default(0),
    minBuyIdr: strictNumberSchema("Minimum purchase (IDR)", { int: true, min: 0 }).optional(),
    minQty: strictNumberSchema("Minimum quantity", { int: true, min: 1 }).nullable().optional(),
    applicableProductIds: z.array(z.string().min(4).max(64)).max(200).default([]),
    applicableCategories: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
    firstOrderOnly: z.boolean().optional(),
    maxUsesPerCustomer: strictNumberSchema("Max uses per customer", { int: true, min: 1, max: 1000 }).nullable().optional(),
    usageLimit: strictNumberSchema("Usage limit", { int: true, min: 1 }).optional(),
    customerNote: z.string().trim().max(COUPON_CUSTOMER_NOTE_MAX_LENGTH).nullable().optional(),
    termsJson: CouponTermsJsonSchema.optional(),
    scopeOrigin: BrandOriginSchema.nullable().optional(),
    scopeGender: GenderSchema.nullable().optional(),
    scopeBrand: z.string().trim().max(60).nullable().optional(),
    perUserLimit: strictNumberSchema("Per-user limit", { int: true, min: 1 }).default(1),
    globalUsageLimit: strictNumberSchema("Global usage limit", { int: true, min: 1 }).optional(),
    startsAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    isActive: z.boolean().default(true),
    isDraft: z.boolean().default(false),
  })
  .refine((c) => Date.parse(c.expiresAt) > Date.parse(c.startsAt), {
    message: "Coupon expiresAt must be after startsAt",
  })
  .refine((c) => c.discountType !== "percentage" || c.discountValue <= 100, {
    message: "Percentage discount cannot exceed 100%",
  })
  .refine((c) => (c.usageLimit ?? c.globalUsageLimit ?? 0) >= 1, {
    message: "Total campaign redemption cap must be at least 1",
  });

const UpdateCouponSchema = z.object({
  termsSummary: z.string().trim().max(240).optional(),
  discountValue: strictNumberSchema("Discount value", { int: true, min: 1 }).optional(),
  maxDiscountIdr: strictNumberSchema("Max discount (IDR)", { int: true, min: 0 }).nullable().optional(),
  minOrderIdr: strictNumberSchema("Minimum order (IDR)", { int: true, min: 0 }).optional(),
  minBuyIdr: strictNumberSchema("Minimum purchase (IDR)", { int: true, min: 0 }).optional(),
  minQty: strictNumberSchema("Minimum quantity", { int: true, min: 1 }).nullable().optional(),
  applicableProductIds: z.array(z.string().min(4).max(64)).max(200).optional(),
  applicableCategories: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  firstOrderOnly: z.boolean().optional(),
  maxUsesPerCustomer: strictNumberSchema("Max uses per customer", { int: true, min: 1, max: 1000 }).nullable().optional(),
  usageLimit: strictNumberSchema("Usage limit", { int: true, min: 1 }).optional(),
  customerNote: z.string().trim().max(COUPON_CUSTOMER_NOTE_MAX_LENGTH).nullable().optional(),
  termsJson: CouponTermsJsonSchema.optional(),
  perUserLimit: strictNumberSchema("Per-user limit", { int: true, min: 1 }).optional(),
  globalUsageLimit: strictNumberSchema("Global usage limit", { int: true, min: 1 }).optional(),
  startsAt: z.string().datetime().optional(),
  expiresAt: z.string().datetime().optional(),
  isActive: z.boolean().optional(),
  isDraft: z.boolean().optional(),
});

const ReturnPolicySchema = z.object({
  windowDays: z.number().int().min(1).max(90),
  eligibleConditions: z.array(z.string().trim().min(2).max(80)).min(1).max(12),
  allowSizeExchange: z.boolean(),
  allowRefund: z.boolean(),
  restockingFeeIdr: z.number().int().min(0).max(500_000),
});

const DEFAULT_RETURN_POLICY = {
  windowDays: 7,
  eligibleConditions: ["unworn", "original_box", "tags_attached"],
  allowSizeExchange: true,
  allowRefund: true,
  restockingFeeIdr: 0,
};

const ReturnDecisionSchema = z.object({
  status: z
    .enum([
      "pending_review",
      "reviewing",
      "done_review",
      "packing",
      "shipping",
      "approved",
      "rejected",
      "return_shipped",
      "return_received",
      "replacement_shipped",
      "completed",
      "refunded",
      "delivered",
    ])
    .optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  evidenceChecklist: z.record(z.string(), z.boolean()).optional(),
  requestedVariantId: z.string().min(8).max(40).optional(),
  customerReturnAwb: z.string().trim().max(40).optional(),
  replacementAwb: z.string().trim().max(40).optional(),
  restockOriginal: z.boolean().default(false),
});

const ReturnVerifyEvidenceSchema = z.object({
  checklist: z.record(z.string(), z.boolean()).default({}),
  verdict: z.enum(["valid", "invalid"]),
  notes: z.string().trim().max(2000).optional(),
});

const FlashSaleItemInputSchema = z.object({
  productId: z.string().min(6).max(40),
  promoPriceIdr: z.number().int().positive().nullable().optional(),
  discountPercent: z.number().int().min(1).max(80).nullable().optional(),
});

const PricingModeSchema = z.enum(["uniform_percent", "per_shoe_price"]);

const UploadBannerBodySchema = z.object({
  filename: z.string().trim().min(1).max(160).optional(),
  mimeType: z.string().trim().max(80).optional(),
  dataBase64: z.string().min(8).max(8 * 1024 * 1024),
});

const CreateFlashSaleSchema = z
  .object({
    promoSlug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    title: z.string().trim().min(3).max(120),
    subtitle: z.string().trim().max(120).optional(),
    bannerSubtitle: z.string().trim().min(1).max(200).default("Limited-time scheduled flash sale"),
    bannerImagePath: z.string().trim().max(260).nullable().optional(),
    bannerUrl: SafeBannerPathSchema.nullable().optional(),
    promoBannerUrl: SafeBannerPathSchema.nullable().optional(),
    showOnHomepage: z.boolean().default(true),
    pricingMode: PricingModeSchema.default("uniform_percent"),
    perCustomerLimit: z.number().int().min(1).max(20).nullable().optional(),
    campaignType: CampaignTypeSchema.default("flash_sale"),
    discountPercent: z.number().int().min(1).max(80).default(15),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    status: z.enum(["scheduled", "active", "ended", "cancelled"]).default("scheduled"),
    isDraft: z.boolean().default(false),
    productIds: z.array(z.string().min(6).max(40)).default([]),
    items: z.array(FlashSaleItemInputSchema).optional(),
  })
  .refine((p) => Date.parse(p.endsAt) > Date.parse(p.startsAt), {
    message: "Flash sale endsAt must be after startsAt",
  });

const UpdateFlashSaleSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  subtitle: z.string().trim().max(120).optional(),
  bannerSubtitle: z.string().trim().min(1).max(200).optional(),
  bannerImagePath: z.string().trim().max(260).nullable().optional(),
  bannerUrl: SafeBannerPathSchema.nullable().optional(),
  promoBannerUrl: SafeBannerPathSchema.nullable().optional(),
  showOnHomepage: z.boolean().optional(),
  pricingMode: PricingModeSchema.optional(),
  perCustomerLimit: z.number().int().min(1).max(20).nullable().optional(),
  campaignType: CampaignTypeSchema.optional(),
  discountPercent: z.number().int().min(1).max(80).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  status: z.enum(["scheduled", "active", "ended", "cancelled"]).optional(),
  isDraft: z.boolean().optional(),
  paused: z.boolean().optional(),
  endEarly: z.boolean().optional(),
  productIds: z.array(z.string().min(6).max(40)).optional(),
  items: z.array(FlashSaleItemInputSchema).optional(),
});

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
  terms_json?: Record<string, unknown> | null;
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
  discount_given_idr?: string | number | null;
}

interface ReturnRequestRow {
  id: string;
  request_code: string;
  return_code?: string | null;
  source_ticket_id?: string | null;
  review_notes?: string | null;
  evidence_checklist_json?: Record<string, boolean> | null;
  review_started_at?: Date | null;
  review_started_by_staff_id?: string | null;
  evidence_verdict?: "valid" | "invalid" | null;
  evidence_verdict_notes?: string | null;
  evidence_verified_at?: Date | null;
  evidence_verified_by_staff_id?: string | null;
  listed_in_returns_queue?: boolean | null;
  claimed_evidence_attachment_ids?: string[] | null;
  resolution_status?: string | null;
  order_id: string;
  order_item_id: string;
  user_id: string;
  request_type: "refund" | "size_exchange";
  requested_variant_id: string | null;
  reason: string;
  proof_photos_json: string[];
  status: string;
  customer_return_awb: string | null;
  replacement_awb: string | null;
  restocked_original: boolean;
  created_at: Date;
  updated_at: Date;
}

function formatStaffRoleLabel(role: string | null | undefined): string {
  switch (role) {
    case "admin_manager":
      return "Admin Manager";
    case "ordinary_admin":
      return "Basic Admin";
    case "developer":
      return "Developer";
    case "customer":
      return "Customer";
    default:
      return role ?? "Staff";
  }
}

function areChecklistsEqual(
  a: Record<string, boolean> | null | undefined,
  b: Record<string, boolean> | null | undefined
): boolean {
  const lhs = a && typeof a === "object" ? a : {};
  const rhs = b && typeof b === "object" ? b : {};
  const keys = new Set([...Object.keys(lhs), ...Object.keys(rhs)]);
  for (const k of keys) {
    if (Boolean(lhs[k]) !== Boolean(rhs[k])) return false;
  }
  return true;
}

function mapReturnEventType(status: ReturnLifecycleStatus): string {
  switch (status) {
    case "reviewing":
      return "review_started";
    case "packing":
      return "moved_to_packing";
    case "shipping":
      return "shipped";
    case "delivered":
      return "delivered";
    case "refunded":
      return "refunded";
    case "rejected":
      return "rejected";
    default:
      return status;
  }
}

interface FlashSaleRow {
  id: string;
  promo_slug: string;
  title: string;
  subtitle?: string | null;
  banner_subtitle: string;
  banner_image_path: string | null;
  banner_url?: string | null;
  promo_banner_url?: string | null;
  show_on_homepage?: boolean;
  pricing_mode?: "uniform_percent" | "per_shoe_price";
  per_customer_limit?: number | null;
  is_draft?: boolean;
  campaign_type?: "flash_sale" | "promo_banner" | "seasonal_drop";
  paused_at?: Date | null;
  discount_percent: number;
  starts_at: Date;
  ends_at: Date;
  status: "scheduled" | "active" | "ended" | "cancelled";
  target_product_ids_json: string[];
  attributed_revenue_idr?: string | number | null;
  promo_order_count?: string | number | null;
  created_at: Date;
}

interface FlashSaleEnrichedItem {
  productId: string;
  skuBaseCode: string;
  name: string;
  brand: string;
  image: string | null;
  regularPriceIdr: number;
  promoPriceIdr: number;
  discountPercent: number;
  stockAvailable: number;
}

function formatCoupon(c: CouponRow) {
  const minBuy = Math.max(Number(c.min_buy_idr ?? 0), Number(c.min_order_idr ?? 0));
  const applicableProductIds = Array.isArray(c.applicable_product_ids) ? c.applicable_product_ids : [];
  const applicableCategories = Array.isArray(c.applicable_categories) ? c.applicable_categories : [];
  const minQty = c.min_qty !== null && c.min_qty !== undefined ? Number(c.min_qty) : null;
  const legacyTerms = c.terms_json && typeof c.terms_json === "object" ? c.terms_json : {};
  const firstOrderOnly = Boolean(c.first_order_only) || legacyTerms.firstOrderOnly === true;
  const maxUsesPerCustomer =
    c.max_uses_per_customer !== null && c.max_uses_per_customer !== undefined
      ? Number(c.max_uses_per_customer)
      : c.per_user_limit;
  const customerNote =
    typeof c.customer_note === "string" && c.customer_note.trim().length > 0
      ? c.customer_note.trim()
      : null;
  const termsSummaryList = buildCouponTermsSummaryList({
    minBuyIdr: minBuy,
    minQty,
    applicableProductIds,
    applicableCategories,
    firstOrderOnly,
    maxUsesPerCustomer,
    scopeOrigin: c.scope_origin,
    scopeGender: c.scope_gender,
    scopeBrand: c.scope_brand,
  });
  return {
    id: c.id,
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
    usageLimit: c.global_usage_limit,
    customerNote,
    termsSummaryList,
    termsJson: {
      ...legacyTerms,
      firstOrderOnly,
      perCustomerLimit: maxUsesPerCustomer,
    },
    scopeOrigin: c.scope_origin,
    scopeGender: c.scope_gender,
    scopeBrand: c.scope_brand,
    perUserLimit: maxUsesPerCustomer,
    globalUsageLimit: c.global_usage_limit,
    globalUsedCount: c.global_used_count,
    discountGivenIdr: Number(c.discount_given_idr ?? 0),
    startsAt: new Date(c.starts_at).toISOString(),
    expiresAt: new Date(c.expires_at).toISOString(),
    startsAtWib: formatDateWib(c.starts_at, false),
    expiresAtWib: formatDateWib(c.expires_at, false),
    isActive: c.is_active,
    isDraft: Boolean(c.is_draft),
  };
}

async function renderCouponPdfBuffer(
  title: string,
  subtitle: string,
  headers: string[],
  rows: CsvCellValue[][]
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, layout: "landscape" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(15).font("Helvetica-Bold").text(title);
    doc.fontSize(9).font("Helvetica").text(`${subtitle} | Generated ${formatDateWib(new Date(), true)}`);
    doc.moveDown(0.75);
    doc.fontSize(8).font("Helvetica-Bold").text(headers.join(" | "));
    doc.moveDown(0.3);
    doc.font("Helvetica");
    for (const row of rows.slice(0, 300)) {
      doc.text(row.map((c) => (c === null || c === undefined ? "" : String(c))).join(" | ").slice(0, 260));
      if (doc.y > 540) doc.addPage();
    }
    doc.end();
  });
}

function formatFlashSale(f: FlashSaleRow, items: FlashSaleEnrichedItem[] = [], nowMs = Date.now()) {
  const isDraft = Boolean(f.is_draft);
  const isPaused = Boolean(f.paused_at);
  const startMs = new Date(f.starts_at).getTime();
  const endMs = new Date(f.ends_at).getTime();
  let effectiveStatus: "draft" | "scheduled" | "live" | "paused" | "ended" | "cancelled";
  if (isDraft) {
    effectiveStatus = "draft";
  } else if (f.status === "cancelled") {
    effectiveStatus = "cancelled";
  } else if (f.status === "ended" || (Number.isFinite(endMs) && endMs <= nowMs)) {
    effectiveStatus = "ended";
  } else if (isPaused) {
    effectiveStatus = "paused";
  } else if (f.status === "active" && startMs <= nowMs && endMs > nowMs) {
    effectiveStatus = "live";
  } else if (f.status === "scheduled" || startMs > nowMs) {
    effectiveStatus = "scheduled";
  } else {
    effectiveStatus = "live";
  }
  const resolvedBanner = f.promo_banner_url ?? f.banner_url ?? f.banner_image_path ?? null;
  const resolvedSubtitle = f.subtitle ?? f.banner_subtitle;
  const pairStockTotal = items.reduce((s, it) => s + it.stockAvailable, 0);
  return {
    id: f.id,
    promoSlug: f.promo_slug,
    title: f.title,
    subtitle: resolvedSubtitle,
    bannerSubtitle: resolvedSubtitle,
    bannerImagePath: f.banner_image_path,
    bannerUrl: resolvedBanner,
    promoBannerUrl: resolvedBanner,
    showOnHomepage: f.show_on_homepage ?? true,
    pricingMode: f.pricing_mode ?? "uniform_percent",
    perCustomerLimit: f.per_customer_limit ?? null,
    isDraft,
    campaignType: f.campaign_type ?? "flash_sale",
    discountPercent: f.discount_percent,
    startsAt: new Date(f.starts_at).toISOString(),
    endsAt: new Date(f.ends_at).toISOString(),
    startsAtWib: formatDateWib(f.starts_at, true),
    endsAtWib: formatDateWib(f.ends_at, true),
    status: f.status,
    effectiveStatus,
    isPaused,
    pausedAt: f.paused_at ? new Date(f.paused_at).toISOString() : null,
    attributedRevenueIdr: Number(f.attributed_revenue_idr ?? 0),
    promoOrderCount: Number(f.promo_order_count ?? 0),
    pairStockTotal,
    productIds: items.length > 0
      ? items.map((i) => i.productId)
      : Array.isArray(f.target_product_ids_json)
        ? f.target_product_ids_json
        : [],
    items,
  };
}

export async function registerOpsCatalogPromosRoutes(
  app: FastifyInstance,
  deps: OpsCatalogPromosDeps
): Promise<void> {
  // =========================================================
  // 1. COURIERS CRUD (FR-11 — IShippingCourierAdapter)
  // =========================================================
  app.get("/api/ops/couriers", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const rawQ = (req.query ?? {}) as { region?: unknown; tracking?: unknown; status?: unknown };
    const regionFilter = parseMultiQueryParam(rawQ.region);
    const trackingFilter = parseMultiQueryParam(rawQ.tracking);
    const statusFilter = parseMultiQueryParam(rawQ.status);
    const [couriers, metaRes, apiSummaryRes] = await Promise.all([
      deps.shippingAdapter.listCouriers({ activeOnly: false }),
      deps.pool.query<{
        id: string;
        coverage_region: string | null;
        tracking_mode: string | null;
        priority: number | null;
        notes: string | null;
        storefront_status: "pending_approval" | "live" | "paused";
        deleted_at: Date | null;
        unpublished_changes_json: Record<string, unknown> | null;
        approved_by_staff_id: string | null;
        approved_at: Date | null;
        updated_at: Date | null;
      }>(
        `SELECT id, coverage_region, tracking_mode, priority, notes,
                storefront_status, deleted_at, unpublished_changes_json,
                approved_by_staff_id, approved_at, updated_at
         FROM commerce.couriers`
      ),
      deps.pool.query<{
        courier_id: string;
        api_enabled: boolean;
        provider: ShippingApiProvider | null;
        last_test_status: string | null;
      }>(
        `SELECT courier_id, api_enabled, provider, last_test_status
         FROM commerce.courier_api_configs`
      ),
    ]);
    const metaById = new Map(metaRes.rows.map((r) => [r.id, r]));
    const apiById = new Map(apiSummaryRes.rows.map((r) => [r.courier_id, r]));
    const enriched = couriers
      .map((c) => {
        const meta = metaById.get(c.id);
        const api = apiById.get(c.id);
        return {
          ...c,
          coverageRegion: meta?.coverage_region ?? "nationwide",
          trackingMode: meta?.tracking_mode ?? "auto_awb",
          priority: meta?.priority ?? 10,
          notes: meta?.notes ?? null,
          storefrontStatus: meta?.storefront_status ?? c.storefrontStatus ?? "pending_approval",
          deletedAt: meta?.deleted_at ? new Date(meta.deleted_at).toISOString() : null,
          unpublishedChanges: meta?.unpublished_changes_json ?? null,
          approvedByStaffId: meta?.approved_by_staff_id ?? null,
          approvedAt: meta?.approved_at ? new Date(meta.approved_at).toISOString() : null,
          updatedAt: meta?.updated_at ? new Date(meta.updated_at).toISOString() : null,
          externalApiSummary: {
            apiEnabled: Boolean(api?.api_enabled),
            provider: api?.provider ?? null,
            lastTestStatus: api?.last_test_status ?? null,
          },
        };
      })
      .filter((c) => {
        if (regionFilter && !regionFilter.includes(c.coverageRegion)) return false;
        if (trackingFilter && !trackingFilter.includes(c.trackingMode)) return false;
        if (statusFilter) {
          const isDeleted = Boolean(c.deletedAt);
          const derived = isDeleted ? "archived" : c.storefrontStatus;
          const legacyActive = !isDeleted && c.isActive && c.storefrontStatus === "live";
          const matchesDerived = statusFilter.includes(derived);
          const matchesLegacyActive = statusFilter.includes("active") && legacyActive;
          const matchesLegacyInactive = statusFilter.includes("inactive") && !legacyActive;
          if (!matchesDerived && !matchesLegacyActive && !matchesLegacyInactive) return false;
        }
        return true;
      })
      .sort((a, b) => a.priority - b.priority || a.courierName.localeCompare(b.courierName));
    return { couriers: enriched };
  });

  app.get("/api/ops/couriers/settings", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'shipping_rules' LIMIT 1"
    );
    const row = res.rows[0];
    return {
      settings: row?.value_json ?? DEFAULT_SHIPPING_RULES,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.get("/api/ops/couriers/default-box", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'default_shoe_box' LIMIT 1"
    );
    const row = res.rows[0];
    return {
      defaultShoeBox: row?.value_json ?? DEFAULT_SHOE_BOX,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/couriers/settings", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "SHIPPING-RULES");
    const body = parseOrThrow(ShippingRulesSchema, req.body);

    const prevRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'shipping_rules' LIMIT 1"
    );
    const previous = prevRes.rows[0]?.value_json ?? DEFAULT_SHIPPING_RULES;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query<{ value_json: unknown; updated_at: Date }>(
        `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
         VALUES ('shipping_rules', $1::jsonb, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING value_json, updated_at`,
        [JSON.stringify(body), staff.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "SHIPPING_RULES_UPDATED",
        targetType: "platform_setting",
        targetId: "shipping_rules",
        beforeJson: previous,
        afterJson: body,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return {
        settings: upd.rows[0]!.value_json,
        updatedAt: new Date(upd.rows[0]!.updated_at).toISOString(),
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch("/api/ops/couriers/bulk-rates", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "BULK-RATES");
    const body = parseOrThrow(BulkCourierRatesSchema, req.body);

    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const updatedTierIds: string[] = [];
      const stagedTierUpdates = new Map<string, Array<{ tierId: string; baseRateIdr: number }>>();
      for (const item of body.updates) {
        const tierLookup = await client.query<{
          tier_id: string;
          courier_id: string;
          courier_code: string;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
          unpublished_changes_json: Record<string, unknown> | null;
        }>(
          `SELECT t.id AS tier_id, c.id AS courier_id, c.courier_code,
                  c.storefront_status, c.deleted_at, c.unpublished_changes_json
           FROM commerce.courier_service_tiers t
           JOIN commerce.couriers c ON c.id = t.courier_id
           WHERE t.id = $1
           FOR UPDATE OF c`,
          [item.tierId]
        );
        const row = tierLookup.rows[0];
        if (!row) continue;
        if (row.deleted_at) {
          throw new AppError(409, "COURIER_SOFT_DELETED", `Courier "${row.courier_code}" is archived. Restore it before updating rates.`);
        }
        if (row.storefront_status === "live") {
          const list = stagedTierUpdates.get(row.courier_id) ?? [];
          list.push(item);
          stagedTierUpdates.set(row.courier_id, list);
          updatedTierIds.push(row.tier_id);
        } else {
          await client.query(
            `UPDATE commerce.courier_service_tiers
             SET base_rate_idr = $2
             WHERE id = $1`,
            [row.tier_id, item.baseRateIdr]
          );
          updatedTierIds.push(row.tier_id);
        }
      }
      for (const [courierId, rateChanges] of stagedTierUpdates.entries()) {
        const crrRes = await client.query<{
          unpublished_changes_json: Record<string, unknown> | null;
        }>("SELECT unpublished_changes_json FROM commerce.couriers WHERE id = $1 FOR UPDATE", [courierId]);
        const tierRows = await client.query<{
          id: string;
          tier_name: string;
          pricing_mode: "flat_idr" | "per_kg_idr";
          base_rate_idr: string | number;
          eta_min_days: number;
          eta_max_days: number;
          is_active: boolean;
        }>("SELECT * FROM commerce.courier_service_tiers WHERE courier_id = $1 ORDER BY base_rate_idr ASC", [courierId]);
        const prevStaged = crrRes.rows[0]?.unpublished_changes_json ?? {};
        const prevStagedTiers = Array.isArray(prevStaged.serviceTiers)
          ? (prevStaged.serviceTiers as Array<Record<string, unknown>>)
          : tierRows.rows.map((t) => ({
              id: t.id,
              tierName: t.tier_name,
              pricingMode: t.pricing_mode,
              baseRateIdr: Number(t.base_rate_idr),
              etaMinDays: t.eta_min_days,
              etaMaxDays: t.eta_max_days,
              isActive: t.is_active,
            }));
        const rateMap = new Map(rateChanges.map((r) => [r.tierId, r.baseRateIdr]));
        const nextStagedTiers = prevStagedTiers.map((t) =>
          typeof t.id === "string" && rateMap.has(t.id)
            ? { ...t, baseRateIdr: rateMap.get(t.id)! }
            : t
        );
        await client.query(
          "UPDATE commerce.couriers SET unpublished_changes_json = $2::jsonb, updated_at = NOW() WHERE id = $1",
          [courierId, JSON.stringify({ ...prevStaged, serviceTiers: nextStagedTiers })]
        );
      }
      if (updatedTierIds.length === 0) {
        throw new AppError(404, "TIER_NOT_FOUND", "No matching courier service tiers found");
      }
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: stagedTierUpdates.size > 0 ? "COURIER_RATES_STAGED" : "COURIER_RATES_BULK_UPDATED",
        targetType: "courier_service_tiers",
        targetId: `BULK:${updatedTierIds.length}`,
        beforeJson: null,
        afterJson: { updates: body.updates, updatedTierIds, stagedCourierCount: stagedTierUpdates.size },
        ipSummary,
      });
      await client.query("COMMIT");
      return { updatedCount: updatedTierIds.length, updatedTierIds, stagedCourierCount: stagedTierUpdates.size };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/couriers", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const rawCode =
      req.body && typeof req.body === "object" && "courierCode" in req.body
        ? String((req.body as Record<string, unknown>).courierCode ?? "")
            .trim()
            .toUpperCase()
        : "";
    if (rawCode.length >= 2) {
      assertTypedConfirmation(extractTypedConfirmationToken(req), rawCode);
    }

    const body = parseOrThrow(CreateCourierSchema, req.body);
    assertTypedConfirmation(extractTypedConfirmationToken(req), body.courierCode);

    const dup = await deps.pool.query(
      "SELECT id FROM commerce.couriers WHERE courier_code = $1 LIMIT 1",
      [body.courierCode]
    );
    if (dup.rows[0]) {
      throw new AppError(409, "DUPLICATE_COURIER", `Courier code "${body.courierCode}" already exists`);
    }

    const courierId = `crr_${generateNonSequentialId(18)}`;
    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      // v1.12.0 Wave 5 (C3A/C5A): newly created couriers ALWAYS enter pending_approval;
      // never directly live on Customer Checkout until explicitly applied from /admin/couriers.
      await client.query(
        `INSERT INTO commerce.couriers (
           id, courier_code, courier_name, is_active, storefront_status,
           deleted_at, unpublished_changes_json, approved_by_staff_id, approved_at,
           tracking_url_template, coverage_region, tracking_mode, priority, notes
         ) VALUES ($1,$2,$3,TRUE,'pending_approval',NULL,NULL,NULL,NULL,$4,$5,$6,$7,$8)`,
        [
          courierId,
          body.courierCode,
          body.courierName,
          body.trackingUrlTemplate ?? null,
          body.coverageRegion,
          body.trackingMode,
          body.priority,
          body.notes ?? null,
        ]
      );

      const tiers = [];
      for (const t of body.serviceTiers) {
        const tierId = t.id ?? `ctr_${generateNonSequentialId(18)}`;
        await client.query(
          `INSERT INTO commerce.courier_service_tiers (
             id, courier_id, tier_name, pricing_mode, base_rate_idr, eta_min_days, eta_max_days, is_active
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            tierId,
            courierId,
            t.tierName,
            t.pricingMode,
            t.baseRateIdr,
            t.etaMinDays,
            t.etaMaxDays,
            t.isActive,
          ]
        );
        tiers.push({ ...t, id: tierId });
      }

      const created = {
        id: courierId,
        courierCode: body.courierCode,
        courierName: body.courierName,
        isActive: true,
        storefrontStatus: "pending_approval" as const,
        deletedAt: null,
        unpublishedChanges: null,
        approvedByStaffId: null,
        approvedAt: null,
        coverageRegion: body.coverageRegion,
        trackingMode: body.trackingMode,
        priority: body.priority,
        notes: body.notes ?? null,
        ...(body.trackingUrlTemplate ? { trackingUrlTemplate: body.trackingUrlTemplate } : {}),
        serviceTiers: tiers,
      };

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "COURIER_CREATED",
        targetType: "courier",
        targetId: body.courierCode,
        beforeJson: null,
        afterJson: created,
        ipSummary,
      });

      await client.query("COMMIT");
      return reply.status(201).send({ courier: created });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<{
        id: string;
        courier_code: string;
        courier_name: string;
        is_active: boolean;
        storefront_status: "pending_approval" | "live" | "paused";
        deleted_at: Date | null;
        unpublished_changes_json: Record<string, unknown> | null;
        tracking_url_template: string | null;
        coverage_region: string | null;
        tracking_mode: string | null;
        priority: number | null;
        notes: string | null;
      }>("SELECT * FROM commerce.couriers WHERE id = $1 LIMIT 1", [req.params.courierId]);
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }
      if (existing.deleted_at) {
        throw new AppError(
          409,
          "COURIER_SOFT_DELETED",
          `Courier "${existing.courier_code}" is archived. Restore it before editing.`
        );
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.courier_code);
      const body = parseOrThrow(UpdateCourierSchema, req.body);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        if (existing.storefront_status === "live") {
          // v1.12.0 Wave 5 (E1): edits to a live courier stage in unpublished_changes_json
          // while Customer Checkout continues serving the approved live columns until re-confirmed.
          const mergedStaged: Record<string, unknown> = {
            ...(existing.unpublished_changes_json ?? {}),
            ...(body.courierName !== undefined ? { courierName: body.courierName } : {}),
            ...(body.trackingUrlTemplate !== undefined
              ? { trackingUrlTemplate: body.trackingUrlTemplate }
              : {}),
            ...(body.coverageRegion !== undefined ? { coverageRegion: body.coverageRegion } : {}),
            ...(body.trackingMode !== undefined ? { trackingMode: body.trackingMode } : {}),
            ...(body.priority !== undefined ? { priority: body.priority } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
            ...(body.serviceTiers !== undefined ? { serviceTiers: body.serviceTiers } : {}),
          };
          await client.query(
            `UPDATE commerce.couriers
             SET unpublished_changes_json = $2::jsonb,
                 updated_at = NOW()
             WHERE id = $1`,
            [existing.id, JSON.stringify(mergedStaged)]
          );
          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "COURIER_CHANGES_STAGED",
            targetType: "courier",
            targetId: existing.courier_code,
            beforeJson: {
              courierName: existing.courier_name,
              unpublishedChanges: existing.unpublished_changes_json,
            },
            afterJson: { unpublishedChanges: mergedStaged },
            ipSummary,
          });
        } else {
          await client.query(
            `UPDATE commerce.couriers
             SET courier_name = $2,
                 tracking_url_template = $3,
                 coverage_region = $4,
                 tracking_mode = $5,
                 priority = $6,
                 notes = $7,
                 updated_at = NOW()
             WHERE id = $1`,
            [
              existing.id,
              body.courierName ?? existing.courier_name,
              body.trackingUrlTemplate !== undefined
                ? body.trackingUrlTemplate
                : existing.tracking_url_template,
              body.coverageRegion ?? existing.coverage_region ?? "nationwide",
              body.trackingMode ?? existing.tracking_mode ?? "auto_awb",
              body.priority ?? existing.priority ?? 10,
              body.notes !== undefined ? body.notes : existing.notes,
            ]
          );

          if (body.serviceTiers) {
            const keptIds: string[] = [];
            for (const t of body.serviceTiers) {
              const tierId = t.id ?? `ctr_${generateNonSequentialId(18)}`;
              keptIds.push(tierId);
              await client.query(
                `INSERT INTO commerce.courier_service_tiers (
                   id, courier_id, tier_name, pricing_mode, base_rate_idr, eta_min_days, eta_max_days, is_active
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                 ON CONFLICT (id) DO UPDATE SET
                   tier_name = EXCLUDED.tier_name,
                   pricing_mode = EXCLUDED.pricing_mode,
                   base_rate_idr = EXCLUDED.base_rate_idr,
                   eta_min_days = EXCLUDED.eta_min_days,
                   eta_max_days = EXCLUDED.eta_max_days,
                   is_active = EXCLUDED.is_active`,
                [
                  tierId,
                  existing.id,
                  t.tierName,
                  t.pricingMode,
                  t.baseRateIdr,
                  t.etaMinDays,
                  t.etaMaxDays,
                  t.isActive,
                ]
              );
            }
            await client.query(
              `UPDATE commerce.courier_service_tiers
               SET is_active = FALSE
               WHERE courier_id = $1 AND id <> ALL($2::text[])`,
              [existing.id, keptIds]
            );
          }

          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "COURIER_UPDATED",
            targetType: "courier",
            targetId: existing.courier_code,
            beforeJson: existing,
            afterJson: body,
            ipSummary,
          });
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      const metaRes = await deps.pool.query<{
        coverage_region: string | null;
        tracking_mode: string | null;
        priority: number | null;
        notes: string | null;
      }>(
        "SELECT coverage_region, tracking_mode, priority, notes FROM commerce.couriers WHERE id = $1 LIMIT 1",
        [existing.id]
      );
      const found = all.find((c) => c.id === existing.id);
      const meta = metaRes.rows[0];
      return {
        courier: found
          ? {
              ...found,
              coverageRegion: meta?.coverage_region ?? "nationwide",
              trackingMode: meta?.tracking_mode ?? "auto_awb",
              priority: meta?.priority ?? 10,
              notes: meta?.notes ?? null,
            }
          : undefined,
      };
    }
  );

  // Apply to Checkout (pending_approval/paused -> live) OR Apply Staged E1 Changes (live w/ unpublishedChanges)
  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/apply",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      let appliedCode = "";
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          courier_code: string;
          courier_name: string;
          is_active: boolean;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
          unpublished_changes_json: Record<string, unknown> | null;
          tracking_url_template: string | null;
          coverage_region: string | null;
          tracking_mode: string | null;
          priority: number | null;
          notes: string | null;
        }>("SELECT * FROM commerce.couriers WHERE id = $1 FOR UPDATE", [req.params.courierId]);
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
        }
        if (existing.deleted_at) {
          throw new AppError(
            409,
            "COURIER_SOFT_DELETED",
            `Courier "${existing.courier_code}" is archived. Restore it before applying to Checkout.`
          );
        }
        appliedCode = existing.courier_code;
        assertTypedConfirmation(extractTypedConfirmationToken(req), `APPLY ${existing.courier_code}`);

        const staged = existing.unpublished_changes_json;
        const nextName =
          staged && typeof staged.courierName === "string"
            ? staged.courierName
            : existing.courier_name;
        const nextTrackingUrl =
          staged && "trackingUrlTemplate" in staged
            ? (staged.trackingUrlTemplate as string | null)
            : existing.tracking_url_template;
        const nextRegion =
          staged && typeof staged.coverageRegion === "string"
            ? staged.coverageRegion
            : existing.coverage_region ?? "nationwide";
        const nextTrackingMode =
          staged && typeof staged.trackingMode === "string"
            ? staged.trackingMode
            : existing.tracking_mode ?? "auto_awb";
        const nextPriority =
          staged && typeof staged.priority === "number"
            ? staged.priority
            : existing.priority ?? 10;
        const nextNotes =
          staged && "notes" in staged
            ? (staged.notes as string | null)
            : existing.notes;

        await client.query(
          `UPDATE commerce.couriers
           SET courier_name = $2,
               tracking_url_template = $3,
               coverage_region = $4,
               tracking_mode = $5,
               priority = $6,
               notes = $7,
               is_active = TRUE,
               storefront_status = 'live',
               unpublished_changes_json = NULL,
               approved_by_staff_id = $8,
               approved_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [
            existing.id,
            nextName,
            nextTrackingUrl,
            nextRegion,
            nextTrackingMode,
            nextPriority,
            nextNotes,
            staff.id,
          ]
        );

        if (staged && Array.isArray(staged.serviceTiers)) {
          const parsedTiers = parseOrThrow(
            z.array(ServiceTierInputSchema).min(1),
            staged.serviceTiers
          );
          const keptIds: string[] = [];
          for (const t of parsedTiers) {
            const tierId = t.id ?? `ctr_${generateNonSequentialId(18)}`;
            keptIds.push(tierId);
            await client.query(
              `INSERT INTO commerce.courier_service_tiers (
                 id, courier_id, tier_name, pricing_mode, base_rate_idr, eta_min_days, eta_max_days, is_active
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
               ON CONFLICT (id) DO UPDATE SET
                 tier_name = EXCLUDED.tier_name,
                 pricing_mode = EXCLUDED.pricing_mode,
                 base_rate_idr = EXCLUDED.base_rate_idr,
                 eta_min_days = EXCLUDED.eta_min_days,
                 eta_max_days = EXCLUDED.eta_max_days,
                 is_active = EXCLUDED.is_active`,
              [
                tierId,
                existing.id,
                t.tierName,
                t.pricingMode,
                t.baseRateIdr,
                t.etaMinDays,
                t.etaMaxDays,
                t.isActive,
              ]
            );
          }
          await client.query(
            `UPDATE commerce.courier_service_tiers
             SET is_active = FALSE
             WHERE courier_id = $1 AND id <> ALL($2::text[])`,
            [existing.id, keptIds]
          );
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType:
            existing.storefront_status === "live"
              ? "COURIER_CHANGES_APPLIED"
              : "COURIER_APPLIED_TO_CHECKOUT",
          targetType: "courier",
          targetId: existing.courier_code,
          beforeJson: {
            storefrontStatus: existing.storefront_status,
            courierName: existing.courier_name,
            unpublishedChanges: staged,
          },
          afterJson: {
            storefrontStatus: "live",
            courierName: nextName,
            approvedByStaffId: staff.id,
          },
          ipSummary,
        });

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      const metaRes = await deps.pool.query<{
        coverage_region: string | null;
        tracking_mode: string | null;
        priority: number | null;
        notes: string | null;
      }>(
        "SELECT coverage_region, tracking_mode, priority, notes FROM commerce.couriers WHERE courier_code = $1 LIMIT 1",
        [appliedCode]
      );
      const found = all.find((c) => c.courierCode === appliedCode);
      const meta = metaRes.rows[0];
      return {
        courier: found
          ? {
              ...found,
              coverageRegion: meta?.coverage_region ?? "nationwide",
              trackingMode: meta?.tracking_mode ?? "auto_awb",
              priority: meta?.priority ?? 10,
              notes: meta?.notes ?? null,
            }
          : undefined,
      };
    }
  );

  // Pause from Checkout (live -> paused) with atomic min-1 active checkout courier guard
  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/pause",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          courier_code: string;
          is_active: boolean;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
        }>(
          "SELECT id, courier_code, is_active, storefront_status, deleted_at FROM commerce.couriers WHERE id = $1 FOR UPDATE",
          [req.params.courierId]
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
        }
        if (existing.deleted_at) {
          throw new AppError(
            409,
            "COURIER_SOFT_DELETED",
            `Courier "${existing.courier_code}" is archived. Restore it first.`
          );
        }
        assertTypedConfirmation(extractTypedConfirmationToken(req), `PAUSE ${existing.courier_code}`);

        const liveRows = await client.query<{ id: string }>(
          `SELECT id FROM commerce.couriers
           WHERE storefront_status = 'live' AND is_active = TRUE AND deleted_at IS NULL
           FOR UPDATE`
        );
        if (
          existing.storefront_status === "live" &&
          existing.is_active &&
          liveRows.rows.length <= 1
        ) {
          throw new AppError(
            409,
            "MIN_ONE_ACTIVE_COURIER",
            "At least one live courier must remain active for Customer Checkout."
          );
        }

        await client.query(
          "UPDATE commerce.couriers SET storefront_status = 'paused', is_active = FALSE, updated_at = NOW() WHERE id = $1",
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COURIER_PAUSED",
          targetType: "courier",
          targetId: existing.courier_code,
          beforeJson: {
            isActive: existing.is_active,
            storefrontStatus: existing.storefront_status,
          },
          afterJson: { isActive: false, storefrontStatus: "paused" },
          ipSummary,
        });
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      return { courier: all.find((c) => c.id === req.params.courierId) };
    }
  );

  // Restore soft-deleted courier strictly back to pending_approval (never directly live)
  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/restore",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          courier_code: string;
          is_active: boolean;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
        }>(
          "SELECT id, courier_code, is_active, storefront_status, deleted_at FROM commerce.couriers WHERE id = $1 FOR UPDATE",
          [req.params.courierId]
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
        }
        if (!existing.deleted_at) {
          throw new AppError(
            409,
            "COURIER_NOT_DELETED",
            `Courier "${existing.courier_code}" is not archived.`
          );
        }
        assertTypedConfirmation(
          extractTypedConfirmationToken(req),
          `RESTORE ${existing.courier_code}`
        );

        await client.query(
          `UPDATE commerce.couriers
           SET is_active = TRUE,
               deleted_at = NULL,
               storefront_status = 'pending_approval',
               updated_at = NOW()
           WHERE id = $1`,
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COURIER_RESTORED",
          targetType: "courier",
          targetId: existing.courier_code,
          beforeJson: {
            isActive: existing.is_active,
            deletedAt: new Date(existing.deleted_at).toISOString(),
            storefrontStatus: existing.storefront_status,
          },
          afterJson: {
            isActive: true,
            deletedAt: null,
            storefrontStatus: "pending_approval",
          },
          ipSummary,
        });
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      return { courier: all.find((c) => c.id === req.params.courierId) };
    }
  );

  app.delete<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          courier_code: string;
          is_active: boolean;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
        }>(
          "SELECT id, courier_code, is_active, storefront_status, deleted_at FROM commerce.couriers WHERE id = $1 FOR UPDATE",
          [req.params.courierId]
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
        }
        if (existing.deleted_at) {
          throw new AppError(
            409,
            "COURIER_SOFT_DELETED",
            `Courier "${existing.courier_code}" is already archived.`
          );
        }

        const providedToken = extractTypedConfirmationToken(req);
        if (providedToken === `DELETE ${existing.courier_code}`) {
          assertTypedConfirmation(providedToken, `DELETE ${existing.courier_code}`);
        } else {
          assertTypedConfirmation(providedToken, existing.courier_code);
        }

        const liveRows = await client.query<{ id: string }>(
          `SELECT id FROM commerce.couriers
           WHERE storefront_status = 'live' AND is_active = TRUE AND deleted_at IS NULL
           FOR UPDATE`
        );
        if (
          existing.storefront_status === "live" &&
          existing.is_active &&
          liveRows.rows.length <= 1
        ) {
          throw new AppError(
            409,
            "MIN_ONE_ACTIVE_COURIER",
            "At least one live courier must remain active for Customer Checkout."
          );
        }

        await client.query(
          `UPDATE commerce.couriers
           SET is_active = FALSE,
               deleted_at = NOW(),
               storefront_status = 'paused',
               updated_at = NOW()
           WHERE id = $1`,
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COURIER_SOFT_DELETED",
          targetType: "courier",
          targetId: existing.courier_code,
          beforeJson: {
            isActive: existing.is_active,
            storefrontStatus: existing.storefront_status,
            deletedAt: null,
          },
          afterJson: {
            isActive: false,
            storefrontStatus: "paused",
            deletedAt: "SET_NOW",
          },
          ipSummary,
        });
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      return { courier: all.find((c) => c.id === req.params.courierId) };
    }
  );

  // =========================================================
  // 1B. OPTIONAL EXTERNAL SHIPPING COURIER API CONFIG (v1.12.0 Wave 6)
  // =========================================================
  const ShippingApiProviderSchema = z.enum(["biteship", "rajaongkir_v2", "direct_carrier"]);

  const UpsertCourierApiConfigSchema = z
    .object({
      apiEnabled: z.boolean().optional(),
      provider: ShippingApiProviderSchema.nullable().optional(),
      apiKey: z.string().max(512).optional(),
      clearApiKey: z.boolean().optional(),
      usernameCode: z.string().max(256).optional(),
      clearUsernameCode: z.boolean().optional(),
      secondarySecret: z.string().max(512).optional(),
      clearSecondarySecret: z.boolean().optional(),
      providerCourierCode: z.string().trim().max(40).nullable().optional(),
      allowedServiceCodes: z.string().trim().max(240).nullable().optional(),
      originPostalCode: z
        .string()
        .trim()
        .refine((v) => v === "" || /^\d{5}$/.test(v), "Origin postal code must be 5 numeric digits")
        .nullable()
        .optional(),
      originAreaId: z.string().trim().max(80).nullable().optional(),
      originLatitude: z.number().min(-90).max(90).nullable().optional(),
      originLongitude: z.number().min(-180).max(180).nullable().optional(),
      defaultWeightGrams: strictNumberSchema("Default parcel weight (g)", {
        int: true,
        min: 1,
        max: 500_000,
      }).optional(),
      defaultLengthCm: strictNumberSchema("Length (cm)", { int: true, min: 1, max: 500 })
        .nullable()
        .optional(),
      defaultWidthCm: strictNumberSchema("Width (cm)", { int: true, min: 1, max: 500 })
        .nullable()
        .optional(),
      defaultHeightCm: strictNumberSchema("Height (cm)", { int: true, min: 1, max: 500 })
        .nullable()
        .optional(),
      requestTimeoutMs: strictNumberSchema("Request timeout (ms)", {
        int: true,
        min: 500,
        max: 15_000,
      }).optional(),
      rateCacheTtlSeconds: strictNumberSchema("Rate cache TTL (s)", {
        int: true,
        min: 0,
        max: 86_400,
      }).optional(),
      requireTrackingPhoneLast5: z.boolean().optional(),
      fallbackToFlatRate: z.boolean().optional(),
    })
    .strict();

  const RateLookupBodySchema = z.object({
    destinationPostalCode: z
      .string()
      .trim()
      .regex(/^\d{5}$/, "Destination postal code must be 5 numeric digits")
      .optional(),
    destinationAreaId: z.string().trim().min(1).max(80).optional(),
    weightGrams: strictNumberSchema("Weight (g)", { int: true, min: 1, max: 500_000 }).optional(),
  });

  const TrackingLookupBodySchema = z.object({
    waybillId: z.string().trim().min(4).max(64),
    recipientPhoneLast5: z.string().trim().max(10).nullable().optional(),
  });

  interface CourierApiConfigRow {
    courier_id: string;
    api_enabled: boolean;
    provider: ShippingApiProvider | null;
    api_key_enc: string | null;
    api_key_last4: string | null;
    username_code_enc: string | null;
    username_code_last4: string | null;
    secondary_secret_enc: string | null;
    secondary_secret_last4: string | null;
    provider_courier_code: string | null;
    allowed_service_codes: string | null;
    origin_postal_code: string | null;
    origin_area_id: string | null;
    origin_latitude: string | number | null;
    origin_longitude: string | number | null;
    default_weight_grams: number;
    default_length_cm: number | null;
    default_width_cm: number | null;
    default_height_cm: number | null;
    request_timeout_ms: number;
    rate_cache_ttl_seconds: number;
    require_tracking_phone_last5: boolean;
    fallback_to_flat_rate: boolean;
    last_test_status: string | null;
    last_test_latency_ms: number | null;
    last_test_at: Date | null;
    last_test_summary: string | null;
    updated_by_staff_id: string | null;
    updated_at: Date | null;
  }

  const formatCourierApiConfig = (courierId: string, row: CourierApiConfigRow | undefined) => ({
    courierId,
    apiEnabled: Boolean(row?.api_enabled ?? false),
    provider: row?.provider ?? null,
    hasApiKey: Boolean(row?.api_key_enc),
    apiKeyMasked: row?.api_key_enc ? maskSecretPreview(row.api_key_last4) : null,
    hasUsernameCode: Boolean(row?.username_code_enc),
    usernameCodeMasked: row?.username_code_enc ? maskSecretPreview(row.username_code_last4) : null,
    hasSecondarySecret: Boolean(row?.secondary_secret_enc),
    secondarySecretMasked: row?.secondary_secret_enc
      ? maskSecretPreview(row.secondary_secret_last4)
      : null,
    providerCourierCode: row?.provider_courier_code ?? "",
    allowedServiceCodes: row?.allowed_service_codes ?? "",
    originPostalCode: row?.origin_postal_code ?? "",
    originAreaId: row?.origin_area_id ?? "",
    originLatitude:
      row?.origin_latitude !== null && row?.origin_latitude !== undefined
        ? Number(row.origin_latitude)
        : null,
    originLongitude:
      row?.origin_longitude !== null && row?.origin_longitude !== undefined
        ? Number(row.origin_longitude)
        : null,
    defaultWeightGrams: row?.default_weight_grams ?? 1000,
    defaultLengthCm: row?.default_length_cm ?? null,
    defaultWidthCm: row?.default_width_cm ?? null,
    defaultHeightCm: row?.default_height_cm ?? null,
    requestTimeoutMs: row?.request_timeout_ms ?? 4000,
    rateCacheTtlSeconds: row?.rate_cache_ttl_seconds ?? 600,
    requireTrackingPhoneLast5: Boolean(row?.require_tracking_phone_last5 ?? false),
    fallbackToFlatRate: row?.fallback_to_flat_rate ?? true,
    lastTestStatus: row?.last_test_status ?? null,
    lastTestLatencyMs: row?.last_test_latency_ms ?? null,
    lastTestAt: row?.last_test_at ? new Date(row.last_test_at).toISOString() : null,
    lastTestSummary: row?.last_test_summary ?? null,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
  });

  app.get("/api/ops/couriers/api-configs", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const res = await deps.pool.query<CourierApiConfigRow>(
      "SELECT * FROM commerce.courier_api_configs"
    );
    return {
      configs: res.rows.map((r) => formatCourierApiConfig(r.courier_id, r)),
    };
  });

  app.get<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/api-config",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const courierCheck = await deps.pool.query<{ id: string }>(
        "SELECT id FROM commerce.couriers WHERE id = $1 LIMIT 1",
        [req.params.courierId]
      );
      if (!courierCheck.rows[0]) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }
      const cfgRes = await deps.pool.query<CourierApiConfigRow>(
        "SELECT * FROM commerce.courier_api_configs WHERE courier_id = $1 LIMIT 1",
        [req.params.courierId]
      );
      return { config: formatCourierApiConfig(req.params.courierId, cfgRes.rows[0]) };
    }
  );

  app.put<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/api-config",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const body = parseOrThrow(UpsertCourierApiConfigSchema, req.body);

      const hasSecretMutation =
        (typeof body.apiKey === "string" && body.apiKey.trim().length > 0) ||
        body.clearApiKey === true ||
        (typeof body.usernameCode === "string" && body.usernameCode.trim().length > 0) ||
        body.clearUsernameCode === true ||
        (typeof body.secondarySecret === "string" && body.secondarySecret.trim().length > 0) ||
        body.clearSecondarySecret === true;

      if (hasSecretMutation && staff.role !== "developer") {
        throw new AppError(
          403,
          "CREDENTIAL_MUTATION_FORBIDDEN",
          "Only Developer role can save, replace, or clear external shipping API credentials."
        );
      }

      if (hasSecretMutation && !deps.env?.PII_ENCRYPTION_KEY_HEX) {
        throw new AppError(500, "ENCRYPTION_KEY_MISSING", "Encryption key unavailable.");
      }

      const keyHex = deps.env?.PII_ENCRYPTION_KEY_HEX ?? "";
      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      let savedRow: CourierApiConfigRow | undefined;

      try {
        await client.query("BEGIN");
        const crrRes = await client.query<{
          id: string;
          courier_code: string;
          storefront_status: "pending_approval" | "live" | "paused";
          deleted_at: Date | null;
          unpublished_changes_json: Record<string, unknown> | null;
        }>(
          `SELECT id, courier_code, storefront_status, deleted_at, unpublished_changes_json
           FROM commerce.couriers WHERE id = $1 FOR UPDATE`,
          [req.params.courierId]
        );
        const courier = crrRes.rows[0];
        if (!courier) {
          throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
        }

        const prevRes = await client.query<CourierApiConfigRow>(
          "SELECT * FROM commerce.courier_api_configs WHERE courier_id = $1 FOR UPDATE",
          [courier.id]
        );
        const prev = prevRes.rows[0];

        let apiKeyEnc = prev?.api_key_enc ?? null;
        let apiKeyLast4 = prev?.api_key_last4 ?? null;
        let usernameEnc = prev?.username_code_enc ?? null;
        let usernameLast4 = prev?.username_code_last4 ?? null;
        let secondaryEnc = prev?.secondary_secret_enc ?? null;
        let secondaryLast4 = prev?.secondary_secret_last4 ?? null;
        const secretFieldsChanged: string[] = [];

        if (body.clearApiKey) {
          apiKeyEnc = null;
          apiKeyLast4 = null;
          secretFieldsChanged.push("apiKey:cleared");
        } else if (typeof body.apiKey === "string" && body.apiKey.trim().length > 0) {
          const clean = body.apiKey.trim();
          apiKeyEnc = encryptPii(clean, keyHex);
          apiKeyLast4 = extractLast4(clean);
          secretFieldsChanged.push("apiKey:replaced");
        }

        if (body.clearUsernameCode) {
          usernameEnc = null;
          usernameLast4 = null;
          secretFieldsChanged.push("usernameCode:cleared");
        } else if (typeof body.usernameCode === "string" && body.usernameCode.trim().length > 0) {
          const clean = body.usernameCode.trim();
          usernameEnc = encryptPii(clean, keyHex);
          usernameLast4 = extractLast4(clean);
          secretFieldsChanged.push("usernameCode:replaced");
        }

        if (body.clearSecondarySecret) {
          secondaryEnc = null;
          secondaryLast4 = null;
          secretFieldsChanged.push("secondarySecret:cleared");
        } else if (
          typeof body.secondarySecret === "string" &&
          body.secondarySecret.trim().length > 0
        ) {
          const clean = body.secondarySecret.trim();
          secondaryEnc = encryptPii(clean, keyHex);
          secondaryLast4 = extractLast4(clean);
          secretFieldsChanged.push("secondarySecret:replaced");
        }

        const nextApiEnabled = body.apiEnabled ?? prev?.api_enabled ?? false;
        const nextProvider = body.provider !== undefined ? body.provider : (prev?.provider ?? null);
        const nextProviderCode =
          body.providerCourierCode !== undefined
            ? body.providerCourierCode || null
            : (prev?.provider_courier_code ?? courier.courier_code.toLowerCase());
        const nextAllowedServices =
          body.allowedServiceCodes !== undefined
            ? body.allowedServiceCodes || null
            : (prev?.allowed_service_codes ?? null);
        const nextOriginPostal =
          body.originPostalCode !== undefined
            ? body.originPostalCode || null
            : (prev?.origin_postal_code ?? null);
        const nextOriginAreaId =
          body.originAreaId !== undefined
            ? body.originAreaId || null
            : (prev?.origin_area_id ?? null);
        const nextOriginLat =
          body.originLatitude !== undefined
            ? body.originLatitude
            : prev?.origin_latitude !== null && prev?.origin_latitude !== undefined
              ? Number(prev.origin_latitude)
              : null;
        const nextOriginLng =
          body.originLongitude !== undefined
            ? body.originLongitude
            : prev?.origin_longitude !== null && prev?.origin_longitude !== undefined
              ? Number(prev.origin_longitude)
              : null;
        const nextWeight = body.defaultWeightGrams ?? prev?.default_weight_grams ?? 1000;
        const nextLength =
          body.defaultLengthCm !== undefined
            ? body.defaultLengthCm
            : (prev?.default_length_cm ?? null);
        const nextWidth =
          body.defaultWidthCm !== undefined ? body.defaultWidthCm : (prev?.default_width_cm ?? null);
        const nextHeight =
          body.defaultHeightCm !== undefined
            ? body.defaultHeightCm
            : (prev?.default_height_cm ?? null);
        const nextTimeout = clampTimeoutMs(body.requestTimeoutMs ?? prev?.request_timeout_ms ?? 4000);
        const nextTtl = clampCacheTtlSeconds(
          body.rateCacheTtlSeconds ?? prev?.rate_cache_ttl_seconds ?? 600
        );
        const nextRequirePhone5 =
          body.requireTrackingPhoneLast5 ?? prev?.require_tracking_phone_last5 ?? false;
        const nextFallback = body.fallbackToFlatRate ?? prev?.fallback_to_flat_rate ?? true;

        const upsertRes = await client.query<CourierApiConfigRow>(
          `INSERT INTO commerce.courier_api_configs (
             courier_id, api_enabled, provider,
             api_key_enc, api_key_last4,
             username_code_enc, username_code_last4,
             secondary_secret_enc, secondary_secret_last4,
             provider_courier_code, allowed_service_codes,
             origin_postal_code, origin_area_id, origin_latitude, origin_longitude,
             default_weight_grams, default_length_cm, default_width_cm, default_height_cm,
             request_timeout_ms, rate_cache_ttl_seconds,
             require_tracking_phone_last5, fallback_to_flat_rate,
             updated_by_staff_id, updated_at
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW()
           )
           ON CONFLICT (courier_id) DO UPDATE SET
             api_enabled = EXCLUDED.api_enabled,
             provider = EXCLUDED.provider,
             api_key_enc = EXCLUDED.api_key_enc,
             api_key_last4 = EXCLUDED.api_key_last4,
             username_code_enc = EXCLUDED.username_code_enc,
             username_code_last4 = EXCLUDED.username_code_last4,
             secondary_secret_enc = EXCLUDED.secondary_secret_enc,
             secondary_secret_last4 = EXCLUDED.secondary_secret_last4,
             provider_courier_code = EXCLUDED.provider_courier_code,
             allowed_service_codes = EXCLUDED.allowed_service_codes,
             origin_postal_code = EXCLUDED.origin_postal_code,
             origin_area_id = EXCLUDED.origin_area_id,
             origin_latitude = EXCLUDED.origin_latitude,
             origin_longitude = EXCLUDED.origin_longitude,
             default_weight_grams = EXCLUDED.default_weight_grams,
             default_length_cm = EXCLUDED.default_length_cm,
             default_width_cm = EXCLUDED.default_width_cm,
             default_height_cm = EXCLUDED.default_height_cm,
             request_timeout_ms = EXCLUDED.request_timeout_ms,
             rate_cache_ttl_seconds = EXCLUDED.rate_cache_ttl_seconds,
             require_tracking_phone_last5 = EXCLUDED.require_tracking_phone_last5,
             fallback_to_flat_rate = EXCLUDED.fallback_to_flat_rate,
             updated_by_staff_id = EXCLUDED.updated_by_staff_id,
             updated_at = NOW()
           RETURNING *`,
          [
            courier.id,
            nextApiEnabled,
            nextProvider,
            apiKeyEnc,
            apiKeyLast4,
            usernameEnc,
            usernameLast4,
            secondaryEnc,
            secondaryLast4,
            nextProviderCode,
            nextAllowedServices,
            nextOriginPostal,
            nextOriginAreaId,
            nextOriginLat,
            nextOriginLng,
            nextWeight,
            nextLength,
            nextWidth,
            nextHeight,
            nextTimeout,
            nextTtl,
            nextRequirePhone5,
            nextFallback,
            staff.id,
          ]
        );
        savedRow = upsertRes.rows[0]!;

        // E1 integration: non-secret external API routing edits on a live courier
        // stage ONLY non-secret metadata in unpublished_changes_json (never credentials or ciphertext).
        const nonSecretChanged =
          body.apiEnabled !== undefined ||
          body.provider !== undefined ||
          body.providerCourierCode !== undefined ||
          body.allowedServiceCodes !== undefined ||
          body.originPostalCode !== undefined ||
          body.originAreaId !== undefined ||
          body.defaultWeightGrams !== undefined ||
          body.requestTimeoutMs !== undefined ||
          body.rateCacheTtlSeconds !== undefined ||
          body.requireTrackingPhoneLast5 !== undefined ||
          body.fallbackToFlatRate !== undefined;

        if (courier.storefront_status === "live" && !courier.deleted_at && nonSecretChanged) {
          const prevStaged = courier.unpublished_changes_json ?? {};
          const nextStaged = {
            ...prevStaged,
            externalApi: {
              apiEnabled: nextApiEnabled,
              provider: nextProvider,
              providerCourierCode: nextProviderCode,
              allowedServiceCodes: nextAllowedServices,
              originPostalCode: nextOriginPostal,
              originAreaId: nextOriginAreaId,
              defaultWeightGrams: nextWeight,
              requestTimeoutMs: nextTimeout,
              rateCacheTtlSeconds: nextTtl,
              requireTrackingPhoneLast5: nextRequirePhone5,
              fallbackToFlatRate: nextFallback,
            },
          };
          await client.query(
            "UPDATE commerce.couriers SET unpublished_changes_json = $2::jsonb, updated_at = NOW() WHERE id = $1",
            [courier.id, JSON.stringify(nextStaged)]
          );
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COURIER_API_CONFIG_UPDATED",
          targetType: "courier",
          targetId: courier.courier_code,
          beforeJson: prev
            ? {
                apiEnabled: prev.api_enabled,
                provider: prev.provider,
                hasApiKey: Boolean(prev.api_key_enc),
                apiKeyMasked: prev.api_key_enc ? maskSecretPreview(prev.api_key_last4) : null,
              }
            : null,
          afterJson: {
            apiEnabled: nextApiEnabled,
            provider: nextProvider,
            providerCourierCode: nextProviderCode,
            allowedServiceCodes: nextAllowedServices,
            hasApiKey: Boolean(apiKeyEnc),
            apiKeyMasked: apiKeyEnc ? maskSecretPreview(apiKeyLast4) : null,
            hasUsernameCode: Boolean(usernameEnc),
            hasSecondarySecret: Boolean(secondaryEnc),
            secretFieldsChanged,
            requestTimeoutMs: nextTimeout,
            rateCacheTtlSeconds: nextTtl,
            fallbackToFlatRate: nextFallback,
          },
          ipSummary,
        });

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      return { config: formatCourierApiConfig(req.params.courierId, savedRow) };
    }
  );

  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/api-config/test",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const crrRes = await deps.pool.query<{ id: string; courier_code: string }>(
        "SELECT id, courier_code FROM commerce.couriers WHERE id = $1 LIMIT 1",
        [req.params.courierId]
      );
      const courier = crrRes.rows[0];
      if (!courier) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }

      const cfgRes = await deps.pool.query<CourierApiConfigRow>(
        "SELECT * FROM commerce.courier_api_configs WHERE courier_id = $1 LIMIT 1",
        [courier.id]
      );
      const cfg = cfgRes.rows[0];

      let decryptedKey: string | null = null;
      if (cfg?.api_key_enc && deps.env?.PII_ENCRYPTION_KEY_HEX) {
        try {
          decryptedKey = decryptPii(cfg.api_key_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
        } catch {
          decryptedKey = null;
        }
      }

      const result = await testCourierApiConnection({
        apiEnabled: Boolean(cfg?.api_enabled ?? false),
        provider: cfg?.provider ?? null,
        apiKey: decryptedKey,
        providerCourierCode: cfg?.provider_courier_code ?? courier.courier_code.toLowerCase(),
        originPostalCode: cfg?.origin_postal_code ?? null,
        originAreaId: cfg?.origin_area_id ?? null,
        weightGrams: cfg?.default_weight_grams ?? 1000,
        timeoutMs: cfg?.request_timeout_ms ?? 4000,
        fetchFn: deps.shippingFetchFn,
      });

      const checkedAt = new Date().toISOString();
      await deps.pool.query(
        `INSERT INTO commerce.courier_api_configs (
           courier_id, last_test_status, last_test_latency_ms, last_test_at, last_test_summary, updated_at
         ) VALUES ($1,$2,$3,NOW(),$4,NOW())
         ON CONFLICT (courier_id) DO UPDATE SET
           last_test_status = EXCLUDED.last_test_status,
           last_test_latency_ms = EXCLUDED.last_test_latency_ms,
           last_test_at = EXCLUDED.last_test_at,
           last_test_summary = EXCLUDED.last_test_summary,
           updated_at = NOW()`,
        [courier.id, result.status, result.latencyMs, result.message]
      );

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "COURIER_API_TESTED",
        targetType: "courier",
        targetId: courier.courier_code,
        beforeJson: null,
        afterJson: {
          provider: cfg?.provider ?? null,
          ok: result.ok,
          status: result.status,
          latencyMs: result.latencyMs,
          summary: result.message,
        },
        ipSummary: summarizeIp(req.ip),
      });

      return {
        ok: result.ok,
        status: result.status,
        latencyMs: result.latencyMs,
        message: result.message,
        provider: cfg?.provider ?? null,
        checkedAt,
      };
    }
  );

  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/api-config/rates",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const body = parseOrThrow(RateLookupBodySchema, req.body ?? {});

      const [crrRes, tiersRes, cfgRes] = await Promise.all([
        deps.pool.query<{ id: string; courier_code: string }>(
          "SELECT id, courier_code FROM commerce.couriers WHERE id = $1 LIMIT 1",
          [req.params.courierId]
        ),
        deps.pool.query<{
          tier_name: string;
          base_rate_idr: string | number;
          eta_min_days: number;
          eta_max_days: number;
        }>(
          `SELECT tier_name, base_rate_idr, eta_min_days, eta_max_days
           FROM commerce.courier_service_tiers
           WHERE courier_id = $1 AND is_active = TRUE
           ORDER BY base_rate_idr ASC`,
          [req.params.courierId]
        ),
        deps.pool.query<CourierApiConfigRow>(
          "SELECT * FROM commerce.courier_api_configs WHERE courier_id = $1 LIMIT 1",
          [req.params.courierId]
        ),
      ]);
      const courier = crrRes.rows[0];
      if (!courier) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }
      const cfg = cfgRes.rows[0];
      let decryptedKey: string | null = null;
      if (cfg?.api_key_enc && deps.env?.PII_ENCRYPTION_KEY_HEX) {
        try {
          decryptedKey = decryptPii(cfg.api_key_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
        } catch {
          decryptedKey = null;
        }
      }

      const flatRateFallbackQuotes: NormalizedRateQuote[] = tiersRes.rows.map((t) => ({
        courierCode: courier.courier_code.toLowerCase(),
        serviceCode: t.tier_name.toLowerCase(),
        serviceName: t.tier_name,
        priceIdr: Number(t.base_rate_idr),
        etd: `${t.eta_min_days}-${t.eta_max_days} days`,
        source: "flat_rate",
      }));

      return resolveCourierRatesWithCacheAndFallback({
        courierId: courier.id,
        courierCode: courier.courier_code,
        apiEnabled: Boolean(cfg?.api_enabled ?? false),
        provider: cfg?.provider ?? null,
        apiKey: decryptedKey,
        providerCourierCode: cfg?.provider_courier_code ?? courier.courier_code.toLowerCase(),
        allowedServiceCodes: cfg?.allowed_service_codes ?? null,
        originPostalCode: cfg?.origin_postal_code ?? null,
        originAreaId: cfg?.origin_area_id ?? null,
        originLatitude:
          cfg?.origin_latitude !== null && cfg?.origin_latitude !== undefined
            ? Number(cfg.origin_latitude)
            : null,
        originLongitude:
          cfg?.origin_longitude !== null && cfg?.origin_longitude !== undefined
            ? Number(cfg.origin_longitude)
            : null,
        destinationPostalCode: body.destinationPostalCode ?? null,
        destinationAreaId: body.destinationAreaId ?? null,
        weightGrams: body.weightGrams ?? cfg?.default_weight_grams ?? 1000,
        lengthCm: cfg?.default_length_cm ?? null,
        widthCm: cfg?.default_width_cm ?? null,
        heightCm: cfg?.default_height_cm ?? null,
        timeoutMs: cfg?.request_timeout_ms ?? 4000,
        rateCacheTtlSeconds: cfg?.rate_cache_ttl_seconds ?? 600,
        fallbackToFlatRate: cfg?.fallback_to_flat_rate ?? true,
        flatRateFallbackQuotes,
        redis: deps.redis ?? null,
        fetchFn: deps.shippingFetchFn,
      });
    }
  );

  app.post<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId/api-config/track",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const body = parseOrThrow(TrackingLookupBodySchema, req.body ?? {});

      const [crrRes, cfgRes] = await Promise.all([
        deps.pool.query<{ id: string; courier_code: string }>(
          "SELECT id, courier_code FROM commerce.couriers WHERE id = $1 LIMIT 1",
          [req.params.courierId]
        ),
        deps.pool.query<CourierApiConfigRow>(
          "SELECT * FROM commerce.courier_api_configs WHERE courier_id = $1 LIMIT 1",
          [req.params.courierId]
        ),
      ]);
      const courier = crrRes.rows[0];
      if (!courier) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }
      const cfg = cfgRes.rows[0];
      if (!cfg?.api_enabled || !cfg.provider) {
        return {
          ok: false,
          status: "disabled",
          latencyMs: 0,
          message: "External API is turned off for this courier",
          trackingStatus: null,
          rawSummary: null,
        };
      }

      let decryptedKey: string | null = null;
      if (cfg.api_key_enc && deps.env?.PII_ENCRYPTION_KEY_HEX) {
        try {
          decryptedKey = decryptPii(cfg.api_key_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
        } catch {
          decryptedKey = null;
        }
      }

      return fetchExternalTracking({
        provider: cfg.provider,
        apiKey: decryptedKey,
        providerCourierCode: cfg.provider_courier_code ?? courier.courier_code.toLowerCase(),
        waybillId: body.waybillId,
        requireTrackingPhoneLast5: cfg.require_tracking_phone_last5,
        recipientPhoneLast5: body.recipientPhoneLast5 ?? null,
        timeoutMs: cfg.request_timeout_ms,
        fetchFn: deps.shippingFetchFn,
      });
    }
  );

  // =========================================================
  // 2. COUPONS CRUD (FR-08 / FR-19)
  // =========================================================
  app.get("/api/ops/coupons", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const rawQ = (req.query ?? {}) as { type?: unknown; status?: unknown; condition?: unknown };
    const typeFilter = parseMultiQueryParam(rawQ.type);
    const statusFilter = parseMultiQueryParam(rawQ.status);
    const conditionFilter = parseMultiQueryParam(rawQ.condition);
    const res = await deps.pool.query<CouponRow>(
      `SELECT c.*,
              COALESCE((
                SELECT SUM(o.discount_amount_idr)
                FROM commerce.orders o
                WHERE o.coupon_id = c.id AND o.status NOT IN ('cancelled','refunded')
              ), 0)::bigint AS discount_given_idr
       FROM commerce.coupons c
       ORDER BY c.created_at DESC`
    );
    const formatted = res.rows.map(formatCoupon).filter((c) => {
      if (typeFilter && !typeFilter.includes(String(c.discountType))) return false;
      if (statusFilter) {
        const st = c.isDraft
          ? "draft"
          : new Date(String(c.expiresAt)).getTime() < Date.now()
            ? "expired"
            : c.isActive
              ? "active"
              : "paused";
        if (!statusFilter.includes(st)) return false;
      }
      if (conditionFilter) {
        const matches = conditionFilter.some((cond) => {
          if (cond === "min_buy") return Number(c.minBuyIdr ?? c.minOrderIdr ?? 0) > 0;
          if (cond === "min_qty") return Number(c.minQty ?? 0) > 0;
          if (cond === "specific_product") {
            return Array.isArray(c.applicableProductIds) && c.applicableProductIds.length > 0;
          }
          if (cond === "specific_category") {
            return Array.isArray(c.applicableCategories) && c.applicableCategories.length > 0;
          }
          if (cond === "first_order") return Boolean(c.firstOrderOnly);
          return false;
        });
        if (!matches) return false;
      }
      return true;
    });
    return { coupons: formatted };
  });

  async function handleCouponReportExport(
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply
  ) {
    // v1.8.0 FR-180-12: Strictly Admin Manager & Developer only (Basic Admin -> 403)
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const format = parseOrThrow(
      CouponReportFormatSchema,
      (req.query as { format?: string } | undefined)?.format
    );
    const res = await deps.pool.query<CouponRow>(
      `SELECT c.*,
              COALESCE((
                SELECT SUM(o.discount_amount_idr)
                FROM commerce.orders o
                WHERE o.coupon_id = c.id AND o.status NOT IN ('cancelled','refunded')
              ), 0)::bigint AS discount_given_idr
       FROM commerce.coupons c
       ORDER BY c.created_at DESC`
    );

    const headers = [
      "code",
      "termsSummary",
      "discountType",
      "discountValue",
      "minBuyIdr",
      "productScope",
      "globalUsedCount",
      "globalUsageLimit",
      "discountGivenIdr",
      "status",
      "expiresAtWib",
    ];
    const rows: CsvCellValue[][] = res.rows.map((c) => {
      const minBuy = Math.max(Number(c.min_buy_idr ?? 0), Number(c.min_order_idr ?? 0));
      const prodCount = Array.isArray(c.applicable_product_ids) ? c.applicable_product_ids.length : 0;
      return [
        c.code,
        c.terms_summary,
        c.discount_type,
        c.discount_value,
        minBuy,
        prodCount > 0 ? `${prodCount} specific product(s)` : "All eligible non-flash products",
        c.global_used_count,
        c.global_usage_limit,
        Number(c.discount_given_idr ?? 0),
        c.is_draft ? "draft" : c.is_active ? "active" : "paused",
        formatDateWib(c.expires_at, false),
      ];
    });

    const filename = `aus-coupons-report.${format}`;
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "COUPONS_REPORT_EXPORTED",
      targetType: "coupon_report",
      targetId: `REPORT:${format.toUpperCase()}:${res.rows.length}`,
      beforeJson: null,
      afterJson: { format, rowCount: res.rows.length, rawPiiIncluded: false },
      ipSummary: summarizeIp(req.ip),
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "role:staff_managers_devs",
      category: "reports",
      eventType: "REPORT_GENERATED",
      title: `Coupons Report Generated (${format.toUpperCase()})`,
      body: `${staff.full_name} downloaded ${filename} (${res.rows.length} coupon rows).`,
      linkPath: "/admin/coupons",
      metadata: { filename, format, rowCount: res.rows.length },
    }).catch(() => undefined);

    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", `attachment; filename="${filename}"`);

    if (format === "html") {
      const totalDiscount = res.rows.reduce((s, c) => s + Number(c.discount_given_idr ?? 0), 0);
      const html = buildPrintableHtmlReport({
        title: "Alpha Operations — Discount Coupons Report",
        subtitle: "Promotional rules, redemption quotas & discount spend (zero customer PII)",
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Coupons", value: res.rows.length },
          { label: "Active", value: res.rows.filter((c) => c.is_active && !c.is_draft).length },
          { label: "Discount Given", value: formatIdr(totalDiscount) },
          { label: "Customer PII", value: "Excluded" },
        ],
        headers,
        rows,
        footerNote: "Non-stackable with Flash Sale items. Zero raw customer emails, phones, or credentials.",
      });
      return reply.header("Content-Type", "text/html; charset=utf-8").send(html);
    }

    if (format === "pdf") {
      const pdfBuf = await renderCouponPdfBuffer(
        "Alpha Operations — Discount Coupons Report",
        "Promotional rules & redemption summary (zero customer PII)",
        headers,
        rows
      );
      return reply.header("Content-Type", "application/pdf").send(pdfBuf);
    }

    const csv = buildCsv(headers, rows);
    return reply.header("Content-Type", "text/csv; charset=utf-8").send(csv);
  }

  app.get("/api/ops/coupons/report", handleCouponReportExport);
  app.get("/api/ops/coupons/export", handleCouponReportExport);

  app.get("/api/ops/coupons/settings", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'coupon_settings' LIMIT 1"
    );
    const row = res.rows[0];
    return {
      settings: row?.value_json ?? DEFAULT_COUPON_SETTINGS,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/coupons/settings", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "COUPON-SETTINGS");
    const body = parseOrThrow(CouponSettingsSchema, req.body);

    const prevRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'coupon_settings' LIMIT 1"
    );
    const previous = prevRes.rows[0]?.value_json ?? DEFAULT_COUPON_SETTINGS;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query<{ value_json: unknown; updated_at: Date }>(
        `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
         VALUES ('coupon_settings', $1::jsonb, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING value_json, updated_at`,
        [JSON.stringify(body), staff.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "COUPON_SETTINGS_UPDATED",
        targetType: "platform_setting",
        targetId: "coupon_settings",
        beforeJson: previous,
        afterJson: body,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return {
        settings: upd.rows[0]!.value_json,
        updatedAt: new Date(upd.rows[0]!.updated_at).toISOString(),
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/coupons", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const rawCode =
      req.body && typeof req.body === "object" && "code" in req.body
        ? String((req.body as Record<string, unknown>).code ?? "")
            .trim()
            .toUpperCase()
        : "";
    if (rawCode.length >= 2) {
      assertTypedConfirmation(extractTypedConfirmationToken(req), rawCode);
    }

    const body = parseOrThrow(CreateCouponSchema, req.body);
    assertTypedConfirmation(extractTypedConfirmationToken(req), body.code);

    const dup = await deps.pool.query("SELECT id FROM commerce.coupons WHERE code = $1 LIMIT 1", [
      body.code,
    ]);
    if (dup.rows[0]) {
      throw new AppError(409, "DUPLICATE_COUPON", `Coupon code "${body.code}" already exists`);
    }

    const couponId = `cpn_${generateNonSequentialId(18)}`;
    const ipSummary = summarizeIp(req.ip);
    const effectiveActive = body.isDraft ? false : body.isActive;
    const minBuy = Math.round(body.minBuyIdr ?? body.minOrderIdr ?? 0);
    const minQty = body.minQty ?? null;
    const productIds = Array.from(new Set(body.applicableProductIds ?? []));
    const categories = Array.from(
      new Set((body.applicableCategories ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean))
    );
    const firstOrderOnly = Boolean(body.firstOrderOnly ?? body.termsJson?.firstOrderOnly ?? false);
    const maxUsesPerCustomer =
      body.maxUsesPerCustomer ?? body.termsJson?.perCustomerLimit ?? body.perUserLimit ?? 1;
    const globalUsageLimit = body.usageLimit ?? body.globalUsageLimit!;
    const customerNote =
      body.customerNote && body.customerNote.trim().length > 0 ? body.customerNote.trim() : null;
    const autoSummary = buildCouponTermsSummaryList({
      minBuyIdr: minBuy,
      minQty,
      applicableProductIds: productIds,
      applicableCategories: categories,
      firstOrderOnly,
      maxUsesPerCustomer,
      scopeOrigin: body.scopeOrigin ?? null,
      scopeGender: body.scopeGender ?? null,
      scopeBrand: body.scopeBrand ?? null,
    }).join(" · ");
    const termsSummary =
      body.termsSummary && body.termsSummary.trim().length >= 5
        ? body.termsSummary.trim()
        : autoSummary.slice(0, 240);
    const termsJson = {
      ...(body.termsJson ?? {}),
      firstOrderOnly,
      perCustomerLimit: maxUsesPerCustomer,
    };
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query<CouponRow>(
        `INSERT INTO commerce.coupons (
           id, code, terms_summary, discount_type, discount_value, max_discount_idr,
           min_order_idr, min_buy_idr, min_qty, applicable_product_ids, applicable_categories,
           first_order_only, max_uses_per_customer, customer_note, terms_json,
           scope_origin, scope_gender, scope_brand,
           per_user_limit, global_usage_limit, global_used_count,
           starts_at, expires_at, is_active, is_draft
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14::jsonb,$15,$16,$17,$12,$18,0,$19,$20,$21,$22)
         RETURNING *`,
        [
          couponId,
          body.code,
          termsSummary,
          body.discountType,
          body.discountValue,
          body.maxDiscountIdr ?? null,
          minBuy,
          minQty,
          JSON.stringify(productIds),
          JSON.stringify(categories),
          firstOrderOnly,
          maxUsesPerCustomer,
          customerNote,
          JSON.stringify(termsJson),
          body.scopeOrigin ?? null,
          body.scopeGender ?? null,
          body.scopeBrand ?? null,
          globalUsageLimit,
          body.startsAt,
          body.expiresAt,
          effectiveActive,
          body.isDraft,
        ]
      );
      const formatted = formatCoupon(ins.rows[0]!);

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "COUPON_CREATED",
        targetType: "coupon",
        targetId: body.code,
        beforeJson: null,
        afterJson: formatted,
        ipSummary,
      });

      await emitOpsNotification(client, {
        recipientScope: "role:ops_staff",
        category: "coupons",
        eventType: "COUPON_CREATED",
        title: `Coupon Created · ${body.code}`,
        body: `${body.code} was created by ${staff.full_name}.`,
        linkPath: "/admin/coupons",
        metadata: { couponId: couponId, code: body.code },
      });

      await client.query("COMMIT");
      return reply.status(201).send({ coupon: formatted });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch<{ Params: { couponId: string } }>(
    "/api/ops/coupons/:couponId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<CouponRow>(
        "SELECT * FROM commerce.coupons WHERE id = $1 LIMIT 1",
        [req.params.couponId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "COUPON_NOT_FOUND", "Coupon not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.code);
      const body = parseOrThrow(UpdateCouponSchema, req.body);
      const ipSummary = summarizeIp(req.ip);

      const nextDraft = body.isDraft ?? Boolean(existing.is_draft);
      const nextActive = nextDraft ? false : (body.isActive ?? existing.is_active);
      const nextMinBuy = Math.round(
        body.minBuyIdr ?? body.minOrderIdr ?? Math.max(Number(existing.min_buy_idr ?? 0), Number(existing.min_order_idr ?? 0))
      );
      const nextMinQty =
        body.minQty !== undefined
          ? body.minQty
          : existing.min_qty !== null && existing.min_qty !== undefined
            ? Number(existing.min_qty)
            : null;
      const nextProductIds =
        body.applicableProductIds !== undefined
          ? Array.from(new Set(body.applicableProductIds))
          : Array.isArray(existing.applicable_product_ids)
            ? existing.applicable_product_ids
            : [];
      const nextCategories =
        body.applicableCategories !== undefined
          ? Array.from(new Set(body.applicableCategories.map((c) => c.trim().toLowerCase()).filter(Boolean)))
          : Array.isArray(existing.applicable_categories)
            ? existing.applicable_categories
            : [];
      const nextFirstOrderOnly =
        body.firstOrderOnly !== undefined
          ? body.firstOrderOnly
          : body.termsJson?.firstOrderOnly !== undefined
            ? body.termsJson.firstOrderOnly
            : Boolean(existing.first_order_only);
      const nextMaxPerCustomer =
        body.maxUsesPerCustomer !== undefined
          ? body.maxUsesPerCustomer ?? body.perUserLimit ?? existing.per_user_limit
          : body.termsJson?.perCustomerLimit ??
            body.perUserLimit ??
            existing.max_uses_per_customer ??
            existing.per_user_limit;
      const nextGlobalLimit = body.usageLimit ?? body.globalUsageLimit ?? existing.global_usage_limit;
      const nextCustomerNote =
        body.customerNote !== undefined
          ? body.customerNote && body.customerNote.trim().length > 0
            ? body.customerNote.trim()
            : null
          : existing.customer_note ?? null;
      const nextTermsJson = {
        ...(body.termsJson !== undefined ? body.termsJson : (existing.terms_json ?? {})),
        firstOrderOnly: nextFirstOrderOnly,
        perCustomerLimit: nextMaxPerCustomer,
      };
      const nextSummary =
        body.termsSummary && body.termsSummary.trim().length >= 5
          ? body.termsSummary.trim()
          : existing.terms_summary;
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<CouponRow>(
          `UPDATE commerce.coupons
           SET terms_summary = $2,
               discount_value = $3,
               max_discount_idr = $4,
               min_order_idr = $5,
               min_buy_idr = $5,
               min_qty = $6,
               applicable_product_ids = $7::jsonb,
               applicable_categories = $8::jsonb,
               first_order_only = $9,
               max_uses_per_customer = $10,
               customer_note = $11,
               terms_json = $12::jsonb,
               per_user_limit = $10,
               global_usage_limit = $13,
               starts_at = $14,
               expires_at = $15,
               is_active = $16,
               is_draft = $17,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            nextSummary,
            body.discountValue ?? existing.discount_value,
            body.maxDiscountIdr !== undefined ? body.maxDiscountIdr : existing.max_discount_idr,
            nextMinBuy,
            nextMinQty,
            JSON.stringify(nextProductIds),
            JSON.stringify(nextCategories),
            nextFirstOrderOnly,
            nextMaxPerCustomer,
            nextCustomerNote,
            JSON.stringify(nextTermsJson),
            nextGlobalLimit,
            body.startsAt ?? existing.starts_at.toISOString(),
            body.expiresAt ?? existing.expires_at.toISOString(),
            nextActive,
            nextDraft,
          ]
        );
        const formatted = formatCoupon(upd.rows[0]!);

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COUPON_UPDATED",
          targetType: "coupon",
          targetId: existing.code,
          beforeJson: formatCoupon(existing),
          afterJson: formatted,
          ipSummary,
        });

        await client.query("COMMIT");
        return { coupon: formatted };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  app.delete<{ Params: { couponId: string } }>(
    "/api/ops/coupons/:couponId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<CouponRow>(
        "SELECT * FROM commerce.coupons WHERE id = $1 LIMIT 1",
        [req.params.couponId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "COUPON_NOT_FOUND", "Coupon not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.code);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<CouponRow>(
          `UPDATE commerce.coupons
           SET is_active = FALSE, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COUPON_DEACTIVATED",
          targetType: "coupon",
          targetId: existing.code,
          beforeJson: { isActive: existing.is_active },
          afterJson: { isActive: false },
          ipSummary,
        });
        await client.query("COMMIT");
        return { coupon: formatCoupon(upd.rows[0]!) };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // =========================================================
  // 3. RETURNS & SHOE-SIZE EXCHANGES (FR-13 & v1.6.0 FR-add-04)
  // =========================================================
  app.get("/api/ops/returns/policy", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'return_policy' LIMIT 1"
    );
    const row = res.rows[0];
    return {
      policy: row?.value_json ?? DEFAULT_RETURN_POLICY,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/returns/policy", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "RETURN-POLICY");
    const body = parseOrThrow(ReturnPolicySchema, req.body);

    const prevRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'return_policy' LIMIT 1"
    );
    const previous = prevRes.rows[0]?.value_json ?? DEFAULT_RETURN_POLICY;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query<{ value_json: unknown; updated_at: Date }>(
        `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
         VALUES ('return_policy', $1::jsonb, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING value_json, updated_at`,
        [JSON.stringify(body), staff.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "RETURN_POLICY_UPDATED",
        targetType: "platform_setting",
        targetId: "return_policy",
        beforeJson: previous,
        afterJson: body,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return {
        policy: upd.rows[0]!.value_json,
        updatedAt: new Date(upd.rows[0]!.updated_at).toISOString(),
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.get("/api/ops/returns/export", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<
      ReturnRequestRow & {
        lookup_code: string;
        shipping_province: string;
        product_name_snapshot: string;
        size_eu_snapshot: string | number;
      }
    >(
      `SELECT r.*, o.lookup_code, o.shipping_province, oi.product_name_snapshot, oi.size_eu_snapshot
       FROM commerce.return_exchange_requests r
       JOIN commerce.orders o ON o.id = r.order_id
       JOIN commerce.order_items oi ON oi.id = r.order_item_id
       ORDER BY r.created_at DESC
       LIMIT 1000`
    );

    const csv = buildCsv(
      ["requestCode", "orderCode", "type", "item", "sizeEu", "province", "reason", "status", "createdAtWib"],
      res.rows.map((r) => [
        r.request_code,
        r.lookup_code,
        r.request_type,
        r.product_name_snapshot,
        Number(r.size_eu_snapshot),
        r.shipping_province,
        r.reason,
        r.status,
        formatDateWib(r.created_at, true),
      ])
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "RETURNS_EXPORTED",
      targetType: "return_exchange_csv",
      targetId: `EXPORT:${res.rows.length}`,
      beforeJson: null,
      afterJson: { rowCount: res.rows.length },
      ipSummary: summarizeIp(req.ip),
    });

    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-returns-report.csv"')
      .header("X-Content-Type-Options", "nosniff");
    return reply.send(csv);
  });

  // v1.7.0 FR-add-11: Manual admin return bypass is DISABLED — returns MUST originate from an approved Support Ticket.
  app.post("/api/ops/returns", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    throw new AppError(
      403,
      "TICKET_REQUIRED",
      "Manual return creation is disabled. Approve and escalate a Product Defect or Size Exchange support ticket instead."
    );
  });

  app.get("/api/ops/returns", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const rawQ = (req.query ?? {}) as {
      status?: string;
      type?: string;
      q?: string;
      dateFrom?: string;
      dateTo?: string;
      sort?: string;
      page?: string;
      pageSize?: string;
    };
    const sortDir = rawQ.sort === "oldest" ? "ASC" : "DESC";
    const pageSize = Math.min(50, Math.max(1, Number(rawQ.pageSize) || 10));
    const page = Math.max(1, Number(rawQ.page) || 1);

    const res = await deps.pool.query<
      ReturnRequestRow & {
        lookup_code: string;
        order_token: string;
        shipping_province: string;
        order_total_idr: string;
        product_name_snapshot: string | null;
        product_image: string | null;
        colorway_snapshot: string | null;
        size_eu_snapshot: string | number | null;
        source_ticket_code: string | null;
        evidence_verified_by_name: string | null;
        evidence_verified_by_role: string | null;
      }
    >(
      `SELECT r.*, o.lookup_code, o.order_token, o.shipping_province, o.total_payment_idr::text AS order_total_idr,
              oi.product_name_snapshot, oi.colorway_snapshot, oi.size_eu_snapshot,
              (SELECT p.images_json->>0 FROM commerce.products p WHERE p.id = oi.product_id LIMIT 1) AS product_image,
              st.ticket_code AS source_ticket_code,
              ev_sa.full_name AS evidence_verified_by_name,
              ev_sa.role AS evidence_verified_by_role
       FROM commerce.return_exchange_requests r
       JOIN commerce.orders o ON o.id = r.order_id
       LEFT JOIN commerce.order_items oi ON oi.id = r.order_item_id
       LEFT JOIN commerce.support_tickets st ON st.id = r.source_ticket_id
       LEFT JOIN auth_staff.staff_accounts ev_sa ON ev_sa.id = r.evidence_verified_by_staff_id
       WHERE COALESCE(r.listed_in_returns_queue, TRUE) = TRUE
       ORDER BY r.created_at ${sortDir}
       LIMIT 200`
    );

    const allMapped = res.rows.map((r) => {
      const normalized = normalizeReturnStatus(r.status);
      return {
        id: r.id,
        requestCode: r.return_code ?? r.request_code,
        returnCode: r.return_code ?? r.request_code,
        listedInReturnsQueue: r.listed_in_returns_queue !== false,
        sourceTicketId: r.source_ticket_id ?? null,
        sourceTicketCode: r.source_ticket_code ?? null,
        orderId: r.order_id,
        orderToken: r.order_token,
        orderLookupCode: r.lookup_code,
        orderItemId: r.order_item_id,
        orderTotalIdr: Number(r.order_total_idr ?? 0),
        productName: r.product_name_snapshot ?? "Order Item",
        productImage: r.product_image ?? null,
        colorway: r.colorway_snapshot ?? "",
        sizeEu: r.size_eu_snapshot !== null ? Number(r.size_eu_snapshot) : null,
        shippingProvince: r.shipping_province,
        requestType: r.request_type,
        requestedVariantId: r.requested_variant_id,
        reason: r.reason,
        reviewNotes: r.review_notes ?? null,
        evidenceChecklist: r.evidence_checklist_json ?? {},
        evidenceVerdict: r.evidence_verdict ?? null,
        evidenceVerifiedAt: r.evidence_verified_at ? new Date(r.evidence_verified_at).toISOString() : null,
        evidenceVerifiedByName: r.evidence_verified_by_name ?? null,
        evidenceVerifiedByRole: r.evidence_verified_by_role
          ? formatStaffRoleLabel(r.evidence_verified_by_role)
          : null,
        proofPhotos: Array.isArray(r.proof_photos_json) ? r.proof_photos_json : [],
        status: normalized,
        rawStatus: r.status,
        customerReturnAwb: r.customer_return_awb,
        replacementAwb: r.replacement_awb,
        restockedOriginal: r.restocked_original,
        createdAt: new Date(r.created_at).toISOString(),
        createdAtWib: formatDateWib(r.created_at, true),
      };
    });

    const kpis = {
      total: allMapped.length,
      pendingReview: allMapped.filter((r) => r.status === "pending_review").length,
      reviewing: allMapped.filter((r) => r.status === "reviewing").length,
      doneReview: allMapped.filter((r) => r.status === "done_review").length,
      packing: allMapped.filter((r) => r.status === "packing").length,
      shipping: allMapped.filter((r) => r.status === "shipping").length,
      refunded: allMapped.filter((r) => r.status === "refunded").length,
      delivered: allMapped.filter((r) => r.status === "delivered").length,
      rejected: allMapped.filter((r) => r.status === "rejected").length,
    };

    const needle = rawQ.q?.trim().toLowerCase() ?? "";
    const statusFilters = parseMultiQueryParam(rawQ.status)?.map((s) => normalizeReturnStatus(s));
    const typeFilters = parseMultiQueryParam(rawQ.type);
    const filtered = allMapped.filter((r) => {
      if (statusFilters && statusFilters.length > 0 && !statusFilters.includes(r.status)) return false;
      if (typeFilters && typeFilters.length > 0 && !typeFilters.includes(r.requestType)) return false;
      if (rawQ.dateFrom && !Number.isNaN(Date.parse(rawQ.dateFrom)) && Date.parse(r.createdAt) < Date.parse(rawQ.dateFrom)) return false;
      if (rawQ.dateTo && !Number.isNaN(Date.parse(rawQ.dateTo)) && Date.parse(r.createdAt) > Date.parse(rawQ.dateTo)) return false;
      if (
        needle &&
        !r.returnCode.toLowerCase().includes(needle) &&
        !r.orderLookupCode.toLowerCase().includes(needle) &&
        !r.productName.toLowerCase().includes(needle) &&
        !(r.sourceTicketCode ?? "").toLowerCase().includes(needle)
      ) {
        return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return {
      page: safePage,
      pageSize,
      total: filtered.length,
      totalPages,
      kpis,
      returns: paged,
    };
  });

  // Dedicated Return & Size Exchange Review Detail endpoint (by returnCode OR id)
  app.get<{ Params: { returnId: string } }>(
    "/api/ops/returns/:returnId",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply);
      const res = await deps.pool.query<
        ReturnRequestRow & {
          lookup_code: string;
          order_token: string;
          order_status: string;
          shipping_province: string;
          order_total_idr: string;
          courier_name_snapshot: string;
          awb_tracking_number: string | null;
          product_name_snapshot: string | null;
          product_image: string | null;
          colorway_snapshot: string | null;
          size_eu_snapshot: string | number | null;
          source_ticket_code: string | null;
          source_ticket_subject: string | null;
          source_ticket_category: string | null;
          source_ticket_message: string | null;
          source_ticket_status: string | null;
          source_ticket_priority: string | null;
          source_ticket_priority_locked: boolean | null;
          source_ticket_assignee_name: string | null;
          review_started_by_name: string | null;
          evidence_verified_by_name: string | null;
          evidence_verified_by_role: string | null;
          customer_name: string;
          customer_email_masked: string;
          requested_size_eu: string | null;
        }
      >(
        `SELECT r.*, o.lookup_code, o.order_token, o.status AS order_status,
                o.shipping_province, o.total_payment_idr::text AS order_total_idr,
                o.courier_name_snapshot, o.awb_tracking_number,
                oi.product_name_snapshot, oi.colorway_snapshot, oi.size_eu_snapshot,
                (SELECT p.images_json->>0 FROM commerce.products p WHERE p.id = oi.product_id LIMIT 1) AS product_image,
                st.ticket_code AS source_ticket_code, st.subject AS source_ticket_subject,
                st.category AS source_ticket_category, st.message AS source_ticket_message,
                st.status AS source_ticket_status, st.priority AS source_ticket_priority,
                COALESCE(st.priority_locked, FALSE) AS source_ticket_priority_locked,
                st_sa.full_name AS source_ticket_assignee_name,
                rev_sa.full_name AS review_started_by_name,
                ev_sa.full_name AS evidence_verified_by_name,
                ev_sa.role AS evidence_verified_by_role,
                u.full_name AS customer_name, u.email_masked AS customer_email_masked,
                rv.size_eu::text AS requested_size_eu
         FROM commerce.return_exchange_requests r
         JOIN commerce.orders o ON o.id = r.order_id
         JOIN auth_customer.users u ON u.id = r.user_id
         LEFT JOIN commerce.order_items oi ON oi.id = r.order_item_id
         LEFT JOIN commerce.support_tickets st ON st.id = COALESCE(
           r.source_ticket_id,
           (SELECT st2.id FROM commerce.support_tickets st2 WHERE st2.linked_return_id = r.id ORDER BY st2.updated_at DESC LIMIT 1)
         )
         LEFT JOIN auth_staff.staff_accounts st_sa ON st_sa.id = st.assignee_staff_id
         LEFT JOIN auth_staff.staff_accounts rev_sa ON rev_sa.id = r.review_started_by_staff_id
         LEFT JOIN auth_staff.staff_accounts ev_sa ON ev_sa.id = r.evidence_verified_by_staff_id
         LEFT JOIN commerce.product_variants rv ON rv.id = r.requested_variant_id
         WHERE r.id = $1 OR UPPER(COALESCE(r.return_code, r.request_code)) = UPPER($1)
         LIMIT 1`,
        [req.params.returnId]
      );
      const r = res.rows[0];
      if (!r) {
        throw new AppError(404, "RETURN_NOT_FOUND", "Return/exchange request not found");
      }

      const code = r.return_code ?? r.request_code;
      const claimedIds = Array.isArray(r.claimed_evidence_attachment_ids)
        ? r.claimed_evidence_attachment_ids.filter((id): id is string => typeof id === "string")
        : [];
      const linkedTicketId = r.source_ticket_id ?? null;
      const [attRes, ticketHistRes, returnHistRes] = await Promise.all([
        r.source_ticket_id || r.source_ticket_code
          ? deps.pool.query<{ id: string; original_name_sanitized: string }>(
              `SELECT a.id, a.original_name_sanitized
               FROM commerce.support_ticket_attachments a
               JOIN commerce.support_tickets t ON t.id = a.ticket_id
               WHERE ($1::text IS NOT NULL AND t.id = $1::text)
                  OR ($2::text IS NOT NULL AND t.ticket_code = $2::text)
               ORDER BY a.created_at ASC`,
              [linkedTicketId, r.source_ticket_code ?? null]
            )
          : Promise.resolve({ rows: [] as Array<{ id: string; original_name_sanitized: string }> }),
        r.source_ticket_id || r.source_ticket_code
          ? deps.pool.query<{
              id: string;
              from_status: string | null;
              to_status: string;
              actor_display_name: string;
              actor_role: string;
              note: string | null;
              created_at: Date;
            }>(
              `SELECT h.id, h.from_status, h.to_status, h.actor_display_name, h.actor_role, h.note, h.created_at
               FROM commerce.support_ticket_status_history h
               JOIN commerce.support_tickets t ON t.id = h.ticket_id
               WHERE ($1::text IS NOT NULL AND t.id = $1::text)
                  OR ($2::text IS NOT NULL AND t.ticket_code = $2::text)
               ORDER BY h.created_at ASC, h.id ASC`,
              [linkedTicketId, r.source_ticket_code ?? null]
            )
          : Promise.resolve({
              rows: [] as Array<{
                id: string;
                from_status: string | null;
                to_status: string;
                actor_display_name: string;
                actor_role: string;
                note: string | null;
                created_at: Date;
              }>,
            }),
        deps.pool.query<{
          id: string;
          from_status: string | null;
          to_status: string;
          event_type: string;
          note: string | null;
          actor_name: string | null;
          actor_role: string | null;
          created_at: Date;
        }>(
          `SELECT h.id, h.from_status, h.to_status, h.event_type, h.note, h.actor_name, h.actor_role, h.created_at
           FROM commerce.return_status_history h
           WHERE h.return_request_id = $1
           ORDER BY h.created_at ASC, h.id ASC`,
          [r.id]
        ),
      ]);

      const filteredAtts =
        claimedIds.length > 0
          ? attRes.rows.filter((a) => claimedIds.includes(a.id))
          : attRes.rows;

      // Operational timeline merges Ticket + Return history tables directly (never ops.audit_logs)
      const historyTimeline = [
        ...ticketHistRes.rows.map((h) => ({
          id: h.id,
          source: "ticket" as const,
          eventType: h.from_status
            ? `TICKET_${h.to_status.toUpperCase()}`
            : "TICKET_OPENED",
          fromStatus: h.from_status,
          toStatus: h.to_status,
          actorName: h.actor_display_name,
          actorRole: formatStaffRoleLabel(h.actor_role),
          note: h.note ?? null,
          at: new Date(h.created_at).toISOString(),
          atWib: formatDateWib(h.created_at, true),
        })),
        ...returnHistRes.rows.map((h) => ({
          id: h.id,
          source: "return" as const,
          eventType: h.event_type,
          fromStatus: h.from_status,
          toStatus: h.to_status,
          actorName: h.actor_name ?? "Alpha Operations",
          actorRole: formatStaffRoleLabel(h.actor_role),
          note: h.note ?? null,
          at: new Date(h.created_at).toISOString(),
          atWib: formatDateWib(h.created_at, true),
        })),
      ].sort((a, b) => {
        const dt = Date.parse(a.at) - Date.parse(b.at);
        if (dt !== 0) return dt;
        if (a.source !== b.source) return a.source === "ticket" ? -1 : 1;
        return a.id.localeCompare(b.id);
      });

      return {
        returnRequest: {
          id: r.id,
          returnCode: code,
          requestCode: code,
          listedInReturnsQueue: r.listed_in_returns_queue !== false,
          sourceTicketId: r.source_ticket_id ?? null,
          sourceTicketCode: r.source_ticket_code ?? null,
          sourceTicketSubject: r.source_ticket_subject ?? null,
          sourceTicketCategory: r.source_ticket_category ?? null,
          sourceTicketMessage: r.source_ticket_message ?? null,
          sourceTicketStatus: r.source_ticket_status ?? null,
          sourceTicketPriority: r.source_ticket_priority ?? null,
          sourceTicketPriorityLocked: Boolean(r.source_ticket_priority_locked),
          sourceTicketAssigneeName: r.source_ticket_assignee_name ?? null,
          orderId: r.order_id,
          orderToken: r.order_token,
          orderLookupCode: r.lookup_code,
          orderStatus: r.order_status,
          orderTotalIdr: Number(r.order_total_idr ?? 0),
          courierName: r.courier_name_snapshot,
          orderAwb: r.awb_tracking_number,
          customerName: r.customer_name,
          customerEmailMasked: r.customer_email_masked,
          shippingProvince: r.shipping_province,
          productName: r.product_name_snapshot ?? "Order Item",
          productImage: r.product_image ?? null,
          colorway: r.colorway_snapshot ?? "",
          sizeEu: r.size_eu_snapshot !== null ? Number(r.size_eu_snapshot) : null,
          requestedSizeEu: r.requested_size_eu ? Number(r.requested_size_eu) : null,
          requestType: r.request_type,
          requestedVariantId: r.requested_variant_id,
          reason: r.reason,
          reviewNotes: r.review_notes ?? "",
          evidenceChecklist: r.evidence_checklist_json ?? {},
          reviewStartedAt: r.review_started_at ? new Date(r.review_started_at).toISOString() : null,
          reviewStartedByStaffId: r.review_started_by_staff_id ?? null,
          reviewStartedByName: r.review_started_by_name ?? null,
          evidenceVerdict: r.evidence_verdict ?? null,
          evidenceVerdictNotes: r.evidence_verdict_notes ?? null,
          evidenceVerifiedAt: r.evidence_verified_at ? new Date(r.evidence_verified_at).toISOString() : null,
          evidenceVerifiedByStaffId: r.evidence_verified_by_staff_id ?? null,
          evidenceVerifiedByName: r.evidence_verified_by_name ?? null,
          evidenceVerifiedByRole: r.evidence_verified_by_role
            ? formatStaffRoleLabel(r.evidence_verified_by_role)
            : null,
          claimedEvidenceAttachmentIds: claimedIds,
          status: normalizeReturnStatus(r.status),
          rawStatus: r.status,
          customerReturnAwb: r.customer_return_awb,
          replacementAwb: r.replacement_awb,
          restockedOriginal: r.restocked_original,
          evidenceAttachments:
            r.source_ticket_code
              ? filteredAtts.map((a) => ({
                  id: a.id,
                  name: a.original_name_sanitized,
                  url: `/api/ops/tickets/${encodeURIComponent(r.source_ticket_code!)}/attachments/${encodeURIComponent(a.id)}`,
                }))
              : [],
          historyTimeline,
          timeline: historyTimeline.map((h) => ({
            eventType: h.eventType,
            actor: `${h.actorName} (${h.actorRole})`,
            after: h.note ? { note: h.note, source: h.source } : { source: h.source },
            at: h.at,
            atWib: h.atWib,
          })),
          createdAt: new Date(r.created_at).toISOString(),
          createdAtWib: formatDateWib(r.created_at, true),
        },
      };
    }
  );

  const POST_REVIEW_LOCKED_STATUSES: ReadonlySet<ReturnLifecycleStatus> = new Set([
    "done_review",
    "packing",
    "shipping",
    "delivered",
    "refunded",
  ]);

  // FR-1100-31: Double-confirmed Start Review unlocks the Return Evidence Verification Checklist
  app.post<{ Params: { returnId: string } }>(
    "/api/ops/returns/:returnId/start-review",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      assertTypedConfirmation(extractTypedConfirmationToken(req), "START REVIEW");

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const lockedRes = await client.query<ReturnRequestRow>(
          `SELECT * FROM commerce.return_exchange_requests
           WHERE id = $1 OR UPPER(COALESCE(return_code, request_code)) = UPPER($1)
           FOR UPDATE`,
          [req.params.returnId]
        );
        const locked = lockedRes.rows[0];
        if (!locked) {
          throw new AppError(404, "RETURN_NOT_FOUND", "Return/exchange request not found");
        }
        const currentNorm = normalizeReturnStatus(locked.status);
        if (locked.evidence_verdict === "valid" || POST_REVIEW_LOCKED_STATUSES.has(currentNorm)) {
          throw new AppError(
            409,
            "RETURN_EVIDENCE_LOCKED",
            "Evidence has already been verified valid and is permanently locked."
          );
        }
        const code = locked.return_code ?? locked.request_code;
        const nextNorm: ReturnLifecycleStatus =
          currentNorm === "pending_review" ? "reviewing" : currentNorm;

        const upd = await client.query<ReturnRequestRow>(
          `UPDATE commerce.return_exchange_requests
           SET review_started_at = COALESCE(review_started_at, NOW()),
               review_started_by_staff_id = COALESCE(review_started_by_staff_id, $2),
               status = $3,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [locked.id, staff.id, nextNorm]
        );
        const updated = upd.rows[0]!;

        await client.query(
          `INSERT INTO commerce.return_status_history (
             id, return_request_id, from_status, to_status, event_type, note,
             actor_staff_id, actor_name, actor_role, created_at
           ) VALUES ($1,$2,$3,$4,'review_started',$5,$6,$7,$8,NOW())`,
          [
            `rsh_${generateNonSequentialId(16)}`,
            locked.id,
            currentNorm,
            nextNorm,
            "Review started to unlock evidence verification checklist",
            staff.id,
            staff.full_name,
            formatStaffRoleLabel(staff.role),
          ]
        );

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "RETURN_REVIEW_STARTED",
          targetType: "return_exchange",
          targetId: code,
          beforeJson: { status: currentNorm, reviewStartedAt: locked.review_started_at ?? null },
          afterJson: {
            status: nextNorm,
            reviewStartedAt: updated.review_started_at ? new Date(updated.review_started_at).toISOString() : null,
            reviewStartedByStaffId: updated.review_started_by_staff_id ?? staff.id,
          },
          ipSummary: summarizeIp(req.ip),
        });

        await client.query("COMMIT");
        return {
          returnRequest: {
            id: updated.id,
            returnCode: code,
            status: nextNorm,
            reviewStartedAt: updated.review_started_at
              ? new Date(updated.review_started_at).toISOString()
              : null,
            reviewStartedByStaffId: updated.review_started_by_staff_id ?? staff.id,
            reviewStartedByName: staff.full_name,
          },
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // FR-1100-31 (Option 3A): Evidence verification verdict; invalid proof is the SOLE path to re-open a Support Ticket
  app.post<{ Params: { returnId: string } }>(
    "/api/ops/returns/:returnId/verify-evidence",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const body = parseOrThrow(ReturnVerifyEvidenceSchema, req.body);
      const expectedToken = body.verdict === "valid" ? "VERIFY VALID" : "VERIFY INVALID";
      assertTypedConfirmation(extractTypedConfirmationToken(req), expectedToken);

      const notesClean = (body.notes ?? "").trim();
      if (body.verdict === "valid") {
        const missing = RETURN_EVIDENCE_CHECKLIST_ITEMS.filter(
          (item) => !body.checklist[item.id]
        );
        if (missing.length > 0) {
          throw new AppError(
            422,
            "CHECKLIST_INCOMPLETE",
            "Complete all required evidence verification checks before marking proof valid."
          );
        }
      } else if (notesClean.length === 0) {
        throw new AppError(
          422,
          "NOTES_REQUIRED",
          "Provide a clear explanation of why the return evidence is invalid or insufficient."
        );
      }

      const ipSummary = summarizeIp(req.ip);
      let emailPayload: { to: string; subject: string; text: string } | null = null;
      let reopenedTicketPayload: {
        ticketCode: string;
        status: string;
        priority: string;
        priorityLocked: boolean;
      } | null = null;

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const lockedRes = await client.query<ReturnRequestRow>(
          `SELECT * FROM commerce.return_exchange_requests
           WHERE id = $1 OR UPPER(COALESCE(return_code, request_code)) = UPPER($1)
           FOR UPDATE`,
          [req.params.returnId]
        );
        const locked = lockedRes.rows[0];
        if (!locked) {
          throw new AppError(404, "RETURN_NOT_FOUND", "Return/exchange request not found");
        }
        const currentNorm = normalizeReturnStatus(locked.status);
        if (locked.evidence_verdict === "valid" || POST_REVIEW_LOCKED_STATUSES.has(currentNorm)) {
          throw new AppError(
            409,
            "RETURN_EVIDENCE_LOCKED",
            "Evidence has already been verified valid and is permanently locked."
          );
        }
        if (!locked.review_started_at) {
          throw new AppError(
            409,
            "RETURN_REVIEW_NOT_STARTED",
            "Click Start Review before verifying return evidence."
          );
        }
        const code = locked.return_code ?? locked.request_code;

        const nextNorm: ReturnLifecycleStatus =
          body.verdict === "valid" && (currentNorm === "pending_review" || currentNorm === "reviewing")
            ? "done_review"
            : currentNorm;
        const nextListed = body.verdict === "valid";

        const updRet = await client.query<ReturnRequestRow>(
          `UPDATE commerce.return_exchange_requests
           SET evidence_checklist_json = $2::jsonb,
               evidence_verdict = $3,
               evidence_verdict_notes = $4,
               evidence_verified_at = NOW(),
               evidence_verified_by_staff_id = $5,
               listed_in_returns_queue = $6,
               status = $7,
               review_notes = CASE WHEN $4 <> '' THEN $4 ELSE review_notes END,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [locked.id, JSON.stringify(body.checklist), body.verdict, notesClean, staff.id, nextListed, nextNorm]
        );
        const updated = updRet.rows[0]!;
        const actorRoleLabel = formatStaffRoleLabel(staff.role);

        if (body.verdict === "valid") {
          await client.query(
            `INSERT INTO commerce.return_status_history (
               id, return_request_id, from_status, to_status, event_type, note,
               actor_staff_id, actor_name, actor_role, created_at
             ) VALUES ($1,$2,$3,$4,'evidence_valid_locked',$5,$6,$7,$8,NOW())`,
            [
              `rsh_${generateNonSequentialId(16)}`,
              locked.id,
              currentNorm,
              nextNorm,
              notesClean || "Evidence verified valid and permanently locked",
              staff.id,
              staff.full_name,
              actorRoleLabel,
            ]
          );

          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "RETURN_EVIDENCE_VERIFIED_VALID",
            targetType: "return_exchange",
            targetId: code,
            beforeJson: { status: currentNorm, evidenceVerdict: locked.evidence_verdict ?? null },
            afterJson: {
              status: nextNorm,
              evidenceVerdict: "valid",
              listedInReturnsQueue: true,
              checklist: body.checklist,
              notes: notesClean || null,
            },
            ipSummary,
          });
        } else {
          await client.query(
            `INSERT INTO commerce.return_status_history (
               id, return_request_id, from_status, to_status, event_type, note,
               actor_staff_id, actor_name, actor_role, created_at
             ) VALUES ($1,$2,$3,$4,'evidence_invalid_reopened',$5,$6,$7,$8,NOW())`,
            [
              `rsh_${generateNonSequentialId(16)}`,
              locked.id,
              currentNorm,
              nextNorm,
              `Unlisted from active queue & linked ticket re-opened (Urgent): ${notesClean.slice(0, 240)}`,
              staff.id,
              staff.full_name,
              actorRoleLabel,
            ]
          );

          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "RETURN_EVIDENCE_VERIFIED_INVALID",
            targetType: "return_exchange",
            targetId: code,
            beforeJson: { status: currentNorm, evidenceVerdict: locked.evidence_verdict ?? null },
            afterJson: {
              status: nextNorm,
              evidenceVerdict: "invalid",
              listedInReturnsQueue: false,
              checklist: body.checklist,
              notes: notesClean,
            },
            ipSummary,
          });

          const tRes = await client.query<{
            id: string;
            ticket_code: string;
            user_id: string;
            status: string;
            priority: string;
            assignee_staff_id: string | null;
            email_enc: string;
          }>(
            `SELECT st.id, st.ticket_code, st.user_id, st.status, st.priority,
                    st.assignee_staff_id, u.email_enc
             FROM commerce.support_tickets st
             JOIN auth_customer.users u ON u.id = st.user_id
             WHERE ($1::text IS NOT NULL AND st.id = $1::text)
                OR st.linked_return_id = $2::text
             ORDER BY (st.id = $1::text) DESC NULLS LAST, st.updated_at DESC
             LIMIT 1
             FOR UPDATE OF st`,
            [locked.source_ticket_id ?? null, locked.id]
          );
          const ticket = tRes.rows[0];
          if (ticket) {
              const reopenedStatus = ticket.assignee_staff_id ? "in_progress" : "open";
              await client.query(
                `UPDATE commerce.support_tickets
                 SET status = $2,
                     resolved_at = NULL,
                     closed_at = NULL,
                     priority = 'urgent',
                     priority_locked = TRUE,
                     reopened_from_return_id = $3,
                     updated_at = NOW()
                 WHERE id = $1`,
                [ticket.id, reopenedStatus, locked.id]
              );

              const roleLabel =
                staff.role === "admin_manager"
                  ? "Admin Manager"
                  : staff.role === "ordinary_admin"
                    ? "Basic Admin"
                    : "Developer";
              await client.query(
                `INSERT INTO commerce.support_ticket_status_history (
                   id, ticket_id, from_status, to_status, actor_staff_id,
                   actor_display_name, actor_role, note, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
                [
                  `sth_${generateNonSequentialId(16)}`,
                  ticket.id,
                  ticket.status,
                  reopenedStatus,
                  staff.id,
                  staff.full_name,
                  roleLabel,
                  `Re-opened (Urgent — Invalid Return Evidence): ${notesClean.slice(0, 180)}`,
                ]
              );

              const customerMsg =
                `Your return evidence for request ${code} requires valid re-submission. ` +
                `We have re-opened ticket ${ticket.ticket_code} with Urgent priority so our team can assist you. ` +
                `Details: ${notesClean}`;

              await client.query(
                `INSERT INTO commerce.support_ticket_messages (
                   id, ticket_id, sender_role, sender_id, sender_display_name, body, is_internal
                 ) VALUES ($1,$2,'staff','system_alpha','Alpha Support System',$3,FALSE)`,
                [`tkm_${generateNonSequentialId(16)}`, ticket.id, customerMsg]
              );

              await client.query(
                `INSERT INTO commerce.notifications (
                   id, recipient_type, recipient_id, event_type, title, body, link_path
                 ) VALUES ($1,'customer',$2,'SUPPORT_TICKET_REOPENED',$3,$4,$5)`,
                [
                  `ntf_${generateNonSequentialId(16)}`,
                  ticket.user_id,
                  `Ticket ${ticket.ticket_code} re-opened (Urgent)`,
                  `Return ${code} needs valid proof re-submission. Your ticket has been re-opened with Urgent priority.`,
                  `/account/support/tickets/${encodeURIComponent(ticket.ticket_code)}`,
                ]
              );

              await appendAuditLog(client, {
                actorId: staff.id,
                actorRole: staff.role,
                eventType: "SUPPORT_TICKET_REOPENED_FROM_RETURN",
                targetType: "support_ticket",
                targetId: ticket.ticket_code,
                beforeJson: { status: ticket.status, priority: ticket.priority, priorityLocked: false },
                afterJson: {
                  status: reopenedStatus,
                  priority: "urgent",
                  priorityLocked: true,
                  reopenedFromReturnCode: code,
                },
                reason: notesClean,
                ipSummary,
              });

              await emitOpsNotification(client, {
                recipientScope: "role:ops_staff",
                category: "tickets",
                eventType: "SUPPORT_TICKET_REOPENED",
                title: `Ticket ${ticket.ticket_code} re-opened · Urgent`,
                body: `Invalid return proof on ${code}. Priority permanently locked to Urgent.`,
                linkPath: `/admin/tickets/${ticket.ticket_code}`,
                metadata: { ticketCode: ticket.ticket_code, returnCode: code, priorityLocked: true },
              });

              reopenedTicketPayload = {
                ticketCode: ticket.ticket_code,
                status: reopenedStatus,
                priority: "urgent",
                priorityLocked: true,
              };

              if (deps.env?.PII_ENCRYPTION_KEY_HEX && deps.notifications) {
                try {
                  const toEmail = decryptPii(ticket.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
                  emailPayload = {
                    to: toEmail,
                    subject: `Action Required: Ticket ${ticket.ticket_code} Re-opened (Urgent)`,
                    text: customerMsg,
                  };
                } catch {
                  // Do not block DB commit on email decryption issues
                }
              }
            }
        }

        await client.query("COMMIT");

        if (emailPayload && deps.notifications) {
          await deps.notifications.sendEmail(emailPayload).catch(() => undefined);
        }

        return {
          returnRequest: {
            id: updated.id,
            returnCode: code,
            status: normalizeReturnStatus(updated.status),
            listedInReturnsQueue: updated.listed_in_returns_queue !== false,
            evidenceVerdict: updated.evidence_verdict,
            evidenceVerdictNotes: updated.evidence_verdict_notes,
            evidenceVerifiedAt: updated.evidence_verified_at
              ? new Date(updated.evidence_verified_at).toISOString()
              : null,
            evidenceVerifiedByStaffId: updated.evidence_verified_by_staff_id ?? staff.id,
            evidenceVerifiedByName: staff.full_name,
            evidenceVerifiedByRole: actorRoleLabel,
            evidenceChecklist: updated.evidence_checklist_json ?? {},
          },
          reopenedTicket: reopenedTicketPayload,
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  app.patch<{ Params: { returnId: string } }>(
    "/api/ops/returns/:returnId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });

      const preRes = await deps.pool.query<ReturnRequestRow & { lookup_code: string }>(
        `SELECT r.*, o.lookup_code
         FROM commerce.return_exchange_requests r
         JOIN commerce.orders o ON o.id = r.order_id
         WHERE r.id = $1 OR UPPER(COALESCE(r.return_code, r.request_code)) = UPPER($1)
         LIMIT 1`,
        [req.params.returnId]
      );
      const pre = preRes.rows[0];
      if (!pre) {
        throw new AppError(404, "RETURN_NOT_FOUND", "Return/exchange request not found");
      }

      const code = pre.return_code ?? pre.request_code;
      assertTypedConfirmation(extractTypedConfirmationToken(req), code);
      const body = parseOrThrow(ReturnDecisionSchema, req.body);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");

        const lockedRes = await client.query<ReturnRequestRow>(
          "SELECT * FROM commerce.return_exchange_requests WHERE id = $1 FOR UPDATE",
          [pre.id]
        );
        const locked = lockedRes.rows[0]!;
        const currentNorm = normalizeReturnStatus(locked.status);

        const nextNorm: ReturnLifecycleStatus = body.status
          ? normalizeReturnStatus(body.status)
          : currentNorm;

        const isStatusChanging = body.status !== undefined && nextNorm !== currentNorm;
        if (isStatusChanging) {
          if (!isValidForwardReturnTransition(currentNorm, nextNorm, locked.request_type)) {
            throw new AppError(
              422,
              "INVALID_RETURN_TRANSITION",
              `Cannot transition ${locked.request_type} request ${code} from ${currentNorm} to ${nextNorm}`
            );
          }
        }
        const isPostReviewLocked =
          locked.evidence_verdict === "valid" || POST_REVIEW_LOCKED_STATUSES.has(currentNorm);
        if (
          isPostReviewLocked &&
          body.evidenceChecklist !== undefined &&
          !areChecklistsEqual(body.evidenceChecklist, locked.evidence_checklist_json)
        ) {
          throw new AppError(
            409,
            "RETURN_EVIDENCE_LOCKED",
            "Evidence verification checklist is permanently locked after being marked valid."
          );
        }
        if (
          isPostReviewLocked &&
          body.reviewNotes !== undefined &&
          (body.reviewNotes ?? "") !== (locked.review_notes ?? "") &&
          !isStatusChanging
        ) {
          throw new AppError(
            409,
            "RETURN_EVIDENCE_LOCKED",
            "Evidence verification notes are permanently locked after being marked valid."
          );
        }
        if (
          body.evidenceChecklist !== undefined &&
          !locked.review_started_at &&
          nextNorm === "pending_review"
        ) {
          throw new AppError(
            409,
            "RETURN_REVIEW_NOT_STARTED",
            "Click Start Review before editing the evidence verification checklist."
          );
        }
        if (
          isStatusChanging &&
          locked.evidence_verdict === "invalid" &&
          (nextNorm === "done_review" ||
            nextNorm === "packing" ||
            nextNorm === "shipping" ||
            nextNorm === "refunded" ||
            nextNorm === "delivered")
        ) {
          throw new AppError(
            409,
            "RETURN_EVIDENCE_INVALID",
            "Cannot approve or fulfill this return while evidence verdict is invalid."
          );
        }

        const targetVariantId = body.requestedVariantId ?? locked.requested_variant_id;
        if (
          isStatusChanging &&
          nextNorm === "done_review" &&
          locked.request_type === "size_exchange" &&
          targetVariantId
        ) {
          const reserveRes = await client.query(
            `UPDATE commerce.product_variants
             SET stock_available = stock_available - 1,
                 stock_reserved = stock_reserved + 1,
                 updated_at = NOW()
             WHERE id = $1 AND stock_available >= 1`,
            [targetVariantId]
          );
          if ((reserveRes.rowCount ?? 0) === 0) {
            throw new AppError(
              409,
              "OUT_OF_STOCK",
              "Requested replacement shoe size is currently out of stock"
            );
          }
        }

        let restockedOriginal = locked.restocked_original;
        if (body.restockOriginal && !locked.restocked_original) {
          const itemRes = await client.query<{ variant_id: string; quantity: number }>(
            "SELECT variant_id, quantity FROM commerce.order_items WHERE id = $1",
            [locked.order_item_id]
          );
          if (itemRes.rows[0]) {
            await client.query(
              `UPDATE commerce.product_variants
               SET stock_available = stock_available + $2, updated_at = NOW()
               WHERE id = $1`,
              [itemRes.rows[0].variant_id, itemRes.rows[0].quantity]
            );
            restockedOriginal = true;
          }
        }

        const nextDbStatus = isStatusChanging ? nextNorm : locked.status;
        const resolutionStatus =
          nextNorm === "refunded" || nextNorm === "delivered" || nextNorm === "rejected"
            ? nextNorm
            : locked.resolution_status ?? null;

        const upd = await client.query<ReturnRequestRow>(
          `UPDATE commerce.return_exchange_requests
           SET status = $2,
               resolution_status = $3,
               review_notes = COALESCE($4, review_notes),
               evidence_checklist_json = COALESCE($5::jsonb, evidence_checklist_json),
               requested_variant_id = COALESCE($6, requested_variant_id),
               customer_return_awb = COALESCE($7, customer_return_awb),
               replacement_awb = COALESCE($8, replacement_awb),
               restocked_original = $9,
               review_started_at = CASE WHEN $2 = 'reviewing' THEN COALESCE(review_started_at, NOW()) ELSE review_started_at END,
               review_started_by_staff_id = CASE WHEN $2 = 'reviewing' THEN COALESCE(review_started_by_staff_id, $10) ELSE review_started_by_staff_id END,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            locked.id,
            nextDbStatus,
            resolutionStatus,
            body.reviewNotes !== undefined ? body.reviewNotes : null,
            body.evidenceChecklist ? JSON.stringify(body.evidenceChecklist) : null,
            targetVariantId ?? null,
            body.customerReturnAwb ?? null,
            body.replacementAwb ?? null,
            restockedOriginal,
            staff.id,
          ]
        );
        const updated = upd.rows[0]!;

        // 5A+ / FR-1100-39: 1:1 parent order sync inside the same transaction (FOR UPDATE)
        if (isStatusChanging && nextNorm === "refunded") {
          await client.query("SELECT id FROM commerce.orders WHERE id = $1 FOR UPDATE", [
            locked.order_id,
          ]);
          await client.query(
            `UPDATE commerce.orders
             SET status = 'refunded',
                 payment_status = 'refunded',
                 source_return_request_id = $2,
                 updated_at = NOW()
             WHERE id = $1`,
            [locked.order_id, locked.id]
          );
        } else if (isStatusChanging && nextNorm === "delivered") {
          await client.query("SELECT id FROM commerce.orders WHERE id = $1 FOR UPDATE", [
            locked.order_id,
          ]);
          await client.query(
            `UPDATE commerce.orders
             SET status = 'delivered',
                 payment_status = 'refunded',
                 delivered_at = COALESCE(delivered_at, NOW()),
                 source_return_request_id = $2,
                 updated_at = NOW()
             WHERE id = $1`,
            [locked.order_id, locked.id]
          );
        }

        if (isStatusChanging) {
          await client.query(
            `INSERT INTO commerce.return_status_history (
               id, return_request_id, from_status, to_status, event_type, note,
               actor_staff_id, actor_name, actor_role, created_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())`,
            [
              `rsh_${generateNonSequentialId(16)}`,
              locked.id,
              currentNorm,
              nextNorm,
              mapReturnEventType(nextNorm),
              nextNorm === "shipping" && updated.replacement_awb
                ? `Dispatched with AWB ${updated.replacement_awb}`
                : nextNorm === "rejected" && body.reviewNotes
                  ? body.reviewNotes.slice(0, 240)
                  : `Status advanced to ${nextNorm.replace(/_/g, " ")}`,
              staff.id,
              staff.full_name,
              formatStaffRoleLabel(staff.role),
            ]
          );

          await client.query(
            `INSERT INTO commerce.notifications (
               id, recipient_type, recipient_id, event_type, title, body, link_path
             ) VALUES ($1,'customer',$2,'RETURN_STATUS_UPDATED',$3,$4,'/orders')`,
            [
              `ntf_${generateNonSequentialId(18)}`,
              updated.user_id,
              `Return ${code}: ${nextNorm.replace(/_/g, " ")}`,
              `Your ${updated.request_type.replace(/_/g, " ")} request (${code}) is now ${nextNorm.replace(/_/g, " ")}.`,
            ]
          );

          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "ORDER_RETURN_UPDATED",
            targetType: "order",
            targetId: pre.lookup_code,
            beforeJson: { returnCode: code, status: currentNorm },
            afterJson: { returnCode: code, status: nextNorm, replacementAwb: updated.replacement_awb },
            ipSummary,
          });
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: nextNorm === "rejected" ? "RETURN_REJECTED" : isStatusChanging ? "RETURN_UPDATED" : "RETURN_NOTES_UPDATED",
          targetType: "return_exchange",
          targetId: code,
          beforeJson: { status: currentNorm },
          afterJson: {
            status: nextNorm,
            requestedVariantId: updated.requested_variant_id,
            replacementAwb: updated.replacement_awb,
            restockedOriginal: updated.restocked_original,
            reviewNotesUpdated: body.reviewNotes !== undefined,
          },
          ipSummary,
        });

        await client.query("COMMIT");
        return {
          returnRequest: {
            id: updated.id,
            returnCode: code,
            requestCode: code,
            status: nextNorm,
            reviewNotes: updated.review_notes ?? "",
            evidenceChecklist: updated.evidence_checklist_json ?? {},
            requestedVariantId: updated.requested_variant_id,
            replacementAwb: updated.replacement_awb,
            restockedOriginal: updated.restocked_original,
          },
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // =========================================================
  // 4. SCHEDULED FLASH SALES V2 (FR-22 / v1.8.0 FR-180-10 — Manager & Developer; 403 Ordinary Admin)
  // =========================================================
  async function loadPromoRules() {
    const res = await deps.pool.query<{ value_json: Record<string, unknown> }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'promo_rules' LIMIT 1"
    );
    const raw = res.rows[0]?.value_json;
    return {
      maxDiscountPercent: Number(raw?.maxDiscountPercent ?? DEFAULT_PROMO_RULES.maxDiscountPercent),
      maxConcurrentActive: Number(raw?.maxConcurrentActive ?? DEFAULT_PROMO_RULES.maxConcurrentActive),
      requireBannerPreview: Boolean(raw?.requireBannerPreview ?? DEFAULT_PROMO_RULES.requireBannerPreview),
      allowCouponOverlap: false, // Locked v1.8.0 policy: coupons non-stackable with flash sales
    };
  }

  async function enrichFlashSaleItems(flashSales: FlashSaleRow[]): Promise<Map<string, FlashSaleEnrichedItem[]>> {
    const out = new Map<string, FlashSaleEnrichedItem[]>();
    if (flashSales.length === 0) return out;
    const ids = flashSales.map((f) => f.id);
    const itemRes = await deps.pool.query<{
      flash_sale_id: string;
      product_id: string;
      promo_price_idr: string | null;
      discount_percent: number | null;
      sku_base_code: string;
      name: string;
      brand: string;
      images_json: string[];
      regular_price_idr: string;
      stock_available: number;
    }>(
      `SELECT fsi.flash_sale_id, fsi.product_id, fsi.promo_price_idr::text, fsi.discount_percent,
              p.sku_base_code, p.name, p.brand, p.images_json,
              COALESCE((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::bigint::text AS regular_price_idr,
              COALESCE((SELECT SUM(v.stock_available) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::int AS stock_available
       FROM commerce.flash_sale_items fsi
       JOIN commerce.products p ON p.id = fsi.product_id
       WHERE fsi.flash_sale_id = ANY($1::text[])
       ORDER BY fsi.created_at ASC`,
      [ids]
    );
    const fsById = new Map(flashSales.map((f) => [f.id, f]));
    for (const r of itemRes.rows) {
      const parent = fsById.get(r.flash_sale_id);
      const regularPriceIdr = Number(r.regular_price_idr);
      const discountPct =
        r.discount_percent ??
        (r.promo_price_idr && regularPriceIdr > 0
          ? Math.max(0, Math.round(((regularPriceIdr - Number(r.promo_price_idr)) / regularPriceIdr) * 100))
          : parent?.discount_percent ?? 0);
      const promoPriceIdr = r.promo_price_idr
        ? Number(r.promo_price_idr)
        : Math.round((regularPriceIdr * (100 - discountPct)) / 100);
      const arr = out.get(r.flash_sale_id) ?? [];
      arr.push({
        productId: r.product_id,
        skuBaseCode: r.sku_base_code,
        name: r.name,
        brand: r.brand,
        image: Array.isArray(r.images_json) ? (r.images_json[0] ?? null) : null,
        regularPriceIdr,
        promoPriceIdr,
        discountPercent: discountPct,
        stockAvailable: r.stock_available,
      });
      out.set(r.flash_sale_id, arr);
    }

    // Fallback for legacy rows that only have target_product_ids_json
    const missingProductIds = new Set<string>();
    for (const f of flashSales) {
      if ((out.get(f.id)?.length ?? 0) === 0 && Array.isArray(f.target_product_ids_json)) {
        for (const pid of f.target_product_ids_json) missingProductIds.add(pid);
      }
    }
    if (missingProductIds.size > 0) {
      const prodRes = await deps.pool.query<{
        id: string;
        sku_base_code: string;
        name: string;
        brand: string;
        images_json: string[];
        regular_price_idr: string;
        stock_available: number;
      }>(
        `SELECT p.id, p.sku_base_code, p.name, p.brand, p.images_json,
                COALESCE((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::bigint::text AS regular_price_idr,
                COALESCE((SELECT SUM(v.stock_available) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::int AS stock_available
         FROM commerce.products p
         WHERE p.id = ANY($1::text[])`,
        [[...missingProductIds]]
      );
      const pMap = new Map(prodRes.rows.map((p) => [p.id, p]));
      for (const f of flashSales) {
        if ((out.get(f.id)?.length ?? 0) > 0) continue;
        const arr: FlashSaleEnrichedItem[] = [];
        for (const pid of f.target_product_ids_json ?? []) {
          const p = pMap.get(pid);
          if (!p) continue;
          const regularPriceIdr = Number(p.regular_price_idr);
          arr.push({
            productId: p.id,
            skuBaseCode: p.sku_base_code,
            name: p.name,
            brand: p.brand,
            image: Array.isArray(p.images_json) ? (p.images_json[0] ?? null) : null,
            regularPriceIdr,
            promoPriceIdr: Math.round((regularPriceIdr * (100 - f.discount_percent)) / 100),
            discountPercent: f.discount_percent,
            stockAvailable: p.stock_available,
          });
        }
        if (arr.length > 0) out.set(f.id, arr);
      }
    }
    return out;
  }

  async function validateFlashSaleRules(input: {
    excludeId?: string;
    isDraft: boolean;
    status: "scheduled" | "active" | "ended" | "cancelled";
    startsAt: string;
    endsAt: string;
    pricingMode: "uniform_percent" | "per_shoe_price";
    discountPercent: number;
    items: Array<{ productId: string; promoPriceIdr?: number | null; discountPercent?: number | null }>;
    isNewSchedule?: boolean;
  }): Promise<{
    resolvedItems: Array<{ productId: string; promoPriceIdr: number; discountPercent: number }>;
  }> {
    const rules = await loadPromoRules();
    const startMs = Date.parse(input.startsAt);
    const endMs = Date.parse(input.endsAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw new AppError(422, "VALIDATION_ERROR", "Flash sale endsAt must be after startsAt");
    }

    // Load product prices & warehouse stock
    const prodIds = [...new Set(input.items.map((i) => i.productId))];
    const prodMap = new Map<string, { name: string; regularPriceIdr: number; stockAvailable: number; deleted: boolean }>();
    if (prodIds.length > 0) {
      const pRes = await deps.pool.query<{
        id: string;
        name: string;
        deleted_at: Date | null;
        regular_price_idr: string;
        stock_available: number;
      }>(
        `SELECT p.id, p.name, p.deleted_at,
                COALESCE((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::bigint::text AS regular_price_idr,
                COALESCE((SELECT SUM(v.stock_available) FROM commerce.product_variants v WHERE v.product_id = p.id AND v.is_active = TRUE), 0)::int AS stock_available
         FROM commerce.products p
         WHERE p.id = ANY($1::text[])`,
        [prodIds]
      );
      for (const r of pRes.rows) {
        prodMap.set(r.id, {
          name: r.name,
          regularPriceIdr: Number(r.regular_price_idr),
          stockAvailable: r.stock_available,
          deleted: Boolean(r.deleted_at),
        });
      }
    }

    const resolvedItems: Array<{ productId: string; promoPriceIdr: number; discountPercent: number }> = [];
    for (const rawItem of input.items) {
      const prod = prodMap.get(rawItem.productId);
      if (!prod || prod.deleted) {
        throw new AppError(422, "PRODUCT_NOT_FOUND", `Product ${rawItem.productId} is unavailable`);
      }
      if (!input.isDraft && (input.status === "scheduled" || input.status === "active") && prod.stockAvailable <= 0) {
        throw new AppError(
          422,
          "PRODUCT_OUT_OF_STOCK",
          `"${prod.name}" is out of stock and cannot be launched in a Flash Sale`
        );
      }

      let promoPriceIdr: number;
      let pct: number;
      if (input.pricingMode === "per_shoe_price" && rawItem.promoPriceIdr && rawItem.promoPriceIdr > 0) {
        promoPriceIdr = Math.round(rawItem.promoPriceIdr);
        if (promoPriceIdr >= prod.regularPriceIdr) {
          throw new AppError(
            422,
            "INVALID_PROMO_PRICE",
            `Promo price for "${prod.name}" must be lower than its regular IDR price`
          );
        }
        pct = Math.round(((prod.regularPriceIdr - promoPriceIdr) / prod.regularPriceIdr) * 100);
      } else {
        pct = rawItem.discountPercent ?? input.discountPercent;
        promoPriceIdr = Math.max(1, Math.round((prod.regularPriceIdr * (100 - pct)) / 100));
      }

      if (!input.isDraft && pct > rules.maxDiscountPercent) {
        throw new AppError(
          422,
          "DISCOUNT_EXCEEDS_CAP",
          `Discount ${pct}% on "${prod.name}" exceeds Max Discount cap (${rules.maxDiscountPercent}%)`
        );
      }
      resolvedItems.push({ productId: rawItem.productId, promoPriceIdr, discountPercent: pct });
    }

    if (input.isDraft || input.status === "ended" || input.status === "cancelled") {
      return { resolvedItems };
    }

    if (input.discountPercent > rules.maxDiscountPercent) {
      throw new AppError(
        422,
        "DISCOUNT_EXCEEDS_CAP",
        `Discount ${input.discountPercent}% exceeds Max Discount cap (${rules.maxDiscountPercent}%)`
      );
    }

    if (input.isNewSchedule && input.status === "scheduled" && startMs < Date.now() - 60_000) {
      throw new AppError(
        422,
        "PAST_START_DATE",
        "Scheduled flash sale start time must be in the future (WIB)"
      );
    }

    // Overlapping active/scheduled campaigns check (slot cap + product conflict)
    const overlapRes = await deps.pool.query<{
      id: string;
      promo_slug: string;
      title: string;
      target_product_ids_json: string[];
    }>(
      `SELECT f.id, f.promo_slug, f.title, f.target_product_ids_json
       FROM commerce.flash_sales f
       WHERE COALESCE(f.is_draft, FALSE) = FALSE
         AND f.status IN ('active', 'scheduled')
         AND f.ends_at > $1::timestamptz
         AND f.starts_at < $2::timestamptz
         ${input.excludeId ? "AND f.id <> $3" : ""}`,
      input.excludeId
        ? [input.startsAt, input.endsAt, input.excludeId]
        : [input.startsAt, input.endsAt]
    );

    if (overlapRes.rows.length >= rules.maxConcurrentActive) {
      throw new AppError(
        409,
        "FLASH_SALE_SLOT_LIMIT",
        `Concurrent campaign limit (${rules.maxConcurrentActive}) reached for this schedule window`
      );
    }

    if (prodIds.length > 0 && overlapRes.rows.length > 0) {
      const overlapIds = overlapRes.rows.map((r) => r.id);
      const itemOverlap = await deps.pool.query<{
        flash_sale_id: string;
        product_id: string;
      }>(
        `SELECT flash_sale_id, product_id
         FROM commerce.flash_sale_items
         WHERE flash_sale_id = ANY($1::text[]) AND product_id = ANY($2::text[])`,
        [overlapIds, prodIds]
      );
      for (const hit of itemOverlap.rows) {
        const conflict = overlapRes.rows.find((r) => r.id === hit.flash_sale_id);
        const pName = prodMap.get(hit.product_id)?.name ?? hit.product_id;
        throw new AppError(
          409,
          "FLASH_SALE_PRODUCT_CONFLICT",
          `"${pName}" is already scheduled in overlapping campaign "${conflict?.title ?? conflict?.promo_slug}"`,
          { conflictCampaignSlug: conflict?.promo_slug, conflictCampaignTitle: conflict?.title, productId: hit.product_id }
        );
      }
      for (const ov of overlapRes.rows) {
        const legacySet = new Set(Array.isArray(ov.target_product_ids_json) ? ov.target_product_ids_json : []);
        const hitPid = prodIds.find((pid) => legacySet.has(pid));
        if (hitPid) {
          const pName = prodMap.get(hitPid)?.name ?? hitPid;
          throw new AppError(
            409,
            "FLASH_SALE_PRODUCT_CONFLICT",
            `"${pName}" is already scheduled in overlapping campaign "${ov.title}"`,
            { conflictCampaignSlug: ov.promo_slug, conflictCampaignTitle: ov.title, productId: hitPid }
          );
        }
      }
    }

    return { resolvedItems };
  }

  app.get("/api/ops/flash-sales", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const rawQ = (req.query ?? {}) as { status?: unknown; pricing?: unknown; homepage?: unknown };
    const statusFilter = parseMultiQueryParam(rawQ.status);
    const pricingFilter = parseMultiQueryParam(rawQ.pricing);
    const homepageFilter = parseMultiQueryParam(rawQ.homepage);
    const [res, rules] = await Promise.all([
      deps.pool.query<FlashSaleRow>(
        `SELECT f.*,
                COALESCE((
                  SELECT SUM(oi.unit_price_idr * oi.quantity)
                  FROM commerce.order_items oi
                  JOIN commerce.orders o ON o.id = oi.order_id
                  WHERE o.status IN ('paid','packing','shipped','delivered')
                    AND o.created_at BETWEEN f.starts_at AND f.ends_at
                    AND (
                      EXISTS (
                        SELECT 1 FROM commerce.flash_sale_items fsi
                        WHERE fsi.flash_sale_id = f.id AND fsi.product_id = oi.product_id
                      )
                      OR (
                        jsonb_array_length(COALESCE(f.target_product_ids_json, '[]'::jsonb)) > 0
                        AND f.target_product_ids_json ? oi.product_id
                      )
                    )
                ), 0)::bigint AS attributed_revenue_idr,
                COALESCE((
                  SELECT COUNT(DISTINCT o.id)
                  FROM commerce.order_items oi
                  JOIN commerce.orders o ON o.id = oi.order_id
                  WHERE o.status IN ('paid','packing','shipped','delivered')
                    AND o.created_at BETWEEN f.starts_at AND f.ends_at
                    AND (
                      EXISTS (
                        SELECT 1 FROM commerce.flash_sale_items fsi
                        WHERE fsi.flash_sale_id = f.id AND fsi.product_id = oi.product_id
                      )
                      OR (
                        jsonb_array_length(COALESCE(f.target_product_ids_json, '[]'::jsonb)) > 0
                        AND f.target_product_ids_json ? oi.product_id
                      )
                    )
                ), 0)::int AS promo_order_count
         FROM commerce.flash_sales f
         ORDER BY f.starts_at DESC`
      ),
      loadPromoRules(),
    ]);

    const itemsByFs = await enrichFlashSaleItems(res.rows);
    const formatted = res.rows.map((f) => formatFlashSale(f, itemsByFs.get(f.id) ?? []));
    const kpis = {
      liveNow: formatted.filter((f) => f.effectiveStatus === "live").length,
      maxConcurrentSlots: rules.maxConcurrentActive,
      scheduled: formatted.filter((f) => f.effectiveStatus === "scheduled").length,
      paused: formatted.filter((f) => f.effectiveStatus === "paused").length,
      ended: formatted.filter((f) => f.effectiveStatus === "ended" || f.effectiveStatus === "cancelled").length,
      drafts: formatted.filter((f) => f.effectiveStatus === "draft").length,
      promoOrders: formatted.reduce((s, f) => s + f.promoOrderCount, 0),
      promoRevenueIdr: formatted.reduce((s, f) => s + f.attributedRevenueIdr, 0),
    };
    const filtered = formatted.filter((f) => {
      if (statusFilter && !statusFilter.includes(String(f.effectiveStatus))) return false;
      if (pricingFilter && !pricingFilter.includes(String(f.pricingMode))) return false;
      if (homepageFilter) {
        const shown = Boolean((f as { showOnHomepage?: boolean }).showOnHomepage);
        const wantsShown = homepageFilter.includes("shown");
        const wantsHidden = homepageFilter.includes("hidden");
        if (wantsShown && !wantsHidden && !shown) return false;
        if (wantsHidden && !wantsShown && shown) return false;
      }
      return true;
    });
    return { flashSales: filtered, kpis, promoRules: rules };
  });

  app.get("/api/ops/flash-sales/settings", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'promo_rules' LIMIT 1"
    );
    const row = res.rows[0];
    return {
      settings: row?.value_json ?? DEFAULT_PROMO_RULES,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/flash-sales/settings", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "PROMO-RULES");
    const body = parseOrThrow(PromoRulesSchema, req.body);

    const prevRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'promo_rules' LIMIT 1"
    );
    const previous = prevRes.rows[0]?.value_json ?? DEFAULT_PROMO_RULES;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query<{ value_json: unknown; updated_at: Date }>(
        `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
         VALUES ('promo_rules', $1::jsonb, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET
           value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING value_json, updated_at`,
        [JSON.stringify(body), staff.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PROMO_RULES_UPDATED",
        targetType: "platform_setting",
        targetId: "promo_rules",
        beforeJson: previous,
        afterJson: body,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return {
        settings: upd.rows[0]!.value_json,
        updatedAt: new Date(upd.rows[0]!.updated_at).toISOString(),
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // Separate 16:9 WebP Promo Banner upload strictly for /promo/<slug>
  // bodyLimit 9 MB accommodates a 5 MB binary image after +33% base64 JSON encoding; decoded bytes remain capped at 5 MB.
  app.post(
    "/api/ops/flash-sales/banner",
    { bodyLimit: 9 * 1024 * 1024 },
    async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    if (!deps.storage) {
      throw new AppError(500, "STORAGE_UNAVAILABLE", "Storage adapter not configured");
    }
    const body = parseOrThrow(UploadBannerBodySchema, req.body);
    const dataUrlMime = /^data:([^;]+);base64,/i.exec(body.dataBase64.trim())?.[1]?.trim().toLowerCase();
    const cleanBase64 = body.dataBase64.replace(/^data:[^;]+;base64,/i, "");
    const buffer = Buffer.from(cleanBase64, "base64");
    const saved = await savePromoBannerWebp(deps.storage, {
      buffer,
      originalFilename: body.filename,
      declaredMimeType: body.mimeType ?? dataUrlMime,
    });
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PROMO_BANNER_UPLOADED",
      targetType: "flash_sale_banner",
      targetId: saved.filename,
      beforeJson: null,
      afterJson: { width: saved.width, height: saved.height, sizeBytes: saved.sizeBytes },
      ipSummary: summarizeIp(req.ip),
    });
    return reply.status(201).send({
      url: `/api/ops/flash-sales/banners/${saved.filename}`,
      publicUrl: `/api/store/flash-sales/banners/${saved.filename}`,
      filename: saved.filename,
      width: saved.width,
      height: saved.height,
      sizeBytes: saved.sizeBytes,
    });
  });

  app.get<{ Params: { filename: string } }>(
    "/api/ops/flash-sales/banners/:filename",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      if (!deps.storage || !/^[0-9a-f-]{36}\.webp$/i.test(req.params.filename)) {
        throw new AppError(404, "BANNER_NOT_FOUND", "Banner not found");
      }
      const bytes = await readPrivateWebp(deps.storage, `banners/${req.params.filename}`);
      return reply
        .header("Content-Type", "image/webp")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=300")
        .send(bytes);
    }
  );

  // Single Flash Sale Detail by ID or URL slug (for /admin/flash-sales/:slug)
  app.get<{ Params: { slugOrId: string } }>(
    "/api/ops/flash-sales/:slugOrId",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const res = await deps.pool.query<FlashSaleRow>(
        `SELECT f.*,
                COALESCE((
                  SELECT SUM(oi.unit_price_idr * oi.quantity)
                  FROM commerce.order_items oi
                  JOIN commerce.orders o ON o.id = oi.order_id
                  WHERE o.status IN ('paid','packing','shipped','delivered')
                    AND o.created_at BETWEEN f.starts_at AND f.ends_at
                    AND (
                      EXISTS (
                        SELECT 1 FROM commerce.flash_sale_items fsi
                        WHERE fsi.flash_sale_id = f.id AND fsi.product_id = oi.product_id
                      )
                      OR (
                        jsonb_array_length(COALESCE(f.target_product_ids_json, '[]'::jsonb)) > 0
                        AND f.target_product_ids_json ? oi.product_id
                      )
                    )
                ), 0)::bigint AS attributed_revenue_idr,
                COALESCE((
                  SELECT COUNT(DISTINCT o.id)
                  FROM commerce.order_items oi
                  JOIN commerce.orders o ON o.id = oi.order_id
                  WHERE o.status IN ('paid','packing','shipped','delivered')
                    AND o.created_at BETWEEN f.starts_at AND f.ends_at
                    AND (
                      EXISTS (
                        SELECT 1 FROM commerce.flash_sale_items fsi
                        WHERE fsi.flash_sale_id = f.id AND fsi.product_id = oi.product_id
                      )
                      OR (
                        jsonb_array_length(COALESCE(f.target_product_ids_json, '[]'::jsonb)) > 0
                        AND f.target_product_ids_json ? oi.product_id
                      )
                    )
                ), 0)::int AS promo_order_count
         FROM commerce.flash_sales f
         WHERE f.id = $1 OR LOWER(f.promo_slug) = LOWER($1)
         LIMIT 1`,
        [req.params.slugOrId]
      );
      const row = res.rows[0];
      if (!row) {
        throw new AppError(404, "FLASH_SALE_NOT_FOUND", "Flash sale not found");
      }
      const [itemsByFs, rules] = await Promise.all([
        enrichFlashSaleItems([row]),
        loadPromoRules(),
      ]);
      return {
        flashSale: formatFlashSale(row, itemsByFs.get(row.id) ?? []),
        promoRules: rules,
      };
    }
  );

  app.post("/api/ops/flash-sales", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const rawSlug =
      req.body && typeof req.body === "object" && "promoSlug" in req.body
        ? String((req.body as Record<string, unknown>).promoSlug ?? "")
            .trim()
            .toLowerCase()
        : "";
    if (rawSlug.length >= 2) {
      assertTypedConfirmation(extractTypedConfirmationToken(req), rawSlug);
    }

    const body = parseOrThrow(CreateFlashSaleSchema, req.body);
    assertTypedConfirmation(extractTypedConfirmationToken(req), body.promoSlug);

    const dup = await deps.pool.query(
      "SELECT id FROM commerce.flash_sales WHERE promo_slug = $1 LIMIT 1",
      [body.promoSlug]
    );
    if (dup.rows[0]) {
      throw new AppError(409, "DUPLICATE_PROMO_SLUG", `Promo slug "${body.promoSlug}" already exists`);
    }

    const rawItems =
      body.items && body.items.length > 0
        ? body.items
        : body.productIds.map((productId) => ({
            productId,
            discountPercent: body.discountPercent,
            promoPriceIdr: null,
          }));

    const { resolvedItems } = await validateFlashSaleRules({
      isDraft: body.isDraft,
      status: body.status,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      pricingMode: body.pricingMode,
      discountPercent: body.discountPercent,
      items: rawItems,
      isNewSchedule: !body.isDraft && body.status === "scheduled",
    });

    const promoId = `fls_${generateNonSequentialId(18)}`;
    const resolvedSubtitle = body.subtitle ?? body.bannerSubtitle;
    const resolvedBanner = body.promoBannerUrl ?? body.bannerUrl ?? body.bannerImagePath ?? null;
    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query<FlashSaleRow>(
        `INSERT INTO commerce.flash_sales (
           id, promo_slug, title, subtitle, banner_subtitle, banner_image_path, banner_url,
           promo_banner_url, show_on_homepage, pricing_mode, per_customer_limit, is_draft,
           campaign_type, discount_percent, starts_at, ends_at, status, target_product_ids_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
         RETURNING *`,
        [
          promoId,
          body.promoSlug,
          body.title,
          resolvedSubtitle,
          resolvedSubtitle,
          resolvedBanner,
          resolvedBanner,
          resolvedBanner,
          body.showOnHomepage,
          body.pricingMode,
          body.perCustomerLimit ?? null,
          body.isDraft,
          body.campaignType,
          body.discountPercent,
          body.startsAt,
          body.endsAt,
          body.status,
          JSON.stringify(resolvedItems.map((i) => i.productId)),
        ]
      );

      for (const item of resolvedItems) {
        await client.query(
          `INSERT INTO commerce.flash_sale_items (
             id, flash_sale_id, product_id, promo_price_idr, discount_percent
           ) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (flash_sale_id, product_id) DO UPDATE SET
             promo_price_idr = EXCLUDED.promo_price_idr,
             discount_percent = EXCLUDED.discount_percent,
             updated_at = NOW()`,
          [`fsi_${generateNonSequentialId(16)}`, promoId, item.productId, item.promoPriceIdr, item.discountPercent]
        );
      }

      const itemsByFs = await enrichFlashSaleItems([ins.rows[0]!]);
      const formatted = formatFlashSale(ins.rows[0]!, itemsByFs.get(promoId) ?? []);

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: body.isDraft ? "PROMO_DRAFT_SAVED" : "PROMO_CREATED",
        targetType: "flash_sale",
        targetId: body.promoSlug,
        beforeJson: null,
        afterJson: formatted,
        ipSummary,
      });

      await emitOpsNotification(client, {
        recipientScope: "role:ops_staff",
        category: "flash_sales",
        eventType: "FLASH_SALE_CREATED",
        title: `Flash Sale ${body.isDraft ? "Draft" : "Created"} · ${body.promoSlug}`,
        body: `${body.title} was ${body.isDraft ? "saved as draft" : "scheduled"} by ${staff.full_name}.`,
        linkPath: `/admin/flash-sales/${body.promoSlug}`,
        metadata: { flashSaleId: promoId, promoSlug: body.promoSlug },
      });

      await client.query("COMMIT");
      return reply.status(201).send({ flashSale: formatted });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch<{ Params: { flashSaleId: string } }>(
    "/api/ops/flash-sales/:flashSaleId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<FlashSaleRow>(
        "SELECT * FROM commerce.flash_sales WHERE id = $1 OR LOWER(promo_slug) = LOWER($1) LIMIT 1",
        [req.params.flashSaleId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "FLASH_SALE_NOT_FOUND", "Flash sale not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.promo_slug);
      const body = parseOrThrow(UpdateFlashSaleSchema, req.body);

      const nextStartsAt = body.startsAt ?? existing.starts_at.toISOString();
      const nextEndsAt = body.endsAt ?? existing.ends_at.toISOString();
      const nextPricingMode = body.pricingMode ?? existing.pricing_mode ?? "uniform_percent";
      const nextDiscountPct = body.discountPercent ?? existing.discount_percent;
      const nextIsDraft = body.isDraft !== undefined ? body.isDraft : Boolean(existing.is_draft);
      const nextStatus = body.endEarly ? "ended" : (body.status ?? existing.status);

      const nextPausedAt =
        body.endEarly
          ? null
          : body.paused === true
            ? (existing.paused_at ?? new Date()).toISOString()
            : body.paused === false
              ? null
              : existing.paused_at
                ? existing.paused_at.toISOString()
                : null;

      let resolvedItems: Array<{ productId: string; promoPriceIdr: number; discountPercent: number }> | null = null;
      const itemsProvided = body.items !== undefined || body.productIds !== undefined;
      if (itemsProvided) {
        const rawItems =
          body.items !== undefined
            ? body.items
            : (body.productIds ?? []).map((productId) => ({
                productId,
                discountPercent: nextDiscountPct,
                promoPriceIdr: null,
              }));
        const v = await validateFlashSaleRules({
          excludeId: existing.id,
          isDraft: nextIsDraft,
          status: nextStatus,
          startsAt: nextStartsAt,
          endsAt: nextEndsAt,
          pricingMode: nextPricingMode,
          discountPercent: nextDiscountPct,
          items: rawItems,
        });
        resolvedItems = v.resolvedItems;
      } else if (!body.paused && !body.endEarly && nextStatus !== "ended" && nextStatus !== "cancelled") {
        // Still validate discount cap / window if changed
        const existingItems = await deps.pool.query<{ product_id: string; promo_price_idr: string | null; discount_percent: number | null }>(
          "SELECT product_id, promo_price_idr::text, discount_percent FROM commerce.flash_sale_items WHERE flash_sale_id = $1",
          [existing.id]
        );
        if (existingItems.rows.length > 0 && (body.startsAt || body.endsAt || body.discountPercent || body.status === "scheduled" || body.status === "active")) {
          await validateFlashSaleRules({
            excludeId: existing.id,
            isDraft: nextIsDraft,
            status: nextStatus,
            startsAt: nextStartsAt,
            endsAt: nextEndsAt,
            pricingMode: nextPricingMode,
            discountPercent: nextDiscountPct,
            items: existingItems.rows.map((r) => ({
              productId: r.product_id,
              promoPriceIdr: r.promo_price_idr ? Number(r.promo_price_idr) : null,
              discountPercent: r.discount_percent,
            })),
          });
        }
      }

      const resolvedSubtitle = body.subtitle ?? body.bannerSubtitle ?? existing.subtitle ?? existing.banner_subtitle;
      const resolvedBanner =
        body.promoBannerUrl !== undefined
          ? body.promoBannerUrl
          : body.bannerUrl !== undefined
            ? body.bannerUrl
            : body.bannerImagePath !== undefined
              ? body.bannerImagePath
              : (existing.promo_banner_url ?? existing.banner_url ?? existing.banner_image_path);

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<FlashSaleRow>(
          `UPDATE commerce.flash_sales
           SET title = $2,
               subtitle = $3,
               banner_subtitle = $3,
               banner_image_path = $4,
               banner_url = $4,
               promo_banner_url = $4,
               show_on_homepage = $5,
               pricing_mode = $6,
               per_customer_limit = $7,
               is_draft = $8,
               campaign_type = $9,
               discount_percent = $10,
               starts_at = $11,
               ends_at = $12,
               status = $13,
               paused_at = $14,
               target_product_ids_json = $15::jsonb
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            body.title ?? existing.title,
            resolvedSubtitle,
            resolvedBanner,
            body.showOnHomepage !== undefined ? body.showOnHomepage : (existing.show_on_homepage ?? true),
            nextPricingMode,
            body.perCustomerLimit !== undefined ? body.perCustomerLimit : (existing.per_customer_limit ?? null),
            nextIsDraft,
            body.campaignType ?? existing.campaign_type ?? "flash_sale",
            nextDiscountPct,
            nextStartsAt,
            nextEndsAt,
            nextStatus,
            nextPausedAt,
            JSON.stringify(
              resolvedItems
                ? resolvedItems.map((i) => i.productId)
                : existing.target_product_ids_json
            ),
          ]
        );

        if (resolvedItems) {
          await client.query("DELETE FROM commerce.flash_sale_items WHERE flash_sale_id = $1", [existing.id]);
          for (const item of resolvedItems) {
            await client.query(
              `INSERT INTO commerce.flash_sale_items (
                 id, flash_sale_id, product_id, promo_price_idr, discount_percent
               ) VALUES ($1,$2,$3,$4,$5)`,
              [`fsi_${generateNonSequentialId(16)}`, existing.id, item.productId, item.promoPriceIdr, item.discountPercent]
            );
          }
        }

        const itemsByFs = await enrichFlashSaleItems([upd.rows[0]!]);
        const formatted = formatFlashSale(upd.rows[0]!, itemsByFs.get(existing.id) ?? []);

        const eventType = body.endEarly
          ? "PROMO_ENDED_EARLY"
          : body.paused === true
            ? "PROMO_PAUSED"
            : body.paused === false
              ? "PROMO_RESUMED"
              : "PROMO_UPDATED";

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType,
          targetType: "flash_sale",
          targetId: existing.promo_slug,
          beforeJson: formatFlashSale(existing),
          afterJson: formatted,
          ipSummary,
        });

        if (body.endEarly || body.paused !== undefined) {
          await emitOpsNotification(client, {
            recipientScope: "role:ops_staff",
            category: "flash_sales",
            eventType,
            title: `Flash Sale ${body.endEarly ? "Ended Early" : body.paused ? "Paused" : "Resumed"} · ${existing.promo_slug}`,
            body: `${existing.title} updated by ${staff.full_name}.`,
            linkPath: `/admin/flash-sales/${existing.promo_slug}`,
            metadata: { flashSaleId: existing.id, promoSlug: existing.promo_slug },
          });
        }

        await client.query("COMMIT");
        return { flashSale: formatted };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  app.delete<{ Params: { flashSaleId: string } }>(
    "/api/ops/flash-sales/:flashSaleId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<FlashSaleRow>(
        "SELECT * FROM commerce.flash_sales WHERE id = $1 OR LOWER(promo_slug) = LOWER($1) LIMIT 1",
        [req.params.flashSaleId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "FLASH_SALE_NOT_FOUND", "Flash sale not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.promo_slug);
      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<FlashSaleRow>(
          `UPDATE commerce.flash_sales
           SET status = 'cancelled', paused_at = NULL
           WHERE id = $1
           RETURNING *`,
          [existing.id]
        );
        const formatted = formatFlashSale(upd.rows[0]!);

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PROMO_CANCELLED",
          targetType: "flash_sale",
          targetId: existing.promo_slug,
          beforeJson: { status: existing.status },
          afterJson: { status: "cancelled" },
          ipSummary,
        });

        await emitOpsNotification(client, {
          recipientScope: "role:ops_staff",
          category: "flash_sales",
          eventType: "PROMO_CANCELLED",
          title: `Flash Sale Cancelled · ${existing.promo_slug}`,
          body: `${existing.title} was cancelled by ${staff.full_name}.`,
          linkPath: `/admin/flash-sales/${existing.promo_slug}`,
          metadata: { flashSaleId: existing.id, promoSlug: existing.promo_slug },
        });

        await client.query("COMMIT");
        return { flashSale: formatted };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );
}
