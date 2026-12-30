import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  MapPin,
  Printer,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ORDER_STATUS_RANK,
  formatOrderStatusLabel,
  formatTicketSourceBadge,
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
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  parseMultiParam,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const ORDER_TONE: Record<OrderStatus, "warning" | "success" | "info" | "danger"> = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
};

const ORDERS_PAGE_SIZE = 10;

const FORWARD_STEPS: Array<{ key: OrderStatus; label: string }> = [
  { key: "pending_payment", label: "Pending Payment" },
  { key: "paid", label: "Awaiting Packing" },
  { key: "packing", label: "Packing" },
  { key: "shipped", label: "Shipping" },
  { key: "delivered", label: "Delivered" },
];

function TicketSourceBadge({
  linkedReturnType,
}: {
  linkedReturnType?: "return" | "size_exchange" | null;
}) {
  const label = formatTicketSourceBadge(linkedReturnType);
  if (!label) return null;
  return (
    <StatusBadge tone={linkedReturnType === "size_exchange" ? "info" : "warning"}>
      {label}
    </StatusBadge>
  );
}

function OrderStatusBadges({
  status,
  paymentStatus,
}: {
  status: OrderStatus;
  paymentStatus?: string;
}) {
  const isDeliveredAndRefunded = status === "delivered" && paymentStatus === "refunded";
  return (
    <div className="flex flex-wrap items-center gap-1">
      <StatusBadge tone={ORDER_TONE[status]}>
        {formatOrderStatusLabel(status)}
      </StatusBadge>
      {isDeliveredAndRefunded && (
        <StatusBadge tone="danger">Refunded</StatusBadge>
      )}
    </div>
  );
}

/** 3A: Single forward-only Next-Step action mapping (no dropdown). */
function getOrderNextAction(order: {
  status: OrderStatus;
  canRefundViaTicket?: boolean;
}): { targetStatus: OrderStatus; label: string } | null {
  switch (order.status) {
    case "pending_payment":
      return { targetStatus: "paid", label: "Mark as Paid →" };
    case "paid":
      return { targetStatus: "packing", label: "Start Packing →" };
    case "packing":
      return { targetStatus: "shipped", label: "Mark as Shipping →" };
    case "shipped":
      return { targetStatus: "delivered", label: "Mark as Delivered →" };
    case "delivered":
      return order.canRefundViaTicket
        ? { targetStatus: "refunded", label: "Mark as Refunded →" }
        : null;
    case "cancelled":
    case "refunded":
    default:
      return null;
  }
}

function getTerminalLabel(status: OrderStatus): string | null {
  if (status === "cancelled") return "Cancelled — Final";
  if (status === "refunded") return "Refunded — Final";
  if (status === "delivered") return "Delivered — Final";
  return null;
}

function OrderProgressBar({ status }: { status: OrderStatus }) {
  const isTerminalAlt = status === "cancelled" || status === "refunded";
  const steps = isTerminalAlt
    ? [
        ...FORWARD_STEPS.slice(0, status === "refunded" ? 4 : 2),
        { key: status, label: formatOrderStatusLabel(status) },
      ]
    : FORWARD_STEPS;
  const activeRank = ORDER_STATUS_RANK[status] ?? 0;

  return (
    <div
      data-testid="forward-order-progress"
      className="space-y-2.5"
      role="region"
      aria-label="Order progress"
    >
      <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
        <span>Order Progress</span>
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
  const statusFilters = useMemo(() => parseMultiParam(searchParams.get("status")), [searchParams]);
  const ticketFlagFilters = useMemo(
    () => parseMultiParam(searchParams.get("ticketFlag")),
    [searchParams]
  );
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const sortOrder = (searchParams.get("sort") === "oldest" ? "oldest" : "newest") as
    | "newest"
    | "oldest";
  const [page, setPage] = useState(1);

  const [visibleCols, setVisibleCols] = useState({
    payment: false,
    courier: false,
    notes: false,
  });

  // Draft state for Apply-gated "Filters" popover
  const [draftFilters, setDraftFilters] = useState<{
    statuses: string[];
    dateFrom: string;
    dateTo: string;
    sort: "newest" | "oldest";
    ticketFlags: string[];
    cols: typeof visibleCols;
  }>({
    statuses: statusFilters,
    dateFrom,
    dateTo,
    sort: sortOrder,
    ticketFlags: ticketFlagFilters,
    cols: visibleCols,
  });

  const [drawerOrderToken, setDrawerOrderToken] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealedContact, setRevealedContact] = useState<{
    name: string;
    email: string;
    phone: string;
    address: string;
  } | null>(null);
  const [revealConfirmOrder, setRevealConfirmOrder] = useState<OpsOrder | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<{
    order: OpsOrder;
    nextStatus: OrderStatus;
    awb: string;
  } | null>(null);
  const [awbInput, setAwbInput] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  const drawerOrder = drawerOrderToken
    ? orders.find((o) => o.orderToken === drawerOrderToken) ?? null
    : null;

  useEffect(() => {
    setPage(1);
  }, [q, statusFilters, ticketFlagFilters, dateFrom, dateTo, sortOrder]);

  useEffect(() => {
    if (drawerOrder) {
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
    if (val && val !== "all") next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const resetAllFilters = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    const resetCols = { payment: false, courier: false, notes: false };
    setVisibleCols(resetCols);
    setDraftFilters({
      statuses: [],
      dateFrom: "",
      dateTo: "",
      sort: "newest",
      ticketFlags: [],
      cols: resetCols,
    });
  };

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
        setToast(`Customer contact details revealed for ${order.lookupCode}.`);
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
    setToast(`Customer contact details revealed for ${order.lookupCode}.`);
  };

  const filtered = useMemo(() => {
    const queryLower = q.trim().toLowerCase();
    const list = orders.filter((o) => {
      if (statusFilters.length > 0) {
        const matchesStatus =
          statusFilters.includes(o.status) ||
          (statusFilters.includes("refunded") && o.paymentStatus === "refunded");
        if (!matchesStatus) return false;
      }
      if (ticketFlagFilters.length > 0) {
        const matchesFlag =
          (ticketFlagFilters.includes("storefront_only") && !o.linkedReturnType) ||
          (ticketFlagFilters.includes("ticket_return") && o.linkedReturnType === "return") ||
          (ticketFlagFilters.includes("ticket_size_exchange") &&
            o.linkedReturnType === "size_exchange");
        if (!matchesFlag) return false;
      }
      if (dateFrom && o.createdAt.slice(0, 10) < dateFrom) return false;
      if (dateTo && o.createdAt.slice(0, 10) > dateTo) return false;
      if (
        queryLower &&
        !o.lookupCode.toLowerCase().includes(queryLower) &&
        !o.productName.toLowerCase().includes(queryLower) &&
        !o.skuBaseCode.toLowerCase().includes(queryLower) &&
        !o.province.toLowerCase().includes(queryLower) &&
        !o.courierName.toLowerCase().includes(queryLower) &&
        !(o.awb ?? "").toLowerCase().includes(queryLower) &&
        !(o.linkedReturnCode ?? "").toLowerCase().includes(queryLower) &&
        !(o.linkedTicketCode ?? "").toLowerCase().includes(queryLower)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return sortOrder === "oldest" ? diff : -diff;
    });
  }, [orders, q, statusFilters, ticketFlagFilters, dateFrom, dateTo, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / ORDERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedOrders = filtered.slice(
    (safePage - 1) * ORDERS_PAGE_SIZE,
    safePage * ORDERS_PAGE_SIZE
  );

  const activeMoreFilterCount =
    statusFilters.length +
    ticketFlagFilters.length +
    (dateFrom || dateTo ? 1 : 0) +
    (sortOrder === "oldest" ? 1 : 0) +
    (visibleCols.payment || visibleCols.courier || visibleCols.notes ? 1 : 0);

  const hasDraftChanges =
    serializeMultiParam(draftFilters.statuses) !== serializeMultiParam(statusFilters) ||
    draftFilters.dateFrom !== dateFrom ||
    draftFilters.dateTo !== dateTo ||
    draftFilters.sort !== sortOrder ||
    serializeMultiParam(draftFilters.ticketFlags) !== serializeMultiParam(ticketFlagFilters) ||
    draftFilters.cols.payment !== visibleCols.payment ||
    draftFilters.cols.courier !== visibleCols.courier ||
    draftFilters.cols.notes !== visibleCols.notes;

  const isContactRevealed =
    drawerOrder && revealedToken === drawerOrder.orderToken && revealedContact;
  const drawerNextAction = drawerOrder ? getOrderNextAction(drawerOrder) : null;
  const drawerTerminalLabel = drawerOrder ? getTerminalLabel(drawerOrder.status) : null;

  return (
    <div className="space-y-5">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
          Product Orders
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Manage storefront orders and support-ticket review orders in one workspace. Customer contact details stay protected until you confirm to reveal them.
        </p>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { t: "Total Orders", v: String(orders.length), badge: null },
          {
            t: "Awaiting Packing",
            v: String(orders.filter((o) => o.status === "paid").length),
            badge: { tone: "warning" as const, text: "Paid" },
          },
          {
            t: "Shipping",
            v: String(orders.filter((o) => o.status === "shipped").length),
            badge: { tone: "info" as const, text: "In transit" },
          },
          {
            t: "Delivered",
            v: String(orders.filter((o) => o.status === "delivered").length),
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
                  description="Total orders currently tracked in the active operations ledger."
                />
              )}
            </div>
            <p className="font-mono-num text-[24px] font-extrabold mt-1">{k.v}</p>
          </div>
        ))}
      </div>

      {/* Search + Smooth Apply-Gated "Filters" Popover */}
      <div className="flex flex-wrap items-center gap-2.5">
        <AdminSearchAutocomplete
          ariaLabel="Search product orders"
          value={q}
          onChange={(next) => setParam("q", next)}
          suggestions={orders.map(
            (o): AutocompleteSuggestion => ({
              id: `ord-${o.orderToken}`,
              value: o.lookupCode,
              label: o.lookupCode,
              meta: `${o.productName} · ${o.skuBaseCode}${o.linkedTicketCode ? ` · ${o.linkedTicketCode}` : ""}`,
              keywords: [
                o.productName,
                o.skuBaseCode,
                o.courierName,
                o.awb ?? "",
                o.linkedTicketCode ?? "",
                o.linkedReturnCode ?? "",
              ],
            })
          )}
          placeholder="Search order code, sneaker, SKU, courier, AWB, or ticket code..."
          testId="orders-search-input"
          className="relative flex-1 min-w-[220px]"
        />

        <FilterPopover
          label="Filters"
          title="Orders Filters"
          testId="orders-more-filters-btn"
          activeCount={activeMoreFilterCount}
          hasDraftChanges={hasDraftChanges}
          onOpen={() =>
            setDraftFilters({
              statuses: statusFilters,
              dateFrom,
              dateTo,
              sort: sortOrder,
              ticketFlags: ticketFlagFilters,
              cols: visibleCols,
            })
          }
          onApply={() => {
            const next = new URLSearchParams(searchParams);
            const entries: Array<[string, string]> = [
              ["status", serializeMultiParam(draftFilters.statuses)],
              ["dateFrom", draftFilters.dateFrom],
              ["dateTo", draftFilters.dateTo],
              ["sort", draftFilters.sort === "oldest" ? "oldest" : ""],
              ["ticketFlag", serializeMultiParam(draftFilters.ticketFlags)],
            ];
            for (const [k, v] of entries) {
              if (v) next.set(k, v);
              else next.delete(k);
            }
            setSearchParams(next, { replace: true });
            setVisibleCols(draftFilters.cols);
          }}
          onReset={resetAllFilters}
        >
          <fieldset className="space-y-1.5">
            <legend className="font-medium block mb-1">Column View</legend>
            <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              {(
                [
                  ["payment", "Payment Channel"],
                  ["courier", "Courier & AWB"],
                  ["notes", "Customer Notes"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftFilters.cols[key]}
                    onChange={(e) =>
                      setDraftFilters((d) => ({
                        ...d,
                        cols: { ...d.cols, [key]: e.target.checked },
                      }))
                    }
                    className="accent-[var(--brand-primary-aa)]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <FilterChecklistGroup
            label="Order Status"
            testIdPrefix="orders-filter-status"
            selected={draftFilters.statuses}
            onChange={(statuses) => setDraftFilters((d) => ({ ...d, statuses }))}
            options={[
              { value: "pending_payment", label: "Pending Payment" },
              { value: "paid", label: "Awaiting Packing" },
              { value: "packing", label: "Packing" },
              { value: "shipped", label: "Shipping" },
              { value: "delivered", label: "Delivered" },
              { value: "cancelled", label: "Cancelled" },
              { value: "refunded", label: "Refunded" },
            ]}
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="font-medium block mb-1">From Date</span>
              <input
                type="date"
                aria-label="Filter orders from date"
                value={draftFilters.dateFrom}
                onChange={(e) =>
                  setDraftFilters((d) => ({ ...d, dateFrom: e.target.value }))
                }
                className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
              />
            </label>
            <label className="block">
              <span className="font-medium block mb-1">To Date</span>
              <input
                type="date"
                aria-label="Filter orders to date"
                value={draftFilters.dateTo}
                onChange={(e) =>
                  setDraftFilters((d) => ({ ...d, dateTo: e.target.value }))
                }
                className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
              />
            </label>
          </div>

          <label className="block">
            <span className="font-medium block mb-1">Sort Order</span>
            <select
              value={draftFilters.sort}
              onChange={(e) =>
                setDraftFilters((d) => ({
                  ...d,
                  sort: e.target.value === "oldest" ? "oldest" : "newest",
                }))
              }
              aria-label="Sort incoming orders"
              data-testid="orders-sort-select"
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
            </select>
          </label>

          <FilterChecklistGroup
            label="Order Source / Ticket Flag"
            testIdPrefix="orders-filter-ticket-flag"
            selected={draftFilters.ticketFlags}
            onChange={(ticketFlags) => setDraftFilters((d) => ({ ...d, ticketFlags }))}
            options={[
              { value: "storefront_only", label: "Standard Storefront" },
              { value: "ticket_return", label: "Via Support Ticket (Return)" },
              { value: "ticket_size_exchange", label: "Via Support Ticket (Size Exchange)" },
            ]}
          />
        </FilterPopover>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {pagedOrders.length === 0 ? (
        <SneakerEmptyState
          title="No orders match filters"
          description="Clear search or filter options to inspect orders in this tab."
          action={
            activeMoreFilterCount > 0 || q ? (
              <button
                type="button"
                onClick={resetAllFilters}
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
                  <th className="py-3 px-4 font-semibold">Status &amp; Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedOrders.map((o) => (
                  <tr
                    key={o.orderToken}
                    data-testid={`order-row-${o.lookupCode}`}
                    onClick={() => setDrawerOrderToken(o.orderToken)}
                    className={`h-[64px] cursor-pointer transition-colors ${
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
                      <div className="flex flex-col items-start gap-1">
                        <OrderStatusBadges
                          status={o.status}
                          paymentStatus={o.paymentStatus}
                        />
                        <TicketSourceBadge linkedReturnType={o.linkedReturnType} />
                        {o.couponCode ? (
                          <StatusBadge tone="success">
                            Coupon {o.couponCode}
                          </StatusBadge>
                        ) : o.isFlashSale ? (
                          <StatusBadge tone="warning">
                            Flash Sale
                          </StatusBadge>
                        ) : null}
                        {(o.linkedReturnCode || o.linkedTicketCode) && (
                          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                            {[o.linkedReturnCode, o.linkedTicketCode].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </div>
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
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono-num text-[18px] font-bold">
                      {drawerOrder.lookupCode}
                    </h2>
                    <OrderStatusBadges
                      status={drawerOrder.status}
                      paymentStatus={drawerOrder.paymentStatus}
                    />
                    <TicketSourceBadge linkedReturnType={drawerOrder.linkedReturnType} />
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
                  <OrderProgressBar status={drawerOrder.status} />
                  {role !== "developer" && drawerNextAction?.targetStatus === "shipped" && (
                    <input
                      type="text"
                      aria-label="AWB tracking number"
                      value={awbInput}
                      onChange={(e) => setAwbInput(e.target.value.toUpperCase())}
                      placeholder="Enter AWB/resi (e.g., JNE0084927164ID)"
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px]"
                    />
                  )}
                  {drawerTerminalLabel && !drawerNextAction && (
                    <StatusBadge
                      tone={drawerOrder.status === "delivered" ? "success" : "danger"}
                    >
                      {drawerTerminalLabel}
                    </StatusBadge>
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
                {role !== "developer" && drawerNextAction ? (
                  <button
                    type="button"
                    data-testid="drawer-next-step-btn"
                    onClick={() => {
                      setErrorMsg(null);
                      setConfirmTarget({
                        order: drawerOrder,
                        nextStatus: drawerNextAction.targetStatus,
                        awb: awbInput,
                      });
                    }}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold cursor-pointer"
                  >
                    {drawerNextAction.label}
                  </button>
                ) : (
                  <span className="text-[12px] text-[var(--text-muted)] font-medium">
                    {drawerTerminalLabel ?? "Read-only view"}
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

      {revealConfirmOrder && (
        <TypedConfirmCrudModal
          open
          onClose={() => setRevealConfirmOrder(null)}
          title={`Reveal Information · ${revealConfirmOrder.lookupCode}`}
          description="Revealing recipient contact details will be recorded in the order audit history."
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
          description="Every order status update requires typed confirmation and records an audit entry."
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
              `Updated ${res.order.lookupCode} to ${formatOrderStatusLabel(res.order.status)}.`
            );
          }}
        />
      )}
    </div>
  );
}

/** Dedicated 2-Column Product Order Detail Page (3A single Next-Step Action Button). */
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
  const [confirmTargetStatus, setConfirmTargetStatus] = useState<OrderStatus | null>(null);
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
  const [liveItems, setLiveItems] = useState<
    Array<{
      id: string;
      productName: string;
      colorway: string;
      sizeEu: number;
      quantity: number;
      unitPriceIdr: number;
      itemNote: string;
    }> | null
  >(null);
  const [liveTicketMeta, setLiveTicketMeta] = useState<{
    linkedReturnCode?: string | null;
    linkedReturnType?: "return" | "size_exchange" | null;
    linkedReturnStatus?: string | null;
    linkedTicketCode?: string | null;
    canRefundViaTicket?: boolean;
    couponCode?: string | null;
    discountAmountIdr?: number;
    isFlashSale?: boolean;
    flashSaleTitle?: string | null;
    flashSaleDiscountPercent?: number | null;
    flashSaleSavingsIdr?: number;
    merchandiseSubtotalIdr?: number;
    shippingFeeIdr?: number;
    serviceChargeAmountIdr?: number;
    taxAmountIdr?: number;
    totalPaymentIdr?: number;
  } | null>(null);

  const [awb, setAwb] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    setAwb(order.awb ?? "");
    setRevealedContact(null);
    setLiveTicketMeta(null);
    setLiveCustomerNotes(null);
    setLiveItems(null);
    if (liveMode) {
      opsLiveApi
        .getOrderDetail(order.orderToken, false)
        .then((res) => {
          const detail = res.order as {
            customerNotes?: string | null;
            items?: Array<{
              id: string;
              productName: string;
              colorway: string;
              sizeEu: number;
              quantity: number;
              unitPriceIdr: number;
              itemNote: string;
            }>;
            timeline?: Array<{ label: string; actor: string; at: string }>;
            linkedReturnCode?: string | null;
            linkedReturnType?: "return" | "size_exchange" | null;
            linkedReturnStatus?: string | null;
            linkedTicketCode?: string | null;
            canRefundViaTicket?: boolean;
            couponCode?: string | null;
            discountAmountIdr?: number;
            isFlashSale?: boolean;
            flashSaleTitle?: string | null;
            flashSaleDiscountPercent?: number | null;
            flashSaleSavingsIdr?: number;
            merchandiseSubtotalIdr?: number;
            shippingFeeIdr?: number;
            serviceChargeAmountIdr?: number;
            taxAmountIdr?: number;
            totalPaymentIdr?: number;
          };
          setLiveCustomerNotes(detail.customerNotes ?? null);
          if (Array.isArray(detail.items)) setLiveItems(detail.items);
          if (Array.isArray(detail.timeline)) setLiveTimeline(detail.timeline);
          setLiveTicketMeta({
            linkedReturnCode: detail.linkedReturnCode ?? null,
            linkedReturnType: detail.linkedReturnType ?? null,
            linkedReturnStatus: detail.linkedReturnStatus ?? null,
            linkedTicketCode: detail.linkedTicketCode ?? null,
            canRefundViaTicket: Boolean(detail.canRefundViaTicket),
            couponCode: detail.couponCode ?? null,
            discountAmountIdr: typeof detail.discountAmountIdr === "number" ? detail.discountAmountIdr : undefined,
            isFlashSale: Boolean(detail.isFlashSale),
            flashSaleTitle: detail.flashSaleTitle ?? null,
            flashSaleDiscountPercent:
              typeof detail.flashSaleDiscountPercent === "number" ? detail.flashSaleDiscountPercent : null,
            flashSaleSavingsIdr:
              typeof detail.flashSaleSavingsIdr === "number" ? detail.flashSaleSavingsIdr : undefined,
            merchandiseSubtotalIdr:
              typeof detail.merchandiseSubtotalIdr === "number" ? detail.merchandiseSubtotalIdr : undefined,
            shippingFeeIdr:
              typeof detail.shippingFeeIdr === "number" ? detail.shippingFeeIdr : undefined,
            serviceChargeAmountIdr:
              typeof detail.serviceChargeAmountIdr === "number" ? detail.serviceChargeAmountIdr : undefined,
            taxAmountIdr:
              typeof detail.taxAmountIdr === "number" ? detail.taxAmountIdr : undefined,
            totalPaymentIdr:
              typeof detail.totalPaymentIdr === "number" ? detail.totalPaymentIdr : undefined,
          });
        })
        .catch(() => undefined);
    }
  }, [order?.orderToken, order?.status, liveMode]);

  if (!order) {
    return (
      <SneakerEmptyState
        title="Order not found (HTTP 404)"
        description="The order token does not match any active record."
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

  const effectiveReturnType = liveTicketMeta?.linkedReturnType ?? order.linkedReturnType ?? null;
  const effectiveReturnCode = liveTicketMeta?.linkedReturnCode ?? order.linkedReturnCode ?? null;
  const effectiveTicketCode = liveTicketMeta?.linkedTicketCode ?? order.linkedTicketCode ?? null;
  const canRefundViaTicket = liveTicketMeta?.canRefundViaTicket ?? Boolean(order.canRefundViaTicket);
  const effectiveCouponCode = liveTicketMeta?.couponCode ?? order.couponCode ?? null;
  const effectiveDiscountIdr = liveTicketMeta?.discountAmountIdr ?? order.discountIdr;
  const effectiveIsFlashSale = !effectiveCouponCode && (liveTicketMeta?.isFlashSale ?? Boolean(order.isFlashSale));
  const effectiveFlashSaleTitle = liveTicketMeta?.flashSaleTitle ?? order.flashSaleTitle ?? null;
  const effectiveFlashSalePct = liveTicketMeta?.flashSaleDiscountPercent ?? order.flashSaleDiscountPercent ?? null;
  const effectiveFlashSaleSavingsIdr = liveTicketMeta?.flashSaleSavingsIdr ?? order.flashSaleSavingsIdr ?? 0;
  const effectiveSubtotalIdr = liveTicketMeta?.merchandiseSubtotalIdr ?? order.subtotalIdr;
  const effectiveShippingFeeIdr = liveTicketMeta?.shippingFeeIdr ?? order.shippingFeeIdr;
  const effectiveServiceChargeIdr = liveTicketMeta?.serviceChargeAmountIdr ?? order.serviceChargeIdr;
  const effectiveTaxIdr = liveTicketMeta?.taxAmountIdr ?? order.taxIdr;
  const effectiveTotalIdr = liveTicketMeta?.totalPaymentIdr ?? order.totalIdr;
  const nextAction = getOrderNextAction({ status: order.status, canRefundViaTicket });
  const terminalLabel = getTerminalLabel(order.status);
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
        setToast(`Customer contact details revealed for ${order.lookupCode}.`);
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
    setToast(`Customer contact details revealed for ${order.lookupCode}.`);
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
            <OrderStatusBadges status={order.status} paymentStatus={order.paymentStatus} />
            <TicketSourceBadge linkedReturnType={effectiveReturnType} />
          </div>
          <p className="text-[12px] font-mono text-[var(--text-muted)]">
            {formatDateWib(order.createdAt, true)} · {order.paymentChannel}
            {effectiveReturnCode ? ` · Return ${effectiveReturnCode}` : ""}
            {effectiveTicketCode ? ` · Ticket ${effectiveTicketCode}` : ""}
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
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[16px] font-bold">Order Items (Immutable Snapshot)</h2>
            <div className="divide-y divide-[var(--border-subtle)]">
              {(liveMode && liveItems && liveItems.length > 0
                ? liveItems.map((it) => ({
                    key: it.id,
                    productName: it.productName,
                    skuBaseCode: order.skuBaseCode,
                    colorway: it.colorway,
                    sizeEu: it.sizeEu,
                    qty: it.quantity,
                    lineTotalIdr: it.unitPriceIdr * it.quantity,
                    itemNote: it.itemNote,
                    image: order.image,
                  }))
                : order.items && order.items.length > 0
                  ? order.items.map((it, idx) => ({
                      key: it.id ?? `${order.orderToken}-${idx}`,
                      productName: it.productName,
                      skuBaseCode: it.skuBaseCode ?? order.skuBaseCode,
                      colorway: it.colorway,
                      sizeEu: it.sizeEu,
                      qty: it.qty,
                      lineTotalIdr: it.unitPriceIdr * it.qty,
                      itemNote: it.itemNote ?? "",
                      image: it.image ?? order.image,
                    }))
                  : [
                      {
                        key: order.orderToken,
                        productName: order.productName,
                        skuBaseCode: order.skuBaseCode,
                        colorway: order.colorway,
                        sizeEu: order.sizeEu,
                        qty: order.qty,
                        lineTotalIdr: effectiveSubtotalIdr,
                        itemNote: "",
                        image: order.image,
                      },
                    ]
              ).map((item) => (
                <div
                  key={item.key}
                  data-testid="ops-order-detail-item"
                  className="py-3 first:pt-0 last:pb-0 flex items-center gap-4"
                >
                  <img
                    src={item.image}
                    alt=""
                    width={80}
                    height={80}
                    className="w-20 h-20 rounded-[var(--radius-md)] shoe-mat object-contain p-2 border border-[var(--border-subtle)] shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-[15px]">{item.productName}</p>
                    <p className="text-[12px] font-mono text-[var(--text-muted)]">
                      SKU {item.skuBaseCode} · {item.colorway || "—"} · EU {item.sizeEu}
                    </p>
                    <p className="text-[13px] mt-1">
                      Qty: <strong className="font-mono-num">{item.qty}</strong>
                    </p>
                    {item.itemNote && (
                      <p className="text-[12px] text-[var(--text-muted)] italic mt-0.5">
                        Note: {item.itemNote}
                      </p>
                    )}
                  </div>
                  <span className="font-mono-num text-[16px] font-semibold whitespace-nowrap">
                    {formatIdr(item.lineTotalIdr)}
                  </span>
                </div>
              ))}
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
                  Delivery Area: {order.province} · Confirm to reveal full delivery details.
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
          {/* 3A: Order Progress card — zero status dropdown, zero "Forward Only", single Next-Step Action Button */}
          <section
            data-testid="order-progress-card"
            className="no-print rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <OrderProgressBar status={order.status} />

            {role !== "developer" && nextAction ? (
              <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                {nextAction.targetStatus === "shipped" && (
                  <input
                    type="text"
                    aria-label="AWB tracking number"
                    value={awb}
                    onChange={(e) => setAwb(e.target.value.toUpperCase())}
                    placeholder="AWB/Resi (e.g., SCP123456789)"
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                  />
                )}
                <button
                  type="button"
                  data-testid="detail-next-step-btn"
                  onClick={() => setConfirmTargetStatus(nextAction.targetStatus)}
                  className="w-full h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  {nextAction.label}
                </button>
                {order.status === "pending_payment" && (
                  <button
                    type="button"
                    data-testid="detail-cancel-order-btn"
                    onClick={() => setConfirmTargetStatus("cancelled")}
                    className="w-full h-9 px-4 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12.5px] font-semibold cursor-pointer hover:bg-[var(--status-danger-bg)]/50"
                  >
                    Cancel Order
                  </button>
                )}
              </div>
            ) : (
              <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                {terminalLabel && (
                  <StatusBadge
                    tone={order.status === "delivered" ? "success" : "danger"}
                  >
                    {terminalLabel}
                  </StatusBadge>
                )}
                <TicketSourceBadge linkedReturnType={effectiveReturnType} />
              </div>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2.5 text-[13px]">
            <h2 className="text-[15px] font-bold mb-1">Payment &amp; Order Summary</h2>
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono-num">{formatIdr(effectiveSubtotalIdr)}</span>
            </div>
            {effectiveCouponCode || effectiveDiscountIdr > 0 ? (
              <div
                data-testid="order-coupon-summary"
                className="flex justify-between text-[var(--status-success-ink)]"
              >
                <span>
                  Coupon Discount{effectiveCouponCode ? ` (${effectiveCouponCode})` : ""}
                </span>
                <span className="font-mono-num">-{formatIdr(effectiveDiscountIdr)}</span>
              </div>
            ) : effectiveIsFlashSale ? (
              <div
                data-testid="order-flash-sale-summary"
                className="rounded-[var(--radius-sm)] border border-[var(--status-warning-ink)]/25 bg-[var(--status-warning-bg)]/40 px-2.5 py-2 space-y-0.5 text-[12px]"
              >
                <div className="flex justify-between font-semibold text-[var(--status-warning-ink)]">
                  <span>
                    Flash Sale{effectiveFlashSalePct ? ` (-${effectiveFlashSalePct}%)` : ""}
                  </span>
                  <span className="font-mono-num">
                    {effectiveFlashSaleSavingsIdr > 0
                      ? `-${formatIdr(effectiveFlashSaleSavingsIdr)}`
                      : "Applied"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {effectiveFlashSaleTitle ?? "Active Flash Drop"} · Non-stackable (no coupon)
                </p>
              </div>
            ) : (
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>Coupon Discount</span>
                <span className="font-mono-num">-{formatIdr(0)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Shipping ({order.courierName})</span>
              <span className="font-mono-num">{formatIdr(effectiveShippingFeeIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>Service Charge</span>
              <span className="font-mono-num">{formatIdr(effectiveServiceChargeIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>Tax (PPN)</span>
              <span className="font-mono-num">{formatIdr(effectiveTaxIdr)}</span>
            </div>
            <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold">
              <span>Total Paid</span>
              <span className="font-mono-num">{formatIdr(effectiveTotalIdr)}</span>
            </div>
          </section>
        </aside>
      </div>

      <TypedConfirmCrudModal
        open={revealConfirmOpen}
        onClose={() => setRevealConfirmOpen(false)}
        title={`Reveal Information · ${order.lookupCode}`}
        description="Confirming reveals the recipient delivery contact details and records this view."
        expectedToken="CONFIRM"
        risk="standard"
        diffs={[
          { field: "visibility", before: "Masked (Protected)", after: "Unmasked PII" },
        ]}
        onConfirm={handleConfirmReveal}
      />

      {confirmTargetStatus && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTargetStatus(null)}
          title={`Update Status · ${order.lookupCode}`}
          description="Confirming advances the order status and appends an audit history record."
          expectedToken={order.lookupCode}
          risk={confirmTargetStatus === "cancelled" ? "destructive" : "standard"}
          diffs={[
            {
              field: "status",
              before: formatOrderStatusLabel(order.status),
              after: formatOrderStatusLabel(confirmTargetStatus),
            },
            ...(confirmTargetStatus === "shipped"
              ? [{ field: "awb", before: order.awb ?? "—", after: awb || "REQUIRED" }]
              : []),
          ]}
          onConfirm={async (typedToken) => {
            const target = confirmTargetStatus;
            setConfirmTargetStatus(null);
            if (liveMode) {
              try {
                await opsLiveApi.transitionOrderStatus(order.orderToken, {
                  targetStatus: target,
                  trackingNumber: target === "shipped" ? awb : undefined,
                  typedConfirmationToken: typedToken,
                });
                await refreshOrders();
                setErrorMsg(null);
                setToast(`Order ${order.lookupCode} updated to ${formatOrderStatusLabel(target)}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Order update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = transitionOrderStatusMock({
              order,
              targetStatus: target,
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
      )}
    </div>
  );
}
