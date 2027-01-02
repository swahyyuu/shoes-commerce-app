import {
  type Product,
} from "@aus/shared/contracts/catalog";
import {
  ActivityCategorySchema,
  BrandOriginSchema,
  GenderSchema,
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
} from "@aus/shared/contracts/common";
import { AddressSchema } from "@aus/shared/contracts/checkout";
import { parseProductPathSlug } from "@aus/shared/utils/ids";

export const INDONESIAN_PROVINCES = [
  "DKI Jakarta",
  "Jawa Barat",
  "Jawa Tengah",
  "DI Yogyakarta",
  "Jawa Timur",
  "Banten",
  "Bali",
  "Sumatera Utara",
  "Sumatera Selatan",
  "Sulawesi Selatan",
  "Kalimantan Timur",
  "Kepulauan Riau",
] as const;

export const INDONESIA_COORDINATE_BOUNDS = {
  minLat: -11.0,
  maxLat: 6.5,
  minLng: 95.0,
  maxLng: 141.5,
} as const;

export interface IndonesiaCityPreset {
  id: string;
  label: string;
  province: string;
  city: string;
  district: string;
  postalCode: string;
  latitude: number;
  longitude: number;
}

/** Curated offline-safe Indonesia coordinate presets for Step 1 Delivery Location (#18). */
export const INDONESIA_CITY_PRESETS: IndonesiaCityPreset[] = [
  { id: "jkt-sel", label: "Jakarta Selatan — Kebayoran Baru", province: "DKI Jakarta", city: "Jakarta Selatan", district: "Kebayoran Baru", postalCode: "12190", latitude: -6.2297, longitude: 106.8091 },
  { id: "jkt-pus", label: "Jakarta Pusat — Menteng", province: "DKI Jakarta", city: "Jakarta Pusat", district: "Menteng", postalCode: "10310", latitude: -6.1944, longitude: 106.8294 },
  { id: "jkt-bar", label: "Jakarta Barat — Grogol Petamburan", province: "DKI Jakarta", city: "Jakarta Barat", district: "Grogol Petamburan", postalCode: "11470", latitude: -6.1683, longitude: 106.7889 },
  { id: "jkt-tim", label: "Jakarta Timur — Matraman", province: "DKI Jakarta", city: "Jakarta Timur", district: "Matraman", postalCode: "13120", latitude: -6.2088, longitude: 106.8639 },
  { id: "jkt-utr", label: "Jakarta Utara — Kelapa Gading", province: "DKI Jakarta", city: "Jakarta Utara", district: "Kelapa Gading", postalCode: "14240", latitude: -6.1604, longitude: 106.9041 },
  { id: "bekasi", label: "Bekasi — Bekasi Barat", province: "Jawa Barat", city: "Bekasi", district: "Bekasi Barat", postalCode: "17134", latitude: -6.2383, longitude: 106.9756 },
  { id: "depok", label: "Depok — Beji", province: "Jawa Barat", city: "Depok", district: "Beji", postalCode: "16421", latitude: -6.3728, longitude: 106.8195 },
  { id: "tangerang", label: "Tangerang — Karawaci", province: "Banten", city: "Tangerang", district: "Karawaci", postalCode: "15115", latitude: -6.1965, longitude: 106.6152 },
  { id: "tangsel", label: "Tangerang Selatan — Serpong / BSD", province: "Banten", city: "Tangerang Selatan", district: "Serpong", postalCode: "15310", latitude: -6.3018, longitude: 106.6531 },
  { id: "bogor", label: "Bogor — Bogor Tengah", province: "Jawa Barat", city: "Bogor", district: "Bogor Tengah", postalCode: "16121", latitude: -6.5971, longitude: 106.8060 },
  { id: "bandung", label: "Bandung — Coblong", province: "Jawa Barat", city: "Bandung", district: "Coblong", postalCode: "40132", latitude: -6.8851, longitude: 107.6138 },
  { id: "semarang", label: "Semarang — Semarang Tengah", province: "Jawa Tengah", city: "Semarang", district: "Semarang Tengah", postalCode: "50132", latitude: -6.9932, longitude: 110.4203 },
  { id: "yogyakarta", label: "Yogyakarta — Gondokusuman", province: "DI Yogyakarta", city: "Yogyakarta", district: "Gondokusuman", postalCode: "55221", latitude: -7.7829, longitude: 110.3756 },
  { id: "surabaya", label: "Surabaya — Gubeng", province: "Jawa Timur", city: "Surabaya", district: "Gubeng", postalCode: "60281", latitude: -7.2653, longitude: 112.7521 },
  { id: "malang", label: "Malang — Klojen", province: "Jawa Timur", city: "Malang", district: "Klojen", postalCode: "65111", latitude: -7.9797, longitude: 112.6304 },
  { id: "medan", label: "Medan — Medan Petisah", province: "Sumatera Utara", city: "Medan", district: "Medan Petisah", postalCode: "20112", latitude: 3.5952, longitude: 98.6722 },
  { id: "palembang", label: "Palembang — Ilir Timur I", province: "Sumatera Selatan", city: "Palembang", district: "Ilir Timur I", postalCode: "30126", latitude: -2.9761, longitude: 104.7754 },
  { id: "makassar", label: "Makassar — Ujung Pandang", province: "Sulawesi Selatan", city: "Makassar", district: "Ujung Pandang", postalCode: "90111", latitude: -5.1477, longitude: 119.4327 },
  { id: "denpasar", label: "Denpasar — Denpasar Selatan", province: "Bali", city: "Denpasar", district: "Denpasar Selatan", postalCode: "80227", latitude: -8.6705, longitude: 115.2126 },
  { id: "balikpapan", label: "Balikpapan — Balikpapan Selatan", province: "Kalimantan Timur", city: "Balikpapan", district: "Balikpapan Selatan", postalCode: "76114", latitude: -1.2379, longitude: 116.8529 },
];

/** Strict two-layer product URL resolution — tampered +1 IDs always return null (404). */
export function resolveProductByRouteParams(
  origin: string | undefined,
  slugWithIds: string | undefined,
  products: Product[]
): Product | null {
  if (origin !== "local" && origin !== "imported") return null;
  if (!slugWithIds) return null;
  const parsed = parseProductPathSlug(slugWithIds);
  if (!parsed) return null;
  return (
    products.find(
      (p) =>
        p.brandOrigin === origin &&
        p.seoSlug === parsed.seoSlug &&
        p.publicIds.idA === parsed.idA &&
        p.publicIds.idB === parsed.idB
    ) ?? null
  );
}

export interface CatalogFilterInput {
  q?: string;
  origin?: string | readonly string[];
  gender?: string | readonly string[];
  activityCategory?: string | readonly string[];
  brand?: string | readonly string[];
  sizeEu?: string | number | readonly (string | number)[];
  priceMin?: string | number;
  priceMax?: string | number;
  minRating?: string | number;
  inStockOnly?: boolean | string;
  onSaleOnly?: boolean | string;
  sort?: string;
  page?: string | number;
}

export interface CatalogFacets {
  origin: Record<string, number>;
  gender: Record<string, number>;
  activityCategory: Record<string, number>;
  brand: Record<string, number>;
  sizeEu: Record<string, number>;
  minRating: Record<string, number>;
  inStockOnly: number;
  onSaleOnly: number;
}

export function parseCsvFilterValues(
  raw: string | number | readonly (string | number)[] | null | undefined
): string[] {
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    for (const part of String(item).split(",")) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === "all" || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

interface ParsedFrontendCatalogFilters {
  q?: string;
  origins: BrandOrigin[];
  genders: Gender[];
  activityCategories: ActivityCategory[];
  brands: string[];
  sizesEu: number[];
  priceMin?: number;
  priceMax?: number;
  minRating?: number;
  inStockOnly: boolean;
  onSaleOnly: boolean;
  sort: "newest" | "price_asc" | "price_desc" | "rating_desc";
}

function parseFrontendCatalogFilters(rawInput: CatalogFilterInput): {
  query: ParsedFrontendCatalogFilters;
  validationErrors: string[];
} {
  const validationErrors: string[] = [];

  const origins: BrandOrigin[] = [];
  for (const val of parseCsvFilterValues(rawInput.origin)) {
    const res = BrandOriginSchema.safeParse(val);
    if (!res.success) validationErrors.push(`Invalid origin filter: ${val}`);
    else origins.push(res.data);
  }

  const genders: Gender[] = [];
  for (const val of parseCsvFilterValues(rawInput.gender)) {
    const res = GenderSchema.safeParse(val);
    if (!res.success) validationErrors.push(`Invalid gender filter: ${val}`);
    else genders.push(res.data);
  }

  const activityCategories: ActivityCategory[] = [];
  for (const val of parseCsvFilterValues(rawInput.activityCategory)) {
    const res = ActivityCategorySchema.safeParse(val);
    if (!res.success) validationErrors.push(`Invalid category filter: ${val}`);
    else activityCategories.push(res.data);
  }

  const brands = parseCsvFilterValues(rawInput.brand);

  const sizesEu: number[] = [];
  for (const val of parseCsvFilterValues(rawInput.sizeEu)) {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 35 || num > 48) {
      validationErrors.push(`Invalid EU size filter: ${val}`);
    } else {
      sizesEu.push(num);
    }
  }

  let priceMin: number | undefined;
  if (rawInput.priceMin !== undefined && rawInput.priceMin !== "") {
    const n = Number(rawInput.priceMin);
    if (!Number.isFinite(n) || n < 0) validationErrors.push("Minimum price must be 0 or greater.");
    else priceMin = Math.floor(n);
  }

  let priceMax: number | undefined;
  if (rawInput.priceMax !== undefined && rawInput.priceMax !== "") {
    const n = Number(rawInput.priceMax);
    if (!Number.isFinite(n) || n < 0) validationErrors.push("Maximum price must be 0 or greater.");
    else priceMax = Math.floor(n);
  }

  if (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax) {
    validationErrors.push("Minimum price cannot exceed maximum price (Rp).");
  }

  let minRating: number | undefined;
  if (rawInput.minRating !== undefined && rawInput.minRating !== "") {
    const n = Number(rawInput.minRating);
    if (!Number.isInteger(n) || n < 1 || n > 5) validationErrors.push("Rating must be between 1 and 5.");
    else minRating = n;
  }

  const sortRaw = rawInput.sort ?? "newest";
  const sort: ParsedFrontendCatalogFilters["sort"] =
    sortRaw === "price_asc" || sortRaw === "price_desc" || sortRaw === "rating_desc"
      ? sortRaw
      : "newest";

  return {
    query: {
      q: rawInput.q?.trim() || undefined,
      origins,
      genders,
      activityCategories,
      brands,
      sizesEu,
      priceMin,
      priceMax,
      minRating,
      inStockOnly: rawInput.inStockOnly === true || rawInput.inStockOnly === "true",
      onSaleOnly: rawInput.onSaleOnly === true || rawInput.onSaleOnly === "true",
      sort,
    },
    validationErrors,
  };
}

function normalizeBrandKey(brand: string): string {
  return brand.trim().toLowerCase().replace(/\s+/g, "-");
}

function productMatchesQuery(
  p: Product,
  query: ParsedFrontendCatalogFilters,
  omit?:
    | "origin"
    | "gender"
    | "activityCategory"
    | "brand"
    | "sizeEu"
    | "minRating"
    | "inStockOnly"
    | "onSaleOnly"
): boolean {
  if (p.archivedAt) return false;
  if (omit !== "origin" && query.origins.length > 0 && !query.origins.includes(p.brandOrigin)) {
    return false;
  }
  if (omit !== "gender" && query.genders.length > 0 && !query.genders.includes(p.gender)) {
    return false;
  }
  if (
    omit !== "activityCategory" &&
    query.activityCategories.length > 0 &&
    !query.activityCategories.includes(p.activityCategory)
  ) {
    return false;
  }
  if (omit !== "brand" && query.brands.length > 0) {
    const key = normalizeBrandKey(p.brand);
    if (!query.brands.some((b) => normalizeBrandKey(b) === key)) return false;
  }
  if (omit !== "minRating" && query.minRating !== undefined && p.ratingAvg < query.minRating) {
    return false;
  }

  if (query.q) {
    const needle = query.q.toLowerCase();
    if (
      !p.name.toLowerCase().includes(needle) &&
      !p.brand.toLowerCase().includes(needle) &&
      !p.gender.includes(needle) &&
      !p.brandOrigin.includes(needle)
    ) {
      return false;
    }
  }

  const minEffectivePrice = Math.min(
    ...p.variants.map((v) => v.salePriceIdr ?? v.priceIdr)
  );
  if (query.priceMin !== undefined && minEffectivePrice < query.priceMin) return false;
  if (query.priceMax !== undefined && minEffectivePrice > query.priceMax) return false;

  const checkStock = omit !== "inStockOnly" && query.inStockOnly;
  const checkSale = omit !== "onSaleOnly" && query.onSaleOnly;
  const checkSizes = omit !== "sizeEu" && query.sizesEu.length > 0;

  if (checkSizes) {
    if (
      !p.variants.some(
        (v) =>
          query.sizesEu.includes(v.sizeEu) &&
          (!checkStock || v.stockAvailable > 0)
      )
    ) {
      return false;
    }
  } else if (checkStock) {
    if (!p.variants.some((v) => v.stockAvailable > 0)) return false;
  }

  if (
    checkSale &&
    !p.variants.some(
      (v) => Boolean(v.salePriceIdr) && v.salePriceIdr! < v.priceIdr
    )
  ) {
    return false;
  }

  return true;
}

export function filterCatalogProducts(
  products: Product[],
  rawInput: CatalogFilterInput
): { items: Product[]; validationErrors: string[] } {
  const { query, validationErrors } = parseFrontendCatalogFilters(rawInput);
  if (validationErrors.length > 0) {
    return { items: [], validationErrors };
  }

  let list = products.filter((p) => productMatchesQuery(p, query));

  if (query.sort === "price_asc") {
    list = [...list].sort(
      (a, b) =>
        Math.min(...a.variants.map((v) => v.salePriceIdr ?? v.priceIdr)) -
        Math.min(...b.variants.map((v) => v.salePriceIdr ?? v.priceIdr))
    );
  } else if (query.sort === "price_desc") {
    list = [...list].sort(
      (a, b) =>
        Math.min(...b.variants.map((v) => v.salePriceIdr ?? v.priceIdr)) -
        Math.min(...a.variants.map((v) => v.salePriceIdr ?? v.priceIdr))
    );
  } else if (query.sort === "rating_desc") {
    list = [...list].sort((a, b) => b.ratingAvg - a.ratingAvg);
  }

  return { items: list, validationErrors: [] };
}

export function computeCatalogFacets(
  products: Product[],
  rawInput: CatalogFilterInput
): CatalogFacets {
  const { query } = parseFrontendCatalogFilters(rawInput);
  const origin: Record<string, number> = { local: 0, imported: 0 };
  const gender: Record<string, number> = { men: 0, women: 0, unisex: 0, kids: 0 };
  const activityCategory: Record<string, number> = {};
  const brand: Record<string, number> = {};
  const sizeEu: Record<string, number> = {};
  const minRating: Record<string, number> = { "4": 0, "5": 0 };
  let inStockOnly = 0;
  let onSaleOnly = 0;

  for (const p of products) {
    if (p.archivedAt) continue;
    if (productMatchesQuery(p, query, "origin")) {
      origin[p.brandOrigin] = (origin[p.brandOrigin] ?? 0) + 1;
    }
    if (productMatchesQuery(p, query, "gender")) {
      gender[p.gender] = (gender[p.gender] ?? 0) + 1;
    }
    if (productMatchesQuery(p, query, "activityCategory")) {
      activityCategory[p.activityCategory] = (activityCategory[p.activityCategory] ?? 0) + 1;
    }
    if (productMatchesQuery(p, query, "brand")) {
      brand[p.brand] = (brand[p.brand] ?? 0) + 1;
    }
    if (productMatchesQuery(p, query, "sizeEu")) {
      const seen = new Set<number>();
      for (const v of p.variants) {
        if (query.inStockOnly && v.stockAvailable <= 0) continue;
        seen.add(v.sizeEu);
      }
      for (const s of seen) {
        const k = String(s);
        sizeEu[k] = (sizeEu[k] ?? 0) + 1;
      }
    }
    if (productMatchesQuery(p, query, "minRating")) {
      if (p.ratingAvg >= 4) minRating["4"] = (minRating["4"] ?? 0) + 1;
      if (p.ratingAvg >= 5) minRating["5"] = (minRating["5"] ?? 0) + 1;
    }
    if (
      productMatchesQuery(p, query, "inStockOnly") &&
      p.variants.some((v) => v.stockAvailable > 0)
    ) {
      inStockOnly += 1;
    }
    if (
      productMatchesQuery(p, query, "onSaleOnly") &&
      p.variants.some((v) => Boolean(v.salePriceIdr) && v.salePriceIdr! < v.priceIdr)
    ) {
      onSaleOnly += 1;
    }
  }

  return { origin, gender, activityCategory, brand, sizeEu, minRating, inStockOnly, onSaleOnly };
}

export interface SearchSuggestions {
  products: Product[];
  brands: string[];
  shortcuts: Array<{ label: string; href: string }>;
}

export function getQuickSearchSuggestions(
  products: Product[],
  rawQuery: string
): SearchSuggestions {
  const q = rawQuery.trim().toLowerCase();
  const active = products.filter((p) => !p.archivedAt);
  if (q.length < 2) {
    return {
      products: active.slice(0, 4),
      brands: [],
      shortcuts: [
        { label: "Local Indonesian Brands", href: "/catalog?origin=local" },
        { label: "Flash Sale Picks", href: "/catalog?onSaleOnly=true" },
      ],
    };
  }

  const matchedProducts = active
    .filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.gender.includes(q) ||
        p.brandOrigin.includes(q)
    )
    .slice(0, 8);

  const brands = Array.from(
    new Set(
      active
        .map((p) => p.brand)
        .filter((b) => b.toLowerCase().includes(q))
    )
  ).slice(0, 3);

  const shortcuts: Array<{ label: string; href: string }> = [];
  for (const g of ["men", "women", "unisex", "kids"]) {
    if (g.includes(q)) {
      shortcuts.push({
        label: `Shop ${g.charAt(0).toUpperCase() + g.slice(1)}`,
        href: `/catalog?gender=${g}`,
      });
    }
  }
  for (const o of ["local", "imported"]) {
    if (o.includes(q)) {
      shortcuts.push({
        label: `${o === "local" ? "Local Indonesian" : "Imported Global"} Brands`,
        href: `/catalog?origin=${o}`,
      });
    }
  }

  return { products: matchedProducts, brands, shortcuts };
}

export function isWithinIndonesiaBounds(
  latitude: number,
  longitude: number
): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= INDONESIA_COORDINATE_BOUNDS.minLat &&
    latitude <= INDONESIA_COORDINATE_BOUNDS.maxLat &&
    longitude >= INDONESIA_COORDINATE_BOUNDS.minLng &&
    longitude <= INDONESIA_COORDINATE_BOUNDS.maxLng
  );
}

export function validateIndonesiaAddress(input: unknown) {
  return AddressSchema.safeParse(input);
}
