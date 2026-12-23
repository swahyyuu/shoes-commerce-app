import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  ChartCardSkeleton,
  PermissionGuardCard,
  UiStatePreviewBar,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import { useOps } from "../context/OpsContext";
import { opsLiveApi, type LiveAnalyticsOverview } from "../services/liveClient";
import {
  ANALYTICS_COUPON_IMPACT,
  ANALYTICS_EU_SIZE_DEMAND,
  ANALYTICS_GENDER_FUNNEL,
  ANALYTICS_GENDER_SHARE,
  ANALYTICS_ORDER_HEALTH,
  ANALYTICS_ORIGIN_SPLIT,
  ANALYTICS_PAYMENT_METHODS,
  ANALYTICS_PROV_ORIGINS,
  ANALYTICS_TOP_PRODUCTS,
  SEED_ANALYTICS_30_DAYS,
  SEED_PROVINCIAL_SALES,
} from "../data/mockData";

const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

function ChartCard({
  title,
  desc,
  formula,
  className = "",
  children,
}: {
  title: string;
  desc: string;
  formula: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col h-[320px] ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-[14px] sm:text-[15px] font-semibold flex items-center gap-1.5">
          <span>{title}</span>
          <InfoTooltip title={title} description={desc} formula={formula} />
        </h2>
      </div>
      <div className="flex-1 min-h-0" aria-hidden="true">{children}</div>
    </section>
  );
}

const PAYMENT_CHANNEL_LABELS: Record<string, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  qris: "QRIS",
  va_bca: "BCA VA",
  va_bni: "BNI VA",
  va_bri: "BRI VA",
  va_mandiri: "Mandiri VA",
  va_permata: "Permata VA",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

const GENDER_LABELS: Record<string, string> = {
  men: "Men",
  women: "Women",
  unisex: "Unisex",
  kids: "Kids",
};

function EmptyChartNotice() {
  return (
    <div className="h-full flex items-center justify-center text-[12px] text-[var(--text-muted)]">
      No data in selected range
    </div>
  );
}

/**
 * Dedicated Full E-Commerce Analytics Page (/admin/analytics).
 * Route-guarded for Admin Manager & Developer ONLY. Contains all 10 PRD FR-17 chart panels.
 */
export function AnalyticsPage() {
  const { liveMode } = useOps();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();
  const [liveData, setLiveData] = useState<LiveAnalyticsOverview | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const startDate = searchParams.get("startDate") || "2026-11-21";
  const endDate = searchParams.get("endDate") || "2026-12-20";
  const gender = searchParams.get("gender") || "";
  const origin = searchParams.get("origin") || "";
  const province = searchParams.get("province") || "";
  const paymentChannel = searchParams.get("paymentChannel") || "";

  const retryLiveLoad = useCallback(() => {
    setLiveError(null);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveLoading(true);
    setLiveError(null);
    opsLiveApi
      .getAnalyticsOverview(startDate, endDate, {
        gender: gender || undefined,
        origin: origin || undefined,
        province: province || undefined,
        paymentChannel: paymentChannel || undefined,
      })
      .then((res) => {
        if (!active) return;
        setLiveData(res);
        setLiveError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLiveData(null);
        setLiveError(err instanceof Error ? err.message : "Failed to load live analytics.");
      })
      .finally(() => {
        if (!active) return;
        setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, startDate, endDate, gender, origin, province, paymentChannel, reloadKey]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  if (stateMode === "guard") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Manager Analytics Restricted"
        message="Full E-Commerce Analytics (/admin/analytics) is restricted to Admin Manager and Developer roles."
        actionLabel="Return to Analytics"
        onAction={() => setStateMode("populated")}
      />
    );
  }

  // Deterministic scale factor when filters narrow the preview dataset
  const scale =
    (gender ? 0.55 : 1) *
    (origin ? 0.58 : 1) *
    (province ? 0.42 : 1) *
    (paymentChannel ? 0.45 : 1);

  const legendFormatter = (value: string) => (
    <span style={{ color: "var(--text-secondary)" }}>{value}</span>
  );

  // In live mode, map every chart directly from /api/ops/analytics/overview (zero silent mock fallback).
  const dailySeries = liveMode
    ? (liveData?.revenueSeries ?? []).map((d) => ({
        date: d.date,
        label: d.labelWib.slice(0, 6),
        grossM: Number((d.grossIdr / 1_000_000).toFixed(2)),
        netM: Number((d.netIdr / 1_000_000).toFixed(2)),
      }))
    : SEED_ANALYTICS_30_DAYS.map((d) => ({
        date: d.dateIso,
        label: formatDateWib(d.dateIso).slice(0, 6),
        grossM: Math.round((d.grossRevenueIdr * scale) / 1_000_000),
        netM: Math.round((d.netRevenueIdr * scale) / 1_000_000),
        impressions: Math.round(d.impressionsCount * scale),
        convPct: Number(((d.ordersCount / Math.max(d.uniqueVisitors, 1)) * 100).toFixed(2)),
      }));

  const impressionsSeries = liveMode
    ? (liveData?.impressionsConversion ?? []).slice(-14).map((d) => ({
        label: d.labelWib.slice(0, 6),
        impressions: d.impressions,
        convPct: d.conversionRatePercent,
      }))
    : dailySeries.slice(-14);

  const paymentData = liveMode
    ? (liveData?.paymentRails ?? []).map((p) => ({
        name: PAYMENT_CHANNEL_LABELS[p.channel] ?? p.channel,
        orders: p.count,
      }))
    : ANALYTICS_PAYMENT_METHODS;

  const provincesData = liveMode
    ? (liveData?.provinces ?? []).slice(0, 7).map((p) => ({
        province: p.province,
        ordersCount: p.orderCount,
      }))
    : province
      ? SEED_PROVINCIAL_SALES.filter((p) => p.province === province)
      : SEED_PROVINCIAL_SALES.slice(0, 7);

  const topProductsData = liveMode
    ? (liveData?.topProducts ?? []).slice(0, 7).map((p) => ({
        name: p.productName,
        units: p.unitsSold,
      }))
    : ANALYTICS_TOP_PRODUCTS;

  const genderFunnelData = liveMode
    ? (liveData?.genderFunnel ?? [])
        .filter((g) => !gender || g.gender === gender)
        .map((g) => ({
          gender: GENDER_LABELS[g.gender] ?? g.gender,
          views: g.views,
          cart: g.addToCart,
          paid: g.paidOrders,
        }))
    : gender
      ? ANALYTICS_GENDER_FUNNEL.filter((g) => g.gender.toLowerCase() === gender)
      : ANALYTICS_GENDER_FUNNEL;

  const genderShareData = liveMode
    ? (liveData?.genderFunnel ?? []).map((g) => ({
        name: GENDER_LABELS[g.gender] ?? g.gender,
        value: g.sharePercent,
      }))
    : ANALYTICS_GENDER_SHARE;

  const originSplitData = liveMode
    ? (liveData?.originSplit ?? []).map((o) => ({
        name: o.origin === "local" ? "Local Indonesian" : "Imported Global",
        value: o.sharePercent,
      }))
    : ANALYTICS_ORIGIN_SPLIT;

  const euSizeData = liveMode
    ? (liveData?.euSizeDemand ?? []).map((s) => ({
        size: `EU ${s.sizeEu}`,
        pairs: s.unitsSold,
      }))
    : ANALYTICS_EU_SIZE_DEMAND;

  const orderHealthData = liveMode
    ? (() => {
        const daily = liveData?.orderHealth.daily ?? [];
        const buckets: Array<{ week: string; delivered: number; active: number; returned: number; cancelled: number }> = [];
        for (let i = 0; i < daily.length; i += 7) {
          const chunk = daily.slice(i, i + 7);
          const weekLabel = chunk[0]?.labelWib.slice(0, 6) ?? `W${Math.floor(i / 7) + 1}`;
          buckets.push({
            week: weekLabel,
            delivered: chunk.reduce((a, r) => a + r.delivered, 0),
            active: chunk.reduce((a, r) => a + r.pendingPayment + r.paid + r.packing + r.shipped, 0),
            returned: chunk.reduce((a, r) => a + r.refunded, 0),
            cancelled: chunk.reduce((a, r) => a + r.cancelled, 0),
          });
        }
        return buckets;
      })()
    : ANALYTICS_ORDER_HEALTH;

  const couponImpactData = liveMode
    ? liveData
      ? [
          { label: "With Coupon", aovIdr: liveData.couponImpact.withCoupon.aovIdr },
          { label: "No Coupon", aovIdr: liveData.couponImpact.withoutCoupon.aovIdr },
        ]
      : []
    : ANALYTICS_COUPON_IMPACT;

  const totalNet = liveMode
    ? Number(liveData?.revenueTotals.netIdr ?? 0)
    : Math.round(SEED_ANALYTICS_30_DAYS.reduce((s, d) => s + d.netRevenueIdr, 0) * scale);
  const totalOrders = liveMode
    ? Number(liveData?.revenueTotals.paidOrderCount ?? 0)
    : Math.round(SEED_ANALYTICS_30_DAYS.reduce((s, d) => s + d.ordersCount, 0) * scale);
  const totalImpressions = liveMode
    ? (liveData?.impressionsConversion ?? []).reduce((s, d) => s + d.impressions, 0)
    : Math.round(SEED_ANALYTICS_30_DAYS.reduce((s, d) => s + d.impressionsCount, 0) * scale);
  const avgOrder = Math.round(totalNet / Math.max(totalOrders, 1));

  const ttStyle = {
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-strong)",
    borderRadius: 8,
    fontSize: 12,
  };

  const hasFilters = Boolean(gender || origin || province || paymentChannel);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">
            Full E-Commerce Analytics
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] font-mono">
            {formatDateWib(`${startDate}T00:00:00+07:00`)} – {formatDateWib(`${endDate}T00:00:00+07:00`)} (WIB) · Read-Only aus_analytics_ro_role
          </p>
        </div>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      {/* URL-Synced Global Analytics Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="date"
          aria-label="Analytics start date"
          value={startDate}
          onChange={(e) => setParam("startDate", e.target.value)}
          className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[12px]"
        />
        <input
          type="date"
          aria-label="Analytics end date"
          value={endDate}
          onChange={(e) => setParam("endDate", e.target.value)}
          className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[12px]"
        />
        <select aria-label="Filter gender" value={gender} onChange={(e) => setParam("gender", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]">
          <option value="">All Genders</option>
          <option value="men">Men</option>
          <option value="women">Women</option>
          <option value="unisex">Unisex</option>
          <option value="kids">Kids</option>
        </select>
        <select aria-label="Filter origin" value={origin} onChange={(e) => setParam("origin", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]">
          <option value="">All Origins</option>
          <option value="local">Local Indonesian</option>
          <option value="imported">Imported Global</option>
        </select>
        <select aria-label="Filter province" value={province} onChange={(e) => setParam("province", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]">
          <option value="">All Provinces</option>
          {ANALYTICS_PROV_ORIGINS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        <select aria-label="Filter payment channel" value={paymentChannel} onChange={(e) => setParam("paymentChannel", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]">
          <option value="">All Payments</option>
          {liveMode
            ? Object.entries(PAYMENT_CHANNEL_LABELS).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))
            : ANALYTICS_PAYMENT_METHODS.map((p) => (
                <option key={p.name} value={p.name}>{p.name}</option>
              ))}
        </select>
        {hasFilters && (
          <button
            type="button"
            onClick={() => setSearchParams({}, { replace: true })}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* 4-Card KPI Strip with (i) Tooltips */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { t: "Net Revenue", v: formatIdr(totalNet), f: "SUM(subtotal - discount)" },
          { t: "Paid Orders", v: String(totalOrders), f: "COUNT(paid orders)" },
          { t: "Avg Order Value", v: formatIdr(avgOrder), f: "totalNet / totalOrders" },
          { t: "Page Impressions", v: totalImpressions.toLocaleString("id-ID"), f: "COUNT(page_impressions)" },
        ].map((k) => (
          <div key={k.t} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>{k.t}</span>
              <InfoTooltip title={k.t} description={`Filtered WIB metric for ${k.t}.`} formula={k.f} />
            </div>
            <p className="font-mono-num text-[20px] font-bold mt-1 truncate">{k.v}</p>
          </div>
        ))}
      </div>

      {stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : liveMode && liveError ? (
        <ApiErrorBanner
          title="Live analytics unavailable"
          message={liveError}
          onRetry={retryLiveLoad}
        />
      ) : stateMode === "loading" || (liveMode && liveLoading && !liveData) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <ChartCardSkeleton key={i} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <ChartCard
            className="lg:col-span-8"
            title="1. Revenue Growth (Gross vs Net IDR Juta)"
            desc="Daily gross order value vs. net revenue after coupons."
            formula="grossRevenueIdr & netRevenueIdr (30d WIB)"
          >
            {dailySeries.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailySeries} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 10 }} minTickGap={18} />
                  <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={34} />
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                  <Area type="monotone" dataKey="grossM" name="Gross (M)" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.14} isAnimationActive={false} />
                  <Area type="monotone" dataKey="netM" name="Net (M)" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.22} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="2. Payment Methods Used"
            desc="Distribution across GoPay, QRIS, Bank VA, OVO, DANA, and Minimarket."
            formula="COUNT(orders) GROUP BY payment_channel"
          >
            {paymentData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie data={paymentData} dataKey="orders" nameKey="name" innerRadius={50} outerRadius={80} rootTabIndex={-1} isAnimationActive={false}>
                    {paymentData.map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-6"
            title="3. Regions Shipped (Top 10 Provinces)"
            desc="Orders fulfilled per Indonesian province."
            formula="COUNT(orders) GROUP BY shipping_province"
          >
            {provincesData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  accessibilityLayer={false}
                  data={provincesData}
                  layout="vertical"
                  margin={{ left: 10 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                  <YAxis type="category" dataKey="province" width={104} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                  <Tooltip contentStyle={ttStyle} />
                  <Bar dataKey="ordersCount" fill="var(--chart-1)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-6"
            title="4. Top Products (Pairs Sold)"
            desc="Best-selling models overall in active date span."
            formula="SUM(order_items.qty) GROUP BY product_id"
          >
            {topProductsData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topProductsData} layout="vertical" margin={{ left: 10 }} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={125} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                  <Tooltip contentStyle={ttStyle} />
                  <Bar dataKey="units" fill="var(--chart-4)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-7"
            title="5. Gender Interactions Funnel"
            desc="Views, Add-to-Cart, and Paid Orders by Men/Women/Unisex/Kids."
            formula="page_impressions -> cart_adds -> paid_orders"
          >
            {genderFunnelData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart accessibilityLayer={false} data={genderFunnelData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="gender" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                  <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                  <Bar dataKey="views" name="Views" fill="var(--chart-5)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="cart" name="Add to Cart" fill="var(--chart-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="paid" name="Paid Orders" fill="var(--chart-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-5"
            title="6. Gender Interaction Share (%)"
            desc="Share of catalog impressions by gender category."
            formula="views(gender) / total_views * 100"
          >
            {genderShareData.length === 0 || genderShareData.every((g) => g.value === 0) ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie data={genderShareData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} rootTabIndex={-1} isAnimationActive={false}>
                    {genderShareData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-7"
            title="7. Impressions vs. Conversion Rate"
            desc="First-party daily impressions paired with conversion percentage."
            formula="paid_orders / unique_visitors * 100"
          >
            {impressionsSeries.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={impressionsSeries} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                  <YAxis yAxisId="left" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={40} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={34} />
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                  <Bar yAxisId="left" dataKey="impressions" name="Impressions" fill="var(--chart-2)" fillOpacity={0.55} isAnimationActive={false} />
                  <Line yAxisId="right" type="monotone" dataKey="convPct" name="Conv %" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-5"
            title="8. Local vs. Imported Split (%)"
            desc="Indonesian local brands vs. imported global brands share."
            formula="COUNT(order_items) GROUP BY brand_origin"
          >
            {originSplitData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie data={originSplitData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} rootTabIndex={-1} isAnimationActive={false}>
                    <Cell fill="var(--chart-1)" />
                    <Cell fill="var(--chart-4)" />
                  </Pie>
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="9. EU Size Demand"
            desc="Pairs sold by EU size (EU 36–44)."
            formula="SUM(qty) GROUP BY size_eu"
          >
            {euSizeData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={euSizeData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="size" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                  <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={30} />
                  <Tooltip contentStyle={ttStyle} />
                  <Bar dataKey="pairs" fill="var(--chart-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="10a. Order & Return Health"
            desc="Weekly stacked fulfillment vs. return/cancellation volume."
            formula="COUNT(orders/returns) by week WIB"
          >
            {orderHealthData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={orderHealthData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="week" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                  <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={30} />
                  <Tooltip contentStyle={ttStyle} />
                  <Legend wrapperStyle={{ fontSize: 10 }} formatter={legendFormatter} />
                  <Bar dataKey="delivered" stackId="a" fill="var(--chart-4)" isAnimationActive={false} />
                  <Bar dataKey="active" stackId="a" fill="var(--chart-5)" isAnimationActive={false} />
                  <Bar dataKey="returned" stackId="a" fill="var(--chart-3)" isAnimationActive={false} />
                  <Bar dataKey="cancelled" stackId="a" fill="var(--chart-1)" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="10b. Coupon AOV Impact"
            desc="Average Order Value with vs. without a single non-stackable coupon."
            formula="AVG(total_idr) split by coupon_code IS NOT NULL"
          >
            {couponImpactData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={couponImpactData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: "var(--text-muted)", fontSize: 10 }}
                    width={54}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val) => formatIdr(Number(val))}
                    contentStyle={ttStyle}
                  />
                  <Bar dataKey="aovIdr" name="Avg Order Value" fill="var(--chart-6)" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
}
