import { ArrowRight, Check, Heart, MapPin, Minus, Plus, StickyNote, Trash2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { PaymentChannel } from "@aus/shared/contracts/common";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
} from "../data/mockData";
import {
  computeCheckoutPricing,
  validateCoupon,
  type CartItem,
} from "../data/pricing";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";

export type { CartItem };

const LeafletAddressMap = lazy(() =>
  import("../components/LeafletAddressMap").then((m) => ({
    default: m.LeafletAddressMap,
  }))
);

const PAYMENT_RAILS: Array<{ id: PaymentChannel; label: string; group: string }> = [
  { id: "gopay", label: "GoPay", group: "E-Wallet" },
  { id: "ovo", label: "OVO", group: "E-Wallet" },
  { id: "dana", label: "DANA", group: "E-Wallet" },
  { id: "qris", label: "QRIS", group: "Instant QR" },
  { id: "va_bca", label: "BCA Virtual Account", group: "Bank VA" },
  { id: "va_bni", label: "BNI Virtual Account", group: "Bank VA" },
  { id: "va_bri", label: "BRI Virtual Account", group: "Bank VA" },
  { id: "va_mandiri", label: "Mandiri Virtual Account", group: "Bank VA" },
  { id: "va_permata", label: "Permata Virtual Account", group: "Bank VA" },
  { id: "alfamart", label: "Alfamart", group: "Minimarket" },
  { id: "indomaret", label: "Indomaret", group: "Minimarket" },
];

export function computePricing(
  items: CartItem[],
  shippingFee: number,
  appliedCouponCode: string | null
) {
  return computeCheckoutPricing(
    items,
    shippingFee,
    appliedCouponCode,
    SEED_PRODUCTS,
    SEED_COUPONS,
    SEED_FEE_CONFIG
  );
}

export function CartPage() {
  const {
    liveMode,
    cart,
    cartNotes,
    liveCartItems,
    liveCartPricing,
    couriers,
    wishlist,
    addToWishlist,
    updateCartQty,
    removeFromCart,
    updateCartNote,
    updateCartNotes,
    checkoutDraft,
    updateCheckoutDraft,
  } = useCustomer();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [couponInput, setCouponInput] = useState(
    checkoutDraft.couponCode ?? ""
  );
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [liveDiscountIdr, setLiveDiscountIdr] = useState(0);
  const [notesOpen, setNotesOpen] = useState(() => Boolean(cartNotes.trim()));
  const notesToggledRef = useRef(false);
  const [wishlistToast, setWishlistToast] = useState<string | null>(null);

  useEffect(() => {
    if (!notesToggledRef.current && cartNotes.trim()) {
      setNotesOpen(true);
    }
  }, [cartNotes]);

  const handleAddToWishlist = (productId: string, productName: string) => {
    const res = addToWishlist(productId);
    setWishlistToast(
      res === "added"
        ? `Saved ${productName} to wishlist.`
        : `${productName} is already in your wishlist.`
    );
    window.setTimeout(() => setWishlistToast(null), 2600);
  };

  const effectiveCouriers = liveMode ? couriers : SEED_COURIERS;
  const activeTier =
    effectiveCouriers
      .flatMap((c) => c.serviceTiers)
      .find((t) => t.id === checkoutDraft.courierTierId) ??
    effectiveCouriers[0]?.serviceTiers[0] ?? {
      id: "",
      tierName: "REG",
      baseRateIdr: 0,
      etaMinDays: 2,
      etaMaxDays: 4,
    };

  const mockPricing = computePricing(
    cart,
    activeTier.baseRateIdr,
    checkoutDraft.couponCode
  );
  const pricing = liveMode && liveCartPricing
    ? {
        subtotal: liveCartPricing.merchandiseSubtotalIdr,
        discount: liveDiscountIdr,
        shippingFee: activeTier.baseRateIdr,
        serviceCharge: liveCartPricing.serviceChargeAmountIdr,
        tax: liveCartPricing.taxAmountIdr,
        total:
          Math.max(0, liveCartPricing.merchandiseSubtotalIdr - liveDiscountIdr) +
          activeTier.baseRateIdr +
          liveCartPricing.serviceChargeAmountIdr +
          liveCartPricing.taxAmountIdr,
        appliedCoupon: checkoutDraft.couponCode,
        couponError: null as string | null,
      }
    : mockPricing;

  const applyCoupon = async (raw?: string) => {
    const code = (raw ?? couponInput).trim().toUpperCase();
    if (!code) {
      setCouponErr(null);
      setLiveDiscountIdr(0);
      updateCheckoutDraft({ couponCode: null });
      return;
    }
    if (liveMode) {
      try {
        const res = await customerLiveApi.validateCoupon(code);
        setCouponErr(null);
        setLiveDiscountIdr(res.discountAmountIdr);
        setCouponInput(res.couponCode);
        updateCheckoutDraft({ couponCode: res.couponCode });
      } catch (err) {
        setLiveDiscountIdr(0);
        setCouponErr(err instanceof Error ? err.message : `Coupon "${code}" cannot be applied.`);
      }
      return;
    }
    const check = validateCoupon(code, cart, SEED_PRODUCTS, SEED_COUPONS);
    if (!check.valid) {
      setCouponErr(check.error ?? `Coupon "${code}" cannot be applied.`);
      return;
    }
    setCouponErr(null);
    setCouponInput(check.coupon!.code);
    updateCheckoutDraft({ couponCode: check.coupon!.code });
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {wishlistToast && (
        <div
          role="status"
          className="fixed bottom-20 right-5 z-50 rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] px-4 py-2 text-[12px] font-semibold"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          {wishlistToast}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
          Shopping Cart
        </h1>
        <button
          type="button"
          data-testid="cart-notes-toggle"
          aria-expanded={notesOpen}
          aria-controls="cart-order-notes-section"
          onClick={() => {
            notesToggledRef.current = true;
            setNotesOpen((v) => !v);
          }}
          className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-[12.5px] font-semibold transition-colors cursor-pointer ${
            notesOpen || cartNotes.trim()
              ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
          }`}
        >
          <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
          Notes{cartNotes.trim() ? " (Saved)" : ""}
        </button>
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Sign in to view your cart"
          message="Your cart is reserved per authenticated Customer session."
          actionLabel="Back to Cart Preview"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "empty" || (liveMode ? liveCartItems.length === 0 : cart.length === 0) ? (
        <SneakerEmptyState
          title="Your cart is empty"
          description="Explore local Indonesian and imported sneakers to add your first pair."
          action={
            <Link
              to="/catalog"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Browse Catalog
            </Link>
          }
        />
      ) : stateMode === "loading" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-[280px] rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="lg:col-span-4 h-[280px] rounded-[var(--radius-xl)] skeleton-pulse" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-3">
            {liveMode
              ? liveCartItems.map((it) => {
                  const savedInWishlist = wishlist.includes(it.productId);
                  return (
                  <div
                    key={it.variantId}
                    className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col sm:flex-row gap-4"
                  >
                    <img
                      src={it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                      alt={it.productName}
                      className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat object-contain shoe-cutout-img p-2 shrink-0"
                    />
                    <div className="flex-1 space-y-2 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                            {it.brand} · {it.brandOrigin === "local" ? "Local" : "Imported"}
                          </p>
                          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                            {it.productName}
                          </h2>
                          <p className="text-[12px] text-[var(--text-secondary)]">
                            {it.colorway} · EU {it.sizeEu} · {it.stockAvailable} available
                          </p>
                        </div>
                        <span className="font-mono-num text-[15px] font-semibold shrink-0">
                          {formatIdr(it.lineTotalIdr)}
                        </span>
                      </div>
                      <input
                        type="text"
                        aria-label={`Order note for ${it.productName}`}
                        value={it.itemNote}
                        maxLength={200}
                        onChange={(e) => updateCartNote(it.variantId, e.target.value)}
                        placeholder="Optional item note (e.g., extra lace or gift wrap)..."
                        className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                          <button
                            type="button"
                            onClick={() => updateCartQty(it.variantId, -1)}
                            aria-label="Decrease quantity"
                            className="w-8 h-8 flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center font-mono-num text-[13px] font-semibold">
                            {it.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(it.variantId, 1)}
                            aria-label="Increase quantity"
                            className="w-8 h-8 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleAddToWishlist(it.productId, it.productName)}
                            aria-label={
                              savedInWishlist
                                ? `Saved in wishlist: ${it.productName}`
                                : `Add to wishlist: ${it.productName}`
                            }
                            aria-pressed={savedInWishlist}
                            className={`inline-flex items-center gap-1 min-h-[26px] py-1 px-1.5 rounded-[var(--radius-sm)] text-[12px] font-medium hover:underline cursor-pointer ${
                              savedInWishlist
                                ? "text-[var(--brand-link-aa)]"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <Heart
                              className="w-3.5 h-3.5"
                              fill={savedInWishlist ? "currentColor" : "none"}
                              aria-hidden="true"
                            />
                            {savedInWishlist ? "Saved in wishlist" : "Add to wishlist"}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFromCart(it.variantId)}
                            className="inline-flex items-center gap-1 min-h-[26px] py-1 px-1 text-[12px] text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })
              : cart.map((item) => {
                  const p = SEED_PRODUCTS.find((x) => x.id === item.productId);
                  const v = p?.variants.find((x) => x.id === item.variantId);
                  if (!p || !v) return null;
                  const savedInWishlist = wishlist.includes(p.id);
                  return (
                    <div
                      key={item.variantId}
                      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col sm:flex-row gap-4"
                    >
                      <img
                        src={p.images[0]}
                        alt={p.name}
                        className="w-24 h-24 rounded-[var(--radius-md)] bg-[var(--bg-surface)] object-contain p-2 shrink-0"
                      />
                      <div className="flex-1 space-y-2 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                              {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"}
                            </p>
                            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                              {p.name}
                            </h2>
                            <p className="text-[12px] text-[var(--text-secondary)]">
                              {v.colorway} · EU {v.sizeEu} ({v.sizeCm} cm) · {v.stockAvailable} available
                            </p>
                          </div>
                          <span className="font-mono-num text-[15px] font-semibold shrink-0">
                            {formatIdr((v.salePriceIdr ?? v.priceIdr) * item.qty)}
                          </span>
                        </div>
                        <input
                          type="text"
                          aria-label={`Order note for ${p.name}`}
                          value={item.note}
                          maxLength={200}
                          onChange={(e) => updateCartNote(item.variantId, e.target.value)}
                          placeholder="Optional item note (e.g., extra lace or gift wrap)..."
                          className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.variantId, -1)}
                              aria-label="Decrease quantity"
                              className="w-8 h-8 flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center font-mono-num text-[13px] font-semibold">
                              {item.qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.variantId, 1)}
                              aria-label="Increase quantity"
                              className="w-8 h-8 flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleAddToWishlist(p.id, p.name)}
                              aria-label={
                                savedInWishlist
                                  ? `Saved in wishlist: ${p.name}`
                                  : `Add to wishlist: ${p.name}`
                              }
                              aria-pressed={savedInWishlist}
                              className={`inline-flex items-center gap-1 min-h-[26px] py-1 px-1.5 rounded-[var(--radius-sm)] text-[12px] font-medium hover:underline cursor-pointer ${
                                savedInWishlist
                                  ? "text-[var(--brand-link-aa)]"
                                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              <Heart
                                className="w-3.5 h-3.5"
                                fill={savedInWishlist ? "currentColor" : "none"}
                                aria-hidden="true"
                              />
                              {savedInWishlist ? "Saved in wishlist" : "Add to wishlist"}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFromCart(item.variantId)}
                              className="inline-flex items-center gap-1 min-h-[26px] py-1 px-1 text-[12px] text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

            {notesOpen && (
              <section
                id="cart-order-notes-section"
                data-testid="cart-notes-section"
                className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cart-order-notes-input"
                    className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-primary)]"
                  >
                    <StickyNote className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                    Order Notes
                  </label>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--text-muted)]">
                    <span>{cartNotes.length}/500</span>
                    {cartNotes && (
                      <button
                        type="button"
                        onClick={() => updateCartNotes("")}
                        className="text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="cart-order-notes-input"
                  rows={3}
                  maxLength={500}
                  value={cartNotes}
                  onChange={(e) => updateCartNotes(e.target.value)}
                  placeholder="Add delivery instructions, double-box preference, or gift message (carried into Checkout)..."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
                />
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Saved automatically and carried directly into your Checkout summary and order details.
                </p>
              </section>
            )}
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-[92px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-peach)] p-6 space-y-4">
            <h2 className="font-display text-[18px] font-bold">Order Summary</h2>
            <div className="space-y-2.5">
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Coupon code"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Coupon code (e.g., ALPHA10)"
                  className="flex-1 h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px]"
                />
                <button
                  type="button"
                  onClick={() => void applyCoupon()}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-semibold hover:bg-[var(--bg-muted)] cursor-pointer"
                >
                  Apply
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SEED_COUPONS.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => void applyCoupon(c.code)}
                    title={c.termsSummary}
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-mono cursor-pointer ${
                      pricing.appliedCoupon === c.code
                        ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    {c.code}
                  </button>
                ))}
              </div>
              {(couponErr || stateMode === "validation" || pricing.couponError) && (
                <ValidationSummary
                  errors={[
                    couponErr ??
                      pricing.couponError ??
                      "Coupon ALPHA10 requires min. Rp 500.000.",
                  ]}
                />
              )}
              {pricing.appliedCoupon && (
                <div className="flex items-center justify-between text-[12px] text-[var(--status-success-ink)]">
                  <span>
                    Applied 1 coupon:{" "}
                    <strong className="font-mono">{pricing.appliedCoupon}</strong>{" "}
                    (non-stackable)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCouponInput("");
                      setCouponErr(null);
                      updateCheckoutDraft({ couponCode: null });
                    }}
                    aria-label="Remove applied coupon"
                    className="p-0.5 hover:underline cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <dl className="space-y-2 text-[13px] border-t border-[var(--border-subtle)] pt-3">
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Merchandise Subtotal</dt>
                <dd className="font-mono-num">{formatIdr(pricing.subtotal)}</dd>
              </div>
              <div className="flex justify-between text-[var(--status-success-ink)]">
                <dt>Coupon Discount</dt>
                <dd className="font-mono-num">-{formatIdr(pricing.discount)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Estimated Shipping ({activeTier.tierName})</dt>
                <dd className="font-mono-num">{formatIdr(pricing.shippingFee)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Service Charge</dt>
                <dd className="font-mono-num">{formatIdr(pricing.serviceCharge)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Tax (PPN {SEED_FEE_CONFIG.taxRatePercent}%)</dt>
                <dd className="font-mono-num">{formatIdr(pricing.tax)}</dd>
              </div>
              <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold">
                <dt>Total Payment</dt>
                <dd className="font-mono-num">{formatIdr(pricing.total)}</dd>
              </div>
            </dl>

            <Link
              to="/checkout"
              className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold inline-flex items-center justify-center gap-2"
            >
              Proceed to Checkout
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Accessible Swipe-to-Confirm Slider ONLY (#39, 6A) — supports touch, mouse drag & keyboard. */
function SwipeToConfirm({
  totalLabel,
  submitting,
  onConfirm,
}: {
  totalLabel: string;
  submitting: boolean;
  onConfirm: () => Promise<boolean>;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lockedRef = useRef(false);
  const startXRef = useRef(0);
  const [progress, setProgress] = useState(0);
  const [confirmed, setConfirmed] = useState(false);

  const getMaxDrag = () => {
    const w = trackRef.current?.getBoundingClientRect().width ?? 320;
    return Math.max(w - 56, 120);
  };

  const triggerConfirm = async () => {
    if (lockedRef.current || submitting) return;
    lockedRef.current = true;
    setProgress(1);
    setConfirmed(true);
    try {
      const ok = await onConfirm();
      if (!ok) {
        lockedRef.current = false;
        setConfirmed(false);
        setProgress(0);
      }
    } catch {
      lockedRef.current = false;
      setConfirmed(false);
      setProgress(0);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lockedRef.current || submitting) return;
    draggingRef.current = true;
    startXRef.current = e.clientX - progress * getMaxDrag();
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || lockedRef.current || submitting) return;
    const maxDrag = getMaxDrag();
    const next = Math.max(0, Math.min(1, (e.clientX - startXRef.current) / maxDrag));
    setProgress(next);
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (progress >= 0.85) {
      void triggerConfirm();
    } else {
      setProgress(0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (lockedRef.current || submitting) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = Math.min(1, progress + 0.25);
      if (next >= 0.85) {
        void triggerConfirm();
      } else {
        setProgress(next);
      }
    } else if (e.key === "ArrowLeft" || e.key === "Home") {
      e.preventDefault();
      setProgress(0);
    } else if (e.key === "End" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      void triggerConfirm();
    }
  };

  const progressPct = Math.round(progress * 100);
  const thumbLeft = `calc(${progress} * (100% - 54px) + 4px)`;

  return (
    <div className="space-y-2">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        data-testid="swipe-to-confirm"
        aria-label={`Swipe right or press Enter to confirm order totaling ${totalLabel}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPct}
        aria-disabled={submitting || confirmed}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        className="relative w-full h-[54px] rounded-full border-2 border-[var(--border-strong)] bg-[var(--bg-muted)] overflow-hidden select-none touch-none flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-aa)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)] cursor-grab active:cursor-grabbing"
      >
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 bg-[var(--brand-primary-aa)]/20 transition-[width] duration-75 motion-reduce:transition-none"
          style={{ width: `${Math.max(progressPct, 0)}%` }}
        />
        <span
          className="relative z-10 w-full text-center text-[13.5px] font-semibold text-[var(--text-primary)] pointer-events-none pl-12 pr-4 font-mono-num"
          style={{ opacity: confirmed ? 1 : Math.max(0.25, 1 - progress * 0.7) }}
        >
          {confirmed || submitting
            ? "Locking 30m Stock Hold..."
            : `Swipe to Confirm Order · ${totalLabel}`}
        </span>
        <span
          data-testid="swipe-to-confirm-thumb"
          aria-hidden="true"
          style={{ left: thumbLeft }}
          className={`absolute top-1 z-20 w-[44px] h-[44px] rounded-full flex items-center justify-center text-[#FFFDF9] transition-[left,background-color] duration-75 motion-reduce:transition-none ${
            confirmed ? "bg-[var(--status-success-ink)]" : "bg-[var(--brand-primary-aa)]"
          }`}
        >
          {confirmed ? (
            <Check className="w-5 h-5" />
          ) : (
            <ArrowRight className="w-5 h-5" />
          )}
        </span>
      </div>
      <p className="text-[11.5px] text-[var(--text-muted)] text-center">
        Drag slider right on touch/desktop, or focus and press <kbd className="font-mono px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">ArrowRight</kbd> / <kbd className="font-mono px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">Enter</kbd>.
      </p>
    </div>
  );
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const {
    liveMode,
    cart,
    cartNotes,
    liveCartItems,
    liveCartPricing,
    couriers,
    addresses,
    checkoutDraft,
    updateCheckoutDraft,
    createOrderFromCheckout,
    refreshCart,
    refreshOrders,
    refreshAddresses,
  } = useCustomer();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const activeAddress =
    addresses.find((a) => a.id === checkoutDraft.addressId) ?? addresses[0];
  const [pinCoords, setPinCoords] = useState<{ lat: number; lng: number }>({
    lat: activeAddress?.latitude ?? -6.2297,
    lng: activeAddress?.longitude ?? 106.8091,
  });

  useEffect(() => {
    if (activeAddress) {
      setPinCoords({
        lat: activeAddress.latitude,
        lng: activeAddress.longitude,
      });
    }
  }, [activeAddress?.id]);

  const effectiveCouriers = liveMode ? couriers : SEED_COURIERS;
  const activeTier =
    effectiveCouriers
      .flatMap((c) => c.serviceTiers)
      .find((t) => t.id === checkoutDraft.courierTierId) ??
    effectiveCouriers[0]?.serviceTiers[0] ?? {
      id: "",
      tierName: "REG",
      baseRateIdr: 0,
      etaMinDays: 2,
      etaMaxDays: 4,
    };
  const mockPricing = computePricing(
    cart,
    activeTier.baseRateIdr,
    checkoutDraft.couponCode
  );
  const pricing = liveMode && liveCartPricing
    ? {
        subtotal: liveCartPricing.merchandiseSubtotalIdr,
        discount: liveCartPricing.discountAmountIdr,
        shippingFee: activeTier.baseRateIdr,
        serviceCharge: liveCartPricing.serviceChargeAmountIdr,
        tax: liveCartPricing.taxAmountIdr,
        total:
          liveCartPricing.merchandiseSubtotalIdr +
          activeTier.baseRateIdr +
          liveCartPricing.serviceChargeAmountIdr +
          liveCartPricing.taxAmountIdr,
        appliedCoupon: checkoutDraft.couponCode,
        couponError: null as string | null,
      }
    : mockPricing;

  const handleConfirm = async (): Promise<boolean> => {
    if (submitting) return false;
    setSubmitting(true);
    try {
      if (liveMode) {
        if (!activeAddress) {
          setSubmitErrors(["Select or add a delivery address before confirming."]);
          return false;
        }
        if (!activeTier.id) {
          setSubmitErrors(["Select a valid Indonesian courier tier."]);
          return false;
        }
        try {
          // Persist moved Leaflet pinCoords into encrypted customer address before checkout snapshots it
          if (
            Math.abs(pinCoords.lat - activeAddress.latitude) > 0.0001 ||
            Math.abs(pinCoords.lng - activeAddress.longitude) > 0.0001
          ) {
            await customerLiveApi.patchAddress(activeAddress.id, {
              latitude: pinCoords.lat,
              longitude: pinCoords.lng,
            });
            await refreshAddresses();
          }
          const idemKey = `aus_chk_${crypto.randomUUID().replace(/-/g, "")}`;
          const res = await customerLiveApi.submitCheckout(
            {
              addressId: activeAddress.id,
              courierServiceId: activeTier.id,
              paymentChannel: checkoutDraft.paymentChannel,
              couponCode: checkoutDraft.couponCode || undefined,
              orderNotes: cartNotes.trim() || undefined,
            },
            idemKey
          );
          setSubmitErrors([]);
          await Promise.all([refreshCart(), refreshOrders()]);
          navigate(`/pay/${res.orderToken}`);
          return true;
        } catch (err) {
          setSubmitErrors([err instanceof Error ? err.message : "Checkout failed."]);
          return false;
        }
      }
      const res = createOrderFromCheckout(pinCoords);
      if (!res.ok) {
        setSubmitErrors(res.errors);
        return false;
      }
      setSubmitErrors([]);
      navigate(`/pay/${res.order.orderToken}`);
      return true;
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="space-y-2 border-b border-[var(--border-subtle)] pb-4">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <Link to="/cart" className="hover:text-[var(--text-primary)]">Shopping Cart</Link>
          <span>/</span>
          <span className="text-[var(--text-primary)]">Checkout</span>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[28px] sm:text-[34px] font-extrabold tracking-[-0.025em] uppercase">
              Checkout
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Review your items, confirm delivery pinpoint, and complete your order.
            </p>
          </div>
          <span className="text-[12px] font-medium text-[var(--text-muted)]">
            Chat pill hidden on Checkout &amp; Payment
          </span>
        </div>
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Customer Sign-In Required"
          message="Checkout requires an authenticated Customer session."
          actionLabel="Back to Checkout"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner
          title="Stock hold conflict (HTTP 409)"
          message="Another shopper reserved the final EU 42 pair. Refresh availability or pick another size."
          onRetry={() => setStateMode("populated")}
        />
      ) : (liveMode ? liveCartItems.length === 0 : cart.length === 0) ? (
        <SneakerEmptyState
          title="Nothing to check out"
          description="Your cart is currently empty. Add sneakers before confirming an order."
          action={
            <Link
              to="/catalog"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Browse Catalog
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-6">
            {/* Delivery Address + Interactive Leaflet OpenStreetMap Pinpoint (FR-07, FR-09) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[18px] font-bold">1. Delivery Address &amp; Pinpoint</h2>
                <Link
                  to="/settings/addresses"
                  className="text-[12px] font-semibold brand-link hover:underline"
                >
                  Manage Saved Addresses
                </Link>
              </div>
              {addresses.length === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)]">
                  No saved addresses yet. Add one in Settings before ordering.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {addresses.map((addr) => {
                    const selected = addr.id === activeAddress?.id;
                    return (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => updateCheckoutDraft({ addressId: addr.id })}
                        aria-pressed={selected}
                        className={`p-3.5 rounded-[var(--radius-md)] border text-left cursor-pointer space-y-1 ${
                          selected
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                            <MapPin className="w-3.5 h-3.5 text-[var(--brand-primary)]" aria-hidden="true" />
                            {addr.label}
                          </span>
                          {addr.isDefault && <StatusBadge tone="success">Default</StatusBadge>}
                        </div>
                        <p className="text-[12px] text-[var(--text-primary)]">
                          {addr.recipientName} · {addr.recipientPhone}
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          {addr.streetAddress}, {addr.district}, {addr.city}, {addr.province} {addr.postalCode}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}

              <Suspense
                fallback={
                  <div className="h-[260px] md:h-[320px] rounded-[var(--radius-lg)] skeleton-pulse" />
                }
              >
                <LeafletAddressMap
                  latitude={pinCoords.lat}
                  longitude={pinCoords.lng}
                  onChange={(lat, lng) => setPinCoords({ lat, lng })}
                />
              </Suspense>
            </section>

            {/* Indonesian Couriers */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <h2 className="text-[18px] font-bold">2. Indonesian Courier</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {effectiveCouriers.flatMap((c) =>
                  c.serviceTiers.map((t) => {
                    const active = t.id === checkoutDraft.courierTierId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          updateCheckoutDraft({ courierTierId: t.id })
                        }
                        aria-pressed={active}
                        className={`p-3.5 rounded-[var(--radius-md)] border text-left flex items-center justify-between cursor-pointer ${
                          active
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        <div>
                          <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                            {c.courierName} {t.tierName}
                          </p>
                          <p className="text-[12px] text-[var(--text-muted)]">
                            ETA {t.etaMinDays}–{t.etaMaxDays} days
                          </p>
                        </div>
                        <span className="font-mono-num text-[14px] font-semibold">
                          {formatIdr(t.baseRateIdr)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Indonesian Payment Rails */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[18px] font-bold">3. Payment Method</h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {PAYMENT_RAILS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => updateCheckoutDraft({ paymentChannel: r.id })}
                    aria-pressed={checkoutDraft.paymentChannel === r.id}
                    className={`p-3 rounded-[var(--radius-md)] border text-left cursor-pointer ${
                      checkoutDraft.paymentChannel === r.id
                        ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                        : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {r.label}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">{r.group}</p>
                  </button>
                ))}
              </div>
            </section>

            {/* Swipe-to-Confirm ONLY (#39, 6A) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
              {(stateMode === "validation" || submitErrors.length > 0) && (
                <ValidationSummary
                  errors={
                    submitErrors.length > 0
                      ? submitErrors
                      : ["Confirm your shipping pinpoint and payment channel."]
                  }
                />
              )}
              <SwipeToConfirm
                totalLabel={formatIdr(pricing.total)}
                submitting={submitting}
                onConfirm={handleConfirm}
              />
            </section>
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-[92px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-peach)] p-6 space-y-4">
            <h2 className="font-display text-[18px] font-extrabold text-[var(--text-primary)]">
              Order Total
            </h2>
            <dl className="space-y-2.5 text-[13px]">
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Subtotal</dt><dd className="font-mono-num font-medium">{formatIdr(pricing.subtotal)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({activeTier.tierName})</dt><dd className="font-mono-num font-medium">{formatIdr(pricing.shippingFee)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num font-medium">{formatIdr(pricing.serviceCharge)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN {SEED_FEE_CONFIG.taxRatePercent}%)</dt><dd className="font-mono-num font-medium">{formatIdr(pricing.tax)}</dd></div>
              <div className="flex justify-between brand-link font-medium"><dt>Promo Discount {pricing.appliedCoupon ? `(${pricing.appliedCoupon})` : ""}</dt><dd className="font-mono-num">-{formatIdr(pricing.discount)}</dd></div>
              <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[18px] font-extrabold"><dt>Grand Total</dt><dd className="font-mono-num">{formatIdr(pricing.total)}</dd></div>
            </dl>
            {cartNotes.trim() && (
              <div
                data-testid="checkout-order-notes"
                className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3 space-y-1 text-[12px]"
              >
                <p className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <StickyNote className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                  Order Notes
                </p>
                <p className="text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                  {cartNotes}
                </p>
              </div>
            )}
            <p className="text-[11px] text-[var(--text-secondary)] pt-1 leading-relaxed">
              Atomic 30-minute stock hold starts on confirmation. Prices are snapshotted server-side. 7-day easy exchange · Authentic sneakers guaranteed.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}

export function SandboxPaymentPage() {
  const { orderToken } = useParams();
  const navigate = useNavigate();
  const { liveMode, orders, markOrderPaid, cancelUnpaidOrder, refreshOrders } = useCustomer();
  const mockOrder = orders.find((o) => o.orderToken === orderToken);
  const [livePay, setLivePay] = useState<{
    orderToken: string;
    lookupCode: string;
    status: string;
    paymentStatus: string;
    channel: PaymentChannel;
    referenceCode: string;
    amountIdr: number;
    expiresAt: string;
  } | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [secondsLeft, setSecondsLeft] = useState(29 * 60 + 54);
  const [paidNow, setPaidNow] = useState(false);

  useEffect(() => {
    if (!liveMode || !orderToken) return;
    let active = true;
    setLiveLoading(true);
    customerLiveApi
      .getPaymentInfo(orderToken)
      .then((res) => {
        if (!active) return;
        setLivePay({
          orderToken: res.orderToken,
          lookupCode: res.lookupCode,
          status: res.status,
          paymentStatus: res.paymentStatus,
          channel: res.payment.channel,
          referenceCode: res.payment.referenceCode,
          amountIdr: res.payment.amountIdr,
          expiresAt: res.payment.expiresAt,
        });
        const rem = Math.max(0, Math.floor((Date.parse(res.payment.expiresAt) - Date.now()) / 1000));
        setSecondsLeft(rem);
      })
      .catch(() => {
        if (active) setLivePay(null);
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, orderToken]);

  const order = liveMode
    ? livePay
      ? {
          orderToken: livePay.orderToken,
          lookupCode: livePay.lookupCode,
          status: livePay.status,
          paymentChannel: livePay.channel,
          paymentLabel: livePay.channel.toUpperCase().replace("_", " "),
          totalIdr: livePay.amountIdr,
          createdAt: livePay.expiresAt,
          referenceCode: livePay.referenceCode,
        }
      : undefined
    : mockOrder
      ? {
          ...mockOrder,
          referenceCode:
            mockOrder.paymentChannel === "qris"
              ? "QRIS-ID-8808-7721"
              : mockOrder.paymentChannel === "alfamart" || mockOrder.paymentChannel === "indomaret"
                ? `OTC-${mockOrder.lookupCode.replace("AUS-", "")}-88`
                : "8808 1234 9041 7721",
        }
      : undefined;

  useEffect(() => {
    if (!order || order.status !== "pending_payment") return;
    const id = window.setInterval(
      () => setSecondsLeft((s) => Math.max(0, s - 1)),
      1000
    );
    return () => window.clearInterval(id);
  }, [order?.status]);

  if (liveMode && liveLoading) {
    return (
      <div className="mx-auto max-w-[600px] px-4 sm:px-6 py-10">
        <div className="h-[340px] rounded-[var(--radius-xl)] skeleton-pulse" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="mx-auto max-w-[600px] px-4 sm:px-6 py-10">
        <SneakerEmptyState
          title="Payment session not found (HTTP 404)"
          description="The payment reference does not belong to your account or has expired."
          action={
            <Link
              to="/orders"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              View My Orders
            </Link>
          }
        />
      </div>
    );
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const isPaid = paidNow || order.status === "paid" || order.status === "packing" || order.status === "shipped" || order.status === "delivered";

  return (
    <div className="mx-auto max-w-[600px] px-4 sm:px-6 py-6">
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 sm:p-8 space-y-5 text-center">
        <div className="flex items-center justify-center gap-2">
          <StatusBadge tone={isPaid ? "success" : order.status === "cancelled" ? "danger" : "warning"}>
            {isPaid ? "Paid" : order.status.replace("_", " ")}
          </StatusBadge>
        </div>
        <h1 className="text-[24px] font-bold">Complete Payment · {order.lookupCode}</h1>
        <p className="font-mono-num text-[32px] font-bold text-[var(--text-primary)]">
          {formatIdr(order.totalIdr)}
        </p>
        <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] p-5 space-y-2">
          <p className="text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
            {order.paymentLabel} · Virtual Reference
          </p>
          <p className="font-mono-num text-[22px] font-semibold tracking-wider">
            {order.referenceCode}
          </p>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Stock hold countdown:{" "}
            <span className="font-mono-num font-semibold text-[var(--brand-link-aa)]">
              {mm}:{ss}
            </span>{" "}
            · Placed {formatDateWib(order.createdAt, true)}
          </p>
        </div>
        {order.status === "pending_payment" && !paidNow ? (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={async () => {
                if (liveMode) {
                  await customerLiveApi.simulatePay(order.orderToken);
                  await refreshOrders();
                  setPaidNow(true);
                  navigate(`/orders/${order.orderToken}`);
                  return;
                }
                setPaidNow(true);
                markOrderPaid(order.orderToken);
                setTimeout(() => navigate(`/orders/${order.orderToken}`), 400);
              }}
              className="w-full h-12 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
            >
              Simulate Successful Payment
            </button>
            <button
              type="button"
              onClick={async () => {
                const restored = await cancelUnpaidOrder(order.orderToken);
                navigate(`/orders/${order.orderToken}`, {
                  state: { restoredToCart: restored },
                });
              }}
              className="w-full h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--bg-surface)] cursor-pointer"
            >
              Cancel Unpaid Order
            </button>
          </div>
        ) : (
          <Link
            to={`/orders/${order.orderToken}`}
            className="inline-flex items-center justify-center w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
          >
            View Order Details
          </Link>
        )}
      </div>
    </div>
  );
}
