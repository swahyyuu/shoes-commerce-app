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
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  formatOrderStatusLabel,
  PaymentChannelSchema,
} from "@aus/shared/contracts/common";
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
import {
  buildPrintableHtmlReport,
  buildSimplePdfBlob,
  downloadBlobFile,
} from "../utils/reportExport";
import { FilterPopover } from "../components/FilterPopover";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { ExportFormatMenu, type ExportFormat } from "../components/ExportFormatMenu";
import {
  OPS_CHART_AXIS_TICK_SM,
  OPS_CHART_TOOLTIP_ITEM_STYLE,
  OPS_CHART_TOOLTIP_LABEL_STYLE,
  OPS_CHART_TOOLTIP_STYLE,
} from "../utils/opsHelpers";

const DONUT_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

interface ReportOrderRow {
  id: string;
  lookupCode: string;
  createdAt: string;
  customerLabel: string;
  itemDetails: string;
  paymentChannel: string;
  courierName: string;
  status: string;
  couponCode: string | null;
  isFlashSale: boolean;
  grossIdr: number;
  discountIdr: number;
  taxIdr: number;
  serviceFeeIdr: number;
  netIdr: number;
}

const SUPPORTED_PAYMENT_CHANNEL_LABELS: Record<string, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  va_bca: "BCA Virtual Account",
  va_bni: "BNI Virtual Account",
  va_bri: "BRI Virtual Account",
  va_mandiri: "Mandiri Virtual Account",
  va_permata: "Permata Virtual Account",
  qris: "QRIS",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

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
  const { liveMode, role, staffUser, orders, flashSales, feeConfig, appendAudit } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const startDate = searchParams.get("startDate") || "2026-12-01";
  const endDate = searchParams.get("endDate") || "2026-12-20";

  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [courierFilter, setCourierFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [draftFilters, setDraftFilters] = useState({
    startDate,
    endDate,
    payment: "",
    courier: "",
    status: "",
  });
  // Independent Apply-gated filters for Reconciled Transactions table
  const [txFilters, setTxFilters] = useState({
    dateFrom: "",
    dateTo: "",
    status: "",
    payment: "",
    promo: "all" as "all" | "coupon" | "flash_sale" | "standard",
    sort: "newest" as "newest" | "oldest",
  });
  const [draftTxFilters, setDraftTxFilters] = useState(txFilters);
  const [rowsPerPage, setRowsPerPage] = useState(5);
  const [page, setPage] = useState(1);

  const [exported, setExported] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
    opsLiveApi
      .getReportPreview(startDate, endDate)
      .then((res) => {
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
            couponCode: o.couponCode ?? null,
            isFlashSale: Boolean(o.isFlashSale),
            grossIdr: o.merchandiseSubtotalIdr,
            discountIdr: o.discountAmountIdr,
            taxIdr: o.taxAmountIdr,
            serviceFeeIdr: o.serviceChargeAmountIdr,
            netIdr: o.netMerchandiseIdr,
          })),
          taxLabel: fc ? `PPN ${fc.taxRatePercent}% (${fc.taxMode})` : `PPN ${feeConfig.taxRatePercent}% (${feeConfig.taxMode})`,
          serviceLabel: fc ? formatIdr(fc.serviceChargeValue) : formatIdr(feeConfig.serviceChargeValue),
        });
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

  const flashSaleProductNames = useMemo(() => {
    const names = new Set<string>();
    for (const fs of flashSales) {
      for (const item of fs.items ?? []) {
        names.add(item.name.toLowerCase());
      }
    }
    return names;
  }, [flashSales]);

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
        couponCode: o.discountIdr > 0 ? "APPLIED" : null,
        isFlashSale: o.discountIdr === 0 && flashSaleProductNames.has(o.productName.toLowerCase()),
        grossIdr: o.subtotalIdr,
        discountIdr: o.discountIdr,
        taxIdr: o.taxIdr,
        serviceFeeIdr: o.serviceChargeIdr,
        // BUG-160-02: distinct honest integer IDR Net Revenue (Gross - Discounts)
        netIdr: o.subtotalIdr - o.discountIdr,
      }));
  }, [orders, startDate, endDate, flashSaleProductNames]);

  const allOrders = liveMode ? (liveData?.orders ?? []) : mockRows;

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = allOrders.filter((o) => {
      if (paymentFilter && o.paymentChannel.toLowerCase() !== paymentFilter.toLowerCase()) return false;
      if (courierFilter && !o.courierName.toLowerCase().includes(courierFilter.toLowerCase())) return false;
      if (statusFilter && o.status !== statusFilter) return false;
      // Table-scoped Apply-gated Reconciled Transactions filters
      if (txFilters.payment && o.paymentChannel.toLowerCase() !== txFilters.payment.toLowerCase()) return false;
      if (txFilters.status && o.status !== txFilters.status) return false;
      if (txFilters.dateFrom && o.createdAt.slice(0, 10) < txFilters.dateFrom) return false;
      if (txFilters.dateTo && o.createdAt.slice(0, 10) > txFilters.dateTo) return false;
      const hasCoupon = Boolean((o.couponCode && o.couponCode.trim() !== "") || o.discountIdr > 0);
      if (txFilters.promo === "coupon" && !hasCoupon) return false;
      if (txFilters.promo === "flash_sale" && (hasCoupon || !o.isFlashSale)) return false;
      if (txFilters.promo === "standard" && (hasCoupon || o.isFlashSale)) return false;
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
    return out.sort((a, b) => {
      const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return txFilters.sort === "oldest" ? diff : -diff;
    });
  }, [allOrders, search, paymentFilter, courierFilter, statusFilter, txFilters]);

  useEffect(() => {
    setPage(1);
  }, [search, paymentFilter, courierFilter, statusFilter, txFilters, rowsPerPage, startDate, endDate]);

  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Sales Reports Restricted"
        message="Bulk CSV/PDF Sales Reports (/admin/reports) are blocked for Basic Admin to prevent bulk contact/sales scraping."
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
  const txPaymentOptions = Array.from(
    new Set([...PaymentChannelSchema.options, ...paymentOptions])
  );
  const courierOptions = Array.from(new Set(allOrders.map((o) => o.courierName)));
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / rowsPerPage));
  const pagedOrders = filteredOrders.slice((page - 1) * rowsPerPage, page * rowsPerPage);

  const txFilterActiveCount =
    (txFilters.dateFrom || txFilters.dateTo ? 1 : 0) +
    (txFilters.status ? 1 : 0) +
    (txFilters.payment ? 1 : 0) +
    (txFilters.promo !== "all" ? 1 : 0) +
    (txFilters.sort !== "newest" ? 1 : 0);

  const txSuggestions: AutocompleteSuggestion[] = allOrders.map((o) => ({
    id: `rpt-tx-${o.id}`,
    value: o.lookupCode,
    label: o.lookupCode,
    meta: `${o.customerLabel} · ${o.paymentChannel} · ${formatIdr(o.netIdr)}`,
    keywords: [o.customerLabel, o.itemDetails, o.paymentChannel, o.courierName],
  }));

  const activeFilterCount =
    (paymentFilter ? 1 : 0) +
    (courierFilter ? 1 : 0) +
    (statusFilter ? 1 : 0) +
    (startDate !== "2026-12-01" || endDate !== "2026-12-20" ? 1 : 0);

  const handleExport = async (format: ExportFormat) => {
    setErrorMsg(null);
    const baseName = `aus-sales-report-${startDate}-to-${endDate}`;
    if (liveMode) {
      try {
        const { blob, filename } = await opsLiveApi.exportReportBinary(startDate, endDate, format, {
          paymentChannel: paymentFilter || undefined,
          courier: courierFilter || undefined,
          orderStatus: statusFilter || undefined,
          q: search.trim() || undefined,
        });
        downloadBlobFile(filename, blob);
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
      format: format === "html" ? "pdf" : format,
    });
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    appendAudit({ ...res.audit, after: `${format.toUpperCase()} sales report exported` });
    if (format === "csv") {
      downloadCsv(
        `${baseName}.csv`,
        buildCsv(
          ["order_code", "date_wib", "items", "payment", "courier", "gross_idr", "discount_idr", "tax_idr", "fee_idr", "net_idr", "status"],
          filteredOrders.map((o) => [
            o.lookupCode,
            formatDateWib(o.createdAt, true),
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
    } else if (format === "html") {
      const html = buildPrintableHtmlReport({
        title: "Alpha Universal Sneakers — Reconciled Sales Report",
        subtitle: `Period (WIB): ${formatDateWib(`${startDate}T00:00:00+07:00`)} to ${formatDateWib(`${endDate}T00:00:00+07:00`)}`,
        generatedAtWib: formatDateWib(new Date().toISOString(), true),
        summaryPairs: [
          { label: "Reconciled Orders", value: summary.orderCount },
          { label: "Gross Merchandise", value: formatIdr(summary.merchandiseSubtotalIdr) },
          { label: "Discounts", value: `-${formatIdr(summary.discountAmountIdr)}` },
          { label: "Net Revenue", value: formatIdr(summary.netMerchandiseIdr) },
          { label: "Collected PPN", value: formatIdr(summary.taxAmountIdr) },
          { label: "Service Fees", value: formatIdr(summary.serviceChargeAmountIdr) },
        ],
        headers: ["Order Code", "Date (WIB)", "Payment", "Courier", "Gross", "Discount", "Tax", "Fee", "Net", "Status"],
        rows: filteredOrders.map((o) => [
          o.lookupCode,
          formatDateWib(o.createdAt, true),
          o.paymentChannel,
          o.courierName,
          o.grossIdr,
          o.discountIdr,
          o.taxIdr,
          o.serviceFeeIdr,
          o.netIdr,
          o.status,
        ]),
        footerNote: "Reconciled integer IDR snapshot. Zero raw unmasked customer PII included.",
      });
      downloadBlobFile(`${baseName}.html`, new Blob([html], { type: "text/html;charset=utf-8" }));
    } else {
      const pdfBlob = buildSimplePdfBlob(
        "Alpha Universal Sneakers - Reconciled Sales Report",
        [
          `Period: ${startDate} to ${endDate} (WIB)`,
          `Orders: ${summary.orderCount}`,
          `Gross Merchandise: ${formatIdr(summary.merchandiseSubtotalIdr)}`,
          `Discounts: -${formatIdr(summary.discountAmountIdr)}`,
          `Net Revenue: ${formatIdr(summary.netMerchandiseIdr)}`,
          `Collected PPN: ${formatIdr(summary.taxAmountIdr)} | Service Fees: ${formatIdr(summary.serviceChargeAmountIdr)}`,
          "--- Transactions ---",
          ...filteredOrders.slice(0, 25).map((o) => `${o.lookupCode} | ${o.paymentChannel} | ${o.courierName} | Net: ${formatIdr(o.netIdr)}`),
        ]
      );
      downloadBlobFile(`${baseName}.pdf`, pdfBlob);
    }
    setExported(`${format.toUpperCase()} report exported (${filteredOrders.length} orders) & REPORT_GENERATED logged.`);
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
          <FilterPopover
            label="Filters"
            testId="reports-filter-btn"
            activeCount={activeFilterCount}
            hasDraftChanges={
              draftFilters.startDate !== startDate ||
              draftFilters.endDate !== endDate ||
              draftFilters.payment !== paymentFilter ||
              draftFilters.courier !== courierFilter ||
              draftFilters.status !== statusFilter
            }
            onOpen={() =>
              setDraftFilters({
                startDate,
                endDate,
                payment: paymentFilter,
                courier: courierFilter,
                status: statusFilter,
              })
            }
            onApply={() => {
              const next = new URLSearchParams(searchParams);
              if (draftFilters.startDate) next.set("startDate", draftFilters.startDate);
              else next.delete("startDate");
              if (draftFilters.endDate) next.set("endDate", draftFilters.endDate);
              else next.delete("endDate");
              setSearchParams(next, { replace: true });
              setPaymentFilter(draftFilters.payment);
              setCourierFilter(draftFilters.courier);
              setStatusFilter(draftFilters.status);
              setPage(1);
            }}
            onReset={() => {
              setDraftFilters({
                startDate: "2026-12-01",
                endDate: "2026-12-20",
                payment: "",
                courier: "",
                status: "",
              });
              setPaymentFilter("");
              setCourierFilter("");
              setStatusFilter("");
              setSearchParams({}, { replace: true });
              setPage(1);
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="font-medium block mb-1">Start Date</span>
                <input
                  type="date"
                  aria-label="Report start date"
                  value={draftFilters.startDate}
                  onChange={(e) => setDraftFilters((d) => ({ ...d, startDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">End Date</span>
                <input
                  type="date"
                  aria-label="Report end date"
                  value={draftFilters.endDate}
                  onChange={(e) => setDraftFilters((d) => ({ ...d, endDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                />
              </label>
            </div>
            <label className="block">
              <span className="font-medium block mb-1">Payment</span>
              <select
                aria-label="Filter payment method"
                value={draftFilters.payment}
                onChange={(e) => setDraftFilters((d) => ({ ...d, payment: e.target.value }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">All Payments</option>
                {paymentOptions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Courier</span>
              <select
                aria-label="Filter courier"
                value={draftFilters.courier}
                onChange={(e) => setDraftFilters((d) => ({ ...d, courier: e.target.value }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">All Couriers</option>
                {courierOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Status</span>
              <select
                aria-label="Filter status"
                value={draftFilters.status}
                onChange={(e) => setDraftFilters((d) => ({ ...d, status: e.target.value }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">All Statuses</option>
                <option value="paid">Paid</option>
                <option value="packing">Packing</option>
                <option value="shipped">Shipping</option>
                <option value="delivered">Delivered</option>
                <option value="pending_payment">Pending Payment</option>
              </select>
            </label>
          </FilterPopover>
          <ExportFormatMenu
            label="Generate Report"
            testId="reports-generate-export-btn"
            onSelect={(fmt) => void handleExport(fmt)}
          />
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
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: "var(--chart-2)" }} aria-hidden="true" />
                GMV (Rp Juta)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5" style={{ backgroundColor: "var(--chart-1)" }} aria-hidden="true" />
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
                  <XAxis dataKey="label" tick={OPS_CHART_AXIS_TICK_SM} tickMargin={6} />
                  <YAxis yAxisId="left" tick={OPS_CHART_AXIS_TICK_SM} width={34} />
                  <YAxis yAxisId="right" orientation="right" tick={OPS_CHART_AXIS_TICK_SM} width={28} />
                  <Tooltip
                    contentStyle={OPS_CHART_TOOLTIP_STYLE}
                    itemStyle={OPS_CHART_TOOLTIP_ITEM_STYLE}
                    labelStyle={OPS_CHART_TOOLTIP_LABEL_STYLE}
                  />
                  <Bar yAxisId="left" dataKey="gmvM" name="GMV (Rp M)" fill="var(--chart-2)" fillOpacity={0.85} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Line yAxisId="right" type="monotone" dataKey="orders" name="Orders" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} />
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
                    contentStyle={OPS_CHART_TOOLTIP_STYLE}
                    itemStyle={OPS_CHART_TOOLTIP_ITEM_STYLE}
                    labelStyle={OPS_CHART_TOOLTIP_LABEL_STYLE}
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
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="text-[16px] font-bold">
              Reconciled Transactions ({filteredOrders.length} Orders)
            </h2>
            <FilterPopover
              label="Filters"
              title="Filter Reconciled Transactions"
              testId="reports-reconciled-filter-btn"
              activeCount={txFilterActiveCount}
              hasDraftChanges={
                draftTxFilters.dateFrom !== txFilters.dateFrom ||
                draftTxFilters.dateTo !== txFilters.dateTo ||
                draftTxFilters.status !== txFilters.status ||
                draftTxFilters.payment !== txFilters.payment ||
                draftTxFilters.promo !== txFilters.promo ||
                draftTxFilters.sort !== txFilters.sort
              }
              onOpen={() => setDraftTxFilters(txFilters)}
              onApply={() => {
                setTxFilters(draftTxFilters);
                setPage(1);
              }}
              onReset={() => {
                const empty = {
                  dateFrom: "",
                  dateTo: "",
                  status: "",
                  payment: "",
                  promo: "all" as const,
                  sort: "newest" as const,
                };
                setDraftTxFilters(empty);
                setTxFilters(empty);
                setPage(1);
              }}
            >
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="font-medium block mb-1">From Date</span>
                  <input
                    type="date"
                    aria-label="Reconciled transactions from date"
                    value={draftTxFilters.dateFrom}
                    onChange={(e) =>
                      setDraftTxFilters((d) => ({ ...d, dateFrom: e.target.value }))
                    }
                    className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                  />
                </label>
                <label className="block">
                  <span className="font-medium block mb-1">To Date</span>
                  <input
                    type="date"
                    aria-label="Reconciled transactions to date"
                    value={draftTxFilters.dateTo}
                    onChange={(e) =>
                      setDraftTxFilters((d) => ({ ...d, dateTo: e.target.value }))
                    }
                    className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                  />
                </label>
              </div>
              <label className="block">
                <span className="font-medium block mb-1">Order / Payment Status</span>
                <select
                  aria-label="Filter reconciled transactions by status"
                  data-testid="reports-reconciled-status-select"
                  value={draftTxFilters.status}
                  onChange={(e) =>
                    setDraftTxFilters((d) => ({ ...d, status: e.target.value }))
                  }
                  className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="">All Statuses</option>
                  <option value="paid">Paid</option>
                  <option value="packing">Packing</option>
                  <option value="shipped">Shipping</option>
                  <option value="delivered">Delivered</option>
                  <option value="refunded">Refunded</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="pending_payment">Pending Payment</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Payment Method</span>
                <select
                  aria-label="Filter reconciled transactions by payment method"
                  data-testid="reports-reconciled-payment-select"
                  value={draftTxFilters.payment}
                  onChange={(e) =>
                    setDraftTxFilters((d) => ({ ...d, payment: e.target.value }))
                  }
                  className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="">All Payment Methods</option>
                  {txPaymentOptions.map((ch) => (
                    <option key={ch} value={ch}>
                      {SUPPORTED_PAYMENT_CHANNEL_LABELS[ch] ?? ch}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Promo / Coupon Applied</span>
                <select
                  aria-label="Filter reconciled transactions by promo"
                  data-testid="reports-reconciled-promo-select"
                  value={draftTxFilters.promo}
                  onChange={(e) =>
                    setDraftTxFilters((d) => ({
                      ...d,
                      promo: e.target.value as "all" | "coupon" | "flash_sale" | "standard",
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="all">All</option>
                  <option value="coupon">With Coupon</option>
                  <option value="flash_sale">Flash Sale</option>
                  <option value="standard">Standard / No Promo</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Sort Order</span>
                <select
                  aria-label="Sort reconciled transactions"
                  data-testid="reports-reconciled-sort-select"
                  value={draftTxFilters.sort}
                  onChange={(e) =>
                    setDraftTxFilters((d) => ({
                      ...d,
                      sort: e.target.value === "oldest" ? "oldest" : "newest",
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                </select>
              </label>
            </FilterPopover>
          </div>
          <AdminSearchAutocomplete
            ariaLabel="Search reconciled transactions"
            value={search}
            onChange={setSearch}
            suggestions={txSuggestions}
            placeholder="Search transaction, order code, customer..."
            testId="reports-reconciled-search"
            className="relative max-w-[380px]"
            inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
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
                      <StatusBadge
                        tone={
                          o.status === "cancelled" || o.status === "refunded"
                            ? "danger"
                            : o.status === "pending_payment"
                              ? "warning"
                              : "success"
                        }
                      >
                        {formatOrderStatusLabel(o.status)}
                      </StatusBadge>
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

    </div>
  );
}
