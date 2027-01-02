import { ArrowRight, ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { ACTIVITY_CATEGORIES } from "@aus/shared/contracts/common";
import type { CatalogPromoInset } from "../data/storefrontHelpers";

export const CATALOG_FIT_GROUPS = [
  { key: "men", label: "Men" },
  { key: "women", label: "Women" },
  { key: "unisex", label: "Unisex" },
  { key: "kids", label: "Kids" },
] as const;

interface TopBrandEntry {
  name: string;
  count: number;
}

interface CatalogMegaMenuPanelProps {
  topBrands: TopBrandEntry[];
  promoInset: CatalogPromoInset;
  onNavigate?: () => void;
}

/** Instant-mount desktop tiered Catalog mega-menu (transition-none for J-27 parity). */
export function CatalogMegaMenuPanel({
  topBrands,
  promoInset,
  onNavigate,
}: CatalogMegaMenuPanelProps) {
  return (
    <div
      id="catalog-mega-menu-panel"
      role="region"
      aria-label="Catalog mega menu"
      data-testid="catalog-mega-menu"
      className="transition-none absolute left-0 top-full pt-2 w-[960px] max-w-[calc(100vw-48px)] z-50"
    >
      <div
        className="transition-none rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-5"
        style={{ boxShadow: "var(--shadow-modal)" }}
      >
        {/* Directory quick-action bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/catalog"
              onClick={onNavigate}
              data-testid="mega-menu-view-all"
              data-gsap="catalog-hover-highlight"
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold"
            >
              View All Sneakers
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
            <Link
              to="/catalog?onSaleOnly=true"
              onClick={onNavigate}
              data-gsap="catalog-hover-highlight"
              className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[12px] font-semibold text-[var(--text-primary)]"
            >
              Flash Sale
            </Link>
            <Link
              to="/catalog?origin=local"
              onClick={onNavigate}
              data-gsap="catalog-hover-highlight"
              className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[12px] font-semibold text-[var(--text-primary)]"
            >
              Local Brands
            </Link>
            <Link
              to="/catalog?origin=imported"
              onClick={onNavigate}
              data-gsap="catalog-hover-highlight"
              className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[12px] font-semibold text-[var(--text-primary)]"
            >
              Imported Brands
            </Link>
          </div>
          <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Shop by Fit, Brand &amp; Activity
          </span>
        </div>

        {/* Tiered columns: Fit taxonomy + Top Brands + Promo Inset */}
        <div className="grid grid-cols-12 gap-5 items-start">
          {/* 4 Fit & Activity columns */}
          <div className="col-span-7 grid grid-cols-4 gap-4 min-w-0">
            {CATALOG_FIT_GROUPS.map((fit) => (
              <div key={fit.key} className="space-y-2 min-w-0">
                <Link
                  to={`/catalog?fit=${fit.key}`}
                  state={{ scrollTop: true }}
                  onClick={onNavigate}
                  data-gsap="catalog-hover-highlight"
                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1 py-0.5 font-display text-[13.5px] font-bold text-[var(--text-primary)] hover:text-[var(--brand-link-aa)] hover:bg-[var(--bg-surface)]"
                >
                  {fit.label}
                  <ArrowRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                </Link>
                <ul className="space-y-1">
                  {ACTIVITY_CATEGORIES.map((cat) => (
                    <li key={`${fit.key}-${cat.value}`}>
                      <Link
                        to={`/catalog?fit=${fit.key}&category=${cat.value}`}
                        state={{ scrollTop: true }}
                        onClick={onNavigate}
                        data-gsap="catalog-hover-highlight"
                        className="block rounded-[var(--radius-sm)] px-1 py-0.5 text-[12px] leading-snug text-[var(--text-secondary)] hover:text-[var(--brand-link-aa)] hover:bg-[var(--bg-surface)]"
                      >
                        {cat.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Top Brands column synced to live catalog */}
          <div
            data-testid="mega-menu-top-brands"
            className="col-span-2 min-w-0 border-l border-[var(--border-subtle)] pl-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-[13.5px] font-bold text-[var(--text-primary)]">
                Top Brands
              </span>
            </div>
            <ul className="space-y-1">
              {topBrands.map((brand) => (
                <li key={brand.name}>
                  <Link
                    to={`/catalog?brand=${encodeURIComponent(brand.name)}`}
                    state={{ scrollTop: true }}
                    onClick={onNavigate}
                    data-gsap="catalog-hover-highlight"
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--brand-link-aa)] hover:bg-[var(--bg-surface)]"
                  >
                    <span className="truncate">{brand.name}</span>
                    <span className="font-mono-num text-[10.5px] text-[var(--text-muted)] shrink-0">
                      {brand.count}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link
              to="/catalog"
              onClick={onNavigate}
              data-testid="mega-menu-view-all-brands"
              data-gsap="catalog-hover-highlight"
              className="inline-flex items-center gap-1 px-1.5 pt-1 text-[11.5px] font-semibold brand-link hover:underline"
            >
              View All Brands
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>

          {/* Dynamic Promo Card Inset (Flash Sale -> Active Coupon -> Featured Collection) */}
          <div className="col-span-3 min-w-0">
            <Link
              to={promoInset.href}
              state={{ scrollTop: true }}
              onClick={onNavigate}
              data-testid="mega-menu-promo-card"
              data-promo-kind={promoInset.kind}
              className="group block overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#261E19]">
                <img
                  src={promoInset.image}
                  alt={promoInset.imageAlt}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover object-[center_72%]"
                />
                <span className="absolute top-2.5 left-2.5 inline-flex items-center rounded-full bg-[#15110F]/85 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] text-white">
                  {promoInset.badge}
                </span>
              </div>
              <div className="p-3.5 space-y-1.5">
                <p className="font-display text-[13.5px] font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
                  {promoInset.title}
                </p>
                <p className="text-[11.5px] leading-snug text-[var(--text-secondary)] line-clamp-2">
                  {promoInset.subtitle}
                </p>
                <span className="inline-flex items-center gap-1 pt-0.5 text-[12px] font-semibold brand-link group-hover:underline">
                  {promoInset.ctaLabel}
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </span>
              </div>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

interface MobileCatalogTaxonomyProps {
  catalogOpen: boolean;
  onToggleCatalog: () => void;
  expandedFit: string | null;
  onToggleFit: (fitKey: string) => void;
  topBrands: TopBrandEntry[];
  promoInset: CatalogPromoInset;
  onNavigate: () => void;
}

/** Mobile drawer collapsible taxonomy synced to live catalog categories, top brands, and promo inset. */
export function MobileCatalogTaxonomy({
  catalogOpen,
  onToggleCatalog,
  expandedFit,
  onToggleFit,
  topBrands,
  promoInset,
  onNavigate,
}: MobileCatalogTaxonomyProps) {
  return (
    <nav aria-label="Mobile categories" className="flex flex-col gap-1">
      <button
        type="button"
        onClick={onToggleCatalog}
        aria-expanded={catalogOpen}
        data-testid="mobile-catalog-accordion"
        className="h-11 px-3 rounded-[var(--radius-md)] flex items-center justify-between text-[15px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
      >
        <span>Catalog</span>
        <ChevronDown
          className={`w-4 h-4 ${catalogOpen ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {catalogOpen && (
        <div
          data-testid="mobile-catalog-taxonomy"
          className="pl-3 space-y-2 border-l border-[var(--border-subtle)] ml-3"
        >
          <div className="flex flex-wrap gap-1.5 pt-1 px-2">
            <Link
              to="/catalog"
              onClick={onNavigate}
              className="inline-flex items-center h-8 px-3 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold"
            >
              View All Sneakers
            </Link>
            <Link
              to="/catalog?onSaleOnly=true"
              onClick={onNavigate}
              className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)]"
            >
              Flash Sale
            </Link>
          </div>

          <div className="space-y-0.5">
            {CATALOG_FIT_GROUPS.map((fit) => {
              const isExpanded = expandedFit === fit.key;
              return (
                <div key={fit.key} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => onToggleFit(fit.key)}
                    aria-expanded={isExpanded}
                    className="w-full h-9 px-3 rounded-[var(--radius-md)] flex items-center justify-between text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    <span>{fit.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-[var(--text-muted)] ${isExpanded ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isExpanded && (
                    <ul className="pl-3 space-y-0.5 pb-1">
                      <li>
                        <Link
                          to={`/catalog?fit=${fit.key}`}
                          onClick={onNavigate}
                          className="block py-1.5 px-2.5 rounded-[var(--radius-sm)] text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                        >
                          All {fit.label}
                        </Link>
                      </li>
                      {ACTIVITY_CATEGORIES.map((cat) => (
                        <li key={`${fit.key}-mob-${cat.value}`}>
                          <Link
                            to={`/catalog?fit=${fit.key}&category=${cat.value}`}
                            onClick={onNavigate}
                            className="block py-1.5 px-2.5 rounded-[var(--radius-sm)] text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                          >
                            {cat.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          {topBrands.length > 0 && (
            <div className="px-2 pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Top Brands
              </p>
              <div className="flex flex-wrap gap-1.5">
                {topBrands.slice(0, 6).map((brand) => (
                  <Link
                    key={brand.name}
                    to={`/catalog?brand=${encodeURIComponent(brand.name)}`}
                    onClick={onNavigate}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <span>{brand.name}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="px-2 pt-1 pb-2">
            <Link
              to={promoInset.href}
              onClick={onNavigate}
              data-testid="mobile-catalog-promo-card"
              className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2"
            >
              <img
                src={promoInset.image}
                alt={promoInset.imageAlt}
                loading="lazy"
                decoding="async"
                className="w-14 h-12 rounded-[var(--radius-sm)] object-cover shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.06em] brand-link">
                  {promoInset.badge}
                </p>
                <p className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
                  {promoInset.title}
                </p>
              </div>
            </Link>
          </div>
        </div>
      )}
    </nav>
  );
}
