import { LayoutGrid, List, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_CATEGORY_LABELS,
  type ActivityCategory,
} from "@aus/shared/contracts/common";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  ProductCardSkeleton,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { buildProductPath, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import { filterCatalogProducts } from "../data/catalogHelpers";
import { SEED_PRODUCTS } from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";
import { ProductCard } from "../components/ProductCard";

interface CatalogPageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

interface DraftFilters {
  origin: string;
  gender: string;
  activityCategory: string;
  brand: string;
  sizeEu: string;
  priceMin: string;
  priceMax: string;
  minRating: string;
  inStockOnly: boolean;
  onSaleOnly: boolean;
}

const EU_SIZES = [36, 38, 39, 40, 41, 42, 43, 44];
const PRICE_SLIDER_MIN = 0;
const PRICE_SLIDER_MAX = 4_000_000;
const PRICE_SLIDER_STEP = 50_000;
const ALL_BRANDS_FALLBACK = Array.from(new Set(SEED_PRODUCTS.map((p) => p.brand))).sort();

function scrollPageToTop(): void {
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
}

function readFiltersFromParams(params: URLSearchParams): DraftFilters {
  return {
    origin: params.get("origin") ?? "",
    gender: params.get("gender") ?? params.get("fit") ?? "",
    activityCategory:
      params.get("activityCategory") ?? params.get("category") ?? "",
    brand: params.get("brand") ?? "",
    sizeEu: params.get("sizeEu") ?? "",
    priceMin: params.get("priceMin") ?? "",
    priceMax: params.get("priceMax") ?? "",
    minRating: params.get("minRating") ?? "",
    inStockOnly: params.get("inStockOnly") === "true",
    onSaleOnly: params.get("onSaleOnly") === "true",
  };
}

function clampPrice(raw: string, fallback: number): number {
  if (raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(PRICE_SLIDER_MIN, Math.min(parsed, PRICE_SLIDER_MAX));
}

function filtersEqual(a: DraftFilters, b: DraftFilters): boolean {
  return (
    a.origin === b.origin &&
    a.gender === b.gender &&
    a.activityCategory === b.activityCategory &&
    a.brand === b.brand &&
    a.sizeEu === b.sizeEu &&
    a.priceMin === b.priceMin &&
    a.priceMax === b.priceMax &&
    a.minRating === b.minRating &&
    a.inStockOnly === b.inStockOnly &&
    a.onSaleOnly === b.onSaleOnly
  );
}

export function CatalogPage({ wishlist, onToggleWishlist }: CatalogPageProps) {
  const { liveMode, products: ctxProducts } = useCustomer();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [liveItems, setLiveItems] = useState<Product[]>([]);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // v1.4.0 W1 (#1): Force instant scroll-to-top when entering /catalog (e.g. from Home
  // "Shop by Category" cards) or clicking category links from the mega menu.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname, (location.state as { scrollTop?: boolean } | null)?.scrollTop]);

  const q = params.get("q") ?? "";
  const sort = params.get("sort") ?? "newest";
  const applied = useMemo(
    () => readFiltersFromParams(params),
    [params.toString()]
  );
  const {
    origin,
    gender,
    activityCategory,
    brand,
    sizeEu,
    priceMin,
    priceMax,
    minRating,
    inStockOnly,
    onSaleOnly,
  } = applied;

  // Draft sidebar filters staged until explicit "Apply Filters" click (#12, 3B)
  const [draft, setDraft] = useState<DraftFilters>(applied);

  useEffect(() => {
    setDraft(applied);
  }, [applied]);

  const draftMinNum = clampPrice(draft.priceMin, PRICE_SLIDER_MIN);
  const draftMaxNum = clampPrice(draft.priceMax, PRICE_SLIDER_MAX);
  const isDirty = !filtersEqual(draft, applied);

  const updateImmediateParam = (key: string, val: string) => {
    const next = new URLSearchParams(window.location.search);
    if (!val) next.delete(key);
    else next.set(key, val);
    setParams(next, { replace: true });
  };

  const clearSingleAppliedFilter = (
    keys: string[],
    patch: Partial<DraftFilters>
  ) => {
    const next = new URLSearchParams(window.location.search);
    for (const k of keys) next.delete(k);
    setDraft((prev) => ({ ...prev, ...patch }));
    setParams(next, { replace: true });
  };

  const applyDraftFilters = () => {
    const next = new URLSearchParams(window.location.search);
    // Normalize aliases (fit -> gender, category -> activityCategory)
    next.delete("fit");
    next.delete("category");

    const setOrDel = (key: string, val: string) => {
      if (!val) next.delete(key);
      else next.set(key, val);
    };

    setOrDel("origin", draft.origin);
    setOrDel("gender", draft.gender);
    setOrDel("activityCategory", draft.activityCategory);
    setOrDel("brand", draft.brand);
    setOrDel("sizeEu", draft.sizeEu);
    setOrDel("priceMin", draft.priceMin);
    setOrDel("priceMax", draft.priceMax);
    setOrDel("minRating", draft.minRating);
    setOrDel("inStockOnly", draft.inStockOnly ? "true" : "");
    setOrDel("onSaleOnly", draft.onSaleOnly ? "true" : "");

    setMobileFilterOpen(false);
    setParams(next, { replace: true });
    scrollPageToTop();
  };

  const resetFilters = () => {
    const empty: DraftFilters = {
      origin: "",
      gender: "",
      activityCategory: "",
      brand: "",
      sizeEu: "",
      priceMin: "",
      priceMax: "",
      minRating: "",
      inStockOnly: false,
      onSaleOnly: false,
    };
    setDraft(empty);
    const next = new URLSearchParams();
    if (stateMode !== "populated") next.set("state", stateMode);
    setMobileFilterOpen(false);
    setParams(next, { replace: true });
    scrollPageToTop();
  };

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveLoading(true);
    setLiveError(null);
    customerLiveApi
      .getCatalog({
        q,
        origin,
        gender,
        activityCategory,
        brand,
        sizeEu,
        priceMin,
        priceMax,
        minRating,
        inStockOnly: inStockOnly ? "true" : undefined,
        onSaleOnly: onSaleOnly ? "true" : undefined,
        sort,
        pageSize: 48,
      })
      .then((res) => {
        if (active) setLiveItems(res.items);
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
  }, [liveMode, q, origin, gender, activityCategory, brand, sizeEu, priceMin, priceMax, minRating, inStockOnly, onSaleOnly, sort]);

  const allBrands = useMemo(() => {
    const src = liveMode ? liveItems : ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS;
    const set = new Set<string>(ALL_BRANDS_FALLBACK);
    for (const p of src) set.add(p.brand);
    return Array.from(set).sort();
  }, [liveMode, liveItems, ctxProducts]);

  const { items: filtered, validationErrors } = useMemo(() => {
    if (liveMode) {
      return { items: liveItems, validationErrors: [] as string[] };
    }
    return filterCatalogProducts(ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS, {
      q,
      origin,
      gender,
      activityCategory,
      brand,
      sizeEu,
      priceMin,
      priceMax,
      minRating,
      inStockOnly,
      onSaleOnly,
      sort,
    });
  }, [liveMode, liveItems, ctxProducts, q, origin, gender, activityCategory, brand, sizeEu, priceMin, priceMax, minRating, inStockOnly, onSaleOnly, sort]);

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (q) activeChips.push({ label: `Search: "${q}"`, clear: () => updateImmediateParam("q", "") });
  if (origin) activeChips.push({ label: `Origin: ${origin}`, clear: () => clearSingleAppliedFilter(["origin"], { origin: "" }) });
  if (gender) activeChips.push({ label: `Fit: ${gender}`, clear: () => clearSingleAppliedFilter(["gender", "fit"], { gender: "" }) });
  if (activityCategory) {
    const label = ACTIVITY_CATEGORY_LABELS[activityCategory as ActivityCategory] ?? activityCategory;
    activeChips.push({ label: `Category: ${label}`, clear: () => clearSingleAppliedFilter(["activityCategory", "category"], { activityCategory: "" }) });
  }
  if (brand) activeChips.push({ label: `Brand: ${brand}`, clear: () => clearSingleAppliedFilter(["brand"], { brand: "" }) });
  if (sizeEu) activeChips.push({ label: `EU ${sizeEu}`, clear: () => clearSingleAppliedFilter(["sizeEu"], { sizeEu: "" }) });
  if (priceMin) activeChips.push({ label: `Min ${formatIdr(Number(priceMin) || 0)}`, clear: () => clearSingleAppliedFilter(["priceMin"], { priceMin: "" }) });
  if (priceMax) activeChips.push({ label: `Max ${formatIdr(Number(priceMax) || 0)}`, clear: () => clearSingleAppliedFilter(["priceMax"], { priceMax: "" }) });
  if (minRating) activeChips.push({ label: `${minRating}+ Stars`, clear: () => clearSingleAppliedFilter(["minRating"], { minRating: "" }) });
  if (inStockOnly) activeChips.push({ label: "In Stock", clear: () => clearSingleAppliedFilter(["inStockOnly"], { inStockOnly: false }) });
  if (onSaleOnly) activeChips.push({ label: "Flash Sale", clear: () => clearSingleAppliedFilter(["onSaleOnly"], { onSaleOnly: false }) });

  const renderFilterControls = () => (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
        <h2 className="text-[13px] font-bold text-[var(--text-primary)]">Filters</h2>
        {(activeChips.length > 0 || isDirty || sort !== "newest") && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-[11.5px] font-semibold brand-link hover:underline cursor-pointer"
          >
            Clear All
          </button>
        )}
      </div>

      {/* Origin + Fit (compact 2-col row) */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label htmlFor="catalog-filter-origin" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Origin
          </label>
          <select
            id="catalog-filter-origin"
            value={draft.origin}
            onChange={(e) => setDraft((prev) => ({ ...prev, origin: e.target.value }))}
            aria-label="Filter by origin"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)]"
          >
            <option value="">All Origins</option>
            <option value="local">Local Indonesian</option>
            <option value="imported">Imported Global</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="catalog-filter-gender" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Fit
          </label>
          <select
            id="catalog-filter-gender"
            value={draft.gender}
            onChange={(e) => setDraft((prev) => ({ ...prev, gender: e.target.value }))}
            aria-label="Filter by gender"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)]"
          >
            <option value="">All Fits</option>
            <option value="men">Men</option>
            <option value="women">Women</option>
            <option value="unisex">Unisex</option>
            <option value="kids">Kids</option>
          </select>
        </div>
      </div>

      {/* 8 Activity / Silhouette Categories */}
      <div className="space-y-1">
        <label htmlFor="catalog-filter-activity" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
          Category
        </label>
        <select
          id="catalog-filter-activity"
          value={draft.activityCategory}
          onChange={(e) => setDraft((prev) => ({ ...prev, activityCategory: e.target.value }))}
          aria-label="Filter by activity category"
          className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)]"
        >
          <option value="">All Categories</option>
          {ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
      </div>

      {/* EU Size Pills + Synced Select for Accessibility */}
      <div className="space-y-1">
        <label htmlFor="catalog-filter-size" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
          Size (EU)
        </label>
        <select
          id="catalog-filter-size"
          value={draft.sizeEu}
          onChange={(e) => setDraft((prev) => ({ ...prev, sizeEu: e.target.value }))}
          aria-label="Filter by EU size"
          className="sr-only"
        >
          <option value="">All EU Sizes</option>
          {EU_SIZES.map((s) => (
            <option key={s} value={String(s)}>EU {s}</option>
          ))}
        </select>
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Quick EU size selector">
          {EU_SIZES.map((s) => {
            const active = draft.sizeEu === String(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, sizeEu: active ? "" : String(s) }))}
                aria-pressed={active}
                className={`h-7 rounded-[var(--radius-sm)] border font-mono-num text-[11.5px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-bold"
                    : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-peach)]"
                }`}
              >
                {s}
              </button>
            );
          })}
        </div>
      </div>

      {/* Brand + Rating (compact 2-col row) */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label htmlFor="catalog-filter-brand" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Brand
          </label>
          <select
            id="catalog-filter-brand"
            value={draft.brand}
            onChange={(e) => setDraft((prev) => ({ ...prev, brand: e.target.value }))}
            aria-label="Filter by brand"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)]"
          >
            <option value="">All Brands</option>
            {allBrands.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="catalog-filter-rating" className="block text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Rating
          </label>
          <select
            id="catalog-filter-rating"
            value={draft.minRating}
            onChange={(e) => setDraft((prev) => ({ ...prev, minRating: e.target.value }))}
            aria-label="Minimum rating"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]"
          >
            <option value="">Any Rating</option>
            <option value="4">4+ Stars</option>
            <option value="5">5 Stars</option>
          </select>
        </div>
      </div>

      {/* Price Range Slider + Synced Numeric Inputs */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Price (IDR)
          </span>
          <span className="font-mono-num text-[10.5px] font-medium text-[var(--text-primary)] truncate">
            {formatIdr(draftMinNum)} – {formatIdr(draftMaxNum)}
          </span>
        </div>
        <div className="aus-range-slider" data-testid="price-range-slider">
          <div className="aus-range-track" aria-hidden="true" />
          <div
            className="aus-range-fill"
            aria-hidden="true"
            style={{
              left: `${(Math.min(draftMinNum, draftMaxNum) / PRICE_SLIDER_MAX) * 100}%`,
              right: `${100 - (Math.max(draftMinNum, draftMaxNum) / PRICE_SLIDER_MAX) * 100}%`,
            }}
          />
          <input
            type="range"
            min={PRICE_SLIDER_MIN}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={draftMinNum}
            onChange={(e) => {
              const clamped = Math.min(Number(e.target.value), draftMaxNum);
              setDraft((prev) => ({
                ...prev,
                priceMin: clamped <= PRICE_SLIDER_MIN ? "" : String(clamped),
              }));
            }}
            aria-label="Minimum price slider"
            data-testid="price-slider-min"
            className="aus-range-input"
            style={{ zIndex: draftMinNum > PRICE_SLIDER_MAX - 200_000 ? 5 : 3 }}
          />
          <input
            type="range"
            min={PRICE_SLIDER_MIN}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={draftMaxNum}
            onChange={(e) => {
              const clamped = Math.max(Number(e.target.value), draftMinNum);
              setDraft((prev) => ({
                ...prev,
                priceMax: clamped >= PRICE_SLIDER_MAX ? "" : String(clamped),
              }));
            }}
            aria-label="Maximum price slider"
            data-testid="price-slider-max"
            className="aus-range-input"
            style={{ zIndex: 4 }}
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="number"
            min={0}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={draft.priceMin}
            onChange={(e) => setDraft((prev) => ({ ...prev, priceMin: e.target.value }))}
            placeholder="Min Rp"
            aria-label="Minimum price IDR"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num text-[11.5px]"
          />
          <input
            type="number"
            min={0}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={draft.priceMax}
            onChange={(e) => setDraft((prev) => ({ ...prev, priceMax: e.target.value }))}
            placeholder="Max Rp"
            aria-label="Maximum price IDR"
            className="w-full h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num text-[11.5px]"
          />
        </div>
      </div>

      {/* Checkboxes (compact side-by-side) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
        <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={draft.inStockOnly}
            onChange={(e) => setDraft((prev) => ({ ...prev, inStockOnly: e.target.checked }))}
          />
          In stock only
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={draft.onSaleOnly}
            onChange={(e) => setDraft((prev) => ({ ...prev, onSaleOnly: e.target.checked }))}
          />
          Flash Sale only
        </label>
      </div>

      {/* Manual Apply Filters CTA (#12, #15, 3B — No auto-apply toggle, compact non-scrolling box #22) */}
      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
        <button
          type="button"
          onClick={applyDraftFilters}
          data-testid="catalog-apply-filters"
          className="w-full h-9 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-bold transition-colors cursor-pointer"
        >
          Apply Filters{isDirty ? " *" : ""}
        </button>
        <button
          type="button"
          onClick={resetFilters}
          className="w-full h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          Reset Filters
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Editorial Breadcrumb + Title Header (#14 — subtitle removed) */}
      <div className="space-y-2 border-b border-[var(--border-subtle)] pb-5">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <span className="text-[var(--text-secondary)]">Catalog</span>
          {gender && (
            <>
              <span>/</span>
              <span className="text-[var(--text-primary)] capitalize">{gender}</span>
            </>
          )}
        </nav>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <h1 className="font-display text-[28px] sm:text-[34px] font-extrabold tracking-[-0.025em] text-[var(--text-primary)] uppercase">
            {q ? `Results for "${q}"` : "The Sneaker Catalog"}
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={q}
                onChange={(e) => updateImmediateParam("q", e.target.value)}
                placeholder="Filter brand or model..."
                aria-label="Filter brand or model"
                className="w-full sm:w-[210px] h-9 pl-9 pr-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <select
              value={sort}
              onChange={(e) => updateImmediateParam("sort", e.target.value)}
              aria-label="Sort catalog"
              className="h-9 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] font-semibold text-[var(--text-primary)]"
            >
              <option value="newest">Sort: Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating_desc">Top Rated</option>
            </select>

            <div className="hidden sm:inline-flex rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                aria-pressed={viewMode === "grid"}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${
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
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${
                  viewMode === "list" ? "bg-[var(--bg-peach)] text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                }`}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setMobileFilterOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              Filters {activeChips.length > 0 ? `(${activeChips.length})` : ""}
            </button>
          </div>
        </div>
      </div>

      {/* Main Split: Warm Cream Left Filter Sidebar + Product Grid (#13 — top category tabs removed) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside
          data-testid="catalog-filter-sidebar"
          className="hidden lg:block lg:col-span-3 lg:sticky lg:top-[88px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
        >
          {!mobileFilterOpen && renderFilterControls()}
        </aside>

        <div className="lg:col-span-9 space-y-4">
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {activeChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={chip.clear}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--bg-peach)] border border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer hover:bg-[var(--bg-surface)]"
                >
                  {chip.label} <span aria-hidden="true">×</span>
                </button>
              ))}
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-[12px] font-semibold brand-link hover:underline ml-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset Filters
              </button>
            </div>
          )}

          {(stateMode === "validation" || validationErrors.length > 0) && (
            <ValidationSummary
              errors={
                validationErrors.length > 0
                  ? validationErrors
                  : ["Minimum price cannot exceed maximum price (Rp)."]
              }
            />
          )}

          {stateMode === "guard" ? (
            <PermissionGuardCard
              title="Catalog Preview Guard"
              message="Public browsing is open to all roles. This preview demonstrates the 403 card layout."
              actionLabel="Return to Catalog"
              onAction={() => setStateMode("populated")}
            />
          ) : stateMode === "error" || (liveMode && liveError) ? (
            <ApiErrorBanner
              title={liveError ?? "Unable to fetch sneaker catalog"}
              onRetry={() => {
                setLiveError(null);
                setStateMode("populated");
              }}
            />
          ) : stateMode === "loading" || (liveMode && liveLoading) ? (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 sm:gap-5">
              {Array.from({ length: 6 }).map((_, i) => <ProductCardSkeleton key={i} />)}
            </div>
          ) : stateMode === "empty" || filtered.length === 0 ? (
            <SneakerEmptyState
              title="No shoes match filters"
              description="Try clearing a size, brand origin, or gender facet to see more models."
              action={
                <button
                  type="button"
                  onClick={() => {
                    resetFilters();
                    setStateMode("populated");
                  }}
                  className="h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <section aria-labelledby="catalog-grid-heading">
              <h2 id="catalog-grid-heading" className="sr-only">Matching Footwear</h2>
              {viewMode === "grid" ? (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 sm:gap-5">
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
                    const minPrice = Math.min(...p.variants.map((v) => v.salePriceIdr ?? v.priceIdr));
                    return (
                      <article
                        key={p.id}
                        className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] card-caption-tint p-3.5 flex items-center gap-4 hover:border-[var(--border-strong)] transition-colors"
                      >
                        <Link to={path} className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat border border-[var(--border-subtle)] flex items-center justify-center p-2 shrink-0">
                          <img src={p.images[0]} alt={p.name} className="w-full h-full object-contain shoe-cutout-img" />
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
                          <p className="font-mono-num text-[15px] font-bold text-[var(--text-primary)]">
                            {formatIdr(minPrice)}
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
                <span>Showing 1–{filtered.length} of {filtered.length} items</span>
                <span className="font-mono">Page 1 of 1</span>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      <AnimatePresence>
        {mobileFilterOpen && (
          <>
            <motion.div
              key="cat-filt-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileFilterOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45 lg:hidden"
            />
            <motion.aside
              key="cat-filt-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Catalog Filters"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="fixed inset-y-0 left-0 z-50 w-[85vw] max-w-[320px] bg-[var(--bg-surface)] border-r border-[var(--border-strong)] p-5 overflow-y-auto lg:hidden"
            >
              <div className="flex items-center justify-between mb-4">
                <span className="text-[15px] font-bold">Filter Sneakers</span>
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(false)}
                  aria-label="Close filters"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderFilterControls()}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
