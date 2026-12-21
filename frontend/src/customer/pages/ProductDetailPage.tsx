import { Bell, Heart, MessageCircle, Ruler, Star, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  StatusBadge,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import { resolveProductByRouteParams } from "../data/catalogHelpers";
import { SEED_PRODUCTS, SIZE_GUIDE_ROWS } from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi, type LiveProduct } from "../services/liveClient";
import { buildLoginRedirectPath } from "../components/RequireCustomerAuth";

interface ProductDetailPageProps {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
  onAddToCart: (productId: string, variantId: string) => void;
  onAskStaff: (productName: string) => void;
}

const ANGLE_LABELS = [
  "Hero 3/4",
  "Side View",
  "Rear Angle",
  "Top View",
  "Outsole",
  "Detail",
];

export function ProductDetailPage({
  wishlist,
  onToggleWishlist,
  onAddToCart,
  onAskStaff,
}: ProductDetailPageProps) {
  const { origin, slugWithIds } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { liveMode, authStatus, stockAlerts, toggleStockAlert, reviews } = useCustomer();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [angleIdx, setAngleIdx] = useState(0);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [addedToast, setAddedToast] = useState(false);
  const [liveProduct, setLiveProduct] = useState<LiveProduct | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [liveNotFound, setLiveNotFound] = useState(false);

  useEffect(() => {
    if (!liveMode) return;
    if (!origin || !slugWithIds) {
      setLiveProduct(null);
      setLiveNotFound(true);
      setLiveLoading(false);
      return;
    }
    let active = true;
    setLiveLoading(true);
    setLiveNotFound(false);
    customerLiveApi
      .getProduct(origin, slugWithIds)
      .then((p) => {
        if (!active) return;
        setLiveProduct(p);
      })
      .catch(() => {
        if (!active) return;
        setLiveProduct(null);
        setLiveNotFound(true);
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, origin, slugWithIds]);

  const product = liveMode
    ? liveProduct
    : resolveProductByRouteParams(origin, slugWithIds, SEED_PRODUCTS);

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

  const productReviews =
    liveMode && liveProduct?.reviews
      ? liveProduct.reviews.map((r) => ({
          id: r.id,
          productId: product.id,
          orderToken: "",
          author: r.authorName,
          city: "Indonesia",
          rating: r.rating,
          dateIso: r.createdAt,
          verified: r.verified,
          sizeBought: "Verified",
          comment: r.comment,
        }))
      : reviews.filter((r) => !r.productId || r.productId === product.id);
  const activeVariant =
    product.variants.find((v) => v.id === selectedVariantId) ?? null;
  const alertSaved = activeVariant ? stockAlerts.includes(activeVariant.id) : false;
  const displayPrice =
    activeVariant?.salePriceIdr ??
    activeVariant?.priceIdr ??
    product.variants[0]?.salePriceIdr ??
    product.variants[0]?.priceIdr ??
    0;
  const comparePrice = activeVariant?.priceIdr ?? product.variants[0]?.priceIdr ?? 0;
  const isSale = displayPrice < comparePrice;
  const isOutOfStock = activeVariant ? activeVariant.stockAvailable === 0 : false;
  const isLowStock = activeVariant
    ? activeVariant.stockAvailable > 0 &&
      activeVariant.stockAvailable <= activeVariant.lowStockThreshold
    : false;
  const isWishlisted = wishlist.includes(product.id);

  const requireLoginOr = (fn: () => void) => {
    if (authStatus !== "authenticated") {
      navigate(buildLoginRedirectPath(location.pathname, location.search));
      return;
    }
    fn();
  };

  const handleAdd = () => {
    if (!activeVariant) {
      setSizeError("Select an EU shoe size before adding to your bag.");
      return;
    }
    if (isOutOfStock) return;
    setSizeError(null);
    requireLoginOr(() => {
      onAddToCart(product.id, activeVariant.id);
      setAddedToast(true);
      setTimeout(() => setAddedToast(false), 2200);
    });
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <Link to={`/catalog?origin=${product.brandOrigin}`} className="hover:text-[var(--text-primary)] capitalize">
            {product.brandOrigin}
          </Link>
          <span>/</span>
          <span className="text-[var(--text-secondary)] truncate max-w-[240px]">{product.name}</span>
        </nav>
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Sign in to complete purchase or chat"
          message="Public visitors can view specs and reviews; Cart, Wishlist, and Chat Staff require a Customer session."
          actionLabel="Continue Viewing Product"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner
          title="Unable to load live stock"
          onRetry={() => setStateMode("populated")}
        />
      ) : stateMode === "loading" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 h-[460px] rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="lg:col-span-5 h-[460px] rounded-[var(--radius-xl)] skeleton-pulse" />
        </div>
      ) : (
        <>
          {(stateMode === "validation" || sizeError) && (
            <ValidationSummary
              errors={[sizeError ?? "Select a shoe size (EU) before adding to cart."]}
            />
          )}

          {/* Editorial Studio Sneaker Stage + Sticky Size & Buy Rail (03_product_detail.jpeg) */}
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
                  initial={{ opacity: 0.72, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 w-full max-w-[460px] h-full object-contain shoe-cutout-img"
                />
              </div>

              {/* Bottom Horizontal Angle Thumbnails w/ 2px Crimson Active Underline */}
              <div
                className={`grid gap-2.5 max-w-2xl mx-auto ${
                  galleryImages.length <= 4
                    ? "grid-cols-4"
                    : galleryImages.length === 5
                      ? "grid-cols-5"
                      : "grid-cols-3 sm:grid-cols-6"
                }`}
              >
                {galleryImages.map((imgUrl, idx) => (
                  <button
                    key={imgUrl}
                    type="button"
                    onClick={() => setAngleIdx(idx)}
                    aria-pressed={idx === safeAngleIdx}
                    className={`rounded-[var(--radius-md)] shoe-mat border p-2 flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                      idx === safeAngleIdx
                        ? "border-[var(--border-strong)] border-b-2 border-b-[var(--brand-primary)]"
                        : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <img
                      src={imgUrl}
                      alt=""
                      className="w-12 h-11 object-contain shoe-cutout-img"
                    />
                    <span className="text-[11px] font-medium text-[#473D36] truncate max-w-full">
                      {ANGLE_LABELS[idx] ?? `View ${idx + 1}`}
                    </span>
                  </button>
                ))}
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
                    {product.ratingCount} verified reviews
                  </a>
                </div>
              </div>

              <div className="border-y border-[var(--border-subtle)] py-4 flex items-baseline gap-3">
                <span className="font-mono-num text-[26px] font-semibold text-[var(--text-primary)]">
                  {formatIdr(displayPrice)}
                </span>
                {isSale && (
                  <span className="font-mono-num text-[14px] text-[var(--text-muted)] line-through">
                    {formatIdr(comparePrice)}
                  </span>
                )}
              </div>

              {/* EU Size Grid + Size Guide Modal Trigger */}
              <div className="space-y-3">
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
                  {product.variants.map((v) => {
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
                    onClick={handleAdd}
                    className="w-full h-12 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-bold transition-colors cursor-pointer"
                  >
                    {addedToast ? "Added to Bag ✓" : "Add to Cart"}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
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
                    onClick={() => requireLoginOr(() => onAskStaff(product.name))}
                    className="h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                    Ask Staff
                  </button>
                </div>
              </div>

              <div className="border-t border-[var(--border-subtle)] pt-4 space-y-2 text-[13px] text-[var(--text-secondary)]">
                <p>{product.description}</p>
                <p className="text-[12px] font-mono text-[var(--text-muted)]">
                  Weight: {product.weightGrams} g · Ships from Jakarta · 7-day size exchange
                </p>
              </div>
            </div>
          </div>

          {/* Verified Reviews Section */}
          <section id="reviews" className="space-y-5 pt-4 border-t border-[var(--border-subtle)]">
            <h2 className="text-[24px] font-bold text-[var(--text-primary)]">
              Verified 5-Star Reviews ({product.ratingCount})
            </h2>
            {stateMode === "empty" ? (
              <SneakerEmptyState
                title="No reviews yet"
                description="Verified buyers who receive this pair can post a review within their Order Detail page."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {productReviews.map((r) => (
                  <article
                    key={r.id}
                    className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-0.5">
                        {Array.from({ length: r.rating }).map((_, i) => (
                          <Star key={i} className="w-3.5 h-3.5 text-[#C98212]" fill="#C98212" aria-hidden="true" />
                        ))}
                      </span>
                      <StatusBadge tone="success">Verified · {r.sizeBought}</StatusBadge>
                    </div>
                    <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                      {r.comment}
                    </p>
                    <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                      <span className="font-medium text-[var(--text-primary)]">{r.author}</span>
                      <span className="font-mono">{formatDateWib(r.dateIso)}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}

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
      <div className="flex justify-end pt-2">
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>
    </div>
  );
}
