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
import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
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
import { getStaffInitials } from "../utils/opsHelpers";

const CHART_COLORS = [
  "#C41E30",
  "#D95D39",
  "#2563EB",
  "#7C3AED",
  "#0D9488",
  "#CA8A04",
];

const BUCKET_OPTIONS = [
  { id: "active_all", label: "Active Orders" },
  { id: "all", label: "All Orders" },
  { id: "not_processed", label: "Not Processed Orders" },
  { id: "pending_payment", label: "Pending Payment" },
  { id: "packing", label: "Packing" },
  { id: "shipping", label: "Shipping Orders" },
  { id: "refund_exchange_active", label: "Active Refund & Exchange" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
] as const;

const TRACKER_TABS = [
  { id: "active_all", label: "Active Orders" },
  { id: "all", label: "All Orders" },
  { id: "delivered", label: "Completed" },
  { id: "pending_payment", label: "Pending" },
] as const;

export function DashboardPage() {
  const {
    liveMode,
    role,
    orders,
    products,
    chatThreads,
    staffList,
    submitPiiRequest,
    refreshPiiGrants,
  } = useOps();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();
  const bucket = searchParams.get("bucket") || "active_all";

  // Manager PII break-glass request inline panel state
  const [piiReqOpen, setPiiReqOpen] = useState(false);
  const [piiScope, setPiiScope] = useState<PiiAccessScope>("single_customer");
  const [piiTarget, setPiiTarget] = useState(SEED_CUSTOMER_PERSONAS[0]!.id);
  const [piiReason, setPiiReason] = useState("");
  const [piiDuration, setPiiDuration] = useState(60);
  const [piiFeedback, setPiiFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const isManagerOrDev = role === "admin_manager" || role === "developer";

  const barData = useMemo(
    () =>
      SEED_ANALYTICS_30_DAYS.slice(-8).map((d) => ({
        label: formatDateWib(d.dateIso).slice(0, 6),
        revenueM: Number((d.netRevenueIdr / 1_000_000).toFixed(1)),
      })),
    []
  );

  const total8DayM = useMemo(
    () => barData.reduce((sum, d) => sum + d.revenueM, 0),
    [barData]
  );

  const totalPaymentOrders = useMemo(
    () => ANALYTICS_PAYMENT_METHODS.reduce((sum, m) => sum + m.orders, 0),
    []
  );

  const countForBucket = (id: string) =>
    orders.filter((o) =>
      id === "all"
        ? true
        : id === "active_all"
          ? o.bucket !== "delivered" && o.bucket !== "cancelled"
          : o.bucket === id
    ).length;

  const queueOrders = orders.filter((o) =>
    bucket === "all"
      ? true
      : bucket === "active_all"
        ? o.bucket !== "delivered" && o.bucket !== "cancelled"
        : o.bucket === bucket
  );

  const lowStockCount = products.reduce(
    (s, p) =>
      s +
      p.variants.filter((v) => v.stockAvailable <= v.lowStockThreshold).length,
    0
  );
  const unprocessedOrders = orders.filter((o) => o.status === "paid");
  const unprocessedCount = unprocessedOrders.length;
  const unreadChatCount = chatThreads.reduce((s, t) => s + t.unreadCount, 0);
  const activeStaffCount = staffList.filter(
    (s) => s.presenceStatus === "online"
  ).length;
  const todayRevenueIdr = SEED_ANALYTICS_30_DAYS.at(-1)!.netRevenueIdr;
  const topUnitsMax = ANALYTICS_TOP_PRODUCTS[0]?.units ?? 142;

  const setBucket = (nextBucket: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("bucket", nextBucket);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Operations Overview
          </h1>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-[13px] text-[var(--text-secondary)]">
            <span className="font-mono-num">
              {formatDateWib("2026-12-20T12:00:00.000Z", true)}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isManagerOrDev
                ? "Manager & Developer view includes Online Staff"
                : "Ordinary Admin view (Online Staff hidden & 403 server-blocked)"}
            </span>
            <span
              data-testid="ops-live-connection-pill"
              className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-[var(--status-success-bg)] text-[var(--status-success-ink)] text-[11px] font-semibold"
            >
              <span
                className="w-1.5 h-1.5 rounded-full bg-[var(--status-success-ink)]"
                aria-hidden="true"
              />
              Live Connection
            </span>
          </div>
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
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] font-semibold cursor-pointer hover:bg-[var(--bg-surface)]"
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
                    setPiiFeedback({
                      ok: true,
                      msg: "Request submitted to Developer & PII_ACCESS_REQUESTED logged.",
                    });
                  } catch (err) {
                    setPiiFeedback({
                      ok: false,
                      msg: err instanceof Error ? err.message : "PII request failed.",
                    });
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
                setPiiFeedback({
                  ok: true,
                  msg: "Request submitted to Developer & PII_ACCESS_REQUESTED logged.",
                });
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
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {stateMode === "loading" ? (
              [0, 1, 2, 3].map((i) => <KpiCardSkeleton key={i} />)
            ) : (
              <>
                <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      Today&apos;s Net Revenue
                    </span>
                    <InfoTooltip
                      title="Today's Net Revenue"
                      description="Total paid merchandise & fees minus coupon discounts for 20 Dec 2026."
                      formula="SUM(net_merchandise + service_charge + tax)"
                    />
                  </div>
                  <p className="font-mono-num text-[22px] font-extrabold text-[var(--text-primary)] mt-1">
                    {formatIdr(todayRevenueIdr)}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2">
                    <span className="text-[12px] font-semibold text-[var(--status-success-ink)]">
                      +14.2% vs yesterday
                    </span>
                    <svg
                      viewBox="0 0 72 20"
                      className="w-[72px] h-5 text-[var(--status-success-ink)] shrink-0"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M2 16 L16 11 L28 14 L42 7 L56 9 L70 3"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                </div>

                <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      Unprocessed Paid Orders
                    </span>
                    <InfoTooltip
                      title="Unprocessed Paid Orders"
                      description="Paid orders awaiting packing station assignment."
                      formula="COUNT(orders WHERE status = 'paid')"
                    />
                  </div>
                  <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
                    {unprocessedCount}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2">
                    <StatusBadge tone={unprocessedCount > 0 ? "warning" : "success"}>
                      {unprocessedCount > 0
                        ? `Needs packing · ${unprocessedOrders[0]?.lookupCode ?? "Queue"}`
                        : "All clear"}
                    </StatusBadge>
                    <Link
                      to="/admin/orders?status=paid"
                      className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap"
                    >
                      Pack Now
                    </Link>
                  </div>
                </div>

                <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      Low-Stock SKUs (≤ 5)
                    </span>
                    <InfoTooltip
                      title="Low-Stock SKUs (≤ 5)"
                      description="Active variants at or below the default low-stock threshold of 5 pairs."
                      formula="COUNT(variants WHERE stock_available <= low_stock_threshold)"
                    />
                  </div>
                  <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
                    {lowStockCount}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2">
                    <StatusBadge tone={lowStockCount > 0 ? "warning" : "success"}>
                      {lowStockCount > 0 ? "Alert active · ≤ 5 units" : "Healthy"}
                    </StatusBadge>
                    <Link
                      to="/admin/products?stockStatus=low"
                      className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap"
                    >
                      Review SKUs
                    </Link>
                  </div>
                </div>

                <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      Unread Customer Chats
                    </span>
                    <InfoTooltip
                      title="Unread Customer Chats"
                      description="Open shopper threads awaiting a named-admin reply."
                      formula="COUNT(threads WHERE unread_staff_count > 0)"
                    />
                  </div>
                  <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
                    {unreadChatCount}
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2">
                    <StatusBadge tone="success">
                      {activeStaffCount} active staff
                    </StatusBadge>
                    <Link
                      to="/admin/chats"
                      className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap"
                    >
                      Open Inbox
                    </Link>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Analytics Row: 8-Day Bar Chart + Top Footwear Models + Payment Mix */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5">
              {stateMode === "loading" ? (
                <ChartCardSkeleton title="8-Day Revenue" />
              ) : (
                <section className="h-[328px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
                      8-Day Net Revenue (Rp Juta)
                      <InfoTooltip
                        title="8-Day Net Revenue"
                        description="Daily net paid revenue in millions of Rupiah."
                        formula="netRevenueIdr / 1,000,000 (WIB day boundary)"
                      />
                    </h2>
                    <span className="h-6 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-mono-num font-semibold text-[var(--text-secondary)] inline-flex items-center whitespace-nowrap">
                      Total: Rp {total8DayM.toFixed(1)}M
                    </span>
                  </div>
                  <div className="flex-1 min-h-0" aria-hidden="true">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={barData} accessibilityLayer={false}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-subtle)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={34}
                        />
                        <Tooltip
                          formatter={(val: unknown) => [`Rp ${String(val)}M`, "Net Revenue"]}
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
                              fill={i === barData.length - 1 ? "#C41E30" : "#DC6C54"}
                              fillOpacity={i === barData.length - 1 ? 1 : 0.85}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}
            </div>

            <div className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 h-[328px] flex flex-col">
              <h2 className="text-[15px] font-semibold mb-3 flex items-center gap-1.5">
                Top Footwear Models
                <InfoTooltip
                  title="Top Footwear Models"
                  description="Highest unit-volume sneaker models in the last 30 days."
                  formula="ORDER BY paid_units DESC LIMIT 5"
                />
              </h2>
              <div className="space-y-3.5 flex-1 overflow-y-auto">
                {ANALYTICS_TOP_PRODUCTS.map((p, i) => (
                  <div key={p.name} className="flex items-center gap-3">
                    <img
                      src={p.image}
                      alt=""
                      width={36}
                      height={36}
                      className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between text-[13px] gap-2">
                        <span className="font-medium truncate">
                          {i + 1}. {p.name}
                        </span>
                        <span className="font-mono-num text-[12px] text-[var(--text-secondary)] shrink-0">
                          {p.units} pairs
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.round((p.units / topUnitsMax) * 100)}%`,
                            backgroundColor: i === 0 ? "#C41E30" : "#DC6C54",
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="xl:col-span-3">
              {stateMode === "loading" ? (
                <ChartCardSkeleton title="Payment Mix" />
              ) : (
                <section className="h-[328px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
                  <h2 className="text-[15px] font-semibold mb-2 flex items-center gap-1.5">
                    Payment Mix
                    <InfoTooltip
                      title="Payment Mix"
                      description="Share of paid orders across Indonesian payment channels."
                      formula="GROUP BY payment_channel (max 6 slices)"
                    />
                  </h2>
                  <div className="relative flex-1 min-h-0" aria-hidden="true">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart accessibilityLayer={false}>
                        <Pie
                          data={ANALYTICS_PAYMENT_METHODS}
                          dataKey="orders"
                          nameKey="name"
                          innerRadius={52}
                          outerRadius={76}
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
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span className="font-mono-num text-[15px] font-extrabold text-[var(--text-primary)]">
                        {totalPaymentOrders}
                      </span>
                      <span className="text-[10.5px] text-[var(--text-muted)]">
                        Total Payments
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[11px] text-[var(--text-secondary)]">
                    {ANALYTICS_PAYMENT_METHODS.slice(0, 4).map((m, i) => {
                      const pct = Math.round((m.orders / totalPaymentOrders) * 100);
                      return (
                        <span
                          key={m.name}
                          className="flex items-center justify-between gap-2 font-mono-num"
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: CHART_COLORS[i] }}
                            />
                            {m.name}
                          </span>
                          <span className="shrink-0 text-[var(--text-muted)]">
                            {pct}% · {m.orders}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          </div>

          {/* Order Status Quick-Tracker + Online Staff Panel */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <section
              className={`${
                isManagerOrDev ? "xl:col-span-8" : "xl:col-span-12"
              } rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden`}
            >
              <div className="px-5 pt-4 pb-3 border-b border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[16px] font-bold">Order Status Quick-Tracker</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={bucket}
                      onChange={(e) => setBucket(e.target.value)}
                      aria-label="Filter dashboard order status bucket"
                      data-testid="dashboard-status-dropdown"
                      className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-medium"
                    >
                      {BUCKET_OPTIONS.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label} ({countForBucket(b.id)})
                        </option>
                      ))}
                    </select>
                    <Link
                      to="/admin/orders"
                      className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1"
                    >
                      View All Orders
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                <div role="tablist" aria-label="Order quick-tracker tabs" className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-2">
                  {TRACKER_TABS.map((t) => {
                    const active = bucket === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setBucket(t.id)}
                        className={`pb-1.5 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer ${
                          active
                            ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                            : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {t.label} ({countForBucket(t.id)})
                      </button>
                    );
                  })}
                </div>
              </div>

              {stateMode === "loading" ? (
                <div className="p-4">
                  <TableSkeleton rows={4} />
                </div>
              ) : stateMode === "empty" || queueOrders.length === 0 ? (
                <div className="p-6">
                  <SneakerEmptyState
                    title="No orders in selected bucket"
                    description="Switch the Order Status Quick-Tracker tab or dropdown to view another operational queue."
                  />
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Order status quick-tracker table"
                  className="overflow-x-auto"
                >
                  <table className="w-full text-[12.5px]">
                    <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Order Code</th>
                        <th className="py-2.5 px-3 font-semibold">Footwear</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Placed (WIB)</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Total</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {queueOrders.map((o) => (
                        <tr key={o.orderToken} className="h-[52px] hover:bg-[var(--bg-surface)]">
                          <td className="px-3 font-mono-num font-semibold whitespace-nowrap">
                            <Link
                              to={`/admin/orders/${o.orderToken}`}
                              className="brand-link hover:underline"
                            >
                              {o.lookupCode}
                            </Link>
                          </td>
                          <td className="px-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={o.image}
                                alt=""
                                width={30}
                                height={30}
                                className="w-7.5 h-7.5 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                              />
                              <span className="truncate max-w-[140px]">{o.productName}</span>
                            </div>
                          </td>
                          <td className="px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                            {formatDateWib(o.createdAt, true)}
                          </td>
                          <td className="px-3 font-mono-num text-right whitespace-nowrap">
                            {formatIdr(o.totalIdr)}
                          </td>
                          <td className="px-3 whitespace-nowrap">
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
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-bold">Online Staff &amp; Admins</h2>
                    <p className="text-[11.5px] text-[var(--text-muted)] font-mono-num">
                      Online ({activeStaffCount})
                    </p>
                  </div>
                  <StatusBadge tone="neutral">Manager Only</StatusBadge>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {staffList.map((stf) => (
                    <div key={stf.id} className="py-3 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="relative w-8 h-8 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11px] font-bold flex items-center justify-center shrink-0">
                          {getStaffInitials(stf.fullName)}
                          <span
                            aria-hidden="true"
                            className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[var(--bg-elevated)] ${
                              stf.presenceStatus === "online"
                                ? "bg-emerald-500"
                                : stf.presenceStatus === "idle"
                                  ? "bg-amber-500"
                                  : "bg-stone-400"
                            }`}
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold truncate">{stf.fullName}</p>
                          <p className="text-[11px] text-[var(--text-muted)] capitalize">
                            {stf.role.replace("_", " ")}
                          </p>
                        </div>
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
                        {stf.presenceStatus === "online" ? "Active now" : stf.presenceStatus}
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
