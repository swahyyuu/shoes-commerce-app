import { formatOrderStatusLabel } from "@aus/shared/contracts/common";
import { CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, Printer, RotateCcw, Star, StickyNote, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  StatusBadge,
  TableSkeleton,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { ProfileDashboardLayout } from "../components/ProfileDashboardLayout";
import { useCustomer } from "../context/CustomerContext";
import {
  createReturnRequestMock,
  createVerifiedReviewMock,
  isReturnWindowEligible,
} from "../services/customerApi";
import {
  customerLiveApi,
  type LiveOrderDetail,
  type LiveOrderSummary,
  type LiveOrdersPagination,
} from "../services/liveClient";

const ORDERS_PAGE_SIZE = 4;

const TERMINAL_OR_DELIVERED_STATUSES = new Set([
  "delivered",
  "completed",
  "cancelled",
  "returned",
  "refunded",
  "exchanged",
]);

function getPaymentWindowState(paymentExpiresAt?: string | null) {
  if (!paymentExpiresAt) return { canCancel: true, expired: false, remainingLabel: null };
  const msLeft = Date.parse(paymentExpiresAt) - Date.now();
  if (!Number.isFinite(msLeft)) return { canCancel: true, expired: false, remainingLabel: null };
  if (msLeft <= 0) return { canCancel: false, expired: true, remainingLabel: "Expired" };
  const mins = Math.ceil(msLeft / 60_000);
  return {
    canCancel: true,
    expired: false,
    remainingLabel: `${mins} min left to pay/cancel`,
  };
}

function OrderStepper({ status, courierName }: { status: string; courierName: string }) {
  const steps = [
    { key: "placed", label: "Pending Payment", done: true },
    { key: "paid", label: "Awaiting Packing", done: ["paid", "packing", "shipped", "delivered", "exchanged"].includes(status) },
    { key: "packing", label: "Packing", done: ["packing", "shipped", "delivered", "exchanged"].includes(status) },
    { key: "shipped", label: `Shipping · ${courierName}`, done: ["shipped", "delivered", "exchanged"].includes(status) },
    { key: "delivered", label: status === "exchanged" ? "Exchanged" : status === "refunded" ? "Refunded" : status === "cancelled" ? "Cancelled" : "Delivered", done: ["delivered", "exchanged", "refunded", "cancelled"].includes(status) },
  ];
  return (
    <div
      className="overflow-x-auto pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-aa)] rounded-[var(--radius-sm)]"
      tabIndex={0}
      role="region"
      aria-label="Order tracking progress"
    >
      <ol className="flex items-start justify-between min-w-[460px] gap-2">
        {steps.map((st, idx, arr) => (
          <li key={st.key} className="flex-1 flex flex-col items-center text-center relative">
            {idx < arr.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute top-[13px] left-[calc(50%+14px)] right-[calc(-50%+14px)] h-[2px] ${
                  st.done && arr[idx + 1]?.done ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-subtle)]"
                }`}
              />
            )}
            <span
              className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold border-2 ${
                st.done
                  ? "bg-[var(--brand-primary-aa)] border-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "bg-[var(--bg-canvas)] border-[var(--border-strong)] text-[var(--text-muted)]"
              }`}
            >
              {st.done ? "✓" : idx + 1}
            </span>
            <span className="mt-2 text-[11px] font-semibold text-[var(--text-primary)] leading-tight">
              {st.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const STATUS_TONE = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
  exchanged: "info",
} as const;

export function OrdersPage() {
  const { liveMode, orders, cancelUnpaidOrder } = useCustomer();
  const [tab, setTab] = useState<"all" | "ongoing" | "succeed" | "cancelled">("all");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [page, setPage] = useState(1);
  const [liveRows, setLiveRows] = useState<LiveOrderSummary[]>([]);
  const [livePagination, setLivePagination] = useState<LiveOrdersPagination>({
    page: 1,
    pageSize: ORDERS_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [liveHasLoaded, setLiveHasLoaded] = useState(!liveMode);
  const [liveFetching, setLiveFetching] = useState(liveMode);
  const [liveReloadKey, setLiveReloadKey] = useState(0);
  const [expandedTokens, setExpandedTokens] = useState<Set<string>>(() => new Set());
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const toggleExpand = (orderToken: string) => {
    setExpandedTokens((prev) => {
      const next = new Set(prev);
      if (next.has(orderToken)) next.delete(orderToken);
      else next.add(orderToken);
      return next;
    });
  };

  useEffect(() => {
    const trimmed = q.trim();
    const timer = window.setTimeout(() => {
      setDebouncedQ(trimmed);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    setPage(1);
  }, [tab, paymentFilter, debouncedQ]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveFetching(true);
    customerLiveApi
      .listOrders({
        tab,
        paymentChannel: paymentFilter || undefined,
        q: debouncedQ || undefined,
        page,
        pageSize: ORDERS_PAGE_SIZE,
      })
      .then((res) => {
        if (!active) return;
        setLiveRows(res.orders);
        if (res.pagination) {
          setLivePagination(res.pagination);
        } else {
          setLivePagination({
            page: 1,
            pageSize: ORDERS_PAGE_SIZE,
            total: res.orders.length,
            totalPages: 1,
          });
        }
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
  }, [liveMode, tab, paymentFilter, debouncedQ, page, liveReloadKey]);

  const normalizedQuery = q.trim().toLowerCase();
  const mockFiltered = orders.filter((o) => {
    // v1.4.0 W1 (#4): "On-going" strictly excludes delivered/completed/cancelled/returned/refunded
    if (tab === "ongoing" && (o.bucket !== "ongoing" || TERMINAL_OR_DELIVERED_STATUSES.has(o.status))) {
      return false;
    }
    if (tab === "succeed" && o.status !== "delivered" && o.bucket !== "succeed") return false;
    if (tab === "cancelled" && o.bucket !== "cancelled") return false;
    if (paymentFilter && o.paymentChannel !== paymentFilter) return false;
    if (normalizedQuery) {
      const codeMatch = o.lookupCode.toLowerCase().includes(normalizedQuery);
      const shoeMatch = o.items.some((it) =>
        it.name.toLowerCase().includes(normalizedQuery)
      );
      if (!codeMatch && !shoeMatch) return false;
    }
    return true;
  });

  const liveFilteredRows =
    tab === "ongoing"
      ? liveRows.filter((o) => !TERMINAL_OR_DELIVERED_STATUSES.has(o.status))
      : liveRows;

  const mockTotalPages = Math.max(1, Math.ceil(mockFiltered.length / ORDERS_PAGE_SIZE));
  const safeMockPage = Math.min(page, mockTotalPages);
  const pagedOrders = liveMode
    ? liveFilteredRows.map((o) => ({
        orderToken: o.orderToken,
        lookupCode: o.lookupCode,
        status: o.status,
        createdAt: o.createdAt,
        courierName: o.courierName,
        courierTier: o.courierTier,
        awb: o.awbTrackingNumber,
        paymentExpiresAt: o.paymentExpiresAt,
        totalIdr: o.totalPaymentIdr,
        orderNotes: o.customerNotes ?? o.orderNotes ?? null,
        items: o.items.map((it) => ({
          name: it.productName,
          colorway: it.colorway,
          sizeEu: it.sizeEu,
          qty: it.quantity,
          unitPriceIdr: it.unitPriceIdr,
          itemNote: it.itemNote ?? "",
          image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        })),
      }))
    : mockFiltered
        .slice((safeMockPage - 1) * ORDERS_PAGE_SIZE, safeMockPage * ORDERS_PAGE_SIZE)
        .map((o) => ({
          orderToken: o.orderToken,
          lookupCode: o.lookupCode,
          status: o.status,
          createdAt: o.createdAt,
          courierName: o.courierName,
          courierTier: o.courierTier,
          awb: o.awb,
          paymentExpiresAt: undefined as string | undefined,
          totalIdr: o.totalIdr,
          orderNotes: o.orderNotes ?? null,
          items: o.items.map((it) => ({
            name: it.name,
            colorway: it.colorway,
            sizeEu: it.sizeEu,
            qty: it.qty,
            unitPriceIdr: it.unitPriceIdr,
            itemNote: it.itemNote ?? "",
            image: it.image,
          })),
        }));

  const currentPage = liveMode ? livePagination.page : safeMockPage;
  const totalPages = liveMode ? livePagination.totalPages : mockTotalPages;
  const totalOrders = liveMode ? livePagination.total : mockFiltered.length;

  const handleQuickCancel = async (orderToken: string) => {
    setCancelError(null);
    try {
      await cancelUnpaidOrder(orderToken);
      setCancelNotice("Order cancelled. Reserved stock has been released.");
      if (liveMode) setLiveReloadKey((k) => k + 1);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : "Failed to cancel order.");
    }
  };

  return (
    <ProfileDashboardLayout activeTab="orders">
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
              Order History &amp; Tracking
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Expand any order to inspect tracking progress, line items, and available actions.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[12px] font-mono text-[var(--text-muted)]">
            {liveMode && liveFetching && liveHasLoaded && (
              <span data-testid="orders-updating-indicator" role="status" className="text-[var(--brand-link-aa)] font-sans font-semibold">
                Updating…
              </span>
            )}
            <span>
              {totalOrders} order{totalOrders === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        {cancelNotice && (
          <div
            role="status"
            data-testid="order-cancelled-banner"
            className="rounded-[var(--radius-lg)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--status-success-ink)]"
          >
            <span className="font-medium">{cancelNotice}</span>
          </div>
        )}
        {cancelError && <ValidationSummary errors={[cancelError]} />}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
            {(["all", "ongoing", "succeed", "cancelled"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium capitalize cursor-pointer ${
                  tab === t
                    ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                }`}
              >
                {t === "ongoing" ? "On-Going" : t}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              aria-label="Filter by payment method"
              className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
            >
              <option value="">All Payments</option>
              <option value="gopay">GoPay</option>
              <option value="ovo">OVO</option>
              <option value="dana">DANA</option>
              <option value="qris">QRIS</option>
              <option value="va_bca">BCA VA</option>
              <option value="va_bni">BNI VA</option>
              <option value="card">Card</option>
              <option value="alfamart">Alfamart</option>
              <option value="indomaret">Indomaret</option>
            </select>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDebouncedQ(q.trim());
                setPage(1);
              }}
              className="relative flex-1 sm:w-[270px]"
            >
              <input
                type="text"
                role="searchbox"
                data-testid="orders-shoe-search"
                aria-label="Search orders by shoe name or order code"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by shoe name or order code..."
                className="w-full h-10 pl-3 pr-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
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
        </div>

        {liveMode && !liveHasLoaded ? (
          <TableSkeleton rows={4} />
        ) : pagedOrders.length === 0 ? (
          <SneakerEmptyState
            title={q.trim() ? `No orders found for "${q.trim()}"` : "No orders match filters"}
            description={
              q.trim()
                ? "Try searching another shoe name, brand, or order code, or clear your search filter."
                : "Switch status tabs or start shopping for your next pair."
            }
            action={
              <button
                type="button"
                onClick={() => {
                  setTab("all");
                  setPaymentFilter("");
                  setQ("");
                  setDebouncedQ("");
                  setPage(1);
                }}
                className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
              >
                {q.trim() ? "Clear Search" : "Show All Orders"}
              </button>
            }
          />
        ) : (
          <div className={`space-y-3 transition-opacity duration-150 ${liveMode && liveFetching ? "opacity-75" : "opacity-100"}`}>
            {pagedOrders.map((o) => {
              const isExpanded = expandedTokens.has(o.orderToken);
              const totalQty = o.items.reduce((s, it) => s + it.qty, 0);
              const firstItem = o.items[0];
              const detailsId = `order-details-${o.lookupCode}`;
              return (
                <article
                  key={o.orderToken}
                  data-testid={`order-card-${o.lookupCode}`}
                  className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
                >
                  <div className="bg-[var(--bg-peach-soft)] flex items-stretch min-w-0">
                    {firstItem && (
                      <div className="shoe-mat shrink-0 flex items-center justify-center">
                        <img
                          src={firstItem.image}
                          alt=""
                          width={96}
                          height={96}
                          data-testid="order-summary-thumb"
                          className="w-20 h-20 sm:w-24 sm:h-24 object-contain shoe-cutout-img p-2 shrink-0"
                        />
                      </div>
                    )}
                    <div className="flex-1 min-w-0 px-3 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-[12.5px]">
                      <div className="min-w-0 sm:flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link
                            to={`/orders/${o.orderToken}`}
                            className="font-mono-num font-bold text-[var(--text-primary)] hover:underline whitespace-nowrap"
                          >
                            {o.lookupCode}
                          </Link>
                          <span className="hidden sm:inline text-[var(--text-muted)]" aria-hidden="true">·</span>
                          <span className="font-mono text-[var(--text-muted)] whitespace-nowrap">
                            {formatDateWib(o.createdAt)}
                          </span>
                          <StatusBadge tone={STATUS_TONE[o.status]}>
                            {formatOrderStatusLabel(o.status)}
                          </StatusBadge>
                        </div>
                        <p className="text-[12px] text-[var(--text-secondary)] truncate">
                          {totalQty} item{totalQty === 1 ? "" : "s"}
                          {firstItem ? ` · ${firstItem.name}` : ""}
                          {o.items.length > 1 ? ` +${o.items.length - 1} more` : ""}
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t border-[var(--border-subtle)]/70 sm:border-t-0">
                        <span className="font-mono-num text-[14px] font-bold text-[var(--text-primary)] tabular-nums">
                          {formatIdr(o.totalIdr)}
                        </span>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-controls={detailsId}
                          data-testid={`order-toggle-${o.lookupCode}`}
                          onClick={() => toggleExpand(o.orderToken)}
                          className="h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          {isExpanded ? "Hide Details" : "View Details"}
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-150 ${isExpanded ? "rotate-180" : ""}`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      id={detailsId}
                      data-testid={`order-details-${o.lookupCode}`}
                      className="p-5 space-y-4 border-t border-[var(--border-subtle)]"
                    >
                      <OrderStepper status={o.status} courierName={o.courierName} />

                      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 grid grid-cols-1 md:grid-cols-12 gap-4 text-[13px]">
                        <div className="md:col-span-7 space-y-2">
                          {o.items.map((it, idx) => (
                            <div key={idx} className="flex items-center gap-3.5">
                              <img
                                src={it.image}
                                alt=""
                                width={96}
                                height={96}
                                data-testid="order-item-thumb"
                                className="w-20 h-20 sm:w-24 sm:h-24 shoe-mat object-contain shoe-cutout-img p-2 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-[var(--text-primary)] truncate">
                                  {it.name}
                                </p>
                                <p className="text-[11.5px] text-[var(--text-muted)]">
                                  {it.colorway} · EU {it.sizeEu} · Qty {it.qty} · {formatIdr(it.unitPriceIdr)}
                                </p>
                                {it.itemNote && (
                                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] italic">
                                    Note: {it.itemNote}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="md:col-span-5 space-y-1.5 text-[12px]">
                          <p>
                            <span className="text-[var(--text-muted)]">Courier:</span>{" "}
                            <strong className="text-[var(--text-primary)]">{o.courierName} {o.courierTier}</strong>
                          </p>
                          <p>
                            <span className="text-[var(--text-muted)]">AWB:</span>{" "}
                            <span className="font-mono-num text-[var(--text-primary)]">{o.awb ?? "Pending dispatch"}</span>
                          </p>
                          {o.orderNotes && (
                            <p className="inline-flex items-start gap-1 text-[var(--text-secondary)]">
                              <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                              <span className="break-words">{o.orderNotes}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-2">
                          <Link
                            to={`/orders/${o.orderToken}`}
                            className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-peach)] text-[12.5px] font-semibold inline-flex items-center"
                          >
                            View Full Receipt
                          </Link>
                          {o.status === "pending_payment" && (() => {
                            const win = getPaymentWindowState(o.paymentExpiresAt);
                            return (
                              <>
                                {win.canCancel && (
                                  <Link
                                    to={`/pay/${o.orderToken}`}
                                    className="h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center"
                                  >
                                    Complete Payment
                                  </Link>
                                )}
                                <button
                                  type="button"
                                  disabled={!win.canCancel}
                                  data-testid={`cancel-order-btn-${o.lookupCode}`}
                                  onClick={() => void handleQuickCancel(o.orderToken)}
                                  className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  {win.expired ? "Window Expired" : "Cancel Order"}
                                </button>
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}

            {/* Pagination Controls (#43) */}
            {totalPages > 1 && (
              <nav
                aria-label="Order history pagination"
                data-testid="orders-pagination"
                className="flex flex-wrap items-center justify-between gap-3 pt-2"
              >
                <span className="text-[12px] font-mono text-[var(--text-muted)]">
                  Page {currentPage} of {totalPages}
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-9 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Previous
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                    <button
                      key={pNum}
                      type="button"
                      onClick={() => setPage(pNum)}
                      aria-current={pNum === currentPage ? "page" : undefined}
                      className={`w-9 h-9 rounded-full text-[12.5px] font-mono-num font-semibold cursor-pointer ${
                        pNum === currentPage
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                          : "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      {pNum}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="h-9 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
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
    </ProfileDashboardLayout>
  );
}

export function OrderDetailPage() {
  const { orderToken } = useParams();
  const location = useLocation();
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
  const [cancelError, setCancelError] = useState<string | null>(null);

  const mockOrder = orders.find((o) => o.orderToken === orderToken);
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
    if (!liveMode || !orderToken) return;
    setLiveLoading(true);
    customerLiveApi
      .getOrderDetail(orderToken)
      .then((d) => setLiveDetail(d))
      .catch(() => setLiveDetail(null))
      .finally(() => setLiveLoading(false));
  };

  useEffect(() => {
    loadLiveOrder();
  }, [liveMode, orderToken]);

  const order = liveMode
    ? liveDetail
      ? {
          orderToken: liveDetail.orderToken,
          lookupCode: liveDetail.lookupCode,
          status: liveDetail.status,
          bucket: liveDetail.bucket,
          createdAt: liveDetail.createdAt,
          deliveredAt: liveDetail.deliveredAt ?? undefined,
          courierName: liveDetail.courier.name,
          courierTier: liveDetail.courier.tier,
          awb: liveDetail.courier.awbTrackingNumber,
          paymentChannel: liveDetail.paymentChannel,
          paymentLabel: liveDetail.paymentChannel.toUpperCase().replace("_", " "),
          subtotalIdr: liveDetail.pricing.merchandiseSubtotalIdr,
          discountIdr: liveDetail.pricing.discountAmountIdr,
          shippingFeeIdr: liveDetail.pricing.shippingFeeIdr,
          serviceChargeIdr: liveDetail.pricing.serviceChargeAmountIdr,
          taxIdr: liveDetail.pricing.taxAmountIdr,
          totalIdr: liveDetail.pricing.totalPaymentIdr,
          couponCode: liveDetail.pricing.couponCode,
          paymentExpiresAt: liveDetail.paymentExpiresAt,
          orderNotes: liveDetail.customerNotes ?? liveDetail.orderNotes ?? null,
          restoredToCartAt: liveDetail.restoredToCartAt ?? null,
          shippingCoordinates: liveDetail.shippingCoordinates ?? undefined,
          items: liveDetail.items.map((it) => ({
            productId: it.productId,
            name: it.productName,
            brand: it.brand,
            colorway: it.colorway,
            sizeEu: it.sizeEu,
            qty: it.quantity,
            unitPriceIdr: it.unitPriceIdr,
            itemNote: it.itemNote ?? "",
            image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
          })),
          timeline: liveDetail.timeline,
        }
      : undefined
    : mockOrder;

  if (liveMode && liveLoading) {
    return (
      <ProfileDashboardLayout activeTab="orders">
        <div className="h-[360px] rounded-[var(--radius-xl)] skeleton-pulse" />
      </ProfileDashboardLayout>
    );
  }

  if (!order) {
    return (
      <ProfileDashboardLayout activeTab="orders">
        <SneakerEmptyState
          title="Order not found (HTTP 404)"
          description="Orders are strictly protected by non-sequential tokens and ownership checks."
          action={
            <Link
              to="/orders"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Back to My Orders
            </Link>
          }
        />
      </ProfileDashboardLayout>
    );
  }

  const existingReview = reviews.find((r) => r.orderToken === order.orderToken);
  const existingReturn =
    liveMode && liveDetail?.returns[0]
      ? { requestCode: liveDetail.returns[0].requestCode }
      : returnRequests.find((r) => r.orderToken === order.orderToken);
  const returnEligible = isReturnWindowEligible(order.deliveredAt);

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
      } catch (err) {
        setReviewError(err instanceof Error ? err.message : "Failed to submit review.");
      }
      return;
    }
    const res = createVerifiedReviewMock({
      order,
      productId: order.items[0]!.productId,
      rating,
      comment: reviewComment,
      authorName: user?.fullName ?? "Verified Buyer",
      city: "Jakarta Selatan",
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
    const res = createReturnRequestMock({
      order,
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
      <div className="space-y-5">
        <div className="space-y-2 border-b border-[var(--border-subtle)] pb-5">
          <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
            <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
            <span>/</span>
            <Link to="/orders" className="hover:text-[var(--text-primary)]">Orders</Link>
            <span>/</span>
            <span className="font-mono text-[var(--text-primary)]">{order.lookupCode}</span>
          </nav>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <Link to="/orders" className="text-[12px] brand-link font-semibold hover:underline">
                ← Back to Orders
              </Link>
              <div className="flex flex-wrap items-center gap-2.5 mt-1">
                <h1 className="font-display text-[26px] sm:text-[30px] font-extrabold tracking-[-0.02em]">
                  Order <span className="font-mono-num">{order.lookupCode}</span>
                </h1>
                <StatusBadge tone={STATUS_TONE[order.status]}>
                  {formatOrderStatusLabel(order.status)}
                </StatusBadge>
              </div>
              <p className="text-[12px] font-mono text-[var(--text-muted)] mt-0.5">
                Placed {formatDateWib(order.createdAt, true)}
                {order.awb ? ` · AWB ${order.awb}` : ""}
              </p>
            </div>
            <div className="no-print flex flex-wrap gap-2">
              {order.status === "pending_payment" && (() => {
                const win = getPaymentWindowState((order as { paymentExpiresAt?: string }).paymentExpiresAt);
                return (
                  <>
                    {win.remainingLabel && (
                      <span
                        data-testid="payment-window-badge"
                        className={`h-9 px-3 rounded-full text-[11.5px] font-mono font-semibold inline-flex items-center ${
                          win.expired
                            ? "bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)]"
                            : "bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)]"
                        }`}
                      >
                        {win.remainingLabel}
                      </span>
                    )}
                    {win.canCancel && (
                      <Link
                        to={`/pay/${order.orderToken}`}
                        className="h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center"
                      >
                        Complete Payment
                      </Link>
                    )}
                    <button
                      type="button"
                      disabled={!win.canCancel}
                      data-testid="detail-cancel-order-btn"
                      onClick={async () => {
                        setCancelError(null);
                        try {
                          await cancelUnpaidOrder(order.orderToken);
                          setCancelledNotice(true);
                          if (liveMode) loadLiveOrder();
                        } catch (err) {
                          setCancelError(err instanceof Error ? err.message : "Failed to cancel order.");
                        }
                      }}
                      className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium text-[var(--status-danger-ink)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {win.expired ? "Cancel Window Closed" : "Cancel Order"}
                    </button>
                  </>
                );
              })()}
              <button
                type="button"
                onClick={() => window.print()}
                className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                Print Receipt
              </button>
            </div>
          </div>
        </div>

        {cancelledNotice && (
          <div
            role="status"
            data-testid="order-cancelled-banner"
            className="rounded-[var(--radius-lg)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 text-[13px] text-[var(--status-success-ink)] font-medium"
          >
            Order cancelled. Reserved stock has been released.
          </div>
        )}
        {cancelError && <ValidationSummary errors={[cancelError]} />}

        <div className="space-y-5">
          {/* Active Order Card w/ Horizontal Progress Stepper */}
          <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            <div className="px-5 py-3.5 bg-[var(--bg-peach-soft)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="font-bold text-[var(--text-primary)]">
                Tracking Status · <span className="font-mono-num">{order.lookupCode}</span>
              </span>
              <span className="font-mono-num text-[var(--text-secondary)]">
                Total: <strong className="text-[var(--text-primary)]">{formatIdr(order.totalIdr)}</strong>
              </span>
            </div>

            <div className="p-5 space-y-6">
              <OrderStepper status={order.status} courierName={order.courierName} />

              {/* Courier + AWB + Items Block */}
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Courier</p>
                      <p className="font-semibold text-[var(--text-primary)]">{order.courierName} {order.courierTier}</p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Tracking Number (AWB)</p>
                      <p className="font-mono-num font-semibold text-[var(--text-primary)]">{order.awb ?? "Pending dispatch"}</p>
                    </div>
                  </div>
                  {order.shippingCoordinates && (
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Delivery Pinpoint</p>
                      <p data-testid="order-shipping-coords" className="font-mono-num text-[var(--text-secondary)]">
                        {order.shippingCoordinates.lat.toFixed(4)}, {order.shippingCoordinates.lng.toFixed(4)}
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Order Items</p>
                  {order.items.map((it, idx) => (
                    <div key={idx} className="flex items-center gap-3.5">
                      <img
                        src={it.image}
                        alt=""
                        width={96}
                        height={96}
                        data-testid="order-detail-item-thumb"
                        className="w-20 h-20 sm:w-24 sm:h-24 shoe-mat object-contain shoe-cutout-img p-2 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">{it.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">EU {it.sizeEu} · Qty {it.qty} · {formatIdr(it.unitPriceIdr)}</p>
                        {it.itemNote && (
                          <p
                            data-testid="order-detail-item-note"
                            className="text-[11px] text-[var(--text-secondary)] italic"
                          >
                            Note: {it.itemNote}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="no-print flex flex-wrap gap-2">
                <Link
                  to="/chat"
                  className="h-9 px-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-peach)] text-[12px] font-semibold inline-flex items-center"
                >
                  Chat Admin
                </Link>
                <Link
                  to="/settings/support"
                  className="h-9 px-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                >
                  Need Help?
                </Link>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-7 space-y-5">
              <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
                <h2 className="text-[16px] font-bold">Tracking Timeline</h2>
                <ol
                  data-testid="order-tracking-timeline"
                  className="relative ml-2.5 border-l-2 border-[var(--border-subtle)] pl-6 space-y-5"
                >
                  {order.timeline.map((step, i) => {
                    const isLast = i === order.timeline.length - 1;
                    return (
                      <li key={i} className="relative">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-[35px] top-0.5 w-5 h-5 rounded-full flex items-center justify-center ring-4 ring-[var(--bg-elevated)] ${
                            step.done
                              ? isLast
                                ? "bg-[var(--brand-primary-aa)] text-[#FFFDF9]"
                                : "bg-[var(--status-success-ink)] text-[#FFFDF9]"
                              : "bg-[var(--bg-muted)] text-[var(--text-muted)]"
                          }`}
                        >
                          {step.done ? (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Clock className="w-3 h-3" aria-hidden="true" />
                          )}
                        </span>
                        <div>
                          <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                            {step.label.replace(/^Shipped$/i, "Shipping")}
                          </p>
                          <p className="text-[12px] text-[var(--text-secondary)]">{step.detail}</p>
                          <p className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                            {formatDateWib(step.at, true)}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>

              {order.status === "delivered" && (
                <section className="no-print rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={Boolean(existingReview)}
                      onClick={() => setReviewModalOpen(true)}
                      className="h-10 px-4 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Star className="w-4 h-4" />
                      {existingReview
                        ? `${existingReview.rating}-Star Review Posted ✓`
                        : "Write Verified Review"}
                    </button>
                    <button
                      type="button"
                      disabled={!returnEligible || Boolean(existingReturn)}
                      onClick={() => setReturnModalOpen(true)}
                      className="h-10 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4" />
                      {existingReturn
                        ? `Return ${existingReturn.requestCode} Submitted`
                        : "Request 7-Day Return / Exchange"}
                    </button>
                  </div>
                  {!returnEligible && !existingReturn && (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      The 7-day return &amp; size-exchange window from delivery has closed.
                    </p>
                  )}
                </section>
              )}
            </div>

            <aside className="xl:col-span-5 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-peach)] p-5 space-y-3">
              <h2 className="text-[16px] font-bold">Payment Receipt</h2>
              <dl className="space-y-2 text-[13px]">
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Subtotal</dt><dd className="font-mono-num">{formatIdr(order.subtotalIdr)}</dd></div>
                <div className="flex justify-between text-[var(--status-success-ink)]"><dt>Discount</dt><dd className="font-mono-num">-{formatIdr(order.discountIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({order.courierName} {order.courierTier})</dt><dd className="font-mono-num">{formatIdr(order.shippingFeeIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num">{formatIdr(order.serviceChargeIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN)</dt><dd className="font-mono-num">{formatIdr(order.taxIdr)}</dd></div>
                <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[15px] font-bold"><dt>Total {order.status === "pending_payment" ? "Due" : "Paid"}</dt><dd className="font-mono-num">{formatIdr(order.totalIdr)}</dd></div>
              </dl>
              {order.orderNotes && (
                <div
                  data-testid="order-detail-notes"
                  className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3 space-y-1 text-[12px]"
                >
                  <p className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <StickyNote className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                    Order Notes
                  </p>
                  <p className="text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                    {order.orderNotes}
                  </p>
                </div>
              )}
            </aside>
          </div>
        </div>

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
                <button type="button" onClick={() => setReviewModalOpen(false)} aria-label="Close review modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer">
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
                <button type="submit" className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer">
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
                <button type="button" onClick={() => setReturnModalOpen(false)} aria-label="Close return modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer">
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
                        <option key={s} value={s}>EU {s}</option>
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
                <button type="submit" className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer">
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
