import {
  ArrowRight,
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
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  VALID_ORDER_TRANSITIONS as NEXT_STATUS_OPTIONS,
  type OrderStatus,
} from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  StatusBadge,
  TableSkeleton,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import type { OpsOrder } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { transitionOrderStatusMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const ORDER_TONE = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
} as const;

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
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "";
  const paymentFilter = searchParams.get("payment") || "";
  const dateRangeFilter = searchParams.get("range") || "all";

  const [drawerOrderToken, setDrawerOrderToken] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealedContact, setRevealedContact] = useState<{
    name: string;
    email: string;
    phone: string;
    address: string;
  } | null>(null);
  const [columnViewExpanded, setColumnViewExpanded] = useState(false);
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
    if (drawerOrder) {
      const nextChoices = NEXT_STATUS_OPTIONS[drawerOrder.status];
      setTargetStatus(nextChoices[0] ?? drawerOrder.status);
      setAwbInput(drawerOrder.awb ?? "");
      // Contact stays strictly masked by default when opening another order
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

  const handleRevealContact = async (order: OpsOrder) => {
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
        setErrorMsg(err instanceof Error ? err.message : "Failed to reveal contact.");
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

  const filtered = orders.filter((o) => {
    if (statusFilter && o.status !== statusFilter) return false;
    if (
      paymentFilter &&
      o.paymentChannel.toLowerCase() !== paymentFilter.toLowerCase()
    ) {
      return false;
    }
    if (dateRangeFilter !== "all") {
      const days = dateRangeFilter === "7d" ? 7 : 30;
      const cutoff = new Date("2026-12-24T00:00:00Z").getTime() - days * 86_400_000;
      if (Date.parse(o.createdAt) < cutoff) return false;
    }
    if (
      q.trim() &&
      !o.lookupCode.toLowerCase().includes(q.toLowerCase()) &&
      !o.productName.toLowerCase().includes(q.toLowerCase()) &&
      !o.province.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const canExportBulk = role === "admin_manager" || role === "developer";
  const hasFilters = Boolean(
    q || statusFilter || paymentFilter || dateRangeFilter !== "all"
  );
  const paymentChannels = Array.from(new Set(orders.map((o) => o.paymentChannel)));
  const isContactRevealed =
    drawerOrder && revealedToken === drawerOrder.orderToken && revealedContact;

  return (
    <div className="space-y-5">
      {/* Header — strictly omits "+ Create Order" per locked decision C1 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Orders Triage
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Hybrid master table · 480px preview drawer. Viewing contact details logs ORDER_PII_VIEWED.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExportBulk && (
            <Link
              to="/admin/reports"
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center"
            >
              Export via Reports
            </Link>
          )}
          <button
            type="button"
            data-testid="orders-column-view-toggle"
            aria-pressed={columnViewExpanded}
            onClick={() => setColumnViewExpanded((v) => !v)}
            className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              columnViewExpanded
                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                : "border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
            }`}
          >
            <Columns3 className="w-4 h-4" aria-hidden="true" />
            Column View
          </button>
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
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
            t: "In Transit",
            v: String(orders.filter((o) => o.status === "shipped").length),
            f: "status = 'shipped'",
            badge: { tone: "info" as const, text: "Shipped" },
          },
          {
            t: "Delivered",
            v: String(orders.filter((o) => o.status === "delivered").length),
            f: "status = 'delivered'",
            badge: { tone: "success" as const, text: "Done" },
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
                  description={`Snapshotted count for ${k.t}.`}
                  formula={k.f}
                />
              )}
            </div>
            <p className="font-mono-num text-[24px] font-extrabold mt-1">{k.v}</p>
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search order code or province"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search order code, sneaker, or province..."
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
          <option value="paid">Paid</option>
          <option value="packing">Packing</option>
          <option value="shipped">Shipped</option>
          <option value="delivered">Delivered</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={dateRangeFilter}
          onChange={(e) => setParam("range", e.target.value === "all" ? "" : e.target.value)}
          aria-label="Filter date range"
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="all">Date Range</option>
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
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

      {moreFiltersOpen && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center gap-3 text-[13px]">
          <label className="flex items-center gap-2 font-medium">
            <span className="text-[12px] text-[var(--text-secondary)]">Payment Channel</span>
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
        </div>
      )}

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Staff Session Required"
          actionLabel="Return"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "loading" ? (
        <TableSkeleton rows={6} />
      ) : stateMode === "empty" || filtered.length === 0 ? (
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
        <div
          tabIndex={0}
          role="region"
          aria-label="Orders table"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto"
        >
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">Order Code</th>
                <th className="py-3 px-4 font-semibold">Product</th>
                <th className="py-3 px-4 font-semibold">Customer</th>
                {columnViewExpanded && (
                  <>
                    <th className="py-3 px-4 font-semibold">Payment</th>
                    <th className="py-3 px-4 font-semibold">Courier / AWB</th>
                  </>
                )}
                <th className="py-3 px-4 font-semibold">Date (WIB)</th>
                <th className="py-3 px-4 font-semibold text-right">Total</th>
                <th className="py-3 px-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((o) => (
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
                        <p className="text-[11px] text-[var(--text-muted)]">
                          EU {o.sizeEu}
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
                  {columnViewExpanded && (
                    <>
                      <td className="px-4 whitespace-nowrap text-[var(--text-secondary)]">
                        {o.paymentChannel}
                      </td>
                      <td className="px-4 whitespace-nowrap font-mono text-[12px] text-[var(--text-secondary)]">
                        {o.courierName} {o.courierTier}
                        {o.awb ? ` · ${o.awb}` : ""}
                      </td>
                    </>
                  )}
                  <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                    {formatDateWib(o.createdAt)}
                  </td>
                  <td className="px-4 font-mono-num text-right whitespace-nowrap font-semibold">
                    {formatIdr(o.totalIdr)}
                  </td>
                  <td className="px-4">
                    <StatusBadge tone={ORDER_TONE[o.status]}>
                      {o.status.replace("_", " ")}
                    </StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 480px Slide-Over Preview Drawer */}
      <AnimatePresence>
        {drawerOrder && stateMode === "populated" && (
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
                      {drawerOrder.status.replace("_", " ")}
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
                <section className="space-y-2 pb-4 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Shipping Contact (ORDER_PII_VIEWED Logged)
                    </p>
                    {!isContactRevealed && (
                      <button
                        type="button"
                        data-testid="drawer-reveal-contact-btn"
                        onClick={() => void handleRevealContact(drawerOrder)}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" aria-hidden="true" />
                        Reveal Contact
                      </button>
                    )}
                  </div>
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">Customer</p>
                    {isContactRevealed ? (
                      <>
                        <p className="text-[var(--text-primary)] font-medium">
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
                  <div className="pt-1">
                    <p className="font-semibold text-[var(--text-primary)]">Courier</p>
                    <p className="text-[12px] font-mono text-[var(--text-secondary)]">
                      {drawerOrder.courierName} {drawerOrder.courierTier} ·{" "}
                      {drawerOrder.awb ? `AWB ${drawerOrder.awb}` : "Pending AWB"}
                    </p>
                  </div>
                </section>

                <section className="space-y-2 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                    Item (Read-Only)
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
                </section>

                {role !== "developer" &&
                  NEXT_STATUS_OPTIONS[drawerOrder.status].length > 0 && (
                    <section className="space-y-2.5 pb-4 border-b border-[var(--border-subtle)]">
                      <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--text-muted)]">
                        Fulfillment Transition
                      </p>
                      <select
                        aria-label="Target order status"
                        value={targetStatus}
                        onChange={(e) => setTargetStatus(e.target.value as OrderStatus)}
                        className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                      >
                        {NEXT_STATUS_OPTIONS[drawerOrder.status].map((st) => (
                          <option key={st} value={st}>
                            Move to: {st.replace("_", " ")}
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
                    </section>
                  )}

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
                NEXT_STATUS_OPTIONS[drawerOrder.status].length > 0 ? (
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

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Update Status · ${confirmTarget.order.lookupCode}`}
          description="Every order status override requires typed confirmation and logs an immutable audit entry."
          expectedToken={confirmTarget.order.lookupCode}
          risk={confirmTarget.nextStatus === "cancelled" ? "destructive" : "standard"}
          diffs={[
            {
              field: "status",
              before: confirmTarget.order.status,
              after: confirmTarget.nextStatus,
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
                  `Updated ${confirmTarget.order.lookupCode} to ${confirmTarget.nextStatus}.`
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
              `Updated ${res.order.lookupCode} to ${res.order.status} & logged ${res.audit.action}.`
            );
          }}
        />
      )}
    </div>
  );
}

/** Dedicated 2-Column Order Detail Page (68/32 layout). */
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
  const [nextStatus, setNextStatus] = useState<OrderStatus>("packing");
  const [awb, setAwb] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const loggedRef = useRef<string | null>(null);

  useEffect(() => {
    if (order) {
      const choices = NEXT_STATUS_OPTIONS[order.status];
      setNextStatus(choices[0] ?? order.status);
      setAwb(order.awb ?? "");
      if (loggedRef.current !== order.orderToken) {
        loggedRef.current = order.orderToken;
        logOrderPiiViewed(order.lookupCode);
      }
    }
  }, [order?.orderToken, order?.status, logOrderPiiViewed]);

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
            Back to Orders
          </Link>
        }
      />
    );
  }

  const transitions = NEXT_STATUS_OPTIONS[order.status];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to="/admin/orders"
            className="text-[12px] font-semibold brand-link hover:underline"
          >
            ← Back to Orders
          </Link>
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            <h1 className="font-mono-num text-[26px] font-bold">{order.lookupCode}</h1>
            <StatusBadge tone={ORDER_TONE[order.status]}>
              {order.status.replace("_", " ")}
            </StatusBadge>
            <StatusBadge tone="neutral">ORDER_PII_VIEWED Logged</StatusBadge>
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
              <p className="font-bold">{order.customerName}</p>
              <p>
                {order.customerPhone} · {order.customerEmail}
              </p>
              <p>{order.address}</p>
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
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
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
          </section>

          {role !== "developer" && transitions.length > 0 && (
            <section className="no-print rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <h2 className="text-[16px] font-bold">Fulfillment Transition</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as OrderStatus)}
                  aria-label="Next fulfillment status"
                  className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                >
                  {transitions.map((st) => (
                    <option key={st} value={st}>
                      {st.replace("_", " ")}
                    </option>
                  ))}
                </select>
                {nextStatus === "shipped" && (
                  <input
                    type="text"
                    value={awb}
                    onChange={(e) => setAwb(e.target.value.toUpperCase())}
                    placeholder="AWB/Resi (e.g., SCP123456789)"
                    className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Apply Transition
                </button>
              </div>
            </section>
          )}

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2.5 text-[13px]">
            <h2 className="text-[16px] font-bold mb-2">Order Summary</h2>
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-mono-num">{formatIdr(order.subtotalIdr)}</span>
            </div>
            <div className="flex justify-between text-[var(--status-success-ink)]">
              <span>Coupon Discount</span>
              <span className="font-mono-num">-{formatIdr(order.discountIdr)}</span>
            </div>
            <div className="flex justify-between">
              <span>
                Shipping ({order.courierName} {order.courierTier})
              </span>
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

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[16px] font-bold">TIMELINE</h2>
            <ol className="space-y-3">
              {order.timeline.map((t, i) => (
                <li
                  key={i}
                  className="flex items-start justify-between gap-3 text-[13px] border-b last:border-b-0 border-[var(--border-subtle)] pb-2.5 last:pb-0"
                >
                  <div>
                    <p className="font-semibold">{t.label}</p>
                    <p className="text-[12px] text-[var(--text-muted)]">{t.actor}</p>
                  </div>
                  <span className="font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                    {formatDateWib(t.at, true)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-4">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2 text-[13px]">
            <h2 className="text-[15px] font-bold">Notes</h2>
            <p className="text-[var(--text-secondary)]">
              {order.notes || "No delivery notes attached."}
            </p>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
            <h2 className="text-[15px] font-bold">Contact &amp; Shipping</h2>
            <div>
              <p className="font-semibold">{order.customerName}</p>
              <p className="text-[var(--text-secondary)]">{order.customerEmail}</p>
              <p className="font-mono-num text-[var(--text-secondary)]">
                {order.customerPhone}
              </p>
            </div>
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <p className="text-[var(--text-secondary)]">{order.address}</p>
              <p className="text-[12px] font-mono text-[var(--text-muted)] mt-1">
                {order.province} · {order.courierName} {order.courierTier}
              </p>
              <a
                href={`https://www.openstreetmap.org/?mlat=${order.coordinates.lat}&mlon=${order.coordinates.lng}#map=16/${order.coordinates.lat}/${order.coordinates.lng}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold brand-link hover:underline"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                View Map ({order.coordinates.lat}, {order.coordinates.lng})
              </a>
            </div>
          </section>
        </aside>
      </div>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Transition ${order.lookupCode}`}
        description="Confirms fulfillment transition and appends an immutable audit log record."
        expectedToken={order.lookupCode}
        risk={nextStatus === "cancelled" ? "destructive" : "standard"}
        diffs={[
          { field: "status", before: order.status, after: nextStatus },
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
              setToast(`Order ${order.lookupCode} updated to ${nextStatus}.`);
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
          setToast(`Order ${res.order.lookupCode} updated to ${res.order.status}.`);
        }}
      />
    </div>
  );
}
