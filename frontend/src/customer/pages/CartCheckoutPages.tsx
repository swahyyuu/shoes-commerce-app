import { ArrowRight, MapPin, Minus, Plus, Trash2 } from "lucide-react";
import { motion, useMotionValue, useTransform } from "motion/react";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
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
import {
  CUSTOMER_ORDERS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
} from "../data/mockData";

export interface CartItem {
  productId: string;
  variantId: string;
  qty: number;
  note: string;
}

const PAYMENT_RAILS = [
  { id: "gopay", label: "GoPay", group: "E-Wallet" },
  { id: "ovo", label: "OVO", group: "E-Wallet" },
  { id: "dana", label: "DANA", group: "E-Wallet" },
  { id: "qris", label: "QRIS", group: "Instant QR" },
  { id: "va_bca", label: "BCA Virtual Account", group: "Bank VA" },
  { id: "va_bni", label: "BNI Virtual Account", group: "Bank VA" },
  { id: "va_bri", label: "BRI Virtual Account", group: "Bank VA" },
  { id: "va_mandiri", label: "Mandiri Virtual Account", group: "Bank VA" },
  { id: "alfamart", label: "Alfamart", group: "Minimarket" },
  { id: "indomaret", label: "Indomaret", group: "Minimarket" },
];

export function computePricing(
  items: CartItem[],
  shippingFee: number,
  appliedCouponCode: string | null
) {
  let subtotal = 0;
  for (const item of items) {
    const product = SEED_PRODUCTS.find((p) => p.id === item.productId);
    const variant = product?.variants.find((v) => v.id === item.variantId);
    subtotal += (variant?.salePriceIdr ?? variant?.priceIdr ?? 0) * item.qty;
  }

  let discount = 0;
  const coupon = SEED_COUPONS.find((c) => c.code === appliedCouponCode);
  if (coupon && subtotal >= coupon.minOrderIdr) {
    discount =
      coupon.discountType === "fixed_idr"
        ? coupon.discountValue
        : Math.min(
            Math.round((subtotal * coupon.discountValue) / 100),
            coupon.maxDiscountIdr ?? Number.MAX_SAFE_INTEGER
          );
  }
  discount = Math.min(discount, subtotal);
  const net = subtotal - discount;
  const serviceCharge = SEED_FEE_CONFIG.serviceChargeEnabled
    ? SEED_FEE_CONFIG.serviceChargeValue
    : 0;
  const taxableBase =
    net + (SEED_FEE_CONFIG.serviceChargeTaxable ? serviceCharge : 0);
  const tax = SEED_FEE_CONFIG.taxEnabled
    ? Math.round((taxableBase * SEED_FEE_CONFIG.taxRatePercent) / 100)
    : 0;
  const total =
    net +
    shippingFee +
    serviceCharge +
    (SEED_FEE_CONFIG.taxMode === "exclusive" ? tax : 0);
  return { subtotal, discount, net, shippingFee, serviceCharge, tax, total };
}

export function CartPage({
  cart,
  onUpdateQty,
  onRemove,
  onUpdateNote,
}: {
  cart: CartItem[];
  onUpdateQty: (variantId: string, delta: number) => void;
  onRemove: (variantId: string) => void;
  onUpdateNote: (variantId: string, note: string) => void;
}) {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [couponInput, setCouponInput] = useState("ALPHA10");
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>("ALPHA10");
  const [couponErr, setCouponErr] = useState<string | null>(null);

  const pricing = computePricing(cart, 15000, appliedCoupon);

  const applyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    const found = SEED_COUPONS.find((c) => c.code === code);
    if (!found) {
      setCouponErr(`Coupon "${code}" not found.`);
      return;
    }
    if (pricing.subtotal < found.minOrderIdr) {
      setCouponErr(`Requires minimum order of ${formatIdr(found.minOrderIdr)}.`);
      return;
    }
    setCouponErr(null);
    setAppliedCoupon(found.code);
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
          Shopping Bag
        </h1>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Sign in to view your bag"
          message="Your bag is reserved per authenticated Customer session."
          actionLabel="Back to Bag Preview"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "empty" || cart.length === 0 ? (
        <SneakerEmptyState
          title="Your bag is empty"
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
            {cart.map((item) => {
              const p = SEED_PRODUCTS.find((x) => x.id === item.productId);
              const v = p?.variants.find((x) => x.id === item.variantId);
              if (!p || !v) return null;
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
                          {v.colorway} · EU {v.sizeEu} ({v.sizeCm} cm)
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
                      onChange={(e) => onUpdateNote(item.variantId, e.target.value)}
                      placeholder="Optional note (e.g., extra lace or gift wrap)..."
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]"
                    />
                    <div className="flex items-center justify-between pt-1">
                      <div className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.variantId, -1)}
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
                          onClick={() => onUpdateQty(item.variantId, 1)}
                          aria-label="Increase quantity"
                          className="w-8 h-8 flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemove(item.variantId)}
                        className="inline-flex items-center gap-1 min-h-[26px] py-1 px-1 text-[12px] text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <aside className="lg:col-span-4 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[18px] font-bold">Order Summary</h2>
            <div className="space-y-2">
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
                  onClick={applyCoupon}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-semibold hover:bg-[var(--bg-muted)] cursor-pointer"
                >
                  Apply
                </button>
              </div>
              {(couponErr || stateMode === "validation") && (
                <ValidationSummary
                  errors={[couponErr ?? "Coupon ALPHA10 requires min. Rp 500.000."]}
                />
              )}
              {appliedCoupon && (
                <p className="text-[12px] text-[var(--status-success-ink)]">
                  Applied 1 coupon: <strong className="font-mono">{appliedCoupon}</strong> (non-stackable)
                </p>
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
                <dt className="text-[var(--text-secondary)]">Estimated Shipping (JNE REG)</dt>
                <dd className="font-mono-num">{formatIdr(pricing.shippingFee)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Service Charge</dt>
                <dd className="font-mono-num">{formatIdr(pricing.serviceCharge)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Tax (PPN 11%)</dt>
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

/** Accessible Swipe-to-Confirm Track + Adjacent Button Fallback (DESIGN.md 13A). */
function SwipeToConfirm({
  totalLabel,
  onConfirm,
}: {
  totalLabel: string;
  onConfirm: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const labelOpacity = useTransform(x, [0, 140], [1, 0.25]);
  const [confirmed, setConfirmed] = useState(false);

  const maxDrag = () => {
    const w = trackRef.current?.offsetWidth ?? 280;
    return Math.max(w - 52, 120);
  };

  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
      <div
        ref={trackRef}
        className="relative flex-1 h-[52px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-muted)] p-1 flex items-center overflow-hidden select-none"
      >
        <motion.span
          style={{ opacity: labelOpacity }}
          className="w-full text-center text-[13px] font-semibold text-[var(--text-primary)] pointer-events-none pl-10 font-mono-num"
        >
          {confirmed ? "Locking 30m Stock Hold..." : `Swipe to Confirm · ${totalLabel}`}
        </motion.span>
        <motion.button
          type="button"
          drag={confirmed ? false : "x"}
          dragConstraints={{ left: 0, right: maxDrag() }}
          dragElastic={0.05}
          dragSnapToOrigin
          style={{ x }}
          onDragEnd={(_, info) => {
            if (info.offset.x >= maxDrag() * 0.85) {
              setConfirmed(true);
              onConfirm();
            }
          }}
          aria-label="Drag handle to confirm order"
          className="absolute left-1 top-1 w-[44px] h-[44px] touch-none rounded-full bg-[var(--brand-primary)] text-[#FFFDF9] flex items-center justify-center cursor-grab active:cursor-grabbing"
        >
          <ArrowRight className="w-5 h-5" aria-hidden="true" />
        </motion.button>
      </div>

      {/* Mandatory Accessible Keyboard/Click Fallback */}
      <button
        type="button"
        data-testid="confirm-order-fallback"
        onClick={() => {
          setConfirmed(true);
          onConfirm();
        }}
        className="h-[52px] px-6 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold whitespace-nowrap cursor-pointer"
      >
        Confirm Order
      </button>
    </div>
  );
}

export function CheckoutPage({ cart }: { cart: CartItem[] }) {
  const navigate = useNavigate();
  const [courierTierId, setCourierTierId] = useState(SEED_COURIERS[0]!.serviceTiers[0]!.id);
  const [paymentRail, setPaymentRail] = useState("gopay");
  const [stateMode, setStateMode] = useUiStateMode("populated");

  const activeTier =
    SEED_COURIERS.flatMap((c) => c.serviceTiers).find((t) => t.id === courierTierId) ??
    SEED_COURIERS[0]!.serviceTiers[0]!;
  const pricing = computePricing(cart, activeTier.baseRateIdr, "ALPHA10");

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
            Checkout
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Note: Floating Chat Staff pill is intentionally hidden on Checkout &amp; Payment routes.
          </p>
        </div>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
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
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-6">
            {/* Delivery Address + Interactive Map Pinpoint Frame (DESIGN.md 18A) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[18px] font-bold">1. Delivery Address &amp; Pinpoint</h2>
                <StatusBadge tone="success">Default</StatusBadge>
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                <p className="font-semibold text-[var(--text-primary)]">
                  Budi Hartono · +6281234564821
                </p>
                <p>Jl. Senopati No. 48, Kebayoran Baru, Jakarta Selatan, DKI Jakarta 12190</p>
              </div>
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] h-[240px] relative overflow-hidden flex items-center justify-center">
                <div
                  className="absolute inset-0 opacity-30"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, var(--border-strong) 1px, transparent 1px), linear-gradient(to bottom, var(--border-strong) 1px, transparent 1px)",
                    backgroundSize: "32px 32px",
                  }}
                />
                <div className="relative z-10 flex flex-col items-center">
                  <MapPin className="w-9 h-9 text-[var(--brand-primary)] drop-shadow" aria-hidden="true" />
                  <span className="mt-1 px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] font-mono-num">
                    -6.2297, 106.8091 · Jakarta Selatan
                  </span>
                </div>
              </div>
            </section>

            {/* Indonesian Couriers */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <h2 className="text-[18px] font-bold">2. Indonesian Courier</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SEED_COURIERS.flatMap((c) =>
                  c.serviceTiers.map((t) => {
                    const active = t.id === courierTierId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setCourierTierId(t.id)}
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
                <StatusBadge tone="info">Sandbox Mode</StatusBadge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {PAYMENT_RAILS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setPaymentRail(r.id)}
                    aria-pressed={paymentRail === r.id}
                    className={`p-3 rounded-[var(--radius-md)] border text-left cursor-pointer ${
                      paymentRail === r.id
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

            {/* Swipe-to-Confirm + Accessible Confirm Order Fallback */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
              {stateMode === "validation" && (
                <ValidationSummary errors={["Confirm your shipping pinpoint and payment channel."]} />
              )}
              <SwipeToConfirm
                totalLabel={formatIdr(pricing.total)}
                onConfirm={() => navigate("/pay/ord_tkn_H7cV5jNsT2mL9qKp")}
              />
            </section>
          </div>

          <aside className="lg:col-span-4 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[18px] font-bold">Snapshotted Total</h2>
            <dl className="space-y-2 text-[13px]">
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Merchandise</dt><dd className="font-mono-num">{formatIdr(pricing.subtotal)}</dd></div>
              <div className="flex justify-between text-[var(--status-success-ink)]"><dt>Coupon (ALPHA10)</dt><dd className="font-mono-num">-{formatIdr(pricing.discount)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({activeTier.tierName})</dt><dd className="font-mono-num">{formatIdr(pricing.shippingFee)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num">{formatIdr(pricing.serviceCharge)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN 11%)</dt><dd className="font-mono-num">{formatIdr(pricing.tax)}</dd></div>
              <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold"><dt>Exact Payment</dt><dd className="font-mono-num">{formatIdr(pricing.total)}</dd></div>
            </dl>
            <p className="text-[11px] text-[var(--text-muted)] pt-2">
              Atomic 30-minute stock hold starts on confirmation. Prices snapshotted on server.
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
  const order = CUSTOMER_ORDERS.find((o) => o.orderToken === orderToken) ?? CUSTOMER_ORDERS[2]!;
  const [paid, setPaid] = useState(false);

  return (
    <div className="mx-auto max-w-[600px] px-4 sm:px-6 py-6">
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 sm:p-8 space-y-5 text-center">
        <div className="flex items-center justify-center gap-2">
          <StatusBadge tone="info">Sandbox Mode</StatusBadge>
          <StatusBadge tone={paid ? "success" : "warning"}>
            {paid ? "Paid" : "Pending Payment"}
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
            8808 1234 9041 7721
          </p>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Stock hold countdown:{" "}
            <span className="font-mono-num font-semibold text-[var(--brand-link-aa)]">
              29:42
            </span>{" "}
            · Placed {formatDateWib(order.createdAt, true)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setPaid(true);
            setTimeout(() => navigate(`/orders/${order.orderToken}`), 600);
          }}
          className="w-full h-12 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          {paid ? "Payment Verified — Redirecting..." : "Simulate Successful Payment"}
        </button>
      </div>
    </div>
  );
}
