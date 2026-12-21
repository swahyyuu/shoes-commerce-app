import { ArrowRight, ChevronLeft, ChevronRight, Star } from "lucide-react";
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
  type VerifiedReview,
} from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { buildLoginRedirectPath } from "../components/RequireCustomerAuth";
import { ProductCard, type EditorialBadgeKind } from "../components/ProductCard";
import {
  customerLiveApi,
  type LiveFlashSale,
} from "../services/liveClient";

interface HomePageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const CATEGORY_STRIP = [
  {
    key: "men",
    title: "MEN'S SNEAKERS",
    desc: "Everyday court, heritage runners, and leather boots built for daily rotation.",
    img: "/shoes-catalog/new-balance-990-heritage-running/01-hero.webp",
  },
  {
    key: "women",
    title: "WOMEN'S SNEAKERS",
    desc: "Minimalist court leather, plush road runners, and suede slip-on comfort.",
    img: "/shoes-catalog/hoka-clifton-bondi/01-hero.webp",
  },
  {
    key: "kids",
    title: "KIDS' & UNISEX",
    desc: "Durable skate classics, junior retro suede, and easy-rinse everyday clogs.",
    img: "/shoes-catalog/puma-suede-classic/01-hero.webp",
  },
];

const EXPLORE_CHIPS = [
  { id: "all", label: "All" },
  { id: "men", label: "Men" },
  { id: "women", label: "Women" },
  { id: "kids", label: "Kids" },
  { id: "unisex", label: "Unisex" },
  { id: "running", label: "Running" },
  { id: "casual", label: "Casual" },
  { id: "slip-on", label: "Slip-On" },
  { id: "local", label: "Local" },
  { id: "imported", label: "Imported" },
] as const;

const RELEASE_BADGES: EditorialBadgeKind[] = [
  "limited",
  "trending",
  "new",
  "restocked",
];

function matchesExploreChip(product: Product, chipId: string): boolean {
  if (chipId === "all") return true;
  if (chipId === "local" || chipId === "imported") {
    return product.brandOrigin === chipId;
  }
  if (chipId === "men" || chipId === "women" || chipId === "unisex" || chipId === "kids") {
    return product.gender === chipId;
  }
  const text = `${product.name} ${product.description}`.toLowerCase();
  if (chipId === "running") {
    return /\b(run|running|runner|trail|trainer|cushion)\b/.test(text);
  }
  if (chipId === "slip-on") {
    return /\b(slip-on|clog|slide)\b/.test(text);
  }
  if (chipId === "casual") {
    return /\b(casual|court|streetwear|skate|lifestyle|chunky|minimalist|heritage)\b/.test(text);
  }
  return true;
}

function useCountdown(endsAtIso: string | null) {
  const compute = () => {
    if (!endsAtIso) {
      return { expired: true, hh: "00", mm: "00", ss: "00" };
    }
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
    setTick(compute());
    if (!endsAtIso) return;
    const id = window.setInterval(() => setTick(compute()), 1000);
    return () => window.clearInterval(id);
  }, [endsAtIso]);
  return tick;
}

function FannedReviewDeck({ reviews }: { reviews: VerifiedReview[] }) {
  const cards = reviews.slice(0, 5);
  const centerIdx = Math.floor((cards.length - 1) / 2);
  const [activeIdx, setActiveIdx] = useState<number>(centerIdx);
  const [isHovering, setIsHovering] = useState<boolean>(false);

  if (cards.length === 0) {
    return (
      <p className="text-[13px] text-[var(--text-muted)]">
        Verified buyer reviews will appear here after deliveries complete.
      </p>
    );
  }

  // Graceful grid fallback if live API returns fewer than 3 reviews
  if (cards.length < 3) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cards.map((r) => (
          <ReviewCardBody key={r.id} review={r} />
        ))}
      </div>
    );
  }

  const spreadX = 162;
  const fanAngles = [-7, -3.5, 0, 3.5, 7];

  return (
    <div className="space-y-4">
      {/* Desktop: Pure-CSS Interactive Fanned Deck (transform & z-index ONLY) */}
      <div
        className="hidden md:block overflow-x-clip py-3"
        onMouseLeave={() => {
          setIsHovering(false);
          setActiveIdx(centerIdx);
        }}
      >
        <div
          className="review-fan-stage mx-auto max-w-[920px]"
          role="region"
          aria-label="Verified customer reviews fan deck"
        >
          {cards.map((r, idx) => {
            const relToCenter = idx - centerIdx;
            const isActive = idx === activeIdx;
            const relToActive = idx - activeIdx;
            const restRotate = fanAngles[idx + (2 - centerIdx)] ?? relToCenter * 3.5;
            const nudge = isHovering
              ? isActive
                ? 0
                : relToActive < 0
                  ? -28
                  : 28
              : 0;
            const x = relToCenter * spreadX + nudge;
            const y = isActive && isHovering ? -14 : Math.abs(relToCenter) * 10;
            const rotate = isActive ? 0 : restRotate;
            const scale = isActive && isHovering ? 1.03 : isActive ? 1.01 : 0.96;
            const zIndex = isActive ? 30 : 20 - Math.abs(relToActive);

            return (
              <div
                key={r.id}
                role="group"
                tabIndex={0}
                aria-label={`Review by ${r.author} for ${r.productName ?? "sneaker"}`}
                data-active={isActive ? "true" : "false"}
                onMouseEnter={() => {
                  setActiveIdx(idx);
                  setIsHovering(true);
                }}
                onFocus={() => {
                  setActiveIdx(idx);
                  setIsHovering(true);
                }}
                onBlur={() => setIsHovering(false)}
                onClick={() => {
                  setActiveIdx(idx);
                  setIsHovering(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setActiveIdx((prev) => (prev + 1) % cards.length);
                    setIsHovering(true);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setActiveIdx((prev) => (prev - 1 + cards.length) % cards.length);
                    setIsHovering(true);
                  }
                }}
                className="review-fan-card"
                style={{
                  zIndex,
                  transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotate}deg) scale(${scale})`,
                }}
              >
                <ReviewCardBody review={r} active={isActive} compact />
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile: Tap-friendly single card + prev/next + indicator pills (0px overflow) */}
      <div className="md:hidden space-y-3">
        <ReviewCardBody review={cards[activeIdx] ?? cards[0]!} active />
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveIdx((prev) => (prev - 1 + cards.length) % cards.length)}
            aria-label="Previous review"
            className="w-9 h-9 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-1.5" role="group" aria-label="Select review">
            {cards.map((r, idx) => (
              <button
                key={r.id}
                type="button"
                aria-label={`Show review ${idx + 1} by ${r.author}`}
                aria-pressed={idx === activeIdx}
                onClick={() => setActiveIdx(idx)}
                className={`h-2 rounded-full transition-colors cursor-pointer ${
                  idx === activeIdx
                    ? "w-6 bg-[var(--brand-primary-aa)]"
                    : "w-2 bg-[var(--border-strong)]"
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setActiveIdx((prev) => (prev + 1) % cards.length)}
            aria-label="Next review"
            className="w-9 h-9 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Desktop pill selector synced with fanned cards */}
      <div className="hidden md:flex items-center justify-center gap-2">
        {cards.map((r, idx) => (
          <button
            key={r.id}
            type="button"
            aria-label={`Focus review ${idx + 1} by ${r.author}`}
            aria-pressed={idx === activeIdx}
            onClick={() => {
              setActiveIdx(idx);
              setIsHovering(true);
            }}
            className={`h-2 rounded-full transition-colors cursor-pointer ${
              idx === activeIdx
                ? "w-7 bg-[var(--brand-primary-aa)]"
                : "w-2 bg-[var(--border-strong)] hover:bg-[var(--text-muted)]"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

function ReviewCardBody({
  review,
  active = false,
  compact = false,
}: {
  review: VerifiedReview;
  active?: boolean;
  compact?: boolean;
}) {
  return (
    <article
      className={`h-full rounded-[var(--radius-lg)] border bg-[var(--bg-elevated)] p-4 sm:p-5 flex flex-col justify-between gap-3 ${
        active
          ? "border-[var(--brand-primary)]"
          : "border-[var(--border-subtle)]"
      }`}
      style={{
        boxShadow: active ? "var(--shadow-modal)" : "var(--shadow-float)",
      }}
    >
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span
            role="img"
            className="inline-flex items-center gap-0.5"
            aria-label={`${review.rating} out of 5 stars`}
          >
            {Array.from({ length: review.rating }).map((_, idx) => (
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
        <p className={`text-[var(--text-primary)] leading-relaxed ${compact ? "text-[12.5px]" : "text-[13.5px]"}`}>
          &ldquo;{review.comment}&rdquo;
        </p>
      </div>

      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-2.5">
        {review.productImage && (
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[var(--radius-sm)] shoe-mat border border-[var(--border-subtle)] flex items-center justify-center p-1 shrink-0">
              <img
                src={review.productImage}
                alt={review.productName ?? "Reviewed shoe"}
                loading="lazy"
                className="w-full h-full object-contain shoe-cutout-img"
              />
            </div>
            {review.productPath ? (
              <Link
                to={review.productPath}
                onClick={(e) => e.stopPropagation()}
                className="text-[11.5px] font-semibold brand-link hover:underline line-clamp-1"
              >
                {review.productName ?? "View Pair"}
              </Link>
            ) : (
              <span className="text-[11.5px] font-semibold text-[var(--text-secondary)] line-clamp-1">
                {review.productName}
              </span>
            )}
          </div>
        )}
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)] truncate">
            {review.author}{" "}
            <span className="font-normal text-[var(--text-muted)]">({review.city})</span>
          </span>
          <span className="font-mono text-[var(--text-muted)] shrink-0">
            {formatDateWib(review.dateIso)}
          </span>
        </div>
      </div>
    </article>
  );
}

export function HomePage({ wishlist, onToggleWishlist }: HomePageProps) {
  const { liveMode, products: ctxProducts, authStatus, addToCart } = useCustomer();
  const navigate = useNavigate();
  const location = useLocation();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [exploreFilter, setExploreFilter] = useState<string>("all");
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [liveFlashSale, setLiveFlashSale] = useState<LiveFlashSale | null>(null);
  const [liveFlashChecked, setLiveFlashChecked] = useState(!liveMode);
  const [liveReviews, setLiveReviews] = useState<VerifiedReview[]>([]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .getActiveFlashSale()
      .then((res) => {
        if (active) setLiveFlashSale(res.flashSale);
      })
      .catch(() => {
        if (active) setLiveFlashSale(null);
      })
      .finally(() => {
        if (active) setLiveFlashChecked(true);
      });

    customerLiveApi
      .getFeaturedReviews()
      .then((res) => {
        if (!active) return;
        setLiveReviews(
          res.reviews.map((r) => ({
            id: r.id,
            productId: r.productId,
            productName: r.productName,
            productImage: r.productImage,
            productPath: r.productPath,
            author: r.author,
            city: r.city,
            rating: r.rating,
            dateIso: r.dateIso,
            verified: r.verified,
            sizeBought: "Verified",
            comment: r.comment,
          }))
        );
      })
      .catch(() => {
        if (active) setLiveReviews([]);
      });
    return () => {
      active = false;
    };
  }, [liveMode]);

  const catalogSource = liveMode ? ctxProducts : ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS;
  const activeFlashEndsAt = liveMode
    ? (liveFlashSale?.endsAt ?? null)
    : SEED_ACTIVE_FLASH_SALE.endsAt;
  const countdown = useCountdown(activeFlashEndsAt);

  const heroPrimary = catalogSource[0] ?? SEED_PRODUCTS[0]!;
  const heroSecondary = catalogSource[5] ?? catalogSource[1] ?? catalogSource[0] ?? SEED_PRODUCTS[1]!;

  const latestReleases = useMemo(() => {
    const pick = catalogSource.slice(4, 8);
    return pick.length >= 4 ? pick : catalogSource.slice(0, 4);
  }, [catalogSource]);

  const exploreItems = useMemo(
    () => catalogSource.filter((p) => matchesExploreChip(p, exploreFilter)).slice(0, 8),
    [catalogSource, exploreFilter]
  );

  // Flash sale products use real mathematically accurate integer IDR prices from product variants
  const flashSaleProducts = useMemo(() => {
    const targetIds = liveMode
      ? (liveFlashSale?.targetProductIds ?? [])
      : SEED_ACTIVE_FLASH_SALE.targetProductIds;
    const targeted =
      targetIds.length > 0
        ? catalogSource.filter((p) => targetIds.includes(p.id))
        : [];
    const discounted = catalogSource.filter((p) =>
      p.variants.some((v) => v.salePriceIdr && v.salePriceIdr < v.priceIdr)
    );
    const chosen = targeted.length >= 4 ? targeted : discounted.length > 0 ? discounted : catalogSource;
    return chosen.slice(0, 4);
  }, [catalogSource, liveMode, liveFlashSale]);

  const reviewCards = liveMode ? liveReviews : CUSTOMER_REVIEWS;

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

          {/* 1. Editorial Asymmetric Hero */}
          <section
            className="border-b border-[var(--border-subtle)]"
            style={{ background: "var(--hero-gradient)" }}
          >
            <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-10 sm:py-14 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
              <div className="lg:col-span-5 space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-full bg-[var(--bg-peach)] border border-[var(--border-strong)] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
                    20-Pair Drop · Studio Collection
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
                  Curated court, running, skate, boot, and slip-on silhouettes shipped across Indonesia in integer Rupiah.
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
                  className="sm:col-span-7 group relative rounded-[var(--radius-xl)] border border-[var(--border-strong)] shoe-mat overflow-hidden p-6 sm:p-7 flex flex-col justify-between min-h-[280px] sm:min-h-[348px]"
                >
                  {/* Subtle AUS watermark pinned safely inside upper-left backdrop — never overlaps Shop →, card text, or white leather */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 280 96"
                    className="pointer-events-none select-none absolute left-5 top-10 w-[140px] sm:w-[175px] text-[#1F1612] opacity-[0.04]"
                  >
                    <text
                      x="0"
                      y="76"
                      textAnchor="start"
                      fill="currentColor"
                      fontWeight="800"
                      fontSize="94"
                      letterSpacing="-4"
                      fontFamily="var(--font-display)"
                    >
                      AUS
                    </text>
                  </svg>
                  <div className="flex items-center justify-between gap-2 relative z-10">
                    <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#59483D]">
                      Featured Drop
                    </span>
                    <span className="font-mono-num text-[12px] font-semibold text-[#C41630]">
                      {formatIdr(heroPrimary.variants[0]?.salePriceIdr ?? heroPrimary.variants[0]?.priceIdr ?? 0)}
                    </span>
                  </div>
                  <img
                    src={heroPrimary.images[0]}
                    alt={heroPrimary.name}
                    className="relative z-10 w-full max-h-[228px] object-contain shoe-cutout-img my-2 group-hover:scale-[1.04] transition-transform duration-200"
                  />
                  <div className="relative z-10 flex items-center justify-between gap-2 pt-2 border-t border-[#1F1612]/10">
                    <span className="text-[13.5px] font-bold text-[#1F1612] truncate">
                      {heroPrimary.name}
                    </span>
                    <span className="text-[12px] font-semibold text-[#C41630] shrink-0">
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
                  className="sm:col-span-5 group rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 flex flex-col justify-between min-h-[240px] sm:min-h-[300px]"
                  style={{ boxShadow: "var(--shadow-float)" }}
                >
                  <span className="self-start rounded-full bg-[var(--bg-peach)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    {heroSecondary.brand}
                  </span>
                  <div className="rounded-[var(--radius-md)] shoe-mat p-3 my-3 flex items-center justify-center">
                    <img
                      src={heroSecondary.images[0]}
                      alt={heroSecondary.name}
                      className="w-full max-h-[168px] object-contain shoe-cutout-img group-hover:-rotate-3 group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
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

          {/* 2. Crimson Seasonal Promo Banner (Active coupon ALPHA10) */}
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

          {/* 3. Peach FLASH SALE Band (Moved directly beneath Crimson Promo Banner) */}
          <section
            id="flash-sale"
            data-testid="flash-sale-band"
            className="bg-[var(--bg-peach)] border-y border-[var(--border-subtle)] py-10"
          >
            <div className="mx-auto max-w-[1320px] px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-3 space-y-3">
                <h2 className="font-display text-[28px] font-extrabold leading-none tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                  Flash Sale
                </h2>
                <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                  {countdown.expired && liveFlashChecked
                    ? "Next drop scheduling soon"
                    : "Limited time only · Verified IDR discounts"}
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
                {activeFlashEndsAt && (
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    Ends {formatDateWib(activeFlashEndsAt, true)}
                  </p>
                )}
              </div>

              <div className="lg:col-span-9 grid grid-cols-2 lg:grid-cols-4 gap-4">
                {flashSaleProducts.map((p) => {
                  const saleVariant =
                    p.variants.find((v) => v.salePriceIdr && v.salePriceIdr < v.priceIdr) ?? p.variants[0]!;
                  const original = saleVariant.priceIdr;
                  const sale = saleVariant.salePriceIdr ?? original;
                  const pct = original > sale ? Math.round(((original - sale) / original) * 100) : 0;
                  const totalLeft = p.variants.reduce((acc, v) => acc + v.stockAvailable, 0);
                  const stockBarPct = Math.min(100, Math.max(12, Math.round((totalLeft / 60) * 100)));
                  const path = buildProductPath(p.brandOrigin, p.seoSlug, p.publicIds.idA, p.publicIds.idB);
                  return (
                    <Link
                      key={p.id}
                      to={path}
                      className="group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 flex flex-col justify-between gap-3 hover:border-[var(--border-strong)] transition-colors"
                    >
                      <div className="relative rounded-[var(--radius-md)] shoe-mat flex items-center justify-center p-3 overflow-hidden aspect-[4/3]">
                        <img
                          src={p.images[0]}
                          alt={p.name}
                          loading="lazy"
                          className="w-full h-full object-contain shoe-cutout-img group-hover:scale-105 transition-transform duration-200"
                        />
                        {pct > 0 && (
                          <span className="absolute top-2 right-2 rounded-full bg-[var(--brand-primary-aa)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-on-brand)] font-mono-num">
                            -{pct}%
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                          {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"}
                        </p>
                        <h3 className="font-semibold text-[var(--text-primary)] text-[13px] line-clamp-1">
                          {p.name}
                        </h3>
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="font-mono-num font-bold brand-link text-[13px]">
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

          {/* 4. 3-Column Category Feature Strip */}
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
                  <div className="w-[116px] sm:w-[132px] shoe-mat border-l border-[var(--border-subtle)] flex items-center justify-center p-2.5 shrink-0">
                    <img
                      src={cat.img}
                      alt=""
                      className="w-full h-full max-h-[90px] object-contain shoe-cutout-img group-hover:scale-105 transition-transform duration-200"
                    />
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* 5. LATEST RELEASES Editorial Row */}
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
                  Handpicked studio silhouettes ready to ship from Jakarta.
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

          {/* 6. EXPLORE ALL SNEAKERS Interactive Catalog Section */}
          <section className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6">
            <div className="text-center space-y-2">
              <h2 className="font-display text-[26px] sm:text-[30px] font-extrabold tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                Explore All Sneakers
              </h2>
              <p className="text-[14px] text-[var(--text-secondary)]">
                Browse our 20-pair lineup by fit, style, and origin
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

          {/* 7. WHAT THE COMMUNITY IS SAYING — Interactive Fanned Review Cards */}
          <section
            id="community-reviews"
            data-testid="fanned-reviews-section"
            className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6"
          >
            <div className="text-center max-w-xl mx-auto space-y-1.5">
              <h2 className="font-display text-[26px] sm:text-[30px] font-extrabold leading-tight tracking-[-0.02em] text-[var(--text-primary)] uppercase">
                What the Community Is Saying
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Hover, focus, or tap any card to lift verified 5-star reviews from Indonesian buyers.
              </p>
            </div>
            <FannedReviewDeck reviews={reviewCards} />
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
