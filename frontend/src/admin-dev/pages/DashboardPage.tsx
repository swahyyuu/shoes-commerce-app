import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { PiiAccessScope } from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  ChartCardSkeleton,
  KpiCardSkeleton,
  PermissionGuardCard,
  StatusBadge,
  TableSkeleton,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  ANALYTICS_PAYMENT_METHODS,
  ANALYTICS_TOP_PRODUCTS,
  SEED_ANALYTICS_30_DAYS,
  SEED_CUSTOMER_PERSONAS,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

const BUCKET_OPTIONS = [
  { id: "active_all", label: "Active Orders" },
  { id: "not_processed", label: "Not Processed Orders" },
  { id: "pending_payment", label: "Pending Payment" },
  { id: "packing", label: "Packing" },
  { id: "shipping", label: "Shipping Orders" },
  { id: "refund_exchange_active", label: "Active Refund & Exchange" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
] as const;

export function DashboardPage() {
  const { liveMode, role, orders, products, chatThreads, staffList, submitPiiRequest, refreshPiiGrants } = useOps();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();
  const bucket = searchParams.get("bucket") || "active_all";

  // Manager PII break-glass request inline panel state (FR-24)
  const [piiReqOpen, setPiiReqOpen] = useState(false);
  const [piiScope, setPiiScope] = useState<PiiAccessScope>("single_customer");
  const [piiTarget, setPiiTarget] = useState(SEED_CUSTOMER_PERSONAS[0]!.id);
  const [piiReason, setPiiReason] = useState("");
  const [piiDuration, setPiiDuration] = useState(60);
  const [piiFeedback, setPiiFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const isManagerOrDev = role === "admin_manager" || role === "developer";
  const barData = SEED_ANALYTICS_30_DAYS.slice(-8).map((d) => ({
    label: formatDateWib(d.dateIso).slice(0, 6),
    revenueM: Math.round(d.netRevenueIdr / 1_000_000),
  }));

  const countForBucket = (id: string) =>
    orders.filter((o) =>
      id === "active_all"
        ? o.bucket !== "delivered" && o.bucket !== "cancelled"
        : o.bucket === id
    ).length;

  const queueOrders = orders.filter((o) =>
    bucket === "active_all"
      ? o.bucket !== "delivered" && o.bucket !== "cancelled"
      : o.bucket === bucket
  );

  const lowStockCount = products.reduce(
    (s, p) =>
      s + p.variants.filter((v) => v.stockAvailable <= v.lowStockThreshold).length,
    0
  );
  const unprocessedCount = orders.filter((o) => o.status === "paid").length;
  const unreadChatCount = chatThreads.reduce((s, t) => s + t.unreadCount, 0);

  const kpis = [
    {
      title: "Today's Net Revenue",
      value: formatIdr(SEED_ANALYTICS_30_DAYS.at(-1)!.netRevenueIdr),
      delta: "+14.2%",
      positive: true,
      desc: "Total paid merchandise & fees minus coupon discounts for 20 Dec 2026.",
      formula: "SUM(net_merchandise + service_charge + tax)",
    },
    {
      title: "Unprocessed Paid Orders",
      value: String(unprocessedCount),
      delta: unprocessedCount > 0 ? "Needs packing" : "All clear",
      positive: unprocessedCount === 0,
      desc: "Paid orders awaiting packing station assignment.",
      formula: "COUNT(orders WHERE status = 'paid')",
    },
    {
      title: "Low-Stock SKUs (≤ 5)",
      value: String(lowStockCount),
      delta: lowStockCount > 0 ? "Alert active" : "Healthy",
      positive: lowStockCount === 0,
      desc: "Active variants at or below the default low-stock threshold of 5 pairs.",
      formula: "COUNT(variants WHERE stock_available <= low_stock_threshold)",
    },
    {
      title: "Unread Customer Chats",
      value: String(unreadChatCount),
      delta: `${staffList.filter((s) => s.presenceStatus === "online").length} active staff`,
      positive: true,
      desc: "Open shopper threads awaiting a named-admin reply.",
      formula: "COUNT(threads WHERE unread_staff_count > 0)",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Operations Overview
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {formatDateWib("2026-12-20T12:00:00.000Z", true)} ·{" "}
            {isManagerOrDev
              ? "Manager & Developer view includes Online Staff"
              : "Ordinary Admin view (Online Staff hidden & 403 server-blocked)"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {role === "admin_manager" && (
            <button
              type="button"
              data-testid="request-pii-access-btn"
              onClick={() => {
                setPiiReqOpen((v) => !v);
                setPiiFeedback(null);
              }}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] font-semibold cursor-pointer"
            >
              Request PII Access
            </button>
          )}
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
        </div>
      </div>

      {piiReqOpen && role === "admin_manager" && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
          <h2 className="text-[15px] font-bold">Request Break-Glass PII Vault Access</h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Submits a logged request to Developer. Access only unlocks after Developer completes 3-step Triple Confirmation (Scope + GRANT-PII-ACCESS + TOTP).
          </p>
          {piiFeedback && !piiFeedback.ok && <ValidationSummary errors={[piiFeedback.msg]} />}
          {piiFeedback && piiFeedback.ok && <StatusBadge tone="success">{piiFeedback.msg}</StatusBadge>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={piiScope}
              aria-label="PII request scope"
              onChange={(e) => {
                const s = e.target.value as PiiAccessScope;
                setPiiScope(s);
                setPiiDuration(s === "single_customer" ? 60 : 240);
              }}
              className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="single_customer">Single Customer (60m default)</option>
              <option value="full_directory">Full Directory (max 240m)</option>
            </select>
            {piiScope === "single_customer" && (
              <select
                value={piiTarget}
                aria-label="Target customer"
                onChange={(e) => setPiiTarget(e.target.value)}
                className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                {SEED_CUSTOMER_PERSONAS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.emailMasked})
                  </option>
                ))}
              </select>
            )}
            <input
              type="number"
              min={15}
              max={240}
              aria-label="Duration minutes"
              value={piiDuration}
              onChange={(e) => setPiiDuration(Number(e.target.value))}
              className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </div>
          <textarea
            rows={2}
            value={piiReason}
            onChange={(e) => setPiiReason(e.target.value)}
            placeholder="Operational justification (min. 15 characters)..."
            className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPiiReqOpen(false)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={async () => {
                if (liveMode) {
                  try {
                    await opsLiveApi.requestPiiAccess({
                      scope: piiScope,
                      targetCustomerId: piiScope === "single_customer" ? piiTarget : undefined,
                      reason: piiReason,
                      durationMinutes: piiDuration,
                    });
                    await refreshPiiGrants();
                    setPiiReason("");
                    setPiiFeedback({ ok: true, msg: "Request submitted to Developer & PII_ACCESS_REQUESTED logged." });
                  } catch (err) {
                    setPiiFeedback({ ok: false, msg: err instanceof Error ? err.message : "PII request failed." });
                  }
                  return;
                }
                const res = submitPiiRequest({
                  scope: piiScope,
                  targetCustomerId: piiScope === "single_customer" ? piiTarget : undefined,
                  reason: piiReason,
                  durationMinutes: piiDuration,
                });
                if (!res.ok) {
                  setPiiFeedback({ ok: false, msg: res.error });
                  return;
                }
                setPiiReason("");
                setPiiFeedback({ ok: true, msg: "Request submitted to Developer & PII_ACCESS_REQUESTED logged." });
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
            >
              Submit Request
            </button>
          </div>
        </section>
      )}

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Staff TOTP Session Required"
          message="Direct URL navigation without a verified TOTP session redirects cleanly to /admin/login."
          actionLabel="Return to Dashboard"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {stateMode === "loading"
              ? [0, 1, 2, 3].map((i) => <KpiCardSkeleton key={i} />)
              : kpis.map((k) => (
                  <div
                    key={k.title}
                    className="h-[112px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                        {k.title}
                      </span>
                      <InfoTooltip
                        title={k.title}
                        description={k.desc}
                        formula={k.formula}
                      />
                    </div>
                    <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                      <span className="font-mono-num text-[21px] xl:text-[20px] font-extrabold text-[var(--text-primary)] whitespace-nowrap">
                        {k.value}
                      </span>
                      <StatusBadge tone={k.positive ? "success" : "warning"}>
                        {k.delta}
                      </StatusBadge>
                    </div>
                  </div>
                ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5">
              {stateMode === "loading" ? (
                <ChartCardSkeleton title="8-Day Revenue" />
              ) : (
                <section className="h-[320px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
                      8-Day Net Revenue (Rp Juta)
                      <InfoTooltip
                        title="8-Day Net Revenue"
                        description="Daily net paid revenue in millions of Rupiah."
                        formula="netRevenueIdr / 1,000,000 (WIB day boundary)"
                      />
                    </h2>
                  </div>
                  <div className="flex-1 min-h-0" aria-hidden="true">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={barData} accessibilityLayer={false}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: "var(--text-muted)", fontSize: 11 }} axisLine={false} tickLine={false} width={34} />
                        <Tooltip
                          contentStyle={{
                            background: "var(--bg-elevated)",
                            border: "1px solid var(--border-strong)",
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                        <Bar dataKey="revenueM" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                          {barData.map((_, i) => (
                            <Cell
                              key={i}
                              fill={i === barData.length - 1 ? "var(--chart-1)" : "var(--chart-2)"}
                              fillOpacity={i === barData.length - 1 ? 1 : 0.65}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}
            </div>

            <div className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 h-[320px] flex flex-col">
              <h2 className="text-[15px] font-semibold mb-3 flex items-center gap-1.5">
                Top Footwear Models
                <InfoTooltip
                  title="Top Footwear Models"
                  description="Highest unit-volume sneaker models in the last 30 days."
                  formula="ORDER BY paid_units DESC LIMIT 5"
                />
              </h2>
              <div className="space-y-3 flex-1 overflow-y-auto">
                {ANALYTICS_TOP_PRODUCTS.map((p, i) => (
                  <div key={p.name} className="space-y-1">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="font-medium truncate">{i + 1}. {p.name}</span>
                      <span className="font-mono-num text-[var(--text-secondary)] shrink-0 ml-2">
                        {p.units} pairs
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.round((p.units / 142) * 100)}%`,
                          backgroundColor: i === 0 ? "var(--chart-1)" : "var(--chart-2)",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="xl:col-span-3">
              {stateMode === "loading" ? (
                <ChartCardSkeleton title="Payment Mix" />
              ) : (
                <section className="h-[320px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
                  <h2 className="text-[15px] font-semibold mb-2 flex items-center gap-1.5">
                    Payment Mix
                    <InfoTooltip
                      title="Payment Mix"
                      description="Share of paid orders across Indonesian sandbox payment rails."
                      formula="GROUP BY payment_channel (max 6 slices)"
                    />
                  </h2>
                  <div className="flex-1 min-h-0" aria-hidden="true">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart accessibilityLayer={false}>
                        <Pie
                          data={ANALYTICS_PAYMENT_METHODS}
                          dataKey="orders"
                          nameKey="name"
                          innerRadius={48}
                          outerRadius={74}
                          paddingAngle={2}
                          rootTabIndex={-1}
                          isAnimationActive={false}
                        >
                          {ANALYTICS_PAYMENT_METHODS.map((_, i) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            background: "var(--bg-elevated)",
                            border: "1px solid var(--border-strong)",
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[11px] text-[var(--text-secondary)]">
                    {ANALYTICS_PAYMENT_METHODS.slice(0, 4).map((m, i) => (
                      <span key={m.name} className="inline-flex items-center gap-1.5 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: CHART_COLORS[i] }}
                        />
                        {m.name} ({m.orders})
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <section
              className={`${isManagerOrDev ? "xl:col-span-8" : "xl:col-span-12"} rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden`}
            >
              <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[16px] font-bold">Order Status Quick-Tracker</h2>
                <select
                  value={bucket}
                  onChange={(e) => {
                    const next = new URLSearchParams(searchParams);
                    next.set("bucket", e.target.value);
                    setSearchParams(next, { replace: true });
                  }}
                  aria-label="Filter dashboard order status bucket"
                  data-testid="dashboard-status-dropdown"
                  className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium"
                >
                  {BUCKET_OPTIONS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label} ({countForBucket(b.id)})
                    </option>
                  ))}
                </select>
              </div>

              {stateMode === "loading" ? (
                <div className="p-4"><TableSkeleton rows={4} /></div>
              ) : stateMode === "empty" || queueOrders.length === 0 ? (
                <div className="p-6">
                  <SneakerEmptyState
                    title="No orders in selected bucket"
                    description="Switch the Order Status Quick-Tracker dropdown to view another operational queue."
                  />
                </div>
              ) : (
                <div tabIndex={0} role="region" aria-label="Order status quick-tracker table" className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                      <tr>
                        <th className="py-3 px-4 font-semibold whitespace-nowrap">Order Code</th>
                        <th className="py-3 px-4 font-semibold">Footwear</th>
                        <th className="py-3 px-4 font-semibold">Placed (WIB)</th>
                        <th className="py-3 px-4 font-semibold text-right">Total</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {queueOrders.map((o) => (
                        <tr key={o.orderToken} className="h-[48px] hover:bg-[var(--bg-surface)]">
                          <td className="px-4 font-mono-num font-semibold whitespace-nowrap">
                            <Link to={`/admin/orders/${o.orderToken}`} className="brand-link hover:underline">
                              {o.lookupCode}
                            </Link>
                          </td>
                          <td className="px-4 truncate max-w-[220px]">{o.productName}</td>
                          <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                            {formatDateWib(o.createdAt, true)}
                          </td>
                          <td className="px-4 font-mono-num text-right whitespace-nowrap">
                            {formatIdr(o.totalIdr)}
                          </td>
                          <td className="px-4">
                            <StatusBadge
                              tone={
                                o.status === "delivered" || o.status === "paid"
                                  ? "success"
                                  : o.status === "pending_payment"
                                    ? "warning"
                                    : o.status === "cancelled"
                                      ? "danger"
                                      : "info"
                              }
                            >
                              {o.status.replace("_", " ")}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {isManagerOrDev && (
              <aside
                data-testid="online-staff-panel"
                className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-bold">Online Staff &amp; Admins</h2>
                  <StatusBadge tone="success">Manager Only</StatusBadge>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {staffList.map((stf) => (
                    <div key={stf.id} className="py-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold truncate">{stf.fullName}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {stf.role.replace("_", " ")} · {formatDateWib(stf.lastSeenAt, true)}
                        </p>
                      </div>
                      <StatusBadge
                        tone={
                          stf.presenceStatus === "online"
                            ? "success"
                            : stf.presenceStatus === "idle"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {stf.presenceStatus}
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              </aside>
            )}
          </div>
        </>
      )}
    </div>
  );
}
