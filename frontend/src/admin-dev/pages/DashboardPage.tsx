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
import { Link } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  ChartCardSkeleton,
  KpiCardSkeleton,
  PermissionGuardCard,
  StatusBadge,
  TableSkeleton,
  UiStatePreviewBar,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  ANALYTICS_PAYMENT_METHODS,
  ANALYTICS_TOP_PRODUCTS,
  OPS_ORDERS,
  SEED_ANALYTICS_30_DAYS,
  SEED_STAFF_PERSONAS,
} from "../data/mockData";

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

export function DashboardPage({ role }: { role: StaffRole }) {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [bucket, setBucket] = useState<string>("active_all");

  const isManagerOrDev = role === "admin_manager" || role === "developer";
  const barData = SEED_ANALYTICS_30_DAYS.slice(-8).map((d) => ({
    label: formatDateWib(d.dateIso).slice(0, 6),
    revenueM: Math.round(d.netRevenueIdr / 1_000_000),
  }));

  const queueOrders = OPS_ORDERS.filter((o) => {
    if (bucket === "active_all")
      return o.bucket !== "delivered" && o.bucket !== "cancelled";
    return o.bucket === bucket;
  });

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
      value: "7",
      delta: "Needs packing",
      positive: false,
      desc: "Paid orders awaiting packing station assignment.",
      formula: "COUNT(orders WHERE status = 'paid')",
    },
    {
      title: "Low-Stock SKUs (≤ 5)",
      value: "6",
      delta: "Alert active",
      positive: false,
      desc: "Active variants at or below the default low-stock threshold of 5 pairs.",
      formula: "COUNT(variants WHERE stock_available <= low_stock_threshold)",
    },
    {
      title: "Unread Customer Chats",
      value: "4",
      delta: "2 active staff",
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
            {isManagerOrDev ? "Manager & Developer view includes Online Staff" : "Ordinary Admin view (Online Staff hidden & 403 server-blocked)"}
          </p>
        </div>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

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
          {/* KPI Strip w/ (i) Info Tooltips */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {stateMode === "loading"
              ? [0, 1, 2, 3].map((i) => <KpiCardSkeleton key={i} />)
              : kpis.map((k) => (
                  <div
                    key={k.title}
                    className="h-[108px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                        {k.title}
                      </span>
                      <InfoTooltip
                        title={k.title}
                        description={k.desc}
                        formula={k.formula}
                      />
                    </div>
                    <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                      <span className="font-mono-num text-[20px] xl:text-[19px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {k.value}
                      </span>
                      <StatusBadge tone={k.positive ? "success" : "warning"}>
                        {k.delta}
                      </StatusBadge>
                    </div>
                  </div>
                ))}
          </div>

          {/* Middle Row: Bar Chart + Top Products + Payment Donut */}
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
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={barData}>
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
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={ANALYTICS_PAYMENT_METHODS}
                          dataKey="orders"
                          nameKey="name"
                          innerRadius={48}
                          outerRadius={74}
                          paddingAngle={2}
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

          {/* Bottom Row: Order Status Quick-Tracker Queue + Manager-only Online Staff Rail */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <section
              className={`${isManagerOrDev ? "xl:col-span-8" : "xl:col-span-12"} rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden`}
            >
              <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[16px] font-bold">Order Status Quick-Tracker</h2>
                <select
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  aria-label="Filter dashboard order status bucket"
                  data-testid="dashboard-status-dropdown"
                  className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium"
                >
                  {BUCKET_OPTIONS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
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
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
                      <tr>
                        <th className="py-2.5 px-4 font-medium whitespace-nowrap">Order Code</th>
                        <th className="py-2.5 px-4 font-medium">Footwear</th>
                        <th className="py-2.5 px-4 font-medium">Placed (WIB)</th>
                        <th className="py-2.5 px-4 font-medium text-right">Total</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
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

            {/* Manager & Developer ONLY Online Staff Panel (Strictly Hidden for Ordinary Admin) */}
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
                  {SEED_STAFF_PERSONAS.map((stf) => (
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
