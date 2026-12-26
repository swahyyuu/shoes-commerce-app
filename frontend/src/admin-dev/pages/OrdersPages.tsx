import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Eye,
  Lock,
  MapPin,
  Printer,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ORDER_STATUS_RANK,
  VALID_ORDER_TRANSITIONS as NEXT_STATUS_OPTIONS,
  formatOrderStatusLabel,
  type OrderStatus,
} from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import type { OpsOrder } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { transitionOrderStatusMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const ORDER_TONE: Record<OrderStatus, "warning" | "success" | "info" | "danger"> = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
  exchanged: "info",
};

const ORDERS_PAGE_SIZE = 8;

const FORWARD_STEPS: Array<{ key: OrderStatus; label: string }> = [
  { key: "pending_payment", label: "Pending Payment" },
  { key: "paid", label: "Awaiting Packing" },
  { key: "packing", label: "Packing" },
  { key: "shipped", label: "Shipping" },
  { key: "delivered", label: "Delivered" },
];

function ForwardOrderProgressBar({ status }: { status: OrderStatus }) {
  const isTerminalAlt =
    status === "cancelled" || status === "refunded" || status === "exchanged";
  const steps = isTerminalAlt
    ? [
        ...FORWARD_STEPS.slice(0, status === "exchanged" ? 4 : 2),
        { key: status, label: formatOrderStatusLabel(status) },
      ]
    : FORWARD_STEPS;
  const activeRank = ORDER_STATUS_RANK[status] ?? 0;

  return (
    <div
      data-testid="forward-order-progress"
      className="space-y-2.5"
      role="region"
      aria-label="Order fulfillment progress (forward only)"
    >
      <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
        <span>Order Progress</span>
        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 normal-case tracking-normal">
          Forward only
        </span>
      </div>
      <ol className="flex items-start justify-between gap-0.5 pb-1">
        {steps.map((st, idx) => {
          const isCurrent = st.key === status;
          const isDone =
            isCurrent ||
            (!isTerminalAlt && ORDER_STATUS_RANK[st.key] < activeRank) ||
            (isTerminalAlt && idx < steps.length - 1);
          return (
            <li
              key={st.key}
              className="flex-1 min-w-0 flex flex-col items-center text-center relative px-0.5"
            >
              {idx < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-[9px] left-[calc(50%+10px)] right-[calc(-50%+10px)] h-[2px] ${
                    isDone && !isCurrent
                      ? "bg-[var(--brand-primary-aa)]"
                      : "bg-[var(--border-subtle)]"
                  }`}
                />
              )}
              <span
                className={`relative z-10 w-5 h-5 rounded-full flex items-center justify-center text-[9.5px] font-bold border-2 ${
                  isCurrent
                    ? "bg-[var(--brand-primary-aa)] border-[var(--brand-primary-aa)] text-[#FFFDF9] ring-2 ring-[var(--brand-soft)]"
                    : isDone
                      ? "bg-[var(--brand-primary-aa)] border-[var(--brand-primary-aa)] text-[#FFFDF9]"
                      : "bg-[var(--bg-canvas)] border-[var(--border-strong)] text-[var(--text-muted)]"
                }`}
              >
                {isDone && !isCurrent ? "✓" : idx + 1}
              </span>
              <span
                className={`mt-1.5 text-[9.5px] leading-tight break-words ${
                  isCurrent
                    ? "font-bold text-[var(--text-primary)]"
                    : "font-medium text-[var(--text-muted)]"
                }`}
              >
                {st.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function AdminOrdersPage() {
  const {
    liveMode,
    role,
    staffUser,
    orders,
    replaceOrder,
    logOrderPiiViewed,
    refreshOrders,
  } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "";
  const paymentFilter = searchParams.get("payment") || "";
  const courierFilter = searchParams.get("courier") || "";
  const sortOrder = (searchParams.get("sort") === "oldest" ? "oldest" : "newest") as
    | "newest"
    | "oldest";
  const dateRangeFilter = searchParams.get("range") || "all";
  const [page, setPage] = useState(1);

  const [drawerOrderToken, setDrawerOrderToken] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealedContact, setRevealedContact] = useState<{
    name: string;
    email: string;
    phone: string;
    address: string;
  } | null>(null);
  const [revealConfirmOrder, setRevealConfirmOrder] = useState<OpsOrder | null>(null);

  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState({
    payment: false,
    courier: false,
    notes: false,
  });
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{
    order: OpsOrder;
    nextStatus: OrderStatus;
    awb: string;
  } | null>(null);
  const [awbInput, setAwbInput] = useState("");
  const [targetStatus, setTargetStatus] = useState<OrderStatus>("packing");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  const drawerOrder = drawerOrderToken
    ? orders.find((o) => o.orderToken === drawerOrderToken) ?? null
    : null;

  useEffect(() => {
    setPage(1);
  }, [q, statusFilter, paymentFilter, courierFilter, dateRangeFilter, sortOrder]);

  useEffect(() => {
    if (drawerOrder) {
      const nextChoices = NEXT_STATUS_OPTIONS[drawerOrder.status] ?? [];
      setTargetStatus(nextChoices[0] ?? drawerOrder.status);
      setAwbInput(drawerOrder.awb ?? "");
      if (revealedToken !== drawerOrder.orderToken) {
        setRevealedContact(null);
      }
      drawerCloseRef.current?.focus();
    }
  }, [drawerOrder?.orderToken, drawerOrder?.status, revealedToken]);

  useEffect(() => {
    if (!drawerOrderToken) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOrderToken(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOrderToken]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const resetFilters = () => setSearchParams({}, { replace: true });

  const performRevealInformation = async (order: OpsOrder) => {
    if (liveMode) {
      try {
        const res = await opsLiveApi.getOrderDetail(order.orderToken, true);
        const detail = res.order as {
          shippingContact?: {
            name?: string;
            email?: string;
            phone?: string;
            address?: string;
          };
        };
        setRevealedContact({
          name: detail.shippingContact?.name ?? order.customerName,
          email: detail.shippingContact?.email ?? order.customerEmail,
          phone: detail.shippingContact?.phone ?? order.customerPhone,
          address: detail.shippingContact?.address ?? order.address,
        });
        setRevealedToken(order.orderToken);
        setToast(`ORDER_PII_VIEWED logged for ${order.lookupCode}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to reveal information.");
      }
      return;
    }
    logOrderPiiViewed(order.lookupCode);
    setRevealedContact({
      name: order.customerName,
      email: order.customerEmail,
      phone: order.customerPhone,
      address: order.address,
    });
    setRevealedToken(order.orderToken);
    setToast(`ORDER_PII_VIEWED logged for ${order.lookupCode}.`);
  };

  const filtered = useMemo(() => {
    const queryLower = q.trim().toLowerCase();
    const list = orders.filter((o) => {
      if (statusFilter && o.status !== statusFilter) return false;
      if (
        paymentFilter &&
        o.paymentChannel.toLowerCase() !== paymentFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        courierFilter &&
        o.courierName.toLowerCase() !== courierFilter.toLowerCase()
      ) {
        return false;
      }
      if (dateRangeFilter !== "all") {
        const days = dateRangeFilter === "7d" ? 7 : 30;
        const cutoff = new Date("2026-12-24T00:00:00Z").getTime() - days * 86_400_000;
        if (Date.parse(o.createdAt) < cutoff) return false;
      }
      if (
        queryLower &&
        !o.lookupCode.toLowerCase().includes(queryLower) &&
        !o.productName.toLowerCase().includes(queryLower) &&
        !o.skuBaseCode.toLowerCase().includes(queryLower) &&
        !o.province.toLowerCase().includes(queryLower) &&
        !o.courierName.toLowerCase().includes(queryLower) &&
        !(o.awb ?? "").toLowerCase().includes(queryLower)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return sortOrder === "oldest" ? diff : -diff;
    });
  }, [orders, q, statusFilter, paymentFilter, courierFilter, dateRangeFilter, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / ORDERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedOrders = filtered.slice(
    (safePage - 1) * ORDERS_PAGE_SIZE,
    safePage * ORDERS_PAGE_SIZE
  );

  const hasFilters = Boolean(
    q || statusFilter || paymentFilter || courierFilter || dateRangeFilter !== "all" || sortOrder === "oldest"
  );
  const paymentChannels = Array.from(new Set(orders.map((o) => o.paymentChannel)));
  const couriers = Array.from(new Set(orders.map((o) => o.courierName)));
  const isContactRevealed =
    drawerOrder && revealedToken === drawerOrder.orderToken && revealedContact;

  return (
    <div className="space-y-5">
      {/* Header — strictly omits "+ Create Order" (C1) and "Export via Reports" */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Product Orders
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Track incoming footwear orders, inspect courier readiness, and advance fulfillment forward-only. Revealing customer info requires typed CONFIRM and logs ORDER_PII_VIEWED.
          </p>
        </div>
        <div className="relative flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="orders-column-view-toggle"
            aria-expanded={columnMenuOpen}
            onClick={() => setColumnMenuOpen((v) => !v)}
            className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              columnMenuOpen || visibleCols.payment || visibleCols.courier || visibleCols.notes
                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                : "border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
            }`}
          >
            <Columns3 className="w-4 h-4" aria-hidden="true" />
            Column View
          </button>
          {columnMenuOpen && (
            <div
              role="menu"
              aria-label="Column view options"
              className="absolute right-0 top-full mt-1.5 z-30 w-52 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 space-y-2 text-[12.5px]"
              style={{ boxShadow: "var(--shadow-float)" }}
            >
              {(
                [
                  ["payment", "Payment Channel"],
                  ["courier", "Courier & AWB"],
                  ["notes", "Customer Notes"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={visibleCols[key]}
                    onChange={(e) =>
                      setVisibleCols((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[var(--brand-primary-aa)]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            t: "Total Orders",
            v: String(orders.length),
            f: "COUNT(orders) active ledger",
            badge: null,
          },
          {
            t: "Awaiting Packing",
            v: String(orders.filter((o) => o.status === "paid").length),
            f: "status = 'paid'",
            badge: { tone: "warning" as const, text: "Paid" },
          },
          {
            t: "Shipping",
            v: String(orders.filter((o) => o.status === "shipped").length),
            f: "status = 'shipped'",
            badge: { tone: "info" as const, text: "In transit" },
          },
          {
            t: "Delivered",
            v: String(orders.filter((o) => o.status === "delivered").length),
            f: "status = 'delivered'",
            badge: { tone: "success" as const, text: "Completed" },
          },
        ].map((k) => (
          <div
            key={k.t}
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4"
          >
            <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
              <span>{k.t}</span>
              {k.badge ? (
                <StatusBadge tone={k.badge.tone}>{k.badge.text}</StatusBadge>
              ) : (
                <InfoTooltip
                  title={k.t}
                  description={`Live count for ${k.t}.`}
                  formula={k.f}
                />
              )}
            </div>
            <p className="font-mono-num text-[24px] font-extrabold mt-1">{k.v}</p>
          </div>
        ))}
      </div>

      {/* Search & Filter Bar */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search product orders"
              value={q}
              onChange={(e) => setParam("q", e.target.value)}
              placeholder="Search order code, SKU, sneaker, AWB, courier, or province..."
              className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setParam("status", e.target.value)}
            aria-label="Filter order status"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          >
            <option value="">All Statuses</option>
            <option value="pending_payment">Pending Payment</option>
            <option value="paid">Awaiting Packing</option>
            <option value="packing">Packing</option>
            <option value="shipped">Shipping</option>
            <option value="delivered">Delivered</option>
            <option value="cancelled">Cancelled</option>
            <option value="refunded">Refunded</option>
            <option value="exchanged">Exchanged</option>
          </select>
          <select
            value={dateRangeFilter}
            onChange={(e) => setParam("range", e.target.value === "all" ? "" : e.target.value)}
            aria-label="Filter date range"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          >
            <option value="all">All Dates</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
          </select>
          <select
            value={sortOrder}
            onChange={(e) => setParam("sort", e.target.value === "newest" ? "" : e.target.value)}
            aria-label="Sort incoming orders"
            data-testid="orders-sort-select"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          >
            <option value="newest">Newest Incoming</option>
            <option value="oldest">Oldest Incoming</option>
          </select>
          <button
            type="button"
            aria-expanded={moreFiltersOpen}
            onClick={() => setMoreFiltersOpen((v) => !v)}
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            More Filters
          </button>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
        <p className="text-[11.5px] text-[var(--text-muted)]">
          Searchable fields: order code (e.g. AUS-8K4P2M), SKU base code, product name, customer masked region/province, AWB tracking number, or courier name.
        </p>
      </div>

      {moreFiltersOpen && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center gap-4 text-[13px]">
          <label className="flex items-center gap-2 font-medium">
            <span className="text-[12px] text-[var(--text-secondary)]">Payment</span>
            <select
              value={paymentFilter}
              onChange={(e) => setParam("payment", e.target.value)}
              aria-label="Filter payment channel"
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
            >
              <option value="">All Payments</option>
              {paymentChannels.map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 font-medium">
            <span className="text-[12px] text-[var(--text-secondary)]">Courier</span>
            <select
              value={courierFilter}
              onChange={(e) => setParam("courier", e.target.value)}
              aria-label="Filter courier"
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
            >
              <option value="">All Couriers</option>
              {couriers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {pagedOrders.length === 0 ? (
        <SneakerEmptyState
          title="No orders match filters"
          description="Clear search or status filters to inspect placed orders."
          action={
            hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Reset Filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <div
            tabIndex={0}
            role="region"
            aria-label="Product orders table"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto"
          >
            <table className="w-full text-[13px]">
              <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                <tr>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Order Code</th>
                  <th className="py-3 px-4 font-semibold">Product</th>
                  <th className="py-3 px-4 font-semibold">Customer</th>
                  {visibleCols.payment && (
                    <th className="py-3 px-4 font-semibold">Payment</th>
                  )}
                  {visibleCols.courier && (
                    <th className="py-3 px-4 font-semibold">Courier / AWB</th>
                  )}
                  {visibleCols.notes && (
                    <th className="py-3 px-4 font-semibold">Notes</th>
                  )}
                  <th className="py-3 px-4 font-semibold">Date (WIB)</th>
                  <th className="py-3 px-4 font-semibold text-right">Total</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedOrders.map((o) => (
                  <tr
                    key={o.orderToken}
                    data-testid={`order-row-${o.lookupCode}`}
                    onClick={() => setDrawerOrderToken(o.orderToken)}
                    className={`h-[60px] cursor-pointer transition-colors ${
                      drawerOrder?.orderToken === o.orderToken
                        ? "bg-[var(--brand-soft)]/70"
                        : "hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <td className="px-4 font-mono-num font-semibold whitespace-nowrap">
                      {o.lookupCode}
                    </td>
                    <td className="px-4">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={o.image}
                          alt=""
                          width={36}
                          height={36}
                          className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-medium truncate max-w-[200px]">
                            {o.productName}
                          </p>
                          <p className="text-[11px] font-mono text-[var(--text-muted)]">
                            {o.skuBaseCode} · EU {o.sizeEu}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4">
                      <p className="font-medium leading-tight">Customer</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Protected · {o.province}
                      </p>
                    </td>
                    {visibleCols.payment && (
                      <td className="px-4 whitespace-nowrap text-[var(--text-secondary)]">
                        {o.paymentChannel}
                      </td>
                    )}
                    {visibleCols.courier && (
                      <td className="px-4 whitespace-nowrap font-mono text-[12px] text-[var(--text-secondary)]">
                        {o.courierName} {o.courierTier}
                        {o.awb ? ` · ${o.awb}` : ""}
                      </td>
                    )}
                    {visibleCols.notes && (
                      <td className="px-4 text-[12px] text-[var(--text-secondary)] max-w-[180px] truncate">
                        {o.notes || "—"}
                      </td>
                    )}
                    <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(o.createdAt)}
                    </td>
                    <td className="px-4 font-mono-num text-right whitespace-nowrap font-semibold">
                      {formatIdr(o.totalIdr)}
                    </td>
                    <td className="px-4 whitespace-nowrap">
                      <StatusBadge tone={ORDER_TONE[o.status]}>
                        {formatOrderStatusLabel(o.status)}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <nav
            aria-label="Product orders pagination"
            data-testid="orders-pagination"
            className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
          >
            <span className="font-mono text-[var(--text-muted)]">
              Page {safePage} of {totalPages} · {filtered.length} order{filtered.length === 1 ? "" : "s"}
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </nav>
        </div>
      )}

      {/* 480px Slide-Over Preview Drawer */}
      <AnimatePresence>
        {drawerOrder && (
          <>
            <motion.div
              key="od-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onClick={() => setDrawerOrderToken(null)}
              className="fixed inset-0 z-40 bg-[#15110F]/35"
            />
            <motion.aside
              key="od-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={`Order preview ${drawerOrder.lookupCode}`}
              data-testid="orders-preview-drawer"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed inset-y-0 right-0 z-50 w-full sm:w-[480px] bg-[var(--bg-elevated)] border-l border-[var(--border-strong)] flex flex-col"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-mono-num text-[18px] font-bold">
                      {drawerOrder.lookupCode}
                    </h2>
                    <StatusBadge tone={ORDER_TONE[drawerOrder.status]}>
                      {formatOrderStatusLabel(drawerOrder.status)}
                    </StatusBadge>
                  </div>
                  <p className="text-[12px] font-mono text-[var(--text-muted)]">
                    {formatDateWib(drawerOrder.createdAt, true)}
                  </p>
                </div>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={() => setDrawerOrderToken(null)}
                  aria-label="Close order drawer"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-[13px]">
                {/* Reveal Information cleanly ABOVE Courier section */}
                <section className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Customer Information
                    </p>
                    {!isContactRevealed && (
                      <button
                        type="button"
                        data-testid="drawer-reveal-contact-btn"
                        onClick={() => setRevealConfirmOrder(drawerOrder)}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        Reveal Information
                      </button>
                    )}
                  </div>
                  <div>
                    {isContactRevealed ? (
                      <>
                        <p className="text-[var(--text-primary)] font-semibold">
                          {revealedContact.name}
                        </p>
                        <p className="text-[var(--text-secondary)] font-mono text-[12px]">
                          {revealedContact.email} · {revealedContact.phone}
                        </p>
                        <p className="text-[var(--text-secondary)]">
                          {revealedContact.address}
                        </p>
                      </>
                    ) : (
                      <>
                        <p
                          data-testid="drawer-masked-contact"
                          className="text-[var(--text-secondary)]"
                        >
                          Protected · Protected
                        </p>
                        <p className="text-[var(--text-muted)]">{drawerOrder.province}</p>
                      </>
                    )}
                  </div>
                </section>

                {/* Courier section cleanly BELOW Reveal Information */}
                <section className="space-y-1.5 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                    Courier
                  </p>
                  <p className="font-semibold text-[var(--text-primary)]">
                    {drawerOrder.courierName} {drawerOrder.courierTier}
                  </p>
                  <p className="text-[12px] font-mono text-[var(--text-secondary)]">
                    {drawerOrder.awb ? `AWB ${drawerOrder.awb}` : "Pending AWB"}
                  </p>
                </section>

                {/* Items + Customer Notes directly below Items */}
                <section className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                    Items (Read-Only)
                  </p>
                  <div className="flex items-center gap-3">
                    <img
                      src={drawerOrder.image}
                      alt=""
                      width={56}
                      height={56}
                      className="w-14 h-14 rounded-[var(--radius-md)] shoe-mat object-contain p-1 border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate">{drawerOrder.productName}</p>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        EU {drawerOrder.sizeEu} · Qty {drawerOrder.qty}
                      </p>
                    </div>
                    <span className="font-mono-num font-semibold whitespace-nowrap">
                      {formatIdr(drawerOrder.subtotalIdr)}
                    </span>
                  </div>
                  <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-0.5">
                      Customer Notes
                    </p>
                    <p className="text-[12.5px] text-[var(--text-secondary)]">
                      {drawerOrder.notes || "No customer notes attached."}
                    </p>
                  </div>
                </section>

                <section className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
                  <ForwardOrderProgressBar status={drawerOrder.status} />
                  {role !== "developer" &&
                    (NEXT_STATUS_OPTIONS[drawerOrder.status]?.length ?? 0) > 0 && (
                      <div className="space-y-2 pt-1">
                        <select
                          aria-label="Next order status"
                          value={targetStatus}
                          onChange={(e) => setTargetStatus(e.target.value as OrderStatus)}
                          className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                        >
                          {NEXT_STATUS_OPTIONS[drawerOrder.status].map((st) => (
                            <option key={st} value={st}>
                              {formatOrderStatusLabel(st)}
                            </option>
                          ))}
                        </select>
                        {targetStatus === "shipped" && (
                          <input
                            type="text"
                            aria-label="AWB tracking number"
                            value={awbInput}
                            onChange={(e) => setAwbInput(e.target.value.toUpperCase())}
                            placeholder="e.g., JNE0084927164ID"
                            className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px]"
                          />
                        )}
                      </div>
                    )}
                </section>

                <section className="space-y-2.5">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                    TIMELINE
                  </p>
                  <ol className="space-y-3 border-l-2 border-[var(--border-subtle)] pl-4 ml-1">
                    {drawerOrder.timeline.map((t, idx) => (
                      <li key={idx} className="relative text-[12px]">
                        <span
                          aria-hidden="true"
                          className={`w-2.5 h-2.5 rounded-full absolute -left-[22px] top-1 ${
                            idx === drawerOrder.timeline.length - 1
                              ? "bg-[var(--brand-primary-aa)]"
                              : "bg-[var(--border-strong)]"
                          }`}
                        />
                        <p className="font-semibold text-[var(--text-primary)]">{t.label}</p>
                        <p className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatDateWib(t.at, true)} · {t.actor}
                        </p>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>

              <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
                {role !== "developer" &&
                (NEXT_STATUS_OPTIONS[drawerOrder.status]?.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setConfirmTarget({
                        order: drawerOrder,
                        nextStatus: targetStatus,
                        awb: awbInput,
                      });
                    }}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold cursor-pointer"
                  >
                    Update Status
                  </button>
                ) : (
                  <span className="text-[12px] text-[var(--text-muted)] font-medium">
                    Read-only view
                  </span>
                )}
                <Link
                  to={`/admin/orders/${drawerOrder.orderToken}`}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5"
                >
                  Open Full Order
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Auto-CAPSLOCK CONFIRM Modal for Reveal Information */}
      {revealConfirmOrder && (
        <TypedConfirmCrudModal
          open
          onClose={() => setRevealConfirmOrder(null)}
          title={`Reveal Information · ${revealConfirmOrder.lookupCode}`}
          description="Unmasking recipient contact details logs ORDER_PII_VIEWED with your name, role, and timestamp in the immutable audit trail."
          expectedToken="CONFIRM"
          risk="standard"
          diffs={[
            {
              field: "visibility",
              before: "Masked (Protected)",
              after: "Unmasked Recipient PII",
            },
          ]}
          onConfirm={async () => {
            const target = revealConfirmOrder;
            setRevealConfirmOrder(null);
            await performRevealInformation(target);
          }}
        />
      )}

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Update Status · ${confirmTarget.order.lookupCode}`}
          description="Every order status update requires typed confirmation and logs an immutable audit entry."
          expectedToken={confirmTarget.order.lookupCode}
          risk={confirmTarget.nextStatus === "cancelled" ? "destructive" : "standard"}
          diffs={[
            {
              field: "status",
              before: formatOrderStatusLabel(confirmTarget.order.status),
              after: formatOrderStatusLabel(confirmTarget.nextStatus),
            },
            ...(confirmTarget.nextStatus === "shipped"
              ? [
                  {
                    field: "awb",
                    before: confirmTarget.order.awb ?? "—",
                    after: confirmTarget.awb || "REQUIRED",
                  },
                ]
              : []),
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.transitionOrderStatus(
                  confirmTarget.order.orderToken,
                  {
                    targetStatus: confirmTarget.nextStatus,
                    trackingNumber:
                      confirmTarget.nextStatus === "shipped"
                        ? confirmTarget.awb
                        : undefined,
                    typedConfirmationToken: typedToken,
                  }
                );
                await refreshOrders();
                setErrorMsg(null);
                setToast(
                  `Updated ${confirmTarget.order.lookupCode} to ${formatOrderStatusLabel(confirmTarget.nextStatus)}.`
                );
              } catch (err) {
                setErrorMsg(
                  err instanceof Error ? err.message : "Order update failed."
                );
              }
              return;
            }
            if (!staffUser) return;
            const res = transitionOrderStatusMock({
              order: confirmTarget.order,
              targetStatus: confirmTarget.nextStatus,
              trackingNumber: confirmTarget.awb,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            setErrorMsg(null);
            replaceOrder(res.order, res.audit);
            setToast(
              `Updated ${res.order.lookupCode} to ${formatOrderStatusLabel(res.order.status)} & logged ${res.audit.action}.`
            );
          }}
        />
      )}
    </div>
  );
}

/** Dedicated 2-Column Product Order Detail Page (per specific_order_page + specific_order_page_2). */
export function AdminOrderDetailPage() {
  const { orderToken } = useParams();
  const {
    liveMode,
    role,
    staffUser,
    orders,
    replaceOrder,
    logOrderPiiViewed,
    refreshOrders,
  } = useOps();
  const order = orders.find((o) => o.orderToken === orderToken);
  const [labelOpen, setLabelOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revealConfirmOpen, setRevealConfirmOpen] = useState(false);
  const [revealedContact, setRevealedContact] = useState<{
    name: string;
    email: string;
    phone: string;
    address: string;
  } | null>(null);
  const [liveTimeline, setLiveTimeline] = useState<
    Array<{ label: string; actor: string; at: string }> | null
  >(null);
  const [liveCustomerNotes, setLiveCustomerNotes] = useState<string | null>(null);

  const [nextStatus, setNextStatus] = useState<OrderStatus>("packing");
  const [awb, setAwb] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    const choices = NEXT_STATUS_OPTIONS[order.status] ?? [];
    setNextStatus(choices[0] ?? order.status);
    setAwb(order.awb ?? "");
    setRevealedContact(null);
    if (liveMode) {
      opsLiveApi
        .getOrderDetail(order.orderToken, false)
        .then((res) => {
          const detail = res.order as {
            customerNotes?: string | null;
            timeline?: Array<{ label: string; actor: string; at: string }>;
          };
          setLiveCustomerNotes(detail.customerNotes ?? null);
          if (Array.isArray(detail.timeline)) setLiveTimeline(detail.timeline);
        })
        .catch(() => undefined);
    }
  }, [order?.orderToken, order?.status, liveMode]);

  if (!order) {
    return (
      <SneakerEmptyState
        title="Order not found (HTTP 404)"
        description="The non-sequential order token does not match any active record."
        action={
          <Link
            to="/admin/orders"
            className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
          >
            Back to Product Orders
          </Link>
        }
      />
    );
  }

  const transitions = NEXT_STATUS_OPTIONS[order.status] ?? [];
  const timelineEntries = liveTimeline ?? order.timeline;
  const customerNotes = liveCustomerNotes ?? order.notes;

  const handleConfirmReveal = async () => {
    setRevealConfirmOpen(false);
    if (liveMode) {
      try {
        const res = await opsLiveApi.getOrderDetail(order.orderToken, true);
        const detail = res.order as {
          shippingContact?: {
            name?: string;
            email?: string;
            phone?: string;
            address?: string;
          };
          timeline?: Array<{ label: string; actor: string; at: string }>;
        };
        setRevealedContact({
          name: detail.shippingContact?.name ?? order.customerName,
          email: detail.shippingContact?.email ?? order.customerEmail,
          phone: detail.shippingContact?.phone ?? order.customerPhone,
          address: detail.shippingContact?.address ?? order.address,
        });
        if (Array.isArray(detail.timeline)) setLiveTimeline(detail.timeline);
        setToast(`ORDER_PII_VIEWED logged for ${order.lookupCode}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to reveal information.");
      }
      return;
    }
    logOrderPiiViewed(order.lookupCode);
    setRevealedContact({
      name: order.customerName,
      email: order.customerEmail,
      phone: order.customerPhone,
      address: order.address,
    });
    setToast(`ORDER_PII_VIEWED logged for ${order.lookupCode}.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to="/admin/orders"
            className="text-[12px] font-semibold brand-link hover:underline"
          >
            ← Back to Product Orders
          </Link>
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            <h1 className="font-mono-num text-[26px] font-bold">{order.lookupCode}</h1>
            <StatusBadge tone={ORDER_TONE[order.status]}>
              {formatOrderStatusLabel(order.status)}
            </StatusBadge>
            <StatusBadge tone="neutral">Audit Logged</StatusBadge>
          </div>
          <p className="text-[12px] font-mono text-[var(--text-muted)]">
            {formatDateWib(order.createdAt, true)} · {order.paymentChannel}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setLabelOpen((v) => !v)}
          className="no-print h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          {labelOpen ? "Hide Shipping Label" : "Print Shipping Label"}
        </button>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {labelOpen && (
        <section
          data-testid="shipping-label-preview"
          className="rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-3 text-[13px]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
            <span className="font-bold text-[15px]">
              AUS Shipping Label · {order.lookupCode}
            </span>
            <span className="font-mono text-[12px]">{formatDateWib(order.createdAt)}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] uppercase text-[var(--text-muted)]">Recipient</p>
              <p className="font-bold">{revealedContact?.name ?? "Protected"}</p>
              <p>
                {revealedContact
                  ? `${revealedContact.phone} · ${revealedContact.email}`
                  : "Reveal Information first to print contact"}
              </p>
              <p>{revealedContact?.address ?? order.province}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase text-[var(--text-muted)]">
                Courier &amp; AWB
              </p>
              <p className="font-bold">
                {order.courierName} {order.courierTier}
              </p>
              <p className="font-mono font-semibold">
                {order.awb ?? "AWB Pending Assignment"}
              </p>
              <p className="text-[12px] mt-1">
                {order.qty}× {order.skuBaseCode} (EU {order.sizeEu})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="no-print h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] font-semibold cursor-pointer"
          >
            Trigger Browser Print
          </button>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* Items + Customer Notes directly below Items */}
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[16px] font-bold">Order Items (Immutable Snapshot)</h2>
            <div className="flex items-center gap-4 pt-1">
              <img
                src={order.image}
                alt=""
                width={80}
                height={80}
                className="w-20 h-20 rounded-[var(--radius-md)] shoe-mat object-contain p-2 border border-[var(--border-subtle)]"
              />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-[15px]">{order.productName}</p>
                <p className="text-[12px] font-mono text-[var(--text-muted)]">
                  SKU {order.skuBaseCode} · {order.colorway} · EU {order.sizeEu}
                </p>
                <p className="text-[13px] mt-1">
                  Qty: <strong className="font-mono-num">{order.qty}</strong>
                </p>
              </div>
              <span className="font-mono-num text-[16px] font-semibold">
                {formatIdr(order.subtotalIdr)}
              </span>
            </div>

            <div
              data-testid="order-customer-notes"
              className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-[13px]"
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Customer Notes
              </p>
              <p className="text-[var(--text-secondary)]">
                {customerNotes || "No customer notes attached."}
              </p>
            </div>
          </section>

          {/* Reveal Information cleanly ABOVE Courier & Shipping Details */}
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
                Customer &amp; Delivery Contact
              </h2>
              {!revealedContact && (
                <button
                  type="button"
                  data-testid="detail-reveal-info-btn"
                  onClick={() => setRevealConfirmOpen(true)}
                  className="h-8 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Reveal Information
                </button>
              )}
            </div>
            {revealedContact ? (
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">{revealedContact.name}</p>
                <p className="font-mono text-[12px] text-[var(--text-secondary)]">
                  {revealedContact.email} · {revealedContact.phone}
                </p>
                <p className="text-[var(--text-secondary)]">{revealedContact.address}</p>
              </div>
            ) : (
              <div data-testid="detail-masked-contact" className="text-[var(--text-secondary)]">
                <p>Name / Phone / Email: Protected</p>
                <p className="text-[var(--text-muted)] text-[12px] mt-0.5">
                  Delivery Area: {order.province} · Revealing logs ORDER_PII_VIEWED.
                </p>
              </div>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
            <h2 className="text-[16px] font-bold">Courier &amp; Shipping Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <p className="text-[11px] uppercase text-[var(--text-muted)] font-semibold">Courier</p>
                <p className="font-semibold">
                  {order.courierName} {order.courierTier}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-[var(--text-muted)] font-semibold">Tracking / AWB</p>
                <p className="font-mono font-semibold">{order.awb ?? "Pending assignment"}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-[var(--text-muted)] font-semibold">Destination</p>
                <p className="font-semibold">{order.province}</p>
              </div>
            </div>
            <a
              href={`https://www.openstreetmap.org/?mlat=${order.coordinates.lat}&mlon=${order.coordinates.lng}#map=16/${order.coordinates.lat}/${order.coordinates.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold brand-link hover:underline"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              View Map ({order.coordinates.lat}, {order.coordinates.lng})
            </a>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[16px] font-bold">Activity &amp; Order Timeline</h2>
            <ol
              data-testid="ops-order-timeline"
              className="relative ml-2.5 border-l-2 border-[var(--border-subtle)] pl-5 space-y-4"
            >
              {timelineEntries.map((t, i) => (
                <li key={i} className="relative text-[13px]">
                  <span
                    aria-hidden="true"
                    className={`w-2.5 h-2.5 rounded-full absolute -left-[26px] top-1.5 ${
                      i === timelineEntries.length - 1
                        ? "bg-[var(--brand-primary-aa)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  />
                  <p className="font-semibold text-[var(--text-primary)]">{t.label}</p>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    <span className="font-mono">{formatDateWib(t.at, true)}</span> · {t.actor}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-4">
          {/* Forward-Only Progress Bar + Update Status */}
          <section className="no-print rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <ForwardOrderProgressBar status={order.status} />
            {role !== "developer" && transitions.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as OrderStatus)}
                  aria-label="Next order status"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                >
                  {transitions.map((st) => (
                    <option key={st} value={st}>
                      {formatOrderStatusLabel(st)}
                    </option>
                  ))}
                </select>
                {nextStatus === "shipped" && (
                  <input
                    type="text"
                    value={awb}
                    onChange={(e) => setAwb(e.target.value.toUpperCase())}
                    placeholder="AWB/Resi (e.g., SCP123456789)"
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                  />
                )}
                <button
                  type="button"
                  data-testid="detail-update-status-btn"
                  onClick={() => setConfirmOpen(true)}
                  className="w-full h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Update Status
                </button>
              </div>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2.5 text-[13px]">
            <h2 className="text-[15px] font-bold mb-1">Payment &amp; Order Summary</h2>
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono-num">{formatIdr(order.subtotalIdr)}</span>
            </div>
            <div className="flex justify-between text-[var(--status-success-ink)]">
              <span>Coupon Discount</span>
              <span className="font-mono-num">-{formatIdr(order.discountIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>Shipping ({order.courierName})</span>
              <span className="font-mono-num">{formatIdr(order.shippingFeeIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>Service Charge</span>
              <span className="font-mono-num">{formatIdr(order.serviceChargeIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>Tax (PPN)</span>
              <span className="font-mono-num">{formatIdr(order.taxIdr)}</span>
            </div>
            <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold">
              <span>Total Paid</span>
              <span className="font-mono-num">{formatIdr(order.totalIdr)}</span>
            </div>
          </section>
        </aside>
      </div>

      <TypedConfirmCrudModal
        open={revealConfirmOpen}
        onClose={() => setRevealConfirmOpen(false)}
        title={`Reveal Information · ${order.lookupCode}`}
        description="Unmasking customer delivery PII requires typed CONFIRM and writes ORDER_PII_VIEWED to ops.audit_logs."
        expectedToken="CONFIRM"
        risk="standard"
        diffs={[
          { field: "visibility", before: "Masked (Protected)", after: "Unmasked PII" },
        ]}
        onConfirm={handleConfirmReveal}
      />

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Update Status · ${order.lookupCode}`}
        description="Confirms forward-only status update and appends an immutable audit log record."
        expectedToken={order.lookupCode}
        risk={nextStatus === "cancelled" ? "destructive" : "standard"}
        diffs={[
          {
            field: "status",
            before: formatOrderStatusLabel(order.status),
            after: formatOrderStatusLabel(nextStatus),
          },
          ...(nextStatus === "shipped"
            ? [{ field: "awb", before: order.awb ?? "—", after: awb || "REQUIRED" }]
            : []),
        ]}
        onConfirm={async (typedToken) => {
          if (liveMode) {
            try {
              await opsLiveApi.transitionOrderStatus(order.orderToken, {
                targetStatus: nextStatus,
                trackingNumber: nextStatus === "shipped" ? awb : undefined,
                typedConfirmationToken: typedToken,
              });
              await refreshOrders();
              setErrorMsg(null);
              setToast(`Order ${order.lookupCode} updated to ${formatOrderStatusLabel(nextStatus)}.`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Order update failed.");
            }
            return;
          }
          if (!staffUser) return;
          const res = transitionOrderStatusMock({
            order,
            targetStatus: nextStatus,
            trackingNumber: awb,
            typedConfirmationToken: typedToken,
            actor: staffUser,
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setErrorMsg(null);
          replaceOrder(res.order, res.audit);
          setToast(`Order ${res.order.lookupCode} updated to ${formatOrderStatusLabel(res.order.status)}.`);
        }}
      />
    </div>
  );
}
