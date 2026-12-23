import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MessageSquare,
  ShieldCheck,
  Star,
  Tag,
  Truck,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import { getPriceDisplay } from "@aus/shared/utils/format";
import { ProductCardSkeleton, StatusBadge } from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { buildProductPath, formatDateWib, formatIdr } from "@common/format";
import {
  CUSTOMER_REVIEWS,
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_PRODUCTS,
  type VerifiedReview,
} from "../data/mockData";
import { computeFlashCountdown } from "../data/storefrontHelpers";
import { useCustomer } from "../context/CustomerContext";
import { buildLoginRedirectPath } from "../components/RequireCustomerAuth";
import { ProductCard, type EditorialBadgeKind } from "../components/ProductCard";
import {
  customerLiveApi,
  type LiveFlashSale,
  type LivePublicCoupon,
} from "../services/liveClient";

interface HomePageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}

const TOP_BRANDS = [
  { name: "Nike", slug: "Nike", src: "/media/brands/nike.webp", width: 183, height: 96, cls: "h-6 sm:h-7" },
  { name: "Adidas", slug: "Adidas", src: "/media/brands/adidas.webp", width: 98, height: 96, cls: "h-8 sm:h-9" },
  { name: "Puma", slug: "Puma", src: "/media/brands/puma.webp", width: 194, height: 96, cls: "h-6 sm:h-7" },
  { name: "ASICS", slug: "ASICS", src: "/media/brands/asics.webp", width: 240, height: 78, cls: "h-5 sm:h-6" },
  { name: "New Balance", slug: "New Balance", src: "/media/brands/new-balance.webp", width: 172, height: 96, cls: "h-7 sm:h-9" },
  { name: "Vans", slug: "Vans", src: "/media/brands/vans.webp", width: 240, height: 82, cls: "h-5 sm:h-6" },
  { name: "Converse", slug: "Converse", src: "/media/brands/converse.webp", width: 143, height: 96, cls: "h-7 sm:h-9" },
  { name: "Salomon", slug: "Salomon", src: "/media/brands/salomon.webp", width: 238, height: 96, cls: "h-5 sm:h-6" },
] as const;

const TRUST_STRIP_ITEMS = [
  {
    key: "authentic",
    icon: ShieldCheck,
    title: "Verified Authentic",
    desc: "Curated local & imported pairs",
  },
  {
    key: "shipping",
    icon: Truck,
    title: "Nationwide Shipping",
    desc: "Insured delivery across Indonesia",
  },
  {
    key: "pricing",
    icon: Tag,
    title: "Transparent IDR Pricing",
    desc: "Final Rupiah, no surprise fees",
  },
  {
    key: "chat",
    icon: MessageSquare,
    title: "Size Help via Chat",
    desc: "Ask Admin before you order",
  },
] as const;

function buildPromoSlides(alpha10: LivePublicCoupon | null) {
  const discountLabel =
    alpha10?.discountType === "fixed_idr"
      ? `${formatIdr(alpha10.discountValue)} OFF`
      : `${alpha10?.discountValue ?? 10}% OFF`;
  const minOrderLabel = formatIdr(alpha10?.minOrderIdr ?? 500000);
  const maxDiscountCap =
    alpha10?.maxDiscountIdr != null ? `Capped at ${formatIdr(alpha10.maxDiscountIdr)}` : null;
  const perUserCap =
    alpha10?.perUserLimit != null
      ? `${alpha10.perUserLimit} use per customer`
      : null;
  const finePrint = [maxDiscountCap, perUserCap].filter(Boolean).join(" · ") || "Valid while active";

  return [
    {
      id: "slide-alpha10-street",
      src: "/media/landing/hero-2.webp",
      alt: "Black suede sneakers walking on city sidewalk",
      objectPos: "object-[72%_88%]",
      eyebrow: "LIMITED VOUCHER",
      headline: discountLabel,
      subtitle: `Min. order ${minOrderLabel} · Local & imported pairs`,
      finePrint,
      couponCode: alpha10?.code ?? "ALPHA10",
      ctaLabel: "Shop Eligible Pairs",
      ctaTo: "/catalog",
    },
    {
      id: "slide-court-rotation",
      src: "/media/landing/hero-3.webp",
      alt: "Editorial look at fresh court and lifestyle sneakers",
      objectPos: "object-[center_72%]",
      eyebrow: "NEW ROTATION",
      headline: "Fresh Silhouettes Weekly",
      subtitle: "Transparent IDR pricing with fast Jakarta dispatch and 7-day size exchanges.",
      finePrint: "Curated court, running, skate & trail pairs",
      couponCode: null as string | null,
      ctaLabel: "Browse Catalog",
      ctaTo: "/catalog",
    },
    {
      id: "slide-limited-edition",
      src: "/media/landing/hero-4.webp",
      alt: "Close-up of curated sneaker pairs styled outdoors",
      objectPos: "object-[center_72%]",
      eyebrow: "VERIFIED PAIRS",
      headline: "Built For Every Mile",
      subtitle: "Heritage runners to everyday skate classics with EU/US/UK/CM sizing guides.",
      finePrint: "Double-boxed insured delivery nationwide",
      couponCode: null as string | null,
      ctaLabel: "Explore Flash Sale",
      ctaTo: "/catalog?onSaleOnly=true",
    },
  ];
}

const CATEGORY_STRIPS = [
  {
    key: "men",
    title: "Men's Sneakers",
    desc: "Trail runners, court classics, and leather boots built for everyday rotation.",
    frontImg: "/media/landing/men-1.webp",
    backImg: "/media/landing/men-2.webp",
    frontAlt: "Men's trail running sneakers worn outdoors",
    backAlt: "Men's lifestyle sneakers close-up",
    to: "/catalog?gender=men",
  },
  {
    key: "women",
    title: "Women's Sneakers",
    desc: "Low-profile suede, plush road runners, and clean minimalist court leather.",
    frontImg: "/media/landing/women-1.webp",
    backImg: "/media/landing/women-2.webp",
    frontAlt: "Women's red suede sneakers walking on cobblestone",
    backAlt: "Women's everyday sneakers styled casually",
    to: "/catalog?gender=women",
  },
  {
    key: "kids",
    title: "Kids & Unisex",
    desc: "Durable skate silhouettes, junior classics, and easy-wear pairs for all ages.",
    frontImg: "/media/landing/kids-1.webp",
    backImg: "/media/landing/kids-2.webp",
    frontAlt: "Kids black strap sneakers on playground court",
    backAlt: "Kids and unisex casual sneakers",
    to: "/catalog?gender=kids",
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
  const [tick, setTick] = useState(() => computeFlashCountdown(endsAtIso, Date.now()));
  useEffect(() => {
    setTick(computeFlashCountdown(endsAtIso, Date.now()));
    if (!endsAtIso) return;
    const id = window.setInterval(
      () => setTick(computeFlashCountdown(endsAtIso, Date.now())),
      1000
    );
    return () => window.clearInterval(id);
  }, [endsAtIso]);
  return tick;
}

function TopBrandsStrip() {
  return (
    <section
      aria-label="Top brands available"
      data-testid="top-brands-strip"
      className="w-full bg-white dark:bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] py-6 sm:py-7"
    >
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-4">
        <p className="text-center text-[11px] font-bold uppercase tracking-[0.14em] text-[#665b53] dark:text-[var(--text-muted)]">
          Top Brands Available
        </p>
        <ul className="grid grid-cols-4 lg:grid-cols-8 gap-x-5 gap-y-5 items-center justify-items-center">
          {TOP_BRANDS.map((brand) => (
            <li key={brand.name} className="w-full flex items-center justify-center">
              <Link
                to={`/catalog?brand=${encodeURIComponent(brand.slug)}`}
                state={{ scrollTop: true }}
                aria-label={`Browse ${brand.name} sneakers`}
                data-testid={`brand-logo-${brand.slug.toLowerCase().replace(/\s+/g, "-")}`}
                className="inline-flex items-center justify-center px-2 py-1.5 rounded-[var(--radius-md)] opacity-85 hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              >
                <img
                  src={brand.src}
                  alt={brand.name}
                  width={brand.width}
                  height={brand.height}
                  loading="lazy"
                  decoding="async"
                  className={`brand-logo-img w-auto max-w-full object-contain ${brand.cls}`}
                />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function PromoCarousel({ alpha10Coupon }: { alpha10Coupon: LivePublicCoupon | null }) {
  const slides = useMemo(() => buildPromoSlides(alpha10Coupon), [alpha10Coupon]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    if (paused) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [paused, slides.length]);

  const goPrev = () =>
    setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);
  const goNext = () =>
    setActiveSlide((prev) => (prev + 1) % slides.length);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Clipboard unavailable in restricted contexts; still give feedback
    }
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured seasonal promotions"
      data-testid="promo-carousel"
      className="mx-auto max-w-[1320px] px-4 sm:px-6"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
    >
      <div
        className="relative rounded-[20px] overflow-hidden border border-[var(--border-subtle)] bg-[#F5F1EC] dark:bg-[var(--bg-elevated)] w-full min-h-[340px] sm:min-h-[360px] lg:min-h-[390px]"
        style={{ boxShadow: "0 12px 32px -16px rgba(31, 22, 18, 0.16)" }}
      >
        {slides.map((slide, idx) => {
          const isActive = idx === activeSlide;
          const isCopied = slide.couponCode !== null && copiedCode === slide.couponCode;
          return (
            <div
              key={slide.id}
              aria-hidden={!isActive}
              data-active={isActive ? "true" : "false"}
              className={`grid grid-cols-1 md:grid-cols-12 w-full transition-opacity duration-400 ease-out ${
                isActive
                  ? "relative opacity-100 z-10 min-h-[340px] sm:min-h-[360px] lg:min-h-[390px]"
                  : "absolute inset-0 opacity-0 z-0 pointer-events-none"
              }`}
            >
              {/* Left Voucher / Editorial Panel */}
              <div className="md:col-span-7 relative flex flex-col justify-center px-10 sm:px-14 lg:px-16 py-9 sm:py-11 bg-[#F5F1EC] dark:bg-[var(--bg-elevated)] md:border-r md:border-dashed md:border-[var(--border-strong)]">
                {/* Perforation notches (desktop ticket aesthetic) */}
                <span
                  aria-hidden="true"
                  className="hidden md:block absolute -right-3 -top-3 w-6 h-6 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)] z-20"
                />
                <span
                  aria-hidden="true"
                  className="hidden md:block absolute -right-3 -bottom-3 w-6 h-6 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)] z-20"
                />

                <div className="max-w-lg space-y-3 sm:space-y-4">
                  <span className="inline-flex items-center rounded-full bg-[#B91C1C] px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-white">
                    {slide.eyebrow}
                  </span>
                  <h2
                    className={`font-display font-extrabold tracking-[-0.03em] text-[#171210] dark:text-[var(--text-primary)] leading-[1.02] ${
                      slide.couponCode
                        ? "text-[44px] sm:text-[62px] lg:text-[72px]"
                        : "text-[30px] sm:text-[40px] lg:text-[46px]"
                    }`}
                  >
                    {slide.headline}
                  </h2>
                  <p className="text-[14.5px] sm:text-[17px] font-medium text-[#2C241E] dark:text-[var(--text-secondary)] leading-snug">
                    {slide.subtitle}
                  </p>
                  <p className="text-[12px] text-[#5C5046] dark:text-[var(--text-muted)]">
                    {slide.finePrint}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1.5">
                    {slide.couponCode && (
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(slide.couponCode!)}
                        tabIndex={isActive ? 0 : -1}
                        data-testid="promo-copy-alpha10"
                        aria-label={
                          isCopied
                            ? `Copied coupon code ${slide.couponCode}`
                            : `Copy coupon code ${slide.couponCode}`
                        }
                        className="inline-flex items-center gap-2 h-11 px-5 rounded-full border border-dashed border-[#171210]/50 dark:border-[var(--border-strong)] bg-white/80 dark:bg-[var(--bg-surface)] hover:bg-white dark:hover:bg-[var(--bg-muted)] text-[#171210] dark:text-[var(--text-primary)] font-mono text-[13.5px] font-bold tracking-[0.04em] transition-colors cursor-pointer"
                      >
                        <span>{isCopied ? "COPIED" : slide.couponCode}</span>
                        {isCopied ? (
                          <Check className="w-4 h-4 text-[#166534] dark:text-[#86EFAC]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-4 h-4 opacity-80" aria-hidden="true" />
                        )}
                      </button>
                    )}
                    <Link
                      to={slide.ctaTo}
                      tabIndex={isActive ? 0 : -1}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[#181311] hover:bg-[#2B221E] dark:bg-[#FAF2E8] dark:hover:bg-[#FFF2D8] text-white dark:text-[#181311] text-[13px] font-bold transition-colors"
                    >
                      {slide.ctaLabel}
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </div>

              {/* Right Full-Bleed Sneaker Lifestyle Photo */}
              <div className="md:col-span-5 relative aspect-[16/10] md:aspect-auto md:min-h-[360px] lg:min-h-[390px] overflow-hidden bg-[#261E19]">
                <img
                  src={slide.src}
                  alt={slide.alt}
                  width={1600}
                  height={900}
                  loading={idx === 0 ? "eager" : "lazy"}
                  className={`absolute inset-0 w-full h-full object-cover ${slide.objectPos}`}
                />
              </div>
            </div>
          );
        })}

        {/* Semi-transparent Prev / Next Chevrons */}
        <button
          type="button"
          onClick={goPrev}
          aria-label="Previous slide"
          data-testid="carousel-prev"
          className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 z-20 inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#15110F]/45 hover:bg-[#15110F]/75 text-white border border-white/25 backdrop-blur-sm transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={goNext}
          aria-label="Next slide"
          data-testid="carousel-next"
          className="absolute right-2 sm:right-3 top-1/2 -translate-y-1/2 z-20 inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#15110F]/45 hover:bg-[#15110F]/75 text-white border border-white/25 backdrop-blur-sm transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Bottom-left Half-Transparent Indicator Dots */}
        <div
          className="absolute bottom-3 left-10 sm:left-14 lg:left-16 z-20 flex items-center gap-2"
          role="group"
          aria-label="Slide pagination"
        >
          {slides.map((slide, idx) => {
            const isCurrent = idx === activeSlide;
            return (
              <button
                key={slide.id}
                type="button"
                aria-label={`Go to slide ${idx + 1}`}
                aria-pressed={isCurrent}
                data-testid={`carousel-dot-${idx}`}
                onClick={() => setActiveSlide(idx)}
                className={`h-2 rounded-full border border-black/25 transition-all cursor-pointer ${
                  isCurrent
                    ? "w-6 bg-[#181311]/75 dark:bg-white/85"
                    : "w-2 bg-[#181311]/35 hover:bg-[#181311]/60 dark:bg-white/40 dark:hover:bg-white/75"
                }`}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}

function TrustBenefitsStrip() {
  return (
    <section
      aria-label="Why shop with Alpha Universal Sneakers"
      data-testid="home-trust-strip"
      className="mx-auto max-w-[1320px] px-4 sm:px-6 py-7 sm:py-8"
    >
      <ul className="grid grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6">
        {TRUST_STRIP_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.key} className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex items-center justify-center w-9 h-9 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] shrink-0">
                <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[13.5px] font-bold text-[var(--text-primary)] leading-tight">
                  {item.title}
                </p>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)] leading-snug">
                  {item.desc}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CategoryAccordionStrips() {
  const [activeKey, setActiveKey] = useState<string>("men");

  return (
    <section
      aria-label="Shop by category"
      data-testid="category-accordion-section"
      className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-5"
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-[24px] sm:text-[28px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Shop by Category
          </h2>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Hover, focus, or tap a collection to fan out the lookbook.
          </p>
        </div>
      </div>

      <div className="cat-accordion-group">
        {CATEGORY_STRIPS.map((cat) => {
          const isActive = activeKey === cat.key;
          return (
            <Link
              key={cat.key}
              to={cat.to}
              state={{ scrollTop: true }}
              data-testid={`category-strip-${cat.key}`}
              data-active={isActive ? "true" : "false"}
              onMouseEnter={() => setActiveKey(cat.key)}
              onFocus={() => setActiveKey(cat.key)}
              onClick={() => setActiveKey(cat.key)}
              className={`cat-accordion-item group relative rounded-[var(--radius-xl)] border overflow-hidden p-5 sm:p-7 flex flex-col justify-end min-h-[260px] md:min-h-0 bg-[#15110F] ${
                isActive
                  ? "border-[#FFF2D8]/80"
                  : "border-[var(--border-strong)]"
              }`}
            >
              {/* Full-bleed background photos (primary + fanned secondary layer on hover/focus) */}
              <img
                src={cat.frontImg}
                alt={cat.frontAlt}
                width={1100}
                height={619}
                loading="lazy"
                className="cat-bg-layer cat-bg-front absolute inset-0 w-full h-full object-cover object-[center_72%]"
              />
              <img
                src={cat.backImg}
                alt=""
                aria-hidden="true"
                width={1100}
                height={619}
                loading="lazy"
                className="cat-bg-layer cat-bg-back absolute inset-0 w-full h-full object-cover object-[center_72%] pointer-events-none"
              />
              {/* WCAG 2.1 AA contrast scrim */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    "linear-gradient(180deg, rgba(21,17,15,0.14) 0%, rgba(21,17,15,0.52) 48%, rgba(21,17,15,0.90) 100%)",
                }}
              />

              <div className="relative z-10 space-y-1.5 max-w-xs">
                <h3 className="font-display text-[22px] sm:text-[24px] font-bold text-[#FFFFFF] leading-tight">
                  {cat.title}
                </h3>
                <p className="text-[12.5px] sm:text-[13.5px] text-[#F5EDE4] leading-relaxed line-clamp-2">
                  {cat.desc}
                </p>
                <span className="inline-flex items-center gap-1.5 pt-1 text-[13px] font-semibold text-[#FFE5BF] group-hover:underline">
                  Explore
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function FannedReviewDeck({ reviews }: { reviews: VerifiedReview[] }) {
  const cards = reviews.slice(0, 5);
  const centerIdx = Math.floor((cards.length - 1) / 2);
  const [activeIdx, setActiveIdx] = useState<number>(centerIdx);
  const [isHovering, setIsHovering] = useState<boolean>(false);

  if (cards.length === 0) {
    return (
      <p className="text-[13px] text-[var(--text-muted)] text-center">
        Verified buyer reviews will appear here after deliveries complete.
      </p>
    );
  }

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
          aria-label="Verified customer experience reviews"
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

      {/* Mobile: Tap-friendly single card + prev/next + indicator pills */}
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
        active ? "border-[var(--brand-primary)]" : "border-[var(--border-subtle)]"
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
                {review.productName ?? "View Product"}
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
            {review.author}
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
  const [exploreFilter, setExploreFilter] = useState<string>("all");
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [liveFlashSale, setLiveFlashSale] = useState<LiveFlashSale | null>(null);
  const [liveFlashChecked, setLiveFlashChecked] = useState(!liveMode);
  const [liveReviews, setLiveReviews] = useState<VerifiedReview[]>([]);
  const [liveAlpha10, setLiveAlpha10] = useState<LivePublicCoupon | null>(null);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .listCoupons()
      .then((res) => {
        if (!active) return;
        const match = res.coupons.find((c) => c.code.toUpperCase() === "ALPHA10") ?? res.coupons[0] ?? null;
        setLiveAlpha10(match);
      })
      .catch(() => {
        if (active) setLiveAlpha10(null);
      });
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

  const alpha10Coupon: LivePublicCoupon | null = useMemo(() => {
    if (liveMode) return liveAlpha10;
    const found = SEED_COUPONS.find((c) => c.code.toUpperCase() === "ALPHA10");
    if (!found) return null;
    return {
      code: found.code,
      termsSummary: found.termsSummary,
      discountType: found.discountType,
      discountValue: found.discountValue,
      maxDiscountIdr: found.maxDiscountIdr ?? null,
      minOrderIdr: found.minOrderIdr,
      scopeOrigin: found.scopeOrigin ?? null,
      scopeGender: found.scopeGender ?? null,
      scopeBrand: found.scopeBrand ?? null,
      perUserLimit: found.perUserLimit,
      startsAt: found.startsAt,
      expiresAt: found.expiresAt,
    };
  }, [liveMode, liveAlpha10]);

  const catalogSource = liveMode ? ctxProducts : ctxProducts.length > 0 ? ctxProducts : SEED_PRODUCTS;
  const activeFlashEndsAt = liveMode
    ? (liveFlashSale?.endsAt ?? null)
    : SEED_ACTIVE_FLASH_SALE.endsAt;
  const countdown = useCountdown(activeFlashEndsAt);

  const latestReleases = useMemo(() => {
    const pick = catalogSource.slice(4, 8);
    return pick.length >= 4 ? pick : catalogSource.slice(0, 4);
  }, [catalogSource]);

  const exploreItems = useMemo(
    () => catalogSource.filter((p) => matchesExploreChip(p, exploreFilter)).slice(0, 8),
    [catalogSource, exploreFilter]
  );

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
      navigate(buildLoginRedirectPath(location.pathname, location.search, "cart"));
      return;
    }
    addToCart(product.id, inStockVariant.id);
    setQuickToast(`Added ${product.name} (EU ${inStockVariant.sizeEu}) to cart.`);
    window.setTimeout(() => setQuickToast(null), 2400);
  };

  return (
    <div className="pb-6">
      {quickToast && (
        <div
          role="status"
          className="fixed bottom-20 right-5 z-50 rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] px-4 py-2 text-[12px] font-semibold"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          {quickToast}
        </div>
      )}

      {/* 1. Editorial Photographic Hero (#4 — LCP optimized, zero overlapping watermark) */}
      <section className="relative overflow-hidden bg-[#191310] min-h-[420px] sm:min-h-[500px] lg:min-h-[540px] flex items-center">
        <img
          src="/media/landing/hero-1.webp"
          alt="White leather everyday sneakers worn against concrete architecture"
          width={1600}
          height={900}
          fetchPriority="high"
          loading="eager"
          decoding="sync"
          className="absolute inset-0 w-full h-full object-cover object-[72%_85%]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(95deg, rgba(21,17,15,0.88) 0%, rgba(21,17,15,0.68) 42%, rgba(21,17,15,0.16) 76%, rgba(21,17,15,0.08) 100%)",
          }}
        />
        <div className="relative z-10 mx-auto max-w-[1320px] w-full px-4 sm:px-6 py-14 sm:py-20">
          <div className="max-w-lg space-y-5">
            <span className="inline-flex items-center rounded-full bg-[#FFF2D8] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[#1F1612]">
              20-Pair Drop · Studio Collection
            </span>
            <h1 className="font-display text-[42px] sm:text-[54px] lg:text-[62px] font-bold leading-[1.02] tracking-[-0.03em] text-white uppercase">
              Step Up
              <br />
              Your
              <br />
              Everyday
            </h1>
            <p className="text-[14.5px] sm:text-[15.5px] text-[#F5EDE4] max-w-md leading-relaxed">
              Curated court, running, skate, boot, and slip-on silhouettes shipped across Indonesia in integer Rupiah.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/catalog?onSaleOnly=true"
                className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[#C41630] hover:bg-[#A81228] text-white text-[13px] font-semibold transition-colors"
              >
                Explore New Drops
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/catalog"
                className="inline-flex items-center gap-2 h-11 px-5 rounded-full border border-white/40 bg-[#15110F]/45 hover:bg-[#15110F]/70 text-white text-[13px] font-semibold backdrop-blur-sm transition-colors"
              >
                View Catalog
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Gap 1: Full-width Top Brands Strip (flush below Hero) */}
      <TopBrandsStrip />

      {/* 2. Voucher / Advertising Split-Card Carousel (ALPHA10 first slide, 3s rotation) */}
      <div className="pt-8">
        <PromoCarousel alpha10Coupon={alpha10Coupon} />
      </div>

      {/* Gap 2: 4-Column Trust Benefits Strip */}
      <TrustBenefitsStrip />

      {/* 3. Crimson FLASH SALE Card (Wave 4 redesign) */}
      <section
        id="flash-sale"
        data-testid="flash-sale-band"
        className="mx-auto max-w-[1320px] px-4 sm:px-6"
      >
        <div
          className="relative overflow-hidden rounded-[22px] p-6 sm:p-8 lg:p-9 text-white"
          style={{
            background: "linear-gradient(135deg, #D11131 0%, #C8102E 52%, #9E0B22 100%)",
            boxShadow: "0 18px 40px -18px rgba(158, 11, 34, 0.45)",
          }}
        >
          {/* Decorative large outlined watermark behind product grid */}
          <div
            aria-hidden="true"
            className="flash-sale-watermark pointer-events-none select-none hidden lg:flex flex-col justify-between absolute inset-y-2 left-[24%] right-[-2%] font-display font-extrabold uppercase leading-[0.86] tracking-[-0.03em] text-[104px] xl:text-[118px] overflow-hidden"
          >
            <span>FLASH SALE DROP</span>
            <span>FLASH SALE DROP</span>
          </div>

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center gap-6 lg:gap-8">
            {/* Left Countdown Column */}
            <div className="lg:w-[235px] xl:w-[248px] shrink-0 space-y-4">
              <span className="inline-flex items-center rounded-full bg-white px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#B30E29]">
                Limited Time Drop
              </span>
              <h2 className="font-display text-[36px] sm:text-[42px] font-extrabold leading-[0.98] tracking-[-0.02em] uppercase text-white max-w-[155px]">
                Flash Sale
              </h2>
              <p className="text-[13.5px] text-white/95 leading-snug max-w-[220px]">
                {countdown.expired && liveFlashChecked
                  ? "Next drop scheduling soon."
                  : "Verified IDR discounts on selected pairs."}
              </p>

              <div
                className="inline-flex items-start gap-1.5"
                data-testid="flash-sale-countdown"
                data-mode={countdown.mode}
                aria-label={countdown.ariaLabel}
              >
                {countdown.slots.map((seg, i) => (
                  <div key={seg.label} className="flex items-start gap-1.5">
                    <div className="text-center">
                      <span className="inline-flex items-center justify-center min-w-[48px] h-11 px-2 rounded-[10px] bg-white text-[#1F1612] font-mono-num text-[20px] font-extrabold shadow-sm">
                        {seg.value}
                      </span>
                      <span className="block text-[9.5px] font-bold tracking-[0.08em] text-white/90 mt-1">
                        {seg.label}
                      </span>
                    </div>
                    {i < countdown.slots.length - 1 && (
                      <span
                        className="font-mono font-bold text-[18px] text-white/95 pt-2"
                        aria-hidden="true"
                      >
                        :
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {activeFlashEndsAt && (
                <p className="text-[11.5px] font-medium text-white/90 font-mono-num">
                  Ends {formatDateWib(activeFlashEndsAt, true)}
                </p>
              )}

              <div className="pt-1">
                <Link
                  to="/catalog?onSaleOnly=true"
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-white hover:bg-[#FFF2D8] text-[#1F1612] text-[12.5px] font-bold transition-colors shadow-sm"
                >
                  Shop All Deals
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Right 4-Card White Product Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4 flex-1 min-w-0">
              {flashSaleProducts.map((p) => {
                const saleVariant =
                  p.variants.find((v) => v.salePriceIdr && v.salePriceIdr < v.priceIdr) ??
                  p.variants[0]!;
                const priceDisplay = getPriceDisplay({
                  priceIdr: saleVariant.priceIdr,
                  salePriceIdr: saleVariant.salePriceIdr,
                  compareAtPriceIdr: p.compareAtPriceIdr ?? null,
                });
                const totalLeft = p.variants.reduce((acc, v) => acc + v.stockAvailable, 0);
                const stockBarPct = Math.min(100, Math.max(12, Math.round((totalLeft / 60) * 100)));
                const path = buildProductPath(
                  p.brandOrigin,
                  p.seoSlug,
                  p.publicIds.idA,
                  p.publicIds.idB
                );
                return (
                  <Link
                    key={p.id}
                    to={path}
                    data-testid="flash-sale-card"
                    className="group rounded-[14px] bg-white p-2.5 sm:p-3 flex flex-col justify-between shadow-sm hover:-translate-y-0.5 transition-transform duration-150 min-w-0"
                  >
                    <div className="relative rounded-[10px] bg-[#F4F5F7] flex items-center justify-center p-2.5 sm:p-3 overflow-hidden aspect-[4/3]">
                      <img
                        src={p.images[0]}
                        alt={p.name}
                        loading="lazy"
                        className="w-full h-full object-contain shoe-cutout-img group-hover:scale-105 transition-transform duration-200"
                      />
                      {priceDisplay.hasDiscount && priceDisplay.discountPercent > 0 && (
                        <span
                          data-testid="flash-sale-discount-badge"
                          className="absolute top-2 right-2 rounded-full bg-[#C41630] px-2 py-0.5 text-[10.5px] font-bold text-white font-mono-num"
                        >
                          -{priceDisplay.discountPercent}%
                        </span>
                      )}
                    </div>
                    <div className="pt-2.5 space-y-1.5 flex-1 flex flex-col justify-between min-w-0">
                      <div className="space-y-0.5">
                        <p className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#5C534C] truncate">
                          {p.brand} · {p.brandOrigin === "local" ? "LOCAL" : "IMPORTED"}
                        </p>
                        <h3 className="font-semibold text-[#1F1612] text-[12.5px] sm:text-[13px] leading-snug line-clamp-2">
                          {p.name}
                        </h3>
                      </div>

                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-baseline gap-x-1.5 gap-y-0.5 flex-wrap">
                          <span
                            data-testid="flash-sale-price"
                            className="font-mono-num font-bold text-[#C41630] text-[12.5px] sm:text-[13px] tabular-nums"
                          >
                            {formatIdr(priceDisplay.currentPriceIdr)}
                          </span>
                          {priceDisplay.hasDiscount && priceDisplay.originalPriceIdr !== null && (
                            <span
                              data-testid="flash-sale-msrp"
                              className="font-mono-num text-[10.5px] text-[#665B53] line-through tabular-nums"
                            >
                              <span className="sr-only">Original price </span>
                              {formatIdr(priceDisplay.originalPriceIdr)}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          <div className="h-1.5 rounded-full bg-[#F0E5E7] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#C41630]"
                              style={{ width: `${stockBarPct}%` }}
                            />
                          </div>
                          <p className="text-[10.5px] font-mono-num text-[#5C534C] text-right tabular-nums">
                            {totalLeft} pairs left
                          </p>
                        </div>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Remaining Home Sections with clean vertical rhythm */}
      <div className="space-y-12 pt-11 sm:pt-12">

      {/* 4. Fanned Stacked + Accordion Category Strips (#9) */}
      <CategoryAccordionStrips />

      {/* 5. LATEST RELEASES Editorial Row */}
      <section className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-3 space-y-2 lg:pt-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
              Meet Your New Favorite Shoes
            </p>
            <h2 className="font-display text-[26px] font-bold leading-tight tracking-[-0.02em] text-[var(--text-primary)] uppercase">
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
            {liveMode && catalogSource.length === 0 ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((i) => (
                  <ProductCardSkeleton key={i} />
                ))}
              </div>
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
          <h2 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)] uppercase">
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

        {exploreItems.length === 0 ? (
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

      {/* 7. Customer Experience (#16 — no city/region on public review cards) */}
      <section
        id="customer-experience"
        data-testid="fanned-reviews-section"
        className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6"
      >
        <div className="text-center max-w-xl mx-auto space-y-1.5">
          <h2 className="font-display text-[26px] sm:text-[30px] font-bold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
            Customer Experience
          </h2>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Hover, focus, or tap any card to read verified 5-star reviews.
          </p>
        </div>
        <FannedReviewDeck reviews={reviewCards} />
      </section>
      </div>
    </div>
  );
}
