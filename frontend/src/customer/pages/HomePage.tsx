import { ArrowRight, Star } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  ProductCardSkeleton,
  StatusBadge,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { buildProductPath, formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  CUSTOMER_REVIEWS,
  SEED_ACTIVE_FLASH_SALE,
  SEED_PRODUCTS,
} from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { buildLoginRedirectPath } from "../components/RequireCustomerAuth";
import { ProductCard, type EditorialBadgeKind } from "../components/ProductCard";

interface HomePageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const CATEGORY_STRIP = [
  {
    key: "men",
    title: "MEN'S SNEAKERS",
    desc: "Everyday court, retro runners, and street-ready silhouettes built for daily rotation.",
    img: "/images/shoes/nb-550-green.svg",
  },
  {
    key: "women",
    title: "WOMEN'S SNEAKERS",
    desc: "Lightweight terrace leather and breathable knits tuned for all-day comfort.",
    img: "/images/shoes/adidas-samba-og.svg",
  },
  {
    key: "kids",
    title: "KIDS' & UNISEX",
    desc: "Durable Indonesian icons and grippy junior pairs for every stride.",
    img: "/images/shoes/specs-accelerator-jr.svg",
  },
];

const EXPLORE_CHIPS = [
  { id: "all", label: "All" },
  { id: "men", label: "Men" },
  { id: "women", label: "Women" },
  { id: "unisex", label: "Unisex" },
  { id: "kids", label: "Kids" },
  { id: "local", label: "Local" },
  { id: "imported", label: "Imported" },
] as const;

const RELEASE_BADGES: EditorialBadgeKind[] = [
  "limited",
  "trending",
  "new",
  "restocked",
];

function useCountdown(endsAtIso: string) {
  const compute = () => {
    const target = Date.parse(endsAtIso);
    const diff = Number.isFinite(target) ? Math.max(0, target - Date.now()) : 0;
    const totalSec = Math.floor(diff / 1000);
    const hours = Math.min(99, Math.floor(totalSec / 3600));
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    return {
      expired: diff === 0,
      hh: String(hours).padStart(2, "0"),
      mm: String(minutes).padStart(2, "0"),
      ss: String(seconds).padStart(2, "0"),
    };
  };

  const [tick, setTick] = useState(compute);
  useEffect(() => {
    const id = window.setInterval(() => setTick(compute()), 1000);
    return () => window.clearInterval(id);
  }, [endsAtIso]);
  return tick;
}

export function HomePage({ wishlist, onToggleWishlist }: HomePageProps) {
  const { liveMode, products: ctxProducts, authStatus, addToCart } = useCustomer();
  const navigate = useNavigate();
  const location = useLocation();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [exploreFilter, setExploreFilter] = useState<string>("all");
  const [quickToast, setQuickToast] = useState<string | null>(null);

  const catalogSource = liveMode ? ctxProducts : ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS;
  const countdown = useCountdown(SEED_ACTIVE_FLASH_SALE.endsAt);

  const heroPrimary = catalogSource[0] ?? SEED_PRODUCTS[0]!;
  const heroSecondary = catalogSource[1] ?? catalogSource[0] ?? SEED_PRODUCTS[1]!;

  const latestReleases = useMemo(() => catalogSource.slice(0, 4), [catalogSource]);

  const exploreItems = useMemo(() => {
    if (exploreFilter === "all") return catalogSource.slice(0, 8);
    if (exploreFilter === "local" || exploreFilter === "imported") {
      return catalogSource.filter((p) => p.brandOrigin === exploreFilter).slice(0, 8);
    }
    return catalogSource.filter((p) => p.gender === exploreFilter).slice(0, 8);
  }, [catalogSource, exploreFilter]);

  // Flash sale products use real mathematically accurate integer IDR prices from product variants
  const flashSaleProducts = useMemo(() => {
    const discounted = catalogSource.filter((p) =>
      p.variants.some((v) => v.salePriceIdr && v.salePriceIdr < v.priceIdr)
    );
    return (discounted.length > 0 ? discounted : catalogSource).slice(0, 4);
  }, [catalogSource]);

  const handleQuickAdd = (product: Product) => {
    const inStockVariant = product.variants.find((v) => v.stockAvailable > 0);
    if (!inStockVariant) {
      navigate(
        buildProductPath(
          product.brandOrigin,
          product.seoSlug,
          product.publicIds.idA,
          product.publicIds.idB
        )
      );
      return;
    }
    if (authStatus !== "authenticated") {
      navigate(buildLoginRedirectPath(location.pathname, location.search));
      return;
    }
    addToCart(product.id, inStockVariant.id);
    setQuickToast(`Added ${product.name} (EU ${inStockVariant.sizeEu}) to bag.`);
    window.setTimeout(() => setQuickToast(null), 2400);
  };

  return (
    <div className="space-y-12 pb-6">
      {quickToast && (
        <div
          role="status"
          className="fixed bottom-20 right-5 z-50 rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] px-4 py-2 text-[12px] font-semibold"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          {quickToast}
        </div>
      )}

      {stateMode === "guard" ? (
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 pt-8">
          <PermissionGuardCard
            title="Customer Sign-In Required"
            message="This preview demonstrates the zero-flash permission guard state when a visitor hits a protected route."
            actionLabel="Return to Populated Home"
            onAction={() => setStateMode("populated")}
          />
        </div>
      ) : stateMode === "error" ? (
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 pt-8">
          <ApiErrorBanner
            title="Unable to load storefront shelves"
            message="Mock API error state triggered for UI review."
            onRetry={() => setStateMode("populated")}
          />
        </div>
      ) : (
        <>
          {stateMode === "validation" && (
            <div className="mx-auto max-w-[1320px] px-4 sm:px-6 pt-4">
              <ValidationSummary errors={["Search query must be 80 characters or fewer."]} />
            </div>
          )}

          {/* 1. Editorial Asymmetric Hero (01_homepage + Landing page) */}
          <section
            className="border-b border-[var(--border-subtle)]"
            style={{ background: "var(--hero-gradient)" }}
          >
            <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-10 sm:py-14 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
              <div className="lg:col-span-5 space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-[var(--bg-peach)] border border-[var(--border-strong)] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
                    Drop 01 · Local &amp; Imported
                  </span>
                </div>
                <h1 className="font-display text-[40px] sm:text-[52px] lg:text-[60px] font-extrabold leading-[1.02] tracking-[-0.03em] text-[var(--text-primary)] uppercase">
                  Step Up
                  <br />
                  Your
                  <br />
                  Everyday
                </h1>
                <p className="text-[14px] sm:text-[15px] text-[var(--text-secondary)] max-w-md leading-relaxed uppercase tracking-[0.02em]">
                  Curated Indonesian craft and global icons engineered for everyday comfort, timeless design, and street-ready style.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    to="/catalog?onSaleOnly=true"
                    className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold transition-colors"
                  >
                    Explore New Drops
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/catalog"
                    className="inline-flex items-center gap-2 h-11 px-5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[var(--text-primary)] text-[13px] font-semibold transition-colors"
                  >
                    View Catalog
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <Link
                  to={buildProductPath(
                    heroPrimary.brandOrigin,
                    heroPrimary.seoSlug,
                    heroPrimary.publicIds.idA,
                    heroPrimary.publicIds.idB
                  )}
                  className="sm:col-span-7 group relative rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden p-6 sm:p-8 flex flex-col justify-between min-h-[260px] sm:min-h-[340px]"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 260 110"
                    className="pointer-events-none select-none absolute -bottom-2 right-2 w-[210px] sm:w-[260px] text-[var(--text-primary)] opacity-[0.055]"
                  >
                    <text
                      x="252"
                      y="92"
                      textAnchor="end"
                      fill="currentColor"
                      fontWeight="800"
                      fontSize="102"
                      letterSpacing="-4"
                      fontFamily="var(--font-display)"
                    >
                      AUS
                    </text>
                  </svg>
                  <div className="flex items-center justify-between gap-2 relative z-10">
                    <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                      Featured Drop
                    </span>
                    <span className="font-mono-num text-[12px] font-semibold brand-link">
                      {formatIdr(heroPrimary.variants[0]?.salePriceIdr ?? heroPrimary.variants[0]?.priceIdr ?? 0)}
                    </span>
                  </div>
                  <img
                    src={heroPrimary.images[0]}
                    alt={heroPrimary.name}
                    className="relative z-10 w-full max-h-[230px] object-contain my-2 group-hover:scale-[1.04] transition-transform duration-200"
                  />
                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <span className="text-[14px] font-bold text-[var(--text-primary)] truncate">
                      {heroPrimary.name}
                    </span>
                    <span className="text-[12px] font-semibold brand-link shrink-0">
                      Shop →
                    </span>
                  </div>
                </Link>

                <Link
                  to={buildProductPath(
                    heroSecondary.brandOrigin,
                    heroSecondary.seoSlug,
                    heroSecondary.publicIds.idA,
                    heroSecondary.publicIds.idB
                  )}
                  className="sm:col-span-5 group rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 flex flex-col justify-between min-h-[220px] sm:min-h-[290px]"
                  style={{ boxShadow: "var(--shadow-float)" }}
                >
                  <span className="self-start rounded-full bg-[var(--bg-peach)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    {heroSecondary.brand}
                  </span>
                  <img
                    src={heroSecondary.images[0]}
                    alt={heroSecondary.name}
                    className="w-full max-h-[175px] object-contain my-3 group-hover:-rotate-3 group-hover:scale-105 transition-transform duration-200"
                  />
                  <div className="border-t border-[var(--border-subtle)] pt-3 space-y-0.5">
                    <span className="block text-[13px] font-semibold text-[var(--text-primary)] line-clamp-1">
                      {heroSecondary.name}
                    </span>
                    <span className="block font-mono-num text-[12px] font-semibold brand-link">
                      {formatIdr(heroSecondary.variants[0]?.salePriceIdr ?? heroSecondary.variants[0]?.priceIdr ?? 0)}
                    </span>
                  </div>
                </Link>
              </div>
            </div>
          </section>

          {/* 2. Crimson Seasonal Promo Banner (Real active coupon ALPHA10) */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6 -mt-6">
            <div
              className="rounded-[var(--radius-lg)] px-5 sm:px-7 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3"
              style={{
                backgroundColor: "var(--promo-banner-bg)",
                color: "var(--promo-banner-ink)",
              }}
            >
              <p className="text-[12px] sm:text-[13px] font-bold tracking-[0.04em] uppercase text-center sm:text-left">
                Seasonal Drop Live — Save 10% With Code{" "}
                <span className="font-mono underline underline-offset-4">ALPHA10</span>{" "}
                <span className="font-normal opacity-90">(Min. Rp 500.000)</span>
              </p>
              <Link
                to="/catalog?onSaleOnly=true"
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[12px] font-bold hover:opacity-90 transition-opacity shrink-0"
              >
                Claim Offer
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </section>

          {/* 3. 3-Column Category Strip (01_homepage + Landing page) */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
              {CATEGORY_STRIP.map((cat) => (
                <Link
                  key={cat.key}
                  to={`/catalog?gender=${cat.key}`}
                  className="group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors overflow-hidden flex items-stretch justify-between min-h-[124px]"
                >
                  <div className="p-4 sm:p-5 flex flex-col justify-center space-y-1.5 flex-1 min-w-0">
                    <h2 className="font-display text-[15px] font-extrabold tracking-[0.02em] text-[var(--text-primary)]">
                      {cat.title}
                    </h2>
                    <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                      {cat.desc}
                    </p>
                  </div>
                  <div className="w-[116px] sm:w-[132px] bg-[var(--bg-peach-soft)] border-l border-[var(--border-subtle)] flex items-center justify-center p-3 shrink-0">
                    <img
                      src={cat.img}
                      alt=""
                      className="w-full h-full max-h-[86px] object-contain group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* 4. LATEST RELEASES Editorial Row */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-3 space-y-2 lg:pt-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  Meet Your New Favorite Shoes
                </p>
                <h2 className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                  Latest Releases
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                  Handpicked local drops and global silhouettes ready to ship from Jakarta.
                </p>
                <Link
                  to="/catalog?sort=newest"
                  className="inline-flex items-center gap-1 pt-1 text-[13px] font-semibold brand-link hover:underline"
                >
                  View all new drops →
                </Link>
              </div>

              <div className="lg:col-span-9">
                {stateMode === "loading" || (liveMode && catalogSource.length === 0) ? (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[0, 1, 2, 3].map((i) => <ProductCardSkeleton key={i} />)}
                  </div>
                ) : stateMode === "empty" ? (
                  <SneakerEmptyState
                    title="Catalog seeding soon"
                    description="No sneakers are published yet. Check back shortly."
                    action={
                      <button
                        type="button"
                        onClick={() => setStateMode("populated")}
                        className="h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                      >
                        Reload Catalog
                      </button>
                    }
                  />
                ) : (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {latestReleases.map((p, idx) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        editorialBadge={RELEASE_BADGES[idx % RELEASE_BADGES.length]}
                        compact
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 5. EXPLORE ALL SNEAKERS Filterable Chip Grid */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6">
            <div className="text-center space-y-2">
              <h2 className="font-display text-[26px] sm:text-[30px] font-extrabold tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                Explore All Sneakers
              </h2>
              <p className="text-[14px] text-[var(--text-secondary)]">
                Browse our complete lineup by fit and origin
              </p>
              <div
                className="flex flex-wrap items-center justify-center gap-2 pt-2"
                role="group"
                aria-label="Filter featured sneakers"
              >
                {EXPLORE_CHIPS.map((chip) => {
                  const active = exploreFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setExploreFilter(chip.id)}
                      aria-pressed={active}
                      className={`h-8 px-4 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {stateMode === "loading" ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                {Array.from({ length: 8 }).map((_, i) => <ProductCardSkeleton key={i} />)}
              </div>
            ) : exploreItems.length === 0 ? (
              <SneakerEmptyState
                title="No sneakers in this category yet"
                description="Switch filter chips or explore the full catalog."
                action={
                  <button
                    type="button"
                    onClick={() => setExploreFilter("all")}
                    className="h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                  >
                    Show All
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                {exploreItems.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    wishlisted={wishlist.includes(p.id)}
                    onToggleWishlist={onToggleWishlist}
                    onQuickAdd={handleQuickAdd}
                  />
                ))}
              </div>
            )}

            <div className="text-center pt-1">
              <Link
                to="/catalog"
                className="inline-flex items-center gap-2 h-10 px-6 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors"
              >
                View Full Catalog
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </section>

          {/* 6. Peach FLASH SALE Band with Live Countdown & Accurate IDR Math */}
          <section className="bg-[var(--bg-peach)] border-y border-[var(--border-subtle)] py-10">
            <div className="mx-auto max-w-[1320px] px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-3 space-y-3">
                <h2 className="font-display text-[28px] font-extrabold leading-none tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                  Flash Sale
                </h2>
                <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                  {countdown.expired ? "Next drop scheduling soon" : "Limited time only · Verified IDR discounts"}
                </p>
                <div
                  className="inline-flex items-center gap-2 pt-1"
                  aria-label={`Flash sale ends in ${countdown.hh} hours ${countdown.mm} minutes ${countdown.ss} seconds`}
                >
                  {[
                    { v: countdown.hh, l: "HRS" },
                    { v: countdown.mm, l: "MIN" },
                    { v: countdown.ss, l: "SEC" },
                  ].map((seg, i) => (
                    <div key={seg.l} className="flex items-center gap-2">
                      <div className="text-center">
                        <span className="inline-flex items-center justify-center w-11 h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-mono-num text-[18px] font-bold">
                          {seg.v}
                        </span>
                        <span className="block text-[10px] font-bold tracking-[0.06em] text-[var(--text-secondary)] mt-1">
                          {seg.l}
                        </span>
                      </div>
                      {i < 2 && (
                        <span className="font-mono font-bold text-[18px] text-[var(--text-primary)] -mt-4" aria-hidden="true">
                          :
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-[11px] font-mono text-[var(--text-muted)]">
                  Ends {formatDateWib(SEED_ACTIVE_FLASH_SALE.endsAt, true)}
                </p>
              </div>

              <div
                className={`lg:col-span-9 grid gap-4 ${
                  flashSaleProducts.length <= 2
                    ? "grid-cols-1 sm:grid-cols-2"
                    : "grid-cols-2 lg:grid-cols-4"
                }`}
              >
                {flashSaleProducts.map((p) => {
                  const saleVariant =
                    p.variants.find((v) => v.salePriceIdr && v.salePriceIdr < v.priceIdr) ?? p.variants[0]!;
                  const original = saleVariant.priceIdr;
                  const sale = saleVariant.salePriceIdr ?? original;
                  const pct = original > sale ? Math.round(((original - sale) / original) * 100) : 0;
                  const totalLeft = p.variants.reduce((acc, v) => acc + v.stockAvailable, 0);
                  const stockBarPct = Math.min(100, Math.max(12, Math.round((totalLeft / 60) * 100)));
                  const path = buildProductPath(p.brandOrigin, p.seoSlug, p.publicIds.idA, p.publicIds.idB);
                  const isWide = flashSaleProducts.length <= 2;
                  return (
                    <Link
                      key={p.id}
                      to={path}
                      className={`group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 flex gap-3.5 hover:border-[var(--border-strong)] transition-colors ${
                        isWide ? "flex-col sm:flex-row sm:items-center" : "flex-col justify-between"
                      }`}
                    >
                      <div
                        className={`relative rounded-[var(--radius-md)] bg-[var(--bg-surface)] flex items-center justify-center p-3 overflow-hidden shrink-0 ${
                          isWide ? "aspect-[4/3] sm:aspect-square sm:w-[140px]" : "aspect-[4/3]"
                        }`}
                      >
                        <img
                          src={p.images[0]}
                          alt={p.name}
                          loading="lazy"
                          className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
                        />
                        {pct > 0 && (
                          <span className="absolute top-2 right-2 rounded-full bg-[var(--brand-primary-aa)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-on-brand)] font-mono-num">
                            -{pct}%
                          </span>
                        )}
                      </div>
                      <div className="space-y-2 flex-1 min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                          {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"}
                        </p>
                        <h3 className={`font-semibold text-[var(--text-primary)] ${isWide ? "text-[15px] leading-snug line-clamp-2" : "text-[13px] line-clamp-1"}`}>
                          {p.name}
                        </h3>
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className={`font-mono-num font-bold brand-link ${isWide ? "text-[16px]" : "text-[13px]"}`}>
                            {formatIdr(sale)}
                          </span>
                          {pct > 0 && (
                            <span className="font-mono-num text-[11px] text-[var(--text-muted)] line-through">
                              {formatIdr(original)}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1 pt-0.5">
                          <div className="h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--brand-primary-aa)]"
                              style={{ width: `${stockBarPct}%` }}
                            />
                          </div>
                          <p className="text-[11px] font-mono-num text-[var(--text-muted)] text-right">
                            {totalLeft} pairs left
                          </p>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 7. Community Reviews (Landing page + Landing page 2) */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                What the Community Is Saying
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Verified 5-star reviews from Indonesian buyers across Jakarta, Bandung, and Surabaya.
              </p>
            </div>
            <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4">
              {CUSTOMER_REVIEWS.slice(0, 2).map((r) => (
                <article
                  key={r.id}
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        role="img"
                        className="inline-flex items-center gap-0.5"
                        aria-label={`${r.rating} out of 5 stars`}
                      >
                        {Array.from({ length: r.rating }).map((_, idx) => (
                          <Star
                            key={idx}
                            className="w-3.5 h-3.5 text-[#C98212]"
                            fill="#C98212"
                            aria-hidden="true"
                          />
                        ))}
                      </span>
                      <StatusBadge tone="success">Verified</StatusBadge>
                    </div>
                    <p className="text-[13px] text-[var(--text-primary)] leading-relaxed">
                      &ldquo;{r.comment}&rdquo;
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2.5">
                    <span className="font-semibold text-[var(--text-primary)]">
                      — {r.author} <span className="font-normal text-[var(--text-muted)]">({r.city})</span>
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatDateWib(r.dateIso)}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      {/* Subtle Preview State Switcher (Local Review Only) */}
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 flex justify-end pt-2">
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>
    </div>
  );
}
