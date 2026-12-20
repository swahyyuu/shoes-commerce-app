import { CheckCircle2, Clock, Printer, RotateCcw, Star } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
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
import { CUSTOMER_ORDERS } from "../data/mockData";

const STATUS_TONE = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
} as const;

export function OrdersPage() {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [tab, setTab] = useState<"all" | "ongoing" | "succeed" | "cancelled">("all");
  const [q, setQ] = useState("");

  const filtered = CUSTOMER_ORDERS.filter((o) => {
    if (tab !== "all" && o.bucket !== tab) return false;
    if (q.trim() && !o.lookupCode.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
          My Orders
        </h1>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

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
        <input
          type="search"
          aria-label="Search order code"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search order code (e.g., AUS-8K4P2M)"
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] w-full sm:w-[260px]"
        />
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Order Owner Only"
          message="Orders are protected by server-verified ownership checks (Anti-IDOR)."
          actionLabel="Back to Orders"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "loading" ? (
        <TableSkeleton rows={4} />
      ) : stateMode === "empty" || filtered.length === 0 ? (
        <SneakerEmptyState
          title="No orders match filters"
          description="Switch status tabs or start shopping for your next pair."
          action={
            <button
              type="button"
              onClick={() => {
                setTab("all");
                setQ("");
                setStateMode("populated");
              }}
              className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
            >
              Show All Orders
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((o) => {
            const first = o.items[0]!;
            return (
              <Link
                key={o.orderToken}
                to={`/orders/${o.orderToken}`}
                className="block rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)] text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                      {o.lookupCode}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatDateWib(o.createdAt)}
                    </span>
                  </div>
                  <StatusBadge tone={STATUS_TONE[o.status]}>
                    {o.status.replace("_", " ")}
                  </StatusBadge>
                </div>
                <div className="pt-3 flex items-center gap-4">
                  <img
                    src={first.image}
                    alt=""
                    className="w-16 h-16 rounded-[var(--radius-md)] bg-[var(--bg-surface)] object-contain p-1.5 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                      {first.name}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {first.colorway} · EU {first.sizeEu} · Qty {first.qty} · {o.courierName} {o.courierTier}
                    </p>
                  </div>
                  <span className="font-mono-num text-[15px] font-semibold shrink-0">
                    {formatIdr(o.totalIdr)}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function OrderDetailPage() {
  const { orderToken } = useParams();
  const order = CUSTOMER_ORDERS.find((o) => o.orderToken === orderToken) ?? CUSTOMER_ORDERS[0]!;
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [returnSubmitted, setReturnSubmitted] = useState(false);

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/orders" className="text-[12px] brand-link font-semibold hover:underline">
            ← Back to Orders
          </Link>
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            <h1 className="font-mono-num text-[26px] font-bold">{order.lookupCode}</h1>
            <StatusBadge tone={STATUS_TONE[order.status]}>
              {order.status.replace("_", " ")}
            </StatusBadge>
          </div>
          <p className="text-[12px] font-mono text-[var(--text-muted)]">
            Placed {formatDateWib(order.createdAt, true)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="no-print h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          Print Receipt
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-5">
          <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[16px] font-bold">Tracking Timeline</h2>
            <ol className="space-y-4">
              {order.timeline.map((step, i) => (
                <li key={i} className="flex items-start gap-3">
                  {step.done ? (
                    <CheckCircle2 className="w-5 h-5 text-[var(--status-success-ink)] shrink-0 mt-0.5" />
                  ) : (
                    <Clock className="w-5 h-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {step.label}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">{step.detail}</p>
                    <p className="text-[11px] font-mono text-[var(--text-muted)]">
                      {formatDateWib(step.at, true)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {order.status === "delivered" && (
            <section className="no-print rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setReviewSubmitted(true)}
                className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Star className="w-4 h-4" />
                {reviewSubmitted ? "5-Star Review Posted ✓" : "Write Verified Review"}
              </button>
              <button
                type="button"
                onClick={() => setReturnSubmitted(true)}
                className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                {returnSubmitted ? "Size Exchange Requested ✓" : "Request 7-Day Return / Exchange"}
              </button>
            </section>
          )}
        </div>

        <aside className="lg:col-span-5 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
          <h2 className="text-[16px] font-bold">Payment Receipt</h2>
          <dl className="space-y-2 text-[13px]">
            <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Subtotal</dt><dd className="font-mono-num">{formatIdr(order.subtotalIdr)}</dd></div>
            <div className="flex justify-between text-[var(--status-success-ink)]"><dt>Discount</dt><dd className="font-mono-num">-{formatIdr(order.discountIdr)}</dd></div>
            <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({order.courierName} {order.courierTier})</dt><dd className="font-mono-num">{formatIdr(order.shippingFeeIdr)}</dd></div>
            <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num">{formatIdr(order.serviceChargeIdr)}</dd></div>
            <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN)</dt><dd className="font-mono-num">{formatIdr(order.taxIdr)}</dd></div>
            <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[15px] font-bold"><dt>Total Paid</dt><dd className="font-mono-num">{formatIdr(order.totalIdr)}</dd></div>
          </dl>
        </aside>
      </div>
    </div>
  );
}
