import { ArrowRight, MapPin, Printer, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { OrderStatus } from "@aus/shared/contracts/common";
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
import {
  formatDateWib,
  formatIdr,
} from "@common/format";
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

const NEXT_STATUS_OPTIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["paid", "cancelled"],
  paid: ["packing", "cancelled"],
  packing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: ["refunded"],
  refunded: [],
};

export function AdminOrdersPage() {
  const { liveMode, role, staffUser, orders, replaceOrder, logOrderPiiViewed, refreshOrders } = useOps();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "";
  const paymentFilter = searchParams.get("payment") || "";
  const [drawerOrderToken, setDrawerOrderToken] = useState<string | null>(() =>
    typeof window !== "undefined" && window.innerWidth >= 1024
      ? orders[0]?.orderToken ?? null
      : null
  );
  const [confirmTarget, setConfirmTarget] = useState<{
    order: OpsOrder;
    nextStatus: OrderStatus;
    awb: string;
  } | null>(null);
  const [awbInput, setAwbInput] = useState("");
  const [targetStatus, setTargetStatus] = useState<OrderStatus>("packing");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const loggedDrawerRef = useRef<string | null>(null);

  const drawerOrder = drawerOrderToken
    ? orders.find((o) => o.orderToken === drawerOrderToken) ?? null
    : null;

  useEffect(() => {
    if (drawerOrder) {
      const nextChoices = NEXT_STATUS_OPTIONS[drawerOrder.status];
      setTargetStatus(nextChoices[0] ?? drawerOrder.status);
      setAwbInput(drawerOrder.awb ?? "");
      if (loggedDrawerRef.current !== drawerOrder.orderToken) {
        loggedDrawerRef.current = drawerOrder.orderToken;
        logOrderPiiViewed(drawerOrder.lookupCode);
      }
    }
  }, [drawerOrder?.orderToken, drawerOrder?.status, logOrderPiiViewed]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const resetFilters = () => setSearchParams({}, { replace: true });

  const filtered = orders.filter((o) => {
    if (statusFilter && o.status !== statusFilter) return false;
    if (paymentFilter && o.paymentChannel.toLowerCase() !== paymentFilter.toLowerCase()) {
      return false;
    }
    if (
      q.trim() &&
      !o.lookupCode.toLowerCase().includes(q.toLowerCase()) &&
      !o.customerName.toLowerCase().includes(q.toLowerCase()) &&
      !o.productName.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const canExportBulk = role === "admin_manager" || role === "developer";
  const hasFilters = Boolean(q || statusFilter || paymentFilter);
  const paymentChannels = Array.from(new Set(orders.map((o) => o.paymentChannel)));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">Orders Triage</h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Hybrid master table + 480px preview drawer. Viewing contact details logs ORDER_PII_VIEWED silently.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExportBulk && (
            <Link
              to="/admin/reports"
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium inline-flex items-center"
            >
              Export via Reports
            </Link>
          )}
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { t: "Total Orders", v: String(orders.length), f: "COUNT(orders) active mock ledger" },
          { t: "Awaiting Packing", v: String(orders.filter((o) => o.status === "paid").length), f: "status = 'paid'" },
          { t: "In Transit", v: String(orders.filter((o) => o.status === "shipped").length), f: "status = 'shipped'" },
          { t: "Delivered", v: String(orders.filter((o) => o.status === "delivered").length), f: "status = 'delivered'" },
        ].map((k) => (
          <div key={k.t} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
            <div className="flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)]">
              <span>{k.t}</span>
              <InfoTooltip title={k.t} description={`Snapshotted count for ${k.t}.`} formula={k.f} />
            </div>
            <p className="font-mono-num text-[22px] font-extrabold mt-1">{k.v}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search order code or customer"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search order code, sneaker, or customer..."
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
          value={paymentFilter}
          onChange={(e) => setParam("payment", e.target.value)}
          aria-label="Filter payment channel"
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">All Payments</option>
          {paymentChannels.map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>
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
        <div tabIndex={0} role="region" aria-label="Orders table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-4 font-semibold">Order Code</th>
                <th className="py-3 px-4 font-semibold">Product</th>
                <th className="py-3 px-4 font-semibold">Customer</th>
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
                  className={`h-[56px] cursor-pointer transition-colors ${
                    drawerOrder?.orderToken === o.orderToken
                      ? "bg-[var(--brand-soft)]/50"
                      : "hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <td className="px-4 font-mono-num font-semibold">{o.lookupCode}</td>
                  <td className="px-4">
                    <div className="flex items-center gap-2.5">
                      <img src={o.image} alt="" className="w-9 h-9 rounded shoe-mat object-contain shoe-cutout-img p-1" />
                      <span className="truncate max-w-[200px]">{o.productName}</span>
                    </div>
                  </td>
                  <td className="px-4">
                    <p className="font-medium leading-tight">{o.customerName}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{o.province}</p>
                  </td>
                  <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                    {formatDateWib(o.createdAt)}
                  </td>
                  <td className="px-4 font-mono-num text-right whitespace-nowrap">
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
              className="fixed inset-0 z-40 bg-[#15110F]/30 lg:hidden"
            />
            <motion.aside
              key="od-drawer"
              aria-label={`Order preview ${drawerOrder.lookupCode}`}
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed inset-y-0 right-0 z-40 w-full sm:w-[480px] bg-[var(--bg-elevated)] border-l border-[var(--border-strong)] flex flex-col"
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
                  type="button"
                  onClick={() => setDrawerOrderToken(null)}
                  aria-label="Close order drawer"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-[13px]">
                <section className="space-y-1.5 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Shipping Contact (ORDER_PII_VIEWED Logged)
                  </p>
                  <p className="font-semibold">{drawerOrder.customerName}</p>
                  <p className="text-[var(--text-secondary)]">
                    {drawerOrder.customerEmail} · {drawerOrder.customerPhone}
                  </p>
                  <p className="text-[var(--text-secondary)]">{drawerOrder.address}</p>
                  <p className="text-[12px] font-mono text-[var(--text-muted)]">
                    Courier: {drawerOrder.courierName} {drawerOrder.courierTier}{" "}
                    {drawerOrder.awb ? `· AWB ${drawerOrder.awb}` : "· Pending AWB"}
                  </p>
                </section>

                <section className="space-y-2 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Item (Read-Only)
                  </p>
                  <div className="flex items-center gap-3">
                    <img src={drawerOrder.image} alt="" className="w-14 h-14 rounded shoe-mat object-contain shoe-cutout-img p-1.5" />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate">{drawerOrder.productName}</p>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {drawerOrder.colorway} · EU {drawerOrder.sizeEu} · Qty {drawerOrder.qty}
                      </p>
                    </div>
                    <span className="font-mono-num font-semibold">{formatIdr(drawerOrder.subtotalIdr)}</span>
                  </div>
                </section>

                {role !== "developer" && NEXT_STATUS_OPTIONS[drawerOrder.status].length > 0 && (
                  <section className="space-y-2.5 pb-4 border-b border-[var(--border-subtle)]">
                    <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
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

                <section className="space-y-2">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Timeline
                  </p>
                  <ol className="space-y-2.5">
                    {drawerOrder.timeline.map((t, idx) => (
                      <li key={idx} className="flex items-start justify-between gap-2 text-[12px]">
                        <div>
                          <p className="font-semibold">{t.label}</p>
                          <p className="text-[var(--text-muted)]">{t.actor}</p>
                        </div>
                        <span className="font-mono text-[var(--text-muted)] shrink-0">
                          {formatDateWib(t.at, true)}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>

              <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2">
                {role !== "developer" && NEXT_STATUS_OPTIONS[drawerOrder.status].length > 0 ? (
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
                  <span className="text-[11px] text-[var(--text-muted)]">Read-only view</span>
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
            { field: "status", before: confirmTarget.order.status, after: confirmTarget.nextStatus },
            ...(confirmTarget.nextStatus === "shipped"
              ? [{ field: "awb", before: confirmTarget.order.awb ?? "—", after: confirmTarget.awb || "REQUIRED" }]
              : []),
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.transitionOrderStatus(confirmTarget.order.orderToken, {
                  targetStatus: confirmTarget.nextStatus,
                  trackingNumber: confirmTarget.nextStatus === "shipped" ? confirmTarget.awb : undefined,
                  typedConfirmationToken: typedToken,
                });
                await refreshOrders();
                setErrorMsg(null);
                setToast(`Updated ${confirmTarget.order.lookupCode} to ${confirmTarget.nextStatus}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Order update failed.");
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
            setToast(`Updated ${res.order.lookupCode} to ${res.order.status} & logged ${res.audit.action}.`);
          }}
        />
      )}
    </div>
  );
}

/** Dedicated 2-Column Order Detail Page (68/32 layout — DESIGN.md 9A). */
export function AdminOrderDetailPage() {
  const { orderToken } = useParams();
  const { liveMode, role, staffUser, orders, replaceOrder, logOrderPiiViewed, refreshOrders } = useOps();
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
          <Link to="/admin/orders" className="text-[12px] font-semibold brand-link hover:underline">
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
            <span className="font-bold text-[15px]">AUS Shipping Label · {order.lookupCode}</span>
            <span className="font-mono text-[12px]">{formatDateWib(order.createdAt)}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] uppercase text-[var(--text-muted)]">Recipient</p>
              <p className="font-bold">{order.customerName}</p>
              <p>{order.customerPhone} · {order.customerEmail}</p>
              <p>{order.address}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase text-[var(--text-muted)]">Courier &amp; AWB</p>
              <p className="font-bold">{order.courierName} {order.courierTier}</p>
              <p className="font-mono font-semibold">{order.awb ?? "AWB Pending Assignment"}</p>
              <p className="text-[12px] mt-1">{order.qty}× {order.skuBaseCode} (EU {order.sizeEu})</p>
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
              <img src={order.image} alt="" className="w-20 h-20 rounded-[var(--radius-md)] shoe-mat object-contain shoe-cutout-img p-2" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-[15px]">{order.productName}</p>
                <p className="text-[12px] font-mono text-[var(--text-muted)]">
                  SKU {order.skuBaseCode} · {order.colorway} · EU {order.sizeEu}
                </p>
                <p className="text-[13px] mt-1">Qty: <strong className="font-mono-num">{order.qty}</strong></p>
              </div>
              <span className="font-mono-num text-[16px] font-semibold">{formatIdr(order.subtotalIdr)}</span>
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
            <div className="flex justify-between"><span>Subtotal</span><span className="font-mono-num">{formatIdr(order.subtotalIdr)}</span></div>
            <div className="flex justify-between text-[var(--status-success-ink)]"><span>Coupon Discount</span><span className="font-mono-num">-{formatIdr(order.discountIdr)}</span></div>
            <div className="flex justify-between"><span>Shipping ({order.courierName} {order.courierTier})</span><span className="font-mono-num">{formatIdr(order.shippingFeeIdr)}</span></div>
            <div className="flex justify-between"><span>Service Charge</span><span className="font-mono-num">{formatIdr(order.serviceChargeIdr)}</span></div>
            <div className="flex justify-between"><span>Tax (PPN)</span><span className="font-mono-num">{formatIdr(order.taxIdr)}</span></div>
            <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[16px] font-bold"><span>Total Paid</span><span className="font-mono-num">{formatIdr(order.totalIdr)}</span></div>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[16px] font-bold">Timeline</h2>
            <ol className="space-y-3">
              {order.timeline.map((t, i) => (
                <li key={i} className="flex items-start justify-between gap-3 text-[13px] border-b last:border-b-0 border-[var(--border-subtle)] pb-2.5 last:pb-0">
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
              <p className="font-mono-num text-[var(--text-secondary)]">{order.customerPhone}</p>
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
