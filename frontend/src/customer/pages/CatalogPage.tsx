import { RotateCcw, Search } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  ProductCardSkeleton,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { useUiStateMode } from "@common/useUiStateMode";
import { SEED_PRODUCTS } from "../data/mockData";
import { ProductCard } from "../components/ProductCard";

interface CatalogPageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const EU_SIZES = [36, 38, 40, 41, 42, 43, 44];

export function CatalogPage({ wishlist, onToggleWishlist }: CatalogPageProps) {
  const [params, setParams] = useSearchParams();
  const [stateMode, setStateMode] = useUiStateMode("populated");

  const q = params.get("q") ?? "";
  const origin = params.get("origin") ?? "";
  const gender = params.get("gender") ?? "";
  const sizeEu = params.get("sizeEu") ?? "";
  const onSaleOnly = params.get("onSaleOnly") === "true";
  const inStockOnly = params.get("inStockOnly") === "true";
  const sort = params.get("sort") ?? "newest";

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (!val) next.delete(key);
    else next.set(key, val);
    setParams(next, { replace: true });
  };

  const resetFilters = () => {
    const next = new URLSearchParams();
    if (stateMode !== "populated") next.set("state", stateMode);
    setParams(next, { replace: true });
  };

  const filtered = useMemo(() => {
    let list = SEED_PRODUCTS.filter((p) => {
      if (origin && p.brandOrigin !== origin) return false;
      if (gender && p.gender !== gender) return false;
      if (q) {
        const needle = q.toLowerCase();
        if (
          !p.name.toLowerCase().includes(needle) &&
          !p.brand.toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
      if (sizeEu) {
        const num = Number(sizeEu);
        if (!p.variants.some((v) => v.sizeEu === num && (!inStockOnly || v.stockAvailable > 0))) {
          return false;
        }
      } else if (inStockOnly) {
        if (!p.variants.some((v) => v.stockAvailable > 0)) return false;
      }
      if (onSaleOnly && !p.variants.some((v) => Boolean(v.salePriceIdr))) return false;
      return true;
    });

    if (sort === "price_asc") {
      list = [...list].sort(
        (a, b) =>
          (a.variants[0]?.salePriceIdr ?? a.variants[0]?.priceIdr ?? 0) -
          (b.variants[0]?.salePriceIdr ?? b.variants[0]?.priceIdr ?? 0)
      );
    } else if (sort === "price_desc") {
      list = [...list].sort(
        (a, b) =>
          (b.variants[0]?.salePriceIdr ?? b.variants[0]?.priceIdr ?? 0) -
          (a.variants[0]?.salePriceIdr ?? a.variants[0]?.priceIdr ?? 0)
      );
    } else if (sort === "rating_desc") {
      list = [...list].sort((a, b) => b.ratingAvg - a.ratingAvg);
    }
    return list;
  }, [q, origin, gender, sizeEu, onSaleOnly, inStockOnly, sort]);

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (q) activeChips.push({ label: `Search: "${q}"`, clear: () => updateParam("q", "") });
  if (origin) activeChips.push({ label: `Origin: ${origin}`, clear: () => updateParam("origin", "") });
  if (gender) activeChips.push({ label: `Gender: ${gender}`, clear: () => updateParam("gender", "") });
  if (sizeEu) activeChips.push({ label: `EU ${sizeEu}`, clear: () => updateParam("sizeEu", "") });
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
          <label className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] cursor-pointer">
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

      {stateMode === "validation" && (
        <ValidationSummary
          errors={["Minimum price cannot exceed maximum price (Rp)."]}
        />
      )}

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Catalog Preview Guard"
          message="Public browsing is open to all roles. This preview demonstrates the 403 card layout."
          actionLabel="Return to Catalog"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner
          title="Unable to fetch sneaker catalog"
          onRetry={() => setStateMode("populated")}
        />
      ) : stateMode === "loading" ? (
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
