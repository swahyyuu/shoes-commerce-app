import {
  BadgeCheck,
  Bell,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Heart,
  LayoutGrid,
  List,
  Lock,
  MessageCircle,
  PencilLine,
  RefreshCw,
  RotateCcw,
  Ruler,
  Share2,
  ShieldCheck,
  Star,
  ThumbsUp,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ACTIVITY_CATEGORY_LABELS,
  REVIEW_TOPICS,
  REVIEW_TOPIC_LABELS,
  type ReviewTopic,
} from "@aus/shared/contracts/common";
import { getPriceDisplay } from "@aus/shared/utils/format";
import {
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { resolveProductByRouteParams } from "../data/catalogHelpers";
import { SEED_PRODUCTS, SIZE_GUIDE_ROWS } from "../data/mockData";
import {
  computeReviewSummaryMetrics,
  detectReviewFit,
  getAuthorInitials,
  sortReviews,
  type ReviewSortKey,
} from "../data/storefrontHelpers";
import { useCustomer, type ChatProductContext } from "../context/CustomerContext";
import { customerLiveApi, type LiveProduct } from "../services/liveClient";
import { buildLoginRedirectPath } from "../components/RequireCustomerAuth";
import { AddToCartPopup, type AddToCartPopupItem } from "../components/AddToCartPopup";

interface ProductDetailPageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
  onAddToCart: (productId: string, variantId: string) => void;
  onChatAdmin: (product: ChatProductContext) => void;
}

const ANGLE_LABELS = [
  "Hero 3/4",
  "Side View",
  "Rear Angle",
  "Top View",
  "Outsole",
  "Detail",
];

type PdpTabId = "details" | "specs" | "share";
const PDP_TABS: Array<{ id: PdpTabId; label: string }> = [
  { id: "details", label: "Product Details" },
  { id: "specs", label: "Specifications" },
  { id: "share", label: "Share" },
];

const REVIEWS_PER_PAGE = 7;

export function ProductDetailPage({
  wishlist,
  onToggleWishlist,
  onAddToCart,
  onChatAdmin,
}: ProductDetailPageProps) {
  const { origin, slugWithIds } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { liveMode, authStatus, stockAlerts, toggleStockAlert, reviews, cartError, clearCartError } = useCustomer();
  const [angleIdx, setAngleIdx] = useState(0);
  const [selectedColorway, setSelectedColorway] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PdpTabId>("details");
  const [linkCopied, setLinkCopied] = useState(false);

  // Add-to-cart confirmation popup (#35)
  const [cartPopup, setCartPopup] = useState<AddToCartPopupItem | null>(null);

  // Review filters, sort, helpful state, photo lightbox & pagination (#23, #24, Wave 4)
  const [reviewRatingFilter, setReviewRatingFilter] = useState<number | null>(null);
  const [reviewWithPhoto, setReviewWithPhoto] = useState(false);
  const [reviewTopicFilter, setReviewTopicFilter] = useState<ReviewTopic | null>(null);
  const [reviewSort, setReviewSort] = useState<ReviewSortKey>("recent");
  const [reviewLayout, setReviewLayout] = useState<"list" | "cards">("list");
  const reviewCarouselRef = useRef<HTMLDivElement>(null);
  const [helpfulVotes, setHelpfulVotes] = useState<Record<string, boolean>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [reviewPage, setReviewPage] = useState(1);

  const [liveProduct, setLiveProduct] = useState<LiveProduct | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveNotFound, setLiveNotFound] = useState(false);

  // BUG-130-04 (#18): Force immediate top-of-page scroll on every PDP route entry/switch,
  // overriding global `scroll-behavior: smooth` so users never land down at the reviews section.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
    const qpColorway = new URLSearchParams(location.search).get("colorway")?.trim() || null;
    setAngleIdx(0);
    setSelectedColorway(qpColorway);
    setSelectedVariantId(null);
    setSizeError(null);
    setActiveTab("details");
    setReviewRatingFilter(null);
    setReviewWithPhoto(false);
    setReviewTopicFilter(null);
    setReviewSort("recent");
    setLightboxIdx(null);
    setReviewPage(1);
    setLiveProduct(null);
    if (liveMode) setLiveLoading(true);
  }, [location.pathname, origin, slugWithIds, liveMode]);

  // Escape closes modals & photo lightbox cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setCartPopup(null);
        setSizeGuideOpen(false);
        setLightboxIdx(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!liveMode) return;
    if (!origin || !slugWithIds) {
      setLiveProduct(null);
      setLiveNotFound(true);
      setLiveLoading(false);
      return;
    }
    let active = true;
    setLiveLoading((prev) => prev || !liveProduct);
    setLiveNotFound(false);
    customerLiveApi
      .getProduct(origin, slugWithIds, {
        rating: reviewRatingFilter ?? undefined,
        hasMedia: reviewWithPhoto ? true : undefined,
        topic: reviewTopicFilter ?? undefined,
        page: reviewPage,
        pageSize: REVIEWS_PER_PAGE,
      })
      .then((p) => {
        if (!active) return;
        setLiveProduct(p);
      })
      .catch(() => {
        if (!active) return;
        if (!liveProduct) {
          setLiveProduct(null);
          setLiveNotFound(true);
        }
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, origin, slugWithIds, reviewRatingFilter, reviewWithPhoto, reviewTopicFilter, reviewPage]);

  const product = liveMode
    ? liveProduct
    : resolveProductByRouteParams(origin, slugWithIds, SEED_PRODUCTS);

  const allMockProductReviews = useMemo(() => {
    if (liveMode || !product) return [];
    return reviews.filter((r) => !r.productId || r.productId === product.id);
  }, [liveMode, product, reviews]);

  const mockBreakdown = useMemo(() => {
    const counts: Record<"1" | "2" | "3" | "4" | "5", number> = {
      "1": 0,
      "2": 0,
      "3": 0,
      "4": 0,
      "5": 0,
    };
    for (const r of allMockProductReviews) {
      const k = String(r.rating) as "1" | "2" | "3" | "4" | "5";
      if (k in counts) counts[k] += 1;
    }
    return { total: allMockProductReviews.length, counts };
  }, [allMockProductReviews]);

  const mockFilteredReviews = useMemo(() => {
    return allMockProductReviews.filter((r) => {
      if (reviewRatingFilter !== null && r.rating !== reviewRatingFilter) return false;
      const media = r.mediaUrls ?? r.photos ?? [];
      if (reviewWithPhoto && media.length === 0) return false;
      if (reviewTopicFilter && !(r.topics ?? []).includes(reviewTopicFilter)) return false;
      return true;
    });
  }, [allMockProductReviews, reviewRatingFilter, reviewWithPhoto, reviewTopicFilter]);

  // All hooks must remain strictly above early returns so live loading -> populated never triggers React #310.
  const helpfulCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [id, voted] of Object.entries(helpfulVotes)) {
      if (voted) map[id] = 1;
    }
    return map;
  }, [helpfulVotes]);

  const sortedMockFilteredReviews = useMemo(() => {
    const normalized = mockFilteredReviews.map((r) => ({
      ...r,
      topics: r.topics ?? [],
    }));
    return sortReviews(normalized, reviewSort, helpfulCounts);
  }, [mockFilteredReviews, reviewSort, helpfulCounts]);

  const customerPhotoGallery = useMemo(() => {
    const list: Array<{ src: string; author: string; dateIso: string }> = [];
    const seen = new Set<string>();
    const source = liveMode
      ? (liveProduct?.reviews ?? []).map((r) => ({
          author: r.authorName,
          dateIso: r.createdAt,
          media: r.mediaUrls ?? r.photos ?? [],
        }))
      : allMockProductReviews.map((r) => ({
          author: r.author,
          dateIso: r.dateIso,
          media: r.mediaUrls ?? r.photos ?? [],
        }));
    for (const entry of source) {
      for (const src of entry.media) {
        if (!src || seen.has(src)) continue;
        seen.add(src);
        list.push({ src, author: entry.author, dateIso: entry.dateIso });
      }
    }
    return list;
  }, [liveMode, liveProduct?.reviews, allMockProductReviews]);

  const summaryMetrics = useMemo(() => {
    const bd = liveMode && liveProduct?.reviewsBreakdown ? liveProduct.reviewsBreakdown : mockBreakdown;
    const comments = liveMode
      ? (liveProduct?.reviews ?? []).map((r) => r.comment)
      : allMockProductReviews.map((r) => r.comment);
    return computeReviewSummaryMetrics({
      counts: bd.counts,
      total: bd.total,
      comments,
      fallbackAvg: product?.ratingAvg ?? 0,
    });
  }, [liveMode, liveProduct?.reviewsBreakdown, liveProduct?.reviews, mockBreakdown, allMockProductReviews, product?.ratingAvg]);

  if (liveMode && liveLoading) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 h-[460px] rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="lg:col-span-5 h-[460px] rounded-[var(--radius-xl)] skeleton-pulse" />
        </div>
      </div>
    );
  }

  if (!product || (liveMode && liveNotFound)) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-12" data-testid="product-not-found">
        <SneakerEmptyState
          title="Product not found (HTTP 404)"
          description="Product URLs require an exact cryptographically random two-layer ID pair. Sequential or tampered trailing IDs return 404."
          action={
            <Link
              to="/catalog"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Browse Catalog
            </Link>
          }
        />
      </div>
    );
  }

  if (product.archivedAt) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-12">
        <SneakerEmptyState
          title="Unavailable / Archived"
          description="This footwear model is no longer available for new orders. Existing order receipts remain preserved."
          action={
            <Link
              to="/catalog"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Browse Active Catalog
            </Link>
          }
        />
      </div>
    );
  }

  const galleryImages =
    product.images.length > 0
      ? product.images
      : ["/shoes-catalog/nike-air-force-1-low/01-hero.webp"];
  const safeAngleIdx = Math.min(angleIdx, galleryImages.length - 1);
  const activeImgSrc = galleryImages[safeAngleIdx]!;
  const activeImgLabel = ANGLE_LABELS[safeAngleIdx] ?? `View ${safeAngleIdx + 1}`;

  const breakdown =
    liveMode && liveProduct?.reviewsBreakdown
      ? liveProduct.reviewsBreakdown
      : mockBreakdown;

  const totalFilteredReviews =
    liveMode && liveProduct?.reviewsPagination
      ? liveProduct.reviewsPagination.total
      : mockFilteredReviews.length;

  const totalReviewPages =
    liveMode && liveProduct?.reviewsPagination
      ? liveProduct.reviewsPagination.totalPages
      : Math.max(1, Math.ceil(mockFilteredReviews.length / REVIEWS_PER_PAGE));

  const safeReviewPage = Math.min(reviewPage, totalReviewPages);

  const visibleReviews =
    liveMode && liveProduct?.reviews
      ? sortReviews(
          liveProduct.reviews.map((r) => ({
            id: r.id,
            author: r.authorName,
            rating: r.rating,
            dateIso: r.createdAt,
            verified: r.verified,
            sizeBought: null as string | null,
            comment: r.comment,
            mediaUrls: r.mediaUrls ?? r.photos ?? [],
            topics: r.topics ?? [],
          })),
          reviewSort,
          helpfulCounts
        )
      : sortedMockFilteredReviews
          .slice((safeReviewPage - 1) * REVIEWS_PER_PAGE, safeReviewPage * REVIEWS_PER_PAGE)
          .map((r) => ({
            id: r.id,
            author: r.author,
            rating: r.rating,
            dateIso: r.dateIso,
            verified: r.verified,
            sizeBought: r.sizeBought ?? null,
            comment: r.comment,
            mediaUrls: r.mediaUrls ?? r.photos ?? [],
            topics: r.topics ?? [],
          }));

  const hasActiveReviewFilters =
    reviewRatingFilter !== null || reviewWithPhoto || reviewTopicFilter !== null;

  const resetReviewFilters = () => {
    setReviewRatingFilter(null);
    setReviewWithPhoto(false);
    setReviewTopicFilter(null);
    setReviewSort("recent");
    setLightboxIdx(null);
    setReviewPage(1);
  };

  // Case-insensitive deduplicated active colorways preserving backend primary-first order
  const uniqueColorways: Array<{
    key: string;
    label: string;
    totalStock: number;
    hasLowStock: boolean;
  }> = [];
  const seenColorwayKeys = new Map<string, number>();
  for (const v of product.variants) {
    const label = (v.colorway ?? "").trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const existingIdx = seenColorwayKeys.get(key);
    if (existingIdx === undefined) {
      seenColorwayKeys.set(key, uniqueColorways.length);
      uniqueColorways.push({
        key,
        label,
        totalStock: v.stockAvailable,
        hasLowStock: v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold,
      });
    } else {
      const entry = uniqueColorways[existingIdx]!;
      entry.totalStock += v.stockAvailable;
      if (v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold) {
        entry.hasLowStock = true;
      }
    }
  }
  const selectedColorKey = selectedColorway?.trim().toLowerCase() ?? null;
  const activeColorObj =
    (selectedColorKey
      ? uniqueColorways.find((c) => c.key === selectedColorKey)
      : undefined) ??
    uniqueColorways[0] ??
    null;
  const activeColorway = activeColorObj?.label ?? null;
  const visibleVariants = (
    activeColorObj
      ? product.variants.filter((v) => (v.colorway ?? "").trim().toLowerCase() === activeColorObj.key)
      : product.variants
  )
    .slice()
    .sort((a, b) => a.sizeEu - b.sizeEu);
  const activeVariant =
    visibleVariants.find((v) => v.id === selectedVariantId) ?? null;
  const colorTotalStock = activeColorObj?.totalStock ?? visibleVariants.reduce((sum, v) => sum + v.stockAvailable, 0);
  const colorHasLowStock = activeColorObj?.hasLowStock ?? visibleVariants.some(
    (v) => v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold
  );
  const colorIsOutOfStock = colorTotalStock === 0;
  const handleSelectColorway = (nextLabel: string) => {
    const prevEu = activeVariant?.sizeEu ?? null;
    const nextKey = nextLabel.trim().toLowerCase();
    const matchingVariant =
      prevEu !== null
        ? product.variants.find(
            (v) =>
              (v.colorway ?? "").trim().toLowerCase() === nextKey &&
              v.sizeEu === prevEu &&
              v.stockAvailable > 0
          ) ?? null
        : null;
    setSelectedColorway(nextLabel);
    setSelectedVariantId(matchingVariant ? matchingVariant.id : null);
    setSizeError(null);
    clearCartError();
    const nextParams = new URLSearchParams(location.search);
    nextParams.set("colorway", nextLabel);
    navigate(
      { pathname: location.pathname, search: `?${nextParams.toString()}` },
      { replace: true }
    );
  };
  const alertSaved = activeVariant ? stockAlerts.includes(activeVariant.id) : false;
  const priceFallbackVariant = visibleVariants[0] ?? product.variants[0];
  const priceDisplay = getPriceDisplay({
    priceIdr: activeVariant?.priceIdr ?? priceFallbackVariant?.priceIdr ?? 0,
    salePriceIdr: activeVariant?.salePriceIdr ?? priceFallbackVariant?.salePriceIdr ?? null,
    compareAtPriceIdr: product.compareAtPriceIdr ?? null,
  });
  const displayPrice = priceDisplay.currentPriceIdr;
  const isSale = priceDisplay.hasDiscount;
  const isOutOfStock = activeVariant ? activeVariant.stockAvailable === 0 : false;
  const isLowStock = activeVariant
    ? activeVariant.stockAvailable > 0 &&
      activeVariant.stockAvailable <= activeVariant.lowStockThreshold
    : false;
  const isWishlisted = wishlist.includes(product.id);
  const categoryLabel =
    ACTIVITY_CATEGORY_LABELS[product.activityCategory] ?? product.activityCategory;

  const requireLoginOr = (fn: () => void, reason?: string) => {
    if (authStatus !== "authenticated") {
      navigate(buildLoginRedirectPath(location.pathname, location.search, reason));
      return;
    }
    fn();
  };

  const handleAdd = () => {
    if (authStatus !== "authenticated") {
      navigate(buildLoginRedirectPath(location.pathname, location.search, "cart"));
      return;
    }
    if (colorIsOutOfStock) return;
    if (!activeVariant) {
      setSizeError("Select an EU shoe size before adding to your cart.");
      return;
    }
    if (isOutOfStock) return;
    setSizeError(null);
    onAddToCart(product.id, activeVariant.id);
    setCartPopup({
      title: product.name,
      image: galleryImages[0]!,
      colorway: activeVariant.colorway,
      sizeEu: activeVariant.sizeEu,
      priceIdr: activeVariant.salePriceIdr ?? activeVariant.priceIdr,
      qty: 1,
    });
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % PDP_TABS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + PDP_TABS.length) % PDP_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = PDP_TABS.length - 1;
    else return;
    e.preventDefault();
    const nextTab = PDP_TABS[nextIdx]!;
    setActiveTab(nextTab.id);
    document.getElementById(`pdp-tab-${nextTab.id}`)?.focus();
  };

  const handleShare = async () => {
    const shareUrl = window.location.href;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: product.name, url: shareUrl });
        return;
      } catch {
        // Fallback to copy link if user cancels or share unavailable
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Clipboard fallback ignored safely
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 2200);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // Ignore permission failure cleanly
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 2200);
  };

  const scrollReviewCarousel = (dir: -1 | 1) => {
    const el = reviewCarouselRef.current;
    if (!el) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = Math.max(280, Math.floor(el.clientWidth * 0.8));
    el.scrollBy({
      left: dir * step,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <Link to={`/catalog?activityCategory=${product.activityCategory}`} className="hover:text-[var(--text-primary)]">
            {categoryLabel}
          </Link>
          <span>/</span>
          <span className="text-[var(--text-secondary)] truncate max-w-[240px]">{product.name}</span>
        </nav>
      </div>

      <>
          {sizeError && <ValidationSummary errors={[sizeError]} />}
          {cartError && <ValidationSummary errors={[cartError]} />}

          {/* Editorial Studio Sneaker Stage + Sticky Buy Rail */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-4">
              <div className="relative aspect-[4/3] sm:aspect-[16/11] w-full overflow-hidden rounded-[var(--radius-xl)] border border-[var(--border-subtle)] shoe-mat flex items-center justify-center p-6 sm:p-10">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 600 180"
                  className="pointer-events-none select-none absolute inset-x-0 top-3 w-full text-[#1F1612] opacity-[0.035]"
                >
                  <text
                    x="300"
                    y="132"
                    textAnchor="middle"
                    fill="currentColor"
                    fontWeight="800"
                    fontSize="128"
                    letterSpacing="-4"
                    fontFamily="var(--font-display)"
                  >
                    {product.brand.toUpperCase()}
                  </text>
                </svg>
                <motion.img
                  key={activeImgSrc}
                  src={activeImgSrc}
                  alt={`${product.name} — ${activeImgLabel}`}
                  loading="eager"
                  fetchPriority="high"
                  decoding="sync"
                  initial={{ opacity: 0.72, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 w-full max-w-[460px] h-full object-contain shoe-cutout-img"
                />
              </div>

              {/* Clean Angle Thumbnails (#22 — no visible angle captions, keep aria-label/alt) */}
              <div
                data-testid="pdp-thumbnails"
                className={`grid gap-2.5 max-w-2xl mx-auto ${
                  galleryImages.length <= 4
                    ? "grid-cols-4"
                    : galleryImages.length === 5
                      ? "grid-cols-5"
                      : "grid-cols-3 sm:grid-cols-6"
                }`}
              >
                {galleryImages.map((imgUrl, idx) => {
                  const angleLabel = ANGLE_LABELS[idx] ?? `View ${idx + 1}`;
                  return (
                    <button
                      key={imgUrl}
                      type="button"
                      onClick={() => setAngleIdx(idx)}
                      aria-pressed={idx === safeAngleIdx}
                      aria-label={`${product.name} ${angleLabel}`}
                      className={`aspect-square rounded-[var(--radius-md)] shoe-mat border p-2 flex items-center justify-center transition-colors cursor-pointer ${
                        idx === safeAngleIdx
                          ? "border-[var(--border-strong)] border-b-2 border-b-[var(--brand-primary)]"
                          : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <img
                        src={imgUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-contain shoe-cutout-img"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sticky Buy Rail */}
            <div className="lg:col-span-5 lg:sticky lg:top-[92px] rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone="neutral">
                  {product.brandOrigin === "local" ? "Local Brand" : "Imported"}
                </StatusBadge>
                <StatusBadge tone="info">
                  {product.gender.charAt(0).toUpperCase() + product.gender.slice(1)}
                </StatusBadge>
                <StatusBadge tone="neutral">{categoryLabel}</StatusBadge>
                {isSale && <StatusBadge tone="brand">Flash Sale</StatusBadge>}
              </div>

              <div>
                <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  {product.brand} · SKU {product.skuBaseCode}
                </p>
                <h1 className="mt-1 text-[26px] sm:text-[30px] font-bold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                  {product.name}
                </h1>
                <div className="mt-2 flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)] tabular-nums">
                    <Star className="w-4 h-4 text-[#C98212]" fill="#C98212" aria-hidden="true" />
                    {product.ratingAvg.toFixed(1)}
                  </span>
                  <span>·</span>
                  <a href="#reviews" className="brand-link hover:underline">
                    {breakdown.total > 0 ? breakdown.total : product.ratingCount} reviews
                  </a>
                </div>
              </div>

              <div className="border-y border-[var(--border-subtle)] py-4 flex flex-wrap items-baseline gap-3">
                <span
                  data-testid="pdp-sale-price"
                  className="font-mono-num text-[26px] font-bold text-[var(--text-primary)] tabular-nums"
                >
                  {formatIdr(displayPrice)}
                </span>
                {priceDisplay.hasDiscount && priceDisplay.originalPriceIdr !== null && (
                  <>
                    <span
                      data-testid="pdp-msrp-price"
                      className="font-mono-num text-[14px] text-[var(--text-muted)] line-through tabular-nums"
                    >
                      <span className="sr-only">Original price </span>
                      {formatIdr(priceDisplay.originalPriceIdr)}
                    </span>
                    <span
                      data-testid="pdp-discount-badge"
                      className="inline-flex items-center rounded-full bg-[var(--brand-primary-aa)] px-2.5 py-0.5 text-[11.5px] font-bold text-[var(--text-on-brand)] font-mono-num tabular-nums"
                    >
                      -{priceDisplay.discountPercent}%
                    </span>
                    <span className="text-[12px] font-semibold text-[var(--status-success-ink)] font-mono-num tabular-nums">
                      Save {formatIdr(priceDisplay.savingsIdr)}
                    </span>
                  </>
                )}
              </div>

              {/* Multi-Color Selector (1A: always shown even for 1-color products; 3A: OOS colorways muted & selectable) + EU Size Grid */}
              <div className="space-y-3">
                {activeColorway && (
                  <div className="space-y-2" data-testid="pdp-colorway-selector">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Color:{" "}
                        <span
                          data-testid="pdp-active-colorway-label"
                          className="font-normal text-[var(--text-secondary)]"
                        >
                          {activeColorway}
                        </span>
                      </span>
                      {!activeVariant && (
                        <span
                          data-testid="pdp-colorway-stock-summary"
                          className={`text-[11.5px] font-semibold font-mono-num ${
                            colorTotalStock === 0
                              ? "text-[var(--status-danger-ink)]"
                              : colorHasLowStock
                                ? "text-[var(--status-warning-ink)]"
                                : "text-[var(--status-success-ink)]"
                          }`}
                        >
                          {colorTotalStock === 0
                            ? "Out of Stock"
                            : colorHasLowStock
                              ? `${colorTotalStock} pairs · Low stock`
                              : `${colorTotalStock} pairs in stock`}
                        </span>
                      )}
                    </div>
                    <div
                      role="group"
                      aria-label="Color"
                      className="flex flex-wrap gap-2"
                    >
                      {uniqueColorways.map((cw) => {
                        const isActive = cw.key === activeColorObj?.key;
                        const cwOos = cw.totalStock === 0;
                        const slug = cw.key.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "color";
                        return (
                          <button
                            key={cw.key}
                            type="button"
                            data-testid={`pdp-colorway-option-${slug}`}
                            aria-pressed={isActive}
                            onClick={() => handleSelectColorway(cw.label)}
                            className={`min-h-[34px] px-3 py-1 rounded-full border text-[12px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                              isActive
                                ? cwOos
                                  ? "border-[var(--status-danger-ink)] bg-[var(--bg-muted)] text-[var(--text-primary)] font-semibold"
                                  : "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold"
                                : cwOos
                                  ? "border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                                  : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-peach)]"
                            }`}
                          >
                            <span>{cw.label}</span>
                            {cwOos && (
                              <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--status-danger-ink)]">
                                Out of Stock
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Select Size (EU)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSizeGuideOpen(true)}
                    className="inline-flex items-center gap-1 min-h-[26px] py-1 text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                  >
                    <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                    Size Guide (EU/US/UK/CM)
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {visibleVariants.map((v) => {
                    const selected = v.id === selectedVariantId;
                    const oos = v.stockAvailable === 0;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          setSelectedVariantId(v.id);
                          setSizeError(null);
                        }}
                        aria-pressed={selected}
                        className={`h-10 rounded-full border text-[13px] font-mono-num font-medium transition-colors cursor-pointer ${
                          selected
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold"
                            : oos
                              ? "border-dashed border-[var(--border-strong)] text-[var(--text-muted)] bg-[var(--bg-canvas)]"
                              : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-peach)]"
                        }`}
                      >
                        {v.sizeEu}
                        {oos && <span className="sr-only"> Out of stock</span>}
                      </button>
                    );
                  })}
                </div>

                {activeVariant && (
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    EU {activeVariant.sizeEu} · US {activeVariant.sizeUs} · UK {activeVariant.sizeUk} · {activeVariant.sizeCm} cm —{" "}
                    {isOutOfStock ? (
                      <span className="font-semibold text-[var(--status-danger-ink)]">Out of stock</span>
                    ) : isLowStock ? (
                      <span className="font-semibold text-[var(--status-warning-ink)]">
                        Low stock ({activeVariant.stockAvailable} pairs left)
                      </span>
                    ) : (
                      <span className="font-semibold text-[var(--status-success-ink)]">
                        {activeVariant.stockAvailable} pairs available
                      </span>
                    )}
                  </p>
                )}
              </div>

              <div className="space-y-2.5 pt-1">
                {isOutOfStock && activeVariant ? (
                  <button
                    type="button"
                    onClick={() =>
                      requireLoginOr(() => toggleStockAlert(activeVariant.id))
                    }
                    className="w-full h-12 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[var(--text-primary)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Bell className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                    {alertSaved ? "Back-in-Stock Alert Saved" : "Notify Me When Back in Stock"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={colorIsOutOfStock}
                    data-testid="pdp-add-to-cart-btn"
                    onClick={handleAdd}
                    className="w-full h-12 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-bold transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    {colorIsOutOfStock ? "Out of Stock" : "Add to Cart"}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-gsap="wishlist-heart"
                    onClick={() => requireLoginOr(() => onToggleWishlist(product.id))}
                    aria-pressed={isWishlisted}
                    className="h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Heart
                      className="w-4 h-4"
                      fill={isWishlisted ? "var(--brand-primary)" : "none"}
                      stroke={isWishlisted ? "var(--brand-primary)" : "currentColor"}
                      aria-hidden="true"
                    />
                    {isWishlisted ? "Saved" : "Wishlist"}
                  </button>
                  <button
                    type="button"
                    data-testid="pdp-chat-admin-btn"
                    onClick={() =>
                      requireLoginOr(() =>
                        onChatAdmin({
                          id: product.id,
                          name: product.name,
                          image: galleryImages[0],
                          colorway: activeColorway,
                        })
                      )
                    }
                    className="h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                    Chat Admin
                  </button>
                </div>
              </div>

              {/* Right-Column WAI-ARIA Description Tabs (#25) */}
              <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
                <div
                  role="tablist"
                  aria-label="Product information"
                  className="flex border-b border-[var(--border-subtle)] gap-1"
                >
                  {PDP_TABS.map((tab, idx) => {
                    const selected = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        id={`pdp-tab-${tab.id}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={`pdp-panel-${tab.id}`}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => setActiveTab(tab.id)}
                        onKeyDown={(e) => handleTabKeyDown(e, idx)}
                        className={`px-3 py-2 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                          selected
                            ? "border-[var(--brand-primary-aa)] text-[var(--text-primary)]"
                            : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {activeTab === "details" && (
                  <div
                    id="pdp-panel-details"
                    role="tabpanel"
                    aria-labelledby="pdp-tab-details"
                    className="space-y-3 text-[13px] text-[var(--text-secondary)] leading-relaxed"
                  >
                    <p>{product.description}</p>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Ships double-boxed · 7-day easy size exchange for unworn pairs.
                    </p>
                    <ul
                      data-testid="pdp-trust-badges"
                      aria-label="Store verification guarantees"
                      className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--border-subtle)]"
                    >
                      <li className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                        <span>100% Authentic Verified</span>
                      </li>
                      <li className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <RefreshCw className="w-4 h-4 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                        <span>7-Day Easy Exchange</span>
                      </li>
                      <li className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <BadgeCheck className="w-4 h-4 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                        <span>Quality Inspected</span>
                      </li>
                      <li className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <Lock className="w-4 h-4 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                        <span>Encrypted Checkout</span>
                      </li>
                    </ul>
                  </div>
                )}

                {activeTab === "specs" && (
                  <div
                    id="pdp-panel-specs"
                    role="tabpanel"
                    aria-labelledby="pdp-tab-specs"
                    className="space-y-2 text-[12.5px]"
                  >
                    <dl className="divide-y divide-[var(--border-subtle)]">
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">SKU Base Code</dt>
                        <dd className="font-mono font-medium text-[var(--text-primary)]">{product.skuBaseCode}</dd>
                      </div>
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">Fit</dt>
                        <dd className="capitalize font-medium text-[var(--text-primary)]">{product.gender}</dd>
                      </div>
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">Activity Category</dt>
                        <dd className="font-medium text-[var(--text-primary)]">{categoryLabel}</dd>
                      </div>
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">Brand Origin</dt>
                        <dd className="capitalize font-medium text-[var(--text-primary)]">
                          {product.brandOrigin === "local" ? "Local Indonesian" : "Imported Global"}
                        </dd>
                      </div>
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">Weight (Pair)</dt>
                        <dd className="font-mono-num font-medium text-[var(--text-primary)]">{product.weightGrams} g</dd>
                      </div>
                      <div className="py-1.5 flex justify-between gap-4">
                        <dt className="text-[var(--text-muted)]">Construction</dt>
                        <dd className="text-right font-medium text-[var(--text-primary)]">Quality-checked upper &amp; cushioned sole</dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => setSizeGuideOpen(true)}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold brand-link hover:underline cursor-pointer pt-1"
                    >
                      <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                      Open EU Size Guide
                    </button>
                  </div>
                )}

                {activeTab === "share" && (
                  <div
                    id="pdp-panel-share"
                    role="tabpanel"
                    aria-labelledby="pdp-tab-share"
                    className="space-y-3"
                  >
                    <p className="text-[12.5px] text-[var(--text-secondary)]">
                      Share a clean, tracker-free link to {product.name}.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        data-testid="pdp-copy-link"
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
                      >
                        {linkCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[var(--status-success-ink)]" aria-hidden="true" />
                            Link copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            Copy Link
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleShare()}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Share
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Reviews Section (Wave 4 Redesign — summary card, customer photos, filters, sort & lightbox) */}
          <section id="reviews" data-testid="pdp-reviews-section" className="space-y-6 pt-8 border-t border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-[24px] sm:text-[26px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                Reviews ({breakdown.total})
              </h2>
              {breakdown.total > 0 && (
                <div className="inline-flex items-center gap-2 text-[13.5px] text-[var(--text-secondary)] tabular-nums">
                  <span
                    role="img"
                    className="inline-flex items-center gap-0.5"
                    aria-label={`${summaryMetrics.avgRating.toFixed(1)} out of 5 stars`}
                  >
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-4 h-4 ${
                          s <= Math.round(summaryMetrics.avgRating)
                            ? "text-[#D9910E]"
                            : "text-[var(--border-strong)]"
                        }`}
                        fill={s <= Math.round(summaryMetrics.avgRating) ? "#D9910E" : "none"}
                        aria-hidden="true"
                      />
                    ))}
                  </span>
                  <span className="font-bold text-[var(--text-primary)]">
                    {summaryMetrics.avgRating.toFixed(1)} out of 5
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {breakdown.total} verified review{breakdown.total === 1 ? "" : "s"}
                  </span>
                </div>
              )}
            </div>

            {breakdown.total === 0 ? (
              <SneakerEmptyState
                title="No reviews yet"
                description="Verified buyers who receive this pair can post a review within their Order Detail page."
                action={
                  <button
                    type="button"
                    data-testid="write-review-button"
                    onClick={() => requireLoginOr(() => navigate("/orders?tab=succeed"))}
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[#181311] hover:bg-[#2B221E] dark:bg-[#FAF2E8] dark:hover:bg-[#FFF2D8] text-white dark:text-[#181311] text-[13px] font-bold cursor-pointer"
                  >
                    <PencilLine className="w-4 h-4" aria-hidden="true" />
                    Write a Review
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
                {/* Left Summary Card */}
                <aside
                  aria-label="Review summary"
                  data-testid="review-summary-card"
                  className="rounded-[18px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-6"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-display text-[36px] font-bold leading-none tracking-[-0.02em] text-[var(--text-primary)] tabular-nums">
                        {summaryMetrics.avgRating.toFixed(1)}
                      </span>
                      <span className="text-[18px] font-medium text-[var(--text-muted)] tabular-nums">
                        / 5
                      </span>
                      <span
                        className="inline-flex items-center gap-0.5 ml-1"
                        aria-hidden="true"
                      >
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-4 h-4 ${
                              s <= Math.round(summaryMetrics.avgRating)
                                ? "text-[#D9910E]"
                                : "text-[var(--border-strong)]"
                            }`}
                            fill={s <= Math.round(summaryMetrics.avgRating) ? "#D9910E" : "none"}
                          />
                        ))}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-[var(--text-secondary)]">
                      Based on {breakdown.total} verified review{breakdown.total === 1 ? "" : "s"}
                    </p>
                    {summaryMetrics.wouldRecommendPct !== null && (
                      <p
                        data-testid="review-recommend-rate"
                        className="text-[12.5px] font-medium text-[var(--text-secondary)] tabular-nums"
                      >
                        {summaryMetrics.wouldRecommendPct}% rated 4 stars or higher
                      </p>
                    )}
                  </div>

                  {/* Rating Breakdown */}
                  <div className="border-t border-[var(--border-subtle)] pt-5 space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--text-muted)] mb-2.5">
                      Rating Breakdown
                    </p>
                    {([5, 4, 3, 2, 1] as const).map((stars) => {
                      const count = breakdown.counts[String(stars) as "1" | "2" | "3" | "4" | "5"] ?? 0;
                      const pct = breakdown.total > 0 ? Math.round((count / breakdown.total) * 100) : 0;
                      const active = reviewRatingFilter === stars;
                      return (
                        <button
                          key={stars}
                          type="button"
                          onClick={() => {
                            setReviewRatingFilter(active ? null : stars);
                            setReviewPage(1);
                          }}
                          aria-pressed={active}
                          data-testid={`review-star-filter-${stars}`}
                          className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-[var(--radius-md)] border text-left transition-colors cursor-pointer ${
                            active
                              ? "border-[var(--brand-primary-aa)] bg-[var(--bg-surface)]"
                              : "border-transparent hover:bg-[var(--bg-surface)]/70"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1 w-8 shrink-0 font-mono-num text-[12px] font-semibold text-[var(--text-primary)]">
                            {stars}
                            <Star className="w-3 h-3 text-[#D9910E]" fill="#D9910E" aria-hidden="true" />
                          </span>
                          <span
                            className="flex-1 h-2.5 rounded-full bg-[#EFEAE4] dark:bg-[var(--bg-muted)] overflow-hidden"
                            aria-hidden="true"
                          >
                            <span
                              data-gsap="review-bars"
                              className="block h-full rounded-full bg-[#D91B3A]"
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                          <span className="w-6 text-right font-mono-num text-[12px] text-[var(--text-secondary)] tabular-nums">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* How It Fits */}
                  <div
                    data-testid="review-fit-section"
                    className="border-t border-[var(--border-subtle)] pt-5 space-y-2.5"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                      How It Fits
                    </p>
                    {summaryMetrics.fit.hasData ? (
                      <>
                        <div className="relative h-5 flex items-center" aria-hidden="true">
                          <div className="w-full h-1.5 rounded-full bg-[#EFEAE4] dark:bg-[var(--bg-muted)]" />
                          <span
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#181311] dark:bg-[#FAF2E8] border-2 border-[var(--bg-elevated)] shadow-sm"
                            style={{ left: `${summaryMetrics.fit.markerPct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                          <span>Runs Small</span>
                          <span className="font-medium text-[var(--text-primary)]">True to Size</span>
                          <span>Runs Large</span>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                          {summaryMetrics.fit.trueToSizePct}% of {summaryMetrics.fit.sampleCount} fit review
                          {summaryMetrics.fit.sampleCount === 1 ? "" : "s"} say true to size
                        </p>
                      </>
                    ) : (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        No fit mentions in buyer reviews yet.
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    data-testid="write-review-button"
                    onClick={() => requireLoginOr(() => navigate("/orders?tab=succeed"))}
                    className="w-full h-11 rounded-[10px] bg-[#181311] hover:bg-[#2B221E] dark:bg-[#FAF2E8] dark:hover:bg-[#FFF2D8] text-white dark:text-[#181311] text-[13.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <PencilLine className="w-4 h-4" aria-hidden="true" />
                    Write a Review
                  </button>
                </aside>

                {/* Right Column: Customer Photos + Filter Pills + Sort + Review Cards */}
                <div className="min-w-0 space-y-5">
                  {customerPhotoGallery.length > 0 && (
                    <div className="space-y-2.5" data-testid="customer-photos-strip">
                      <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                        Customer Photos ({customerPhotoGallery.length})
                      </p>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {customerPhotoGallery.slice(0, 4).map((photo, idx) => {
                          const extraCount = customerPhotoGallery.length - 4;
                          const isOverlayTile = idx === 3 && extraCount > 0;
                          return (
                            <button
                              key={photo.src}
                              type="button"
                              onClick={() => setLightboxIdx(idx)}
                              aria-label={
                                isOverlayTile
                                  ? `+${extraCount} more customer photos`
                                  : `Open customer photo ${idx + 1} by ${photo.author}`
                              }
                              data-testid={`customer-photo-thumb-${idx}`}
                              className="relative w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] rounded-[12px] overflow-hidden shoe-mat border border-[var(--border-subtle)] hover:border-[var(--border-strong)] p-1.5 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <img
                                src={photo.src}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-contain shoe-cutout-img"
                              />
                              {isOverlayTile && (
                                <span className="absolute inset-0 bg-[#15110F]/65 flex items-center justify-center font-display text-[17px] font-bold text-white tabular-nums">
                                  +{extraCount}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Filter Pills + Right-Aligned Sort Select */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Review filters">
                      <button
                        type="button"
                        onClick={resetReviewFilters}
                        aria-pressed={!hasActiveReviewFilters}
                        data-testid="review-filter-all"
                        className={`h-8 px-3.5 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer ${
                          !hasActiveReviewFilters
                            ? "border-[#181311] bg-[#181311] text-white dark:border-[#FAF2E8] dark:bg-[#FAF2E8] dark:text-[#181311]"
                            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReviewWithPhoto((v) => !v);
                          setReviewPage(1);
                        }}
                        aria-pressed={reviewWithPhoto}
                        data-testid="review-filter-photo"
                        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer ${
                          reviewWithPhoto
                            ? "border-[#181311] bg-[#181311] text-white dark:border-[#FAF2E8] dark:bg-[#FAF2E8] dark:text-[#181311]"
                            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        With Photo
                      </button>
                      {REVIEW_TOPICS.map((topic) => {
                        const active = reviewTopicFilter === topic.value;
                        return (
                          <button
                            key={topic.value}
                            type="button"
                            onClick={() => {
                              setReviewTopicFilter(active ? null : topic.value);
                              setReviewPage(1);
                            }}
                            aria-pressed={active}
                            data-testid={`review-topic-${topic.value}`}
                            className={`h-8 px-3 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? "border-[#181311] bg-[#181311] text-white dark:border-[#FAF2E8] dark:bg-[#FAF2E8] dark:text-[#181311] font-semibold"
                                : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {topic.label}
                          </button>
                        );
                      })}
                      {hasActiveReviewFilters && (
                        <button
                          type="button"
                          onClick={resetReviewFilters}
                          data-testid="review-reset-filters"
                          className="inline-flex items-center gap-1 h-8 px-2.5 text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Reset Filters
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <div
                        role="group"
                        aria-label="Review layout"
                        data-testid="review-layout-toggle"
                        className="inline-flex items-center rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => setReviewLayout("list")}
                          aria-pressed={reviewLayout === "list"}
                          data-testid="review-layout-list"
                          className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[8px] text-[12px] font-semibold cursor-pointer ${
                            reviewLayout === "list"
                              ? "bg-[#181311] text-white dark:bg-[#FAF2E8] dark:text-[#181311]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <List className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>List</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewLayout("cards")}
                          aria-pressed={reviewLayout === "cards"}
                          data-testid="review-layout-cards"
                          className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-[8px] text-[12px] font-semibold cursor-pointer ${
                            reviewLayout === "cards"
                              ? "bg-[#181311] text-white dark:bg-[#FAF2E8] dark:text-[#181311]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Cards</span>
                        </button>
                      </div>

                      <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] shrink-0">
                        <span className="font-medium">Sort:</span>
                        <select
                          value={reviewSort}
                          onChange={(e) => {
                            setReviewSort(e.target.value as ReviewSortKey);
                            setReviewPage(1);
                          }}
                          data-testid="review-sort-select"
                          aria-label="Sort reviews"
                          className="h-8 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer"
                        >
                          <option value="recent">Most Recent</option>
                          <option value="highest">Highest Rated</option>
                          <option value="lowest">Lowest Rated</option>
                          <option value="helpful">Most Helpful</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  {visibleReviews.length === 0 ? (
                    <SneakerEmptyState
                      title="No reviews match those filters"
                      description="Try clearing a star rating, photo, or topic filter."
                      action={
                        <button
                          type="button"
                          onClick={resetReviewFilters}
                          className="h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                        >
                          Reset Filters
                        </button>
                      }
                    />
                  ) : (
                    <div className="space-y-3 min-w-0">
                      {reviewLayout === "cards" && (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => scrollReviewCarousel(-1)}
                            aria-label="Scroll reviews left"
                            data-testid="review-carousel-prev"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => scrollReviewCarousel(1)}
                            aria-label="Scroll reviews right"
                            data-testid="review-carousel-next"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                      <div
                        ref={reviewLayout === "cards" ? reviewCarouselRef : undefined}
                        role={reviewLayout === "cards" ? "region" : undefined}
                        aria-label={reviewLayout === "cards" ? "Customer reviews carousel" : undefined}
                        tabIndex={reviewLayout === "cards" ? 0 : undefined}
                        data-testid="pdp-reviews-list"
                        data-layout={reviewLayout}
                        className={
                          reviewLayout === "cards"
                            ? "review-snap-carousel w-full min-w-0"
                            : "space-y-3.5"
                        }
                      >
                      {visibleReviews.map((r) => {
                        const fit = detectReviewFit(r.comment);
                        const isHelpful = Boolean(helpfulVotes[r.id]);
                        const subline = [
                          r.sizeBought ? `Size ${r.sizeBought}` : null,
                          fit ? `Fit: ${fit.label}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        const firstPhoto = r.mediaUrls[0] ?? null;
                        const photoGalleryIdx = firstPhoto
                          ? customerPhotoGallery.findIndex((p) => p.src === firstPhoto)
                          : -1;

                        return (
                          <article
                            key={r.id}
                            data-testid="pdp-review-card"
                            className={`rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 ${
                              reviewLayout === "cards" ? "review-snap-card flex flex-col justify-between" : ""
                            }`}
                          >
                            {/* Top Meta Row */}
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[var(--bg-muted)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] shrink-0"
                                >
                                  {getAuthorInitials(r.author)}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                                      {r.author}
                                    </span>
                                    {r.verified && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] text-[#166534] dark:bg-[#143322] dark:text-[#86EFAC] px-2.5 py-0.5 text-[11px] font-semibold">
                                        <Check className="w-3 h-3" aria-hidden="true" />
                                        Verified Purchase
                                      </span>
                                    )}
                                  </div>
                                  {subline && (
                                    <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                                      {subline}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-0.5 shrink-0">
                                <span
                                  role="img"
                                  className="inline-flex items-center gap-0.5"
                                  aria-label={`${r.rating} out of 5 stars`}
                                >
                                  {Array.from({ length: r.rating }).map((_, i) => (
                                    <Star key={i} className="w-3.5 h-3.5 text-[#D9910E]" fill="#D9910E" aria-hidden="true" />
                                  ))}
                                  {Array.from({ length: Math.max(0, 5 - r.rating) }).map((_, i) => (
                                    <Star key={`e-${i}`} className="w-3.5 h-3.5 text-[var(--border-strong)]" aria-hidden="true" />
                                  ))}
                                </span>
                                <span className="text-[11.5px] text-[var(--text-muted)] font-mono-num">
                                  {formatDateWib(r.dateIso)}
                                </span>
                              </div>
                            </div>

                            {/* Body + Optional Right Thumbnail */}
                            <div className="flex items-start justify-between gap-4">
                              <div className="space-y-3 min-w-0 flex-1">
                                <p className="text-[13.5px] text-[var(--text-primary)] leading-relaxed">
                                  {r.comment}
                                </p>

                                {r.topics.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {r.topics.map((t) => (
                                      <span
                                        key={t}
                                        className="px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-secondary)]"
                                      >
                                        {REVIEW_TOPIC_LABELS[t] ?? t}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                <button
                                  type="button"
                                  aria-pressed={isHelpful}
                                  data-testid={`review-helpful-${r.id}`}
                                  data-gsap="review-helpful"
                                  onClick={() =>
                                    requireLoginOr(() =>
                                      setHelpfulVotes((prev) => ({
                                        ...prev,
                                        [r.id]: !prev[r.id],
                                      }))
                                    )
                                  }
                                  className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-[11.5px] font-medium cursor-pointer ${
                                    isHelpful
                                      ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)] font-semibold"
                                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                                  }`}
                                >
                                  <ThumbsUp className="w-3 h-3" aria-hidden="true" />
                                  <span>Helpful ({isHelpful ? 1 : 0})</span>
                                </button>
                              </div>

                              {firstPhoto && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxIdx(photoGalleryIdx >= 0 ? photoGalleryIdx : 0)
                                  }
                                  aria-label={`View customer photo by ${r.author}`}
                                  className="w-[72px] h-[72px] sm:w-[82px] sm:h-[82px] rounded-[12px] shoe-mat border border-[var(--border-subtle)] hover:border-[var(--border-strong)] p-1.5 flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <img
                                    src={firstPhoto}
                                    alt={`Customer photo for ${product.name}`}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-contain shoe-cutout-img"
                                  />
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })}
                      </div>
                    </div>
                  )}

                  {totalFilteredReviews > REVIEWS_PER_PAGE && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]"
                      data-testid="reviews-pagination"
                    >
                      <span className="text-[12px] text-[var(--text-muted)] font-mono-num">
                        Page {safeReviewPage} of {totalReviewPages} · {totalFilteredReviews} review{totalFilteredReviews === 1 ? "" : "s"}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeReviewPage <= 1}
                          onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={safeReviewPage >= totalReviewPages}
                          onClick={() => setReviewPage((p) => Math.min(totalReviewPages, p + 1))}
                          data-testid="reviews-next-page"
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Next
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Accessible Customer Review Photo Lightbox */}
          <AnimatePresence>
            {lightboxIdx !== null && customerPhotoGallery[lightboxIdx] && (
              <>
                <motion.div
                  key="lb-bg"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setLightboxIdx(null)}
                  className="fixed inset-0 z-50 bg-[#15110F]/75 backdrop-blur-xs"
                />
                <motion.div
                  key="lb-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Customer review photo"
                  data-testid="review-photo-lightbox"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[540px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3"
                  style={{ boxShadow: "var(--shadow-modal)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[12.5px] text-[var(--text-secondary)]">
                      <span className="font-bold text-[var(--text-primary)]">
                        {customerPhotoGallery[lightboxIdx]!.author}
                      </span>
                      <span className="mx-1.5">·</span>
                      <span className="font-mono-num">
                        {formatDateWib(customerPhotoGallery[lightboxIdx]!.dateIso)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLightboxIdx(null)}
                      aria-label="Close photo lightbox"
                      className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="aspect-square rounded-[var(--radius-lg)] shoe-mat border border-[var(--border-subtle)] p-6 flex items-center justify-center">
                    <img
                      src={customerPhotoGallery[lightboxIdx]!.src}
                      alt={`Customer photo by ${customerPhotoGallery[lightboxIdx]!.author}`}
                      className="w-full h-full object-contain shoe-cutout-img"
                    />
                  </div>
                  {customerPhotoGallery.length > 1 && (
                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxIdx(
                            (lightboxIdx - 1 + customerPhotoGallery.length) %
                              customerPhotoGallery.length
                          )
                        }
                        aria-label="Previous customer photo"
                        className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        Prev
                      </button>
                      <span className="text-[12px] font-mono-num text-[var(--text-muted)]">
                        {lightboxIdx + 1} / {customerPhotoGallery.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxIdx((lightboxIdx + 1) % customerPhotoGallery.length)
                        }
                        aria-label="Next customer photo"
                        className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </motion.div>
              </>
            )}
          </AnimatePresence>
      </>

      {/* Add-to-Cart Confirmation Popup (#35) */}
      <AddToCartPopup item={cartPopup} onClose={() => setCartPopup(null)} />

      {/* EU/US/UK/CM Size Guide Modal */}
      <AnimatePresence>
        {sizeGuideOpen && (
          <>
            <motion.div
              key="sg-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSizeGuideOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45"
            />
            <motion.div
              key="sg-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Shoe Size Guide"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-[18px] font-bold text-[var(--text-primary)]">
                  Size Guide (EU / US / UK / CM)
                </h3>
                <button
                  type="button"
                  onClick={() => setSizeGuideOpen(false)}
                  aria-label="Close size guide"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <table className="w-full text-[13px] font-mono-num">
                <thead>
                  <tr className="border-b border-[var(--border-strong)] text-[var(--text-muted)] text-left">
                    <th className="py-2">EU</th>
                    <th className="py-2">US</th>
                    <th className="py-2">UK</th>
                    <th className="py-2">Foot CM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-primary)]">
                  {SIZE_GUIDE_ROWS.map((row) => (
                    <tr key={row.eu}>
                      <td className="py-2 font-semibold">{row.eu}</td>
                      <td className="py-2">{row.us}</td>
                      <td className="py-2">{row.uk}</td>
                      <td className="py-2">{row.cm} cm</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
