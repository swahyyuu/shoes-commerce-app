import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { formatOrderStatusLabel } from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import { StatusBadge } from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateLongWib, formatDateWib, formatIdr } from "@common/format";
import {
  ANALYTICS_TOP_PRODUCTS,
  SEED_ANALYTICS_30_DAYS,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { FilterPopover } from "../components/FilterPopover";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import {
  formatStaffRoleLabel,
  getStaffInitials,
  OPS_CHART_AXIS_TICK,
  OPS_CHART_AXIS_TICK_SM,
  OPS_CHART_TOOLTIP_ITEM_STYLE,
  OPS_CHART_TOOLTIP_LABEL_STYLE,
  OPS_CHART_TOOLTIP_STYLE,
} from "../utils/opsHelpers";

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
    staffUser,
    orders,
    products,
    chatThreads,
    staffList,
  } = useOps();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const bucket = searchParams.get("bucket") || "active_all";
  const [trackerPage, setTrackerPage] = useState(1);

  // Net Revenue chart Apply-gated custom date range (defaults to last 14 days when empty)
  const [revenueFilter, setRevenueFilter] = useState<{
    dateFrom: string;
    dateTo: string;
  }>({ dateFrom: "", dateTo: "" });
  const [draftRevenueFilter, setDraftRevenueFilter] = useState(revenueFilter);

  // Recent Incoming Orders Apply-gated filter
  const [orderFilter, setOrderFilter] = useState({
    status: "",
    q: "",
    dateFrom: "",
    dateTo: "",
  });
  const [draftOrderFilter, setDraftOrderFilter] = useState(orderFilter);

  // Live API overview snapshot (only fetched when liveMode=true)
  const [liveOverview, setLiveOverview] = useState<{
    asOfDateWib?: string;
    todayNetRevenueIdr: number;
    yesterdayNetRevenueIdr: number;
    revenueDeltaPercent: number | null;
    activeStaffCount: number;
    lowStockVariantsCount: number;
    lowStockProductsCount: number;
    unreadChatsCount: number;
    unprocessedOrdersCount: number;
    bucketCounts?: Record<string, number>;
    revenueSeries: Array<{ date: string; label: string; netRevenueIdr: number }>;
    topProducts: Array<{
      productId: string;
      name: string;
      brand: string;
      image: string;
      units: number;
      revenueIdr: number;
    }>;
    orders?: Array<Record<string, unknown>>;
    pagination?: { page: number; pageSize: number; total: number; totalPages: number };
  } | null>(null);
  const [liveOnlineStaff, setLiveOnlineStaff] = useState<OnlineStaffRow[] | null>(null);

  const isManagerOrDev = role === "admin_manager" || role === "developer";
  const liveDateLabel = useMemo(
    () => (liveMode && liveOverview?.asOfDateWib ? liveOverview.asOfDateWib : formatDateLongWib(new Date())),
    [liveMode, liveOverview?.asOfDateWib]
  );
  const welcomeGreeting = useMemo(() => {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Jakarta",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date())
    );
    const period =
      hour >= 5 && hour < 12
        ? "Good morning"
        : hour >= 12 && hour < 18
          ? "Good afternoon"
          : "Good evening";
    const name = staffUser?.fullName?.trim() || "Team Member";
    return `${period}, ${name}`;
  }, [staffUser?.fullName]);

  const orderCodeSuggestions = useMemo<AutocompleteSuggestion[]>(() => {
    const items: AutocompleteSuggestion[] = [];
    if (liveMode && liveOverview?.orders) {
      for (const row of liveOverview.orders) {
        const code = String(row.lookupCode ?? "").trim();
        if (!code) continue;
        const firstItem = Array.isArray(row.items)
          ? (row.items[0] as Record<string, unknown> | undefined)
          : undefined;
        const prodName = String(firstItem?.productName ?? firstItem?.name ?? "Order");
        items.push({
          id: `dash-live-${code}`,
          value: code,
          label: code,
          meta: `${prodName} · ${formatOrderStatusLabel(String(row.status ?? ""))}`,
          keywords: [prodName, String(row.courierName ?? "")],
        });
      }
    }
    for (const o of orders) {
      items.push({
        id: `dash-${o.orderToken}`,
        value: o.lookupCode,
        label: o.lookupCode,
        meta: `${o.productName} · ${formatOrderStatusLabel(o.status)}`,
        keywords: [o.productName, o.skuBaseCode, o.courierName],
      });
    }
    return items;
  }, [liveMode, liveOverview?.orders, orders]);

  useEffect(() => {
    setTrackerPage(1);
  }, [bucket, orderFilter.status, orderFilter.q, orderFilter.dateFrom, orderFilter.dateTo]);

  const fetchDashboard = useCallback(async () => {
    if (!liveMode) return;
    try {
      const res = await opsLiveApi.getDashboard({
        bucket,
        dateFrom: revenueFilter.dateFrom || undefined,
        dateTo: revenueFilter.dateTo || undefined,
        status: orderFilter.status || undefined,
        q: orderFilter.q || undefined,
        orderDateFrom: orderFilter.dateFrom || undefined,
        orderDateTo: orderFilter.dateTo || undefined,
        page: trackerPage,
        pageSize: TRACKER_PAGE_SIZE,
      });
      setLiveOverview({
        asOfDateWib: res.asOfDateWib,
        todayNetRevenueIdr: res.summary?.todayNetRevenueIdr ?? 0,
        yesterdayNetRevenueIdr: res.summary?.yesterdayNetRevenueIdr ?? 0,
        revenueDeltaPercent: res.summary?.revenueDeltaPercent ?? null,
        activeStaffCount: res.summary?.activeStaffCount ?? 0,
        lowStockVariantsCount: res.summary?.lowStockVariantsCount ?? 0,
        lowStockProductsCount: res.summary?.lowStockProductsCount ?? 0,
        unreadChatsCount: res.summary?.unreadChatsCount ?? 0,
        unprocessedOrdersCount: res.summary?.unprocessedOrdersCount ?? 0,
        bucketCounts: res.bucketCounts,
        revenueSeries: res.revenueSeries ?? [],
        topProducts: res.topProducts ?? [],
        orders: res.orders ?? [],
        pagination: res.pagination,
      });
    } catch {
      // Keep last verified live snapshot on transient network hiccup
    }
  }, [liveMode, bucket, revenueFilter, orderFilter, trackerPage]);

  // Refetch on mount, filter/bucket changes, navigation back, and relevant context mutations
  useEffect(() => {
    if (!liveMode) return;
    void fetchDashboard();
  }, [liveMode, fetchDashboard, location.key, orders, products, chatThreads]);

  useEffect(() => {
    if (!liveMode) return;
    const onFocus = () => void fetchDashboard();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [liveMode, fetchDashboard]);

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

  const defaultRevenueDays = 14;

  const rawRevenueSeries = useMemo(() => {
    if (liveMode) {
      return liveOverview?.revenueSeries ?? [];
    }
    const base =
      revenueFilter.dateFrom && revenueFilter.dateTo
        ? SEED_ANALYTICS_30_DAYS.filter(
            (d) =>
              d.dateIso.slice(0, 10) >= revenueFilter.dateFrom &&
              d.dateIso.slice(0, 10) <= revenueFilter.dateTo
          )
        : SEED_ANALYTICS_30_DAYS.slice(-defaultRevenueDays);
    return base.map((d) => ({
      date: d.dateIso.slice(0, 10),
      label: formatDateWib(d.dateIso).slice(0, 6),
      netRevenueIdr: d.netRevenueIdr,
    }));
  }, [liveMode, liveOverview, revenueFilter]);

  const revenueData = useMemo(
    () =>
      rawRevenueSeries.map((d) => ({
        label: d.label,
        netRevenueIdr: d.netRevenueIdr,
        netM: Number((d.netRevenueIdr / 1_000_000).toFixed(2)),
      })),
    [rawRevenueSeries]
  );

  const totalRangeM = useMemo(
    () => rawRevenueSeries.reduce((sum, d) => sum + d.netRevenueIdr, 0) / 1_000_000,
    [rawRevenueSeries]
  );

  const todayRevenueIdr = liveMode
    ? (liveOverview?.todayNetRevenueIdr ?? 0)
    : SEED_ANALYTICS_30_DAYS.at(-1)!.netRevenueIdr;
  const yesterdayRevenueIdr = liveMode
    ? (liveOverview?.yesterdayNetRevenueIdr ?? 0)
    : SEED_ANALYTICS_30_DAYS.at(-2)!.netRevenueIdr;
  const revenueDeltaPercent = liveMode
    ? (liveOverview?.revenueDeltaPercent ?? 0)
    : yesterdayRevenueIdr > 0
      ? Math.round(((todayRevenueIdr - yesterdayRevenueIdr) / yesterdayRevenueIdr) * 1000) / 10
      : todayRevenueIdr > 0
        ? 100
        : 0;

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

  const countForBucket = (id: string) => {
    if (liveMode && liveOverview?.bucketCounts) {
      if (id === "all") {
        return (
          liveOverview.bucketCounts.all ??
          (liveOverview.bucketCounts.active_all ?? 0) +
            (liveOverview.bucketCounts.delivered ?? 0) +
            (liveOverview.bucketCounts.cancelled ?? 0)
        );
      }
      return liveOverview.bucketCounts[id] ?? 0;
    }
    return orders.filter((o) =>
      id === "all"
        ? true
        : id === "active_all"
          ? o.bucket !== "delivered" && o.bucket !== "cancelled"
          : id === "shipping"
            ? o.status === "shipped"
            : o.bucket === id
    ).length;
  };

  const liveQueueRows = useMemo(() => {
    if (!liveMode) return [];
    return (liveOverview?.orders ?? []).map((o) => ({
      orderToken: String(o.orderToken ?? ""),
      lookupCode: String(o.lookupCode ?? ""),
      productName: String(
        o.productName ?? o.courierName ?? "Sneaker Order"
      ),
      image: String(o.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"),
      createdAt: String(o.createdAt ?? ""),
      totalIdr: Number(o.totalPaymentIdr ?? 0),
      status: String(o.status ?? "pending_payment"),
    }));
  }, [liveMode, liveOverview?.orders]);

  const filteredQueueOrders = useMemo(() => {
    if (liveMode) return liveQueueRows;
    const qLower = orderFilter.q.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderFilter.status) {
        if (o.status !== orderFilter.status) return false;
      } else {
        const matchesBucket =
          bucket === "all"
            ? true
            : bucket === "active_all"
              ? o.bucket !== "delivered" && o.bucket !== "cancelled"
              : bucket === "shipping"
                ? o.status === "shipped"
                : o.bucket === bucket;
        if (!matchesBucket) return false;
      }
      if (qLower && !o.lookupCode.toLowerCase().includes(qLower) && !o.productName.toLowerCase().includes(qLower)) {
        return false;
      }
      if (orderFilter.dateFrom && o.createdAt.slice(0, 10) < orderFilter.dateFrom) return false;
      if (orderFilter.dateTo && o.createdAt.slice(0, 10) > orderFilter.dateTo) return false;
      return true;
    });
  }, [liveMode, liveQueueRows, orders, bucket, orderFilter]);

  const trackerTotalCount = liveMode
    ? (liveOverview?.pagination?.total ?? filteredQueueOrders.length)
    : filteredQueueOrders.length;
  const trackerTotalPages = liveMode
    ? Math.max(1, liveOverview?.pagination?.totalPages ?? 1)
    : Math.max(1, Math.ceil(filteredQueueOrders.length / TRACKER_PAGE_SIZE));
  const safeTrackerPage = Math.min(trackerPage, trackerTotalPages);
  const queueOrders = liveMode
    ? liveQueueRows
    : filteredQueueOrders.slice(
        (safeTrackerPage - 1) * TRACKER_PAGE_SIZE,
        safeTrackerPage * TRACKER_PAGE_SIZE
      );

  // Canonical mock predicates matching backend/src/admin-dev/kpi-predicates.ts
  const activeMockProducts = useMemo(
    () => products.filter((p) => !p.archivedAt && !p.deletedAt && !p.isDraft),
    [products]
  );
  const lowStockCount = liveMode
    ? (liveOverview?.lowStockVariantsCount ?? 0)
    : activeMockProducts.reduce(
        (s, p) =>
          s +
          p.variants.filter((v) => v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold)
            .length,
        0
      );
  const lowStockProductsCount = liveMode
    ? (liveOverview?.lowStockProductsCount ?? 0)
    : activeMockProducts.filter((p) =>
        p.variants.some((v) => v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold)
      ).length;
  const unprocessedCount = liveMode
    ? (liveOverview?.unprocessedOrdersCount ?? 0)
    : orders.filter(
        (o) =>
          o.status === "paid" &&
          (o.paymentStatus ? o.paymentStatus === "paid" : true)
      ).length;
  const unreadChatCount = liveMode
    ? (liveOverview?.unreadChatsCount ?? 0)
    : chatThreads.filter((t) => {
        if (t.focusStaffId) return false;
        const st = t.status as string;
        if (st === "resolved" || st === "closed") return false;
        const last = t.messages.at(-1);
        return last
          ? last.senderRole === "customer" || last.senderRole === "auto_reply" || Boolean(last.isAutoReply)
          : t.unreadCount > 0 || st === "open";
      }).length;
  const topProducts = liveMode ? (liveOverview?.topProducts ?? []) : ANALYTICS_TOP_PRODUCTS;
  const topUnitsMax = topProducts[0]?.units ?? 1;
  const revenueCardHref = isManagerOrDev ? "/admin/analytics" : "/admin/orders";

  const setBucket = (nextBucket: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("bucket", nextBucket);
    setSearchParams(next, { replace: true });
  };

  const revenueActiveCount = revenueFilter.dateFrom || revenueFilter.dateTo ? 1 : 0;
  const orderFilterActiveCount =
    (orderFilter.status ? 1 : 0) +
    (orderFilter.q ? 1 : 0) +
    (orderFilter.dateFrom || orderFilter.dateTo ? 1 : 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Operations Overview
          </h1>
          <p
            data-testid="dashboard-live-date"
            className="mt-1 text-[13px] text-[var(--text-secondary)]"
          >
            {liveDateLabel}
          </p>
        </div>
        <div
          data-testid="dashboard-welcome-banner"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-peach-soft)] px-4 py-2.5 sm:text-right min-w-0 shrink-0"
        >
          <p
            data-testid="dashboard-welcome-greeting"
            className="text-[14px] font-bold text-[var(--text-primary)] leading-snug truncate"
          >
            {welcomeGreeting}
          </p>
          <p className="text-[12px] text-[var(--text-secondary)] leading-snug">
            Welcome back to Alpha Operations — here&apos;s your live store pulse.
          </p>
        </div>
      </div>

      {/* 4 KPI Cards — each wired to its matching canonical filtered Admin route */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          data-testid="kpi-today-revenue"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] hover:border-[var(--border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              to={revenueCardHref}
              className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              Today&apos;s Net Revenue
            </Link>
            <InfoTooltip
              title="Today's Net Revenue"
              description="Net paid merchandise + service fee + tax settled on today's WIB calendar date (excludes shipping, cancelled, and refunded orders)."
            />
          </div>
          <Link to={revenueCardHref} className="block focus:outline-none">
            <p className="font-mono-num text-[22px] font-extrabold text-[var(--text-primary)] mt-1">
              {formatIdr(todayRevenueIdr)}
            </p>
          </Link>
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
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0 hover:border-[var(--border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/admin/orders?status=paid"
              className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              Unprocessed Paid Orders
            </Link>
            <InfoTooltip
              title="Unprocessed Paid Orders"
              description="Orders with status='paid' and payment_status='paid' awaiting packing assignment (excludes unpaid, cancelled, refunded, shipping, and delivered)."
            />
          </div>
          <Link to="/admin/orders?status=paid" className="block focus:outline-none">
            <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
              {unprocessedCount}
            </p>
          </Link>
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

        <div
          data-testid="kpi-low-stock-skus"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0 hover:border-[var(--border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/admin/products?stockStatus=low"
              className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              Low-Stock SKUs
            </Link>
            <InfoTooltip
              title="Low-Stock SKUs"
              description="Active, non-archived, non-draft variant SKUs with 1 to low-stock threshold pairs left (0-stock SKUs belong in Out of Stock)."
            />
          </div>
          <Link to="/admin/products?stockStatus=low" className="block focus:outline-none">
            <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
              {lowStockCount}
            </p>
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
            <StatusBadge tone={lowStockCount > 0 ? "warning" : "success"}>
              {lowStockCount > 0 ? `${lowStockProductsCount} products` : "Healthy"}
            </StatusBadge>
            <Link
              to="/admin/products?stockStatus=low"
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap shrink-0"
            >
              Review SKUs
            </Link>
          </div>
        </div>

        <div
          data-testid="kpi-unread-chats"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 flex flex-col justify-between min-h-[120px] min-w-0 hover:border-[var(--border-strong)] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/admin/chats/general?tab=unanswered"
              className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              Unread Customer Chats
            </Link>
            <InfoTooltip
              title="Unread Customer Chats"
              description="Unanswered customer threads in the General Inbox (excludes Focus Mode and resolved/closed threads), matching /admin/chats/general Unanswered tab."
            />
          </div>
          <Link to="/admin/chats/general?tab=unanswered" className="block focus:outline-none">
            <p className="font-mono-num text-[24px] font-extrabold text-[var(--text-primary)] mt-1">
              {unreadChatCount}
            </p>
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
            <StatusBadge tone="success">
              General · {activeStaffCount} active
            </StatusBadge>
            <Link
              to="/admin/chats/general?tab=unanswered"
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline whitespace-nowrap shrink-0"
            >
              Open Inbox
            </Link>
          </div>
        </div>
      </div>

      {/* Analytics Row: Enlarged Revenue Growth-style AreaChart + Top Models (Gender Category removed) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8">
          <section
            data-testid="dashboard-net-revenue-chart"
            className="h-[388px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[16px] font-semibold flex items-center gap-1.5">
                  Net Revenue (Rp Juta)
                  <InfoTooltip
                    title="Net Revenue"
                    description="Daily net paid revenue plotted across your selected date range."
                  />
                </h2>
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  {revenueFilter.dateFrom && revenueFilter.dateTo
                    ? `${revenueFilter.dateFrom} to ${revenueFilter.dateTo}`
                    : `Last ${defaultRevenueDays} days`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-mono-num font-semibold text-[var(--text-secondary)] inline-flex items-center whitespace-nowrap">
                  Rp {totalRangeM.toFixed(1)}M
                </span>
                <FilterPopover
                  variant="kebab"
                  label="Net revenue date range options"
                  title="Net Revenue Filters"
                  testId="dashboard-revenue-kebab-btn"
                  activeCount={revenueActiveCount}
                  hasDraftChanges={
                    draftRevenueFilter.dateFrom !== revenueFilter.dateFrom ||
                    draftRevenueFilter.dateTo !== revenueFilter.dateTo
                  }
                  onOpen={() => setDraftRevenueFilter(revenueFilter)}
                  onApply={() => setRevenueFilter(draftRevenueFilter)}
                  onReset={() => {
                    const resetVal = { dateFrom: "", dateTo: "" };
                    setDraftRevenueFilter(resetVal);
                    setRevenueFilter(resetVal);
                  }}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-medium block mb-1">From Date</span>
                      <input
                        type="date"
                        aria-label="Net revenue from date"
                        value={draftRevenueFilter.dateFrom}
                        onChange={(e) =>
                          setDraftRevenueFilter((d) => ({ ...d, dateFrom: e.target.value }))
                        }
                        className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium block mb-1">To Date</span>
                      <input
                        type="date"
                        aria-label="Net revenue to date"
                        value={draftRevenueFilter.dateTo}
                        onChange={(e) =>
                          setDraftRevenueFilter((d) => ({ ...d, dateTo: e.target.value }))
                        }
                        className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                      />
                    </label>
                  </div>
                </FilterPopover>
              </div>
            </div>
            <div className="flex-1 min-h-0" aria-hidden="true">
              {revenueData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12.5px] text-[var(--text-muted)]">
                  No revenue data for the selected date range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={revenueData}
                    margin={{ top: 8, right: 14, left: 0, bottom: 2 }}
                    accessibilityLayer={false}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border-subtle)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      interval="preserveStartEnd"
                      tick={OPS_CHART_AXIS_TICK_SM}
                      tickMargin={6}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={OPS_CHART_AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                      width={38}
                    />
                    <Tooltip
                      formatter={(val: unknown) => [`Rp ${String(val)}M`, "Net Revenue"]}
                      contentStyle={OPS_CHART_TOOLTIP_STYLE}
                      itemStyle={OPS_CHART_TOOLTIP_ITEM_STYLE}
                      labelStyle={OPS_CHART_TOOLTIP_LABEL_STYLE}
                    />
                    <Area
                      type="monotone"
                      dataKey="netM"
                      name="Net Revenue (M)"
                      stroke="var(--chart-1)"
                      strokeWidth={2.5}
                      fill="var(--chart-1)"
                      fillOpacity={0.22}
                      activeDot={{ r: 5, fill: "var(--chart-1)" }}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>
        </div>

        <div className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 h-[388px] flex flex-col">
          <h2 className="text-[15px] font-semibold mb-3 flex items-center gap-1.5">
            Top Footwear Models
            <InfoTooltip
              title="Top Footwear Models"
              description="Highest unit-volume sneaker models in the last 30 days."
            />
          </h2>
          <div className="space-y-3.5 flex-1 overflow-y-auto">
            {topProducts.length === 0 ? (
              <p className="py-10 text-center text-[12.5px] text-[var(--text-muted)]">
                No paid footwear sales recorded yet.
              </p>
            ) : (
              topProducts.map((p, i) => (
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
                          width: `${Math.max(4, Math.round((p.units / topUnitsMax) * 100))}%`,
                          backgroundColor: i === 0 ? "var(--chart-1)" : "var(--chart-2)",
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Incoming Orders + Real Online Staff & Admins */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section
          className={`${
            isManagerOrDev ? "xl:col-span-8" : "xl:col-span-12"
          } rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden`}
        >
          <div className="px-5 pt-4 pb-3 border-b border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-bold">Recent Incoming Orders</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Track incoming orders and open Order Details directly.
                </p>
              </div>
              <FilterPopover
                variant="kebab"
                label="Filter recent incoming orders"
                title="Recent Incoming Orders Filters"
                testId="recent-orders-kebab-btn"
                activeCount={orderFilterActiveCount}
                hasDraftChanges={
                  draftOrderFilter.status !== orderFilter.status ||
                  draftOrderFilter.q !== orderFilter.q ||
                  draftOrderFilter.dateFrom !== orderFilter.dateFrom ||
                  draftOrderFilter.dateTo !== orderFilter.dateTo
                }
                onOpen={() => setDraftOrderFilter(orderFilter)}
                onApply={() => setOrderFilter(draftOrderFilter)}
                onReset={() => {
                  const empty = { status: "", q: "", dateFrom: "", dateTo: "" };
                  setDraftOrderFilter(empty);
                  setOrderFilter(empty);
                }}
              >
                <div className="block">
                  <span className="font-medium block mb-1">Order Code</span>
                  <AdminSearchAutocomplete
                    ariaLabel="Filter recent orders by code"
                    placeholder="e.g., AUS-9L2M7Q"
                    value={draftOrderFilter.q}
                    onChange={(next) =>
                      setDraftOrderFilter((d) => ({ ...d, q: next }))
                    }
                    suggestions={orderCodeSuggestions}
                    testId="recent-orders-code-search"
                    className="relative w-full"
                    inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div>
                <label className="block">
                  <span className="font-medium block mb-1">Status</span>
                  <select
                    aria-label="Filter recent orders by status"
                    value={draftOrderFilter.status}
                    onChange={(e) =>
                      setDraftOrderFilter((d) => ({ ...d, status: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  >
                    <option value="">All Statuses</option>
                    <option value="pending_payment">Pending Payment</option>
                    <option value="paid">Awaiting Packing</option>
                    <option value="packing">Packing</option>
                    <option value="shipped">Shipping</option>
                    <option value="delivered">Delivered</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="refunded">Refunded</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="font-medium block mb-1">From Date</span>
                    <input
                      type="date"
                      aria-label="Recent orders from date"
                      value={draftOrderFilter.dateFrom}
                      onChange={(e) =>
                        setDraftOrderFilter((d) => ({ ...d, dateFrom: e.target.value }))
                      }
                      className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium block mb-1">To Date</span>
                    <input
                      type="date"
                      aria-label="Recent orders to date"
                      value={draftOrderFilter.dateTo}
                      onChange={(e) =>
                        setDraftOrderFilter((d) => ({ ...d, dateTo: e.target.value }))
                      }
                      className="w-full h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                    />
                  </label>
                </div>
              </FilterPopover>
            </div>

            <div
              role="tablist"
              aria-label="Recent incoming orders tabs"
              className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-2"
            >
              {TRACKER_TABS.map((t) => {
                const active = !orderFilter.status && bucket === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setOrderFilter((f) => ({ ...f, status: "" }));
                      setBucket(t.id);
                    }}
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
                title="No orders match the current view"
                description="Reset the filter menu or switch tabs to inspect another order queue."
              />
            </div>
          ) : (
            <>
              <div
                tabIndex={0}
                role="region"
                aria-label="Recent incoming orders table"
                className="overflow-x-auto"
              >
                <table className="w-full text-[12px]">
                  <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Order Code</th>
                      <th className="py-2.5 px-2.5 font-semibold">Footwear</th>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Placed</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Total</th>
                      <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {queueOrders.map((o) => (
                      <tr key={o.orderToken} className="h-[52px] hover:bg-[var(--bg-surface)]">
                        <td className="px-2.5 font-mono-num font-semibold whitespace-nowrap">
                          {o.lookupCode}
                        </td>
                        <td className="px-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <img
                              src={o.image}
                              alt=""
                              width={28}
                              height={28}
                              className="w-7 h-7 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                            />
                            <span className="truncate max-w-[125px]">{o.productName}</span>
                          </div>
                        </td>
                        <td className="px-2.5 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                          {formatDateWib(o.createdAt, false)}
                        </td>
                        <td className="px-2.5 font-mono-num text-right whitespace-nowrap">
                          {formatIdr(o.totalIdr)}
                        </td>
                        <td className="px-2.5 whitespace-nowrap">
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
                        <td className="px-2.5 text-right whitespace-nowrap">
                          <Link
                            to={`/admin/orders/${o.orderToken}`}
                            data-testid={`recent-order-details-${o.lookupCode}`}
                            className="inline-flex items-center h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold text-[var(--brand-link-aa)]"
                          >
                            Order Details
                          </Link>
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
                    Page {safeTrackerPage} of {trackerTotalPages} ({trackerTotalCount} orders)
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
