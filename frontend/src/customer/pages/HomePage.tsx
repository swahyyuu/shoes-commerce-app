import { ArrowRight, Star } from "lucide-react";
import { Link } from "react-router-dom";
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
import { ProductCard } from "../components/ProductCard";

interface HomePageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const GENDER_TILES = [
  { key: "men", title: "Men", subtitle: "Heritage court, skate & runners", img: "/images/shoes/nb-550-green.svg" },
  { key: "women", title: "Women", subtitle: "Terrace leather & featherknit", img: "/images/shoes/adidas-samba-og.svg" },
  { key: "unisex", title: "Unisex", subtitle: "Indonesian canvas & icons", img: "/images/shoes/compass-gazelle-low.svg" },
  { key: "kids", title: "Kids", subtitle: "Lightweight school & play grip", img: "/images/shoes/specs-accelerator-jr.svg" },
];

export function HomePage({ wishlist, onToggleWishlist }: HomePageProps) {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const featuredHero = SEED_PRODUCTS[0]!;
  const localRail = SEED_PRODUCTS.filter((p) => p.brandOrigin === "local").slice(0, 4);
  const importedRail = SEED_PRODUCTS.filter((p) => p.brandOrigin === "imported").slice(0, 4);

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-12 pb-8">
      <div className="flex items-center justify-end pt-1">
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Customer Sign-In Required"
          message="This preview demonstrates the zero-flash permission guard state when a visitor hits a protected route."
          actionLabel="Return to Populated Home"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner
          title="Unable to load storefront shelves"
          message="Mock API error state triggered for Stage 0C review."
          onRetry={() => setStateMode("populated")}
        />
      ) : (
        <>
          {stateMode === "validation" && (
            <ValidationSummary
              errors={["Search query must be 80 characters or fewer."]}
            />
          )}

          {/* Editorial Flash Sale Hero Banner */}
          <section className="relative overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 sm:p-10 lg:p-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5 z-10">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone="brand">Flash Sale · Active</StatusBadge>
                <span className="text-[12px] font-mono text-[var(--text-muted)]">
                  Ends {formatDateWib(SEED_ACTIVE_FLASH_SALE.endsAt)}
                </span>
              </div>
              <h1 className="font-display text-[36px] sm:text-[48px] lg:text-[56px] font-extrabold leading-[1.06] tracking-[-0.03em] text-[var(--text-primary)]">
                Everyday pairs,
                <br />
                built for Indonesian streets.
              </h1>
              <p className="text-[15px] sm:text-[16px] text-[var(--text-secondary)] max-w-xl leading-relaxed">
                Curated local Indonesian craft from Compass, Ventela, Aerostreet &amp; NAH Project alongside imported classics from Nike, Adidas, New Balance &amp; ASICS.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/catalog?onSaleOnly=true"
                  className="inline-flex items-center gap-2 h-11 px-6 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold transition-colors"
                >
                  Shop Flash Sale
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/catalog"
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[var(--text-primary)] text-[14px] font-semibold transition-colors"
                >
                  Browse All 14 Models
                </Link>
              </div>
            </div>

            <Link
              to={buildProductPath(
                featuredHero.brandOrigin,
                featuredHero.seoSlug,
                featuredHero.publicIds.idA,
                featuredHero.publicIds.idB
              )}
              className="lg:col-span-5 relative flex flex-col items-center justify-center rounded-[var(--radius-lg)] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-6 hover:border-[var(--border-strong)] transition-colors"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none select-none absolute font-display font-extrabold text-[72px] tracking-tighter text-[var(--text-primary)] opacity-[0.05]"
              >
                AUS
              </span>
              <img
                src={featuredHero.images[0]}
                alt={featuredHero.name}
                className="w-full max-w-[340px] aspect-[4/3] object-contain relative z-10"
              />
              <div className="w-full mt-3 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                    {featuredHero.name}
                  </p>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Local · Unisex · EU 38–43
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono-num text-[14px] font-semibold text-[var(--text-primary)]">
                    {formatIdr(394000)}
                  </p>
                  <p className="font-mono-num text-[11px] text-[var(--text-muted)] line-through">
                    {formatIdr(438000)}
                  </p>
                </div>
              </div>
            </Link>
          </section>

          {/* Gender Category Tiles (Men / Women / Unisex / Kids) */}
          <section className="space-y-5">
            <div className="flex items-end justify-between gap-4">
              <h2 className="text-[24px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                Shop by Fit &amp; Category
              </h2>
              <Link to="/catalog" className="text-[13px] font-semibold brand-link hover:underline">
                View full catalog
              </Link>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              {GENDER_TILES.map((tile) => (
                <Link
                  key={tile.key}
                  to={`/catalog?gender=${tile.key}`}
                  className="group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 hover:border-[var(--border-strong)] transition-colors flex flex-col justify-between"
                >
                  <div className="aspect-[4/3] rounded-[var(--radius-md)] bg-[var(--bg-surface)] flex items-center justify-center p-3 mb-3 overflow-hidden">
                    <img
                      src={tile.img}
                      alt=""
                      className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                  <div>
                    <h3 className="text-[16px] font-bold text-[var(--text-primary)]">
                      {tile.title}
                    </h3>
                    <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                      {tile.subtitle}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Local Indonesian Shelf */}
          <section className="space-y-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-[24px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                  Local Indonesian Brands
                </h2>
                <p className="text-[14px] text-[var(--text-secondary)] mt-0.5">
                  Compass, Ventela, Aerostreet, Patrobas, Geoff Max, NAH Project &amp; Specs
                </p>
              </div>
              <Link
                to="/catalog?origin=local"
                className="text-[13px] font-semibold brand-link hover:underline shrink-0"
              >
                See all local
              </Link>
            </div>
            {stateMode === "loading" ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                {[0, 1, 2, 3].map((i) => <ProductCardSkeleton key={i} />)}
              </div>
            ) : stateMode === "empty" ? (
              <SneakerEmptyState
                title="Catalog seeding soon"
                description="No local sneakers are published yet. Check back shortly or browse imported models."
                action={
                  <button
                    type="button"
                    onClick={() => setStateMode("populated")}
                    className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
                  >
                    Reload Catalog
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                {localRail.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    wishlisted={wishlist.includes(p.id)}
                    onToggleWishlist={onToggleWishlist}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Imported Global Shelf */}
          <section className="space-y-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-[24px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                  Imported Global Classics
                </h2>
                <p className="text-[14px] text-[var(--text-secondary)] mt-0.5">
                  Nike, Adidas, New Balance, ASICS, Puma, Converse &amp; Vans
                </p>
              </div>
              <Link
                to="/catalog?origin=imported"
                className="text-[13px] font-semibold brand-link hover:underline shrink-0"
              >
                See all imported
              </Link>
            </div>
            {stateMode === "loading" ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                {[0, 1, 2, 3].map((i) => <ProductCardSkeleton key={i} />)}
              </div>
            ) : stateMode === "empty" ? (
              <SneakerEmptyState
                title="Imported shelf empty"
                description="Imported silhouettes will appear here once active."
              />
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                {importedRail.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    wishlisted={wishlist.includes(p.id)}
                    onToggleWishlist={onToggleWishlist}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Verified 5-Star Reviews Strip */}
          <section className="space-y-5">
            <h2 className="text-[24px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
              Verified Buyer Reviews
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
              {CUSTOMER_REVIEWS.map((r) => (
                <article
                  key={r.id}
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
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
                      <StatusBadge tone="success">Verified Purchase</StatusBadge>
                    </div>
                    <p className="text-[14px] text-[var(--text-secondary)] leading-relaxed">
                      &ldquo;{r.comment}&rdquo;
                    </p>
                  </div>
                  <div className="border-t border-[var(--border-subtle)] pt-3 flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.author} <span className="font-normal text-[var(--text-muted)]">· {r.city}</span>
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
    </div>
  );
}
