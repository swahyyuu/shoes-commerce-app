import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  BrandOriginSchema,
  DiscountTypeSchema,
  GenderSchema,
  isValidForwardReturnTransition,
  normalizeReturnStatus,
  type ReturnLifecycleStatus,
} from "@aus/shared/contracts/common";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  AppError,
  generateNonSequentialId,
  parseOrThrow,
  summarizeIp,
  type IShippingCourierAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import { buildCsv } from "../csv.js";
import type { StaffAuthRealm } from "../auth-realm.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";

export interface OpsCatalogPromosDeps {
  pool: Pool;
  realm: StaffAuthRealm;
  shippingAdapter: IShippingCourierAdapter;
}

const ServiceTierInputSchema = z
  .object({
    id: z.string().min(8).max(40).optional(),
    tierName: z.string().trim().min(1).max(40),
    pricingMode: z.enum(["flat_idr", "per_kg_idr"]),
    baseRateIdr: z.number().int().nonnegative(),
    etaMinDays: z.number().int().min(1),
    etaMaxDays: z.number().int().min(1),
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
  allowCouponOverlap: true,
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

const CreateCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/),
    termsSummary: z.string().trim().min(5).max(240),
    discountType: DiscountTypeSchema,
    discountValue: z.number().int().positive(),
    maxDiscountIdr: z.number().int().nonnegative().nullable().optional(),
    minOrderIdr: z.number().int().nonnegative().default(0),
    scopeOrigin: BrandOriginSchema.nullable().optional(),
    scopeGender: GenderSchema.nullable().optional(),
    scopeBrand: z.string().trim().max(60).nullable().optional(),
    perUserLimit: z.number().int().min(1).default(1),
    globalUsageLimit: z.number().int().min(1),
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
  });

const UpdateCouponSchema = z.object({
  termsSummary: z.string().trim().min(5).max(240).optional(),
  discountValue: z.number().int().positive().optional(),
  maxDiscountIdr: z.number().int().nonnegative().nullable().optional(),
  minOrderIdr: z.number().int().nonnegative().optional(),
  perUserLimit: z.number().int().min(1).optional(),
  globalUsageLimit: z.number().int().min(1).optional(),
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
    bannerSubtitle: z.string().trim().min(3).max(200).default("Limited-time scheduled flash sale"),
    bannerImagePath: z.string().trim().max(260).nullable().optional(),
    bannerUrl: SafeBannerPathSchema.nullable().optional(),
    campaignType: CampaignTypeSchema.default("flash_sale"),
    discountPercent: z.number().int().min(1).max(80),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    status: z.enum(["scheduled", "active", "ended", "cancelled"]).default("scheduled"),
    productIds: z.array(z.string().min(6).max(40)).default([]),
  })
  .refine((p) => Date.parse(p.endsAt) > Date.parse(p.startsAt), {
    message: "Flash sale endsAt must be after startsAt",
  });

const UpdateFlashSaleSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  bannerSubtitle: z.string().trim().min(3).max(200).optional(),
  bannerImagePath: z.string().trim().max(260).nullable().optional(),
  bannerUrl: SafeBannerPathSchema.nullable().optional(),
  campaignType: CampaignTypeSchema.optional(),
  discountPercent: z.number().int().min(1).max(80).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
  status: z.enum(["scheduled", "active", "ended", "cancelled"]).optional(),
  paused: z.boolean().optional(),
  productIds: z.array(z.string().min(6).max(40)).optional(),
});

interface CouponRow {
  id: string;
  code: string;
  terms_summary: string;
  discount_type: "percentage" | "fixed_idr";
  discount_value: number;
  max_discount_idr: string | number | null;
  min_order_idr: string | number;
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

interface FlashSaleRow {
  id: string;
  promo_slug: string;
  title: string;
  banner_subtitle: string;
  banner_image_path: string | null;
  banner_url?: string | null;
  campaign_type?: "flash_sale" | "promo_banner" | "seasonal_drop";
  paused_at?: Date | null;
  discount_percent: number;
  starts_at: Date;
  ends_at: Date;
  status: "scheduled" | "active" | "ended" | "cancelled";
  target_product_ids_json: string[];
  attributed_revenue_idr?: string | number | null;
  created_at: Date;
}

function formatCoupon(c: CouponRow) {
  return {
    id: c.id,
    code: c.code,
    termsSummary: c.terms_summary,
    discountType: c.discount_type,
    discountValue: c.discount_value,
    maxDiscountIdr: c.max_discount_idr !== null ? Number(c.max_discount_idr) : null,
    minOrderIdr: Number(c.min_order_idr),
    scopeOrigin: c.scope_origin,
    scopeGender: c.scope_gender,
    scopeBrand: c.scope_brand,
    perUserLimit: c.per_user_limit,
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

function formatFlashSale(f: FlashSaleRow) {
  const isPaused = Boolean(f.paused_at);
  const effectiveStatus =
    f.status === "cancelled" || f.status === "ended"
      ? f.status
      : isPaused
        ? "paused"
        : f.status;
  return {
    id: f.id,
    promoSlug: f.promo_slug,
    title: f.title,
    bannerSubtitle: f.banner_subtitle,
    bannerImagePath: f.banner_image_path,
    bannerUrl: f.banner_url ?? f.banner_image_path,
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
    productIds: Array.isArray(f.target_product_ids_json) ? f.target_product_ids_json : [],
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
    const [couriers, metaRes] = await Promise.all([
      deps.shippingAdapter.listCouriers({ activeOnly: false }),
      deps.pool.query<{
        id: string;
        coverage_region: string | null;
        tracking_mode: string | null;
        priority: number | null;
        notes: string | null;
      }>("SELECT id, coverage_region, tracking_mode, priority, notes FROM commerce.couriers"),
    ]);
    const metaById = new Map(metaRes.rows.map((r) => [r.id, r]));
    const enriched = couriers
      .map((c) => {
        const meta = metaById.get(c.id);
        return {
          ...c,
          coverageRegion: meta?.coverage_region ?? "nationwide",
          trackingMode: meta?.tracking_mode ?? "auto_awb",
          priority: meta?.priority ?? 10,
          notes: meta?.notes ?? null,
        };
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
      for (const item of body.updates) {
        const res = await client.query<{ id: string }>(
          `UPDATE commerce.courier_service_tiers
           SET base_rate_idr = $2
           WHERE id = $1
           RETURNING id`,
          [item.tierId, item.baseRateIdr]
        );
        if (res.rows[0]) updatedTierIds.push(res.rows[0].id);
      }
      if (updatedTierIds.length === 0) {
        throw new AppError(404, "TIER_NOT_FOUND", "No matching courier service tiers found");
      }
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "COURIER_RATES_BULK_UPDATED",
        targetType: "courier_service_tiers",
        targetId: `BULK:${updatedTierIds.length}`,
        beforeJson: null,
        afterJson: { updates: body.updates, updatedTierIds },
        ipSummary,
      });
      await client.query("COMMIT");
      return { updatedCount: updatedTierIds.length, updatedTierIds };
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
      await client.query(
        `INSERT INTO commerce.couriers (
           id, courier_code, courier_name, is_active, tracking_url_template,
           coverage_region, tracking_mode, priority, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          courierId,
          body.courierCode,
          body.courierName,
          body.isActive,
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
        isActive: body.isActive,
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

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.courier_code);
      const body = parseOrThrow(UpdateCourierSchema, req.body);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `UPDATE commerce.couriers
           SET courier_name = $2,
               is_active = $3,
               tracking_url_template = $4,
               coverage_region = $5,
               tracking_mode = $6,
               priority = $7,
               notes = $8,
               updated_at = NOW()
           WHERE id = $1`,
          [
            existing.id,
            body.courierName ?? existing.courier_name,
            body.isActive ?? existing.is_active,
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

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }

      const all = await deps.shippingAdapter.listCouriers({ activeOnly: false });
      return { courier: all.find((c) => c.id === existing.id) };
    }
  );

  app.delete<{ Params: { courierId: string } }>(
    "/api/ops/couriers/:courierId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<{
        id: string;
        courier_code: string;
        is_active: boolean;
      }>("SELECT id, courier_code, is_active FROM commerce.couriers WHERE id = $1 LIMIT 1", [
        req.params.courierId,
      ]);
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "COURIER_NOT_FOUND", "Courier not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.courier_code);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "UPDATE commerce.couriers SET is_active = FALSE, updated_at = NOW() WHERE id = $1",
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "COURIER_DEACTIVATED",
          targetType: "courier",
          targetId: existing.courier_code,
          beforeJson: { isActive: existing.is_active },
          afterJson: { isActive: false },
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
      return { courier: all.find((c) => c.id === existing.id) };
    }
  );

  // =========================================================
  // 2. COUPONS CRUD (FR-08 / FR-19)
  // =========================================================
  app.get("/api/ops/coupons", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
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
    return { coupons: res.rows.map(formatCoupon) };
  });

  app.get("/api/ops/coupons/export", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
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
    const csv = buildCsv(
      [
        "code",
        "termsSummary",
        "discountType",
        "discountValue",
        "minOrderIdr",
        "globalUsedCount",
        "globalUsageLimit",
        "discountGivenIdr",
        "status",
        "expiresAtWib",
      ],
      res.rows.map((c) => [
        c.code,
        c.terms_summary,
        c.discount_type,
        c.discount_value,
        Number(c.min_order_idr),
        c.global_used_count,
        c.global_usage_limit,
        Number(c.discount_given_idr ?? 0),
        c.is_draft ? "draft" : c.is_active ? "active" : "paused",
        formatDateWib(c.expires_at, false),
      ])
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "COUPONS_EXPORTED",
      targetType: "coupon_csv",
      targetId: `EXPORT:${res.rows.length}`,
      beforeJson: null,
      afterJson: { rowCount: res.rows.length },
      ipSummary: summarizeIp(req.ip),
    });

    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-coupons.csv"')
      .header("X-Content-Type-Options", "nosniff");
    return reply.send(csv);
  });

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
      allowedRoles: ["ordinary_admin", "admin_manager"],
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
      allowedRoles: ["ordinary_admin", "admin_manager"],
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
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query<CouponRow>(
        `INSERT INTO commerce.coupons (
           id, code, terms_summary, discount_type, discount_value, max_discount_idr,
           min_order_idr, scope_origin, scope_gender, scope_brand,
           per_user_limit, global_usage_limit, global_used_count,
           starts_at, expires_at, is_active, is_draft
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$13,$14,$15,$16)
         RETURNING *`,
        [
          couponId,
          body.code,
          body.termsSummary,
          body.discountType,
          body.discountValue,
          body.maxDiscountIdr ?? null,
          body.minOrderIdr,
          body.scopeOrigin ?? null,
          body.scopeGender ?? null,
          body.scopeBrand ?? null,
          body.perUserLimit,
          body.globalUsageLimit,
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
        allowedRoles: ["ordinary_admin", "admin_manager"],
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
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<CouponRow>(
          `UPDATE commerce.coupons
           SET terms_summary = $2,
               discount_value = $3,
               max_discount_idr = $4,
               min_order_idr = $5,
               per_user_limit = $6,
               global_usage_limit = $7,
               starts_at = $8,
               expires_at = $9,
               is_active = $10,
               is_draft = $11,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            body.termsSummary ?? existing.terms_summary,
            body.discountValue ?? existing.discount_value,
            body.maxDiscountIdr !== undefined ? body.maxDiscountIdr : existing.max_discount_idr,
            body.minOrderIdr ?? Number(existing.min_order_idr),
            body.perUserLimit ?? existing.per_user_limit,
            body.globalUsageLimit ?? existing.global_usage_limit,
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
        allowedRoles: ["ordinary_admin", "admin_manager"],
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
      }
    >(
      `SELECT r.*, o.lookup_code, o.order_token, o.shipping_province, o.total_payment_idr::text AS order_total_idr,
              oi.product_name_snapshot, oi.colorway_snapshot, oi.size_eu_snapshot,
              (SELECT p.images_json->>0 FROM commerce.products p WHERE p.id = oi.product_id LIMIT 1) AS product_image,
              st.ticket_code AS source_ticket_code
       FROM commerce.return_exchange_requests r
       JOIN commerce.orders o ON o.id = r.order_id
       LEFT JOIN commerce.order_items oi ON oi.id = r.order_item_id
       LEFT JOIN commerce.support_tickets st ON st.id = r.source_ticket_id
       ORDER BY r.created_at ${sortDir}
       LIMIT 200`
    );

    const allMapped = res.rows.map((r) => {
      const normalized = normalizeReturnStatus(r.status);
      return {
        id: r.id,
        requestCode: r.return_code ?? r.request_code,
        returnCode: r.return_code ?? r.request_code,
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
    const filtered = allMapped.filter((r) => {
      if (rawQ.status && rawQ.status !== "all" && r.status !== normalizeReturnStatus(rawQ.status)) return false;
      if (rawQ.type && rawQ.type !== "all" && r.requestType !== rawQ.type) return false;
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
                u.full_name AS customer_name, u.email_masked AS customer_email_masked,
                rv.size_eu::text AS requested_size_eu
         FROM commerce.return_exchange_requests r
         JOIN commerce.orders o ON o.id = r.order_id
         JOIN auth_customer.users u ON u.id = r.user_id
         LEFT JOIN commerce.order_items oi ON oi.id = r.order_item_id
         LEFT JOIN commerce.support_tickets st ON st.id = r.source_ticket_id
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
      const [attRes, auditRes] = await Promise.all([
        r.source_ticket_id
          ? deps.pool.query<{ id: string; original_name_sanitized: string }>(
              "SELECT id, original_name_sanitized FROM commerce.support_ticket_attachments WHERE ticket_id = $1 ORDER BY created_at ASC",
              [r.source_ticket_id]
            )
          : Promise.resolve({ rows: [] as Array<{ id: string; original_name_sanitized: string }> }),
        deps.pool.query<{
          occurred_at: Date;
          event_type: string;
          actor_id: string;
          actor_role: string;
          actor_name: string | null;
          after_json: Record<string, unknown> | null;
        }>(
          `SELECT a.occurred_at, a.event_type, a.actor_id, a.actor_role, sa.full_name AS actor_name, a.after_json
           FROM ops.audit_logs a
           LEFT JOIN auth_staff.staff_accounts sa ON sa.id = a.actor_id
           WHERE a.target_id = ANY($1::text[])
           ORDER BY a.occurred_at ASC`,
          [[code, r.lookup_code]]
        ),
      ]);

      return {
        returnRequest: {
          id: r.id,
          returnCode: code,
          requestCode: code,
          sourceTicketId: r.source_ticket_id ?? null,
          sourceTicketCode: r.source_ticket_code ?? null,
          sourceTicketSubject: r.source_ticket_subject ?? null,
          sourceTicketCategory: r.source_ticket_category ?? null,
          sourceTicketMessage: r.source_ticket_message ?? null,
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
          status: normalizeReturnStatus(r.status),
          rawStatus: r.status,
          customerReturnAwb: r.customer_return_awb,
          replacementAwb: r.replacement_awb,
          restockedOriginal: r.restocked_original,
          evidenceAttachments:
            r.source_ticket_code
              ? attRes.rows.map((a) => ({
                  id: a.id,
                  name: a.original_name_sanitized,
                  url: `/api/ops/tickets/${encodeURIComponent(r.source_ticket_code!)}/attachments/${encodeURIComponent(a.id)}`,
                }))
              : [],
          timeline: auditRes.rows.map((a) => ({
            eventType: a.event_type,
            actor: `${a.actor_name ?? a.actor_id} (${a.actor_role})`,
            after: a.after_json,
            at: new Date(a.occurred_at).toISOString(),
            atWib: formatDateWib(a.occurred_at, true),
          })),
          createdAt: new Date(r.created_at).toISOString(),
          createdAtWib: formatDateWib(r.created_at, true),
        },
      };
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
          ]
        );
        const updated = upd.rows[0]!;

        // 5A+: Sync parent order status at terminal Refunded / Delivered (Size Exchange)
        if (isStatusChanging && nextNorm === "refunded") {
          await client.query(
            "UPDATE commerce.orders SET status = 'refunded', payment_status = 'refunded', updated_at = NOW() WHERE id = $1",
            [locked.order_id]
          );
        } else if (isStatusChanging && nextNorm === "delivered") {
          await client.query(
            "UPDATE commerce.orders SET status = 'delivered', delivered_at = COALESCE(delivered_at, NOW()), updated_at = NOW() WHERE id = $1",
            [locked.order_id]
          );
        }

        if (isStatusChanging) {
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
  // 4. SCHEDULED FLASH SALES (FR-22 — Strictly Admin Manager & Developer; 403 Ordinary Admin)
  // =========================================================
  app.get("/api/ops/flash-sales", async (req, reply) => {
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
                  AND jsonb_array_length(COALESCE(f.target_product_ids_json, '[]'::jsonb)) > 0
                  AND f.target_product_ids_json ? oi.product_id
              ), 0)::bigint AS attributed_revenue_idr
       FROM commerce.flash_sales f
       ORDER BY f.starts_at DESC`
    );
    return { flashSales: res.rows.map(formatFlashSale) };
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

    const promoId = `fls_${generateNonSequentialId(18)}`;
    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const ins = await client.query<FlashSaleRow>(
        `INSERT INTO commerce.flash_sales (
           id, promo_slug, title, banner_subtitle, banner_image_path, banner_url,
           campaign_type, discount_percent, starts_at, ends_at, status, target_product_ids_json
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
         RETURNING *`,
        [
          promoId,
          body.promoSlug,
          body.title,
          body.bannerSubtitle,
          body.bannerImagePath ?? body.bannerUrl ?? null,
          body.bannerUrl ?? body.bannerImagePath ?? null,
          body.campaignType,
          body.discountPercent,
          body.startsAt,
          body.endsAt,
          body.status,
          JSON.stringify(body.productIds),
        ]
      );
      const formatted = formatFlashSale(ins.rows[0]!);

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PROMO_CREATED",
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
        title: `Flash Sale Created · ${body.promoSlug}`,
        body: `${body.title} was scheduled by ${staff.full_name}.`,
        linkPath: "/admin/flash-sales",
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
        "SELECT * FROM commerce.flash_sales WHERE id = $1 LIMIT 1",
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
      if (Date.parse(nextEndsAt) <= Date.parse(nextStartsAt)) {
        throw new AppError(422, "VALIDATION_ERROR", "Flash sale endsAt must be after startsAt");
      }

      const nextPausedAt =
        body.paused === true
          ? (existing.paused_at ?? new Date()).toISOString()
          : body.paused === false
            ? null
            : existing.paused_at
              ? existing.paused_at.toISOString()
              : null;

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<FlashSaleRow>(
          `UPDATE commerce.flash_sales
           SET title = $2,
               banner_subtitle = $3,
               banner_image_path = $4,
               banner_url = $5,
               campaign_type = $6,
               discount_percent = $7,
               starts_at = $8,
               ends_at = $9,
               status = $10,
               paused_at = $11,
               target_product_ids_json = $12::jsonb
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            body.title ?? existing.title,
            body.bannerSubtitle ?? existing.banner_subtitle,
            body.bannerImagePath !== undefined ? body.bannerImagePath : existing.banner_image_path,
            body.bannerUrl !== undefined ? body.bannerUrl : (existing.banner_url ?? existing.banner_image_path),
            body.campaignType ?? existing.campaign_type ?? "flash_sale",
            body.discountPercent ?? existing.discount_percent,
            nextStartsAt,
            nextEndsAt,
            body.status ?? existing.status,
            nextPausedAt,
            JSON.stringify(body.productIds ?? existing.target_product_ids_json),
          ]
        );
        const formatted = formatFlashSale(upd.rows[0]!);

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PROMO_UPDATED",
          targetType: "flash_sale",
          targetId: existing.promo_slug,
          beforeJson: formatFlashSale(existing),
          afterJson: formatted,
          ipSummary,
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

  app.delete<{ Params: { flashSaleId: string } }>(
    "/api/ops/flash-sales/:flashSaleId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<FlashSaleRow>(
        "SELECT * FROM commerce.flash_sales WHERE id = $1 LIMIT 1",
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
           SET status = 'cancelled'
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
