import { LayoutGrid, List } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_CATEGORY_LABELS,
  type ActivityCategory,
} from "@aus/shared/contracts/common";
import {
  ActiveFilterChips,
  CustomerFilterPopover,
  type ActiveFilterChipItem,
  type MultiSelectFilterGroup,
} from "@common/components/CustomerFilterPopover";
import {
  ApiErrorBanner,
  ProductCardSkeleton,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { buildProductPath, formatIdr } from "@common/format";
import { getProductPriceRange } from "@aus/shared/utils/format";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import {
  computeCatalogFacets,
  filterCatalogProducts,
  parseCsvFilterValues,
  type CatalogFacets,
} from "../data/catalogHelpers";
import { SEED_PRODUCTS } from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";
import { ProductCard } from "../components/ProductCard";

interface CatalogPageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const EU_SIZES = [36, 38, 39, 40, 41, 42, 43, 44];
const ALL_BRANDS_FALLBACK = Array.from(new Set(SEED_PRODUCTS.map((p) => p.brand))).sort();

const ORIGIN_OPTIONS = [
  { value: "local", label: "Local Indonesian" },
  { value: "imported", label: "Imported Global" },
] as const;

const GENDER_OPTIONS = [
  { value: "men", label: "Men" },
  { value: "women", label: "Women" },
  { value: "unisex", label: "Unisex" },
  { value: "kids", label: "Kids" },
] as const;

const ORIGIN_LABELS: Record<string, string> = {
  local: "Local Indonesian",
  imported: "Imported Global",
};

const GENDER_LABELS: Record<string, string> = {
  men: "Men",
  women: "Women",
  unisex: "Unisex",
  kids: "Kids",
};

function scrollPageToTop(): void {
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
}

export function CatalogPage({ wishlist, onToggleWishlist }: CatalogPageProps) {
  const { liveMode, products: ctxProducts } = useCustomer();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [liveItems, setLiveItems] = useState<Product[]>([]);
  const [liveFacets, setLiveFacets] = useState<CatalogFacets | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Force instant scroll-to-top when entering /catalog
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname, (location.state as { scrollTop?: boolean } | null)?.scrollTop]);

  const q = params.get("q") ?? "";
  const sort = params.get("sort") ?? "newest";

  const selectedOrigins = useMemo(
    () => parseCsvFilterValues(params.get("origin")),
    [params]
  );
  const selectedGenders = useMemo(
    () => parseCsvFilterValues(params.get("gender") ?? params.get("fit")),
    [params]
  );
  const selectedCategories = useMemo(
    () => parseCsvFilterValues(params.get("activityCategory") ?? params.get("category")),
    [params]
  );
  const selectedBrands = useMemo(
    () => parseCsvFilterValues(params.get("brand")),
    [params]
  );
  const selectedSizes = useMemo(
    () => parseCsvFilterValues(params.get("sizeEu")),
    [params]
  );
  const minRating = params.get("minRating") ?? "";
  const inStockOnly = params.get("inStockOnly") === "true";
  const onSaleOnly = params.get("onSaleOnly") === "true";
  const priceMin = params.get("priceMin") ?? "";
  const priceMax = params.get("priceMax") ?? "";

  const [draftPriceMin, setDraftPriceMin] = useState(priceMin);
  const [draftPriceMax, setDraftPriceMax] = useState(priceMax);
  const [draftGroupsPreview, setDraftGroupsPreview] = useState<Record<string, string[]> | null>(null);

  useEffect(() => {
    setDraftPriceMin(priceMin);
    setDraftPriceMax(priceMax);
  }, [priceMin, priceMax]);

  const updateUrl = (updater: (next: URLSearchParams) => void, scrollTop = false) => {
    const next = new URLSearchParams(params);
    next.delete("fit");
    next.delete("category");
    updater(next);
    setParams(next, { replace: true });
    if (scrollTop) scrollPageToTop();
  };

  const resetFilters = () => {
    setDraftPriceMin("");
    setDraftPriceMax("");
    setDraftGroupsPreview(null);
    const next = new URLSearchParams();
    if (sort && sort !== "newest") next.set("sort", sort);
    setParams(next, { replace: true });
    scrollPageToTop();
  };

  const originParam = selectedOrigins.join(",");
  const genderParam = selectedGenders.join(",");
  const categoryParam = selectedCategories.join(",");
  const brandParam = selectedBrands.join(",");
  const sizeParam = selectedSizes.join(",");

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveLoading(true);
    setLiveError(null);
    customerLiveApi
      .getCatalog({
        q: q || undefined,
        origin: originParam || undefined,
        gender: genderParam || undefined,
        activityCategory: categoryParam || undefined,
        brand: brandParam || undefined,
        sizeEu: sizeParam || undefined,
        priceMin: priceMin || undefined,
        priceMax: priceMax || undefined,
        minRating: minRating || undefined,
        inStockOnly: inStockOnly ? "true" : undefined,
        onSaleOnly: onSaleOnly ? "true" : undefined,
        sort,
        pageSize: 48,
      })
      .then((res) => {
        if (!active) return;
        setLiveItems(res.items);
        setLiveFacets(res.facets ?? null);
      })
      .catch((err) => {
        if (active) setLiveError(err instanceof Error ? err.message : "Failed to load catalog.");
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    liveMode,
    q,
    originParam,
    genderParam,
    categoryParam,
    brandParam,
    sizeParam,
    priceMin,
    priceMax,
    minRating,
    inStockOnly,
    onSaleOnly,
    sort,
  ]);

  const mockCatalogSource = useMemo(
    () => (ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS),
    [ctxProducts]
  );

  const { items: filtered, validationErrors } = useMemo(() => {
    if (liveMode) {
      return { items: liveItems, validationErrors: [] as string[] };
    }
    return filterCatalogProducts(mockCatalogSource, {
      q,
      origin: selectedOrigins,
      gender: selectedGenders,
      activityCategory: selectedCategories,
      brand: selectedBrands,
      sizeEu: selectedSizes,
      priceMin,
      priceMax,
      minRating,
      inStockOnly,
      onSaleOnly,
      sort,
    });
  }, [
    liveMode,
    liveItems,
    mockCatalogSource,
    q,
    selectedOrigins,
    selectedGenders,
    selectedCategories,
    selectedBrands,
    selectedSizes,
    priceMin,
    priceMax,
    minRating,
    inStockOnly,
    onSaleOnly,
    sort,
  ]);

  // Live faceted counts (disjunctive) reflecting current or in-popover draft filters
  const facets: CatalogFacets = useMemo(() => {
    if (liveMode && liveFacets) return liveFacets;
    const preview = draftGroupsPreview;
    const previewAvail = preview?.availability ?? [
      ...(inStockOnly ? ["in_stock"] : []),
      ...(onSaleOnly ? ["on_sale"] : []),
    ];
    return computeCatalogFacets(liveMode ? liveItems : mockCatalogSource, {
      q,
      origin: preview ? preview.origin : selectedOrigins,
      gender: preview ? preview.gender : selectedGenders,
      activityCategory: preview ? preview.activityCategory : selectedCategories,
      brand: preview ? preview.brand : selectedBrands,
      sizeEu: preview ? preview.sizeEu : selectedSizes,
      priceMin: preview ? draftPriceMin : priceMin,
      priceMax: preview ? draftPriceMax : priceMax,
      minRating: preview ? (preview.minRating?.[0] ?? "") : minRating,
      inStockOnly: previewAvail.includes("in_stock"),
      onSaleOnly: previewAvail.includes("on_sale"),
    });
  }, [
    liveMode,
    liveFacets,
    liveItems,
    mockCatalogSource,
    draftGroupsPreview,
    q,
    selectedOrigins,
    selectedGenders,
    selectedCategories,
    selectedBrands,
    selectedSizes,
    draftPriceMin,
    draftPriceMax,
    priceMin,
    priceMax,
    minRating,
    inStockOnly,
    onSaleOnly,
  ]);

  const allBrands = useMemo(() => {
    const set = new Set<string>(ALL_BRANDS_FALLBACK);
    for (const b of Object.keys(facets.brand)) set.add(b);
    for (const p of liveMode ? liveItems : mockCatalogSource) set.add(p.brand);
    return Array.from(set).sort();
  }, [facets.brand, liveMode, liveItems, mockCatalogSource]);

  const selectedAvailability = useMemo(() => {
    const out: string[] = [];
    if (inStockOnly) out.push("in_stock");
    if (onSaleOnly) out.push("on_sale");
    return out;
  }, [inStockOnly, onSaleOnly]);

  const filterGroups = useMemo<MultiSelectFilterGroup[]>(
    () => [
      {
        key: "origin",
        label: "Brand Origin",
        optionTestIdPrefix: "catalog-opt-origin",
        desktopCols: 2,
        options: ORIGIN_OPTIONS.map((o) => ({
          value: o.value,
          label: o.label,
          count: facets.origin[o.value] ?? 0,
        })),
      },
      {
        key: "gender",
        label: "Fit",
        optionTestIdPrefix: "catalog-opt-gender",
        desktopCols: 2,
        options: GENDER_OPTIONS.map((g) => ({
          value: g.value,
          label: g.label,
          count: facets.gender[g.value] ?? 0,
        })),
      },
      {
        key: "activityCategory",
        label: "Category",
        optionTestIdPrefix: "catalog-opt-category",
        desktopCols: 3,
        options: ACTIVITY_CATEGORIES.map((c) => ({
          value: c.value,
          label: c.label,
          count: facets.activityCategory[c.value] ?? 0,
        })),
      },
      {
        key: "brand",
        label: "Brand",
        optionTestIdPrefix: "catalog-opt-brand",
        desktopCols: 3,
        options: allBrands.map((b) => ({
          value: b,
          label: b,
          count: facets.brand[b] ?? 0,
        })),
      },
      {
        key: "sizeEu",
        label: "Size (EU)",
        optionTestIdPrefix: "catalog-opt-size",
        desktopCols: 3,
        options: EU_SIZES.map((s) => ({
          value: String(s),
          label: `EU ${s}`,
          count: facets.sizeEu[String(s)] ?? 0,
        })),
      },
      {
        key: "minRating",
        label: "Rating",
        optionTestIdPrefix: "catalog-opt-rating",
        selectionMode: "single",
        desktopCols: 2,
        options: [
          { value: "4", label: "4+ Stars", count: facets.minRating["4"] ?? 0 },
          { value: "5", label: "5 Stars", count: facets.minRating["5"] ?? 0 },
        ],
      },
      {
        key: "availability",
        label: "Availability & Deals",
        optionTestIdPrefix: "catalog-opt-avail",
        desktopCols: 2,
        options: [
          { value: "in_stock", label: "In Stock Only", count: facets.inStockOnly },
          { value: "on_sale", label: "Flash Sale Only", count: facets.onSaleOnly },
        ],
      },
    ],
    [facets, allBrands]
  );

  const selectedByGroup = useMemo(
    () => ({
      origin: selectedOrigins,
      gender: selectedGenders,
      activityCategory: selectedCategories,
      brand: selectedBrands,
      sizeEu: selectedSizes,
      minRating: minRating ? [minRating] : [],
      availability: selectedAvailability,
    }),
    [
      selectedOrigins,
      selectedGenders,
      selectedCategories,
      selectedBrands,
      selectedSizes,
      minRating,
      selectedAvailability,
    ]
  );

  const priceExtraCount = (priceMin ? 1 : 0) + (priceMax ? 1 : 0);

  const removeFromMultiParam = (paramKey: string, current: string[], valueToRemove: string) => {
    const nextList = current.filter((item) => item !== valueToRemove);
    updateUrl((next) => {
      if (nextList.length === 0) next.delete(paramKey);
      else next.set(paramKey, nextList.join(","));
    });
  };

  const activeChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = [];
    if (q) {
      chips.push({
        key: `q-${q}`,
        label: `Search: "${q}"`,
        onRemove: () => updateUrl((next) => next.delete("q")),
      });
    }
    for (const o of selectedOrigins) {
      chips.push({
        key: `origin-${o}`,
        label: ORIGIN_LABELS[o] ?? o,
        onRemove: () => removeFromMultiParam("origin", selectedOrigins, o),
      });
    }
    for (const g of selectedGenders) {
      chips.push({
        key: `gender-${g}`,
        label: `Fit: ${GENDER_LABELS[g] ?? g}`,
        onRemove: () => removeFromMultiParam("gender", selectedGenders, g),
      });
    }
    for (const c of selectedCategories) {
      chips.push({
        key: `cat-${c}`,
        label: ACTIVITY_CATEGORY_LABELS[c as ActivityCategory] ?? c,
        onRemove: () => removeFromMultiParam("activityCategory", selectedCategories, c),
      });
    }
    for (const b of selectedBrands) {
      chips.push({
        key: `brand-${b}`,
        label: b,
        onRemove: () => removeFromMultiParam("brand", selectedBrands, b),
      });
    }
    for (const s of selectedSizes) {
      chips.push({
        key: `size-${s}`,
        label: `EU ${s}`,
        onRemove: () => removeFromMultiParam("sizeEu", selectedSizes, s),
      });
    }
    if (minRating) {
      chips.push({
        key: `rating-${minRating}`,
        label: `${minRating}+ Stars`,
        onRemove: () => updateUrl((next) => next.delete("minRating")),
      });
    }
    if (inStockOnly) {
      chips.push({
        key: "in_stock",
        label: "In Stock",
        onRemove: () => updateUrl((next) => next.delete("inStockOnly")),
      });
    }
    if (onSaleOnly) {
      chips.push({
        key: "on_sale",
        label: "Flash Sale",
        onRemove: () => updateUrl((next) => next.delete("onSaleOnly")),
      });
    }
    if (priceMin) {
      chips.push({
        key: "priceMin",
        label: `Min ${formatIdr(Number(priceMin) || 0)}`,
        onRemove: () => updateUrl((next) => next.delete("priceMin")),
      });
    }
    if (priceMax) {
      chips.push({
        key: "priceMax",
        label: `Max ${formatIdr(Number(priceMax) || 0)}`,
        onRemove: () => updateUrl((next) => next.delete("priceMax")),
      });
    }
    return chips;
  }, [
    q,
    selectedOrigins,
    selectedGenders,
    selectedCategories,
    selectedBrands,
    selectedSizes,
    minRating,
    inStockOnly,
    onSaleOnly,
    priceMin,
    priceMax,
  ]);

  const handleApplyGroups = (nextGroups: Record<string, string[]>) => {
    setDraftGroupsPreview(null);
    updateUrl((next) => {
      const setList = (key: string, values: string[] | undefined) => {
        if (!values || values.length === 0) next.delete(key);
        else next.set(key, values.join(","));
      };
      setList("origin", nextGroups.origin);
      setList("gender", nextGroups.gender);
      setList("activityCategory", nextGroups.activityCategory);
      setList("brand", nextGroups.brand);
      setList("sizeEu", nextGroups.sizeEu);

      const nextRating = nextGroups.minRating?.[0] ?? "";
      if (nextRating) next.set("minRating", nextRating);
      else next.delete("minRating");

      const avail = nextGroups.availability ?? [];
      if (avail.includes("in_stock")) next.set("inStockOnly", "true");
      else next.delete("inStockOnly");
      if (avail.includes("on_sale")) next.set("onSaleOnly", "true");
      else next.delete("onSaleOnly");

      if (draftPriceMin) next.set("priceMin", draftPriceMin);
      else next.delete("priceMin");
      if (draftPriceMax) next.set("priceMax", draftPriceMax);
      else next.delete("priceMax");
    }, true);
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-5">
      {/* Breadcrumb + Title + Clean Filters/Sort Toolbar (FR-add-C13: no inline search input beside Sort: Newest) */}
      <div className="space-y-3 border-b border-[var(--border-subtle)] pb-5">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <span className="text-[var(--text-secondary)]">Catalog</span>
          {selectedGenders.length === 1 && (
            <>
              <span>/</span>
              <span className="text-[var(--text-primary)] capitalize">{selectedGenders[0]}</span>
            </>
          )}
        </nav>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <h1 className="font-display text-[26px] sm:text-[34px] font-extrabold tracking-[-0.025em] text-[var(--text-primary)] uppercase">
            {q ? `Results for "${q}"` : "The Sneaker Catalog"}
          </h1>

          <div
            data-testid="catalog-toolbar"
            className="flex flex-wrap items-center gap-2"
          >
            <CustomerFilterPopover
              label="Filters"
              title="Filter Sneakers"
              testId="catalog-filter-trigger"
              groups={filterGroups}
              selectedByGroup={selectedByGroup}
              showZeroCounts
              extraActiveCount={priceExtraCount}
              onDraftGroupsChange={(draft) => setDraftGroupsPreview(draft)}
              onApplyGroups={handleApplyGroups}
              onReset={resetFilters}
              extraContent={
                <fieldset className="space-y-2 pt-2 border-t border-[var(--border-subtle)] transition-none">
                  <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Price Range (IDR)
                  </legend>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      {...numericInputProps((next) => setDraftPriceMin(next))}
                      value={draftPriceMin}
                      onChange={(e) => setDraftPriceMin(sanitizeNumericInput(e.target.value))}
                      placeholder="Min Rp"
                      aria-label="Minimum price IDR"
                      data-testid="catalog-price-min"
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px] text-[var(--text-primary)]"
                    />
                    <input
                      {...numericInputProps((next) => setDraftPriceMax(next))}
                      value={draftPriceMax}
                      onChange={(e) => setDraftPriceMax(sanitizeNumericInput(e.target.value))}
                      placeholder="Max Rp"
                      aria-label="Maximum price IDR"
                      data-testid="catalog-price-max"
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px] text-[var(--text-primary)]"
                    />
                  </div>
                </fieldset>
              }
            />

            <select
              value={sort}
              onChange={(e) =>
                updateUrl((next) => {
                  if (!e.target.value || e.target.value === "newest") next.delete("sort");
                  else next.set("sort", e.target.value);
                })
              }
              aria-label="Sort catalog"
              data-testid="catalog-sort-select"
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold text-[var(--text-primary)]"
            >
              <option value="newest">Sort: Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating_desc">Top Rated</option>
            </select>

            <div className="hidden sm:inline-flex rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                aria-pressed={viewMode === "grid"}
                className={`w-8 h-8 rounded-[var(--radius-sm)] flex items-center justify-center cursor-pointer ${
                  viewMode === "grid" ? "bg-[var(--bg-peach)] text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                aria-pressed={viewMode === "list"}
                className={`w-8 h-8 rounded-[var(--radius-sm)] flex items-center justify-center cursor-pointer ${
                  viewMode === "list" ? "bg-[var(--bg-peach)] text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                }`}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Removable Active Filter Chips + Clear All */}
      <ActiveFilterChips
        chips={activeChips}
        onClearAll={resetFilters}
        testId="catalog-active-chips"
        clearAllTestId="catalog-clear-filters"
      />

      {validationErrors.length > 0 && <ValidationSummary errors={validationErrors} />}

      {liveMode && liveError ? (
        <ApiErrorBanner title={liveError} onRetry={() => setLiveError(null)} />
      ) : liveMode && liveLoading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <ProductCardSkeleton key={i} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div data-testid="catalog-empty-state">
          <SneakerEmptyState
            title="No shoes match filters"
            description="Try clearing a size, brand origin, or category facet to see more models."
            action={
              <button
                type="button"
                data-testid="catalog-empty-clear-filters"
                onClick={resetFilters}
                className="h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
              >
                Clear filters
              </button>
            }
          />
        </div>
      ) : (
        <section aria-labelledby="catalog-grid-heading">
          <h2 id="catalog-grid-heading" className="sr-only">Matching Footwear</h2>
          {viewMode === "grid" ? (
            <div
              data-testid="catalog-product-grid"
              className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5"
            >
              {filtered.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  wishlisted={wishlist.includes(p.id)}
                  onToggleWishlist={onToggleWishlist}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((p) => {
                const path = buildProductPath(p.brandOrigin, p.seoSlug, p.publicIds.idA, p.publicIds.idB);
                const { minPriceIdr: minPrice, hasPriceRange } = getProductPriceRange(p.variants);
                return (
                  <article
                    key={p.id}
                    className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] card-caption-tint p-3.5 flex items-center gap-4 hover:border-[var(--border-strong)] transition-colors"
                  >
                    <Link
                      to={path}
                      className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat border border-[var(--border-subtle)] flex items-center justify-center p-2 shrink-0"
                    >
                      <img src={p.images[0]} alt={p.name} loading="lazy" decoding="async" className="w-full h-full object-contain shoe-cutout-img" />
                    </Link>
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                        {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"} · {p.gender}
                      </p>
                      <Link to={path}>
                        <h3 className="text-[15px] font-bold text-[var(--text-primary)] hover:text-[var(--brand-link-aa)] truncate">
                          {p.name}
                        </h3>
                      </Link>
                      <p className="text-[12px] text-[var(--text-secondary)] line-clamp-1 mt-0.5">
                        {p.description}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-1.5">
                      <p
                        data-testid="catalog-list-price"
                        className="font-mono-num text-[15px] font-bold text-[var(--text-primary)]"
                      >
                        {hasPriceRange ? `From ${formatIdr(minPrice)}` : formatIdr(minPrice)}
                      </p>
                      <Link
                        to={path}
                        className="inline-flex items-center h-8 px-3 rounded-full bg-[var(--bg-peach)] text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--brand-primary-aa)] hover:text-[var(--text-on-brand)] transition-colors"
                      >
                        View Product
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="mt-6 pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between text-[12px] text-[var(--text-muted)]">
            <span data-testid="catalog-result-count">
              Showing 1–{filtered.length} of {filtered.length} items
            </span>
            <span className="font-mono">Page 1 of 1</span>
          </div>
        </section>
      )}
    </div>
  );
}
