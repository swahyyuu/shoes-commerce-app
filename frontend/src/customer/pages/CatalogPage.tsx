import { LayoutGrid, List, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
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

const EU_SIZES = [36, 38, 39, 40, 41, 42, 43, 44];
const PRICE_SLIDER_MIN = 0;
const PRICE_SLIDER_MAX = 4_000_000;
const PRICE_SLIDER_STEP = 50_000;
const ALL_BRANDS_FALLBACK = Array.from(new Set(SEED_PRODUCTS.map((p) => p.brand))).sort();

export function CatalogPage({ wishlist, onToggleWishlist }: CatalogPageProps) {
  const { liveMode, products: ctxProducts } = useCustomer();
  const [params, setParams] = useSearchParams();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [liveItems, setLiveItems] = useState<Product[]>([]);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const q = params.get("q") ?? "";
  const origin = params.get("origin") ?? "";
  const gender = params.get("gender") ?? "";
  const activityCategory = params.get("activityCategory") ?? "";
  const brand = params.get("brand") ?? "";
  const sizeEu = params.get("sizeEu") ?? "";
  const priceMin = params.get("priceMin") ?? "";
  const priceMax = params.get("priceMax") ?? "";
  const minRating = params.get("minRating") ?? "";
  const onSaleOnly = params.get("onSaleOnly") === "true";
  const inStockOnly = params.get("inStockOnly") === "true";
  const sort = params.get("sort") ?? "newest";

  const [sliderMin, setSliderMin] = useState<number>(() => {
    const parsed = Number(priceMin);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, PRICE_SLIDER_MAX) : PRICE_SLIDER_MIN;
  });
  const [sliderMax, setSliderMax] = useState<number>(() => {
    const parsed = Number(priceMax);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, PRICE_SLIDER_MAX) : PRICE_SLIDER_MAX;
  });
  const priceDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    const parsedMin = priceMin ? Number(priceMin) : PRICE_SLIDER_MIN;
    const parsedMax = priceMax ? Number(priceMax) : PRICE_SLIDER_MAX;
    setSliderMin(Number.isFinite(parsedMin) ? Math.max(PRICE_SLIDER_MIN, Math.min(parsedMin, PRICE_SLIDER_MAX)) : PRICE_SLIDER_MIN);
    setSliderMax(Number.isFinite(parsedMax) ? Math.max(PRICE_SLIDER_MIN, Math.min(parsedMax, PRICE_SLIDER_MAX)) : PRICE_SLIDER_MAX);
  }, [priceMin, priceMax]);

  useEffect(() => {
    return () => {
      if (priceDebounceRef.current !== null) window.clearTimeout(priceDebounceRef.current);
    };
  }, []);

  const commitPriceRange = (nextMin: number, nextMax: number) => {
    if (priceDebounceRef.current !== null) window.clearTimeout(priceDebounceRef.current);
    priceDebounceRef.current = window.setTimeout(() => {
      const next = new URLSearchParams(window.location.search);
      if (nextMin <= PRICE_SLIDER_MIN) next.delete("priceMin");
      else next.set("priceMin", String(nextMin));
      if (nextMax >= PRICE_SLIDER_MAX) next.delete("priceMax");
      else next.set("priceMax", String(nextMax));
      setParams(next, { replace: true });
    }, 160);
  };

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(window.location.search);
    if (!val) next.delete(key);
    else next.set(key, val);
    setParams(next, { replace: true });
  };

  const resetFilters = () => {
    const next = new URLSearchParams();
    if (stateMode !== "populated") next.set("state", stateMode);
    setParams(next, { replace: true });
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
  if (q) activeChips.push({ label: `Search: "${q}"`, clear: () => updateParam("q", "") });
  if (origin) activeChips.push({ label: `Origin: ${origin}`, clear: () => updateParam("origin", "") });
  if (gender) activeChips.push({ label: `Fit: ${gender}`, clear: () => updateParam("gender", "") });
  if (activityCategory) {
    const label = ACTIVITY_CATEGORY_LABELS[activityCategory as ActivityCategory] ?? activityCategory;
    activeChips.push({ label: `Category: ${label}`, clear: () => updateParam("activityCategory", "") });
  }
  if (brand) activeChips.push({ label: `Brand: ${brand}`, clear: () => updateParam("brand", "") });
  if (sizeEu) activeChips.push({ label: `EU ${sizeEu}`, clear: () => updateParam("sizeEu", "") });
  if (priceMin) activeChips.push({ label: `Min ${formatIdr(Number(priceMin) || 0)}`, clear: () => updateParam("priceMin", "") });
  if (priceMax) activeChips.push({ label: `Max ${formatIdr(Number(priceMax) || 0)}`, clear: () => updateParam("priceMax", "") });
  if (minRating) activeChips.push({ label: `${minRating}+ Stars`, clear: () => updateParam("minRating", "") });
  if (inStockOnly) activeChips.push({ label: "In Stock", clear: () => updateParam("inStockOnly", "") });
  if (onSaleOnly) activeChips.push({ label: "Flash Sale", clear: () => updateParam("onSaleOnly", "") });

  const renderFilterControls = () => (
    <div className="space-y-5">
      <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
        <h2 className="text-[14px] font-bold text-[var(--text-primary)]">Filters</h2>
        {(activeChips.length > 0 || sort !== "newest") && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
          >
            Clear All
          </button>
        )}
      </div>

      {/* Origin */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-origin" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Origin
        </label>
        <select
          id="catalog-filter-origin"
          value={origin}
          onChange={(e) => updateParam("origin", e.target.value)}
          aria-label="Filter by origin"
          className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
        >
          <option value="">All Origins</option>
          <option value="local">Local Indonesian</option>
          <option value="imported">Imported Global</option>
        </select>
      </div>

      {/* Fit (Gender) */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-gender" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Fit
        </label>
        <select
          id="catalog-filter-gender"
          value={gender}
          onChange={(e) => updateParam("gender", e.target.value)}
          aria-label="Filter by gender"
          className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
        >
          <option value="">All Fits</option>
          <option value="men">Men</option>
          <option value="women">Women</option>
          <option value="unisex">Unisex</option>
          <option value="kids">Kids</option>
        </select>
      </div>

      {/* 8 Activity / Silhouette Categories */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-activity" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Category
        </label>
        <select
          id="catalog-filter-activity"
          value={activityCategory}
          onChange={(e) => updateParam("activityCategory", e.target.value)}
          aria-label="Filter by activity category"
          className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
        >
          <option value="">All Categories</option>
          {ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
      </div>

      {/* EU Size Pills + Synced Select for Accessibility */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-size" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Size (EU)
        </label>
        <select
          id="catalog-filter-size"
          value={sizeEu}
          onChange={(e) => updateParam("sizeEu", e.target.value)}
          aria-label="Filter by EU size"
          className="sr-only"
        >
          <option value="">All EU Sizes</option>
          {EU_SIZES.map((s) => (
            <option key={s} value={String(s)}>EU {s}</option>
          ))}
        </select>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Quick EU size selector">
          {EU_SIZES.map((s) => {
            const active = sizeEu === String(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => updateParam("sizeEu", active ? "" : String(s))}
                aria-pressed={active}
                className={`h-8 rounded-[var(--radius-sm)] border font-mono-num text-[12px] font-medium transition-colors cursor-pointer ${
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

      {/* Brand */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-brand" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Brand
        </label>
        <select
          id="catalog-filter-brand"
          value={brand}
          onChange={(e) => updateParam("brand", e.target.value)}
          aria-label="Filter by brand"
          className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
        >
          <option value="">All Brands</option>
          {allBrands.map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>
      </div>

      {/* Price Range Slider + Synced Numeric Inputs */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
            Price Range (IDR)
          </span>
          <span className="font-mono-num text-[11.5px] font-medium text-[var(--text-primary)]">
            {formatIdr(sliderMin)} – {formatIdr(sliderMax)}
          </span>
        </div>
        <div className="aus-range-slider" data-testid="price-range-slider">
          <div className="aus-range-track" aria-hidden="true" />
          <div
            className="aus-range-fill"
            aria-hidden="true"
            style={{
              left: `${(Math.min(sliderMin, sliderMax) / PRICE_SLIDER_MAX) * 100}%`,
              right: `${100 - (Math.max(sliderMin, sliderMax) / PRICE_SLIDER_MAX) * 100}%`,
            }}
          />
          <input
            type="range"
            min={PRICE_SLIDER_MIN}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={sliderMin}
            onChange={(e) => {
              const clamped = Math.min(Number(e.target.value), sliderMax);
              setSliderMin(clamped);
              commitPriceRange(clamped, sliderMax);
            }}
            aria-label="Minimum price slider"
            data-testid="price-slider-min"
            className="aus-range-input"
            style={{ zIndex: sliderMin > PRICE_SLIDER_MAX - 200_000 ? 5 : 3 }}
          />
          <input
            type="range"
            min={PRICE_SLIDER_MIN}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={sliderMax}
            onChange={(e) => {
              const clamped = Math.max(Number(e.target.value), sliderMin);
              setSliderMax(clamped);
              commitPriceRange(sliderMin, clamped);
            }}
            aria-label="Maximum price slider"
            data-testid="price-slider-max"
            className="aus-range-input"
            style={{ zIndex: 4 }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={priceMin}
            onChange={(e) => {
              const raw = e.target.value;
              updateParam("priceMin", raw);
              const parsed = Number(raw);
              if (raw === "") setSliderMin(PRICE_SLIDER_MIN);
              else if (Number.isFinite(parsed)) setSliderMin(Math.max(PRICE_SLIDER_MIN, Math.min(parsed, PRICE_SLIDER_MAX)));
            }}
            placeholder="Min Rp"
            aria-label="Minimum price IDR"
            className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num text-[12px]"
          />
          <input
            type="number"
            min={0}
            max={PRICE_SLIDER_MAX}
            step={PRICE_SLIDER_STEP}
            value={priceMax}
            onChange={(e) => {
              const raw = e.target.value;
              updateParam("priceMax", raw);
              const parsed = Number(raw);
              if (raw === "") setSliderMax(PRICE_SLIDER_MAX);
              else if (Number.isFinite(parsed)) setSliderMax(Math.max(PRICE_SLIDER_MIN, Math.min(parsed, PRICE_SLIDER_MAX)));
            }}
            placeholder="Max Rp"
            aria-label="Maximum price IDR"
            className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num text-[12px]"
          />
        </div>
      </div>

      {/* Rating */}
      <div className="space-y-2">
        <label htmlFor="catalog-filter-rating" className="block text-[12px] font-bold uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          Minimum Rating
        </label>
        <select
          id="catalog-filter-rating"
          value={minRating}
          onChange={(e) => updateParam("minRating", e.target.value)}
          aria-label="Minimum rating"
          className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">Any Rating</option>
          <option value="4">4+ Stars</option>
          <option value="5">5 Stars</option>
        </select>
      </div>

      {/* Checkboxes */}
      <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(e) => updateParam("inStockOnly", e.target.checked ? "true" : "")}
          />
          In stock only
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={onSaleOnly}
            onChange={(e) => updateParam("onSaleOnly", e.target.checked ? "true" : "")}
          />
          Flash Sale only
        </label>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Editorial Breadcrumb + Title Header (02_catalog.jpeg) */}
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
          <div>
            <h1 className="font-display text-[28px] sm:text-[34px] font-extrabold tracking-[-0.025em] text-[var(--text-primary)] uppercase">
              {q ? `Results for "${q}"` : "The Sneaker Catalog"}
            </h1>
            <p className="text-[14px] text-[var(--text-secondary)] mt-1">
              Browse local craft and imported classics —{" "}
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">{filtered.length}</span>{" "}
              models found in integer Rupiah.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={q}
                onChange={(e) => updateParam("q", e.target.value)}
                placeholder="Filter brand or model..."
                aria-label="Filter brand or model"
                className="w-full sm:w-[210px] h-9 pl-9 pr-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <select
              value={sort}
              onChange={(e) => updateParam("sort", e.target.value)}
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

      {/* Main Split: Warm Cream Left Filter Sidebar + Product Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="hidden lg:block lg:col-span-3 lg:sticky lg:top-[92px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          {!mobileFilterOpen && renderFilterControls()}
        </aside>

        <div className="lg:col-span-9 space-y-4">
          {/* Quick Activity/Silhouette Category Chips (horizontal wrap, 0px mobile overflow) */}
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Activity categories"
            data-testid="activity-category-pills"
          >
            <button
              type="button"
              onClick={() => updateParam("activityCategory", "")}
              aria-pressed={!activityCategory}
              className={`h-8 px-3 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer ${
                !activityCategory
                  ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              All Categories
            </button>
            {ACTIVITY_CATEGORIES.map((c) => {
              const active = activityCategory === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => updateParam("activityCategory", active ? "" : c.value)}
                  aria-pressed={active}
                  className={`h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                    active
                      ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold"
                      : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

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
