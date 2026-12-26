import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  formatOrderStatusLabel,
  type PiiAccessScope,
} from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import {
  ANALYTICS_TOP_PRODUCTS,
  SEED_ANALYTICS_30_DAYS,
  SEED_CUSTOMER_PERSONAS,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { formatStaffRoleLabel, getStaffInitials } from "../utils/opsHelpers";

const GENDER_COLORS = ["#C41E30", "#D95D39", "#2563EB"];

const TRACKER_TABS = [
  { id: "active_all", label: "Active Orders" },
  { id: "all", label: "All Orders" },
  { id: "shipping", label: "Shipping" },
  { id: "delivered", label: "Completed" },
  { id: "pending_payment", label: "Pending" },
] as const;

const TRACKER_PAGE_SIZE = 5;

interface OnlineStaffRow {
  id: string;
  fullName: string;
  role: "ordinary_admin" | "admin_manager" | "developer";
  presenceStatus: "online" | "idle" | "offline";
  lastSeenAt: string | null;
}

function sortStaffDeterministically(rows: OnlineStaffRow[]): OnlineStaffRow[] {
  return [...rows].sort((a, b) => {
    const tA = a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0;
    const tB = b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0;
    if (tB !== tA) return tB - tA;
    return a.id.localeCompare(b.id);
  });
}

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
  const [searchParams, setSearchParams] = useSearchParams();
  const bucket = searchParams.get("bucket") || "active_all";
  const [revenueRange, setRevenueRange] = useState<"7d" | "14d" | "30d">("14d");
  const [trackerPage, setTrackerPage] = useState(1);

  // Live API overview snapshot (only fetched when liveMode=true)
  const [liveOverview, setLiveOverview] = useState<{
    todayNetRevenueIdr: number;
    yesterdayNetRevenueIdr: number;
    revenueDeltaPercent: number | null;
    activeStaffCount: number;
    lowStockVariantsCount: number;
    unreadChatsCount: number;
    unprocessedOrdersCount: number;
    revenueSeries: Array<{ date: string; label: string; netRevenueIdr: number }>;
    genderBreakdown: Array<{ gender: string; label: string; units: number; netIdr: number }>;
    pagination?: { page: number; pageSize: number; total: number; totalPages: number };
  } | null>(null);
  const [liveOnlineStaff, setLiveOnlineStaff] = useState<OnlineStaffRow[] | null>(null);

  // Manager PII break-glass request inline panel state
  const [piiReqOpen, setPiiReqOpen] = useState(false);
  const [piiScope, setPiiScope] = useState<PiiAccessScope>("single_customer");
  const [piiTarget, setPiiTarget] = useState(SEED_CUSTOMER_PERSONAS[0]!.id);
  const [piiReason, setPiiReason] = useState("");
  const [piiDuration, setPiiDuration] = useState(60);
  const [piiFeedback, setPiiFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const isManagerOrDev = role === "admin_manager" || role === "developer";

  useEffect(() => {
    setTrackerPage(1);
  }, [bucket]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    opsLiveApi
      .getDashboard({
        bucket,
        range: revenueRange,
        page: trackerPage,
        pageSize: TRACKER_PAGE_SIZE,
      })
      .then((res) => {
        if (!active) return;
        setLiveOverview({
          todayNetRevenueIdr: res.summary?.todayNetRevenueIdr ?? 0,
          yesterdayNetRevenueIdr: res.summary?.yesterdayNetRevenueIdr ?? 0,
          revenueDeltaPercent: res.summary?.revenueDeltaPercent ?? null,
          activeStaffCount: res.summary?.activeStaffCount ?? 0,
          lowStockVariantsCount: res.summary?.lowStockVariantsCount ?? 0,
          unreadChatsCount: res.summary?.unreadChatsCount ?? 0,
          unprocessedOrdersCount: res.summary?.unprocessedOrdersCount ?? 0,
          revenueSeries: res.revenueSeries ?? [],
          genderBreakdown: res.genderBreakdown ?? [],
          pagination: res.pagination,
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, bucket, revenueRange, trackerPage]);

  useEffect(() => {
    if (!liveMode || !isManagerOrDev) return;
    let active = true;
    const loadOnline = () => {
      opsLiveApi
        .getOnlineStaff(true)
        .then((res) => {
          if (!active) return;
          const mapped: OnlineStaffRow[] = res.staff
            .filter((s) => s.presenceStatus === "online")
            .map((s) => ({
              id: s.id,
              fullName: s.displayName ?? s.fullName ?? "Staff",
              role: s.role,
              presenceStatus: "online",
              lastSeenAt: s.lastSeenAt,
            }));
          const next = sortStaffDeterministically(mapped);
          // Stable reconciliation to prevent unnecessary re-render flicker (BUG-170-01)
          setLiveOnlineStaff((prev) => {
            if (
              prev &&
              prev.length === next.length &&
              prev.every(
                (p, i) => p.id === next[i]?.id && p.lastSeenAt === next[i]?.lastSeenAt
              )
            ) {
              return prev;
            }
            return next;
          });
        })
        .catch(() => undefined);
    };
    loadOnline();
    const timer = window.setInterval(loadOnline, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [liveMode, isManagerOrDev]);

  const rangeDays = revenueRange === "7d" ? 7 : revenueRange === "30d" ? 30 : 14;

  const lineData = useMemo(() => {
    if (liveMode && liveOverview && liveOverview.revenueSeries.length > 0) {
      return liveOverview.revenueSeries.map((d) => ({
        label: d.label,
        revenueM: Number((d.netRevenueIdr / 1_000_000).toFixed(2)),
      }));
    }
    return SEED_ANALYTICS_30_DAYS.slice(-rangeDays).map((d) => ({
      label: formatDateWib(d.dateIso).slice(0, 6),
      revenueM: Number((d.netRevenueIdr / 1_000_000).toFixed(2)),
    }));
  }, [liveMode, liveOverview, rangeDays]);

  const totalRangeM = useMemo(
    () => lineData.reduce((sum, d) => sum + d.revenueM, 0),
    [lineData]
  );

  // Real Today vs Yesterday revenue delta
  const todayRevenueIdr =
    liveMode && liveOverview
      ? liveOverview.todayNetRevenueIdr
      : SEED_ANALYTICS_30_DAYS.at(-1)!.netRevenueIdr;
  const yesterdayRevenueIdr =
    liveMode && liveOverview
      ? liveOverview.yesterdayNetRevenueIdr
      : SEED_ANALYTICS_30_DAYS.at(-2)!.netRevenueIdr;
  const revenueDeltaPercent =
    liveMode && liveOverview
      ? liveOverview.revenueDeltaPercent ?? 0
      : yesterdayRevenueIdr > 0
        ? Math.round(((todayRevenueIdr - yesterdayRevenueIdr) / yesterdayRevenueIdr) * 1000) / 10
        : todayRevenueIdr > 0
          ? 100
          : 0;

  // Gender Category breakdown donut (Mens / Womens / Kids)
  const genderData = useMemo(() => {
    if (liveMode && liveOverview && liveOverview.genderBreakdown.length > 0) {
      return liveOverview.genderBreakdown;
    }
    const counts: Record<"Mens" | "Womens" | "Kids", { units: number; netIdr: number }> = {
      Mens: { units: 0, netIdr: 0 },
      Womens: { units: 0, netIdr: 0 },
      Kids: { units: 0, netIdr: 0 },
    };
    for (const ord of orders) {
      if (ord.status === "cancelled" || ord.status === "refunded") continue;
      const matched = products.find((p) => p.skuBaseCode === ord.skuBaseCode);
      const bucketLabel: "Mens" | "Womens" | "Kids" =
        matched?.gender === "women"
          ? "Womens"
          : matched?.gender === "kids"
            ? "Kids"
            : "Mens";
      counts[bucketLabel].units += ord.qty;
      counts[bucketLabel].netIdr += ord.subtotalIdr;
    }
    return (["Mens", "Womens", "Kids"] as const).map((label) => ({
      gender: label === "Mens" ? "men" : label === "Womens" ? "women" : "kids",
      label,
      units: counts[label].units,
      netIdr: counts[label].netIdr,
    }));
  }, [liveMode, liveOverview, orders, products]);

  const totalGenderUnits = useMemo(
    () => genderData.reduce((sum, g) => sum + g.units, 0),
    [genderData]
  );

  // Deterministic online staff only (BUG-170-01)
  const onlineStaff = useMemo(() => {
    if (liveMode && liveOnlineStaff) return liveOnlineStaff;
    const onlyOnline: OnlineStaffRow[] = staffList
      .filter((s) => s.presenceStatus === "online")
      .map((s) => ({
        id: s.id,
        fullName: s.fullName,
        role: s.role,
        presenceStatus: "online",
        lastSeenAt: s.lastSeenAt,
      }));
    return sortStaffDeterministically(onlyOnline);
  }, [liveMode, liveOnlineStaff, staffList]);

  const activeStaffCount =
    liveMode && liveOverview ? liveOverview.activeStaffCount : onlineStaff.length;

  const countForBucket = (id: string) =>
    orders.filter((o) =>
      id === "all"
        ? true
        : id === "active_all"
          ? o.bucket !== "delivered" && o.bucket !== "cancelled"
          : id === "shipping"
            ? o.status === "shipped"
            : o.bucket === id
    ).length;

  const filteredQueueOrders = orders.filter((o) =>
    bucket === "all"
      ? true
      : bucket === "active_all"
        ? o.bucket !== "delivered" && o.bucket !== "cancelled"
        : bucket === "shipping"
          ? o.status === "shipped"
          : o.bucket === bucket
  );
  const trackerTotalPages = Math.max(
    1,
    Math.ceil(filteredQueueOrders.length / TRACKER_PAGE_SIZE)
  );
  const safeTrackerPage = Math.min(trackerPage, trackerTotalPages);
  const queueOrders = filteredQueueOrders.slice(
    (safeTrackerPage - 1) * TRACKER_PAGE_SIZE,
    safeTrackerPage * TRACKER_PAGE_SIZE
  );

  const lowStockCount =
    liveMode && liveOverview
      ? liveOverview.lowStockVariantsCount
      : products.reduce(
          (s, p) =>
            s +
            p.variants.filter((v) => v.stockAvailable <= v.lowStockThreshold)
              .length,
          0
        );
  const unprocessedOrders = orders.filter((o) => o.status === "paid");
  const unprocessedCount =
    liveMode && liveOverview
      ? liveOverview.unprocessedOrdersCount
      : unprocessedOrders.length;
  const unreadChatCount =
    liveMode && liveOverview
      ? liveOverview.unreadChatsCount
      : chatThreads.reduce((s, t) => s + t.unreadCount, 0);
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
              Live fulfillment KPIs, footwear revenue trends, and active team presence.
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
        </div>
      </div>

      {piiReqOpen && role === "admin_manager" && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
          <h2 className="text-[15px] font-bold">Request Break-Glass PII Vault Access</h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Submits a logged request to Developer. Access only unlocks after Developer approves and grants a timed session.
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

      {/* 4 KPI Cards — no sparkline on Today's Net Revenue, Pack Now clipping fixed */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          data-testid="kpi-today-revenue"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Today&apos;s Net Revenue
            </span>
            <InfoTooltip
              title="Today's Net Revenue"
              description="Total paid merchandise & fees minus coupon discounts for today (WIB)."
              formula="SUM(net_merchandise + service_charge + tax)"
            />
          </div>
          <p className="font-mono-num text-[22px] font-extrabold text-[var(--text-primary)] mt-1">
            {formatIdr(todayRevenueIdr)}
          </p>
          <div className="flex items-center justify-between gap-2 mt-2">
            <span
              data-testid="kpi-revenue-delta"
              className={`text-[12px] font-semibold font-mono-num ${
                revenueDeltaPercent >= 0
                  ? "text-[var(--status-success-ink)]"
                  : "text-[var(--status-danger-ink)]"
              }`}
            >
              {revenueDeltaPercent >= 0 ? "+" : ""}
              {revenueDeltaPercent.toFixed(1)}% vs yesterday
            </span>
          </div>
        </div>

        <div
          data-testid="kpi-unprocessed-orders"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0"
        >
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
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2 min-w-0">
            <StatusBadge tone={unprocessedCount > 0 ? "warning" : "success"}>
              {unprocessedCount > 0 ? "Needs packing" : "All clear"}
            </StatusBadge>
            <Link
              to="/admin/orders?status=paid"
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap shrink-0"
            >
              Pack Now
            </Link>
          </div>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0">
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
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
            <StatusBadge tone={lowStockCount > 0 ? "warning" : "success"}>
              {lowStockCount > 0 ? "Alert active" : "Healthy"}
            </StatusBadge>
            <Link
              to="/admin/products?stockStatus=low"
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap shrink-0"
            >
              Review SKUs
            </Link>
          </div>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Unread Customer Chats
            </span>
            <InfoTooltip
              title="Unread Customer Chats"
              description="Open shopper threads awaiting a reply, alongside real active online staff."
              formula="COUNT(threads WHERE status = 'open')"
            />
          </div>
          <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
            {unreadChatCount}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
            <StatusBadge tone="success">
              {activeStaffCount} active staff
            </StatusBadge>
            <Link
              to="/admin/chats"
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap shrink-0"
            >
              Open Inbox
            </Link>
          </div>
        </div>
      </div>

      {/* Analytics Row: Smooth Rounded Line Chart (Net Revenue) + Top Models + Gender Category Donut */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6">
          <section
            data-testid="dashboard-net-revenue-chart"
            className="h-[348px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
                Net Revenue (Rp Juta)
                <InfoTooltip
                  title="Net Revenue Trend"
                  description="Daily net paid revenue smoothed across the selected WIB calendar window."
                  formula="netRevenueIdr / 1,000,000 (WIB day boundary)"
                />
              </h2>
              <div className="flex items-center gap-2">
                <span className="h-7 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-mono-num font-semibold text-[var(--text-secondary)] inline-flex items-center whitespace-nowrap">
                  Rp {totalRangeM.toFixed(1)}M
                </span>
                <select
                  aria-label="Net revenue date range"
                  data-testid="dashboard-revenue-range-select"
                  value={revenueRange}
                  onChange={(e) => setRevenueRange(e.target.value as "7d" | "14d" | "30d")}
                  className="h-7 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px] font-semibold"
                >
                  <option value="7d">Last 7 Days</option>
                  <option value="14d">Last 14 Days</option>
                  <option value="30d">Last 30 Days</option>
                </select>
              </div>
            </div>
            <div className="flex-1 min-h-0" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lineData} margin={{ top: 8, right: 12, left: 0, bottom: 2 }} accessibilityLayer={false}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    interval="preserveStartEnd"
                    tick={{ fill: "var(--text-muted)", fontSize: 10.5 }}
                    tickMargin={6}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={36}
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
                  <Line
                    type="monotone"
                    dataKey="revenueM"
                    stroke="#C41E30"
                    strokeWidth={3}
                    strokeLinecap="round"
                    dot={false}
                    activeDot={{ r: 5, fill: "#C41E30" }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>

        <div className="xl:col-span-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 h-[348px] flex flex-col">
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
                  <div className="flex items-center justify-between text-[12.5px] gap-2">
                    <span className="font-medium truncate">
                      {i + 1}. {p.name}
                    </span>
                    <span className="font-mono-num text-[11px] text-[var(--text-secondary)] shrink-0">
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
          <section
            data-testid="dashboard-gender-donut"
            className="h-[348px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col"
          >
            <h2 className="text-[15px] font-semibold mb-2 flex items-center gap-1.5">
              Gender Category
              <InfoTooltip
                title="Gender Category Breakdown"
                description="Share of footwear pairs ordered across Mens (incl. Unisex), Womens, and Kids."
                formula="SUM(order_items.quantity) GROUP BY gender"
              />
            </h2>
            <div className="relative flex-1 min-h-0" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie
                    data={genderData}
                    dataKey="units"
                    nameKey="label"
                    innerRadius={54}
                    outerRadius={80}
                    paddingAngle={3}
                    rootTabIndex={-1}
                    isAnimationActive={false}
                  >
                    {genderData.map((_, i) => (
                      <Cell key={i} fill={GENDER_COLORS[i % GENDER_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [`${String(val)} pairs`, String(name)]}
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
                <span className="font-mono-num text-[16px] font-extrabold text-[var(--text-primary)]">
                  {totalGenderUnits}
                </span>
                <span className="text-[10.5px] text-[var(--text-muted)]">
                  Total Pairs
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
              {genderData.map((g, i) => {
                const pct =
                  totalGenderUnits > 0
                    ? Math.round((g.units / totalGenderUnits) * 100)
                    : 0;
                return (
                  <span
                    key={g.label}
                    className="flex items-center justify-between gap-2 font-mono-num"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: GENDER_COLORS[i % GENDER_COLORS.length] }}
                      />
                      {g.label}
                    </span>
                    <span className="shrink-0 text-[var(--text-muted)]">
                      {pct}% · {g.units}
                    </span>
                  </span>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      {/* Order Status Quick-Tracker (paginated + filtered) + Real Online Staff & Admins */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section
          className={`${
            isManagerOrDev ? "xl:col-span-8" : "xl:col-span-12"
          } rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden`}
        >
          <div className="px-5 pt-4 pb-3 border-b border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-bold">Order Status Quick-Tracker</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Filter active queues and jump directly to Product Orders detail.
                </p>
              </div>
              <Link
                to="/admin/orders"
                className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1"
              >
                Product Orders
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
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

          {queueOrders.length === 0 ? (
            <div className="p-6">
              <SneakerEmptyState
                title="No orders in selected bucket"
                description="Switch the Order Status Quick-Tracker tab to view another operational queue."
              />
            </div>
          ) : (
            <>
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
                                  : o.status === "cancelled" || o.status === "refunded"
                                    ? "danger"
                                    : "info"
                            }
                          >
                            {formatOrderStatusLabel(o.status)}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {trackerTotalPages > 1 && (
                <div
                  data-testid="quick-tracker-pagination"
                  className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="font-mono text-[var(--text-muted)]">
                    Page {safeTrackerPage} of {trackerTotalPages} ({filteredQueueOrders.length} orders)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeTrackerPage <= 1}
                      onClick={() => setTrackerPage((p) => Math.max(1, p - 1))}
                      className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={safeTrackerPage >= trackerTotalPages}
                      onClick={() => setTrackerPage((p) => Math.min(trackerTotalPages, p + 1))}
                      className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </>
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
                  Currently online ({onlineStaff.length})
                </p>
              </div>
              <StatusBadge tone="success">Live</StatusBadge>
            </div>
            {onlineStaff.length === 0 ? (
              <p className="py-6 text-center text-[12.5px] text-[var(--text-muted)]">
                No staff accounts are currently online.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {onlineStaff.map((stf) => (
                  <div key={stf.id} className="py-3 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="relative w-8 h-8 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11px] font-bold flex items-center justify-center shrink-0">
                        {getStaffInitials(stf.fullName)}
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[var(--bg-elevated)] bg-emerald-500"
                        />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold truncate">{stf.fullName}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {formatStaffRoleLabel(stf.role)}
                        </p>
                      </div>
                    </div>
                    <StatusBadge tone="success">Active now</StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
