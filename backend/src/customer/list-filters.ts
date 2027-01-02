import { z } from "zod";
import {
  ActivityCategorySchema,
  BrandOriginSchema,
  GenderSchema,
  PaymentChannelSchema,
  PaymentMethodSchema,
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
  type PaymentMethod,
} from "@aus/shared/contracts";
import { AppError } from "../common/index.js";

export function splitQueryList(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  const pieces = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    if (typeof piece !== "string" && typeof piece !== "number") continue;
    for (const part of String(piece).split(",")) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function parseBoolQuery(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "boolean") return raw;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new AppError(422, "INVALID_FILTER", "Invalid boolean filter value");
}

function parseIntQuery(
  raw: unknown,
  opts: { min?: number; max?: number; label: string }
): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    throw new AppError(422, "INVALID_FILTER", `Invalid ${opts.label} parameter`);
  }
  if (opts.min !== undefined && n < opts.min) {
    throw new AppError(422, "INVALID_FILTER", `${opts.label} must be >= ${opts.min}`);
  }
  if (opts.max !== undefined && n > opts.max) {
    throw new AppError(422, "INVALID_FILTER", `${opts.label} must be <= ${opts.max}`);
  }
  return n;
}

export interface ParsedCatalogQuery {
  q?: string;
  origins: BrandOrigin[];
  genders: Gender[];
  activityCategories: ActivityCategory[];
  brands: string[];
  sizesEu: number[];
  colorway?: string;
  priceMin?: number;
  priceMax?: number;
  minRating?: number;
  inStockOnly: boolean;
  onSaleOnly: boolean;
  sort: "newest" | "price_asc" | "price_desc" | "rating_desc";
  page: number;
  pageSize: number;
}

const CatalogSortSchema = z.enum(["newest", "price_asc", "price_desc", "rating_desc"]).default("newest");

export function parseCatalogQuery(rawQuery: Record<string, unknown>): ParsedCatalogQuery {
  const origins: BrandOrigin[] = [];
  for (const val of splitQueryList(rawQuery.origin)) {
    const parsed = BrandOriginSchema.safeParse(val);
    if (!parsed.success) {
      throw new AppError(422, "INVALID_FILTER", `Invalid origin filter: ${val}`);
    }
    origins.push(parsed.data);
  }

  const genders: Gender[] = [];
  for (const val of splitQueryList(rawQuery.gender ?? rawQuery.fit)) {
    const parsed = GenderSchema.safeParse(val);
    if (!parsed.success) {
      throw new AppError(422, "INVALID_FILTER", `Invalid gender filter: ${val}`);
    }
    genders.push(parsed.data);
  }

  const activityCategories: ActivityCategory[] = [];
  for (const val of splitQueryList(rawQuery.activityCategory ?? rawQuery.category)) {
    const parsed = ActivityCategorySchema.safeParse(val);
    if (!parsed.success) {
      throw new AppError(422, "INVALID_FILTER", `Invalid activityCategory filter: ${val}`);
    }
    activityCategories.push(parsed.data);
  }

  const brands = splitQueryList(rawQuery.brand);
  for (const b of brands) {
    if (b.length > 60) {
      throw new AppError(422, "INVALID_FILTER", "Brand filter value is too long");
    }
  }

  const sizesEu: number[] = [];
  for (const val of splitQueryList(rawQuery.sizeEu)) {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 35 || n > 48) {
      throw new AppError(422, "INVALID_FILTER", `Invalid EU size filter: ${val}`);
    }
    sizesEu.push(n);
  }

  const qRaw = typeof rawQuery.q === "string" ? rawQuery.q.trim() : undefined;
  if (qRaw && qRaw.length > 80) {
    throw new AppError(422, "INVALID_FILTER", "Search query is too long");
  }
  const colorway = typeof rawQuery.colorway === "string" ? rawQuery.colorway.trim() : undefined;
  if (colorway && colorway.length > 60) {
    throw new AppError(422, "INVALID_FILTER", "Colorway filter is too long");
  }

  const priceMin = parseIntQuery(rawQuery.priceMin, { min: 0, label: "priceMin" });
  const priceMax = parseIntQuery(rawQuery.priceMax, { min: 0, label: "priceMax" });
  if (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax) {
    throw new AppError(422, "INVALID_PRICE_RANGE", "priceMin cannot exceed priceMax");
  }
  const minRating = parseIntQuery(rawQuery.minRating, { min: 1, max: 5, label: "minRating" });
  const inStockOnly = parseBoolQuery(rawQuery.inStockOnly) ?? false;
  const onSaleOnly = parseBoolQuery(rawQuery.onSaleOnly) ?? false;

  const sortParsed = CatalogSortSchema.safeParse(rawQuery.sort ?? "newest");
  if (!sortParsed.success) {
    throw new AppError(422, "INVALID_FILTER", "Invalid sort parameter");
  }
  const page = parseIntQuery(rawQuery.page, { min: 1, label: "page" }) ?? 1;
  const pageSize = parseIntQuery(rawQuery.pageSize, { min: 1, max: 48, label: "pageSize" }) ?? 12;

  return {
    q: qRaw || undefined,
    origins,
    genders,
    activityCategories,
    brands,
    sizesEu,
    colorway: colorway || undefined,
    priceMin,
    priceMax,
    minRating,
    inStockOnly,
    onSaleOnly,
    sort: sortParsed.data,
    page,
    pageSize,
  };
}

export interface FacetProductInput {
  brandOrigin: BrandOrigin;
  gender: Gender;
  activityCategory: ActivityCategory;
  brand: string;
  ratingAvg: number;
  variants: Array<{
    sizeEu: number;
    colorway: string;
    priceIdr: number;
    salePriceIdr: number | null;
    stockAvailable: number;
  }>;
}

export interface CatalogFacetCounts {
  origin: Record<string, number>;
  gender: Record<string, number>;
  activityCategory: Record<string, number>;
  brand: Record<string, number>;
  sizeEu: Record<string, number>;
  minRating: Record<string, number>;
  inStockOnly: number;
  onSaleOnly: number;
}

function normalizeBrandKey(b: string): string {
  return b.trim().toLowerCase().replace(/\s+/g, "-");
}

function matchesCatalogCriteria(
  p: FacetProductInput,
  q: ParsedCatalogQuery,
  omit?: "origin" | "gender" | "activityCategory" | "brand" | "sizeEu" | "minRating" | "inStockOnly" | "onSaleOnly"
): boolean {
  if (omit !== "origin" && q.origins.length > 0 && !q.origins.includes(p.brandOrigin)) return false;
  if (omit !== "gender" && q.genders.length > 0 && !q.genders.includes(p.gender)) return false;
  if (
    omit !== "activityCategory" &&
    q.activityCategories.length > 0 &&
    !q.activityCategories.includes(p.activityCategory)
  ) {
    return false;
  }
  if (omit !== "brand" && q.brands.length > 0) {
    const target = normalizeBrandKey(p.brand);
    if (!q.brands.some((b) => normalizeBrandKey(b) === target)) return false;
  }
  if (omit !== "minRating" && q.minRating !== undefined && p.ratingAvg < q.minRating) return false;

  const checkStock = omit !== "inStockOnly" && q.inStockOnly;
  const checkSale = omit !== "onSaleOnly" && q.onSaleOnly;
  const checkSizes = omit !== "sizeEu" && q.sizesEu.length > 0;

  if (
    checkSizes ||
    checkStock ||
    checkSale ||
    q.colorway ||
    q.priceMin !== undefined ||
    q.priceMax !== undefined
  ) {
    const cwNeedle = q.colorway?.toLowerCase();
    const ok = p.variants.some((v) => {
      if (checkSizes && !q.sizesEu.includes(v.sizeEu)) return false;
      if (cwNeedle && !v.colorway.toLowerCase().includes(cwNeedle)) return false;
      const eff = v.salePriceIdr ?? v.priceIdr;
      if (q.priceMin !== undefined && eff < q.priceMin) return false;
      if (q.priceMax !== undefined && eff > q.priceMax) return false;
      if (checkStock && v.stockAvailable <= 0) return false;
      if (checkSale && !(v.salePriceIdr !== null && v.salePriceIdr < v.priceIdr)) return false;
      return true;
    });
    if (!ok) return false;
  }
  return true;
}

// shortcut: in-memory disjunctive catalog faceting fits <=2k active SKUs; move to Postgres GROUPING SETS if catalog exceeds 2k SKUs.
export function computeCatalogFacetsFromRows(
  rows: FacetProductInput[],
  q: ParsedCatalogQuery
): CatalogFacetCounts {
  const origin: Record<string, number> = { local: 0, imported: 0 };
  const gender: Record<string, number> = { men: 0, women: 0, unisex: 0, kids: 0 };
  const activityCategory: Record<string, number> = {};
  const brand: Record<string, number> = {};
  const sizeEu: Record<string, number> = {};
  const minRating: Record<string, number> = { "4": 0, "5": 0 };
  let inStockOnly = 0;
  let onSaleOnly = 0;

  for (const p of rows) {
    if (matchesCatalogCriteria(p, q, "origin")) {
      origin[p.brandOrigin] = (origin[p.brandOrigin] ?? 0) + 1;
    }
    if (matchesCatalogCriteria(p, q, "gender")) {
      gender[p.gender] = (gender[p.gender] ?? 0) + 1;
    }
    if (matchesCatalogCriteria(p, q, "activityCategory")) {
      activityCategory[p.activityCategory] = (activityCategory[p.activityCategory] ?? 0) + 1;
    }
    if (matchesCatalogCriteria(p, q, "brand")) {
      brand[p.brand] = (brand[p.brand] ?? 0) + 1;
    }
    if (matchesCatalogCriteria(p, q, "sizeEu")) {
      const seenSizes = new Set<number>();
      for (const v of p.variants) {
        if (q.inStockOnly && v.stockAvailable <= 0) continue;
        seenSizes.add(v.sizeEu);
      }
      for (const s of seenSizes) {
        const key = String(s);
        sizeEu[key] = (sizeEu[key] ?? 0) + 1;
      }
    }
    if (matchesCatalogCriteria(p, q, "minRating")) {
      if (p.ratingAvg >= 4) minRating["4"] = (minRating["4"] ?? 0) + 1;
      if (p.ratingAvg >= 5) minRating["5"] = (minRating["5"] ?? 0) + 1;
    }
    if (matchesCatalogCriteria(p, q, "inStockOnly") && p.variants.some((v) => v.stockAvailable > 0)) {
      inStockOnly += 1;
    }
    if (
      matchesCatalogCriteria(p, q, "onSaleOnly") &&
      p.variants.some((v) => v.salePriceIdr !== null && v.salePriceIdr < v.priceIdr)
    ) {
      onSaleOnly += 1;
    }
  }

  return { origin, gender, activityCategory, brand, sizeEu, minRating, inStockOnly, onSaleOnly };
}

export const ORDER_STATUS_FILTER_VALUES = [
  "pending_payment",
  "paid",
  "packing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
  "ongoing",
  "awaiting_payment",
  "completed",
  "succeed",
] as const;

export type OrderStatusFilterToken = (typeof ORDER_STATUS_FILTER_VALUES)[number];

const OrderStatusFilterTokenSchema = z.enum(ORDER_STATUS_FILTER_VALUES);
const OrdersBaseQuerySchema = z.object({
  tab: z
    .enum(["all", "ongoing", "awaiting_payment", "succeed", "completed", "cancelled"])
    .default("all"),
  paymentChannel: PaymentChannelSchema.optional(),
  dateRange: z.enum(["all", "30d", "6m", "1y"]).default("all"),
  q: z.string().trim().max(80).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

export function parseOrdersListQuery(rawQuery: Record<string, unknown>) {
  const base = OrdersBaseQuerySchema.safeParse(rawQuery);
  if (!base.success) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      base.error.issues[0]?.message ?? "Invalid order query parameters"
    );
  }

  const statuses: OrderStatusFilterToken[] = [];
  for (const val of splitQueryList(rawQuery.status)) {
    if (val === "all") continue;
    const parsed = OrderStatusFilterTokenSchema.safeParse(val);
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", `Invalid order status filter: ${val}`);
    }
    statuses.push(parsed.data);
  }

  const paymentMethods: PaymentMethod[] = [];
  for (const val of splitQueryList(rawQuery.paymentMethod)) {
    if (val === "all") continue;
    const parsed = PaymentMethodSchema.safeParse(val);
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", `Invalid paymentMethod filter: ${val}`);
    }
    paymentMethods.push(parsed.data);
  }

  return {
    ...base.data,
    statuses,
    paymentMethods,
  };
}

export function matchesOrderStatusToken(
  status: string,
  bucket: string,
  token: OrderStatusFilterToken
): boolean {
  if (token === "succeed" || token === "completed") return bucket === "completed";
  if (token === "ongoing" || token === "awaiting_payment") return bucket === token;
  if (token === "cancelled") return status === "cancelled" || bucket === "cancelled";
  return status === token;
}

const TICKET_STATUS_TOKENS = new Set(["all", "open", "in_progress", "resolved", "closed"]);

export function parseTicketsListQuery(
  rawQuery: Record<string, unknown>,
  validCategories: ReadonlySet<string>
): {
  statuses: Array<"open" | "in_progress" | "resolved" | "closed">;
  categories: string[];
  page: number;
  pageSize: number;
} {
  const statuses: Array<"open" | "in_progress" | "resolved" | "closed"> = [];
  for (const val of splitQueryList(rawQuery.status)) {
    if (!TICKET_STATUS_TOKENS.has(val)) {
      throw new AppError(422, "VALIDATION_ERROR", `Invalid ticket status filter: ${val}`);
    }
    if (val !== "all") {
      statuses.push(val as "open" | "in_progress" | "resolved" | "closed");
    }
  }

  const categories: string[] = [];
  for (const val of splitQueryList(rawQuery.category)) {
    if (val === "all") continue;
    if (!validCategories.has(val)) {
      throw new AppError(422, "VALIDATION_ERROR", `Invalid ticket category filter: ${val}`);
    }
    categories.push(val);
  }

  const rawPage = rawQuery.page;
  const parsedPage =
    rawPage !== undefined && rawPage !== null && /^\d+$/.test(String(rawPage).trim())
      ? Number(String(rawPage).trim())
      : 1;
  const page = Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const rawPageSize = rawQuery.pageSize;
  const parsedSize =
    rawPageSize !== undefined && rawPageSize !== null && /^\d+$/.test(String(rawPageSize).trim())
      ? Number(String(rawPageSize).trim())
      : 10;
  const pageSize = Math.min(50, Math.max(1, Number.isInteger(parsedSize) ? parsedSize : 10));

  return { statuses, categories, page, pageSize };
}
