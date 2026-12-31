import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  ActivityCategorySchema,
  BrandOriginSchema,
  GenderSchema,
  type ActivityCategory,
} from "@aus/shared/contracts/common";
import { normalizeColorKey, slugify } from "@aus/shared/utils/format";
import { strictNumberSchema } from "@aus/shared/utils/inputGuards";
import {
  AppError,
  escapeLike,
  generateNonSequentialId,
  generatePublicProductIdPair,
  multiQueryEnumSchema,
  parseOrThrow,
  readPrivateWebp,
  saveProductImageWebp,
  summarizeIp,
  type IStorageAdapter,
} from "../../common/index.js";
import { generateAttributeCode, generateAutoSkuBaseCode } from "@aus/shared/utils/ids";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import { buildCsv } from "../csv.js";
import type { StaffAuthRealm } from "../auth-realm.js";
import { lowStockVariantSql, outOfStockVariantSql } from "../kpi-predicates.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";

export interface ProductsRoutesDeps {
  pool: Pool;
  realm: StaffAuthRealm;
  storage?: IStorageAdapter;
}

interface ProductRow {
  id: string;
  public_id_a: string;
  public_id_b: string;
  seo_slug: string;
  sku_base_code: string;
  name: string;
  brand: string;
  brand_origin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  activity_category: ActivityCategory;
  description: string;
  weight_grams: number;
  images_json: string[];
  rating_avg: string | number;
  rating_count: number;
  archived_at: Date | null;
  is_draft?: boolean;
  deleted_at?: Date | null;
  low_stock_threshold?: number | null;
  created_at: Date;
  updated_at: Date;
}

interface VariantRow {
  id: string;
  product_id: string;
  colorway: string;
  size_eu: string | number;
  size_us: string;
  size_uk: string;
  size_cm: string;
  price_idr: string | number;
  sale_price_idr: string | number | null;
  stock_available: number;
  stock_reserved: number;
  low_stock_threshold: number;
  sku?: string | null;
  is_active?: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function getTodayWibDateString(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function wibDayStartUtc(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000+07:00`);
}

function wibDayEndUtc(dateStr: string): Date {
  return new Date(`${dateStr}T23:59:59.999+07:00`);
}

const ProductsListQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    origin: multiQueryEnumSchema(BrandOriginSchema),
    gender: multiQueryEnumSchema(GenderSchema),
    activityCategory: multiQueryEnumSchema(ActivityCategorySchema),
    brand: multiQueryEnumSchema(z.string().trim().min(1).max(60)),
    stockStatus: multiQueryEnumSchema(z.enum(["in_stock", "low", "out", "drafts", "archived"])),
    includeArchived: z.coerce.boolean().default(false),
    includeDeleted: z.coerce.boolean().default(false),
    datePreset: z.enum(["all", "7d", "30d", "custom"]).default("all"),
    dateFrom: z.string().trim().optional(),
    dateTo: z.string().trim().optional(),
    sort: z.enum(["default", "recently_added"]).default("default"),
  })
  .superRefine((data, ctx) => {
    const hasFrom = Boolean(data.dateFrom);
    const hasTo = Boolean(data.dateTo);
    if (hasFrom && !isValidIsoCalendarDate(data.dateFrom!)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dateFrom"],
        message: "dateFrom must be a valid YYYY-MM-DD date.",
      });
    }
    if (hasTo && !isValidIsoCalendarDate(data.dateTo!)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dateTo"],
        message: "dateTo must be a valid YYYY-MM-DD date.",
      });
    }
    if (
      hasFrom &&
      hasTo &&
      isValidIsoCalendarDate(data.dateFrom!) &&
      isValidIsoCalendarDate(data.dateTo!) &&
      data.dateFrom! > data.dateTo!
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dateTo"],
        message: "dateFrom cannot be after dateTo.",
      });
    }
    if (data.datePreset === "custom" && !hasFrom && !hasTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["dateFrom"],
        message: "Provide at least dateFrom or dateTo for custom date range.",
      });
    }
  });

const VariantInputSchema = z.object({
  id: z.string().min(8).max(40).optional(),
  colorway: z.string().trim().min(1).max(60),
  sizeEu: strictNumberSchema("EU Size", { allowDecimal: true, int: false, min: 35, max: 48 }),
  sizeUs: z.string().trim().min(1).max(10).optional(),
  sizeUk: z.string().trim().min(1).max(10).optional(),
  sizeCm: z.string().trim().min(1).max(10).optional(),
  priceIdr: strictNumberSchema("Price (IDR)", { int: true, min: 1 }),
  salePriceIdr: strictNumberSchema("Sale Price (IDR)", { int: true, min: 1 }).nullable().optional(),
  stockAvailable: strictNumberSchema("Stock Available", { int: true, min: 0 }),
  lowStockThreshold: strictNumberSchema("Low-Stock Threshold", { int: true, min: 0 }).default(5),
  sku: z.string().trim().max(60).nullable().optional(),
});

function checkVariantDuplicates(
  variants: Array<{ colorway: string; sizeEu: number; sku?: string | null }> | undefined,
  ctx: z.RefinementCtx
): void {
  if (!variants) return;
  const seenColorSize = new Set<string>();
  const seenSku = new Set<string>();
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i]!;
    const colorKey = normalizeColorKey(v.colorway);
    const pairKey = `${colorKey}::${v.sizeEu}`;
    if (colorKey && seenColorSize.has(pairKey)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["variants", i, "sizeEu"],
        message: `EU size ${v.sizeEu} already exists for "${v.colorway.trim()}".`,
      });
    } else if (colorKey) {
      seenColorSize.add(pairKey);
    }
    const skuKey = (v.sku ?? "").trim().toLowerCase();
    if (skuKey) {
      if (seenSku.has(skuKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["variants", i, "sku"],
          message: `Variant SKU "${v.sku!.trim()}" is duplicated across rows.`,
        });
      } else {
        seenSku.add(skuKey);
      }
    }
  }
}

const CreateProductSchema = z.object({
  skuBaseCode: z
    .string()
    .trim()
    .toUpperCase()
    .min(3)
    .max(40)
    .regex(/^[A-Z0-9-]+$/, "SKU Base Code must be uppercase alphanumeric/hyphens")
    .optional(),
  name: z.string().trim().min(2).max(120),
  brand: z.string().trim().min(2).max(60),
  brandOrigin: BrandOriginSchema,
  gender: GenderSchema,
  activityCategory: ActivityCategorySchema.default("casual_lifestyle"),
  description: z.string().trim().min(10).max(2000),
  weightGrams: strictNumberSchema("Weight (grams)", { int: true, min: 100, max: 5000 }).default(950),
  lowStockThreshold: strictNumberSchema("Low-Stock Threshold", { int: true, min: 0, max: 500 }).nullable().optional(),
  images: z.array(z.string().min(1)).max(6).default(["/shoes-catalog/nike-air-force-1-low/01-hero.webp"]),
  status: z.enum(["active", "draft"]).optional(),
  isDraft: z.boolean().default(false),
  variants: z.array(VariantInputSchema).min(1),
}).superRefine((data, ctx) => {
  checkVariantDuplicates(data.variants, ctx);
});

const UpdateProductSchema = z.object({
  skuBaseCode: z
    .string()
    .trim()
    .toUpperCase()
    .min(3)
    .max(40)
    .regex(/^[A-Z0-9-]+$/, "SKU Base Code must be uppercase alphanumeric/hyphens")
    .optional(),
  name: z.string().trim().min(2).max(120).optional(),
  brand: z.string().trim().min(2).max(60).optional(),
  brandOrigin: BrandOriginSchema.optional(),
  gender: GenderSchema.optional(),
  activityCategory: ActivityCategorySchema.optional(),
  description: z.string().trim().min(10).max(2000).optional(),
  weightGrams: strictNumberSchema("Weight (grams)", { int: true, min: 100, max: 5000 }).optional(),
  lowStockThreshold: strictNumberSchema("Low-Stock Threshold", { int: true, min: 0, max: 500 }).nullable().optional(),
  images: z.array(z.string().min(1)).max(6).optional(),
  status: z.enum(["active", "draft"]).optional(),
  isDraft: z.boolean().optional(),
  restore: z.boolean().optional(),
  variants: z.array(VariantInputSchema).min(1).optional(),
  removedColorways: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
}).superRefine((data, ctx) => {
  checkVariantDuplicates(data.variants, ctx);
});

const DeactivateColorwaySchema = z.object({
  colorway: z.string().trim().min(1).max(60),
});

const CatalogAttributeKindSchema = z.enum([
  "brand",
  "brand_origin",
  "fit",
  "category",
  "low_stock_threshold",
]);

const CreateCatalogAttributeSchema = z.object({
  kind: CatalogAttributeKindSchema,
  code: z.string().trim().max(60).optional(),
  label: z.string().trim().min(1).max(80),
  numericValue: z.number().int().min(0).max(1000).nullable().optional(),
  isActive: z.boolean().default(true),
});

const ProductImageUploadBodySchema = z.object({
  filename: z.string().trim().min(1).max(160).optional(),
  mimeType: z.string().trim().max(80).optional(),
  dataBase64: z.string().min(8).max(8 * 1024 * 1024),
});

const UpdateCatalogAttributeSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  numericValue: z.number().int().min(0).max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});

const BulkCsvBodySchema = z.object({
  csvText: z.string().min(1).max(5 * 1024 * 1024),
  dryRun: z.boolean().default(true),
  typedConfirmationToken: z.string().optional(),
});

interface CsvValidatedRow {
  rowNumber: number;
  skuBaseCode: string;
  name: string;
  brand: string;
  brandOrigin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  colorway: string;
  sizeEu: number;
  priceIdr: number;
  stockAvailable: number;
  lowStockThreshold: number;
}

interface CsvValidationError {
  rowNumber: number;
  column: string;
  message: string;
}

function deriveSizes(sizeEu: number, input?: { sizeUs?: string; sizeUk?: string; sizeCm?: string }) {
  return {
    sizeUs: input?.sizeUs ?? String(Math.max(4, Number((sizeEu - 33).toFixed(1)))),
    sizeUk: input?.sizeUk ?? String(Math.max(3, Number((sizeEu - 34).toFixed(1)))),
    sizeCm: input?.sizeCm ?? `${(sizeEu * 0.65).toFixed(1)}`,
  };
}

interface FieldConflictIssue {
  path: string;
  code: string;
  message: string;
}

function normalizeVariantSku(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function throwProductFieldConflicts(issues: FieldConflictIssue[]): never {
  const code =
    issues.length > 1 ? "DUPLICATE_PRODUCT_FIELDS" : issues[0]!.code;
  const message = issues.map((i) => i.message).join("; ");
  throw new AppError(409, code, message, { issues });
}

/**
 * Checks OR case-insensitive trimmed uniqueness on name and sku_base_code across ALL rows
 * (including archived/draft/deleted), excluding the current product ID on edit.
 */
async function assertUniqueProductFields(
  db: Pick<Pool, "query">,
  input: { name?: string; skuBaseCode?: string; excludeProductId?: string | null }
): Promise<void> {
  const name = input.name?.trim() || null;
  const skuBaseCode = input.skuBaseCode?.trim().toUpperCase() || null;
  if (!name && !skuBaseCode) return;
  const excludeId = input.excludeProductId ?? null;

  const res = await db.query<{ name: string; sku_base_code: string }>(
    `SELECT name, sku_base_code
     FROM commerce.products
     WHERE ($3::text IS NULL OR id <> $3)
       AND (
         ($1::text IS NOT NULL AND LOWER(TRIM(name)) = LOWER(TRIM($1)))
         OR ($2::text IS NOT NULL AND UPPER(TRIM(sku_base_code)) = UPPER(TRIM($2)))
       )`,
    [name, skuBaseCode, excludeId]
  );
  if (res.rows.length === 0) return;

  const issues: FieldConflictIssue[] = [];
  if (
    name &&
    res.rows.some((r) => r.name.trim().toLowerCase() === name.toLowerCase())
  ) {
    issues.push({
      path: "name",
      code: "DUPLICATE_PRODUCT_NAME",
      message: "Product name already exists",
    });
  }
  if (
    skuBaseCode &&
    res.rows.some((r) => r.sku_base_code.trim().toUpperCase() === skuBaseCode)
  ) {
    issues.push({
      path: "skuBaseCode",
      code: "DUPLICATE_SKU_BASE_CODE",
      message: "SKU base code already exists",
    });
  }
  if (issues.length > 0) throwProductFieldConflicts(issues);
}

/**
 * Checks cross-product case-insensitive trimmed uniqueness on variant SKUs (NULLs ignored).
 * Excludes rows belonging to excludeProductId on Edit so same-product edits never self-collide.
 */
async function assertUniqueVariantSkus(
  db: Pick<Pool, "query">,
  input: {
    variants: Array<{ sku?: string | null }>;
    excludeProductId?: string | null;
  }
): Promise<void> {
  const entries = input.variants
    .map((v, idx) => ({ idx, sku: normalizeVariantSku(v.sku) }))
    .filter((e): e is { idx: number; sku: string } => e.sku !== null);
  if (entries.length === 0) return;

  const upperSkus = entries.map((e) => e.sku.toUpperCase());
  const excludeId = input.excludeProductId ?? null;
  const res = await db.query<{ sku_upper: string }>(
    `SELECT UPPER(TRIM(sku)) AS sku_upper
     FROM commerce.product_variants
     WHERE sku IS NOT NULL
       AND TRIM(sku) <> ''
       AND ($2::text IS NULL OR product_id <> $2)
       AND UPPER(TRIM(sku)) = ANY($1::text[])`,
    [upperSkus, excludeId]
  );
  if (res.rows.length === 0) return;

  const taken = new Set(res.rows.map((r) => r.sku_upper));
  const issues: FieldConflictIssue[] = [];
  for (const e of entries) {
    if (taken.has(e.sku.toUpperCase())) {
      issues.push({
        path: `variants.${e.idx}.sku`,
        code: "DUPLICATE_VARIANT_SKU",
        message: `Variant SKU "${e.sku}" already exists`,
      });
    }
  }
  if (issues.length > 0) {
    throw new AppError(409, "DUPLICATE_VARIANT_SKU", issues[0]!.message, { issues });
  }
}

function mapProductPgUniqueError(
  err: unknown,
  variantIdx = 0
): AppError | null {
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr?.code !== "23505") return null;
  switch (pgErr.constraint) {
    case "idx_products_name_lower_unique":
      return new AppError(409, "DUPLICATE_PRODUCT_NAME", "Product name already exists", {
        issues: [{ path: "name", code: "DUPLICATE_PRODUCT_NAME", message: "Product name already exists" }],
      });
    case "idx_products_sku_base_upper_unique":
    case "products_sku_base_code_key":
      return new AppError(409, "DUPLICATE_SKU_BASE_CODE", "SKU base code already exists", {
        issues: [{ path: "skuBaseCode", code: "DUPLICATE_SKU_BASE_CODE", message: "SKU base code already exists" }],
      });
    case "idx_product_variants_sku_upper_unique":
      return new AppError(409, "DUPLICATE_VARIANT_SKU", "Variant SKU already exists", {
        issues: [{ path: `variants.${variantIdx}.sku`, code: "DUPLICATE_VARIANT_SKU", message: "Variant SKU already exists" }],
      });
    default:
      return null;
  }
}

function formatProductWithVariants(p: ProductRow, variants: VariantRow[]) {
  const formattedVariants = variants.map((v) => {
    const isLowStock = v.stock_available <= v.low_stock_threshold;
    return {
      id: v.id,
      colorway: v.colorway,
      sizeEu: Number(v.size_eu),
      sizeUs: v.size_us,
      sizeUk: v.size_uk,
      sizeCm: v.size_cm,
      priceIdr: Number(v.price_idr),
      salePriceIdr: v.sale_price_idr !== null ? Number(v.sale_price_idr) : null,
      stockAvailable: v.stock_available,
      stockReserved: v.stock_reserved,
      lowStockThreshold: v.low_stock_threshold,
      isLowStock,
      ...(v.sku ? { sku: v.sku } : {}),
    };
  });
  return {
    id: p.id,
    publicIds: { idA: p.public_id_a, idB: p.public_id_b },
    seoSlug: p.seo_slug,
    skuBaseCode: p.sku_base_code,
    name: p.name,
    brand: p.brand,
    brandOrigin: p.brand_origin,
    gender: p.gender,
    activityCategory: p.activity_category ?? "casual_lifestyle",
    description: p.description,
    weightGrams: p.weight_grams,
    images: Array.isArray(p.images_json) ? p.images_json : [],
    ratingAvg: Number(p.rating_avg),
    ratingCount: p.rating_count,
    isDraft: Boolean(p.is_draft),
    lowStockThreshold: p.low_stock_threshold ?? formattedVariants[0]?.lowStockThreshold ?? 5,
    archivedAt: p.archived_at ? new Date(p.archived_at).toISOString() : null,
    deletedAt: p.deleted_at ? new Date(p.deleted_at).toISOString() : null,
    createdAt: p.created_at ? new Date(p.created_at).toISOString() : null,
    updatedAt: p.updated_at ? new Date(p.updated_at).toISOString() : null,
    hasLowStock: formattedVariants.some((v) => v.isLowStock),
    variants: formattedVariants,
  };
}

function validateBulkCsvRows(csvText: string, existingSkusUpper: Set<string>) {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return {
      validRows: [] as CsvValidatedRow[],
      errors: [
        {
          rowNumber: 1,
          column: "csv",
          message: "CSV must contain a header row and at least 1 product row.",
        },
      ],
      canCommit: false,
    };
  }
  if (lines.length - 1 > 1000) {
    return {
      validRows: [] as CsvValidatedRow[],
      errors: [
        {
          rowNumber: 1,
          column: "csv",
          message: "Maximum 1,000 rows allowed per CSV batch.",
        },
      ],
      canCommit: false,
    };
  }

  const validRows: CsvValidatedRow[] = [];
  const errors: CsvValidationError[] = [];
  const batchSkus = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1;
    const cols = lines[i]!.split(",").map((c) => c.trim());
    if (cols.length < 10) {
      errors.push({
        rowNumber,
        column: "row",
        message: `Expected 10 columns, received ${cols.length}.`,
      });
      continue;
    }

    const [
      skuRaw,
      name,
      brand,
      originRaw,
      genderRaw,
      colorway,
      sizeRaw,
      priceRaw,
      stockRaw,
      lowStockRaw,
    ] = cols;

    const sku = (skuRaw ?? "").toUpperCase();
    const rowErrors: CsvValidationError[] = [];

    if (!/^[A-Z0-9-]{3,40}$/.test(sku)) {
      rowErrors.push({
        rowNumber,
        column: "skuBaseCode",
        message: "SKU Base Code must be 3–40 uppercase alphanumeric/hyphen characters.",
      });
    } else if (existingSkusUpper.has(sku) || batchSkus.has(sku)) {
      rowErrors.push({
        rowNumber,
        column: "skuBaseCode",
        message: `Duplicate SKU "${sku}".`,
      });
    }

    if (!name || name.length < 2) {
      rowErrors.push({ rowNumber, column: "name", message: "Product name is required." });
    }
    if (!brand || brand.length < 2) {
      rowErrors.push({ rowNumber, column: "brand", message: "Brand is required." });
    }

    const origin = (originRaw ?? "").toLowerCase();
    if (origin !== "local" && origin !== "imported") {
      rowErrors.push({
        rowNumber,
        column: "brandOrigin",
        message: `Invalid brandOrigin "${originRaw}" (expected local|imported).`,
      });
    }

    const gender = (genderRaw ?? "").toLowerCase();
    if (!["men", "women", "unisex", "kids"].includes(gender)) {
      rowErrors.push({
        rowNumber,
        column: "gender",
        message: `Invalid gender "${genderRaw}" (expected men|women|unisex|kids).`,
      });
    }

    const sizeEu = Number(sizeRaw);
    if (!Number.isFinite(sizeEu) || sizeEu < 35 || sizeEu > 48) {
      rowErrors.push({
        rowNumber,
        column: "sizeEu",
        message: `Invalid EU size "${sizeRaw}" (must be between 35 and 48).`,
      });
    }

    const priceIdr = Number(priceRaw);
    if (!Number.isInteger(priceIdr) || priceIdr <= 0) {
      rowErrors.push({
        rowNumber,
        column: "priceIdr",
        message: `Invalid priceIdr "${priceRaw}" (must be a positive integer IDR).`,
      });
    }

    const stockAvailable = Number(stockRaw);
    if (!Number.isInteger(stockAvailable) || stockAvailable < 0) {
      rowErrors.push({
        rowNumber,
        column: "stockAvailable",
        message: `Invalid stockAvailable "${stockRaw}" (must be >= 0).`,
      });
    }

    const lowStockThreshold = Number(lowStockRaw);
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
      rowErrors.push({
        rowNumber,
        column: "lowStockThreshold",
        message: `Invalid lowStockThreshold "${lowStockRaw}" (must be >= 0).`,
      });
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      batchSkus.add(sku);
      validRows.push({
        rowNumber,
        skuBaseCode: sku,
        name: name!,
        brand: brand!,
        brandOrigin: origin as "local" | "imported",
        gender: gender as "men" | "women" | "unisex" | "kids",
        colorway: colorway || "Standard",
        sizeEu,
        priceIdr,
        stockAvailable,
        lowStockThreshold,
      });
    }
  }

  return {
    validRows,
    errors,
    canCommit: validRows.length > 0 && errors.length === 0,
  };
}

export async function registerProductsRoutes(
  app: FastifyInstance,
  deps: ProductsRoutesDeps
): Promise<void> {
  app.get("/api/ops/products/export", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const prodRes = await deps.pool.query<ProductRow>(
      `SELECT p.* FROM commerce.products p
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at DESC
       LIMIT 2000`
    );
    const productIds = prodRes.rows.map((p) => p.id);
    const varsByProd = new Map<string, VariantRow[]>();
    if (productIds.length > 0) {
      const varRes = await deps.pool.query<VariantRow>(
        `SELECT * FROM commerce.product_variants WHERE product_id = ANY($1::text[]) AND is_active = TRUE ORDER BY created_at ASC, colorway ASC, size_eu ASC`,
        [productIds]
      );
      for (const v of varRes.rows) {
        const list = varsByProd.get(v.product_id) ?? [];
        list.push(v);
        varsByProd.set(v.product_id, list);
      }
    }

    const csv = buildCsv(
      [
        "skuBaseCode",
        "name",
        "brand",
        "brandOrigin",
        "gender",
        "activityCategory",
        "status",
        "basePriceIdr",
        "totalStock",
        "lowStockThreshold",
      ],
      prodRes.rows.map((p) => {
        const vars = varsByProd.get(p.id) ?? [];
        const totalStock = vars.reduce((sum, v) => sum + v.stock_available, 0);
        const status = p.archived_at ? "archived" : p.is_draft ? "draft" : "active";
        return [
          p.sku_base_code,
          p.name,
          p.brand,
          p.brand_origin,
          p.gender,
          p.activity_category ?? "casual_lifestyle",
          status,
          vars[0] ? Number(vars[0].price_idr) : 0,
          totalStock,
          vars[0]?.low_stock_threshold ?? 5,
        ];
      })
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CATALOG_EXPORTED",
      targetType: "product_csv",
      targetId: `EXPORT:${prodRes.rows.length}`,
      beforeJson: null,
      afterJson: { rowCount: prodRes.rows.length },
      ipSummary: summarizeIp(req.ip),
    });

    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-catalog.csv"')
      .header("X-Content-Type-Options", "nosniff");
    return reply.send(csv);
  });

  app.get("/api/ops/products", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(ProductsListQuerySchema, req.query ?? {}, "Invalid product payload", true);

    const params: unknown[] = [];
    const where: string[] = [];

    if (!query.includeDeleted) {
      where.push("p.deleted_at IS NULL");
    }
    if (!query.includeArchived && !query.stockStatus?.includes("archived")) {
      where.push("p.archived_at IS NULL");
    }
    if (query.origin && query.origin.length > 0) {
      params.push(query.origin);
      where.push(`p.brand_origin = ANY($${params.length}::text[])`);
    }
    if (query.gender && query.gender.length > 0) {
      params.push(query.gender);
      where.push(`p.gender = ANY($${params.length}::text[])`);
    }
    if (query.activityCategory && query.activityCategory.length > 0) {
      params.push(query.activityCategory);
      where.push(`p.activity_category = ANY($${params.length}::text[])`);
    }
    if (query.brand && query.brand.length > 0) {
      params.push(query.brand.map((b) => b.toLowerCase()));
      where.push(`LOWER(p.brand) = ANY($${params.length}::text[])`);
    }
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(p.name ILIKE $${params.length} ESCAPE '\\' OR p.brand ILIKE $${params.length} ESCAPE '\\' OR p.sku_base_code ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    if (query.datePreset === "7d" || query.datePreset === "30d") {
      const todayWib = getTodayWibDateString();
      const spanDays = query.datePreset === "7d" ? 6 : 29;
      params.push(wibDayStartUtc(shiftIsoDate(todayWib, -spanDays)));
      where.push(`p.created_at >= $${params.length}`);
      params.push(wibDayEndUtc(todayWib));
      where.push(`p.created_at <= $${params.length}`);
    } else if (query.datePreset === "custom" || query.dateFrom || query.dateTo) {
      if (query.dateFrom) {
        params.push(wibDayStartUtc(query.dateFrom));
        where.push(`p.created_at >= $${params.length}`);
      }
      if (query.dateTo) {
        params.push(wibDayEndUtc(query.dateTo));
        where.push(`p.created_at <= $${params.length}`);
      }
    }

    const orderBySql =
      query.sort === "recently_added"
        ? "p.created_at DESC, p.id DESC"
        : "p.created_at DESC, p.id DESC";

    const prodRes = await deps.pool.query<ProductRow>(
      `SELECT p.*
       FROM commerce.products p
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ${orderBySql}
       LIMIT 100`,
      params
    );

    const allProdRes = await deps.pool.query<ProductRow>(
      "SELECT p.* FROM commerce.products p WHERE p.deleted_at IS NULL AND p.archived_at IS NULL"
    );
    const allProdIds = allProdRes.rows.map((p) => p.id);
    const allVarsByProd = new Map<string, VariantRow[]>();
    if (allProdIds.length > 0) {
      const allVarRes = await deps.pool.query<VariantRow>(
        "SELECT * FROM commerce.product_variants WHERE product_id = ANY($1::text[]) AND is_active = TRUE",
        [allProdIds]
      );
      for (const v of allVarRes.rows) {
        const list = allVarsByProd.get(v.product_id) ?? [];
        list.push(v);
        allVarsByProd.set(v.product_id, list);
      }
    }
    const [lowStockKpiRes, outOfStockVarRes] = await Promise.all([
      deps.pool.query<{ variants_count: number; products_count: number }>(
        `SELECT
           COUNT(*)::int AS variants_count,
           COUNT(DISTINCT p.id)::int AS products_count
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE ${lowStockVariantSql("p", "pv")}`
      ),
      deps.pool.query<{ variants_count: number }>(
        `SELECT COUNT(*)::int AS variants_count
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE ${outOfStockVariantSql("p", "pv")}`
      ),
    ]);

    const kpis = {
      total: allProdRes.rows.length,
      active: allProdRes.rows.filter((p) => !p.is_draft).length,
      drafts: allProdRes.rows.filter((p) => Boolean(p.is_draft)).length,
      lowStock: lowStockKpiRes.rows[0]?.products_count ?? 0,
      lowStockVariants: lowStockKpiRes.rows[0]?.variants_count ?? 0,
      outOfStock: allProdRes.rows.filter((p) => {
        if (p.is_draft) return false;
        const vs = allVarsByProd.get(p.id) ?? [];
        return vs.reduce((sum, v) => sum + v.stock_available, 0) === 0;
      }).length,
      outOfStockVariants: outOfStockVarRes.rows[0]?.variants_count ?? 0,
    };

    if (prodRes.rows.length === 0) {
      return { products: [], kpis };
    }

    const productIds = prodRes.rows.map((p) => p.id);
    const varRes = await deps.pool.query<VariantRow>(
      `SELECT * FROM commerce.product_variants
       WHERE product_id = ANY($1::text[]) AND is_active = TRUE
       ORDER BY created_at ASC, colorway ASC, size_eu ASC`,
      [productIds]
    );
    const varsByProd = new Map<string, VariantRow[]>();
    for (const v of varRes.rows) {
      const list = varsByProd.get(v.product_id) ?? [];
      list.push(v);
      varsByProd.set(v.product_id, list);
    }

    let formatted = prodRes.rows.map((p) =>
      formatProductWithVariants(p, varsByProd.get(p.id) ?? [])
    );

    if (query.stockStatus && query.stockStatus.length > 0) {
      const wanted = new Set(query.stockStatus);
      formatted = formatted.filter((p) => {
        if (wanted.has("archived") && p.archivedAt) return true;
        if (wanted.has("drafts") && p.isDraft) return true;
        if (p.isDraft || p.archivedAt) return false;
        const totalStock = p.variants.reduce((sum, v) => sum + v.stockAvailable, 0);
        const hasLow = p.variants.some(
          (v) => v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold
        );
        if (wanted.has("out") && totalStock === 0) return true;
        if (wanted.has("low") && hasLow) return true;
        if (wanted.has("in_stock") && totalStock > 0 && !hasLow) return true;
        return false;
      });
    }

    return { products: formatted, kpis };
  });

  app.get<{ Params: { productId: string } }>("/api/ops/products/:productId", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const { productId } = req.params;
    const prodRes = await deps.pool.query<ProductRow>(
      `SELECT p.* FROM commerce.products p WHERE p.id = $1 LIMIT 1`,
      [productId]
    );
    const product = prodRes.rows[0];
    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
    }
    const varRes = await deps.pool.query<VariantRow>(
      `SELECT * FROM commerce.product_variants
       WHERE product_id = $1 AND is_active = TRUE
       ORDER BY created_at ASC, colorway ASC, size_eu ASC`,
      [product.id]
    );
    return { product: formatProductWithVariants(product, varRes.rows) };
  });

  app.post("/api/ops/products", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const rawBody =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const body = parseOrThrow(CreateProductSchema, rawBody, "Invalid product payload", true);

    // Deterministic unique uppercase alphanumeric auto-SKU when omitted or "AUTO"
    let resolvedSku = body.skuBaseCode?.trim().toUpperCase();
    if (!resolvedSku || resolvedSku === "AUTO") {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generateAutoSkuBaseCode({
          brand: body.brand,
          category: body.activityCategory,
        });
        const exists = await deps.pool.query<{ id: string }>(
          "SELECT id FROM commerce.products WHERE UPPER(TRIM(sku_base_code)) = $1 LIMIT 1",
          [candidate]
        );
        if (!exists.rows[0]) {
          resolvedSku = candidate;
          break;
        }
      }
      if (!resolvedSku || resolvedSku === "AUTO") {
        throw new AppError(409, "SKU_GENERATION_FAILED", "Could not generate a unique SKU code");
      }
    }

    assertTypedConfirmation(extractTypedConfirmationToken(req), resolvedSku);

    await assertUniqueProductFields(deps.pool, {
      name: body.name,
      skuBaseCode: resolvedSku,
    });
    await assertUniqueVariantSkus(deps.pool, { variants: body.variants });

    const productId = `prd_${generateNonSequentialId(18)}`;
    const publicIds = generatePublicProductIdPair();
    const seoSlug = slugify(body.name);
    const ipSummary = summarizeIp(req.ip);
    const productLowStock = body.lowStockThreshold ?? body.variants[0]?.lowStockThreshold ?? 5;

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");

      const prodIns = await client.query<ProductRow>(
        `INSERT INTO commerce.products (
           id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
           brand_origin, gender, activity_category, description, weight_grams,
           low_stock_threshold, images_json, is_draft
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15)
         RETURNING *`,
        [
          productId,
          publicIds.idA,
          publicIds.idB,
          seoSlug,
          resolvedSku,
          body.name,
          body.brand,
          body.brandOrigin,
          body.gender,
          body.activityCategory,
          body.description,
          body.weightGrams,
          productLowStock,
          JSON.stringify(body.images),
          body.status ? body.status === "draft" : Boolean(body.isDraft),
        ]
      );

      const insertedVariants: VariantRow[] = [];
      for (let vIdx = 0; vIdx < body.variants.length; vIdx++) {
        const v = body.variants[vIdx]!;
        const sizes = deriveSizes(v.sizeEu, v);
        // Preserve each variant row's independent low-stock threshold (fallback to product-level only if unset).
        const varLowStock = v.lowStockThreshold ?? body.lowStockThreshold ?? 5;
        const varSku = normalizeVariantSku(v.sku);
        let varRes;
        try {
          varRes = await client.query<VariantRow>(
            `INSERT INTO commerce.product_variants (
               id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
               price_idr, sale_price_idr, stock_available, stock_reserved, low_stock_threshold, sku
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$11,$12)
             RETURNING *`,
            [
              `var_${generateNonSequentialId(18)}`,
              productId,
              v.colorway,
              v.sizeEu,
              sizes.sizeUs,
              sizes.sizeUk,
              sizes.sizeCm,
              v.priceIdr,
              v.salePriceIdr ?? null,
              v.stockAvailable,
              varLowStock,
              varSku,
            ]
          );
        } catch (err) {
          throw mapProductPgUniqueError(err, vIdx) ?? err;
        }
        const row = varRes.rows[0]!;
        insertedVariants.push(row);

        if (row.stock_available <= row.low_stock_threshold) {
          await client.query(
            `INSERT INTO commerce.notifications (
               id, recipient_type, recipient_id, event_type, title, body, link_path
             ) VALUES ($1,'staff','role:ops_staff','LOW_STOCK_ALERT',$2,$3,'/admin/products?stockStatus=low')`,
            [
              `ntf_${generateNonSequentialId(18)}`,
              `Low Stock: ${resolvedSku} EU ${row.size_eu}`,
              `${body.name} (${row.colorway} EU ${row.size_eu}) has ${row.stock_available} pair(s) left.`,
            ]
          );
        }
      }

      const formatted = formatProductWithVariants(prodIns.rows[0]!, insertedVariants);
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PRODUCT_CREATED",
        targetType: "product",
        targetId: resolvedSku,
        beforeJson: null,
        afterJson: formatted,
        ipSummary,
      });

      await emitOpsNotification(client, {
        recipientScope: "role:ops_staff",
        category: "products",
        eventType: "PRODUCT_CREATED",
        title: `Product Added · ${resolvedSku}`,
        body: `${body.name} was added by ${staff.full_name}.`,
        linkPath: `/admin/products?q=${encodeURIComponent(resolvedSku)}`,
        metadata: { productId: formatted.id, skuBaseCode: resolvedSku },
      });

      await client.query("COMMIT");
      return reply.status(201).send({ product: formatted });
    } catch (err) {
      await client.query("ROLLBACK");
      throw mapProductPgUniqueError(err) ?? err;
    } finally {
      client.release();
    }
  });

async function softDeleteColorwaysTx(
  client: import("pg").PoolClient,
  params: {
    productId: string;
    skuBaseCode: string;
    colorways: string[];
    actorId: string;
    actorRole: string;
    ipSummary: string;
  }
): Promise<{ deactivatedCount: number; deactivatedColorways: string[] }> {
  // Lock all variant rows for this product in deterministic order to prevent concurrent last-colorway deletion races.
  const lockedRes = await client.query<{ id: string; colorway: string; is_active: boolean }>(
    `SELECT id, colorway, is_active
     FROM commerce.product_variants
     WHERE product_id = $1
     ORDER BY id ASC
     FOR UPDATE`,
    [params.productId]
  );

  const normalizedTargets = new Set(params.colorways.map((c) => normalizeColorKey(c)).filter(Boolean));
  if (normalizedTargets.size === 0) {
    return { deactivatedCount: 0, deactivatedColorways: [] };
  }

  const activeRows = lockedRes.rows.filter((r) => r.is_active);
  const toDeactivate = activeRows.filter((r) => normalizedTargets.has(normalizeColorKey(r.colorway)));
  if (toDeactivate.length === 0) {
    return { deactivatedCount: 0, deactivatedColorways: [] };
  }

  const remainingActive = activeRows.filter((r) => !normalizedTargets.has(normalizeColorKey(r.colorway)));
  if (remainingActive.length === 0) {
    throw new AppError(
      409,
      "MIN_ONE_ACTIVE_VARIANT",
      "At least 1 primary color variant must remain active."
    );
  }

  const idsToDeactivate = toDeactivate.map((r) => r.id);
  const deactivatedColorways = Array.from(new Set(toDeactivate.map((r) => r.colorway)));

  await client.query(
    `UPDATE commerce.product_variants
     SET is_active = FALSE, updated_at = NOW()
     WHERE id = ANY($1::text[]) AND product_id = $2`,
    [idsToDeactivate, params.productId]
  );

  await appendAuditLog(client, {
    actorId: params.actorId,
    actorRole: params.actorRole as "ordinary_admin" | "admin_manager" | "developer",
    eventType: "VARIANT_COLOR_DEACTIVATED",
    targetType: "product",
    targetId: params.skuBaseCode,
    beforeJson: { colorways: deactivatedColorways, variantIds: idsToDeactivate, isActive: true },
    afterJson: {
      colorways: deactivatedColorways,
      variantIds: idsToDeactivate,
      isActive: false,
      remainingActiveCount: remainingActive.length,
    },
    ipSummary: params.ipSummary,
  });

  return { deactivatedCount: idsToDeactivate.length, deactivatedColorways };
}

  app.patch<{ Params: { productId: string } }>(
    "/api/ops/products/:productId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<ProductRow>(
        "SELECT * FROM commerce.products WHERE id = $1 LIMIT 1",
        [req.params.productId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.sku_base_code);
      const body = parseOrThrow(UpdateProductSchema, req.body, "Invalid product payload", true);

      const nextName = body.name ?? existing.name;
      const nextSkuBaseCode = body.skuBaseCode ?? existing.sku_base_code;
      await assertUniqueProductFields(deps.pool, {
        name: body.name !== undefined ? nextName : undefined,
        skuBaseCode: body.skuBaseCode !== undefined ? nextSkuBaseCode : undefined,
        excludeProductId: existing.id,
      });
      if (body.variants) {
        await assertUniqueVariantSkus(deps.pool, {
          variants: body.variants,
          excludeProductId: existing.id,
        });
      }

      const existingVarsRes = await deps.pool.query<VariantRow>(
        "SELECT * FROM commerce.product_variants WHERE product_id = $1 AND is_active = TRUE ORDER BY created_at ASC, colorway ASC, size_eu ASC",
        [existing.id]
      );
      const beforeSnapshot = formatProductWithVariants(existing, existingVarsRes.rows);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");

        const prodUpd = await client.query<ProductRow>(
          `UPDATE commerce.products
           SET name = $2,
               seo_slug = $3,
               sku_base_code = $14,
               brand = $4,
               brand_origin = $5,
               gender = $6,
               activity_category = $7,
               description = $8,
               weight_grams = $9,
               images_json = $10::jsonb,
               is_draft = $12,
               low_stock_threshold = COALESCE($13, low_stock_threshold),
               archived_at = CASE WHEN $11::boolean THEN NULL ELSE archived_at END,
               deleted_at = CASE WHEN $11::boolean THEN NULL ELSE deleted_at END,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            existing.id,
            nextName,
            slugify(nextName),
            body.brand ?? existing.brand,
            body.brandOrigin ?? existing.brand_origin,
            body.gender ?? existing.gender,
            body.activityCategory ?? existing.activity_category,
            body.description ?? existing.description,
            body.weightGrams ?? existing.weight_grams,
            JSON.stringify(body.images ?? existing.images_json),
            Boolean(body.restore),
            body.status !== undefined
              ? body.status === "draft"
              : body.isDraft !== undefined
                ? body.isDraft
                : Boolean(existing.is_draft),
            body.lowStockThreshold !== undefined ? body.lowStockThreshold : null,
            nextSkuBaseCode,
          ]
        );

        // Lock all variant rows for this product when mutating variants or soft-deleting colorways
        if (body.variants || (body.removedColorways && body.removedColorways.length > 0)) {
          await client.query(
            "SELECT id FROM commerce.product_variants WHERE product_id = $1 ORDER BY id ASC FOR UPDATE",
            [existing.id]
          );
        }

        if (body.variants) {
          for (let vIdx = 0; vIdx < body.variants.length; vIdx++) {
            const v = body.variants[vIdx]!;
            const sizes = deriveSizes(v.sizeEu, v);
            const hasSkuField = v.sku !== undefined;
            const nextVarSku = normalizeVariantSku(v.sku);
            if (v.id) {
              try {
                const updVar = await client.query(
                  `UPDATE commerce.product_variants
                   SET colorway = $3,
                       size_eu = $4,
                       size_us = $5,
                       size_uk = $6,
                       size_cm = $7,
                       price_idr = $8,
                       sale_price_idr = $9,
                       stock_available = $10,
                       low_stock_threshold = $11,
                       sku = CASE WHEN $12::boolean THEN $13 ELSE sku END,
                       updated_at = NOW()
                   WHERE id = $1 AND product_id = $2`,
                  [
                    v.id,
                    existing.id,
                    v.colorway,
                    v.sizeEu,
                    sizes.sizeUs,
                    sizes.sizeUk,
                    sizes.sizeCm,
                    v.priceIdr,
                    v.salePriceIdr ?? null,
                    v.stockAvailable,
                    v.lowStockThreshold,
                    hasSkuField,
                    nextVarSku,
                  ]
                );
                if ((updVar.rowCount ?? 0) === 0) {
                  throw new AppError(404, "VARIANT_NOT_FOUND", `Variant ${v.id} does not belong to product`);
                }
              } catch (err) {
                const mapped = mapProductPgUniqueError(err, vIdx);
                if (mapped) throw mapped;
                if ((err as { code?: string }).code === "23505") {
                  throw new AppError(
                    409,
                    "DUPLICATE_VARIANT",
                    `Variant "${v.colorway}" EU ${v.sizeEu} already exists on this product`
                  );
                }
                throw err;
              }
            } else {
              const dupVar = await client.query<{ id: string; is_active: boolean }>(
                `SELECT id, is_active FROM commerce.product_variants
                 WHERE product_id = $1 AND LOWER(REGEXP_REPLACE(TRIM(colorway), '\\s+', ' ', 'g')) = $2 AND size_eu = $3
                 LIMIT 1`,
                [existing.id, normalizeColorKey(v.colorway), v.sizeEu]
              );
              if (dupVar.rows[0]) {
                if (dupVar.rows[0].is_active) {
                  throw new AppError(
                    409,
                    "DUPLICATE_VARIANT",
                    `Variant "${v.colorway}" EU ${v.sizeEu} already exists on this product`
                  );
                }
                // Soft-deleted row exists for this colorway + size: cleanly reactivate & preserve ID
                try {
                  await client.query(
                    `UPDATE commerce.product_variants
                     SET colorway = $3,
                         size_us = $4,
                         size_uk = $5,
                         size_cm = $6,
                         price_idr = $7,
                         sale_price_idr = $8,
                         stock_available = $9,
                         low_stock_threshold = $10,
                         sku = CASE WHEN $11::boolean THEN $12 ELSE sku END,
                         is_active = TRUE,
                         updated_at = NOW()
                     WHERE id = $1 AND product_id = $2`,
                    [
                      dupVar.rows[0].id,
                      existing.id,
                      v.colorway,
                      sizes.sizeUs,
                      sizes.sizeUk,
                      sizes.sizeCm,
                      v.priceIdr,
                      v.salePriceIdr ?? null,
                      v.stockAvailable,
                      v.lowStockThreshold,
                      hasSkuField,
                      nextVarSku,
                    ]
                  );
                } catch (err) {
                  throw mapProductPgUniqueError(err, vIdx) ?? err;
                }
                await appendAuditLog(client, {
                  actorId: staff.id,
                  actorRole: staff.role,
                  eventType: "VARIANT_COLOR_REACTIVATED",
                  targetType: "product",
                  targetId: existing.sku_base_code,
                  beforeJson: { variantId: dupVar.rows[0].id, colorway: v.colorway, sizeEu: v.sizeEu, isActive: false },
                  afterJson: {
                    variantId: dupVar.rows[0].id,
                    colorway: v.colorway,
                    sizeEu: v.sizeEu,
                    priceIdr: v.priceIdr,
                    stockAvailable: v.stockAvailable,
                    isActive: true,
                  },
                  ipSummary,
                });
              } else {
                try {
                  await client.query(
                    `INSERT INTO commerce.product_variants (
                       id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
                       price_idr, sale_price_idr, stock_available, stock_reserved, low_stock_threshold, sku, is_active
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$11,$12,TRUE)`,
                    [
                      `var_${generateNonSequentialId(18)}`,
                      existing.id,
                      v.colorway,
                      v.sizeEu,
                      sizes.sizeUs,
                      sizes.sizeUk,
                      sizes.sizeCm,
                      v.priceIdr,
                      v.salePriceIdr ?? null,
                      v.stockAvailable,
                      v.lowStockThreshold,
                      nextVarSku,
                    ]
                  );
                } catch (err) {
                  throw mapProductPgUniqueError(err, vIdx) ?? err;
                }
              }
            }
          }
        }

        if (body.removedColorways && body.removedColorways.length > 0) {
          await softDeleteColorwaysTx(client, {
            productId: existing.id,
            skuBaseCode: existing.sku_base_code,
            colorways: body.removedColorways,
            actorId: staff.id,
            actorRole: staff.role,
            ipSummary,
          });
        }

        const nextVarsRes = await client.query<VariantRow>(
          "SELECT * FROM commerce.product_variants WHERE product_id = $1 AND is_active = TRUE ORDER BY created_at ASC, colorway ASC, size_eu ASC",
          [existing.id]
        );
        if (nextVarsRes.rows.length === 0) {
          throw new AppError(
            409,
            "MIN_ONE_ACTIVE_VARIANT",
            "At least 1 primary color variant must remain active."
          );
        }
        const afterSnapshot = formatProductWithVariants(prodUpd.rows[0]!, nextVarsRes.rows);

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PRODUCT_UPDATED",
          targetType: "product",
          targetId: existing.sku_base_code,
          beforeJson: beforeSnapshot,
          afterJson: afterSnapshot,
          ipSummary,
        });

        if (
          beforeSnapshot.isDraft !== afterSnapshot.isDraft ||
          beforeSnapshot.archivedAt !== afterSnapshot.archivedAt
        ) {
          await emitOpsNotification(client, {
            recipientScope: "role:ops_staff",
            category: "products",
            eventType: "PRODUCT_STATUS_CHANGED",
            title: `Product Status Updated · ${existing.sku_base_code}`,
            body: `${afterSnapshot.name} status changed by ${staff.full_name}.`,
            linkPath: `/admin/products?q=${encodeURIComponent(existing.sku_base_code)}`,
            metadata: { productId: existing.id, skuBaseCode: existing.sku_base_code },
          });
        }

        await client.query("COMMIT");
        return { product: afterSnapshot };
      } catch (err) {
        await client.query("ROLLBACK");
        throw mapProductPgUniqueError(err) ?? err;
      } finally {
        client.release();
      }
    }
  );

  // FR-1110-08: Immediate transactional soft-delete for a product color variant option (never hard-deletes).
  app.patch<{ Params: { productId: string } }>(
    "/api/ops/products/:productId/variants/deactivate-colorway",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const body = parseOrThrow(DeactivateColorwaySchema, req.body, "Invalid colorway payload", true);
      const existingRes = await deps.pool.query<ProductRow>(
        "SELECT * FROM commerce.products WHERE id = $1 LIMIT 1",
        [req.params.productId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      const ipSummary = summarizeIp(req.ip);
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await softDeleteColorwaysTx(client, {
          productId: existing.id,
          skuBaseCode: existing.sku_base_code,
          colorways: [body.colorway],
          actorId: staff.id,
          actorRole: staff.role,
          ipSummary,
        });
        if (result.deactivatedCount === 0) {
          throw new AppError(
            404,
            "VARIANT_COLORWAY_NOT_FOUND",
            `Active colorway "${body.colorway}" was not found on this product.`
          );
        }
        const nextVarsRes = await client.query<VariantRow>(
          "SELECT * FROM commerce.product_variants WHERE product_id = $1 AND is_active = TRUE ORDER BY created_at ASC, colorway ASC, size_eu ASC",
          [existing.id]
        );
        const afterSnapshot = formatProductWithVariants(existing, nextVarsRes.rows);
        await client.query("COMMIT");
        return {
          colorway: result.deactivatedColorways[0] ?? body.colorway,
          deactivatedCount: result.deactivatedCount,
          product: afterSnapshot,
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  app.delete<{ Params: { productId: string } }>(
    "/api/ops/products/:productId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });

      const existingRes = await deps.pool.query<ProductRow>(
        "SELECT * FROM commerce.products WHERE id = $1 LIMIT 1",
        [req.params.productId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
      }

      assertTypedConfirmation(extractTypedConfirmationToken(req), existing.sku_base_code);
      const ipSummary = summarizeIp(req.ip);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const upd = await client.query<ProductRow>(
          `UPDATE commerce.products
           SET archived_at = COALESCE(archived_at, NOW()),
               deleted_at = COALESCE(deleted_at, NOW()),
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [existing.id]
        );
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PRODUCT_ARCHIVED",
          targetType: "product",
          targetId: existing.sku_base_code,
          beforeJson: { archivedAt: existing.archived_at, deletedAt: existing.deleted_at ?? null },
          afterJson: { archivedAt: upd.rows[0]!.archived_at, deletedAt: upd.rows[0]!.deleted_at ?? null },
          ipSummary,
        });
        await emitOpsNotification(client, {
          recipientScope: "role:ops_staff",
          category: "products",
          eventType: "PRODUCT_DELETED",
          title: `Product Removed · ${existing.sku_base_code}`,
          body: `${existing.name} was archived/deleted by ${staff.full_name}.`,
          linkPath: "/admin/products",
          metadata: { productId: existing.id, skuBaseCode: existing.sku_base_code },
        });
        await client.query("COMMIT");
        return {
          archived: true,
          productId: existing.id,
          skuBaseCode: existing.sku_base_code,
          archivedAt: new Date(upd.rows[0]!.archived_at!).toISOString(),
          deletedAt: upd.rows[0]!.deleted_at ? new Date(upd.rows[0]!.deleted_at).toISOString() : null,
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  const handleBulkCsv = async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply,
    forcedMode?: "dry_run" | "commit"
  ) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const parsedBody = parseOrThrow(BulkCsvBodySchema, req.body, "Invalid product payload", true);
    const isDryRun = forcedMode ? forcedMode === "dry_run" : parsedBody.dryRun;

    if (!isDryRun) {
      assertTypedConfirmation(extractTypedConfirmationToken(req), "IMPORT-CSV");
    }

    const skusRes = await deps.pool.query<{ sku_base_code: string }>(
      "SELECT sku_base_code FROM commerce.products"
    );
    const existingSkus = new Set(skusRes.rows.map((r) => r.sku_base_code.toUpperCase()));
    const validation = validateBulkCsvRows(parsedBody.csvText, existingSkus);

    if (isDryRun) {
      return {
        dryRun: true,
        canCommit: validation.canCommit,
        validRows: validation.validRows,
        errors: validation.errors,
      };
    }

    if (!validation.canCommit) {
      throw new AppError(
        422,
        "CSV_VALIDATION_FAILED",
        `CSV contains ${validation.errors.length} validation error(s)`,
        { errors: validation.errors }
      );
    }

    const ipSummary = summarizeIp(req.ip);
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");

      const createdProducts = [];
      for (const row of validation.validRows) {
        const productId = `prd_${generateNonSequentialId(18)}`;
        const publicIds = generatePublicProductIdPair();
        const prodIns = await client.query<ProductRow>(
          `INSERT INTO commerce.products (
             id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
             brand_origin, gender, description, weight_grams, images_json
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,950,$11::jsonb)
           RETURNING *`,
          [
            productId,
            publicIds.idA,
            publicIds.idB,
            slugify(row.name),
            row.skuBaseCode,
            row.name,
            row.brand,
            row.brandOrigin,
            row.gender,
            `${row.brand} ${row.name} imported via verified Bulk CSV batch.`,
            JSON.stringify(["/shoes-catalog/nike-air-force-1-low/01-hero.webp"]),
          ]
        );

        const sizes = deriveSizes(row.sizeEu);
        const varIns = await client.query<VariantRow>(
          `INSERT INTO commerce.product_variants (
             id, product_id, colorway, size_eu, size_us, size_uk, size_cm,
             price_idr, stock_available, stock_reserved, low_stock_threshold
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10)
           RETURNING *`,
          [
            `var_${generateNonSequentialId(18)}`,
            productId,
            row.colorway,
            row.sizeEu,
            sizes.sizeUs,
            sizes.sizeUk,
            sizes.sizeCm,
            row.priceIdr,
            row.stockAvailable,
            row.lowStockThreshold,
          ]
        );

        if (row.stockAvailable <= row.lowStockThreshold) {
          await client.query(
            `INSERT INTO commerce.notifications (
               id, recipient_type, recipient_id, event_type, title, body, link_path
             ) VALUES ($1,'staff','role:ops_staff','LOW_STOCK_ALERT',$2,$3,'/admin/products?stockStatus=low')`,
            [
              `ntf_${generateNonSequentialId(18)}`,
              `Low Stock: ${row.skuBaseCode} EU ${row.sizeEu}`,
              `${row.name} (${row.colorway} EU ${row.sizeEu}) imported with ${row.stockAvailable} pair(s).`,
            ]
          );
        }

        createdProducts.push(formatProductWithVariants(prodIns.rows[0]!, [varIns.rows[0]!]));
      }

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "CSV_IMPORT_COMMITTED",
        targetType: "product_csv",
        targetId: `IMPORT-CSV:${createdProducts.length}`,
        beforeJson: { importedCount: 0 },
        afterJson: {
          importedCount: createdProducts.length,
          skus: createdProducts.map((p) => p.skuBaseCode),
        },
        ipSummary,
      });

      await client.query("COMMIT");
      return reply.status(201).send({
        dryRun: false,
        importedCount: createdProducts.length,
        products: createdProducts,
      });
    } catch (err) {
      await client.query("ROLLBACK");
      throw mapProductPgUniqueError(err) ?? err;
    } finally {
      client.release();
    }
  };

  app.post("/api/ops/products/bulk-csv", (req, reply) => handleBulkCsv(req, reply));
  app.post("/api/ops/products/bulk-csv/dry-run", (req, reply) =>
    handleBulkCsv(req, reply, "dry_run")
  );
  app.post("/api/ops/products/bulk-csv/commit", (req, reply) =>
    handleBulkCsv(req, reply, "commit")
  );

  // Option 1B Product image upload (JPG/PNG/WebP -> EXIF-stripped .webp)
  // bodyLimit 9 MB accommodates a 5 MB binary PNG after +33% base64 JSON encoding; decoded bytes remain capped at 5 MB.
  app.post(
    "/api/ops/products/image",
    { bodyLimit: 9 * 1024 * 1024 },
    async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    if (!deps.storage) {
      throw new AppError(500, "STORAGE_UNAVAILABLE", "Storage adapter not configured");
    }
    const body = parseOrThrow(ProductImageUploadBodySchema, req.body);
    const dataUrlMime = /^data:([^;]+);base64,/i.exec(body.dataBase64.trim())?.[1]?.trim().toLowerCase();
    const cleanBase64 = body.dataBase64.replace(/^data:[^;]+;base64,/i, "");
    const buffer = Buffer.from(cleanBase64, "base64");
    const saved = await saveProductImageWebp(deps.storage, {
      buffer,
      originalFilename: body.filename,
      declaredMimeType: body.mimeType ?? dataUrlMime,
    });
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PRODUCT_IMAGE_UPLOADED",
      targetType: "product_image",
      targetId: saved.filename,
      beforeJson: null,
      afterJson: { width: saved.width, height: saved.height, sizeBytes: saved.sizeBytes },
      ipSummary: summarizeIp(req.ip),
    });
    return reply.status(201).send({
      url: `/api/ops/products/images/${saved.filename}`,
      publicUrl: `/api/store/products/images/${saved.filename}`,
      filename: saved.filename,
      width: saved.width,
      height: saved.height,
      sizeBytes: saved.sizeBytes,
    });
  });

  app.get<{ Params: { filename: string } }>(
    "/api/ops/products/images/:filename",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      if (!deps.storage || !/^[0-9a-f-]{36}\.webp$/i.test(req.params.filename)) {
        throw new AppError(404, "IMAGE_NOT_FOUND", "Product image not found");
      }
      const bytes = await readPrivateWebp(deps.storage, `products/${req.params.filename}`);
      return reply
        .header("Content-Type", "image/webp")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=300")
        .send(bytes);
    }
  );

  // =========================================================
  // CATALOG ATTRIBUTES / TAXONOMY (v1.8.0 FR-180-11 — 4A RBAC)
  // =========================================================
  app.get("/api/ops/catalog-attributes", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const kindParam = (req.query as { kind?: string } | undefined)?.kind;
    const params: unknown[] = [];
    const where: string[] = [];
    if (kindParam && CatalogAttributeKindSchema.safeParse(kindParam).success) {
      params.push(kindParam);
      where.push(`kind = $${params.length}`);
    }
    const res = await deps.pool.query<{
      id: string;
      kind: string;
      code: string;
      label: string;
      numeric_value: number | null;
      is_active: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, kind, code, label, numeric_value, is_active, created_at, updated_at
       FROM commerce.catalog_attributes
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY kind ASC, COALESCE(numeric_value, 9999) ASC, label ASC`,
      params
    );
    return {
      attributes: res.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        code: r.code,
        label: r.label,
        numericValue: r.numeric_value,
        isActive: r.is_active,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
    };
  });

  app.post("/api/ops/catalog-attributes", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const body = parseOrThrow(CreateCatalogAttributeSchema, req.body, "Invalid attribute payload", true);
    const rawProvided = (body.code ?? "").trim();
    const baseCode = rawProvided
      ? rawProvided
          .toUpperCase()
          .replace(/[^A-Z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || generateAttributeCode(body.kind, body.label, body.numericValue)
      : generateAttributeCode(body.kind, body.label, body.numericValue);

    let row:
      | {
          id: string;
          kind: string;
          code: string;
          label: string;
          numeric_value: number | null;
          is_active: boolean;
          created_at: Date;
          updated_at: Date;
        }
      | undefined;

    for (let attempt = 0; attempt < 50; attempt++) {
      const candidate =
        attempt === 0
          ? baseCode
          : attempt < 40
            ? `${baseCode.slice(0, 44)}-${attempt + 1}`
            : `${baseCode.slice(0, 40)}-${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;

      const dup = await deps.pool.query<{ id: string }>(
        "SELECT id FROM commerce.catalog_attributes WHERE kind = $1 AND LOWER(code) = LOWER($2) LIMIT 1",
        [body.kind, candidate]
      );
      if (dup.rows[0]) continue;

      const id = `cat_${generateNonSequentialId(16)}`;
      try {
        const ins = await deps.pool.query<{
          id: string;
          kind: string;
          code: string;
          label: string;
          numeric_value: number | null;
          is_active: boolean;
          created_at: Date;
          updated_at: Date;
        }>(
          `INSERT INTO commerce.catalog_attributes (id, kind, code, label, numeric_value, is_active)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, kind, code, label, numeric_value, is_active, created_at, updated_at`,
          [id, body.kind, candidate, body.label, body.numericValue ?? null, body.isActive]
        );
        row = ins.rows[0];
        break;
      } catch (err) {
        const pgCode = (err as { code?: string }).code;
        if (pgCode === "23505") continue;
        throw err;
      }
    }

    if (!row) {
      throw new AppError(
        409,
        "ATTRIBUTE_CODE_EXHAUSTED",
        "Could not generate a unique code for this attribute. Please adjust the label."
      );
    }
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CATALOG_ATTRIBUTE_CREATED",
      targetType: "catalog_attribute",
      targetId: `${row.kind}:${row.code}`,
      beforeJson: null,
      afterJson: { label: row.label, numericValue: row.numeric_value, isActive: row.is_active },
      ipSummary: summarizeIp(req.ip),
    });
    return reply.status(201).send({
      attribute: {
        id: row.id,
        kind: row.kind,
        code: row.code,
        label: row.label,
        numericValue: row.numeric_value,
        isActive: row.is_active,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      },
    });
  });

  app.patch<{ Params: { id: string } }>("/api/ops/catalog-attributes/:id", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const body = parseOrThrow(UpdateCatalogAttributeSchema, req.body, "Invalid attribute payload", true);
    const cur = await deps.pool.query<{
      id: string;
      kind: string;
      code: string;
      label: string;
      numeric_value: number | null;
      is_active: boolean;
    }>("SELECT * FROM commerce.catalog_attributes WHERE id = $1 LIMIT 1", [req.params.id]);
    const existing = cur.rows[0];
    if (!existing) {
      throw new AppError(404, "ATTRIBUTE_NOT_FOUND", "Catalog attribute not found");
    }
    const upd = await deps.pool.query<{
      id: string;
      kind: string;
      code: string;
      label: string;
      numeric_value: number | null;
      is_active: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `UPDATE commerce.catalog_attributes
       SET label = $2,
           numeric_value = $3,
           is_active = $4,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, kind, code, label, numeric_value, is_active, created_at, updated_at`,
      [
        existing.id,
        body.label ?? existing.label,
        body.numericValue !== undefined ? body.numericValue : existing.numeric_value,
        body.isActive !== undefined ? body.isActive : existing.is_active,
      ]
    );
    const row = upd.rows[0]!;
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CATALOG_ATTRIBUTE_UPDATED",
      targetType: "catalog_attribute",
      targetId: `${row.kind}:${row.code}`,
      beforeJson: { label: existing.label, numericValue: existing.numeric_value, isActive: existing.is_active },
      afterJson: { label: row.label, numericValue: row.numeric_value, isActive: row.is_active },
      ipSummary: summarizeIp(req.ip),
    });
    return {
      attribute: {
        id: row.id,
        kind: row.kind,
        code: row.code,
        label: row.label,
        numericValue: row.numeric_value,
        isActive: row.is_active,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      },
    };
  });

  app.delete<{ Params: { id: string } }>("/api/ops/catalog-attributes/:id", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const cur = await deps.pool.query<{ id: string; kind: string; code: string; is_active: boolean }>(
      "SELECT id, kind, code, is_active FROM commerce.catalog_attributes WHERE id = $1 LIMIT 1",
      [req.params.id]
    );
    const existing = cur.rows[0];
    if (!existing) {
      throw new AppError(404, "ATTRIBUTE_NOT_FOUND", "Catalog attribute not found");
    }
    await deps.pool.query(
      "UPDATE commerce.catalog_attributes SET is_active = FALSE, updated_at = NOW() WHERE id = $1",
      [existing.id]
    );
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CATALOG_ATTRIBUTE_DEACTIVATED",
      targetType: "catalog_attribute",
      targetId: `${existing.kind}:${existing.code}`,
      beforeJson: { isActive: existing.is_active },
      afterJson: { isActive: false },
      ipSummary: summarizeIp(req.ip),
    });
    return { deactivated: true, id: existing.id };
  });
}
