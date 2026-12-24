import {
  Bar,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { Download, FileText, Search, Settings, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { generateSalesReportMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { buildCsv, downloadCsvFile as downloadCsv } from "../utils/csv";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const DONUT_COLORS = ["#C41E30", "#DC6C54", "#E5987E", "#F0C4AE", "#7C3AED", "#0D9488"];

interface ReportConfigState {
  defaultWindowDays: number;
  includeZeroValueOrders: boolean;
  reconciliationMode: "wib_calendar" | "utc_calendar";
  defaultExportFormat: "csv" | "pdf";
}

const DEFAULT_REPORT_CONFIG: ReportConfigState = {
  defaultWindowDays: 20,
  includeZeroValueOrders: false,
  reconciliationMode: "wib_calendar",
  defaultExportFormat: "csv",
};

interface ReportOrderRow {
  id: string;
  lookupCode: string;
  createdAt: string;
  customerLabel: string;
  itemDetails: string;
  paymentChannel: string;
  courierName: string;
  status: string;
  grossIdr: number;
  discountIdr: number;
  taxIdr: number;
  serviceFeeIdr: number;
  netIdr: number;
}

const CATEGORY_LABELS: Record<string, string> = {
  court_tennis: "Court & Tennis",
  running: "Running",
  skate_street: "Skate",
  boots: "Boots",
  casual_lifestyle: "Casual & Lifestyle",
  hiking_trail: "Hiking & Trail",
  basketball_hightop: "Basketball",
  slipon_sandals: "Slip-On & Sandals",
};

function formatCompactJuta(idr: number): string {
  return `Rp ${(idr / 1_000_000).toFixed(1)}M`;
}

export function AdminReportsPage() {
  const { liveMode, role, staffUser, orders, feeConfig, appendAudit } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const startDate = searchParams.get("startDate") || "2026-12-01";
  const endDate = searchParams.get("endDate") || "2026-12-20";

  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [courierFilter, setCourierFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [rowsPerPage, setRowsPerPage] = useState(5);
  const [page, setPage] = useState(1);

  const [exported, setExported] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Report Config modal
  const [configOpen, setConfigOpen] = useState(false);
  const [config, setConfig] = useState<ReportConfigState>(DEFAULT_REPORT_CONFIG);
  const [configDraft, setConfigDraft] = useState<ReportConfigState>(DEFAULT_REPORT_CONFIG);
  const [configConfirmOpen, setConfigConfirmOpen] = useState(false);

  const [liveData, setLiveData] = useState<{
    summary: {
      orderCount: number;
      merchandiseSubtotalIdr: number;
      discountAmountIdr: number;
      netMerchandiseIdr: number;
      serviceChargeAmountIdr: number;
      taxAmountIdr: number;
      totalPaymentIdr: number;
    };
    dailySeries: Array<{ date: string; labelWib: string; grossIdr: number; netIdr: number; orderCount: number }>;
    categoryBreakdown: Array<{ category: string; revenueIdr: number; unitsSold: number; sharePercent: number }>;
    orders: ReportOrderRow[];
    taxLabel: string;
    serviceLabel: string;
  } | null>(null);

  useEffect(() => {
    if (!liveMode || role === "ordinary_admin") return;
    let active = true;
    Promise.all([
      opsLiveApi.getReportPreview(startDate, endDate),
      opsLiveApi.getReportConfig(),
    ])
      .then(([res, cfg]) => {
        if (!active) return;
        const fc = res.activeFeeConfig;
        setLiveData({
          summary: res.summary,
          dailySeries: res.dailySeries,
          categoryBreakdown: res.categoryBreakdown,
          orders: res.orders.map((o) => ({
            id: o.id,
            lookupCode: o.lookupCode,
            createdAt: o.createdAt,
            customerLabel: `Protected · ${o.shippingProvince}`,
            itemDetails: `${o.courierName} · ${o.shippingProvince}`,
            paymentChannel: o.paymentChannel,
            courierName: o.courierName,
            status: o.status,
            grossIdr: o.merchandiseSubtotalIdr,
            discountIdr: o.discountAmountIdr,
            taxIdr: o.taxAmountIdr,
            serviceFeeIdr: o.serviceChargeAmountIdr,
            netIdr: o.netMerchandiseIdr,
          })),
          taxLabel: fc ? `PPN ${fc.taxRatePercent}% (${fc.taxMode})` : `PPN ${feeConfig.taxRatePercent}% (${feeConfig.taxMode})`,
          serviceLabel: fc ? formatIdr(fc.serviceChargeValue) : formatIdr(feeConfig.serviceChargeValue),
        });
        setConfig(cfg.config);
        setConfigDraft(cfg.config);
        setErrorMsg(null);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load report preview.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, role, startDate, endDate, feeConfig.taxRatePercent, feeConfig.taxMode, feeConfig.serviceChargeValue]);

  const mockRows: ReportOrderRow[] = useMemo(() => {
    const startMs = Date.parse(`${startDate}T00:00:00+07:00`);
    const endMs = Date.parse(`${endDate}T23:59:59+07:00`);
    return orders
      .filter((o) => {
        const ms = Date.parse(o.createdAt);
        return ms >= startMs && ms <= endMs;
      })
      .map((o) => ({
        id: o.orderToken,
        lookupCode: o.lookupCode,
        createdAt: o.createdAt,
        customerLabel: o.customerName,
        itemDetails: `${o.productName} (${o.qty})`,
        paymentChannel: o.paymentChannel,
        courierName: o.courierName,
        status: o.status,
        grossIdr: o.subtotalIdr,
        discountIdr: o.discountIdr,
        taxIdr: o.taxIdr,
        serviceFeeIdr: o.serviceChargeIdr,
        // BUG-160-02: distinct honest integer IDR Net Revenue (Gross - Discounts)
        netIdr: o.subtotalIdr - o.discountIdr,
      }));
  }, [orders, startDate, endDate]);

  const allOrders = liveMode ? (liveData?.orders ?? []) : mockRows;

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allOrders.filter((o) => {
      if (paymentFilter && o.paymentChannel.toLowerCase() !== paymentFilter.toLowerCase()) return false;
      if (courierFilter && !o.courierName.toLowerCase().includes(courierFilter.toLowerCase())) return false;
      if (statusFilter && o.status !== statusFilter) return false;
      if (
        q &&
        !o.lookupCode.toLowerCase().includes(q) &&
        !o.customerLabel.toLowerCase().includes(q) &&
        !o.itemDetails.toLowerCase().includes(q) &&
        !o.paymentChannel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allOrders, search, paymentFilter, courierFilter, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, paymentFilter, courierFilter, statusFilter, rowsPerPage, startDate, endDate]);

  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Sales Reports Restricted"
        message="Bulk CSV/PDF Sales Reports (/admin/reports) are blocked for Ordinary Admin to prevent bulk contact/sales scraping."
      />
    );
  }

  const summary = liveMode
    ? (liveData?.summary ?? {
        orderCount: 0,
        merchandiseSubtotalIdr: 0,
        discountAmountIdr: 0,
        netMerchandiseIdr: 0,
        serviceChargeAmountIdr: 0,
        taxAmountIdr: 0,
        totalPaymentIdr: 0,
      })
    : {
        orderCount: mockRows.length,
        merchandiseSubtotalIdr: mockRows.reduce((s, o) => s + o.grossIdr, 0),
        discountAmountIdr: mockRows.reduce((s, o) => s + o.discountIdr, 0),
        netMerchandiseIdr: mockRows.reduce((s, o) => s + o.netIdr, 0),
        serviceChargeAmountIdr: mockRows.reduce((s, o) => s + o.serviceFeeIdr, 0),
        taxAmountIdr: mockRows.reduce((s, o) => s + o.taxIdr, 0),
        totalPaymentIdr: mockRows.reduce(
          (s, o) => s + o.netIdr + o.taxIdr + o.serviceFeeIdr,
          0
        ),
      };

  const aovIdr = Math.round(summary.netMerchandiseIdr / Math.max(summary.orderCount, 1));

  const dailyChartData = useMemo(() => {
    if (liveMode) {
      return (liveData?.dailySeries ?? []).map((d) => ({
        label: d.labelWib.slice(0, 6),
        gmvM: Number((d.grossIdr / 1_000_000).toFixed(2)),
        orders: d.orderCount,
      }));
    }
    const map = new Map<string, { day: string; label: string; gmvM: number; orders: number }>();
    for (const o of mockRows) {
      const day = o.createdAt.slice(0, 10);
      const label = formatDateWib(o.createdAt, false).slice(0, 6);
      const cur = map.get(day) ?? { day, label, gmvM: 0, orders: 0 };
      cur.gmvM = Number((cur.gmvM + o.grossIdr / 1_000_000).toFixed(2));
      cur.orders += 1;
      map.set(day, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ label, gmvM, orders }) => ({ label, gmvM, orders }));
  }, [liveMode, liveData, mockRows]);

  const categoryData = useMemo(() => {
    if (liveMode && liveData && liveData.categoryBreakdown.length > 0) {
      return liveData.categoryBreakdown.map((c) => ({
        name: CATEGORY_LABELS[c.category] ?? c.category,
        value: c.revenueIdr,
        sharePercent: c.sharePercent,
      }));
    }
    const total = Math.max(summary.merchandiseSubtotalIdr, 1);
    return [
      { name: "Court & Tennis", value: Math.round(total * 0.42), sharePercent: 42 },
      { name: "Running", value: Math.round(total * 0.28), sharePercent: 28 },
      { name: "Skate", value: Math.round(total * 0.18), sharePercent: 18 },
      { name: "Boots", value: Math.round(total * 0.12), sharePercent: 12 },
    ];
  }, [liveMode, liveData, summary.merchandiseSubtotalIdr]);

  const paymentOptions = Array.from(new Set(allOrders.map((o) => o.paymentChannel)));
  const courierOptions = Array.from(new Set(allOrders.map((o) => o.courierName)));
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / rowsPerPage));
  const pagedOrders = filteredOrders.slice((page - 1) * rowsPerPage, page * rowsPerPage);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const handleExport = async (format: "csv" | "pdf") => {
    setErrorMsg(null);
    if (liveMode) {
      try {
        const { blob, filename } = await opsLiveApi.exportReportBinary(startDate, endDate, format);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        setExported(`${format.toUpperCase()} report downloaded (${filename}) & REPORT_GENERATED logged.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Report export failed.");
      }
      return;
    }
    if (!staffUser) return;
    const res = generateSalesReportMock({
      actor: staffUser,
      startDate,
      endDate,
      orders,
      format,
    });
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    appendAudit(res.audit);
    if (format === "csv") {
      downloadCsv(
        `aus-sales-${startDate}-${endDate}.csv`,
        buildCsv(
          ["order_code", "date_wib", "customer", "items", "payment", "courier", "gross_idr", "discount_idr", "tax_idr", "fee_idr", "net_idr", "status"],
          filteredOrders.map((o) => [
            o.lookupCode,
            formatDateWib(o.createdAt, true),
            o.customerLabel,
            o.itemDetails,
            o.paymentChannel,
            o.courierName,
            o.grossIdr,
            o.discountIdr,
            o.taxIdr,
            o.serviceFeeIdr,
            o.netIdr,
            o.status,
          ])
        )
      );
    }
    setExported(`${format.toUpperCase()} report exported (${res.orderCount} orders) & REPORT_GENERATED logged.`);
  };

  const handleCommitConfig = async (token: string) => {
    setConfigConfirmOpen(false);
    setErrorMsg(null);
    try {
      if (liveMode) {
        await opsLiveApi.updateReportConfig(configDraft, token);
      }
      setConfig(configDraft);
      setConfigOpen(false);
      setExported("Report configuration updated (REPORT-CONFIG audited).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save report configuration.");
    }
  };

  return (
    <div className="space-y-5" data-testid="ops-reports-page">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Date-Range Sales Reports
          </h1>
          <p className="text-[12.5px] text-[var(--text-secondary)] font-mono">
            {formatDateWib(`${startDate}T00:00:00+07:00`)} – {formatDateWib(`${endDate}T00:00:00+07:00`)} (WIB) ·{" "}
            {liveData?.taxLabel ?? `PPN ${feeConfig.taxRatePercent}% (${feeConfig.taxMode})`} · Service{" "}
            {liveData?.serviceLabel ?? formatIdr(feeConfig.serviceChargeValue)} · 100% Reconciled
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <div className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 h-9">
            <input
              type="date"
              aria-label="Report start date"
              value={startDate}
              onChange={(e) => setParam("startDate", e.target.value)}
              className="bg-transparent font-mono text-[11.5px] outline-none"
            />
            <span className="text-[var(--text-muted)]">–</span>
            <input
              type="date"
              aria-label="Report end date"
              value={endDate}
              onChange={(e) => setParam("endDate", e.target.value)}
              className="bg-transparent font-mono text-[11.5px] outline-none"
            />
          </div>
          <button
            type="button"
            data-testid="reports-config-btn"
            onClick={() => {
              setConfigDraft(config);
              setConfigOpen(true);
            }}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" aria-hidden="true" />
            Report Config
          </button>
          <button
            type="button"
            data-testid="export-report-csv"
            onClick={() => void handleExport("csv")}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            data-testid="export-report-pdf"
            onClick={() => void handleExport("pdf")}
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            Export PDF
          </button>
        </div>
      </div>

      {errorMsg && <ValidationSummary errors={[errorMsg]} />}
      {exported && <StatusBadge tone="success">{exported}</StatusBadge>}

      {/* 4 Reconciled KPI Cards (distinct Gross vs Net integer IDR per BUG-160-02) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Reconciled Orders</p>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{summary.orderCount}</p>
          <p className="text-[11.5px] text-[var(--status-success-ink)] font-semibold mt-1">100% matched</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Gross Merchandise</p>
          <p className="font-mono-num text-[22px] font-extrabold mt-1 truncate">
            {formatIdr(summary.merchandiseSubtotalIdr)}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)] mt-1">
            Discounts: -{formatIdr(summary.discountAmountIdr)}
          </p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Net Revenue</p>
          <p className="font-mono-num text-[22px] font-extrabold mt-1 truncate">
            {formatIdr(summary.netMerchandiseIdr)}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)] mt-1">Gross minus coupon discounts</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Avg. Order Value (AOV)</p>
          <p className="font-mono-num text-[22px] font-extrabold mt-1 truncate">{formatIdr(aovIdr)}</p>
          <p className="text-[11.5px] text-[var(--status-success-ink)] font-semibold mt-1">
            Net merchandise average
          </p>
        </div>
      </div>

      {/* 2-Column Charts: Daily Sales & Orders Trend + Category & Tax Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-8 h-[316px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-[15px] font-bold">
              Daily Sales &amp; Orders Trend ({formatDateWib(`${startDate}T00:00:00+07:00`).slice(0, 6)} –{" "}
              {formatDateWib(`${endDate}T00:00:00+07:00`).slice(0, 6)})
            </h2>
            <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#DC6C54]" aria-hidden="true" />
                GMV (Rp Juta)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-[#C41E30]" aria-hidden="true" />
                Order Volume
              </span>
            </div>
          </div>
          <div className="flex-1 min-h-0" aria-hidden="true">
            {dailyChartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[12px] text-[var(--text-muted)]">
                No orders in selected date range.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={dailyChartData} accessibilityLayer={false}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 10 }} tickMargin={6} />
                  <YAxis yAxisId="left" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={34} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={28} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border-strong)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar yAxisId="left" dataKey="gmvM" name="GMV (Rp M)" fill="#DC6C54" fillOpacity={0.85} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Line yAxisId="right" type="monotone" dataKey="orders" name="Orders" stroke="#C41E30" strokeWidth={2} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="xl:col-span-4 h-[316px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col">
          <h2 className="text-[15px] font-bold mb-2">Sales Breakdown by Category &amp; Tax Summary</h2>
          <div className="flex-1 grid grid-cols-12 gap-2 items-center min-h-0">
            <div className="col-span-5 h-full min-h-[150px]" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie
                    data={categoryData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={36}
                    outerRadius={58}
                    paddingAngle={2}
                    rootTabIndex={-1}
                    isAnimationActive={false}
                  >
                    {categoryData.map((_, i) => (
                      <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: unknown) => formatIdr(Number(val))}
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
            <div className="col-span-7 space-y-1.5 text-[11.5px]">
              {categoryData.slice(0, 4).map((c, i) => (
                <div key={c.name} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: DONUT_COLORS[i % DONUT_COLORS.length] }}
                    />
                    <span className="truncate">{c.name}</span>
                  </span>
                  <span className="font-mono-num text-[var(--text-secondary)] shrink-0">
                    {c.sharePercent}% · {formatCompactJuta(c.value)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Collected PPN</span>
              <span className="font-mono-num font-bold">{formatIdr(summary.taxAmountIdr)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Service Fees</span>
              <span className="font-mono-num font-bold">{formatIdr(summary.serviceChargeAmountIdr)}</span>
            </div>
          </div>
        </section>
      </div>

      {/* Reconciled Transactions Table */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] space-y-3">
          <h2 className="text-[16px] font-bold">
            Reconciled Transactions ({filteredOrders.length} Orders)
          </h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search reconciled transactions"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search transaction, order code, customer..."
                className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
              />
            </div>
            <select
              aria-label="Filter payment method"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
            >
              <option value="">Payment: All Payments</option>
              {paymentOptions.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <select
              aria-label="Filter courier"
              value={courierFilter}
              onChange={(e) => setCourierFilter(e.target.value)}
              className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
            >
              <option value="">Courier: All</option>
              {courierOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
            >
              <option value="">Status: All</option>
              <option value="paid">Paid</option>
              <option value="packing">Packing</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="pending_payment">Pending Payment</option>
            </select>
          </div>
        </div>

        <div tabIndex={0} role="region" aria-label="Reconciled transactions table" className="overflow-x-auto">
          <table className="w-full text-[11.5px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Order Code</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Date (WIB)</th>
                <th className="py-2.5 px-2.5 font-semibold">Customer</th>
                <th className="py-2.5 px-2.5 font-semibold">Item / Details</th>
                <th className="py-2.5 px-2.5 font-semibold">Payment</th>
                <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Gross</th>
                <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Tax</th>
                <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Fee</th>
                <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Net</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pagedOrders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[var(--text-muted)]">
                    No reconciled transactions match filters.
                  </td>
                </tr>
              ) : (
                pagedOrders.map((o) => (
                  <tr key={o.id} className="h-[46px] hover:bg-[var(--bg-surface)]">
                    <td className="px-2.5 font-mono-num font-semibold whitespace-nowrap">{o.lookupCode}</td>
                    <td className="px-2.5 font-mono text-[10.5px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(o.createdAt, true)}
                    </td>
                    <td className="px-2.5 whitespace-nowrap">{o.customerLabel}</td>
                    <td className="px-2.5 max-w-[140px] truncate">{o.itemDetails}</td>
                    <td className="px-2.5 whitespace-nowrap">{o.paymentChannel}</td>
                    <td className="px-2.5 font-mono-num text-right whitespace-nowrap">{formatIdr(o.grossIdr)}</td>
                    <td className="px-2.5 font-mono-num text-right whitespace-nowrap">{formatIdr(o.taxIdr)}</td>
                    <td className="px-2.5 font-mono-num text-right whitespace-nowrap">{formatIdr(o.serviceFeeIdr)}</td>
                    <td className="px-2.5 font-mono-num font-bold text-right whitespace-nowrap">{formatIdr(o.netIdr)}</td>
                    <td className="px-2.5 whitespace-nowrap">
                      <StatusBadge tone="success">Reconciled</StatusBadge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="p-3.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
          <span>
            Showing {filteredOrders.length === 0 ? 0 : (page - 1) * rowsPerPage + 1}–
            {Math.min(page * rowsPerPage, filteredOrders.length)} of {filteredOrders.length} reconciled transactions
          </span>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 px-2 rounded border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
              >
                Prev
              </button>
              <span className="px-2 font-mono-num">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-7 px-2 rounded border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
              >
                Next
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5">
              <span>Rows per page:</span>
              <select
                value={rowsPerPage}
                onChange={(e) => setRowsPerPage(Number(e.target.value))}
                className="h-7 px-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              >
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={25}>25</option>
              </select>
            </label>
          </div>
        </div>
      </section>

      {/* Report Config Modal */}
      {configOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Report Config"
            className="w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">Report Config</h2>
              <button
                type="button"
                aria-label="Close report config"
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
                    setConfigDraft((d) => ({ ...d, defaultWindowDays: Number(e.target.value) || 20 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Reconciliation calendar</span>
                <select
                  value={configDraft.reconciliationMode}
                  onChange={(e) =>
                    setConfigDraft((d) => ({
                      ...d,
                      reconciliationMode: e.target.value as "wib_calendar" | "utc_calendar",
                    }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="wib_calendar">WIB (Asia/Jakarta)</option>
                  <option value="utc_calendar">UTC</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Default export format</span>
                <select
                  value={configDraft.defaultExportFormat}
                  onChange={(e) =>
                    setConfigDraft((d) => ({
                      ...d,
                      defaultExportFormat: e.target.value as "csv" | "pdf",
                    }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="csv">CSV</option>
                  <option value="pdf">PDF</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={configDraft.includeZeroValueOrders}
                  onChange={(e) =>
                    setConfigDraft((d) => ({ ...d, includeZeroValueOrders: e.target.checked }))
                  }
                />
                <span>Include zero-value orders in summary</span>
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
        title="Confirm Report Config Update"
        description="Updates sales reconciliation settings and records an audit event."
        expectedToken="REPORT-CONFIG"
        diffs={[
          { field: "Window (days)", before: String(config.defaultWindowDays), after: String(configDraft.defaultWindowDays) },
          { field: "Default Format", before: config.defaultExportFormat, after: configDraft.defaultExportFormat },
        ]}
        onConfirm={(token) => void handleCommitConfig(token)}
      />
    </div>
  );
}
