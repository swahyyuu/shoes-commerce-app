import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Heart,
  Landmark,
  MapPin,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  ShoppingBag,
  StickyNote,
  Tag,
  Trash2,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  CART_ITEM_NOTE_MAX_LENGTH,
  PAYMENT_METHODS,
  PAYMENT_METHOD_INSTRUCTIONS,
  PAYMENT_METHOD_LABELS,
  defaultChannelForPaymentMethod,
  derivePaymentMethodFromChannel,
  type PaymentChannel,
  type PaymentMethod,
} from "@aus/shared/contracts/common";
import type { StorePaymentGroupDto } from "@aus/shared/contracts/payments";
import { getPriceDisplay } from "@aus/shared/utils/format";
import {
  ApiErrorBanner,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { CourierLogo } from "@common/components/CourierLogo";
import { buildProductPath, formatDateWib, formatIdr } from "@common/format";
import {
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
} from "../data/mockData";
import { buildCouponTermsSummaryList } from "@aus/shared/contracts/checkout";
import {
  computeCheckoutPricing,
  validateCoupon,
  type CartItem,
} from "../data/pricing";
import { useCustomer } from "../context/CustomerContext";
import {
  CustomerApiError,
  customerLiveApi,
  type LiveOrderDetail,
  type LivePublicCoupon,
} from "../services/liveClient";

export type { CartItem };

const LeafletAddressMap = lazy(() =>
  import("../components/LeafletAddressMap").then((m) => ({
    default: m.LeafletAddressMap,
  }))
);

const BANK_VA_OPTIONS: Array<{ id: PaymentChannel; label: string }> = [
  { id: "va_bca", label: "BCA" },
  { id: "va_bni", label: "BNI" },
  { id: "va_bri", label: "BRI" },
  { id: "va_mandiri", label: "Mandiri" },
  { id: "va_permata", label: "Permata" },
];

const EWALLET_OPTIONS: Array<{ id: PaymentChannel; label: string }> = [
  { id: "gopay", label: "GoPay" },
  { id: "ovo", label: "OVO" },
  { id: "dana", label: "DANA" },
];

const DEFAULT_STORE_PAYMENT_GROUPS: StorePaymentGroupDto[] = [
  {
    groupCode: "bank_transfer",
    groupLabel: "Bank Transfer / Virtual Account",
    channels: BANK_VA_OPTIONS.map((b, i) => ({
      channelCode: b.id,
      label: b.label,
      description: `${b.label} Virtual Account`,
      minOrderIdr: 10000,
      maxOrderIdr: 500000000,
      sortOrder: 10 + i,
    })),
  },
  {
    groupCode: "qris",
    groupLabel: "QRIS",
    channels: [
      {
        channelCode: "qris",
        label: "QRIS",
        description: "Scan one instant QR code from any supported banking or e-wallet app.",
        minOrderIdr: 1000,
        maxOrderIdr: 10000000,
        sortOrder: 20,
      },
    ],
  },
  {
    groupCode: "ewallet",
    groupLabel: "E-Wallet",
    channels: EWALLET_OPTIONS.map((w, i) => ({
      channelCode: w.id,
      label: w.label,
      description: `Instant approval via ${w.label}`,
      minOrderIdr: 1000,
      maxOrderIdr: 20000000,
      sortOrder: 30 + i,
    })),
  },
  {
    groupCode: "card",
    groupLabel: "Credit / Debit Card",
    channels: [
      { channelCode: "visa", label: "Visa", description: "Tokenized Visa", minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 40 },
      { channelCode: "mastercard", label: "Mastercard", description: "Tokenized Mastercard", minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 41 },
      { channelCode: "jcb", label: "JCB", description: "Tokenized JCB", minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 42 },
    ],
  },
];

function readMockStorePaymentGroups(): StorePaymentGroupDto[] {
  try {
    const raw = window.localStorage.getItem("aus_mock_payments_v1");
    if (!raw) return DEFAULT_STORE_PAYMENT_GROUPS;
    const parsed = JSON.parse(raw) as {
      gateways?: Array<{
        status: string;
        isActive: boolean;
        deletedAt: string | null;
        priority: number;
        mappings?: Array<{ channelId: string; isEnabled: boolean }>;
      }>;
      channels?: Array<{
        id: string;
        channelCode: string;
        groupCode: StorePaymentGroupDto["groupCode"];
        groupLabel: string;
        label: string;
        description: string | null;
        isActive: boolean;
        deletedAt: string | null;
        minOrderIdr: number;
        maxOrderIdr: number | null;
        sortOrder: number;
      }>;
    };
    if (!Array.isArray(parsed.gateways) || !Array.isArray(parsed.channels)) {
      return DEFAULT_STORE_PAYMENT_GROUPS;
    }
    const activeGws = parsed.gateways.filter(
      (g) => g.status === "active" && g.isActive && !g.deletedAt
    );
    const byGroup = new Map<StorePaymentGroupDto["groupCode"], StorePaymentGroupDto>();
    const seenCodes = new Set<string>();
    for (const ch of parsed.channels) {
      if (!ch.isActive || ch.deletedAt || seenCodes.has(ch.channelCode)) continue;
      const hasGw = activeGws.some((g) =>
        (g.mappings ?? []).some((m) => m.channelId === ch.id && m.isEnabled)
      );
      if (!hasGw) continue;
      seenCodes.add(ch.channelCode);
      const grp = byGroup.get(ch.groupCode) ?? {
        groupCode: ch.groupCode,
        groupLabel: ch.groupLabel,
        channels: [],
      };
      grp.channels.push({
        channelCode: ch.channelCode,
        label: ch.label,
        description: ch.description,
        minOrderIdr: ch.minOrderIdr,
        maxOrderIdr: ch.maxOrderIdr,
        sortOrder: ch.sortOrder,
      });
      byGroup.set(ch.groupCode, grp);
    }
    const order: StorePaymentGroupDto["groupCode"][] = ["bank_transfer", "qris", "ewallet", "card"];
    return order
      .map((code) => byGroup.get(code))
      .filter((g): g is StorePaymentGroupDto => Boolean(g && g.channels.length > 0))
      .map((g) => ({ ...g, channels: g.channels.sort((a, b) => a.sortOrder - b.sortOrder) }));
  } catch {
    return DEFAULT_STORE_PAYMENT_GROUPS;
  }
}

function PaymentMethodIcon({ method }: { method: PaymentMethod }) {
  switch (method) {
    case "bank_transfer":
      return <Landmark className="w-5 h-5 shrink-0" aria-hidden="true" />;
    case "qris":
      return <QrCode className="w-5 h-5 shrink-0" aria-hidden="true" />;
    case "ewallet":
      return <Wallet className="w-5 h-5 shrink-0" aria-hidden="true" />;
    case "card":
      return <CreditCard className="w-5 h-5 shrink-0" aria-hidden="true" />;
  }
}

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

/** Adjustable per-product line-item note textarea (#8). */
function ItemNoteEditor({
  id,
  productName,
  value,
  onChange,
}: {
  id: string;
  productName: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-secondary)]"
        >
          <StickyNote className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
          Item Note ({productName})
        </label>
        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
          <span>
            {value.length}/{CART_ITEM_NOTE_MAX_LENGTH}
          </span>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="text-[var(--status-danger-ink)] hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>
      <textarea
        id={id}
        data-testid={`cart-item-note-${id}`}
        rows={2}
        maxLength={CART_ITEM_NOTE_MAX_LENGTH}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Optional note for this pair (e.g., extra lace, double box, gift message)..."
        className="w-full min-h-[60px] max-h-[200px] resize-y px-2.5 py-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
      />
    </div>
  );
}

const INDONESIAN_PHONE_RE = /^(\+628|08)\d{8,13}$/;

function isValidCustomerPhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  return INDONESIAN_PHONE_RE.test(phone.trim().replace(/[\s-]/g, ""));
}

export function CartPage() {
  const navigate = useNavigate();
  const {
    liveMode,
    cart,
    cartError,
    clearCartError,
    liveCartItems,
    liveCartPricing,
    couriers,
    wishlist,
    toggleWishlist,
    updateCartQty,
    removeFromCart,
    updateCartNote,
    checkoutDraft,
    updateCheckoutDraft,
  } = useCustomer();
  const [couponInput, setCouponInput] = useState(
    checkoutDraft.couponCode ?? ""
  );
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [liveDiscountIdr, setLiveDiscountIdr] = useState(0);
  const [appliedCouponNote, setAppliedCouponNote] = useState<string | null>(null);
  const [appliedCouponTermsList, setAppliedCouponTermsList] = useState<string[]>([]);
  const [wishlistToast, setWishlistToast] = useState<string | null>(null);
  const [wishlistErrors, setWishlistErrors] = useState<Record<string, string>>({});
  const [wishlistBusyIds, setWishlistBusyIds] = useState<Record<string, boolean>>({});
  const [proceedModalOpen, setProceedModalOpen] = useState(false);
  const proceedTriggerRef = useRef<HTMLButtonElement>(null);
  const proceedCancelRef = useRef<HTMLButtonElement>(null);
  const proceedModalRef = useRef<HTMLDivElement>(null);
  const prevProceedOpenRef = useRef(false);
  const [promoModalOpen, setPromoModalOpen] = useState(false);
  const [promoCoupons, setPromoCoupons] = useState<LivePublicCoupon[]>([]);
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoLoadError, setPromoLoadError] = useState<string | null>(null);
  const [promoReloadKey, setPromoReloadKey] = useState(0);
  const promoTriggerRef = useRef<HTMLButtonElement>(null);
  const promoCloseRef = useRef<HTMLButtonElement>(null);
  const prevPromoOpenRef = useRef(false);

  useEffect(() => {
    if (proceedModalOpen && !prevProceedOpenRef.current) {
      window.setTimeout(() => proceedCancelRef.current?.focus(), 20);
    } else if (!proceedModalOpen && prevProceedOpenRef.current) {
      proceedTriggerRef.current?.focus();
    }
    prevProceedOpenRef.current = proceedModalOpen;
  }, [proceedModalOpen]);

  useEffect(() => {
    if (!proceedModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProceedModalOpen(false);
        return;
      }
      if (e.key === "Tab" && proceedModalRef.current) {
        const focusables = proceedModalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [proceedModalOpen]);

  useEffect(() => {
    if (promoModalOpen && !prevPromoOpenRef.current) {
      window.setTimeout(() => promoCloseRef.current?.focus(), 20);
    } else if (!promoModalOpen && prevPromoOpenRef.current) {
      promoTriggerRef.current?.focus();
    }
    prevPromoOpenRef.current = promoModalOpen;
  }, [promoModalOpen]);

  useEffect(() => {
    if (!promoModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPromoModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [promoModalOpen]);

  useEffect(() => {
    if (!promoModalOpen) return;
    if (!liveMode) {
      setPromoCoupons(
        SEED_COUPONS.filter((c) => c.isActive).map((c) => ({
          code: c.code,
          termsSummary: c.termsSummary,
          discountType: c.discountType,
          discountValue: c.discountValue,
          maxDiscountIdr: c.maxDiscountIdr ?? null,
          minOrderIdr: c.minOrderIdr,
          minBuyIdr: c.minBuyIdr ?? c.minOrderIdr,
          minQty: c.minQty ?? null,
          applicableProductIds: c.applicableProductIds ?? [],
          applicableCategories: c.applicableCategories ?? [],
          firstOrderOnly: Boolean(c.firstOrderOnly),
          maxUsesPerCustomer: c.maxUsesPerCustomer ?? c.perUserLimit,
          customerNote: c.customerNote ?? null,
          termsSummaryList: buildCouponTermsSummaryList(c),
          scopeOrigin: c.scopeOrigin ?? null,
          scopeGender: c.scopeGender ?? null,
          scopeBrand: c.scopeBrand ?? null,
          perUserLimit: c.perUserLimit,
          startsAt: c.startsAt,
          expiresAt: c.expiresAt,
        }))
      );
      setPromoLoadError(null);
      setPromoLoading(false);
      return;
    }
    let active = true;
    setPromoLoading(true);
    setPromoLoadError(null);
    customerLiveApi
      .listCoupons()
      .then((res) => {
        if (active) setPromoCoupons(res.coupons);
      })
      .catch((err) => {
        if (active) {
          setPromoCoupons([]);
          setPromoLoadError(
            err instanceof Error ? err.message : "Unable to load promo codes right now."
          );
        }
      })
      .finally(() => {
        if (active) setPromoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [promoModalOpen, liveMode, promoReloadKey]);

  const evaluatePromoEligibility = (c: LivePublicCoupon) => {
    let eligibleSubtotal = 0;
    const itemsForCheck = liveMode
      ? liveCartItems.map((it) => ({
          brandOrigin: it.brandOrigin,
          gender: it.gender,
          brand: it.brand,
          lineTotal: it.effectiveUnitPriceIdr * it.quantity,
        }))
      : cart.flatMap((it) => {
          const p = SEED_PRODUCTS.find((x) => x.id === it.productId);
          const v = p?.variants.find((x) => x.id === it.variantId);
          if (!p || !v) return [];
          return [
            {
              brandOrigin: p.brandOrigin,
              gender: p.gender,
              brand: p.brand,
              lineTotal: (v.salePriceIdr ?? v.priceIdr) * it.qty,
            },
          ];
        });

    for (const row of itemsForCheck) {
      const matchOrigin = !c.scopeOrigin || row.brandOrigin === c.scopeOrigin;
      const matchGender = !c.scopeGender || row.gender === c.scopeGender;
      const matchBrand =
        !c.scopeBrand || row.brand.toLowerCase() === c.scopeBrand.toLowerCase();
      if (matchOrigin && matchGender && matchBrand) {
        eligibleSubtotal += row.lineTotal;
      }
    }

    const scopeParts = [
      c.scopeOrigin === "local"
        ? "Indonesian local brand"
        : c.scopeOrigin === "imported"
          ? "imported brand"
          : null,
      c.scopeGender ? c.scopeGender : null,
      c.scopeBrand ? c.scopeBrand : null,
    ].filter(Boolean);

    if (eligibleSubtotal === 0) {
      return {
        eligible: false,
        reason:
          scopeParts.length > 0
            ? `Applies only to ${scopeParts.join(" ")} shoes`
            : "Add items to your cart to unlock",
        estimatedDiscountIdr: 0,
      };
    }

    if (eligibleSubtotal < c.minOrderIdr) {
      const shortfall = c.minOrderIdr - eligibleSubtotal;
      return {
        eligible: false,
        reason: `Add ${formatIdr(shortfall)} more to unlock`,
        estimatedDiscountIdr: 0,
      };
    }

    const raw =
      c.discountType === "fixed_idr"
        ? c.discountValue
        : Math.min(
            Math.round((eligibleSubtotal * c.discountValue) / 100),
            c.maxDiscountIdr ?? Number.MAX_SAFE_INTEGER
          );
    return {
      eligible: true,
      reason: `Saves ${formatIdr(Math.max(0, Math.min(raw, eligibleSubtotal)))} on this cart`,
      estimatedDiscountIdr: Math.max(0, Math.min(raw, eligibleSubtotal)),
    };
  };

  const handleToggleWishlist = async (productId: string, productName: string) => {
    if (wishlistBusyIds[productId]) return;
    setWishlistBusyIds((prev) => ({ ...prev, [productId]: true }));
    setWishlistErrors((prev) => {
      if (!(productId in prev)) return prev;
      const next = { ...prev };
      delete next[productId];
      return next;
    });
    const res = await toggleWishlist(productId);
    setWishlistBusyIds((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
    if (!res.ok) {
      setWishlistErrors((prev) => ({ ...prev, [productId]: res.error }));
      return;
    }
    setWishlistToast(
      res.saved
        ? `Saved ${productName} to Wishlist.`
        : `Removed ${productName} from Wishlist.`
    );
    window.setTimeout(() => setWishlistToast(null), 2600);
  };

  const cartItemCount = liveMode
    ? liveCartItems.reduce((sum, it) => sum + it.quantity, 0)
    : cart.reduce((sum, it) => sum + it.qty, 0);

  const cartMsrpSavingsIdr = liveMode
    ? liveCartItems.reduce((sum, it) => {
        const info = getPriceDisplay({
          priceIdr: it.priceIdr,
          salePriceIdr: it.salePriceIdr,
          compareAtPriceIdr: it.compareAtPriceIdr ?? null,
        });
        return sum + info.savingsIdr * it.quantity;
      }, 0)
    : cart.reduce((sum, it) => {
        const p = SEED_PRODUCTS.find((x) => x.id === it.productId);
        const v = p?.variants.find((x) => x.id === it.variantId);
        if (!p || !v) return sum;
        const info = getPriceDisplay({
          priceIdr: v.priceIdr,
          salePriceIdr: v.salePriceIdr,
          compareAtPriceIdr: p.compareAtPriceIdr ?? null,
        });
        return sum + info.savingsIdr * it.qty;
      }, 0);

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

  const applyCoupon = async (raw?: string): Promise<boolean> => {
    const code = (raw ?? couponInput).trim().toUpperCase();
    if (!code) {
      setCouponErr(null);
      setLiveDiscountIdr(0);
      setAppliedCouponNote(null);
      setAppliedCouponTermsList([]);
      updateCheckoutDraft({ couponCode: null });
      return true;
    }
    if (liveMode) {
      try {
        const res = await customerLiveApi.validateCoupon(code);
        setCouponErr(null);
        setLiveDiscountIdr(res.discountAmountIdr);
        setAppliedCouponNote(res.customerNote ?? null);
        setAppliedCouponTermsList(res.termsSummaryList ?? []);
        setCouponInput(res.couponCode);
        updateCheckoutDraft({ couponCode: res.couponCode });
        return true;
      } catch (err) {
        setLiveDiscountIdr(0);
        setAppliedCouponNote(null);
        setAppliedCouponTermsList([]);
        setCouponErr(err instanceof Error ? err.message : `Coupon "${code}" cannot be applied.`);
        return false;
      }
    }
    const check = validateCoupon(code, cart, SEED_PRODUCTS, SEED_COUPONS);
    if (!check.valid) {
      setAppliedCouponNote(null);
      setAppliedCouponTermsList([]);
      setCouponErr(check.error ?? `Coupon "${code}" cannot be applied.`);
      return false;
    }
    setCouponErr(null);
    setAppliedCouponNote(check.coupon!.customerNote ?? null);
    setAppliedCouponTermsList(buildCouponTermsSummaryList(check.coupon!));
    setCouponInput(check.coupon!.code);
    updateCheckoutDraft({ couponCode: check.coupon!.code });
    return true;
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
        <div>
          <h1 className="font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
            Shopping Cart
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Adjust quantities, apply one promo coupon, or leave per-product notes directly on each item.
          </p>
        </div>
      </div>

      {cartError && (
        <div
          role="alert"
          data-testid="cart-error-banner"
          className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-4 py-2.5 flex items-center justify-between gap-3 text-[13px] text-[var(--status-danger-ink)]"
        >
          <span>{cartError}</span>
          <button
            type="button"
            onClick={clearCartError}
            aria-label="Dismiss cart error"
            className="p-1 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {(liveMode ? liveCartItems.length === 0 : cart.length === 0) ? (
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
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-3">
            {liveMode
              ? liveCartItems.map((it) => {
                  const savedInWishlist = wishlist.includes(it.productId);
                  const productPath = it.productPath ?? null;
                  const priceInfo = getPriceDisplay({
                    priceIdr: it.priceIdr,
                    salePriceIdr: it.salePriceIdr,
                    compareAtPriceIdr: it.compareAtPriceIdr ?? null,
                  });
                  return (
                    <div
                      key={it.variantId}
                      data-testid={`cart-item-${it.variantId}`}
                      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col sm:flex-row gap-4"
                    >
                      {productPath ? (
                        <Link
                          to={productPath}
                          aria-label={`View ${it.productName}`}
                          data-testid={`cart-item-img-link-${it.variantId}`}
                          className="shrink-0 rounded-[var(--radius-md)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-aa)]"
                        >
                          <img
                            src={it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                            alt={it.productName}
                            loading="lazy"
                            decoding="async"
                            className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat object-contain shoe-cutout-img p-2 hover:scale-[1.03] transition-transform"
                          />
                        </Link>
                      ) : (
                        <img
                          src={it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                          alt={it.productName}
                          loading="lazy"
                          decoding="async"
                          className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat object-contain shoe-cutout-img p-2 shrink-0"
                        />
                      )}
                      <div className="flex-1 space-y-3 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                              {it.brand} · {it.brandOrigin === "local" ? "Local" : "Imported"}
                            </p>
                            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                              {productPath ? (
                                <Link
                                  to={productPath}
                                  data-testid={`cart-item-title-link-${it.variantId}`}
                                  className="hover:text-[var(--brand-link-aa)] hover:underline"
                                >
                                  {it.productName}
                                </Link>
                              ) : (
                                it.productName
                              )}
                            </h2>
                            <p className="text-[12px] text-[var(--text-secondary)]">
                              {it.colorway} · EU {it.sizeEu} · {it.stockAvailable} available
                            </p>
                            {it.archived && (
                              <p
                                role="alert"
                                data-testid={`cart-item-inactive-${it.variantId}`}
                                className="mt-1 inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--status-danger-bg)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--status-danger-ink)]"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                {it.isActive === false
                                  ? "Color option no longer available — remove to check out"
                                  : "Product no longer available — remove to check out"}
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono-num text-[15px] font-semibold tabular-nums block">
                              {formatIdr(it.lineTotalIdr)}
                            </span>
                            {priceInfo.hasDiscount && priceInfo.originalPriceIdr !== null && (
                              <span className="font-mono-num text-[11px] text-[var(--text-muted)] line-through tabular-nums">
                                <span className="sr-only">Original price </span>
                                {formatIdr(priceInfo.originalPriceIdr * it.quantity)}
                              </span>
                            )}
                          </div>
                        </div>

                        <ItemNoteEditor
                          id={it.variantId}
                          productName={it.productName}
                          value={it.itemNote}
                          onChange={(next) => updateCartNote(it.variantId, next)}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                            <button
                              type="button"
                              onClick={() => updateCartQty(it.variantId, -1)}
                              aria-label="Decrease quantity"
                              className="w-8 h-8 flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center font-mono-num text-[13px] font-semibold tabular-nums">
                              {it.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={it.archived || it.quantity >= it.stockAvailable}
                              onClick={() => updateCartQty(it.variantId, 1)}
                              aria-label="Increase quantity"
                              className="w-8 h-8 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              disabled={Boolean(wishlistBusyIds[it.productId])}
                              onClick={() => void handleToggleWishlist(it.productId, it.productName)}
                              aria-label={
                                savedInWishlist
                                  ? `Saved in Wishlist: ${it.productName} — remove from wishlist`
                                  : `Save to Wishlist: ${it.productName}`
                              }
                              aria-pressed={savedInWishlist}
                              data-testid={`cart-wishlist-toggle-${it.variantId}`}
                              className={`inline-flex items-center gap-1 min-h-[26px] py-1 px-1.5 rounded-[var(--radius-sm)] text-[12px] font-medium hover:underline cursor-pointer disabled:opacity-60 ${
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
                              {savedInWishlist ? "Saved in Wishlist" : "Save to Wishlist"}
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
                        {wishlistErrors[it.productId] && (
                          <p
                            role="alert"
                            className="text-[12px] font-medium text-[var(--status-danger-ink)]"
                          >
                            {wishlistErrors[it.productId]}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              : cart.map((item) => {
                  const p = SEED_PRODUCTS.find((x) => x.id === item.productId);
                  const v = p?.variants.find((x) => x.id === item.variantId);
                  if (!p || !v) return null;
                  const savedInWishlist = wishlist.includes(p.id);
                  const productPath = buildProductPath(
                    p.brandOrigin,
                    p.seoSlug,
                    p.publicIds.idA,
                    p.publicIds.idB
                  );
                  const priceInfo = getPriceDisplay({
                    priceIdr: v.priceIdr,
                    salePriceIdr: v.salePriceIdr,
                    compareAtPriceIdr: p.compareAtPriceIdr ?? null,
                  });
                  return (
                    <div
                      key={item.variantId}
                      data-testid={`cart-item-${item.variantId}`}
                      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col sm:flex-row gap-4"
                    >
                      <Link
                        to={productPath}
                        aria-label={`View ${p.name}`}
                        data-testid={`cart-item-img-link-${item.variantId}`}
                        className="shrink-0 rounded-[var(--radius-md)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-aa)]"
                      >
                        <img
                          src={p.images[0]}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          className="w-24 h-24 rounded-[var(--radius-md)] shoe-mat object-contain shoe-cutout-img p-2 hover:scale-[1.03] transition-transform"
                        />
                      </Link>
                      <div className="flex-1 space-y-3 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                              {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"}
                            </p>
                            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                              <Link
                                to={productPath}
                                data-testid={`cart-item-title-link-${item.variantId}`}
                                className="hover:text-[var(--brand-link-aa)] hover:underline"
                              >
                                {p.name}
                              </Link>
                            </h2>
                            <p className="text-[12px] text-[var(--text-secondary)]">
                              {v.colorway} · EU {v.sizeEu} ({v.sizeCm} cm) · {v.stockAvailable} available
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono-num text-[15px] font-semibold tabular-nums block">
                              {formatIdr((v.salePriceIdr ?? v.priceIdr) * item.qty)}
                            </span>
                            {priceInfo.hasDiscount && priceInfo.originalPriceIdr !== null && (
                              <span className="font-mono-num text-[11px] text-[var(--text-muted)] line-through tabular-nums">
                                <span className="sr-only">Original price </span>
                                {formatIdr(priceInfo.originalPriceIdr * item.qty)}
                              </span>
                            )}
                          </div>
                        </div>

                        <ItemNoteEditor
                          id={item.variantId}
                          productName={p.name}
                          value={item.note}
                          onChange={(next) => updateCartNote(item.variantId, next)}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.variantId, -1)}
                              aria-label="Decrease quantity"
                              className="w-8 h-8 flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center font-mono-num text-[13px] font-semibold tabular-nums">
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
                              disabled={Boolean(wishlistBusyIds[p.id])}
                              onClick={() => void handleToggleWishlist(p.id, p.name)}
                              aria-label={
                                savedInWishlist
                                  ? `Saved in Wishlist: ${p.name} — remove from wishlist`
                                  : `Save to Wishlist: ${p.name}`
                              }
                              aria-pressed={savedInWishlist}
                              data-testid={`cart-wishlist-toggle-${item.variantId}`}
                              className={`inline-flex items-center gap-1 min-h-[26px] py-1 px-1.5 rounded-[var(--radius-sm)] text-[12px] font-medium hover:underline cursor-pointer disabled:opacity-60 ${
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
                              {savedInWishlist ? "Saved in Wishlist" : "Save to Wishlist"}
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
                        {wishlistErrors[p.id] && (
                          <p
                            role="alert"
                            className="text-[12px] font-medium text-[var(--status-danger-ink)]"
                          >
                            {wishlistErrors[p.id]}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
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
              <button
                ref={promoTriggerRef}
                type="button"
                data-testid="open-promo-tc-modal"
                onClick={() => setPromoModalOpen(true)}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Tag className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                Promo Codes &amp; T&amp;C
              </button>
              {(couponErr || pricing.couponError) && (
                <ValidationSummary
                  errors={[
                    couponErr ??
                      pricing.couponError ??
                      "Coupon ALPHA10 requires min. Rp 500.000.",
                  ]}
                />
              )}
              {pricing.appliedCoupon && (
                <div className="space-y-1.5">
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
                        setAppliedCouponNote(null);
                        setAppliedCouponTermsList([]);
                        updateCheckoutDraft({ couponCode: null });
                      }}
                      aria-label="Remove applied coupon"
                      className="p-0.5 hover:underline cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {(appliedCouponNote ||
                    (!liveMode &&
                      SEED_COUPONS.find((c) => c.code === pricing.appliedCoupon)?.customerNote)) && (
                    <p
                      data-testid="applied-coupon-note"
                      className="text-[11.5px] leading-snug text-[var(--text-secondary)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2"
                    >
                      {appliedCouponNote ??
                        SEED_COUPONS.find((c) => c.code === pricing.appliedCoupon)?.customerNote}
                    </p>
                  )}
                  {appliedCouponTermsList.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {appliedCouponTermsList.slice(0, 4).map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-full text-[10.5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <dl className="space-y-2 text-[13px] border-t border-[var(--border-subtle)] pt-3">
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Merchandise Subtotal</dt>
                <dd className="font-mono-num tabular-nums">{formatIdr(pricing.subtotal)}</dd>
              </div>
              <div className="flex justify-between text-[var(--status-success-ink)]">
                <dt>Coupon Discount</dt>
                <dd className="font-mono-num tabular-nums">-{formatIdr(pricing.discount)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Estimated Shipping ({activeTier.tierName})</dt>
                <dd className="font-mono-num tabular-nums">{formatIdr(pricing.shippingFee)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Service Charge</dt>
                <dd className="font-mono-num tabular-nums">{formatIdr(pricing.serviceCharge)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-secondary)]">Tax (PPN {SEED_FEE_CONFIG.taxRatePercent}%)</dt>
                <dd className="font-mono-num tabular-nums">{formatIdr(pricing.tax)}</dd>
              </div>
              <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold">
                <dt>Total Payment</dt>
                <dd className="font-mono-num tabular-nums">{formatIdr(pricing.total)}</dd>
              </div>
            </dl>

            <button
              ref={proceedTriggerRef}
              type="button"
              disabled={liveMode && liveCartItems.some((it) => it.archived)}
              data-testid="proceed-to-checkout-btn"
              onClick={() => setProceedModalOpen(true)}
              className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
            >
              Proceed to Checkout
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            {liveMode && liveCartItems.some((it) => it.archived) && (
              <p className="text-[11.5px] font-medium text-[var(--status-danger-ink)] text-center">
                Remove unavailable items above before proceeding to checkout.
              </p>
            )}
          </aside>
        </div>
      )}

      {/* v1.5.0 W1 (#3): Proceed to Checkout Confirmation Modal */}
      <AnimatePresence>
        {proceedModalOpen && (
          <>
            <motion.div
              key="proceed-chk-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setProceedModalOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/50"
            />
            <motion.div
              key="proceed-chk-dlg"
              ref={proceedModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="proceed-checkout-modal-title"
              data-testid="proceed-checkout-modal"
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="space-y-1">
                <h2
                  id="proceed-checkout-modal-title"
                  className="font-display text-[19px] font-bold text-[var(--text-primary)]"
                >
                  Ready to Check Out?
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Review your cart estimate before continuing. Shipping and final total are confirmed at Checkout.
                </p>
              </div>

              <dl className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2 text-[13px]">
                <div className="flex justify-between">
                  <dt className="text-[var(--text-secondary)]">Items</dt>
                  <dd className="font-semibold tabular-nums">
                    {cartItemCount} {cartItemCount === 1 ? "item" : "items"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[var(--text-secondary)]">Subtotal</dt>
                  <dd className="font-mono-num tabular-nums">{formatIdr(pricing.subtotal)}</dd>
                </div>
                {(pricing.discount > 0 || cartMsrpSavingsIdr > 0) && (
                  <div className="flex justify-between text-[var(--status-success-ink)] font-medium">
                    <dt>Savings</dt>
                    <dd className="font-mono-num tabular-nums">
                      -{formatIdr(pricing.discount + cartMsrpSavingsIdr)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-[var(--border-strong)] pt-2.5 text-[15px] font-bold">
                  <dt>Estimated Total</dt>
                  <dd className="font-mono-num tabular-nums">{formatIdr(pricing.total)}</dd>
                </div>
              </dl>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                <button
                  ref={proceedCancelRef}
                  type="button"
                  data-testid="proceed-checkout-stay"
                  onClick={() => setProceedModalOpen(false)}
                  className="flex-1 h-10 px-4 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer"
                >
                  Stay in Cart
                </button>
                <button
                  type="button"
                  data-testid="proceed-checkout-confirm"
                  onClick={() => {
                    setProceedModalOpen(false);
                    navigate("/checkout");
                  }}
                  className="flex-1 h-10 px-4 whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  Continue to Checkout
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* v1.4.0 W1 (#21): Dedicated Promo Codes & T&C Modal */}
      <AnimatePresence>
        {promoModalOpen && (
          <>
            <motion.div
              key="promo-tc-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPromoModalOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/50"
            />
            <motion.div
              key="promo-tc-dlg"
              role="dialog"
              aria-modal="true"
              aria-labelledby="promo-tc-modal-title"
              data-testid="promo-tc-modal"
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-[540px] max-h-[85vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <div>
                  <h2
                    id="promo-tc-modal-title"
                    className="font-display text-[19px] font-bold text-[var(--text-primary)]"
                  >
                    Promo Codes &amp; Terms
                  </h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    One promo code can be applied per order (non-stackable).
                  </p>
                </div>
                <button
                  ref={promoCloseRef}
                  type="button"
                  onClick={() => setPromoModalOpen(false)}
                  aria-label="Close promo codes dialog"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {promoLoading ? (
                <div className="space-y-3 py-2">
                  <div className="h-24 rounded-[var(--radius-lg)] skeleton-pulse" />
                  <div className="h-24 rounded-[var(--radius-lg)] skeleton-pulse" />
                </div>
              ) : promoLoadError ? (
                <ApiErrorBanner title={promoLoadError} onRetry={() => setPromoReloadKey((k) => k + 1)} />
              ) : promoCoupons.length === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)] py-6 text-center">
                  No active promo codes are available right now.
                </p>
              ) : (
                <ul className="space-y-3">
                  {promoCoupons.map((c) => {
                    const check = evaluatePromoEligibility(c);
                    const isApplied = pricing.appliedCoupon === c.code;
                    const ruleLabel =
                      c.discountType === "fixed_idr"
                        ? `${formatIdr(c.discountValue)} off`
                        : `${c.discountValue}% off${
                            c.maxDiscountIdr ? ` (max ${formatIdr(c.maxDiscountIdr)})` : ""
                          }`;
                    const scopeLabel = [
                      c.scopeOrigin === "local"
                        ? "Indonesian local brands"
                        : c.scopeOrigin === "imported"
                          ? "Imported brands"
                          : null,
                      c.scopeGender ? c.scopeGender : null,
                      c.scopeBrand ? c.scopeBrand : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <li
                        key={c.code}
                        data-testid={`promo-card-${c.code}`}
                        className={`rounded-[var(--radius-lg)] border p-4 space-y-2.5 ${
                          isApplied
                            ? "border-[var(--status-success-ink)] bg-[var(--status-success-bg)]/40"
                            : check.eligible
                              ? "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[14px] font-bold px-2.5 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                              {c.code}
                            </span>
                            <StatusBadge tone={isApplied || check.eligible ? "success" : "warning"}>
                              {isApplied ? "Applied" : check.eligible ? "Eligible" : "Not Eligible"}
                            </StatusBadge>
                          </div>
                          {check.eligible && !isApplied && (
                            <button
                              type="button"
                              data-testid={`apply-promo-${c.code}`}
                              onClick={async () => {
                                const ok = await applyCoupon(c.code);
                                if (ok) setPromoModalOpen(false);
                              }}
                              className="h-8 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-bold cursor-pointer"
                            >
                              Apply
                            </button>
                          )}
                        </div>

                        <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {ruleLabel}
                        </p>
                        <p className="text-[12.5px] text-[var(--text-secondary)]">
                          {c.termsSummary}
                        </p>
                        {c.customerNote && (
                          <p
                            data-testid={`promo-note-${c.code}`}
                            className="text-[12px] text-[var(--text-primary)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 leading-snug"
                          >
                            {c.customerNote}
                          </p>
                        )}
                        {(c.termsSummaryList?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {c.termsSummaryList!.map((item) => (
                              <span
                                key={item}
                                className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                              >
                                {item}
                              </span>
                            ))}
                          </div>
                        )}

                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]">
                          <div>
                            <dt className="inline font-semibold text-[var(--text-primary)]">Min. order: </dt>
                            <dd className="inline font-mono-num tabular-nums">{formatIdr(c.minOrderIdr)}</dd>
                          </div>
                          <div>
                            <dt className="inline font-semibold text-[var(--text-primary)]">Usage limit: </dt>
                            <dd className="inline">{c.perUserLimit}× per customer</dd>
                          </div>
                          <div>
                            <dt className="inline font-semibold text-[var(--text-primary)]">Applies to: </dt>
                            <dd className="inline">{scopeLabel || "All sneakers"}</dd>
                          </div>
                          <div>
                            <dt className="inline font-semibold text-[var(--text-primary)]">Valid until: </dt>
                            <dd className="inline font-mono">{formatDateWib(c.expiresAt)}</dd>
                          </div>
                        </dl>

                        <p
                          className={`text-[12px] font-medium ${
                            check.eligible
                              ? "text-[var(--status-success-ink)]"
                              : "text-[var(--status-warning-ink)]"
                          }`}
                        >
                          {check.reason}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Inline Phone Required prompt shown inside Checkout Steps 1 & 4 (#1, 4A). */
function PhoneRequiredAlert({
  idPrefix,
  onSavePhone,
}: {
  idPrefix: string;
  onSavePhone: (phone: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const [phoneInput, setPhoneInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSave = async () => {
    const clean = phoneInput.trim().replace(/[\s-]/g, "");
    if (!INDONESIAN_PHONE_RE.test(clean)) {
      setErr("Enter a valid Indonesian mobile number (+628... or 08...).");
      return;
    }
    setSaving(true);
    setErr(null);
    const res = await onSavePhone(clean);
    setSaving(false);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setPhoneInput("");
  };

  return (
    <div
      role="alert"
      data-testid={`checkout-phone-required-${idPrefix}`}
      className="rounded-[var(--radius-lg)] border border-[var(--status-warning-ink)]/40 bg-[var(--status-warning-bg)] p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-5 h-5 text-[var(--status-warning-ink)] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 text-[13px]">
          <p className="font-bold text-[var(--text-primary)]">
            Phone number required to place an order
          </p>
          <p className="text-[var(--text-secondary)]">
            Save an Indonesian mobile number (+628... or 08...) below so our courier can reach you for delivery.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-[200px] space-y-1 text-[12px]">
          <span className="font-semibold text-[var(--text-primary)] block">
            Quick-Save Phone Number
          </span>
          <input
            type="tel"
            value={phoneInput}
            onChange={(e) => {
              setPhoneInput(e.target.value);
              if (err) setErr(null);
            }}
            placeholder="+6281234567890"
            data-testid={`checkout-quick-phone-input-${idPrefix}`}
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-mono-num"
          />
        </label>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          data-testid={`checkout-quick-phone-save-${idPrefix}`}
          className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save Phone"}
        </button>
      </div>

      {err && (
        <p className="text-[12px] font-medium text-[var(--status-danger-ink)]">
          {err}
        </p>
      )}

      <p className="text-[12px] text-[var(--text-secondary)]">
        Or update it from{" "}
        <Link
          to="/settings/profile"
          data-testid={`checkout-edit-profile-link-${idPrefix}`}
          className="font-semibold brand-link hover:underline"
        >
          Profile Information &rarr; Edit Profile
        </Link>
        .
      </p>
    </div>
  );
}

/** Accessible Swipe-to-Confirm Slider ONLY (#39, 6A) — supports touch, mouse drag & keyboard. */
function SwipeToConfirm({
  totalLabel,
  submitting,
  disabled = false,
  missingFields = [],
  onConfirm,
}: {
  totalLabel: string;
  submitting: boolean;
  disabled?: boolean;
  missingFields?: string[];
  onConfirm: () => Promise<boolean>;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const lockedRef = useRef(false);
  const startXRef = useRef(0);
  const [progress, setProgress] = useState(0);
  const [confirmed, setConfirmed] = useState(false);

  const isLocked = submitting || disabled || confirmed;

  const getMaxDrag = () => {
    const w = trackRef.current?.getBoundingClientRect().width ?? 320;
    return Math.max(w - 56, 120);
  };

  const triggerConfirm = async () => {
    if (lockedRef.current || submitting || disabled) return;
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
    if (lockedRef.current || submitting || disabled) return;
    draggingRef.current = true;
    startXRef.current = e.clientX - progress * getMaxDrag();
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || lockedRef.current || submitting || disabled) return;
    const maxDrag = getMaxDrag();
    const next = Math.max(0, Math.min(1, (e.clientX - startXRef.current) / maxDrag));
    setProgress(next);
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (!disabled && progress >= 0.85) {
      void triggerConfirm();
    } else {
      setProgress(0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (lockedRef.current || submitting || disabled) return;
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
        tabIndex={disabled ? -1 : 0}
        data-testid="swipe-to-confirm"
        aria-label={
          disabled
            ? `Complete required checkout fields to unlock order confirmation: ${missingFields.join(", ") || "profile phone"}`
            : `Swipe right or press Enter to confirm order totaling ${totalLabel}`
        }
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPct}
        aria-disabled={isLocked}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        className={`relative w-full h-[54px] rounded-full border-2 border-[var(--border-strong)] bg-[var(--bg-muted)] overflow-hidden select-none touch-none flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-aa)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)] ${
          disabled ? "opacity-60 cursor-not-allowed" : "cursor-grab active:cursor-grabbing"
        }`}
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
          {disabled
            ? missingFields.length > 0
              ? `Complete ${missingFields.length} required field${missingFields.length === 1 ? "" : "s"} to unlock`
              : "Save a phone number to confirm order"
            : confirmed || submitting
              ? "Confirming order..."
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
      <p
        data-testid="swipe-lock-hint"
        className="text-[11.5px] text-[var(--text-muted)] text-center"
      >
        {disabled
          ? missingFields.length > 0
            ? `Missing required fields: ${missingFields.join(" · ")}`
            : "Swipe-to-Confirm unlocks as soon as your profile phone number is saved."
          : (
            <>
              Drag slider right on touch/desktop, or focus and press{" "}
              <kbd className="font-mono px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">ArrowRight</kbd> /{" "}
              <kbd className="font-mono px-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">Enter</kbd>.
            </>
          )}
      </p>
    </div>
  );
}

type CheckoutStep = 1 | 2 | 3 | 4;
const CHECKOUT_STEPS: CheckoutStep[] = [1, 2, 3, 4];

export function CheckoutPage() {
  const navigate = useNavigate();
  const {
    liveMode,
    user,
    updateProfile,
    cart,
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
  const [openStep, setOpenStep] = useState<CheckoutStep | null>(1);
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // v1.5.0 W1 (#4): Leave Checkout confirmation guard (bypassed after order submit or going to /login)
  const orderSubmittedRef = useRef(false);
  const allowLeaveRef = useRef(false);
  const [pendingLeaveHref, setPendingLeaveHref] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const leaveStayRef = useRef<HTMLButtonElement>(null);
  const leaveModalRef = useRef<HTMLDivElement>(null);

  const hasValidPhone = isValidCustomerPhone(user?.phone);
  const hasCartItems = liveMode ? liveCartItems.length > 0 : cart.length > 0;
  const leaveGuardActive =
    !orderSubmittedRef.current &&
    !allowLeaveRef.current &&
    hasCartItems;

  const requestLeave = (href: string) => {
    if (!leaveGuardActive || href.startsWith("/login")) {
      navigate(href);
      return;
    }
    setPendingLeaveHref(href);
  };

  useEffect(() => {
    if (!leaveGuardActive) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (orderSubmittedRef.current || allowLeaveRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onDocumentClick = (e: MouseEvent) => {
      if (orderSubmittedRef.current || allowLeaveRef.current) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      if (anchor.dataset.bypassCheckoutGuard === "true") return;
      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
        return;
      }
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.origin);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === "/checkout" || url.pathname === "/login") return;
      e.preventDefault();
      e.stopPropagation();
      setPendingLeaveHref(`${url.pathname}${url.search}${url.hash}`);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onDocumentClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onDocumentClick, true);
    };
  }, [leaveGuardActive]);

  useEffect(() => {
    if (!pendingLeaveHref) return;
    window.setTimeout(() => leaveStayRef.current?.focus(), 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPendingLeaveHref(null);
        return;
      }
      if (e.key === "Tab" && leaveModalRef.current) {
        const focusables = leaveModalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingLeaveHref]);

  const selectedMethod: PaymentMethod =
    checkoutDraft.paymentMethod ??
    derivePaymentMethodFromChannel(checkoutDraft.paymentChannel) ??
    "ewallet";

  const [storePaymentGroups, setStorePaymentGroups] = useState<StorePaymentGroupDto[]>(() =>
    liveMode ? DEFAULT_STORE_PAYMENT_GROUPS : readMockStorePaymentGroups()
  );

  useEffect(() => {
    let active = true;
    if (!liveMode) {
      setStorePaymentGroups(readMockStorePaymentGroups());
      return;
    }
    customerLiveApi
      .getPaymentMethods()
      .then((res) => {
        if (active && Array.isArray(res.groups) && res.groups.length > 0) {
          setStorePaymentGroups(res.groups);
        }
      })
      .catch(() => {
        // Keep safe defaults on transient network failure so checkout stays usable
      });
    return () => {
      active = false;
    };
  }, [liveMode]);

  const activePaymentMethods = useMemo(
    () =>
      PAYMENT_METHODS.filter((pm) =>
        storePaymentGroups.some((g) => g.groupCode === pm.value && g.channels.length > 0)
      ),
    [storePaymentGroups]
  );

  const activeBankOptions = useMemo(() => {
    const grp = storePaymentGroups.find((g) => g.groupCode === "bank_transfer");
    if (!grp) return [];
    const seen = new Set<string>();
    return grp.channels
      .filter((ch) => {
        if (seen.has(ch.channelCode)) return false;
        seen.add(ch.channelCode);
        return true;
      })
      .map((ch) => ({ id: ch.channelCode as PaymentChannel, label: ch.label }));
  }, [storePaymentGroups]);

  const activeEwalletOptions = useMemo(() => {
    const grp = storePaymentGroups.find((g) => g.groupCode === "ewallet");
    if (!grp) return [];
    const seen = new Set<string>();
    return grp.channels
      .filter((ch) => {
        if (seen.has(ch.channelCode)) return false;
        seen.add(ch.channelCode);
        return true;
      })
      .map((ch) => ({ id: ch.channelCode as PaymentChannel, label: ch.label }));
  }, [storePaymentGroups]);

  // Auto-clear invalid selection when an admin disables the currently selected method or sub-channel
  useEffect(() => {
    if (activePaymentMethods.length === 0) return;
    const methodStillValid = activePaymentMethods.some((m) => m.value === selectedMethod);
    if (!methodStillValid) {
      const fallback = activePaymentMethods[0]!.value;
      const fallbackChannel =
        fallback === "bank_transfer"
          ? activeBankOptions[0]?.id ?? "va_bca"
          : fallback === "ewallet"
            ? activeEwalletOptions[0]?.id ?? "gopay"
            : defaultChannelForPaymentMethod(fallback);
      updateCheckoutDraft({ paymentMethod: fallback, paymentChannel: fallbackChannel });
      return;
    }
    if (
      selectedMethod === "bank_transfer" &&
      activeBankOptions.length > 0 &&
      !activeBankOptions.some((b) => b.id === checkoutDraft.paymentChannel)
    ) {
      updateCheckoutDraft({ paymentChannel: activeBankOptions[0]!.id });
    } else if (
      selectedMethod === "ewallet" &&
      activeEwalletOptions.length > 0 &&
      !activeEwalletOptions.some((w) => w.id === checkoutDraft.paymentChannel)
    ) {
      updateCheckoutDraft({ paymentChannel: activeEwalletOptions[0]!.id });
    }
  }, [
    activePaymentMethods,
    activeBankOptions,
    activeEwalletOptions,
    selectedMethod,
    checkoutDraft.paymentChannel,
    updateCheckoutDraft,
  ]);

  const activeAddress =
    addresses.find((a) => a.id === checkoutDraft.addressId) ??
    addresses.find((a) => a.isDefault) ??
    addresses[0];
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
  const activeCourierEntry = useMemo(() => {
    for (const c of effectiveCouriers) {
      for (const t of c.serviceTiers) {
        if (t.id === checkoutDraft.courierTierId) {
          return { courierName: c.courierName, tier: t };
        }
      }
    }
    const first = effectiveCouriers[0];
    const firstTier = first?.serviceTiers[0];
    return first && firstTier
      ? { courierName: first.courierName, tier: firstTier }
      : {
          courierName: "JNE",
          tier: { id: "", tierName: "REG", baseRateIdr: 0, etaMinDays: 2, etaMaxDays: 4 },
        };
  }, [effectiveCouriers, checkoutDraft.courierTierId]);
  const activeTier = activeCourierEntry.tier;

  const reviewLines = useMemo(() => {
    if (liveMode) {
      return liveCartItems.map((it) => {
        const priceInfo = getPriceDisplay({
          priceIdr: it.priceIdr,
          salePriceIdr: it.salePriceIdr,
          compareAtPriceIdr: it.compareAtPriceIdr ?? null,
        });
        return {
          variantId: it.variantId,
          productName: it.productName,
          colorway: it.colorway,
          sizeEu: it.sizeEu,
          qty: it.quantity,
          unitPriceIdr: it.effectiveUnitPriceIdr,
          lineTotalIdr: it.lineTotalIdr,
          savingsIdr: priceInfo.savingsIdr * it.quantity,
          image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
          itemNote: it.itemNote.trim(),
        };
      });
    }
    return cart
      .map((ci) => {
        const p = SEED_PRODUCTS.find((x) => x.id === ci.productId);
        const v = p?.variants.find((x) => x.id === ci.variantId);
        if (!p || !v) return null;
        const priceInfo = getPriceDisplay({
          priceIdr: v.priceIdr,
          salePriceIdr: v.salePriceIdr,
          compareAtPriceIdr: p.compareAtPriceIdr ?? null,
        });
        return {
          variantId: v.id,
          productName: p.name,
          colorway: v.colorway,
          sizeEu: v.sizeEu,
          qty: ci.qty,
          unitPriceIdr: priceInfo.currentPriceIdr,
          lineTotalIdr: priceInfo.currentPriceIdr * ci.qty,
          savingsIdr: priceInfo.savingsIdr * ci.qty,
          image: p.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
          itemNote: ci.note.trim(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [liveMode, liveCartItems, cart]);

  const totalMsrpSavingsIdr = useMemo(
    () => reviewLines.reduce((sum, l) => sum + l.savingsIdr, 0),
    [reviewLines]
  );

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

  const validatePrerequisites = (): { step: CheckoutStep; error: string } | null => {
    if (!activeAddress) {
      return { step: 1, error: "Select or add a delivery address before continuing." };
    }
    if (!activeTier.id) {
      return { step: 2, error: "Select a valid Indonesian courier tier." };
    }
    if (!PAYMENT_METHODS.some((m) => m.value === selectedMethod)) {
      return { step: 3, error: "Select a valid payment method." };
    }
    if (!hasValidPhone) {
      return {
        step: 4,
        error: "Please add a phone number to your profile before placing an order.",
      };
    }
    if (!termsAccepted) {
      return {
        step: 4,
        error: "Confirm that you agree to the order & 30-minute payment terms.",
      };
    }
    return null;
  };

  const missingCheckoutFields = useMemo(() => {
    const missing: string[] = [];
    if (!activeAddress) missing.push("Shipping address");
    if (!activeTier?.id) missing.push("Courier & service tier");
    if (!PAYMENT_METHODS.some((m) => m.value === selectedMethod)) missing.push("Payment method");
    if (!hasValidPhone) missing.push("Phone number");
    if (!termsAccepted) missing.push("Order consent checkbox");
    return missing;
  }, [activeAddress, activeTier?.id, selectedMethod, hasValidPhone, termsAccepted]);

  const handleSelectPaymentMethod = (method: PaymentMethod) => {
    const currentDerived = derivePaymentMethodFromChannel(checkoutDraft.paymentChannel);
    const nextChannel =
      currentDerived === method
        ? checkoutDraft.paymentChannel
        : defaultChannelForPaymentMethod(method);
    updateCheckoutDraft({ paymentMethod: method, paymentChannel: nextChannel });
    setSubmitErrors([]);
  };

  const handleAccordionKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    step: CheckoutStep
  ) => {
    const idx = CHECKOUT_STEPS.indexOf(step);
    let nextIdx = -1;
    if (e.key === "ArrowDown") nextIdx = (idx + 1) % CHECKOUT_STEPS.length;
    else if (e.key === "ArrowUp") nextIdx = (idx - 1 + CHECKOUT_STEPS.length) % CHECKOUT_STEPS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = CHECKOUT_STEPS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      document.getElementById(`chk-trigger-${CHECKOUT_STEPS[nextIdx]}`)?.focus();
    }
  };

  const handleConfirm = async (): Promise<boolean> => {
    if (submitting) return false;
    const prereq = validatePrerequisites();
    if (prereq) {
      setSubmitErrors([prereq.error]);
      setOpenStep(prereq.step);
      return false;
    }

    setSubmitting(true);
    try {
      const itemNotesMap: Record<string, string> = {};
      for (const line of reviewLines) {
        itemNotesMap[line.variantId] = line.itemNote.slice(0, CART_ITEM_NOTE_MAX_LENGTH);
      }
      if (liveMode) {
        try {
          if (
            activeAddress &&
            (Math.abs(pinCoords.lat - activeAddress.latitude) > 0.0001 ||
              Math.abs(pinCoords.lng - activeAddress.longitude) > 0.0001)
          ) {
            await customerLiveApi.patchAddress(activeAddress.id, {
              latitude: pinCoords.lat,
              longitude: pinCoords.lng,
            });
            await refreshAddresses();
          }
          const resolvedChannel =
            derivePaymentMethodFromChannel(checkoutDraft.paymentChannel) === selectedMethod
              ? checkoutDraft.paymentChannel
              : defaultChannelForPaymentMethod(selectedMethod);
          const idemKey = `aus_chk_${crypto.randomUUID().replace(/-/g, "")}`;
          const res = await customerLiveApi.submitCheckout(
            {
              addressId: activeAddress!.id,
              courierServiceId: activeTier.id,
              paymentMethod: selectedMethod,
              paymentChannel: resolvedChannel,
              couponCode: checkoutDraft.couponCode || undefined,
              itemNotes: itemNotesMap,
            },
            idemKey
          );
          setSubmitErrors([]);
          orderSubmittedRef.current = true;
          await Promise.all([refreshCart(), refreshOrders()]);
          navigate(`/checkout/confirmation/${res.orderToken}`, { replace: true });
          return true;
        } catch (err) {
          if (err instanceof CustomerApiError && err.code === "PHONE_REQUIRED") {
            setSubmitErrors(["Please add a phone number to your profile before placing an order."]);
            setOpenStep(4);
            return false;
          }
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
      orderSubmittedRef.current = true;
      navigate(`/checkout/confirmation/${res.order.orderToken}`, { replace: true });
      return true;
    } finally {
      setSubmitting(false);
    }
  };

  const renderAccordionHeader = (
    step: CheckoutStep,
    title: string,
    summary: string,
    complete: boolean
  ) => {
    const isOpen = openStep === step;
    return (
      <h2 className="m-0">
        <button
          type="button"
          id={`chk-trigger-${step}`}
          data-testid={`checkout-accordion-trigger-${step}`}
          aria-expanded={isOpen}
          aria-controls={`chk-panel-${step}`}
          onClick={() => setOpenStep(isOpen ? null : step)}
          onKeyDown={(e) => handleAccordionKeyDown(e, step)}
          className="w-full px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer hover:bg-[var(--bg-surface)]/70 transition-colors rounded-t-[var(--radius-xl)]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              aria-hidden="true"
              className={`w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 ${
                complete && !isOpen
                  ? "bg-[var(--status-success-ink)] text-[#FFFDF9]"
                  : isOpen
                    ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                    : "border border-[var(--border-strong)] text-[var(--text-muted)]"
              }`}
            >
              {complete && !isOpen ? <Check className="w-4 h-4" /> : step}
            </span>
            <div className="min-w-0">
              <span className="block font-display text-[16px] sm:text-[17px] font-bold text-[var(--text-primary)]">
                {step}. {title}
              </span>
              {!isOpen && summary && (
                <span className="block text-[12px] text-[var(--text-secondary)] truncate">
                  {summary}
                </span>
              )}
            </div>
          </div>
          <span className="inline-flex items-center text-[var(--text-secondary)] shrink-0">
            <ChevronDown
              className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </span>
        </button>
      </h2>
    );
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
              Complete each step below and swipe to confirm your order.
            </p>
          </div>
          <button
            type="button"
            data-testid="checkout-back-to-cart"
            onClick={() => requestLeave("/cart")}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Cart
          </button>
        </div>
      </div>

      {(liveMode ? liveCartItems.length === 0 : cart.length === 0) ? (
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
          <div className="lg:col-span-8 space-y-4">
            {/* Step 1: Delivery Address */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              {renderAccordionHeader(
                1,
                "Delivery Address",
                activeAddress
                  ? `${activeAddress.label} · ${activeAddress.city}, ${activeAddress.province}`
                  : "No address selected",
                Boolean(activeAddress)
              )}
              <div
                id="chk-panel-1"
                role="region"
                aria-labelledby="chk-trigger-1"
                hidden={openStep !== 1}
                className="px-5 sm:px-6 pb-6 pt-2 space-y-4 border-t border-[var(--border-subtle)]"
              >
                {!hasValidPhone && (
                  <PhoneRequiredAlert idPrefix="step1" onSavePhone={(phone) => updateProfile({ phone })} />
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Select a saved address and fine-tune your delivery map pinpoint.
                  </p>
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
                            {addr.isDefault && <StatusBadge tone="success">Default Address</StatusBadge>}
                          </div>
                          <p className="text-[12px] text-[var(--text-primary)]">
                            {addr.recipientName} · {addr.recipientPhone}
                          </p>
                          <p className="text-[12px] text-[var(--text-secondary)]">
                            {addr.streetAddress}, {addr.district}, {addr.city}, {addr.province} {addr.postalCode}
                          </p>
                          {addr.courierNotes && (
                            <p className="text-[11.5px] italic text-[var(--text-muted)]">
                              Courier note: {addr.courierNotes}
                            </p>
                          )}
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

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    data-testid="checkout-continue-step-1"
                    onClick={() => {
                      if (!activeAddress) {
                        setSubmitErrors(["Select or add a delivery address before continuing."]);
                        return;
                      }
                      setSubmitErrors([]);
                      setOpenStep(2);
                    }}
                    className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    Continue to Shipping
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>

            {/* Step 2: Shipping / Courier */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              {renderAccordionHeader(
                2,
                "Shipping / Courier",
                `${activeCourierEntry.courierName} ${activeTier.tierName} · ${formatIdr(activeTier.baseRateIdr)}`,
                Boolean(activeTier.id)
              )}
              <div
                id="chk-panel-2"
                role="region"
                aria-labelledby="chk-trigger-2"
                hidden={openStep !== 2}
                className="px-5 sm:px-6 pb-6 pt-3 space-y-4 border-t border-[var(--border-subtle)]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {effectiveCouriers.flatMap((c) =>
                    c.serviceTiers.map((t) => {
                      const active = t.id === checkoutDraft.courierTierId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => updateCheckoutDraft({ courierTierId: t.id })}
                          aria-pressed={active}
                          data-testid={`checkout-courier-option-${t.id}`}
                          className={`p-3.5 rounded-[var(--radius-md)] border text-left flex items-center justify-between gap-3 cursor-pointer ${
                            active
                              ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                              : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CourierLogo code={c.courierCode} name={c.courierName} size="sm" />
                            <div className="min-w-0">
                              <p className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                                {c.courierName} {t.tierName}
                              </p>
                              <p className="text-[12px] text-[var(--text-muted)]">
                                ETA {t.etaMinDays}–{t.etaMaxDays} days
                              </p>
                            </div>
                          </div>
                          <span className="font-mono-num text-[14px] font-semibold tabular-nums shrink-0">
                            {formatIdr(t.baseRateIdr)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    data-testid="checkout-continue-step-2"
                    onClick={() => {
                      if (!activeTier.id) {
                        setSubmitErrors(["Select a valid Indonesian courier tier."]);
                        return;
                      }
                      setSubmitErrors([]);
                      setOpenStep(3);
                    }}
                    className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    Continue to Payment
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>

            {/* Step 3: Payment Method Selector (#22) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              {renderAccordionHeader(
                3,
                "Payment Method",
                PAYMENT_METHOD_LABELS[selectedMethod],
                PAYMENT_METHODS.some((m) => m.value === selectedMethod)
              )}
              <div
                id="chk-panel-3"
                role="region"
                aria-labelledby="chk-trigger-3"
                hidden={openStep !== 3}
                className="px-5 sm:px-6 pb-6 pt-3 space-y-4 border-t border-[var(--border-subtle)]"
              >
                <div
                  role="radiogroup"
                  aria-label="Payment method"
                  data-testid="payment-method-radiogroup"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                >
                  {activePaymentMethods.map((pm) => {
                    const checked = selectedMethod === pm.value;
                    return (
                      <button
                        key={pm.value}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        data-testid={`payment-method-${pm.value}`}
                        onClick={() => handleSelectPaymentMethod(pm.value)}
                        className={`p-4 rounded-[var(--radius-md)] border text-left flex items-start gap-3 cursor-pointer transition-colors ${
                          checked
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        <span
                          className={`mt-0.5 ${
                            checked ? "text-[var(--brand-link-aa)]" : "text-[var(--text-secondary)]"
                          }`}
                        >
                          <PaymentMethodIcon method={pm.value} />
                        </span>
                        <span className="min-w-0 flex-1 space-y-0.5">
                          <span className="block text-[13.5px] font-bold text-[var(--text-primary)]">
                            {pm.label}
                          </span>
                          <span className="block text-[11.5px] text-[var(--text-secondary)] leading-snug">
                            {pm.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedMethod === "bank_transfer" && activeBankOptions.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Choose Virtual Account Bank
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeBankOptions.map((bank) => {
                        const active = checkoutDraft.paymentChannel === bank.id;
                        return (
                          <button
                            key={bank.id}
                            type="button"
                            aria-pressed={active}
                            data-testid={`payment-channel-${bank.id}`}
                            onClick={() => updateCheckoutDraft({ paymentChannel: bank.id })}
                            className={`h-8 px-3 rounded-full border text-[12px] font-semibold cursor-pointer ${
                              active
                                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                                : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                            }`}
                          >
                            {bank.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedMethod === "ewallet" && activeEwalletOptions.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Choose E-Wallet Provider
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeEwalletOptions.map((wallet) => {
                        const active = checkoutDraft.paymentChannel === wallet.id;
                        return (
                          <button
                            key={wallet.id}
                            type="button"
                            aria-pressed={active}
                            data-testid={`payment-channel-${wallet.id}`}
                            onClick={() => updateCheckoutDraft({ paymentChannel: wallet.id })}
                            className={`h-8 px-3 rounded-full border text-[12px] font-semibold cursor-pointer ${
                              active
                                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                                : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                            }`}
                          >
                            {wallet.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    data-testid="checkout-continue-step-3"
                    onClick={() => {
                      setSubmitErrors([]);
                      setOpenStep(4);
                    }}
                    className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    Continue to Order Review
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>

            {/* Step 4: Order Review & Swipe-to-Confirm ONLY (#23) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden">
              {renderAccordionHeader(
                4,
                "Order Review & Swipe-to-Confirm",
                `${reviewLines.length} item(s) · ${formatIdr(pricing.total)}`,
                false
              )}
              <div
                id="chk-panel-4"
                role="region"
                aria-labelledby="chk-trigger-4"
                hidden={openStep !== 4}
                className="px-5 sm:px-6 pb-6 pt-3 space-y-4 border-t border-[var(--border-subtle)]"
              >
                <div className="space-y-2.5">
                  {reviewLines.map((line) => (
                    <div
                      key={line.variantId}
                      data-testid="checkout-review-item"
                      className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 flex items-start gap-3"
                    >
                      <img
                        src={line.image}
                        alt={line.productName}
                        loading="lazy"
                        decoding="async"
                        className="w-14 h-14 rounded-[var(--radius-sm)] shoe-mat object-contain shoe-cutout-img p-1 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                          {line.productName}
                        </p>
                        <p className="text-[11.5px] text-[var(--text-muted)]">
                          {line.colorway} · EU {line.sizeEu} · Qty {line.qty}
                        </p>
                        {line.itemNote && (
                          <p
                            data-testid="checkout-review-item-note"
                            className="inline-flex items-start gap-1 text-[11.5px] text-[var(--text-secondary)] pt-0.5"
                          >
                            <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                            <span className="break-words">{line.itemNote}</span>
                          </p>
                        )}
                      </div>
                      <span className="font-mono-num text-[13px] font-semibold shrink-0 tabular-nums">
                        {formatIdr(line.lineTotalIdr)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                  <div>
                    <p className="text-[var(--text-muted)] uppercase text-[10.5px] font-semibold">Ship To</p>
                    <p className="font-semibold text-[var(--text-primary)]">
                      {activeAddress?.label ?? "Not selected"}
                    </p>
                    <p className="text-[var(--text-secondary)] truncate">
                      {activeAddress ? `${activeAddress.city}, ${activeAddress.province}` : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[var(--text-muted)] uppercase text-[10.5px] font-semibold">Courier</p>
                    <p className="font-semibold text-[var(--text-primary)]">
                      {activeCourierEntry.courierName} {activeTier.tierName}
                    </p>
                    <p className="font-mono-num text-[var(--text-secondary)] tabular-nums">
                      {formatIdr(activeTier.baseRateIdr)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[var(--text-muted)] uppercase text-[10.5px] font-semibold">Payment</p>
                    <p className="font-semibold text-[var(--text-primary)]">
                      {PAYMENT_METHOD_LABELS[selectedMethod]}
                    </p>
                    <p className="text-[var(--text-secondary)]">30-minute hold</p>
                  </div>
                </div>

                {!hasValidPhone && (
                  <PhoneRequiredAlert idPrefix="step4" onSavePhone={(phone) => updateProfile({ phone })} />
                )}

                {submitErrors.length > 0 && (
                  <ValidationSummary
                    errors={
                      submitErrors.length > 0
                        ? submitErrors
                        : ["Confirm your shipping pinpoint and payment method."]
                    }
                  />
                )}

                <label className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    data-testid="checkout-consent-checkbox"
                    className="mt-0.5 accent-[var(--brand-primary-aa)]"
                  />
                  <span>
                    I confirm my shipping address, courier tier, and payment selection are accurate (30-minute stock hold applies).
                  </span>
                </label>

                <SwipeToConfirm
                  totalLabel={formatIdr(pricing.total)}
                  submitting={submitting}
                  disabled={missingCheckoutFields.length > 0}
                  missingFields={missingCheckoutFields}
                  onConfirm={handleConfirm}
                />
              </div>
            </section>
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-[92px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-peach)] p-6 space-y-4">
            <h2 className="font-display text-[18px] font-extrabold text-[var(--text-primary)]">
              Order Total
            </h2>
            <dl className="space-y-2.5 text-[13px]">
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Subtotal</dt><dd className="font-mono-num font-medium tabular-nums">{formatIdr(pricing.subtotal)}</dd></div>
              {totalMsrpSavingsIdr > 0 && (
                <div className="flex justify-between text-[var(--status-success-ink)] font-medium">
                  <dt>Savings</dt>
                  <dd className="font-mono-num tabular-nums">-{formatIdr(totalMsrpSavingsIdr)}</dd>
                </div>
              )}
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({activeTier.tierName})</dt><dd className="font-mono-num font-medium tabular-nums">{formatIdr(pricing.shippingFee)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num font-medium tabular-nums">{formatIdr(pricing.serviceCharge)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN {SEED_FEE_CONFIG.taxRatePercent}%)</dt><dd className="font-mono-num font-medium tabular-nums">{formatIdr(pricing.tax)}</dd></div>
              <div className="flex justify-between brand-link font-medium"><dt>Promo Discount {pricing.appliedCoupon ? `(${pricing.appliedCoupon})` : ""}</dt><dd className="font-mono-num tabular-nums">-{formatIdr(pricing.discount)}</dd></div>
              <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[18px] font-extrabold"><dt>Grand Total</dt><dd className="font-mono-num tabular-nums">{formatIdr(pricing.total)}</dd></div>
            </dl>
            <ul
              aria-label="Store guarantees"
              data-testid="checkout-trust-badges"
              className="grid grid-cols-1 gap-3 pt-2 border-t border-[var(--border-subtle)]"
            >
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex items-center justify-center w-8 h-8 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] shrink-0">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-[var(--text-primary)] leading-tight">
                    Verified Authentic
                  </p>
                  <p className="text-[11.5px] text-[var(--text-secondary)] leading-snug">
                    Curated local &amp; imported pairs
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex items-center justify-center w-8 h-8 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] shrink-0">
                  <Truck className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-[var(--text-primary)] leading-tight">
                    Nationwide Shipping
                  </p>
                  <p className="text-[11.5px] text-[var(--text-secondary)] leading-snug">
                    Insured delivery across Indonesia
                  </p>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      )}

      {/* v1.5.0 W1 (#4): Leave Checkout Confirmation Modal */}
      <AnimatePresence>
        {pendingLeaveHref && (
          <>
            <motion.div
              key="leave-chk-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPendingLeaveHref(null)}
              className="fixed inset-0 z-50 bg-[#15110F]/50"
            />
            <motion.div
              key="leave-chk-dlg"
              ref={leaveModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="leave-checkout-modal-title"
              data-testid="leave-checkout-modal"
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-[420px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="space-y-1.5">
                <h2
                  id="leave-checkout-modal-title"
                  className="font-display text-[19px] font-bold text-[var(--text-primary)]"
                >
                  Leave Checkout?
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                  Your order has not been placed yet. If you leave now, your items stay saved in your cart so you can resume anytime.
                </p>
              </div>
              <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
                <button
                  ref={leaveStayRef}
                  type="button"
                  data-testid="leave-checkout-stay"
                  onClick={() => setPendingLeaveHref(null)}
                  className="flex-1 h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Stay on Checkout
                </button>
                <button
                  type="button"
                  data-testid="leave-checkout-confirm"
                  onClick={() => {
                    const dest = pendingLeaveHref;
                    setPendingLeaveHref(null);
                    allowLeaveRef.current = true;
                    navigate(dest);
                  }}
                  className="flex-1 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  Leave Checkout
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Dedicated Order Confirmation ("Thank You") screen (#24, 5A). */
export function OrderConfirmationPage() {
  const { orderToken } = useParams();
  const { liveMode, orders } = useCustomer();
  const [liveDetail, setLiveDetail] = useState<LiveOrderDetail | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [orderToken]);

  useEffect(() => {
    if (!liveMode || !orderToken) return;
    let active = true;
    setLiveLoading(true);
    customerLiveApi
      .getOrderDetail(orderToken)
      .then((res) => {
        if (active) setLiveDetail(res);
      })
      .catch(() => {
        if (active) setLiveDetail(null);
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, orderToken]);

  const mockOrder = orders.find((o) => o.orderToken === orderToken);

  if (liveMode && liveLoading) {
    return (
      <div className="mx-auto max-w-[820px] px-4 sm:px-6 py-10">
        <div className="h-[420px] rounded-[var(--radius-xl)] skeleton-pulse" />
      </div>
    );
  }

  const order = liveMode
    ? liveDetail
      ? {
          orderToken: liveDetail.orderToken,
          lookupCode: liveDetail.lookupCode,
          status: liveDetail.status,
          paymentStatus: liveDetail.paymentStatus,
          paymentMethod:
            liveDetail.paymentMethod ??
            derivePaymentMethodFromChannel(liveDetail.paymentChannel) ??
            "bank_transfer",
          paymentReferenceCode: liveDetail.paymentReferenceCode,
          subtotalIdr: liveDetail.pricing.merchandiseSubtotalIdr,
          discountIdr: liveDetail.pricing.discountAmountIdr,
          shippingFeeIdr: liveDetail.pricing.shippingFeeIdr,
          serviceChargeIdr: liveDetail.pricing.serviceChargeAmountIdr,
          taxIdr: liveDetail.pricing.taxAmountIdr,
          totalIdr: liveDetail.pricing.totalPaymentIdr,
          createdAt: liveDetail.createdAt,
          items: liveDetail.items.map((it) => ({
            id: it.id,
            name: it.productName,
            colorway: it.colorway,
            sizeEu: it.sizeEu,
            qty: it.quantity,
            unitPriceIdr: it.unitPriceIdr,
            compareAtPriceIdr: it.compareAtPriceIdr ?? null,
            itemNote: it.itemNote ?? "",
            image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
          })),
        }
      : null
    : mockOrder
      ? {
          orderToken: mockOrder.orderToken,
          lookupCode: mockOrder.lookupCode,
          status: mockOrder.status,
          paymentStatus:
            mockOrder.status === "pending_payment"
              ? "unpaid"
              : mockOrder.status === "cancelled"
                ? "expired"
                : "paid",
          paymentMethod:
            mockOrder.paymentMethod ??
            derivePaymentMethodFromChannel(mockOrder.paymentChannel) ??
            "bank_transfer",
          paymentReferenceCode: `REF-${mockOrder.lookupCode}`,
          subtotalIdr: mockOrder.subtotalIdr,
          discountIdr: mockOrder.discountIdr,
          shippingFeeIdr: mockOrder.shippingFeeIdr,
          serviceChargeIdr: mockOrder.serviceChargeIdr,
          taxIdr: mockOrder.taxIdr,
          totalIdr: mockOrder.totalIdr,
          createdAt: mockOrder.createdAt,
          items: mockOrder.items.map((it, idx) => ({
            id: `${it.productId}-${idx}`,
            name: it.name,
            colorway: it.colorway,
            sizeEu: it.sizeEu,
            qty: it.qty,
            unitPriceIdr: it.unitPriceIdr,
            compareAtPriceIdr: it.compareAtPriceIdr ?? null,
            itemNote: it.itemNote ?? "",
            image: it.image,
          })),
        }
      : null;

  if (!order) {
    return (
      <div className="mx-auto max-w-[820px] px-4 sm:px-6 py-10" data-testid="order-confirmation-not-found">
        <SneakerEmptyState
          title="Order confirmation not found (HTTP 404)"
          description="This order confirmation belongs to another customer or does not exist."
          action={
            <Link
              to="/orders"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Order History &amp; Tracking
            </Link>
          }
        />
      </div>
    );
  }

  const instructions = PAYMENT_METHOD_INSTRUCTIONS[order.paymentMethod];
  const msrpSavingsTotal = order.items.reduce((sum, it) => {
    const compare = it.compareAtPriceIdr;
    if (compare && compare > it.unitPriceIdr) {
      return sum + (compare - it.unitPriceIdr) * it.qty;
    }
    return sum;
  }, 0);

  return (
    <div
      className="mx-auto max-w-[860px] px-4 sm:px-6 py-8 sm:py-10 space-y-6"
      data-testid="order-confirmation-page"
    >
      <section className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-full bg-[var(--status-success-bg)] text-[var(--status-success-ink)] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <h1 className="font-display text-[24px] sm:text-[28px] font-extrabold tracking-[-0.02em] text-[var(--text-primary)]">
                Thank You — Order Confirmed
              </h1>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Your 30-minute stock hold is active. Placed {formatDateWib(order.createdAt, true)}.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="warning">{order.paymentStatus}</StatusBadge>
            <StatusBadge tone="info">{order.status.replace("_", " ")}</StatusBadge>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-[13px]">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
              Order Number
            </p>
            <p className="font-mono-num text-[18px] font-bold text-[var(--text-primary)]">
              {order.lookupCode}
            </p>
            <p className="font-mono text-[11px] text-[var(--text-muted)] break-all">
              Token: {order.orderToken}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">
              Selected Payment Method
            </p>
            <p className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <PaymentMethodIcon method={order.paymentMethod} />
              {PAYMENT_METHOD_LABELS[order.paymentMethod]}
            </p>
            <p className="font-mono text-[12px] text-[var(--text-secondary)]">
              Ref: {order.paymentReferenceCode}
            </p>
          </div>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-2">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
            Payment Instructions
          </h2>
          <ol className="list-decimal list-inside space-y-1 text-[13px] text-[var(--text-secondary)]">
            {instructions.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        </div>

        <div className="space-y-2.5">
          <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
            Itemized Order ({order.items.length})
          </h2>
          {order.items.map((it) => (
            <div
              key={it.id}
              data-testid="confirmation-item"
              className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 flex items-start gap-3"
            >
              <img
                src={it.image}
                alt={it.name}
                loading="lazy"
                decoding="async"
                className="w-14 h-14 rounded-[var(--radius-sm)] shoe-mat object-contain shoe-cutout-img p-1 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                  {it.name}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {it.colorway} · EU {it.sizeEu} · Qty {it.qty}
                </p>
                {it.itemNote && (
                  <p
                    data-testid="confirmation-item-note"
                    className="inline-flex items-start gap-1 text-[12px] text-[var(--text-secondary)] pt-0.5"
                  >
                    <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                    <span className="break-words">{it.itemNote}</span>
                  </p>
                )}
              </div>
              <span className="font-mono-num text-[13.5px] font-semibold shrink-0 tabular-nums">
                {formatIdr(it.unitPriceIdr * it.qty)}
              </span>
            </div>
          ))}
        </div>

        <dl className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-peach)] p-5 space-y-2 text-[13px]">
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Merchandise Subtotal</dt>
            <dd className="font-mono-num tabular-nums">{formatIdr(order.subtotalIdr)}</dd>
          </div>
          {msrpSavingsTotal > 0 && (
            <div className="flex justify-between text-[var(--status-success-ink)] font-medium">
              <dt>MSRP Savings (included)</dt>
              <dd className="font-mono-num tabular-nums">-{formatIdr(msrpSavingsTotal)}</dd>
            </div>
          )}
          <div className="flex justify-between text-[var(--status-success-ink)]">
            <dt>Promo Discount</dt>
            <dd className="font-mono-num tabular-nums">-{formatIdr(order.discountIdr)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Shipping</dt>
            <dd className="font-mono-num tabular-nums">{formatIdr(order.shippingFeeIdr)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Service Charge</dt>
            <dd className="font-mono-num tabular-nums">{formatIdr(order.serviceChargeIdr)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">Tax (PPN)</dt>
            <dd className="font-mono-num tabular-nums">{formatIdr(order.taxIdr)}</dd>
          </div>
          <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[17px] font-extrabold">
            <dt>Total Payment</dt>
            <dd className="font-mono-num tabular-nums">{formatIdr(order.totalIdr)}</dd>
          </div>
        </dl>

        <div className="flex flex-col sm:flex-row gap-3 pt-1">
          <Link
            to="/orders"
            data-testid="confirmation-orders-cta"
            className="flex-1 h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold inline-flex items-center justify-center gap-2"
          >
            Order History &amp; Tracking
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
          <Link
            to="/catalog"
            data-testid="confirmation-continue-cta"
            className="flex-1 h-11 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] text-[14px] font-semibold inline-flex items-center justify-center gap-2"
          >
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
            Continue Shopping
          </Link>
        </div>
        {order.status === "pending_payment" && (
          <p className="text-center text-[12px] text-[var(--text-muted)]">
            Need to finish payment right now?{" "}
            <Link to={`/pay/${order.orderToken}`} className="brand-link font-semibold hover:underline">
              Open Payment Page
            </Link>
          </p>
        )}
      </section>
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
        <p className="font-mono-num text-[32px] font-bold text-[var(--text-primary)] tabular-nums">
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
                await cancelUnpaidOrder(order.orderToken);
                navigate(`/orders/${order.orderToken}`, {
                  state: { justCancelled: true },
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
