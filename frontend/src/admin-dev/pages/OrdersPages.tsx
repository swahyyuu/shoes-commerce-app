import { ArrowRight, MapPin, Printer, Search, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  StatusBadge,
  TableSkeleton,
  UiStatePreviewBar,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import { OPS_ORDERS, type OpsOrder } from "../data/mockData";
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

export function AdminOrdersPage({ role }: { role: StaffRole }) {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [drawerOrder, setDrawerOrder] = useState<OpsOrder | null>(OPS_ORDERS[0]!);
  const [confirmOrder, setConfirmOrder] = useState<OpsOrder | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = OPS_ORDERS.filter((o) => {
    if (statusFilter && o.status !== statusFilter) return false;
    if (
      q.trim() &&
      !o.lookupCode.toLowerCase().includes(q.toLowerCase()) &&
      !o.customerName.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const canExportBulk = role === "admin_manager" || role === "developer";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">Orders Triage</h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Hybrid master table + 480px preview drawer. Click any row to preview; placed items are immutable.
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

      {/* KPI Strip with (i) Info Tooltips */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { t: "Total Orders", v: "594", f: "COUNT(orders) 30d WIB" },
          { t: "Awaiting Packing", v: "7", f: "status = 'paid'" },
          { t: "In Transit", v: "19", f: "status = 'shipped'" },
          { t: "Active Returns", v: "2", f: "returns.status = 'pending_review'" },
        ].map((k) => (
          <div key={k.t} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>{k.t}</span>
              <InfoTooltip title={k.t} description={`Snapshotted count for ${k.t}.`} formula={k.f} />
            </div>
            <p className="font-mono-num text-[22px] font-bold mt-1">{k.v}</p>
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search order code or customer"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search order code or customer..."
            className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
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
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}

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
        />
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
              <tr>
                <th className="py-3 px-4 font-medium">Order Code</th>
                <th className="py-3 px-4 font-medium">Product</th>
                <th className="py-3 px-4 font-medium">Customer</th>
                <th className="py-3 px-4 font-medium">Date (WIB)</th>
                <th className="py-3 px-4 font-medium text-right">Total</th>
                <th className="py-3 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((o) => (
                <tr
                  key={o.orderToken}
                  onClick={() => setDrawerOrder(o)}
                  className={`h-[56px] cursor-pointer transition-colors ${
                    drawerOrder?.orderToken === o.orderToken
                      ? "bg-[var(--brand-soft)]/50"
                      : "hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <td className="px-4 font-mono-num font-semibold">{o.lookupCode}</td>
                  <td className="px-4">
                    <div className="flex items-center gap-2.5">
                      <img src={o.image} alt="" className="w-9 h-9 rounded bg-[var(--bg-surface)] object-contain p-1" />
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

      {/* 480px Right Slide-Over Preview Drawer (DESIGN.md 9A) */}
      <AnimatePresence>
        {drawerOrder && stateMode === "populated" && (
          <>
            <motion.div
              key="od-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              onClick={() => setDrawerOrder(null)}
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
                  onClick={() => setDrawerOrder(null)}
                  aria-label="Close order drawer"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-[13px]">
                <section className="space-y-1.5 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Shipping Contact (Logged as ORDER_PII_VIEWED)
                  </p>
                  <p className="font-semibold">{drawerOrder.customerName}</p>
                  <p className="text-[var(--text-secondary)]">{drawerOrder.customerEmail} · {drawerOrder.customerPhone}</p>
                  <p className="text-[var(--text-secondary)]">{drawerOrder.address}</p>
                  <p className="text-[12px] font-mono text-[var(--text-muted)]">
                    Courier: {drawerOrder.courierName} {drawerOrder.courierTier} {drawerOrder.awb ? `· AWB ${drawerOrder.awb}` : "· Pending AWB"}
                  </p>
                </section>

                <section className="space-y-2 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Item (Read-Only)
                  </p>
                  <div className="flex items-center gap-3">
                    <img src={drawerOrder.image} alt="" className="w-14 h-14 rounded bg-[var(--bg-surface)] object-contain p-1.5" />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate">{drawerOrder.productName}</p>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {drawerOrder.colorway} · EU {drawerOrder.sizeEu} · Qty {drawerOrder.qty}
                      </p>
                    </div>
                    <span className="font-mono-num font-semibold">{formatIdr(drawerOrder.subtotalIdr)}</span>
                  </div>
                </section>

                <section className="space-y-1.5 pb-4 border-b border-[var(--border-subtle)]">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                    Payment Summary ({drawerOrder.paymentChannel})
                  </p>
                  <div className="flex justify-between"><span>Subtotal</span><span className="font-mono-num">{formatIdr(drawerOrder.subtotalIdr)}</span></div>
                  <div className="flex justify-between text-[var(--status-success-ink)]"><span>Discount</span><span className="font-mono-num">-{formatIdr(drawerOrder.discountIdr)}</span></div>
                  <div className="flex justify-between"><span>Shipping</span><span className="font-mono-num">{formatIdr(drawerOrder.shippingFeeIdr)}</span></div>
                  <div className="flex justify-between"><span>Service Charge</span><span className="font-mono-num">{formatIdr(drawerOrder.serviceChargeIdr)}</span></div>
                  <div className="flex justify-between"><span>Tax (PPN)</span><span className="font-mono-num">{formatIdr(drawerOrder.taxIdr)}</span></div>
                  <div className="flex justify-between font-bold text-[15px] pt-1"><span>Total</span><span className="font-mono-num">{formatIdr(drawerOrder.totalIdr)}</span></div>
                </section>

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
                <button
                  type="button"
                  onClick={() => setConfirmOrder(drawerOrder)}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold cursor-pointer"
                >
                  Update Status
                </button>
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

      {confirmOrder && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmOrder(null)}
          title={`Update Status · ${confirmOrder.lookupCode}`}
          description="Every order status override requires typed confirmation and logs an immutable audit entry."
          expectedToken={confirmOrder.lookupCode}
          diffs={[
            { field: "status", before: confirmOrder.status, after: "packing" },
            { field: "updatedBy", before: "—", after: "Current Staff Session" },
          ]}
          onConfirm={() => setToast(`Updated ${confirmOrder.lookupCode} via TypedConfirmCrudModal.`)}
        />
      )}
    </div>
  );
}

/** Dedicated 2-Column Order Detail Page (68/32 layout — DESIGN.md 9A). */
export function AdminOrderDetailPage() {
  const { orderToken } = useParams();
  const order = OPS_ORDERS.find((o) => o.orderToken === orderToken) ?? OPS_ORDERS[0]!;
  const [labelNotice, setLabelNotice] = useState(false);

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
          onClick={() => {
            setLabelNotice(true);
            window.print();
          }}
          className="no-print h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          Create Shipping Label
        </button>
      </div>

      {labelNotice && (
        <StatusBadge tone="info">
          Printable shipping label prepared with unmasked fulfillment contact &amp; DD Mon YYYY date.
        </StatusBadge>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-5">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[16px] font-bold">Order Items (Immutable Snapshot)</h2>
            <div className="flex items-center gap-4 pt-1">
              <img src={order.image} alt="" className="w-20 h-20 rounded-[var(--radius-md)] bg-[var(--bg-surface)] object-contain p-2" />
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
    </div>
  );
}
