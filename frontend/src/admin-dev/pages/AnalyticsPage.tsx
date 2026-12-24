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
import { Download, Printer, Settings, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  ChartCardSkeleton,
  StatusBadge,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi, type LiveAnalyticsOverview } from "../services/liveClient";
import { buildCsv, downloadCsvFile as downloadCsv } from "../utils/csv";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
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
interface AnalyticsConfigState {
  defaultWindowDays: number;
  currencyUnit: "juta_idr" | "full_idr";
  showComparisonDelta: boolean;
  conversionTargetPercent: number;
}

const DEFAULT_ANALYTICS_CONFIG: AnalyticsConfigState = {
  defaultWindowDays: 30,
  currencyUnit: "juta_idr",
  showComparisonDelta: true,
  conversionTargetPercent: 2.5,
};

export function AnalyticsPage() {
  const { liveMode } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const [liveData, setLiveData] = useState<LiveAnalyticsOverview | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [configOpen, setConfigOpen] = useState(false);
  const [config, setConfig] = useState<AnalyticsConfigState>(DEFAULT_ANALYTICS_CONFIG);
  const [configDraft, setConfigDraft] = useState<AnalyticsConfigState>(DEFAULT_ANALYTICS_CONFIG);
  const [configConfirmOpen, setConfigConfirmOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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
    Promise.all([
      opsLiveApi.getAnalyticsOverview(startDate, endDate, {
        gender: gender || undefined,
        origin: origin || undefined,
        province: province || undefined,
        paymentChannel: paymentChannel || undefined,
      }),
      opsLiveApi.getAnalyticsConfig().catch(() => null),
    ])
      .then(([res, cfg]) => {
        if (!active) return;
        setLiveData(res);
        if (cfg) {
          setConfig(cfg.config);
          setConfigDraft(cfg.config);
        }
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
        image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      }))
    : ANALYTICS_TOP_PRODUCTS;
  const maxTopUnits = Math.max(...topProductsData.map((p) => p.units), 1);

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

  const handleExportCsv = async () => {
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportAnalyticsCsv({
          startDate,
          endDate,
          gender: gender || undefined,
          origin: origin || undefined,
          province: province || undefined,
          paymentChannel: paymentChannel || undefined,
        });
        downloadCsv(`aus-analytics-${startDate}-to-${endDate}.csv`, csv);
      } else {
        downloadCsv(
          `aus-analytics-${startDate}-to-${endDate}.csv`,
          buildCsv(
            ["metric_date_wib", "gross_idr_m", "net_idr_m"],
            dailySeries.map((d) => [d.label, d.grossM, d.netM])
          )
        );
      }
      setToast("Analytics CSV exported (formula-safe).");
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : "Failed to export analytics CSV.");
    }
  };

  const handleCommitConfig = async (token: string) => {
    setConfigConfirmOpen(false);
    try {
      if (liveMode) {
        await opsLiveApi.updateAnalyticsConfig(configDraft, token);
      }
      setConfig(configDraft);
      setConfigOpen(false);
      setToast("Metric config saved (ANALYTICS-CONFIG audited).");
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : "Failed to save metric config.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Full E-Commerce Analytics
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] font-mono">
            {formatDateWib(`${startDate}T00:00:00+07:00`)} – {formatDateWib(`${endDate}T00:00:00+07:00`)} (WIB) · Read-Only analytics access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0 no-print">
          <button
            type="button"
            data-testid="analytics-export-csv-btn"
            onClick={() => void handleExportCsv()}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            data-testid="analytics-print-pdf-btn"
            onClick={() => window.print()}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            Export PDF
          </button>
          <button
            type="button"
            data-testid="analytics-config-btn"
            onClick={() => {
              setConfigDraft(config);
              setConfigOpen(true);
            }}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" aria-hidden="true" />
            Metric Config
          </button>
          <Link
            to="/admin/reports"
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5"
          >
            View Live Reports
          </Link>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}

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

      {/* 4 Sparkline KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { t: "Net Revenue", v: formatIdr(totalNet), f: "SUM(subtotal - discount)", sub: "Filtered WIB total" },
          { t: "Paid Orders", v: String(totalOrders), f: "COUNT(paid orders)", sub: `Target conv: ${config.conversionTargetPercent}%` },
          { t: "Avg Order Value", v: formatIdr(avgOrder), f: "totalNet / totalOrders", sub: "Per paid order" },
          {
            t: "Page Impressions",
            v: totalImpressions > 0 ? totalImpressions.toLocaleString("id-ID") : "—",
            f: "COUNT(page_impressions)",
            sub: totalImpressions > 0 ? "Tracked storefront views" : "Untracked in selected window",
          },
        ].map((k) => (
          <div key={k.t} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)]">
              <span>{k.t}</span>
              <InfoTooltip title={k.t} description={`Filtered WIB metric for ${k.t}.`} formula={k.f} />
            </div>
            <p className="font-mono-num text-[22px] font-extrabold truncate">{k.v}</p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--text-muted)]">{k.sub}</span>
              <svg viewBox="0 0 60 16" className="w-[60px] h-4 text-[var(--status-success-ink)] shrink-0" fill="none" aria-hidden="true">
                <path d="M1 13 L14 10 L26 11 L38 6 L49 7 L59 2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
          </div>
        ))}
      </div>

      {liveMode && liveError ? (
        <ApiErrorBanner
          title="Live analytics unavailable"
          message={liveError}
          onRetry={retryLiveLoad}
        />
      ) : liveMode && liveLoading && !liveData ? (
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
              <div className="h-full overflow-y-auto space-y-2.5 pr-1">
                {topProductsData.map((p, i) => (
                  <div key={p.name} className="flex items-center gap-2.5">
                    <img
                      src={p.image}
                      alt=""
                      width={32}
                      height={32}
                      className="w-8 h-8 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium truncate text-[var(--text-primary)]">{p.name}</span>
                        <span className="font-mono-num font-bold text-[var(--text-secondary)] shrink-0">
                          {p.units} pairs
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.max(4, Math.round((p.units / maxTopUnits) * 100))}%`,
                            backgroundColor: i === 0 ? "#C41E30" : "#DC6C54",
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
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

      {configOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45 no-print">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Metric Config"
            className="w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">Metric Config</h2>
              <button
                type="button"
                aria-label="Close metric config"
                onClick={() => setConfigOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Default window (days)</span>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={configDraft.defaultWindowDays}
                  onChange={(e) =>
                    setConfigDraft((d) => ({ ...d, defaultWindowDays: Number(e.target.value) || 30 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Currency display unit</span>
                <select
                  value={configDraft.currencyUnit}
                  onChange={(e) =>
                    setConfigDraft((d) => ({ ...d, currencyUnit: e.target.value as "juta_idr" | "full_idr" }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="juta_idr">IDR Juta (M)</option>
                  <option value="full_idr">Full Integer IDR</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Conversion target (%)</span>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={100}
                  value={configDraft.conversionTargetPercent}
                  onChange={(e) =>
                    setConfigDraft((d) => ({ ...d, conversionTargetPercent: Number(e.target.value) || 2.5 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={configDraft.showComparisonDelta}
                  onChange={(e) =>
                    setConfigDraft((d) => ({ ...d, showComparisonDelta: e.target.checked }))
                  }
                />
                <span>Show vs-previous comparison deltas</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setConfigOpen(false)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setConfigConfirmOpen(true)}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Save Config
              </button>
            </div>
          </div>
        </div>
      )}

      <TypedConfirmCrudModal
        open={configConfirmOpen}
        onClose={() => setConfigConfirmOpen(false)}
        title="Confirm Metric Config Update"
        description="Updates analytics configuration and records an audit event."
        expectedToken="ANALYTICS-CONFIG"
        diffs={[
          { field: "Window (days)", before: String(config.defaultWindowDays), after: String(configDraft.defaultWindowDays) },
          { field: "Conv Target (%)", before: String(config.conversionTargetPercent), after: String(configDraft.conversionTargetPercent) },
        ]}
        onConfirm={(token) => void handleCommitConfig(token)}
      />
    </div>
  );
}
