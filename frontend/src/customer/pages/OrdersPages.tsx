import {
  PAYMENT_METHODS,
  derivePaymentMethodFromChannel,
} from "@aus/shared/contracts/common";
import { buildPrintableHtmlReport } from "@aus/shared/utils/reportHtml";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  MessageSquare,
  RotateCcw,
  Search,
  Star,
  X,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  ActiveFilterChips,
  CustomerFilterPopover,
  type ActiveFilterChipItem,
  type MultiSelectFilterGroup,
} from "@common/components/CustomerFilterPopover";
import {
  StatusBadge,
  TableSkeleton,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { CourierLogo } from "@common/components/CourierLogo";
import { formatDateWib, formatIdr } from "@common/format";
import { ProfileDashboardLayout } from "../components/ProfileDashboardLayout";
import { useCustomer } from "../context/CustomerContext";
import { formatStepTimeCompact } from "../data/supportMeta";
import { SEED_COURIERS } from "../data/mockData";
import {
  createReturnRequestMock,
  createVerifiedReviewMock,
  isReturnWindowEligible,
} from "../services/customerApi";
import {
  customerLiveApi,
  type LiveOrderDetail,
  type LiveOrderStepTimestamps,
  type LiveOrderSummary,
  type LiveOrderTabCounts,
  type LiveOrdersPagination,
} from "../services/liveClient";

const ORDERS_PAGE_SIZE = 4;
const FALLBACK_SHOE_IMG = "/shoes-catalog/nike-air-force-1-low/01-hero.webp";

type OrderTabKey = "all" | "ongoing" | "awaiting_payment" | "completed" | "cancelled";
type DateRangeKey = "all" | "30d" | "6m" | "1y";

const TAB_DEFS: Array<{ key: OrderTabKey; label: string; dotClass: string }> = [
  { key: "all", label: "All", dotClass: "" },
  { key: "ongoing", label: "On-Going", dotClass: "bg-[#D97706]" },
  { key: "awaiting_payment", label: "Awaiting Payment", dotClass: "bg-[#CA8A04]" },
  { key: "completed", label: "Completed", dotClass: "bg-[#16A34A]" },
  { key: "cancelled", label: "Cancelled", dotClass: "bg-[#725F52]" },
];

const PAYMENT_CHANNEL_LABELS: Record<string, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  qris: "QRIS",
  va_bca: "BCA Virtual Account",
  va_bni: "BNI Virtual Account",
  va_bri: "BRI Virtual Account",
  va_mandiri: "Mandiri Virtual Account",
  va_permata: "Permata Virtual Account",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

function formatPaymentLabel(channel: string, explicitLabel?: string | null): string {
  if (explicitLabel && explicitLabel.trim().length > 0) return explicitLabel;
  return PAYMENT_CHANNEL_LABELS[channel] ?? channel.toUpperCase().replace(/_/g, " ");
}

function formatStatusPill(status: string): {
  label: string;
  detailLabel: string;
  tone: "warning" | "success" | "info" | "danger" | "neutral";
} {
  switch (status) {
    case "pending_payment":
      return { label: "Pending Payment", detailLabel: "Pending Payment", tone: "warning" };
    case "paid":
      return { label: "Awaiting Packing", detailLabel: "On-Going · Awaiting Packing", tone: "info" };
    case "packing":
      return { label: "Packing", detailLabel: "On-Going · Packing", tone: "warning" };
    case "shipped":
      return { label: "In Transit · Shipping", detailLabel: "On-Going · Shipping", tone: "warning" };
    case "delivered":
      return { label: "Delivered", detailLabel: "Delivered", tone: "success" };
    case "cancelled":
      return { label: "Cancelled", detailLabel: "Cancelled", tone: "neutral" };
    case "refunded":
      return { label: "Refunded", detailLabel: "Refunded", tone: "neutral" };
    default:
      return {
        label: status.replace(/_/g, " "),
        detailLabel: status.replace(/_/g, " "),
        tone: "neutral",
      };
  }
}

function formatPaymentStatusPill(paymentStatus: string): {
  label: string;
  tone: "success" | "warning" | "neutral" | "danger";
} {
  switch (paymentStatus) {
    case "paid":
      return { label: "Paid", tone: "success" };
    case "unpaid":
      return { label: "Unpaid", tone: "warning" };
    case "refunded":
      return { label: "Refunded", tone: "neutral" };
    case "expired":
      return { label: "Expired", tone: "neutral" };
    default:
      return { label: paymentStatus, tone: "neutral" };
  }
}

function normalizeCustomerTabBucket(status: string): Exclude<OrderTabKey, "all"> {
  if (status === "cancelled" || status === "refunded") return "cancelled";
  if (status === "pending_payment") return "awaiting_payment";
  if (status === "delivered" || status === "exchanged") return "completed";
  return "ongoing";
}

function sanitizeCustomerEventText(raw: string): string {
  return raw.replace(/\bshipped via\b/gi, "In transit via").replace(/\bshipped\b/gi, "In Transit");
}

function computeCancelWindowClient(
  status: string,
  paymentStatus: string,
  paymentExpiresAt?: string | null
): { cancelAllowed: boolean; expired: boolean; remainingMinutes: number | null; reasonDisabled: string | null } {
  if (status === "pending_payment" && paymentStatus === "unpaid") {
    if (!paymentExpiresAt) {
      return { cancelAllowed: true, expired: false, remainingMinutes: null, reasonDisabled: null };
    }
    const msLeft = Date.parse(paymentExpiresAt) - Date.now();
    if (!Number.isFinite(msLeft) || msLeft > 0) {
      return {
        cancelAllowed: true,
        expired: false,
        remainingMinutes: Number.isFinite(msLeft) ? Math.max(1, Math.ceil(msLeft / 60_000)) : null,
        reasonDisabled: null,
      };
    }
    return {
      cancelAllowed: false,
      expired: true,
      remainingMinutes: 0,
      reasonDisabled:
        "The payment window for this order has expired and it can no longer be cancelled manually.",
    };
  }
  if (status === "paid" || status === "packing") {
    return {
      cancelAllowed: false,
      expired: false,
      remainingMinutes: null,
      reasonDisabled:
        "Can't cancel order: payment is complete and your order is being prepared. Submit a support ticket if you need help.",
    };
  }
  if (status === "shipped") {
    return {
      cancelAllowed: false,
      expired: false,
      remainingMinutes: null,
      reasonDisabled:
        "Can't cancel order: payment is complete and your order is in transit. For size exchange or return, submit a ticket after delivery.",
    };
  }
  if (status === "delivered") {
    return {
      cancelAllowed: false,
      expired: false,
      remainingMinutes: null,
      reasonDisabled:
        "This order has been delivered. For size exchange or return within 7 days, submit a support ticket.",
    };
  }
  return {
    cancelAllowed: false,
    expired: false,
    remainingMinutes: null,
    reasonDisabled: "This order is already closed.",
  };
}

function deriveMockCourierMeta(courierName: string, courierTier: string, status: string, createdAt: string, awb: string | null) {
  const courier = SEED_COURIERS.find((c) => c.courierName.toLowerCase() === courierName.toLowerCase());
  const tier = courier?.serviceTiers.find((t) => t.tierName.toLowerCase() === courierTier.toLowerCase());
  const trackingUrl =
    awb && courier?.trackingUrlTemplate?.startsWith("https://")
      ? courier.trackingUrlTemplate.replace("{awb}", encodeURIComponent(awb))
      : null;
  if (status === "cancelled" || status === "refunded" || status === "delivered") {
    return { trackingUrl, estArrival: null };
  }
  const minDays = tier?.etaMinDays ?? 2;
  const maxDays = tier?.etaMaxDays ?? 4;
  const baseMs = Date.parse(createdAt);
  if (!Number.isFinite(baseMs)) return { trackingUrl, estArrival: null };
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" });
  const p1 = fmt.formatToParts(new Date(baseMs + minDays * 86_400_000));
  const p2 = fmt.formatToParts(new Date(baseMs + maxDays * 86_400_000));
  const g = (parts: Intl.DateTimeFormatPart[], t: string) => parts.find((x) => x.type === t)?.value ?? "";
  const est =
    g(p1, "month") === g(p2, "month")
      ? g(p1, "day") === g(p2, "day")
        ? `${g(p1, "day")} ${g(p1, "month")} ${g(p1, "year")}`
        : `${g(p1, "day")} – ${g(p2, "day")} ${g(p2, "month")} ${g(p2, "year")}`
      : `${g(p1, "day")} ${g(p1, "month")} – ${g(p2, "day")} ${g(p2, "month")} ${g(p2, "year")}`;
  return { trackingUrl, estArrival: est };
}

function buildMockStepTimestamps(
  status: string,
  createdAt: string,
  deliveredAt: string | undefined,
  timeline: Array<{ label: string; at: string; done: boolean }>
): LiveOrderStepTimestamps {
  const findAt = (re: RegExp) => timeline.find((t) => t.done && re.test(t.label))?.at ?? null;
  return {
    pending_payment: findAt(/created|placed|pending/i) ?? createdAt,
    awaiting_packing: findAt(/payment completed|payment confirmed|paid/i),
    packing: findAt(/pack/i),
    shipping: findAt(/transit|shipping|shipped/i),
    delivered: deliveredAt ?? findAt(/deliver/i),
    cancelled: status === "cancelled" || status === "refunded" ? findAt(/cancel/i) : null,
    refunded: status === "refunded" ? findAt(/refund/i) : null,
  };
}

function buildPageList(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages, current, current - 1, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const out: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i++) {
    const val = sorted[i]!;
    if (i > 0 && val - sorted[i - 1]! > 1) out.push("ellipsis");
    out.push(val);
  }
  return out;
}

function downloadMockInvoiceHtml(order: {
  lookupCode: string;
  createdAt: string;
  status: string;
  paymentLabel: string;
  paymentStatus: string;
  courierName: string;
  courierTier: string;
  awb: string | null;
  subtotalIdr: number;
  discountIdr: number;
  couponCode: string | null;
  shippingFeeIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  shippingAddress?: { name?: string | null; city?: string | null; province?: string | null; postalCode?: string | null } | null;
  items: Array<{ name: string; colorway?: string; sizeEu: number; qty: number; unitPriceIdr: number }>;
}) {
  const html = buildPrintableHtmlReport({
    title: `Alpha Universal Sneakers — Invoice ${order.lookupCode}`,
    subtitle: `Customer Order Receipt · Status: ${formatStatusPill(order.status).label}`,
    generatedAtWib: formatDateWib(new Date(), true),
    summaryPairs: [
      { label: "Order Code", value: order.lookupCode },
      { label: "Order Date (WIB)", value: formatDateWib(order.createdAt, true) },
      { label: "Payment Method", value: `${order.paymentLabel} (${order.paymentStatus.toUpperCase()})` },
      { label: "Courier / AWB", value: `${order.courierName} ${order.courierTier} · ${order.awb ?? "Pending AWB"}` },
      {
        label: "Destination",
        value: [order.shippingAddress?.name, order.shippingAddress?.city, order.shippingAddress?.province, order.shippingAddress?.postalCode]
          .filter(Boolean)
          .join(" · ") || "Indonesia",
      },
      { label: "Subtotal", value: formatIdr(order.subtotalIdr) },
      {
        label: "Discount",
        value: order.discountIdr > 0 ? `-${formatIdr(order.discountIdr)}${order.couponCode ? ` (${order.couponCode})` : ""}` : "Rp 0",
      },
      { label: "Shipping Fee", value: formatIdr(order.shippingFeeIdr) },
      { label: "Service Charge", value: formatIdr(order.serviceChargeIdr) },
      { label: "Tax (PPN)", value: formatIdr(order.taxIdr) },
      { label: "Total Paid", value: formatIdr(order.totalIdr) },
    ],
    headers: ["Product", "Color", "EU Size", "Qty", "Unit Price", "Line Total"],
    rows: order.items.map((it) => [
      it.name,
      it.colorway ?? "—",
      `EU ${it.sizeEu}`,
      it.qty,
      formatIdr(it.unitPriceIdr),
      formatIdr(it.unitPriceIdr * it.qty),
    ]),
    footerNote:
      "Alpha Universal Sneakers · Customer copy omits email, phone, and street address for your privacy.",
  });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `AUS-Invoice-${order.lookupCode.replace(/[^A-Za-z0-9-]/g, "")}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function CancelConfirmDialog({
  open,
  orderCode,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  orderCode: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="cancel-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-[#15110F]/45"
          />
          <motion.div
            key="cancel-dlg"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-order-dialog-title"
            data-testid="cancel-order-confirm-dialog"
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[420px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="cancel-order-dialog-title" className="font-display text-[18px] font-bold text-[var(--text-primary)]">
                  Cancel Order {orderCode}?
                </h3>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                  Reserved stock and any applied coupon quota will be released immediately. This action cannot be undone.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close cancel confirmation"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            {error && <ValidationSummary errors={[error]} />}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                Keep Order
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                data-testid="confirm-cancel-order-btn"
                className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? "Cancelling..." : "Confirm Cancel"}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function OrderProgressStepper({
  status,
  stepTimestamps,
  estArrival,
}: {
  status: string;
  stepTimestamps: LiveOrderStepTimestamps;
  estArrival: string | null;
}) {
  const isCancelledFlow = status === "cancelled" || status === "refunded";
  const steps: Array<{
    key: string;
    label: string;
    state: "done" | "active" | "upcoming";
    timeLabel: string;
  }> = isCancelledFlow
    ? status === "refunded"
      ? [
          {
            key: "pending_payment",
            label: "Pending Payment",
            state: "done",
            timeLabel: formatStepTimeCompact(stepTimestamps.pending_payment),
          },
          {
            key: "cancelled",
            label: "Cancelled",
            state: "done",
            timeLabel: formatStepTimeCompact(stepTimestamps.cancelled ?? stepTimestamps.refunded),
          },
          {
            key: "refunded",
            label: "Refunded",
            state: "done",
            timeLabel: formatStepTimeCompact(stepTimestamps.refunded),
          },
        ]
      : [
          {
            key: "pending_payment",
            label: "Pending Payment",
            state: "done",
            timeLabel: formatStepTimeCompact(stepTimestamps.pending_payment),
          },
          {
            key: "cancelled",
            label: "Cancelled",
            state: "done",
            timeLabel: formatStepTimeCompact(stepTimestamps.cancelled),
          },
        ]
    : (() => {
        const orderIndex: Record<string, number> = {
          pending_payment: 0,
          paid: 1,
          packing: 2,
          shipped: 3,
          delivered: 4,
        };
        const currentIdx = orderIndex[status] ?? 0;
        const defs = [
          { key: "pending_payment", label: "Pending Payment", ts: stepTimestamps.pending_payment },
          { key: "awaiting_packing", label: "Awaiting Packing", ts: stepTimestamps.awaiting_packing },
          { key: "packing", label: "Packing", ts: stepTimestamps.packing },
          { key: "shipping", label: "Shipping\n(In Transit)", ts: stepTimestamps.shipping },
          { key: "delivered", label: "Delivered", ts: stepTimestamps.delivered },
        ];
        return defs.map((d, idx) => {
          const state: "done" | "active" | "upcoming" =
            idx < currentIdx || (status === "delivered" && idx === 4)
              ? "done"
              : idx === currentIdx
                ? "active"
                : "upcoming";
          const timeLabel =
            d.ts && (state === "done" || state === "active")
              ? formatStepTimeCompact(d.ts)
              : d.key === "delivered" && estArrival && state === "upcoming"
                ? `Est. ${estArrival}`
                : "Pending";
          return { key: d.key, label: d.label, state, timeLabel };
        });
      })();

  return (
    <div
      className="overflow-x-auto pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-[var(--radius-sm)]"
      tabIndex={0}
      role="region"
      aria-label="Order tracking progress"
      data-testid="order-progress-stepper"
    >
      <ol className={`flex items-start justify-between gap-2 ${isCancelledFlow ? "min-w-[300px]" : "min-w-[490px]"}`}>
        {steps.map((st, idx, arr) => {
          const nextSt = arr[idx + 1];
          const lineClass =
            st.state === "done" && nextSt?.state === "done"
              ? isCancelledFlow
                ? "bg-[var(--text-muted)]"
                : "bg-[var(--status-success-ink)]"
              : st.state === "done" && nextSt?.state === "active"
                ? "bg-gradient-to-r from-[var(--status-success-ink)] to-[#D97706]"
                : "bg-[var(--border-subtle)]";
          return (
            <li key={st.key} className="flex-1 flex flex-col items-center text-center relative">
              {idx < arr.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-[13px] left-[calc(50%+15px)] right-[calc(-50%+15px)] h-[2px] ${lineClass}`}
                />
              )}
              <span
                className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                  st.state === "done"
                    ? isCancelledFlow && st.key === "cancelled"
                      ? "bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] border border-[var(--status-danger-ink)]/40"
                      : isCancelledFlow && st.key === "refunded"
                        ? "bg-[var(--status-neutral-bg)] text-[var(--status-neutral-ink)] border border-[var(--border-strong)]"
                        : "bg-[var(--status-success-ink)] text-[#FFFDF9]"
                    : st.state === "active"
                      ? "bg-[var(--bg-elevated)] border-2 border-[#D97706] ring-4 ring-[#FEF3C7] dark:ring-[#3A2A10]"
                      : "bg-[var(--bg-elevated)] border-2 border-[var(--border-strong)]"
                }`}
              >
                {st.state === "done" ? (
                  isCancelledFlow && st.key === "cancelled" ? (
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  )
                ) : st.state === "active" ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" aria-hidden="true" />
                ) : null}
              </span>
              <span
                className={`mt-2 text-[12px] leading-tight whitespace-pre-line ${
                  st.state === "upcoming"
                    ? "font-medium text-[var(--text-muted)]"
                    : "font-semibold text-[var(--text-primary)]"
                }`}
              >
                {st.label}
              </span>
              <span className="mt-0.5 text-[11px] font-mono text-[var(--text-muted)] whitespace-nowrap">
                {st.timeLabel}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const ORDER_STATUS_OPTIONS = [
  { value: "pending_payment", label: "Pending Payment" },
  { value: "paid", label: "Awaiting Packing" },
  { value: "packing", label: "Packing" },
  { value: "shipped", label: "In Transit · Shipping" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
  { value: "refunded", label: "Refunded" },
] as const;

const ORDER_DATE_RANGE_OPTIONS: ReadonlyArray<{ value: Exclude<DateRangeKey, "all">; label: string }> = [
  { value: "30d", label: "Last 30 Days" },
  { value: "6m", label: "Last 6 Months" },
  { value: "1y", label: "Last 1 Year" },
];

const ORDER_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  ORDER_STATUS_OPTIONS.map((o) => [o.value, o.label])
);

const ORDER_PAYMENT_LABELS: Record<string, string> = Object.fromEntries(
  PAYMENT_METHODS.map((pm) => [pm.value, pm.label])
);

const ORDER_DATE_LABELS: Record<string, string> = Object.fromEntries(
  ORDER_DATE_RANGE_OPTIONS.map((d) => [d.value, d.label])
);

// =====================================================================
// PAGE 1 — /account/orders (Order History & Tracking List)
// =====================================================================
export function OrdersPage() {
  const { liveMode, orders, reviews, cancelUnpaidOrder } = useCustomer();
  const [searchParams] = useSearchParams();
  const initialTabRaw = searchParams.get("tab");
  const initialTab: OrderTabKey =
    initialTabRaw === "succeed" || initialTabRaw === "completed"
      ? "completed"
      : initialTabRaw === "ongoing"
        ? "ongoing"
        : initialTabRaw === "awaiting_payment"
          ? "awaiting_payment"
          : initialTabRaw === "cancelled"
            ? "cancelled"
            : "all";

  const [tab, setTab] = useState<OrderTabKey>(initialTab);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [paymentFilters, setPaymentFilters] = useState<string[]>([]);
  const [dateRange, setDateRange] = useState<DateRangeKey>("all");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [page, setPage] = useState(1);

  const [liveRows, setLiveRows] = useState<LiveOrderSummary[]>([]);
  const [liveTabCounts, setLiveTabCounts] = useState<LiveOrderTabCounts>({
    all: 0,
    ongoing: 0,
    awaiting_payment: 0,
    completed: 0,
    cancelled: 0,
  });
  const [livePagination, setLivePagination] = useState<LiveOrdersPagination>({
    page: 1,
    pageSize: ORDERS_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [liveHasLoaded, setLiveHasLoaded] = useState(!liveMode);
  const [liveFetching, setLiveFetching] = useState(liveMode);
  const [liveReloadKey, setLiveReloadKey] = useState(0);

  const [cancelTarget, setCancelTarget] = useState<{ token: string; code: string } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const statusFilterParam = statusFilters.join(",");
  const paymentFilterParam = paymentFilters.join(",");

  useEffect(() => {
    const trimmed = q.trim();
    const timer = window.setTimeout(() => setDebouncedQ(trimmed), 240);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    setPage(1);
  }, [tab, statusFilterParam, paymentFilterParam, dateRange, debouncedQ]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveFetching(true);
    customerLiveApi
      .listOrders({
        tab: statusFilters.length > 0 ? "all" : tab,
        status: statusFilterParam || undefined,
        paymentMethod: paymentFilterParam || undefined,
        dateRange,
        q: debouncedQ || undefined,
        page,
        pageSize: ORDERS_PAGE_SIZE,
      })
      .then((res) => {
        if (!active) return;
        setLiveRows(res.orders);
        if (res.tabCounts) {
          setLiveTabCounts(res.tabCounts);
        }
        const pag = res.pagination ?? {
          page: res.page ?? 1,
          pageSize: res.pageSize ?? ORDERS_PAGE_SIZE,
          total: res.total ?? res.orders.length,
          totalPages: res.totalPages ?? 1,
        };
        setLivePagination(pag);
      })
      .catch(() => {
        if (!active) return;
        setLiveRows([]);
      })
      .finally(() => {
        if (active) {
          setLiveHasLoaded(true);
          setLiveFetching(false);
        }
      });
    return () => {
      active = false;
    };
  }, [liveMode, tab, statusFilterParam, paymentFilterParam, dateRange, debouncedQ, page, liveReloadKey]);

  const normalizedQuery = q.trim().toLowerCase();
  const mockScoped = useMemo(() => {
    return orders.filter((o) => {
      if (paymentFilters.length > 0) {
        const derived = o.paymentMethod ?? derivePaymentMethodFromChannel(o.paymentChannel);
        if (!derived || !paymentFilters.includes(derived)) return false;
      }
      if (dateRange !== "all") {
        const days = dateRange === "30d" ? 30 : dateRange === "6m" ? 183 : 365;
        if (Date.parse(o.createdAt) < Date.now() - days * 86_400_000) return false;
      }
      if (normalizedQuery) {
        const codeHit = o.lookupCode.toLowerCase().includes(normalizedQuery);
        const itemHit = o.items.some(
          (it) =>
            it.name.toLowerCase().includes(normalizedQuery) ||
            it.brand.toLowerCase().includes(normalizedQuery)
        );
        if (!codeHit && !itemHit) return false;
      }
      return true;
    });
  }, [orders, paymentFilters, dateRange, normalizedQuery]);

  const mockTabCounts: LiveOrderTabCounts = useMemo(
    () => ({
      all: mockScoped.length,
      ongoing: mockScoped.filter((o) => normalizeCustomerTabBucket(o.status) === "ongoing").length,
      awaiting_payment: mockScoped.filter((o) => normalizeCustomerTabBucket(o.status) === "awaiting_payment").length,
      completed: mockScoped.filter((o) => normalizeCustomerTabBucket(o.status) === "completed").length,
      cancelled: mockScoped.filter((o) => normalizeCustomerTabBucket(o.status) === "cancelled").length,
    }),
    [mockScoped]
  );

  const mockStatusCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const o of mockScoped) {
      map[o.status] = (map[o.status] ?? 0) + 1;
    }
    return map;
  }, [mockScoped]);

  const mockFiltered = useMemo(
    () =>
      mockScoped.filter((o) => {
        if (statusFilters.length > 0) return statusFilters.includes(o.status);
        return tab === "all" || normalizeCustomerTabBucket(o.status) === tab;
      }),
    [mockScoped, statusFilters, tab]
  );

  const orderFilterGroups = useMemo<MultiSelectFilterGroup[]>(
    () => [
      {
        key: "status",
        label: "Order Status",
        optionTestIdPrefix: "orders-opt-status",
        desktopCols: 2,
        options: ORDER_STATUS_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
          count: liveMode ? undefined : (mockStatusCounts[opt.value] ?? 0),
        })),
      },
      {
        key: "paymentMethod",
        label: "Payment Method",
        optionTestIdPrefix: "orders-opt-payment",
        desktopCols: 2,
        options: PAYMENT_METHODS.map((pm) => ({
          value: pm.value,
          label: pm.label,
        })),
      },
      {
        key: "dateRange",
        label: "Date Range",
        optionTestIdPrefix: "orders-opt-date",
        selectionMode: "single",
        desktopCols: 2,
        options: ORDER_DATE_RANGE_OPTIONS.map((d) => ({
          value: d.value,
          label: d.label,
        })),
      },
    ],
    [liveMode, mockStatusCounts]
  );

  const orderSelectedByGroup = useMemo(
    () => ({
      status: statusFilters,
      paymentMethod: paymentFilters,
      dateRange: dateRange === "all" ? [] : [dateRange],
    }),
    [statusFilters, paymentFilters, dateRange]
  );

  const resetAllOrderFilters = () => {
    setTab("all");
    setStatusFilters([]);
    setPaymentFilters([]);
    setDateRange("all");
    setPage(1);
  };

  const orderActiveChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = [];
    for (const st of statusFilters) {
      chips.push({
        key: `status-${st}`,
        label: ORDER_STATUS_LABELS[st] ?? st,
        onRemove: () => {
          setStatusFilters((prev) => prev.filter((x) => x !== st));
          setPage(1);
        },
      });
    }
    for (const pm of paymentFilters) {
      chips.push({
        key: `payment-${pm}`,
        label: ORDER_PAYMENT_LABELS[pm] ?? pm,
        onRemove: () => {
          setPaymentFilters((prev) => prev.filter((x) => x !== pm));
          setPage(1);
        },
      });
    }
    if (dateRange !== "all") {
      chips.push({
        key: `date-${dateRange}`,
        label: ORDER_DATE_LABELS[dateRange] ?? dateRange,
        onRemove: () => {
          setDateRange("all");
          setPage(1);
        },
      });
    }
    return chips;
  }, [statusFilters, paymentFilters, dateRange]);

  const mockTotalPages = Math.max(1, Math.ceil(mockFiltered.length / ORDERS_PAGE_SIZE));
  const safeMockPage = Math.min(page, mockTotalPages);

  const pagedOrders = liveMode
    ? liveRows.map((o) => {
        const paymentStatus = o.paymentStatus;
        const win = computeCancelWindowClient(o.status, paymentStatus, o.paymentExpiresAt);
        return {
          orderToken: o.orderToken,
          orderCode: o.orderCode ?? o.lookupCode,
          status: o.status,
          paymentStatus,
          paymentLabel: formatPaymentLabel(o.paymentChannel, o.paymentLabel),
          createdAt: o.createdAt,
          deliveredAt: o.deliveredAt,
          cancelledAt: o.cancelledAt ?? null,
          refundedAt: o.refundedAt ?? null,
          courierName: o.courierName,
          courierTier: o.courierTier,
          awb: o.awbCode ?? o.awbTrackingNumber,
          estDeliveryLabel: o.estDeliveryLabel ?? null,
          cancelAllowed: typeof o.cancelAllowed === "boolean" ? o.cancelAllowed : win.cancelAllowed,
          remainingMinutes: win.remainingMinutes,
          expired: win.expired,
          cancelReason: o.cancelReason ?? null,
          latestEvent: o.latestTrackingEvent ?? null,
          totalIdr: o.totalIdr ?? o.totalPaymentIdr,
          itemCount: o.itemCount,
          secondaryThumb: o.secondaryItemThumb ?? o.items[1]?.image ?? null,
          reviewedCount: o.reviewedProductIds?.length ?? 0,
          primaryItem: o.items[0]
            ? {
                name: o.items[0].productName,
                colorway: o.items[0].colorway ?? "",
                sizeEu: o.items[0].sizeEu,
                image: o.items[0].image ?? FALLBACK_SHOE_IMG,
              }
            : null,
          extraItemCount: Math.max(0, o.items.length - 1),
        };
      })
    : mockFiltered
        .slice((safeMockPage - 1) * ORDERS_PAGE_SIZE, safeMockPage * ORDERS_PAGE_SIZE)
        .map((o) => {
          const paymentStatus =
            o.status === "pending_payment"
              ? "unpaid"
              : o.status === "refunded"
                ? "refunded"
                : o.status === "cancelled"
                  ? "expired"
                  : "paid";
          const win = computeCancelWindowClient(o.status, paymentStatus, o.paymentExpiresAt);
          const meta = deriveMockCourierMeta(o.courierName, o.courierTier, o.status, o.createdAt, o.awb);
          const latestRaw = [...o.timeline].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
          const reviewedCount = reviews.filter((r) => r.orderToken === o.orderToken).length;
          return {
            orderToken: o.orderToken,
            orderCode: o.lookupCode,
            status: o.status,
            paymentStatus,
            paymentLabel: formatPaymentLabel(o.paymentChannel, o.paymentLabel),
            createdAt: o.createdAt,
            deliveredAt: o.deliveredAt ?? null,
            cancelledAt: o.status === "cancelled" ? latestRaw?.at ?? o.createdAt : null,
            refundedAt: o.status === "refunded" ? latestRaw?.at ?? o.createdAt : null,
            courierName: o.courierName,
            courierTier: o.courierTier,
            awb: o.awb,
            estDeliveryLabel: meta.estArrival,
            cancelAllowed: win.cancelAllowed,
            remainingMinutes: win.remainingMinutes,
            expired: win.expired,
            cancelReason: o.status === "cancelled" || o.status === "refunded" ? latestRaw?.detail ?? null : null,
            latestEvent: latestRaw
              ? {
                  title: sanitizeCustomerEventText(latestRaw.label),
                  detail: sanitizeCustomerEventText(latestRaw.detail),
                  at: latestRaw.at,
                }
              : null,
            totalIdr: o.totalIdr,
            itemCount: o.items.reduce((s, it) => s + it.qty, 0),
            secondaryThumb: o.items[1]?.image ?? null,
            reviewedCount,
            primaryItem: o.items[0]
              ? {
                  name: o.items[0].name,
                  colorway: o.items[0].colorway ?? "",
                  sizeEu: o.items[0].sizeEu,
                  image: o.items[0].image,
                }
              : null,
            extraItemCount: Math.max(0, o.items.length - 1),
          };
        });

  const tabCounts = liveMode ? liveTabCounts : mockTabCounts;
  const currentPage = liveMode ? livePagination.page : safeMockPage;
  const totalPages = liveMode ? livePagination.totalPages : mockTotalPages;
  const totalOrders = liveMode ? livePagination.total : mockFiltered.length;
  const showStart = totalOrders === 0 ? 0 : (currentPage - 1) * ORDERS_PAGE_SIZE + 1;
  const showEnd = Math.min(totalOrders, currentPage * ORDERS_PAGE_SIZE);

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      await cancelUnpaidOrder(cancelTarget.token);
      setCancelNotice(`Order ${cancelTarget.code} cancelled. Reserved stock has been released.`);
      setCancelTarget(null);
      if (liveMode) setLiveReloadKey((k) => k + 1);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : "Failed to cancel order.");
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <ProfileDashboardLayout activeTab="orders">
      <div className="space-y-5" data-testid="orders-history-page">
        {/* Header Row */}
        <div className="space-y-1.5">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-[var(--text-muted)]">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <Link to="/settings/profile" className="hover:text-[var(--text-primary)]">
                  My Account
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="text-[var(--text-primary)] font-medium">
                Order History &amp; Tracking
              </li>
            </ol>
          </nav>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                Order History &amp; Tracking
              </h1>
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                Track ongoing shipments, view purchase history, and manage order actions.
              </p>
            </div>
            <div className="flex items-center gap-2 text-[13px] font-mono text-[var(--text-muted)] tabular-nums">
              {liveMode && liveFetching && liveHasLoaded && (
                <span data-testid="orders-updating-indicator" role="status" className="text-[var(--brand-link-aa)] font-sans font-semibold">
                  Updating…
                </span>
              )}
              <span data-testid="orders-total-count">
                {tabCounts.all} order{tabCounts.all === 1 ? "" : "s"} total
              </span>
            </div>
          </div>
        </div>

        {cancelNotice && (
          <div
            role="status"
            data-testid="order-cancelled-banner"
            className="rounded-[var(--radius-lg)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 text-[13px] font-medium text-[var(--status-success-ink)]"
          >
            {cancelNotice}
          </div>
        )}

        {/* Status Filter Pill Tabs with Live Backend Counts */}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter orders by status">
          {TAB_DEFS.map((t) => {
            const count = tabCounts[t.key];
            const active = statusFilters.length === 0 && tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={active}
                data-testid={`order-tab-${t.key}`}
                onClick={() => {
                  setStatusFilters([]);
                  setTab(t.key);
                }}
                className={`h-9 px-3.5 rounded-full text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors tabular-nums ${
                  active
                    ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] border border-transparent"
                    : "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)]"
                }`}
              >
                {t.dotClass && (
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${active ? "bg-[#FFFDF9]" : t.dotClass}`}
                  />
                )}
                <span>
                  {t.label} ({count})
                </span>
              </button>
            );
          })}
        </div>

        {/* House Pattern 1.5 Multi-Select Filters + Search Row */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <CustomerFilterPopover
              label="Filters"
              title="Filter Orders"
              testId="orders-filter-trigger"
              groups={orderFilterGroups}
              selectedByGroup={orderSelectedByGroup}
              onApplyGroups={(next) => {
                const nextStatuses = next.status ?? [];
                const nextPayments = next.paymentMethod ?? [];
                const nextDate = (next.dateRange?.[0] as DateRangeKey | undefined) ?? "all";
                setStatusFilters(nextStatuses);
                if (nextStatuses.length > 0) setTab("all");
                setPaymentFilters(nextPayments);
                setDateRange(nextDate);
                setPage(1);
              }}
              onReset={resetAllOrderFilters}
            />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDebouncedQ(q.trim());
                setPage(1);
              }}
              className="relative w-full sm:w-[345px]"
            >
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                role="searchbox"
                data-testid="orders-shoe-search"
                aria-label="Search by shoe name, brand, or order code"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by shoe name, brand, or order code..."
                className="w-full h-10 pl-9 pr-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              {q && (
                <button
                  type="button"
                  data-testid="orders-clear-search"
                  aria-label="Clear order search"
                  onClick={() => {
                    setQ("");
                    setDebouncedQ("");
                    setPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </form>
          </div>

          <ActiveFilterChips
            chips={orderActiveChips}
            onClearAll={resetAllOrderFilters}
            testId="orders-active-chips"
            clearAllTestId="orders-clear-filters"
          />
        </div>

        {/* Order Card List */}
        {liveMode && !liveHasLoaded ? (
          <TableSkeleton rows={4} />
        ) : pagedOrders.length === 0 ? (
          <SneakerEmptyState
            title={q.trim() ? `No orders found for "${q.trim()}"` : "No orders match filters"}
            description={
              q.trim()
                ? "Try searching another shoe name, brand, or order code, or clear your search filter."
                : "Switch status tabs, adjust the filters, or explore new arrivals."
            }
            action={
              <button
                type="button"
                data-testid="orders-empty-clear-filters"
                onClick={() => {
                  resetAllOrderFilters();
                  setQ("");
                  setDebouncedQ("");
                }}
                className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
              >
                {q.trim() ? "Clear Search" : "Clear filters"}
              </button>
            }
          />
        ) : (
          <div
            className={`space-y-3.5 transition-opacity duration-150 ${
              liveMode && liveFetching ? "opacity-75" : "opacity-100"
            }`}
          >
            {pagedOrders.map((o) => {
              const statusPill = formatStatusPill(o.status);
              const detailPath = `/account/orders/${encodeURIComponent(o.orderCode)}`;
              const isMultiItem = Boolean(o.secondaryThumb);
              const returnEligible =
                o.status === "delivered" && isReturnWindowEligible(o.deliveredAt ?? undefined);
              const hasReview = o.reviewedCount > 0;

              let contextIcon = <MapPin className="w-3.5 h-3.5 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />;
              let contextText = "";
              if (o.status === "shipped") {
                const headline = o.latestEvent?.detail || `In transit via ${o.courierName} ${o.courierTier}`;
                const eta = o.estDeliveryLabel ? ` · Est. Delivery: ${o.estDeliveryLabel}` : "";
                const resi = o.awb ? ` (${o.courierName} ${o.courierTier} · ${o.awb})` : "";
                contextText = `${headline}${eta}${headline.includes(o.awb ?? "___") ? "" : resi}`;
              } else if (o.status === "pending_payment") {
                contextIcon = <Clock className="w-3.5 h-3.5 text-[var(--status-warning-ink)] shrink-0" aria-hidden="true" />;
                contextText = o.expired
                  ? `Payment window expired · ${o.paymentLabel}`
                  : o.remainingMinutes !== null
                    ? `Please complete payment within ${o.remainingMinutes} minute${o.remainingMinutes === 1 ? "" : "s"} via ${o.paymentLabel}`
                    : `Awaiting payment via ${o.paymentLabel}`;
              } else if (o.status === "paid" || o.status === "packing") {
                contextIcon = <Clock className="w-3.5 h-3.5 text-[var(--status-info-ink)] shrink-0" aria-hidden="true" />;
                const eta = o.estDeliveryLabel ? ` · Est. Delivery: ${o.estDeliveryLabel}` : "";
                contextText = `${o.status === "packing" ? "Order packed and awaiting courier pickup" : "Payment verified — preparing for packing"}${eta}`;
              } else if (o.status === "delivered") {
                contextIcon = <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success-ink)] shrink-0" aria-hidden="true" />;
                const dLabel = o.deliveredAt ? formatDateWib(o.deliveredAt) : formatDateWib(o.createdAt);
                contextText = `Delivered on ${dLabel} · Confirmed via ${o.courierName} ${o.courierTier}`;
              } else {
                contextIcon = <XCircle className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />;
                const tStamp = o.refundedAt ?? o.cancelledAt ?? o.createdAt;
                const note = o.cancelReason ?? (o.status === "refunded" ? "Refund completed" : "Order cancelled");
                contextText = `${note} · ${formatDateWib(tStamp)}`;
              }

              return (
                <article
                  key={o.orderToken}
                  data-testid={`order-card-${o.orderCode}`}
                  className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 min-w-0 transition-colors hover:border-[var(--border-strong)]"
                >
                  {/* Thumbnail or 2-Image Collage */}
                  {isMultiItem && o.primaryItem ? (
                    <div
                      data-testid="order-summary-collage"
                      className="relative w-20 h-20 sm:w-24 sm:h-24 shrink-0"
                    >
                      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-[var(--radius-md)] shoe-mat border border-[var(--border-subtle)] overflow-hidden absolute top-0 left-0 flex items-center justify-center">
                        <img
                          src={o.primaryItem.image}
                          alt=""
                          width={56}
                          height={56}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-contain shoe-cutout-img p-1"
                        />
                      </div>
                      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-[var(--radius-md)] shoe-mat ring-2 ring-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden absolute bottom-0 right-0 flex items-center justify-center">
                        <img
                          src={o.secondaryThumb!}
                          alt=""
                          width={56}
                          height={56}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-contain shoe-cutout-img p-1"
                        />
                      </div>
                    </div>
                  ) : (
                    o.primaryItem && (
                      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[var(--radius-lg)] shoe-mat flex items-center justify-center shrink-0 overflow-hidden">
                        <img
                          src={o.primaryItem.image}
                          alt=""
                          width={96}
                          height={96}
                          loading="lazy"
                          decoding="async"
                          data-testid="order-summary-thumb"
                          className="w-20 h-20 sm:w-24 sm:h-24 object-contain shoe-cutout-img p-1.5 shrink-0"
                        />
                      </div>
                    )
                  )}

                  {/* Center Metadata */}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                      <Link
                        to={detailPath}
                        className="font-mono-num font-bold text-[var(--text-primary)] hover:underline whitespace-nowrap"
                      >
                        {o.orderCode}
                      </Link>
                      <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                      <span className="font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(o.createdAt)}
                      </span>
                      <StatusBadge tone={statusPill.tone}>{statusPill.label}</StatusBadge>
                    </div>

                    <p className="text-[13.5px] font-medium text-[var(--text-primary)] truncate">
                      {o.itemCount} item{o.itemCount === 1 ? "" : "s"}
                      {o.primaryItem
                        ? ` · ${o.primaryItem.name} (${o.primaryItem.colorway ? `${o.primaryItem.colorway}, ` : ""}EU ${o.primaryItem.sizeEu})`
                        : ""}
                      {o.extraItemCount > 0 ? ` + ${o.extraItemCount} more` : ""}
                    </p>

                    <p className="text-[12.5px] text-[var(--text-secondary)] flex items-start sm:items-center gap-1.5 min-w-0">
                      {contextIcon}
                      <span className="truncate">{contextText}</span>
                    </p>
                  </div>

                  {/* Right Total & State-Aware Actions */}
                  <div className="flex flex-col sm:items-end justify-between gap-2.5 shrink-0 pt-3 sm:pt-0 border-t border-[var(--border-subtle)] sm:border-t-0">
                    <span className="font-mono-num text-[15px] font-bold text-[var(--text-primary)] tabular-nums">
                      {formatIdr(o.totalIdr)}
                    </span>

                    <div className="flex flex-wrap sm:justify-end items-center gap-2">
                      {(o.status === "shipped" || o.status === "paid" || o.status === "packing") && (
                        <>
                          <Link
                            to={detailPath}
                            data-testid={`track-order-btn-${o.orderCode}`}
                            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center whitespace-nowrap"
                          >
                            Track Order
                          </Link>
                          <Link
                            to={detailPath}
                            data-testid={`view-details-btn-${o.orderCode}`}
                            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center whitespace-nowrap"
                          >
                            View Details
                          </Link>
                        </>
                      )}

                      {o.status === "pending_payment" && (
                        <div className="flex flex-col sm:items-end gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {o.cancelAllowed && (
                              <Link
                                to={`/pay/${o.orderToken}`}
                                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center whitespace-nowrap"
                              >
                                Pay Now
                              </Link>
                            )}
                            <button
                              type="button"
                              disabled={!o.cancelAllowed}
                              data-testid={`cancel-order-btn-${o.orderCode}`}
                              onClick={() => {
                                setCancelError(null);
                                setCancelTarget({ token: o.orderToken, code: o.orderCode });
                              }}
                              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                            >
                              {o.expired ? "Window Expired" : "Cancel Order"}
                            </button>
                          </div>
                          <Link
                            to={detailPath}
                            data-testid={`view-details-btn-${o.orderCode}`}
                            className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline whitespace-nowrap"
                          >
                            View Details
                          </Link>
                        </div>
                      )}

                      {o.status === "delivered" && (
                        <>
                          {returnEligible || hasReview ? (
                            <Link
                              to={`/account/support/new?orderCode=${encodeURIComponent(o.orderCode)}`}
                              data-testid={`need-help-btn-${o.orderCode}`}
                              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center whitespace-nowrap"
                            >
                              Need Help / Exchange
                            </Link>
                          ) : (
                            <Link
                              to={`${detailPath}?action=review`}
                              data-testid={`write-review-btn-${o.orderCode}`}
                              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center whitespace-nowrap"
                            >
                              Write Review
                            </Link>
                          )}
                          <Link
                            to={detailPath}
                            data-testid={`view-details-btn-${o.orderCode}`}
                            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center whitespace-nowrap"
                          >
                            View Details
                          </Link>
                        </>
                      )}

                      {(o.status === "cancelled" || o.status === "refunded") && (
                        <Link
                          to={detailPath}
                          data-testid={`view-details-btn-${o.orderCode}`}
                          className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center whitespace-nowrap"
                        >
                          View Details
                        </Link>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

            {/* Bottom Pagination Bar */}
            {totalPages > 1 && (
              <nav
                aria-label="Order history pagination"
                data-testid="orders-pagination"
                className="flex flex-wrap items-center justify-between gap-3 pt-2"
              >
                <span className="text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                  Page {currentPage} of {totalPages} (Showing {showStart}–{showEnd} of {totalOrders} orders)
                </span>
                <div className="inline-flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Previous
                  </button>
                  {buildPageList(currentPage, totalPages).map((item, idx) =>
                    item === "ellipsis" ? (
                      <span key={`el-${idx}`} className="px-1.5 text-[12.5px] text-[var(--text-muted)]" aria-hidden="true">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setPage(item)}
                        aria-current={item === currentPage ? "page" : undefined}
                        className={`w-9 h-9 rounded-full text-[12.5px] font-mono-num font-semibold cursor-pointer ${
                          item === currentPage
                            ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        {item}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </nav>
            )}
          </div>
        )}
      </div>

      <CancelConfirmDialog
        open={Boolean(cancelTarget)}
        orderCode={cancelTarget?.code ?? ""}
        busy={cancelBusy}
        error={cancelError}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancel()}
      />
    </ProfileDashboardLayout>
  );
}

// =====================================================================
// PAGE 2 — /account/orders/:orderCode (& /orders/:orderToken)
// =====================================================================
export function OrderDetailPage() {
  const { orderToken, orderCode } = useParams();
  const orderRef = (orderCode ?? orderToken ?? "").trim();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navJustCancelled = Boolean((location.state as { justCancelled?: boolean } | null)?.justCancelled);
  const {
    liveMode,
    orders,
    user,
    reviews,
    returnRequests,
    cancelUnpaidOrder,
    addReview,
    addReturnRequest,
  } = useCustomer();

  const [liveDetail, setLiveDetail] = useState<LiveOrderDetail | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);
  const [cancelledNotice, setCancelledNotice] = useState(navJustCancelled);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"orderCode" | "awb" | null>(null);

  const mockOrder = useMemo(
    () =>
      orders.find(
        (o) =>
          o.orderToken === orderRef ||
          o.lookupCode.toUpperCase() === orderRef.toUpperCase()
      ),
    [orders, orderRef]
  );

  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnType, setReturnType] = useState<"size_exchange" | "refund">("size_exchange");
  const [requestedSizeEu, setRequestedSizeEu] = useState(43);
  const [returnReason, setReturnReason] = useState("");
  const [returnError, setReturnError] = useState<string | null>(null);

  const loadLiveOrder = () => {
    if (!liveMode || !orderRef) return;
    setLiveLoading(true);
    customerLiveApi
      .getOrderDetail(orderRef)
      .then((d) => setLiveDetail(d))
      .catch(() => setLiveDetail(null))
      .finally(() => setLiveLoading(false));
  };

  useEffect(() => {
    loadLiveOrder();
  }, [liveMode, orderRef]);

  useEffect(() => {
    if (searchParams.get("action") === "review" && !reviewModalOpen) {
      const targetStatus = liveMode ? liveDetail?.status : mockOrder?.status;
      if (targetStatus === "delivered") {
        setReviewModalOpen(true);
      }
    }
  }, [searchParams, liveMode, liveDetail?.status, mockOrder?.status, reviewModalOpen]);

  const copyText = async (value: string, key: "orderCode" | "awb") => {
    try {
      await navigator.clipboard?.writeText(value);
    } catch {
      // Clipboard API may be blocked in insecure contexts
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const order = useMemo(() => {
    if (liveMode) {
      if (!liveDetail) return null;
      const win = computeCancelWindowClient(
        liveDetail.status,
        liveDetail.paymentStatus,
        liveDetail.paymentExpiresAt
      );
      const stepTimestamps: LiveOrderStepTimestamps = liveDetail.stepTimestamps ?? {
        pending_payment: liveDetail.createdAt,
        awaiting_packing: liveDetail.paidAt,
        packing: null,
        shipping: null,
        delivered: liveDetail.deliveredAt,
        cancelled: liveDetail.cancelledAt ?? null,
        refunded: liveDetail.refundedAt ?? null,
      };
      const sortedTimeline = [...liveDetail.timeline]
        .map((ev) => ({
          title: sanitizeCustomerEventText(ev.title ?? ev.label),
          detail: sanitizeCustomerEventText(ev.detail),
          at: ev.at,
        }))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

      return {
        orderId: liveDetail.orderId,
        orderToken: liveDetail.orderToken,
        lookupCode: liveDetail.lookupCode,
        status: liveDetail.status,
        paymentStatus: liveDetail.paymentStatus,
        paymentLabel: formatPaymentLabel(liveDetail.paymentChannel, liveDetail.paymentLabel),
        paymentExpiresAt: liveDetail.paymentExpiresAt,
        createdAt: liveDetail.createdAt,
        deliveredAt: liveDetail.deliveredAt ?? undefined,
        courierName: liveDetail.courier.name,
        courierTier: liveDetail.courier.tier,
        awb: liveDetail.courier.awbCode ?? liveDetail.courier.awbTrackingNumber,
        trackingUrl: liveDetail.courier.trackingUrl ?? null,
        estArrival: liveDetail.courier.estArrival ?? null,
        subtotalIdr: liveDetail.pricing.merchandiseSubtotalIdr,
        discountIdr: liveDetail.pricing.discountAmountIdr,
        couponCode: liveDetail.pricing.couponCode,
        shippingFeeIdr: liveDetail.pricing.shippingFeeIdr,
        serviceChargeIdr: liveDetail.pricing.serviceChargeAmountIdr,
        taxIdr: liveDetail.pricing.taxAmountIdr,
        totalIdr: liveDetail.pricing.totalPaymentIdr,
        shippingProvince: liveDetail.shippingProvince,
        shippingCoordinates: liveDetail.shippingCoordinates,
        shippingAddress: liveDetail.shippingAddress,
        orderNotes: liveDetail.customerNotes ?? liveDetail.orderNotes ?? null,
        cancelAllowed:
          typeof liveDetail.cancelAllowed === "boolean" ? liveDetail.cancelAllowed : win.cancelAllowed,
        cancelReasonDisabled: liveDetail.cancelReasonDisabled ?? win.reasonDisabled,
        stepTimestamps,
        timeline: sortedTimeline,
        items: liveDetail.items.map((it) => ({
          id: it.id,
          productId: it.productId,
          variantId: it.variantId,
          name: it.productName,
          colorway: it.colorway ?? "",
          sizeEu: it.sizeEu,
          qty: it.quantity,
          unitPriceIdr: it.unitPriceIdr,
          itemNote: it.itemNote ?? "",
          image: it.image ?? FALLBACK_SHOE_IMG,
          productPath: it.productPath ?? null,
        })),
        itemCount: liveDetail.items.reduce((s, it) => s + it.quantity, 0),
        reviewedCount: liveDetail.reviewedProductIds?.length ?? 0,
      };
    }

    if (!mockOrder) return null;
    const paymentStatus =
      mockOrder.status === "pending_payment"
        ? "unpaid"
        : mockOrder.status === "refunded"
          ? "refunded"
          : mockOrder.status === "cancelled"
            ? "expired"
            : "paid";
    const win = computeCancelWindowClient(mockOrder.status, paymentStatus, mockOrder.paymentExpiresAt);
    const meta = deriveMockCourierMeta(
      mockOrder.courierName,
      mockOrder.courierTier,
      mockOrder.status,
      mockOrder.createdAt,
      mockOrder.awb
    );
    const stepTimestamps = buildMockStepTimestamps(
      mockOrder.status,
      mockOrder.createdAt,
      mockOrder.deliveredAt,
      mockOrder.timeline
    );
    const sortedTimeline = [...mockOrder.timeline]
      .filter((t) => t.done)
      .map((ev) => ({
        title: sanitizeCustomerEventText(ev.label),
        detail: sanitizeCustomerEventText(ev.detail),
        at: ev.at,
      }))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

    return {
      orderId: mockOrder.orderToken,
      orderToken: mockOrder.orderToken,
      lookupCode: mockOrder.lookupCode,
      status: mockOrder.status,
      paymentStatus,
      paymentLabel: formatPaymentLabel(mockOrder.paymentChannel, mockOrder.paymentLabel),
      paymentExpiresAt: mockOrder.paymentExpiresAt ?? null,
      createdAt: mockOrder.createdAt,
      deliveredAt: mockOrder.deliveredAt,
      courierName: mockOrder.courierName,
      courierTier: mockOrder.courierTier,
      awb: mockOrder.awb,
      trackingUrl: meta.trackingUrl,
      estArrival: meta.estArrival,
      subtotalIdr: mockOrder.subtotalIdr,
      discountIdr: mockOrder.discountIdr,
      couponCode: mockOrder.couponCode,
      shippingFeeIdr: mockOrder.shippingFeeIdr,
      serviceChargeIdr: mockOrder.serviceChargeIdr,
      taxIdr: mockOrder.taxIdr,
      totalIdr: mockOrder.totalIdr,
      shippingProvince: mockOrder.shippingAddress?.province ?? "DKI Jakarta",
      shippingCoordinates: mockOrder.shippingCoordinates ?? null,
      shippingAddress: mockOrder.shippingAddress ?? null,
      orderNotes: mockOrder.orderNotes ?? null,
      cancelAllowed: win.cancelAllowed,
      cancelReasonDisabled: win.reasonDisabled,
      stepTimestamps,
      timeline: sortedTimeline,
      items: mockOrder.items.map((it, idx) => ({
        id: `${mockOrder.orderToken}-${idx}`,
        productId: it.productId,
        variantId: it.variantId ?? "",
        name: it.name,
        colorway: it.colorway ?? "",
        sizeEu: it.sizeEu,
        qty: it.qty,
        unitPriceIdr: it.unitPriceIdr,
        itemNote: it.itemNote ?? "",
        image: it.image,
        productPath: null as string | null,
      })),
      itemCount: mockOrder.items.reduce((s, it) => s + it.qty, 0),
      reviewedCount: reviews.filter((r) => r.orderToken === mockOrder.orderToken).length,
    };
  }, [liveMode, liveDetail, mockOrder, reviews]);

  if (liveMode && liveLoading) {
    return (
      <ProfileDashboardLayout activeTab="orders">
        <div className="h-[420px] rounded-[var(--radius-xl)] skeleton-pulse" />
      </ProfileDashboardLayout>
    );
  }

  if (!order) {
    return (
      <ProfileDashboardLayout activeTab="orders">
        <SneakerEmptyState
          title="Order not found"
          description="We could not find that order in your account. Orders are strictly protected by ownership checks."
          action={
            <Link
              to="/account/orders"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Back to Order History
            </Link>
          }
        />
      </ProfileDashboardLayout>
    );
  }

  const statusPill = formatStatusPill(order.status);
  const paymentPill = formatPaymentStatusPill(order.paymentStatus);
  const existingReviewObj = reviews.find((r) => r.orderToken === order.orderToken);
  const existingReview = order.reviewedCount > 0 || Boolean(existingReviewObj);
  const existingReturn =
    liveMode && liveDetail?.returns[0]
      ? { requestCode: liveDetail.returns[0].requestCode }
      : returnRequests.find((r) => r.orderToken === order.orderToken);
  const returnEligible = isReturnWindowEligible(order.deliveredAt);
  const supportLink = `/account/support/new?orderCode=${encodeURIComponent(order.lookupCode)}`;

  const handleDownloadInvoice = async () => {
    setInvoiceBusy(true);
    setInvoiceError(null);
    try {
      if (liveMode) {
        await customerLiveApi.downloadOrderInvoice(order.lookupCode);
      } else {
        downloadMockInvoiceHtml(order);
      }
    } catch (err) {
      setInvoiceError(err instanceof Error ? err.message : "Failed to download invoice.");
    } finally {
      setInvoiceBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    setCancelBusy(true);
    setCancelError(null);
    try {
      await cancelUnpaidOrder(order.orderToken);
      setCancelledNotice(true);
      setCancelDialogOpen(false);
      if (liveMode) loadLiveOrder();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : "Failed to cancel order.");
    } finally {
      setCancelBusy(false);
    }
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode && liveDetail) {
      try {
        const res = await customerLiveApi.createReview({
          orderId: liveDetail.orderId,
          productId: liveDetail.items[0]!.productId,
          rating,
          comment: reviewComment.trim(),
        });
        addReview({
          id: res.id,
          productId: res.productId,
          orderToken: liveDetail.orderToken,
          author: user?.fullName ?? "Verified Buyer",
          city: liveDetail.shippingProvince,
          rating: res.rating,
          dateIso: res.createdAt,
          verified: true,
          sizeBought: `EU ${liveDetail.items[0]!.sizeEu}`,
          comment: res.comment,
        });
        setReviewError(null);
        setReviewModalOpen(false);
        loadLiveOrder();
      } catch (err) {
        setReviewError(err instanceof Error ? err.message : "Failed to submit review.");
      }
      return;
    }
    if (!mockOrder) return;
    const res = createVerifiedReviewMock({
      order: mockOrder,
      productId: mockOrder.items[0]!.productId,
      rating,
      comment: reviewComment,
      authorName: user?.fullName ?? "Verified Buyer",
      city: mockOrder.shippingAddress?.city ?? "Jakarta Selatan",
    });
    if (!res.ok) {
      setReviewError(res.error);
      return;
    }
    addReview(res.review);
    setReviewError(null);
    setReviewModalOpen(false);
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode && liveDetail) {
      try {
        const item = liveDetail.items[0]!;
        const res = await customerLiveApi.createReturn({
          orderId: liveDetail.orderId,
          orderItemId: item.id,
          requestType: returnType,
          requestedVariantId: returnType === "size_exchange" ? item.variantId : undefined,
          reason: returnReason.trim(),
        });
        addReturnRequest({
          id: res.id,
          requestCode: res.requestCode,
          orderToken: liveDetail.orderToken,
          orderLookupCode: liveDetail.lookupCode,
          requestType: res.requestType,
          requestedSizeEu: returnType === "size_exchange" ? requestedSizeEu : undefined,
          reason: returnReason.trim(),
          status: "submitted",
          createdAt: res.createdAt,
        });
        setReturnError(null);
        setReturnModalOpen(false);
        loadLiveOrder();
      } catch (err) {
        setReturnError(err instanceof Error ? err.message : "Failed to submit return request.");
      }
      return;
    }
    if (!mockOrder) return;
    const res = createReturnRequestMock({
      order: mockOrder,
      requestType: returnType,
      requestedSizeEu: returnType === "size_exchange" ? requestedSizeEu : undefined,
      reason: returnReason,
    });
    if (!res.ok) {
      setReturnError(res.error);
      return;
    }
    addReturnRequest(res.request);
    setReturnError(null);
    setReturnModalOpen(false);
  };

  return (
    <ProfileDashboardLayout activeTab="orders">
      <div className="space-y-5" data-testid="order-detail-page">
        {/* Header */}
        <div className="space-y-1.5">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-[var(--text-muted)]">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <Link to="/settings/profile" className="hover:text-[var(--text-primary)]">
                  My Account
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link to="/account/orders" className="hover:text-[var(--text-primary)]">
                  Order History &amp; Tracking
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="font-mono text-[var(--text-primary)] font-medium">
                Order {order.lookupCode}
              </li>
            </ol>
          </nav>

          <div className="flex flex-wrap items-start justify-between gap-3 pt-1">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[26px] sm:text-[32px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                  Order Details: <span className="font-mono-num">{order.lookupCode}</span>
                </h1>
                <StatusBadge tone={statusPill.tone}>{statusPill.detailLabel}</StatusBadge>
                {paymentPill.label !== statusPill.detailLabel && (
                  <StatusBadge tone={paymentPill.tone}>{paymentPill.label}</StatusBadge>
                )}
              </div>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Placed on{" "}
                <span className="font-mono">{formatDateWib(order.createdAt, true)}</span>
                {order.awb
                  ? order.status === "shipped"
                    ? ` · In Transit via ${order.courierName} ${order.courierTier} (${order.awb})`
                    : order.status === "delivered"
                      ? ` · Delivered via ${order.courierName} ${order.courierTier} (${order.awb})`
                      : ` · ${order.courierName} ${order.courierTier} (${order.awb})`
                  : ""}
              </p>
            </div>

            <Link
              to="/account/orders"
              className="no-print h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back to Order History
            </Link>
          </div>
        </div>

        {cancelledNotice && (
          <div
            role="status"
            data-testid="order-cancelled-banner"
            className="rounded-[var(--radius-lg)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 text-[13px] font-medium text-[var(--status-success-ink)]"
          >
            Order cancelled. Reserved stock has been released.
          </div>
        )}
        {invoiceError && <ValidationSummary errors={[invoiceError]} />}

        {/* Main 2-Column Layout (~65% Left / ~35% Right) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Column */}
          <div className="xl:col-span-8 space-y-5 min-w-0">
            {/* Order Progress */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-[17px] font-bold text-[var(--text-primary)]">
                  Order Progress
                </h2>
                {order.estArrival && (
                  <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                    Estimated Delivery:{" "}
                    <span className="font-mono text-[var(--text-primary)]">{order.estArrival}</span>
                  </span>
                )}
              </div>

              <OrderProgressStepper
                status={order.status}
                stepTimestamps={order.stepTimestamps}
                estArrival={order.estArrival}
              />
            </section>

            {/* Tracking Timeline (Newest First) */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-[17px] font-bold text-[var(--text-primary)]">
                  Tracking Timeline
                </h2>
                <span className="text-[12.5px] font-mono text-[var(--text-muted)]">
                  {order.courierName} {order.courierTier}
                  {order.awb ? ` · ${order.awb}` : ""}
                </span>
              </div>

              <ol
                data-testid="order-tracking-timeline"
                className="relative ml-2 border-l-2 border-[var(--border-subtle)] pl-6 space-y-5"
              >
                {order.timeline.map((step, idx) => {
                  const isLatest = idx === 0;
                  return (
                    <li key={`${step.at}-${idx}`} className="relative">
                      <span
                        aria-hidden="true"
                        className={`absolute -left-[31px] top-1 w-3 h-3 rounded-full ring-4 ring-[var(--bg-elevated)] ${
                          isLatest
                            ? order.status === "delivered"
                              ? "bg-[var(--status-success-ink)]"
                              : order.status === "cancelled" || order.status === "refunded"
                                ? "bg-[var(--text-muted)]"
                                : "bg-[#D97706] shadow-[0_0_0_3px_rgba(217,119,6,0.25)]"
                            : "bg-[var(--border-strong)]"
                        }`}
                      />
                      <div className="space-y-0.5">
                        <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                          <span className="font-mono text-[12.5px]">{formatDateWib(step.at, true)}</span>
                          <span className="mx-1.5 text-[var(--text-muted)]">—</span>
                          <span>{step.title}</span>
                        </p>
                        <p className="text-[13px] text-[var(--text-secondary)]">{step.detail}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>

            {/* Items Ordered + Financial Breakdown */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-5">
              <h2 className="font-display text-[17px] font-bold text-[var(--text-primary)]">
                Items Ordered ({order.itemCount})
              </h2>

              <div className="divide-y divide-[var(--border-subtle)]">
                {order.items.map((it) => (
                  <div key={it.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[var(--radius-lg)] shoe-mat flex items-center justify-center shrink-0 overflow-hidden">
                      <img
                        src={it.image}
                        alt=""
                        width={96}
                        height={96}
                        loading="lazy"
                        decoding="async"
                        data-testid="order-detail-item-thumb"
                        className="w-20 h-20 sm:w-24 sm:h-24 object-contain shoe-cutout-img p-1.5 shrink-0"
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-0.5">
                      {it.productPath ? (
                        <Link
                          to={it.productPath}
                          className="text-[14px] font-semibold text-[var(--text-primary)] hover:underline line-clamp-2"
                        >
                          {it.name}
                        </Link>
                      ) : (
                        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {it.name}
                        </p>
                      )}
                      <p className="text-[12.5px] text-[var(--text-secondary)]" data-testid="order-detail-item-variant">
                        {it.colorway ? `${it.colorway} · ` : ""}EU {it.sizeEu} · Qty {it.qty}
                      </p>
                      <p className="font-mono-num text-[14px] font-bold text-[var(--text-primary)] tabular-nums pt-0.5">
                        {formatIdr(it.unitPriceIdr)}
                      </p>
                      {it.itemNote && (
                        <p
                          data-testid="order-detail-item-note"
                          className="text-[12px] text-[var(--text-muted)] italic"
                        >
                          Note: {it.itemNote}
                        </p>
                      )}
                    </div>
                    <div className="no-print flex flex-wrap sm:flex-col sm:items-end gap-2 shrink-0">
                      <Link
                        to={supportLink}
                        className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                        Need Help / Exchange
                      </Link>
                      <button
                        type="button"
                        disabled={invoiceBusy}
                        data-testid="download-invoice-btn"
                        onClick={() => void handleDownloadInvoice()}
                        className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        {invoiceBusy ? "Preparing..." : "Download Invoice"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Financial Breakdown Footer */}
              <dl className="pt-4 border-t border-[var(--border-subtle)] space-y-2 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Subtotal</dt>
                  <dd className="font-mono-num text-[var(--text-primary)] tabular-nums">
                    {formatIdr(order.subtotalIdr)}
                  </dd>
                </div>
                {order.discountIdr > 0 && (
                  <div className="flex items-center justify-between gap-2 text-[var(--status-success-ink)]">
                    <dt>Coupon Discount{order.couponCode ? ` (${order.couponCode})` : ""}</dt>
                    <dd className="font-mono-num tabular-nums">-{formatIdr(order.discountIdr)}</dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">
                    Shipping ({order.courierName} {order.courierTier})
                  </dt>
                  <dd className="font-mono-num text-[var(--text-primary)] tabular-nums">
                    {formatIdr(order.shippingFeeIdr)}
                  </dd>
                </div>
                {order.serviceChargeIdr > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">Service Charge</dt>
                    <dd className="font-mono-num text-[var(--text-primary)] tabular-nums">
                      {formatIdr(order.serviceChargeIdr)}
                    </dd>
                  </div>
                )}
                {order.taxIdr > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">Tax (PPN)</dt>
                    <dd className="font-mono-num text-[var(--text-primary)] tabular-nums">
                      {formatIdr(order.taxIdr)}
                    </dd>
                  </div>
                )}
                <div className="flex items-start justify-between gap-2 pt-3 border-t border-[var(--border-strong)]">
                  <dt className="text-[15px] font-bold text-[var(--text-primary)]">
                    Total {order.paymentStatus === "unpaid" ? "Due" : "Paid"}
                    <span className="block text-[12px] font-normal text-[var(--text-muted)]">
                      {order.paymentStatus === "paid" ? "Paid via" : "Payment via"} {order.paymentLabel}
                    </span>
                  </dt>
                  <dd className="font-mono-num text-[16px] font-bold text-[var(--text-primary)] tabular-nums">
                    {formatIdr(order.totalIdr)}
                  </dd>
                </div>
              </dl>

              {order.status === "delivered" && (
                <div className="no-print pt-3 border-t border-[var(--border-subtle)] flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={existingReview}
                    onClick={() => setReviewModalOpen(true)}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Star className="w-3.5 h-3.5" aria-hidden="true" />
                    {existingReview
                      ? existingReviewObj
                        ? `${existingReviewObj.rating}-Star Review Posted`
                        : "Verified Review Posted"
                      : "Write Verified Review"}
                  </button>
                  <button
                    type="button"
                    disabled={!returnEligible || Boolean(existingReturn)}
                    onClick={() => setReturnModalOpen(true)}
                    className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    {existingReturn
                      ? `Return ${existingReturn.requestCode} Submitted`
                      : "Request 7-Day Return / Exchange"}
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* Right Column — 4 Stacked Cards */}
          <aside className="xl:col-span-4 space-y-5 min-w-0">
            {/* 1. Order Summary */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3.5">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Order Summary
              </h2>
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Order Code</dt>
                  <dd className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {order.lookupCode}
                    </span>
                    <button
                      type="button"
                      data-testid="copy-order-code-btn"
                      aria-label={copiedKey === "orderCode" ? "Order code copied" : "Copy order code"}
                      onClick={() => void copyText(order.lookupCode, "orderCode")}
                      className="inline-flex items-center gap-1 h-7 px-1.5 rounded-[var(--radius-sm)] border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                    >
                      {copiedKey === "orderCode" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--status-success-ink)]" aria-hidden="true" />
                          <span className="text-[11px] font-semibold text-[var(--status-success-ink)]">
                            Copied
                          </span>
                        </>
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Status</dt>
                  <dd>
                    <StatusBadge tone={statusPill.tone}>{statusPill.detailLabel}</StatusBadge>
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-2">
                  <dt className="text-[var(--text-muted)] shrink-0">Payment Method</dt>
                  <dd className="font-semibold text-[var(--text-primary)] text-right">
                    {order.paymentLabel}
                    <span className="block text-[11.5px] font-normal text-[var(--text-muted)]">
                      ({paymentPill.label})
                    </span>
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)] shrink-0">Date</dt>
                  <dd className="font-mono text-[12px] text-[var(--text-primary)] text-right whitespace-nowrap">
                    {formatDateWib(order.createdAt, true)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <dt className="text-[var(--text-muted)]">Total Amount</dt>
                  <dd className="font-mono-num text-[14.5px] font-bold text-[var(--text-primary)] tabular-nums">
                    {formatIdr(order.totalIdr)}
                  </dd>
                </div>
              </dl>
            </section>

            {/* 2. Shipping Address */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2.5">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Shipping Address
              </h2>
              {order.shippingAddress ? (
                <div className="text-[13px] space-y-1 text-[var(--text-secondary)]">
                  {order.shippingAddress.name && (
                    <p className="font-semibold text-[var(--text-primary)]">
                      {order.shippingAddress.name}
                    </p>
                  )}
                  {order.shippingAddress.phone && (
                    <p className="font-mono text-[12.5px]">{order.shippingAddress.phone}</p>
                  )}
                  {order.shippingAddress.address && <p>{order.shippingAddress.address}</p>}
                  <p>
                    {[
                      order.shippingAddress.district,
                      order.shippingAddress.city,
                      order.shippingAddress.province ?? order.shippingProvince,
                      order.shippingAddress.postalCode,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                </div>
              ) : (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Delivery destination: {order.shippingProvince}
                </p>
              )}
              {order.shippingCoordinates && (
                <p className="pt-2 border-t border-[var(--border-subtle)] text-[12px] text-[var(--text-muted)]">
                  Pinpoint:{" "}
                  <span data-testid="order-shipping-coords" className="font-mono-num text-[var(--text-secondary)]">
                    {order.shippingCoordinates.lat.toFixed(4)}, {order.shippingCoordinates.lng.toFixed(4)}
                  </span>
                </p>
              )}
            </section>

            {/* 3. Courier Information */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3.5">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Courier Information
              </h2>
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Courier</dt>
                  <dd className="font-semibold text-[var(--text-primary)] text-right inline-flex items-center gap-2 min-w-0">
                    <CourierLogo code={order.courierName} name={order.courierName} size="sm" />
                    <span className="truncate">{order.courierName} {order.courierTier}</span>
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Tracking Code</dt>
                  <dd className="flex items-center gap-1.5">
                    {order.awb ? (
                      <>
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          {order.awb}
                        </span>
                        <button
                          type="button"
                          data-testid="copy-awb-btn"
                          aria-label={copiedKey === "awb" ? "Tracking code copied" : "Copy tracking code"}
                          onClick={() => void copyText(order.awb!, "awb")}
                          className="inline-flex items-center gap-1 h-7 px-1.5 rounded-[var(--radius-sm)] border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                        >
                          {copiedKey === "awb" ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[var(--status-success-ink)]" aria-hidden="true" />
                              <span className="text-[11px] font-semibold text-[var(--status-success-ink)]">
                                Copied
                              </span>
                            </>
                          ) : (
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </>
                    ) : (
                      <span className="text-[var(--text-muted)] font-medium">Pending AWB</span>
                    )}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Est. Arrival</dt>
                  <dd className="font-semibold text-[var(--text-primary)] text-right">
                    {order.estArrival ??
                      (order.status === "delivered" && order.deliveredAt
                        ? formatDateWib(order.deliveredAt)
                        : "—")}
                  </dd>
                </div>
              </dl>

              {order.awb && order.trackingUrl ? (
                <a
                  href={order.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="track-courier-site-link"
                  className="no-print w-full h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>Track on Courier Site</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  data-testid="track-courier-site-link"
                  className="no-print w-full h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-muted)] inline-flex items-center justify-center gap-1.5 opacity-60 cursor-not-allowed"
                >
                  <span>Track on Courier Site</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </section>

            {/* 4. Help & Actions */}
            <section className="no-print rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Help &amp; Actions
              </h2>

              <Link
                to={supportLink}
                data-testid="submit-order-ticket-btn"
                className="w-full h-10 px-2.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center justify-center text-center whitespace-nowrap transition-colors"
              >
                Submit Support Ticket for This Order
              </Link>

              {order.cancelAllowed ? (
                <div className="space-y-2 pt-1">
                  <Link
                    to={`/pay/${order.orderToken}`}
                    className="w-full h-10 px-4 rounded-[var(--radius-md)] border border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)] hover:bg-[var(--brand-soft)] text-[13px] font-semibold inline-flex items-center justify-center"
                  >
                    Pay Now
                  </Link>
                  <button
                    type="button"
                    data-testid="detail-cancel-order-btn"
                    onClick={() => {
                      setCancelError(null);
                      setCancelDialogOpen(true);
                    }}
                    className="w-full h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--status-danger-ink)] cursor-pointer"
                  >
                    Cancel Order
                  </button>
                </div>
              ) : (
                <p
                  data-testid="cancel-disabled-note"
                  className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]"
                >
                  {order.cancelReasonDisabled}
                </p>
              )}
            </section>
          </aside>
        </div>

        <CancelConfirmDialog
          open={cancelDialogOpen}
          orderCode={order.lookupCode}
          busy={cancelBusy}
          error={cancelError}
          onClose={() => setCancelDialogOpen(false)}
          onConfirm={() => void handleConfirmCancel()}
        />

        {/* Verified Review Modal (FR-12) */}
        <AnimatePresence>
          {reviewModalOpen && (
            <>
              <motion.div
                key="rev-bg"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setReviewModalOpen(false)}
                className="fixed inset-0 z-50 bg-[#15110F]/45"
              />
              <motion.div
                key="rev-dlg"
                role="dialog"
                aria-modal="true"
                aria-label="Write verified review"
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
                style={{ boxShadow: "var(--shadow-modal)" }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-[18px] font-bold">Write Verified Review</h3>
                  <button
                    type="button"
                    onClick={() => setReviewModalOpen(false)}
                    aria-label="Close review modal"
                    className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={submitReview} className="space-y-4">
                  {reviewError && <ValidationSummary errors={[reviewError]} />}
                  <div className="flex items-center gap-1.5" role="group" aria-label="Star rating">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRating(n)}
                        aria-label={`${n} stars`}
                        aria-pressed={n <= rating}
                        className="p-1 cursor-pointer"
                      >
                        <Star className="w-6 h-6 text-[#C98212]" fill={n <= rating ? "#C98212" : "none"} />
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={4}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share fit, comfort, and box condition..."
                    className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                  />
                  <button
                    type="submit"
                    className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                  >
                    Submit Review
                  </button>
                </form>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* 7-Day Return / Size Exchange Modal (FR-13) */}
        <AnimatePresence>
          {returnModalOpen && (
            <>
              <motion.div
                key="ret-bg"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setReturnModalOpen(false)}
                className="fixed inset-0 z-50 bg-[#15110F]/45"
              />
              <motion.div
                key="ret-dlg"
                role="dialog"
                aria-modal="true"
                aria-label="Request return or size exchange"
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
                style={{ boxShadow: "var(--shadow-modal)" }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-[18px] font-bold">7-Day Return / Exchange</h3>
                  <button
                    type="button"
                    onClick={() => setReturnModalOpen(false)}
                    aria-label="Close return modal"
                    className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={submitReturn} className="space-y-4">
                  {returnError && <ValidationSummary errors={[returnError]} />}
                  <div className="grid grid-cols-2 gap-2">
                    {(["size_exchange", "refund"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setReturnType(t)}
                        aria-pressed={returnType === t}
                        className={`h-9 rounded-[var(--radius-md)] border text-[13px] font-medium cursor-pointer ${
                          returnType === t
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        }`}
                      >
                        {t === "size_exchange" ? "Size Exchange" : "Refund"}
                      </button>
                    ))}
                  </div>
                  {returnType === "size_exchange" && (
                    <label className="block text-[13px]">
                      <span className="font-medium block mb-1">Requested EU Size</span>
                      <select
                        value={requestedSizeEu}
                        onChange={(e) => setRequestedSizeEu(Number(e.target.value))}
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      >
                        {[38, 39, 40, 41, 42, 43, 44].map((s) => (
                          <option key={s} value={s}>
                            EU {s}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <textarea
                    rows={3}
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Describe why you are requesting a return or size exchange (min 10 chars)..."
                    className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                  />
                  <button
                    type="submit"
                    className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                  >
                    Submit Request
                  </button>
                </form>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </div>
    </ProfileDashboardLayout>
  );
}
