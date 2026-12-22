import {
  CatalogFilterQuerySchema,
  type Product,
} from "@aus/shared/contracts/catalog";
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
  origin?: string;
  gender?: string;
  activityCategory?: string;
  brand?: string;
  sizeEu?: string | number;
  priceMin?: string | number;
  priceMax?: string | number;
  minRating?: string | number;
  inStockOnly?: boolean | string;
  onSaleOnly?: boolean | string;
  sort?: string;
  page?: string | number;
}

export function filterCatalogProducts(
  products: Product[],
  rawInput: CatalogFilterInput
): { items: Product[]; validationErrors: string[] } {
  const cleaned: Record<string, unknown> = {};
  if (rawInput.q?.trim()) cleaned.q = rawInput.q.trim();
  if (rawInput.origin) cleaned.origin = rawInput.origin;
  if (rawInput.gender) cleaned.gender = rawInput.gender;
  if (rawInput.activityCategory) cleaned.activityCategory = rawInput.activityCategory;
  if (rawInput.brand) cleaned.brand = rawInput.brand;
  if (rawInput.sizeEu !== undefined && rawInput.sizeEu !== "")
    cleaned.sizeEu = rawInput.sizeEu;
  if (rawInput.priceMin !== undefined && rawInput.priceMin !== "")
    cleaned.priceMin = rawInput.priceMin;
  if (rawInput.priceMax !== undefined && rawInput.priceMax !== "")
    cleaned.priceMax = rawInput.priceMax;
  if (rawInput.minRating !== undefined && rawInput.minRating !== "")
    cleaned.minRating = rawInput.minRating;
  if (rawInput.inStockOnly === true || rawInput.inStockOnly === "true")
    cleaned.inStockOnly = true;
  if (rawInput.onSaleOnly === true || rawInput.onSaleOnly === "true")
    cleaned.onSaleOnly = true;
  if (rawInput.sort) cleaned.sort = rawInput.sort;
  if (rawInput.page !== undefined && rawInput.page !== "")
    cleaned.page = rawInput.page;

  const parsed = CatalogFilterQuerySchema.safeParse(cleaned);
  if (!parsed.success) {
    return {
      items: [],
      validationErrors: parsed.error.issues.map((i) => i.message),
    };
  }

  const query = parsed.data;
  const validationErrors: string[] = [];
  if (
    query.priceMin !== undefined &&
    query.priceMax !== undefined &&
    query.priceMin > query.priceMax
  ) {
    validationErrors.push("Minimum price cannot exceed maximum price (Rp).");
    return { items: [], validationErrors };
  }

  let list = products.filter((p) => {
    if (p.archivedAt) return false;
    if (query.origin && p.brandOrigin !== query.origin) return false;
    if (query.gender && p.gender !== query.gender) return false;
    if (query.activityCategory && p.activityCategory !== query.activityCategory) return false;
    if (query.brand && p.brand.toLowerCase() !== query.brand.toLowerCase())
      return false;
    if (query.minRating && p.ratingAvg < query.minRating) return false;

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
    if (query.priceMin !== undefined && minEffectivePrice < query.priceMin)
      return false;
    if (query.priceMax !== undefined && minEffectivePrice > query.priceMax)
      return false;

    if (query.sizeEu !== undefined) {
      if (
        !p.variants.some(
          (v) =>
            v.sizeEu === query.sizeEu &&
            (!query.inStockOnly || v.stockAvailable > 0)
        )
      ) {
        return false;
      }
    } else if (query.inStockOnly) {
      if (!p.variants.some((v) => v.stockAvailable > 0)) return false;
    }

    if (
      query.onSaleOnly &&
      !p.variants.some(
        (v) => Boolean(v.salePriceIdr) && v.salePriceIdr! < v.priceIdr
      )
    ) {
      return false;
    }

    return true;
  });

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

  return { items: list, validationErrors };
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
