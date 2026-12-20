import { RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  ProductCardSkeleton,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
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

const EU_SIZES = [36, 38, 40, 41, 42, 43, 44];
const ALL_BRANDS = Array.from(new Set(SEED_PRODUCTS.map((p) => p.brand))).sort();

export function CatalogPage({ wishlist, onToggleWishlist }: CatalogPageProps) {
  const { liveMode, products: ctxProducts } = useCustomer();
  const [params, setParams] = useSearchParams();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [liveItems, setLiveItems] = useState<Product[]>([]);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveError, setLiveError] = useState<string | null>(null);

  const q = params.get("q") ?? "";
  const origin = params.get("origin") ?? "";
  const gender = params.get("gender") ?? "";
  const brand = params.get("brand") ?? "";
  const sizeEu = params.get("sizeEu") ?? "";
  const priceMin = params.get("priceMin") ?? "";
  const priceMax = params.get("priceMax") ?? "";
  const minRating = params.get("minRating") ?? "";
  const onSaleOnly = params.get("onSaleOnly") === "true";
  const inStockOnly = params.get("inStockOnly") === "true";
  const sort = params.get("sort") ?? "newest";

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
  }, [liveMode, q, origin, gender, brand, sizeEu, priceMin, priceMax, minRating, inStockOnly, onSaleOnly, sort]);

  const { items: filtered, validationErrors } = useMemo(() => {
    if (liveMode) {
      return { items: liveItems, validationErrors: liveError ? [] : [] };
    }
    return filterCatalogProducts(ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS, {
      q,
      origin,
      gender,
      brand,
      sizeEu,
      priceMin,
      priceMax,
      minRating,
      inStockOnly,
      onSaleOnly,
      sort,
    });
  }, [liveMode, liveItems, liveError, ctxProducts, q, origin, gender, brand, sizeEu, priceMin, priceMax, minRating, inStockOnly, onSaleOnly, sort]);

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (q) activeChips.push({ label: `Search: "${q}"`, clear: () => updateParam("q", "") });
  if (origin) activeChips.push({ label: `Origin: ${origin}`, clear: () => updateParam("origin", "") });
  if (gender) activeChips.push({ label: `Gender: ${gender}`, clear: () => updateParam("gender", "") });
  if (brand) activeChips.push({ label: `Brand: ${brand}`, clear: () => updateParam("brand", "") });
  if (sizeEu) activeChips.push({ label: `EU ${sizeEu}`, clear: () => updateParam("sizeEu", "") });
  if (priceMin) activeChips.push({ label: `Min Rp ${priceMin}`, clear: () => updateParam("priceMin", "") });
  if (priceMax) activeChips.push({ label: `Max Rp ${priceMax}`, clear: () => updateParam("priceMax", "") });
  if (minRating) activeChips.push({ label: `${minRating}+ Stars`, clear: () => updateParam("minRating", "") });
  if (inStockOnly) activeChips.push({ label: "In Stock", clear: () => updateParam("inStockOnly", "") });
  if (onSaleOnly) activeChips.push({ label: "Flash Sale", clear: () => updateParam("onSaleOnly", "") });

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            {q ? `Results for "${q}"` : "Sneaker Catalog"}
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)] mt-1">
            Showing <span className="font-mono-num font-semibold">{filtered.length}</span> local &amp; imported footwear models in integer Rupiah.
          </p>
        </div>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      {/* Universal Multi-Facet Filter Bar (URL-synced) */}
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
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
              className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            />
          </div>
          <select
            value={origin}
            onChange={(e) => updateParam("origin", e.target.value)}
            aria-label="Filter by origin"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
          >
            <option value="">All Origins</option>
            <option value="local">Local Indonesian</option>
            <option value="imported">Imported Global</option>
          </select>
          <select
            value={gender}
            onChange={(e) => updateParam("gender", e.target.value)}
            aria-label="Filter by gender"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
          >
            <option value="">All Genders</option>
            <option value="men">Men</option>
            <option value="women">Women</option>
            <option value="unisex">Unisex</option>
            <option value="kids">Kids</option>
          </select>
          <select
            value={sizeEu}
            onChange={(e) => updateParam("sizeEu", e.target.value)}
            aria-label="Filter by EU size"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
          >
            <option value="">All EU Sizes</option>
            {EU_SIZES.map((s) => (
              <option key={s} value={String(s)}>
                EU {s}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => updateParam("sort", e.target.value)}
            aria-label="Sort catalog"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
          >
            <option value="newest">Sort: Newest</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="rating_desc">Top Rated</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <select
            value={brand}
            onChange={(e) => updateParam("brand", e.target.value)}
            aria-label="Filter by brand"
            className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)]"
          >
            <option value="">All Brands</option>
            {ALL_BRANDS.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            value={priceMin}
            onChange={(e) => updateParam("priceMin", e.target.value)}
            placeholder="Min Rp"
            aria-label="Minimum price IDR"
            className="w-[104px] h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
          />
          <input
            type="number"
            min={0}
            value={priceMax}
            onChange={(e) => updateParam("priceMax", e.target.value)}
            placeholder="Max Rp"
            aria-label="Maximum price IDR"
            className="w-[104px] h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
          />
          <select
            value={minRating}
            onChange={(e) => updateParam("minRating", e.target.value)}
            aria-label="Minimum rating"
            className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
          >
            <option value="">Any Rating</option>
            <option value="4">4+ Stars</option>
            <option value="5">5 Stars</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] cursor-pointer ml-1">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => updateParam("inStockOnly", e.target.checked ? "true" : "")}
            />
            In stock only
          </label>
          <label className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] cursor-pointer ml-2">
            <input
              type="checkbox"
              checked={onSaleOnly}
              onChange={(e) => updateParam("onSaleOnly", e.target.checked ? "true" : "")}
            />
            Flash Sale
          </label>

          {activeChips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.clear}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--bg-muted)] text-[12px] font-medium text-[var(--text-primary)] cursor-pointer"
            >
              {chip.label} ×
            </button>
          ))}

          {(activeChips.length > 0 || sort !== "newest") && (
            <button
              type="button"
              onClick={resetFilters}
              className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold brand-link cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset Filters
            </button>
          )}
        </div>
      </div>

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
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {Array.from({ length: 8 }).map((_, i) => <ProductCardSkeleton key={i} />)}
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
              className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          }
        />
      ) : (
        <section aria-labelledby="catalog-grid-heading">
          <h2 id="catalog-grid-heading" className="sr-only">Matching Footwear</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {filtered.map((p) => (
            <ProductCard
              key={p.id}
              product={p}
              wishlisted={wishlist.includes(p.id)}
              onToggleWishlist={onToggleWishlist}
            />
          ))}
          </div>
        </section>
      )}
    </div>
  );
}
