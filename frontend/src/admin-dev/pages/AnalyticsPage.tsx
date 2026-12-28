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
  StatusBadge,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { createAuditEntry } from "../services/opsApi";
import { opsLiveApi, type LiveAnalyticsOverview } from "../services/liveClient";
import { buildCsv, downloadCsvFile as downloadCsv } from "../utils/csv";
import {
  buildPrintableHtmlReport,
  buildSimplePdfBlob,
  downloadBlobFile,
} from "../utils/reportExport";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  parseMultiParam,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { ExportFormatMenu, type ExportFormat } from "../components/ExportFormatMenu";
import {
  OPS_CHART_AXIS_TICK_SM,
  OPS_CHART_TOOLTIP_ITEM_STYLE,
  OPS_CHART_TOOLTIP_LABEL_STYLE,
  OPS_CHART_TOOLTIP_STYLE,
} from "../utils/opsHelpers";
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
  className = "",
  children,
}: {
  title: string;
  desc: string;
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
          <InfoTooltip title={title} description={desc} />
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
  const { liveMode, staffUser, appendAudit } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const [liveData, setLiveData] = useState<LiveAnalyticsOverview | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const startDate = searchParams.get("startDate") || "2026-11-21";
  const endDate = searchParams.get("endDate") || "2026-12-20";
  const genderParam = searchParams.get("gender") || "";
  const originParam = searchParams.get("origin") || "";
  const provinceParam = searchParams.get("province") || "";
  const paymentChannelParam = searchParams.get("paymentChannel") || "";
  const genderFilters = parseMultiParam(genderParam);
  const originFilters = parseMultiParam(originParam);
  const provinceFilters = parseMultiParam(provinceParam);
  const paymentFilters = parseMultiParam(paymentChannelParam);

  const [draftFilters, setDraftFilters] = useState<{
    startDate: string;
    endDate: string;
    genders: string[];
    origins: string[];
    provinces: string[];
    paymentChannels: string[];
  }>({
    startDate,
    endDate,
    genders: genderFilters,
    origins: originFilters,
    provinces: provinceFilters,
    paymentChannels: paymentFilters,
  });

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
        gender: genderParam || undefined,
        origin: originParam || undefined,
        province: provinceParam || undefined,
        paymentChannel: paymentChannelParam || undefined,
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
  }, [liveMode, startDate, endDate, genderParam, originParam, provinceParam, paymentChannelParam, reloadKey]);

  // Deterministic scale factor when filters narrow the preview dataset
  const scale =
    (genderFilters.length > 0 ? Math.min(1, 0.35 + genderFilters.length * 0.2) : 1) *
    (originFilters.length > 0 ? Math.min(1, 0.4 + originFilters.length * 0.2) : 1) *
    (provinceFilters.length > 0 ? Math.min(1, 0.25 + provinceFilters.length * 0.15) : 1) *
    (paymentFilters.length > 0 ? Math.min(1, 0.3 + paymentFilters.length * 0.15) : 1);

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
    : provinceFilters.length > 0
      ? SEED_PROVINCIAL_SALES.filter((p) => provinceFilters.includes(p.province))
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
        .filter((g) => genderFilters.length === 0 || genderFilters.includes(g.gender))
        .map((g) => ({
          gender: GENDER_LABELS[g.gender] ?? g.gender,
          views: g.views,
          cart: g.addToCart,
          paid: g.paidOrders,
        }))
    : genderFilters.length > 0
      ? ANALYTICS_GENDER_FUNNEL.filter((g) => genderFilters.includes(g.gender.toLowerCase()))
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

  const ttStyle = OPS_CHART_TOOLTIP_STYLE;
  const ttItemStyle = OPS_CHART_TOOLTIP_ITEM_STYLE;
  const ttLabelStyle = OPS_CHART_TOOLTIP_LABEL_STYLE;

  const activeFilterCount =
    genderFilters.length +
    originFilters.length +
    provinceFilters.length +
    paymentFilters.length +
    (startDate !== "2026-11-21" || endDate !== "2026-12-20" ? 1 : 0);

  const handleGenerateExport = async (format: ExportFormat) => {
    setLiveError(null);
    const baseName = `aus-analytics-${startDate}-to-${endDate}`;
    try {
      if (liveMode) {
        const { blob, filename } = await opsLiveApi.exportAnalyticsBinary(
          {
            startDate,
            endDate,
            gender: genderParam || undefined,
            origin: originParam || undefined,
            province: provinceParam || undefined,
            paymentChannel: paymentChannelParam || undefined,
          },
          format
        );
        downloadBlobFile(filename, blob);
      } else {
        if (format === "csv") {
          downloadCsv(
            `${baseName}.csv`,
            buildCsv(
              ["metric_date_wib", "gross_idr_m", "net_idr_m"],
              dailySeries.map((d) => [d.label, d.grossM, d.netM])
            )
          );
        } else if (format === "html") {
          const html = buildPrintableHtmlReport({
            title: "Alpha Universal Sneakers — Analytics Report",
            subtitle: `Period (WIB): ${formatDateWib(`${startDate}T00:00:00+07:00`)} to ${formatDateWib(`${endDate}T00:00:00+07:00`)}`,
            generatedAtWib: formatDateWib(new Date().toISOString(), true),
            summaryPairs: [
              { label: "Net Revenue", value: formatIdr(totalNet) },
              { label: "Paid Orders", value: totalOrders },
              { label: "Avg Order Value", value: formatIdr(avgOrder) },
              { label: "Page Impressions", value: totalImpressions > 0 ? totalImpressions : "—" },
            ],
            headers: ["Date (WIB)", "Gross (Rp M)", "Net (Rp M)"],
            rows: dailySeries.map((d) => [d.label, d.grossM, d.netM]),
            footerNote: "Read-only aggregate analytics snapshot. Zero raw customer PII included.",
          });
          downloadBlobFile(`${baseName}.html`, new Blob([html], { type: "text/html;charset=utf-8" }));
        } else {
          const pdfBlob = buildSimplePdfBlob(
            "Alpha Universal Sneakers - Analytics Report",
            [
              `Period: ${startDate} to ${endDate} (WIB)`,
              `Net Revenue: ${formatIdr(totalNet)}`,
              `Paid Orders: ${totalOrders}`,
              `Avg Order Value: ${formatIdr(avgOrder)}`,
              `Impressions: ${totalImpressions > 0 ? totalImpressions : "Untracked"}`,
              "--- Daily Series ---",
              ...dailySeries.slice(0, 25).map((d) => `${d.label} | Gross: ${d.grossM}M | Net: ${d.netM}M`),
            ]
          );
          downloadBlobFile(`${baseName}.pdf`, pdfBlob);
        }
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "governance",
              "ANALYTICS_EXPORTED",
              staffUser,
              `${baseName}.${format}`,
              "—",
              `Generated ${format.toUpperCase()} analytics report`
            )
          );
        }
      }
      setToast(`Analytics report exported as .${format.toUpperCase()} & notification dispatched.`);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : `Failed to export analytics .${format}.`);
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
          <FilterPopover
            label="Filters"
            title="Analytics Filters"
            testId="analytics-filter-btn"
            activeCount={activeFilterCount}
            hasDraftChanges={
              draftFilters.startDate !== startDate ||
              draftFilters.endDate !== endDate ||
              serializeMultiParam(draftFilters.genders) !== genderParam ||
              serializeMultiParam(draftFilters.origins) !== originParam ||
              serializeMultiParam(draftFilters.provinces) !== provinceParam ||
              serializeMultiParam(draftFilters.paymentChannels) !== paymentChannelParam
            }
            onOpen={() =>
              setDraftFilters({
                startDate,
                endDate,
                genders: genderFilters,
                origins: originFilters,
                provinces: provinceFilters,
                paymentChannels: paymentFilters,
              })
            }
            onApply={() => {
              const next = new URLSearchParams(searchParams);
              const entries: Array<[string, string]> = [
                ["startDate", draftFilters.startDate],
                ["endDate", draftFilters.endDate],
                ["gender", serializeMultiParam(draftFilters.genders)],
                ["origin", serializeMultiParam(draftFilters.origins)],
                ["province", serializeMultiParam(draftFilters.provinces)],
                ["paymentChannel", serializeMultiParam(draftFilters.paymentChannels)],
              ];
              for (const [k, v] of entries) {
                if (v) next.set(k, v);
                else next.delete(k);
              }
              setSearchParams(next, { replace: true });
            }}
            onReset={() => {
              setDraftFilters({
                startDate: "2026-11-21",
                endDate: "2026-12-20",
                genders: [],
                origins: [],
                provinces: [],
                paymentChannels: [],
              });
              setSearchParams({}, { replace: true });
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-medium block mb-1">Start Date</span>
                <input
                  type="date"
                  aria-label="Analytics start date"
                  value={draftFilters.startDate}
                  onChange={(e) => setDraftFilters((d) => ({ ...d, startDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">End Date</span>
                <input
                  type="date"
                  aria-label="Analytics end date"
                  value={draftFilters.endDate}
                  onChange={(e) => setDraftFilters((d) => ({ ...d, endDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                />
              </label>
            </div>
            <FilterChecklistGroup
              label="Gender / Fit"
              testIdPrefix="analytics-filter-gender"
              selected={draftFilters.genders}
              onChange={(genders) => setDraftFilters((d) => ({ ...d, genders }))}
              options={[
                { value: "men", label: "Men" },
                { value: "women", label: "Women" },
                { value: "unisex", label: "Unisex" },
                { value: "kids", label: "Kids" },
              ]}
            />
            <FilterChecklistGroup
              label="Origin"
              testIdPrefix="analytics-filter-origin"
              selected={draftFilters.origins}
              onChange={(origins) => setDraftFilters((d) => ({ ...d, origins }))}
              options={[
                { value: "local", label: "Local Indonesian" },
                { value: "imported", label: "Imported Global" },
              ]}
            />
            <FilterChecklistGroup
              label="Region (Province)"
              testIdPrefix="analytics-filter-province"
              selected={draftFilters.provinces}
              onChange={(provinces) => setDraftFilters((d) => ({ ...d, provinces }))}
              options={ANALYTICS_PROV_ORIGINS.map((p) => ({ value: p, label: p }))}
            />
            <FilterChecklistGroup
              label="Payment Channel"
              testIdPrefix="analytics-filter-payment"
              selected={draftFilters.paymentChannels}
              onChange={(paymentChannels) =>
                setDraftFilters((d) => ({ ...d, paymentChannels }))
              }
              options={
                liveMode
                  ? Object.entries(PAYMENT_CHANNEL_LABELS).map(([code, label]) => ({
                      value: code,
                      label,
                    }))
                  : ANALYTICS_PAYMENT_METHODS.map((p) => ({ value: p.name, label: p.name }))
              }
            />
          </FilterPopover>
          <ExportFormatMenu
            label="Generate Report Analytics"
            testId="analytics-generate-export-btn"
            onSelect={(fmt) => void handleGenerateExport(fmt)}
          />
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}

      {/* 4 Clean KPI Cards (sparklines intentionally removed in v1.7.0 Wave 4) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { t: "Net Revenue", v: formatIdr(totalNet), d: "Paid merchandise revenue after coupon discounts in the selected window.", sub: "Filtered WIB total" },
          { t: "Paid Orders", v: String(totalOrders), d: "Completed paid orders matching your active filters.", sub: "Completed payment orders" },
          { t: "Avg Order Value", v: formatIdr(avgOrder), d: "Average net merchandise value per paid order.", sub: "Per paid order" },
          {
            t: "Page Impressions",
            v: totalImpressions > 0 ? totalImpressions.toLocaleString("id-ID") : "—",
            d: "Tracked storefront page views across the selected window.",
            sub: totalImpressions > 0 ? "Tracked storefront views" : "Untracked in selected window",
          },
        ].map((k) => (
          <div key={k.t} data-testid={`analytics-kpi-${k.t.toLowerCase().replace(/\s+/g, "-")}`} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)]">
              <span>{k.t}</span>
              <InfoTooltip title={k.t} description={k.d} />
            </div>
            <p className="font-mono-num text-[22px] font-extrabold truncate">{k.v}</p>
            <span className="text-[11px] text-[var(--text-muted)]">{k.sub}</span>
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
          >
            {dailySeries.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailySeries} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={OPS_CHART_AXIS_TICK_SM} minTickGap={18} />
                  <YAxis tick={OPS_CHART_AXIS_TICK_SM} width={34} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                  <Area type="monotone" dataKey="grossM" name="Gross (M)" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.18} isAnimationActive={false} />
                  <Area type="monotone" dataKey="netM" name="Net (M)" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.26} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="2. Payment Methods Used"
            desc="Distribution across GoPay, QRIS, Bank VA, OVO, DANA, and Minimarket."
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
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-6"
            title="3. Regions Shipped (Top 10 Provinces)"
            desc="Orders fulfilled per Indonesian province."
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
                  <XAxis type="number" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis type="category" dataKey="province" width={104} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Bar dataKey="ordersCount" fill="var(--chart-1)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-6"
            title="4. Top Products (Pairs Sold)"
            desc="Best-selling models overall in active date span."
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
                            backgroundColor: i === 0 ? "var(--chart-1)" : "var(--chart-2)",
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
          >
            {genderFunnelData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart accessibilityLayer={false} data={genderFunnelData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="gender" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis tick={OPS_CHART_AXIS_TICK_SM} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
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
          >
            {genderShareData.length === 0 || genderShareData.every((g) => g.value === 0) ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie data={genderShareData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} rootTabIndex={-1} isAnimationActive={false}>
                    {genderShareData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-7"
            title="7. Impressions vs. Conversion Rate"
            desc="First-party daily impressions paired with conversion percentage."
          >
            {impressionsSeries.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={impressionsSeries} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis yAxisId="left" tick={OPS_CHART_AXIS_TICK_SM} width={40} />
                  <YAxis yAxisId="right" orientation="right" tick={OPS_CHART_AXIS_TICK_SM} width={34} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                  <Bar yAxisId="left" dataKey="impressions" name="Impressions" fill="var(--chart-2)" fillOpacity={0.62} isAnimationActive={false} />
                  <Line yAxisId="right" type="monotone" dataKey="convPct" name="Conv %" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-5"
            title="8. Local vs. Imported Split (%)"
            desc="Indonesian local brands vs. imported global brands share."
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
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="9. EU Size Demand"
            desc="Pairs sold by EU size (EU 36–44)."
          >
            {euSizeData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={euSizeData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="size" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis tick={OPS_CHART_AXIS_TICK_SM} width={30} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
                  <Bar dataKey="pairs" fill="var(--chart-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="10a. Order & Return Health"
            desc="Weekly stacked fulfillment vs. return/cancellation volume."
          >
            {orderHealthData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={orderHealthData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="week" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis tick={OPS_CHART_AXIS_TICK_SM} width={30} />
                  <Tooltip contentStyle={ttStyle} itemStyle={ttItemStyle} labelStyle={ttLabelStyle} />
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
          >
            {couponImpactData.length === 0 ? (
              <EmptyChartNotice />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={couponImpactData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={OPS_CHART_AXIS_TICK_SM} />
                  <YAxis
                    tick={OPS_CHART_AXIS_TICK_SM}
                    width={54}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val) => formatIdr(Number(val))}
                    contentStyle={ttStyle}
                    itemStyle={ttItemStyle}
                    labelStyle={ttLabelStyle}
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
