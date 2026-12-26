import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { DiscountType } from "@aus/shared/contracts/common";
import { formatDateWib, formatIdr, slugify } from "@aus/shared/utils/format";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { useOps } from "../context/OpsContext";
import type {
  CouponSettings,
  OpsCoupon,
  OpsCourier,
  OpsFlashSale,
  PromoRules,
  ShippingRules,
} from "../data/mockData";
import {
  createAuditEntry,
  saveCouponMock,
  saveCourierMock,
  saveFlashSaleMock,
} from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { FilterPopover } from "../components/FilterPopover";
import { buildCsv, downloadCsvFile } from "../utils/csv";
import {
  getCouponStatus,
  getFlashSaleProgressPercent,
  getFlashSaleStatus,
  getWibDaysLeft,
  validateBulkRateUpdates,
} from "../utils/opsHelpers";

const DEFAULT_BANNER_WEBP = "/shoes-catalog/nike-air-force-1-low/01-hero.webp";
const BANNER_OPTIONS = [
  { label: "Air Force 1 Low", url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp" },
  { label: "Adidas Superstar", url: "/shoes-catalog/adidas-superstar/01-hero.webp" },
  { label: "Vans Old Skool", url: "/shoes-catalog/vans-old-skool/01-hero.webp" },
  { label: "ASICS GEL-Kayano", url: "/shoes-catalog/asics-gel-kayano/01-hero.webp" },
];

function toDatetimeLocalValue(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "2026-12-25T00:00";
  // Convert UTC instant to WIB (UTC+7) wall clock for datetime-local input
  const wib = new Date(ms + 7 * 3600_000);
  return wib.toISOString().slice(0, 16);
}

function wibLocalToIso(localVal: string): string {
  const trimmed = localVal.trim();
  if (!trimmed) return new Date().toISOString();
  const parsed = Date.parse(`${trimmed}:00+07:00`);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

function courierBrandStyle(code: string): { bg: string; fg: string; abbr: string } {
  const upper = code.toUpperCase();
  if (upper.includes("ANTERAJA")) return { bg: "#FCE7F3", fg: "#BE185D", abbr: "AA" };
  if (upper.includes("JNT") || upper.includes("J&T")) return { bg: "#DC2626", fg: "#FFFFFF", abbr: "J&T" };
  if (upper.includes("JNE")) return { bg: "#EFF6FF", fg: "#1D4ED8", abbr: "JNE" };
  if (upper.includes("SICEPAT")) return { bg: "#B91C1C", fg: "#FFFFFF", abbr: "SC" };
  return { bg: "var(--bg-peach-soft)", fg: "var(--text-primary)", abbr: upper.slice(0, 3) };
}

function formatRegionLabel(region?: string): string {
  if (region === "java_bali") return "Java & Bali";
  if (region === "jabodetabek") return "Jabodetabek";
  return "Nationwide";
}

function formatCouponDiscountLabel(c: OpsCoupon): string {
  if (c.discountType === "percentage") return `${c.discountValue}% OFF`;
  return `${formatIdr(c.discountValue)} OFF`;
}

// ============================================================================
// 1. DISCOUNT COUPONS (FR-add-05 — coupon page.jpeg)
// ============================================================================
type CouponTab = "all" | "active" | "scheduled" | "expired" | "drafts";

interface CouponFormState {
  id?: string;
  code: string;
  termsSummary: string;
  discountType: DiscountType;
  discountValue: string;
  maxDiscountIdr: string;
  minOrderIdr: string;
  globalUsageLimit: string;
  perUserLimit: string;
  startsAtLocal: string;
  expiresAtLocal: string;
  isDraft: boolean;
}

function emptyCouponForm(defaults: CouponSettings): CouponFormState {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
  return {
    code: "",
    termsSummary: "",
    discountType: "percentage",
    discountValue: "10",
    maxDiscountIdr: "150000",
    minOrderIdr: String(defaults.defaultMinOrderIdr),
    globalUsageLimit: "500",
    perUserLimit: String(defaults.defaultPerUserLimit),
    startsAtLocal: toDatetimeLocalValue(now.toISOString()),
    expiresAtLocal: toDatetimeLocalValue(nextMonth.toISOString()),
    isDraft: false,
  };
}

export function AdminCouponsPage() {
  const {
    liveMode,
    role,
    staffUser,
    coupons,
    saveCoupon,
    couponSettings,
    saveCouponSettings,
    refreshCoupons,
    appendAudit,
  } = useOps();

  // v1.7.0 FR-add-13: Technical courier config strictly gated to Admin Manager & Developer (Basic Admin -> 403)
  const canWrite = role === "admin_manager" || role === "developer";
  const [activeTab, setActiveTab] = useState<CouponTab>("all");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "percentage" | "fixed_idr">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "scheduled" | "expired" | "draft">("all");
  const [sortBy, setSortBy] = useState<"newest" | "expiring" | "most_used">("newest");
  const [draftCouponFilters, setDraftCouponFilters] = useState<{
    type: "all" | "percentage" | "fixed_idr";
    status: "all" | "active" | "scheduled" | "expired" | "draft";
    sort: "newest" | "expiring" | "most_used";
  }>({ type: "all", status: "all", sort: "newest" });
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [selectedCouponId, setSelectedCouponId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<CouponSettings>(couponSettings);
  const [confirmSettings, setConfirmSettings] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<CouponFormState>(() => emptyCouponForm(couponSettings));
  const [pendingCoupon, setPendingCoupon] = useState<{
    mode: "create" | "edit" | "toggle_draft" | "deactivate";
    coupon: OpsCoupon;
    beforeSummary: string;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setSettingsDraft(couponSettings);
  }, [couponSettings]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, search, typeFilter, statusFilter, sortBy, rowsPerPage]);

  useEffect(() => {
    if (!openMenuId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openMenuId]);

  const enriched = useMemo(
    () =>
      coupons.map((c) => {
        const derivedStatus = getCouponStatus(c);
        const daysLeft = getWibDaysLeft(c.expiresAt);
        const usagePct =
          c.globalUsageLimit > 0
            ? Math.min(100, (c.globalUsedCount / c.globalUsageLimit) * 100)
            : 0;
        const estimatedDiscountGiven =
          typeof c.discountGivenIdr === "number"
            ? c.discountGivenIdr
            : c.discountType === "fixed_idr"
              ? c.globalUsedCount * c.discountValue
              : c.globalUsedCount * (c.maxDiscountIdr ?? Math.round((c.minOrderIdr * c.discountValue) / 100));
        return { ...c, derivedStatus, daysLeft, usagePct, estimatedDiscountGiven };
      }),
    [coupons]
  );

  const counts = useMemo(
    () => ({
      all: enriched.length,
      active: enriched.filter((c) => c.derivedStatus === "active").length,
      scheduled: enriched.filter((c) => c.derivedStatus === "scheduled").length,
      expired: enriched.filter((c) => c.derivedStatus === "expired").length,
      drafts: enriched.filter((c) => c.derivedStatus === "draft").length,
    }),
    [enriched]
  );

  const kpis = useMemo(() => {
    const totalRedemptions = enriched.reduce((s, c) => s + c.globalUsedCount, 0);
    const totalDiscountGiven = enriched.reduce((s, c) => s + c.estimatedDiscountGiven, 0);
    const expiringSoon = enriched.filter(
      (c) =>
        c.derivedStatus === "active" &&
        c.daysLeft > 0 &&
        c.daysLeft < couponSettings.expiringSoonDays
    ).length;
    return {
      activeCount: counts.active,
      totalRedemptions,
      totalDiscountGiven,
      expiringSoon,
    };
  }, [enriched, counts.active, couponSettings.expiringSoonDays]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enriched.filter((c) => {
      if (activeTab === "active" && c.derivedStatus !== "active") return false;
      if (activeTab === "scheduled" && c.derivedStatus !== "scheduled") return false;
      if (activeTab === "expired" && c.derivedStatus !== "expired") return false;
      if (activeTab === "drafts" && c.derivedStatus !== "draft") return false;
      if (typeFilter !== "all" && c.discountType !== typeFilter) return false;
      if (statusFilter !== "all" && c.derivedStatus !== statusFilter) return false;
      if (
        q &&
        !c.code.toLowerCase().includes(q) &&
        !c.termsSummary.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (sortBy === "expiring") {
      return [...list].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
    }
    if (sortBy === "most_used") {
      return [...list].sort((a, b) => b.globalUsedCount - a.globalUsedCount);
    }
    return list;
  }, [enriched, activeTab, typeFilter, statusFilter, search, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * rowsPerPage;
  const pageRows = filtered.slice(pageStart, pageStart + rowsPerPage);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Clipboard may be blocked in headless contexts; still provide UI feedback
    }
    setCopiedCode(code);
    window.setTimeout(() => {
      setCopiedCode((prev) => (prev === code ? null : prev));
    }, 1500);
  };

  const handleExportCsv = async () => {
    setErrorMsg(null);
    if (liveMode) {
      try {
        const csv = await opsLiveApi.exportCouponsCsv();
        downloadCsvFile("aus-coupons.csv", csv);
        setToast("Coupons CSV exported (formula-safe).");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Coupon export failed.");
      }
      return;
    }
    const csv = buildCsv(
      [
        "code",
        "termsSummary",
        "discountType",
        "discountValue",
        "minOrderIdr",
        "globalUsedCount",
        "globalUsageLimit",
        "discountGivenIdr",
        "status",
        "expiresAtWib",
      ],
      filtered.map((c) => [
        c.code,
        c.termsSummary,
        c.discountType,
        c.discountValue,
        c.minOrderIdr,
        c.globalUsedCount,
        c.globalUsageLimit,
        c.estimatedDiscountGiven,
        c.derivedStatus,
        formatDateWib(c.expiresAt, false),
      ])
    );
    downloadCsvFile("aus-coupons.csv", csv);
    if (staffUser) {
      appendAudit(
        createAuditEntry(
          "governance",
          "COUPONS_EXPORTED",
          staffUser,
          `EXPORT (${filtered.length})`,
          "—",
          "Sanitized CSV downloaded"
        )
      );
    }
    setToast(`Exported ${filtered.length} coupon(s) to sanitized CSV.`);
  };

  const openCreateModal = () => {
    setErrorMsg(null);
    setForm(emptyCouponForm(couponSettings));
    setFormOpen(true);
  };

  const openEditModal = (c: OpsCoupon) => {
    setErrorMsg(null);
    setOpenMenuId(null);
    setForm({
      id: c.id,
      code: c.code,
      termsSummary: c.termsSummary,
      discountType: c.discountType,
      discountValue: String(c.discountValue),
      maxDiscountIdr: c.maxDiscountIdr !== null && c.maxDiscountIdr !== undefined ? String(c.maxDiscountIdr) : "",
      minOrderIdr: String(c.minOrderIdr),
      globalUsageLimit: String(c.globalUsageLimit),
      perUserLimit: String(c.perUserLimit),
      startsAtLocal: toDatetimeLocalValue(c.startsAt),
      expiresAtLocal: toDatetimeLocalValue(c.expiresAt),
      isDraft: Boolean(c.isDraft || !c.isActive),
    });
    setFormOpen(true);
  };

  const submitCouponForm = () => {
    const code = form.code.trim().toUpperCase();
    const termsSummary = form.termsSummary.trim();
    const discountValue = Number(form.discountValue);
    const minOrderIdr = Number(form.minOrderIdr || "0");
    const globalUsageLimit = Number(form.globalUsageLimit);
    const perUserLimit = Number(form.perUserLimit || "1");
    const maxDiscountIdr = form.maxDiscountIdr.trim() ? Number(form.maxDiscountIdr) : null;
    const startsAt = wibLocalToIso(form.startsAtLocal);
    const expiresAt = wibLocalToIso(form.expiresAtLocal);

    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      setErrorMsg("Coupon code must be 3–32 uppercase alphanumeric characters.");
      return;
    }
    if (termsSummary.length < 5) {
      setErrorMsg("Terms summary must be at least 5 characters.");
      return;
    }
    if (!Number.isInteger(discountValue) || discountValue <= 0) {
      setErrorMsg("Discount value must be a positive integer.");
      return;
    }
    if (form.discountType === "percentage" && discountValue > 100) {
      setErrorMsg("Percentage discount cannot exceed 100%.");
      return;
    }
    if (!Number.isInteger(minOrderIdr) || minOrderIdr < 0) {
      setErrorMsg("Minimum order must be a non-negative integer IDR value.");
      return;
    }
    if (!Number.isInteger(globalUsageLimit) || globalUsageLimit < 1) {
      setErrorMsg("Usage quota must be at least 1.");
      return;
    }
    if (Date.parse(expiresAt) <= Date.parse(startsAt)) {
      setErrorMsg("Expiry date must be after start date.");
      return;
    }

    const existing = form.id ? coupons.find((c) => c.id === form.id) : undefined;
    const nextCoupon: OpsCoupon = {
      id: existing?.id ?? `cpn_${generateNonSequentialId(18)}`,
      code,
      termsSummary,
      discountType: form.discountType,
      discountValue,
      maxDiscountIdr,
      minOrderIdr,
      scopeOrigin: existing?.scopeOrigin ?? null,
      scopeGender: existing?.scopeGender ?? null,
      scopeBrand: existing?.scopeBrand ?? null,
      perUserLimit: Number.isInteger(perUserLimit) && perUserLimit >= 1 ? perUserLimit : 1,
      globalUsageLimit,
      globalUsedCount: existing?.globalUsedCount ?? 0,
      startsAt,
      expiresAt,
      isActive: !form.isDraft,
      isDraft: form.isDraft,
    };

    setErrorMsg(null);
    setFormOpen(false);
    setPendingCoupon({
      mode: existing ? "edit" : "create",
      coupon: nextCoupon,
      beforeSummary: existing ? `${existing.termsSummary} (${existing.isDraft || !existing.isActive ? "draft" : "active"})` : "—",
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Discount Coupons
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Manage promotional discount codes, usage quotas, and campaign rules (single non-stackable).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="coupons-export-csv-btn"
            onClick={() => void handleExportCsv()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            data-testid="coupons-settings-btn"
            onClick={() => {
              setSettingsDraft(couponSettings);
              setSettingsOpen(true);
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" />
            Coupon Settings
          </button>
          {canWrite && (
            <button
              type="button"
              data-testid="coupons-create-btn"
              onClick={openCreateModal}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Create Coupon
            </button>
          )}
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--status-success-ink)]" aria-hidden="true" />
            Active Coupons
          </p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">{kpis.activeCount}</p>
          <p className="text-[12px] text-[var(--text-muted)]">Current live codes</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Total Redemptions</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {kpis.totalRedemptions.toLocaleString("id-ID")}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Across all campaigns</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Total Discount Given</p>
          <p className="text-[24px] sm:text-[26px] font-bold font-mono-num tracking-[-0.02em]">
            {formatIdr(kpis.totalDiscountGiven)}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Cumulative savings applied</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--status-warning-ink)]" aria-hidden="true" />
            Expiring Soon
          </p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">{kpis.expiringSoon}</p>
          <p className="text-[12px] text-[var(--text-muted)]">
            &lt; {couponSettings.expiringSoonDays} days left
          </p>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Table Card */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        {/* 5 Live-Counted Status Tabs */}
        <div
          role="tablist"
          aria-label="Coupon campaign tabs"
          className="px-4 pt-3 flex flex-wrap gap-5 border-b border-[var(--border-subtle)]"
        >
          {(
            [
              { id: "all", label: "All Coupons", count: counts.all },
              { id: "active", label: "Active", count: counts.active },
              { id: "scheduled", label: "Scheduled", count: counts.scheduled },
              { id: "expired", label: "Expired", count: counts.expired },
              { id: "drafts", label: "Drafts", count: counts.drafts },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`coupons-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer font-mono-num whitespace-nowrap ${
                  isActive
                    ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        {/* Search + Single Filter Popover */}
        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)]">
          <div className="relative flex-1 min-w-[200px] max-w-[360px]">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search coupons"
              placeholder="Search code, campaign, or terms..."
              className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
          </div>
          <FilterPopover
            label="Filters"
            testId="coupons-filter-btn"
            activeCount={(typeFilter !== "all" ? 1 : 0) + (statusFilter !== "all" ? 1 : 0) + (sortBy !== "newest" ? 1 : 0)}
            hasDraftChanges={
              draftCouponFilters.type !== typeFilter ||
              draftCouponFilters.status !== statusFilter ||
              draftCouponFilters.sort !== sortBy
            }
            onOpen={() =>
              setDraftCouponFilters({ type: typeFilter, status: statusFilter, sort: sortBy })
            }
            onApply={() => {
              setTypeFilter(draftCouponFilters.type);
              setStatusFilter(draftCouponFilters.status);
              setSortBy(draftCouponFilters.sort);
              setPage(1);
            }}
            onReset={() => {
              setDraftCouponFilters({ type: "all", status: "all", sort: "newest" });
              setTypeFilter("all");
              setStatusFilter("all");
              setSortBy("newest");
              setPage(1);
            }}
          >
            <label className="block">
              <span className="font-medium block mb-1">Discount Type</span>
              <select
                aria-label="Filter by discount type"
                value={draftCouponFilters.type}
                onChange={(e) => setDraftCouponFilters((d) => ({ ...d, type: e.target.value as typeof typeFilter }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Types</option>
                <option value="percentage">Percentage (%)</option>
                <option value="fixed_idr">Fixed IDR</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Status</span>
              <select
                aria-label="Filter by coupon status"
                value={draftCouponFilters.status}
                onChange={(e) => setDraftCouponFilters((d) => ({ ...d, status: e.target.value as typeof statusFilter }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="scheduled">Scheduled</option>
                <option value="expired">Expired</option>
                <option value="draft">Draft</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Sort By</span>
              <select
                aria-label="Sort coupons"
                value={draftCouponFilters.sort}
                onChange={(e) => setDraftCouponFilters((d) => ({ ...d, sort: e.target.value as typeof sortBy }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="newest">Newest Created</option>
                <option value="expiring">Expiring Soon</option>
                <option value="most_used">Most Redeemed</option>
              </select>
            </label>
          </FilterPopover>
        </div>

        {/* Redesign Split Layout: Promo Coupon Inventory + Active Coupon Inspection (redesign_coupon_page.jpeg) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 p-4">
          <div className="xl:col-span-8 space-y-3" role="region" aria-label="Discount coupons inventory">
            {pageRows.length === 0 ? (
              <p className="p-8 text-center text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-[var(--radius-md)]">
                No coupons match your current filters.
              </p>
            ) : (
              pageRows.map((c) => {
                const isCopied = copiedCode === c.code;
                const isSelected = (selectedCouponId ?? pageRows[0]?.id) === c.id;
                const remaining = Math.max(0, c.globalUsageLimit - c.globalUsedCount);
                return (
                  <article
                    key={c.id}
                    onClick={() => setSelectedCouponId(c.id)}
                    className={`rounded-[var(--radius-lg)] border p-4 flex flex-col sm:flex-row sm:items-center gap-4 transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)]/50"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    {/* Ticket Stub Code */}
                    <div className="sm:w-[168px] shrink-0 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 flex flex-col items-start gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyCode(c.code);
                        }}
                        aria-label={`Copy coupon code ${c.code}`}
                        data-testid={`copy-coupon-${c.code}`}
                        className="w-full inline-flex items-center justify-between gap-1.5 font-mono font-bold text-[13px] text-[var(--text-primary)] hover:text-[var(--brand-link-aa)] cursor-pointer"
                      >
                        <span className="truncate">{c.code}</span>
                        {isCopied ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[var(--status-success-ink)] shrink-0">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            COPIED
                          </span>
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                        )}
                      </button>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {c.discountType === "percentage"
                          ? `${c.discountValue}% OFF · Pct`
                          : `Fixed · ${formatIdr(c.discountValue)}`}
                      </span>
                    </div>

                    {/* Details + Progress */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-[14px] text-[var(--text-primary)]">
                          {formatCouponDiscountLabel(c)}
                        </p>
                        <StatusBadge
                          tone={
                            c.derivedStatus === "active"
                              ? "success"
                              : c.derivedStatus === "scheduled"
                                ? "info"
                                : c.derivedStatus === "expired"
                                  ? "danger"
                                  : "warning"
                          }
                        >
                          {c.derivedStatus === "active"
                            ? "Active"
                            : c.derivedStatus === "scheduled"
                              ? "Scheduled"
                              : c.derivedStatus === "expired"
                                ? "Expired"
                                : "Draft"}
                        </StatusBadge>
                      </div>
                      <p className="text-[12px] text-[var(--text-secondary)] truncate">
                        Min. spend {formatIdr(c.minOrderIdr)} · {c.termsSummary}
                      </p>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px] font-mono-num text-[var(--text-secondary)]">
                          <span>
                            {c.globalUsedCount} / {c.globalUsageLimit.toLocaleString("id-ID")} used ({c.usagePct.toFixed(1)}%)
                          </span>
                          <span>{remaining.toLocaleString("id-ID")} remaining</span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label={`${c.code} redemption progress`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(c.usagePct)}
                          className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden"
                        >
                          <div
                            className="h-full rounded-full bg-[var(--brand-primary-aa)]"
                            style={{ width: `${c.usagePct}%` }}
                          />
                        </div>
                      </div>
                      <p className="text-[11px] font-mono-num text-[var(--text-muted)]">
                        Expires {formatDateWib(c.expiresAt, false)} WIB ·{" "}
                        {c.derivedStatus === "expired"
                          ? "Ended"
                          : `${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"} left`}
                        {" "}· Est. discount {formatIdr(c.estimatedDiscountGiven)}
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 relative shrink-0" onClick={(e) => e.stopPropagation()}>
                      {canWrite ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextDraft = !(c.isDraft || !c.isActive);
                              setPendingCoupon({
                                mode: "toggle_draft",
                                coupon: { ...c, isDraft: nextDraft, isActive: !nextDraft },
                                beforeSummary: c.derivedStatus,
                              });
                            }}
                            className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                          >
                            {c.derivedStatus === "draft" ? "Publish" : "Pause"}
                          </button>
                          <button
                            type="button"
                            aria-label={`More actions for ${c.code}`}
                            aria-expanded={openMenuId === c.id}
                            onClick={() => setOpenMenuId((cur) => (cur === c.id ? null : c.id))}
                            className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] inline-flex items-center justify-center cursor-pointer"
                          >
                            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                          </button>
                          {openMenuId === c.id && (
                            <div className="absolute right-0 top-9 z-30 w-44 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 text-left shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setPendingCoupon({
                                    mode: "deactivate",
                                    coupon: { ...c, isActive: false, isDraft: false },
                                    beforeSummary: c.derivedStatus,
                                  });
                                }}
                                className="w-full px-3 py-2 text-[12px] font-medium rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] text-left cursor-pointer"
                              >
                                Deactivate
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-[12px] text-[var(--text-muted)]">Read-only</span>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Right Inspection Panel */}
          {(() => {
            const inspected =
              pageRows.find((c) => c.id === selectedCouponId) ?? pageRows[0] ?? null;
            return (
              <aside
                aria-label="Active Coupon Inspection"
                className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-4 h-fit"
              >
                <div>
                  <h2 className="text-[15px] font-bold">Active Coupon Inspection</h2>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {inspected ? `Live telemetry for ${inspected.code}` : "Select a coupon to inspect rules"}
                  </p>
                </div>
                {inspected ? (
                  <>
                    <div className="flex items-center justify-between gap-2 p-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      <span className="font-mono font-bold text-[13px]">{inspected.code}</span>
                      <span className="text-[12.5px] font-bold text-[var(--brand-link-aa)]">
                        {formatCouponDiscountLabel(inspected)}
                      </span>
                    </div>
                    <dl className="space-y-2 text-[12.5px]">
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Minimum Spend</dt>
                        <dd className="font-mono-num font-semibold">{formatIdr(inspected.minOrderIdr)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Max Discount Cap</dt>
                        <dd className="font-mono-num font-semibold">
                          {inspected.maxDiscountIdr ? formatIdr(inspected.maxDiscountIdr) : "—"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">User Limit</dt>
                        <dd className="font-mono-num font-semibold">{inspected.perUserLimit} / customer</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Stacking</dt>
                        <dd className="font-semibold">Non-stackable</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Redemptions</dt>
                        <dd className="font-mono-num font-semibold">
                          {inspected.globalUsedCount} / {inspected.globalUsageLimit} ({inspected.usagePct.toFixed(1)}%)
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Discount Paid</dt>
                        <dd className="font-mono-num font-semibold">
                          {formatIdr(inspected.estimatedDiscountGiven)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--text-secondary)]">Anti-Abuse Checks</dt>
                        <dd className="font-semibold text-[var(--status-success-ink)]">Drafts blocked (422)</dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(inspected.code)}
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
                    >
                      {copiedCode === inspected.code ? "COPIED CODE" : `Copy ${inspected.code}`}
                    </button>
                  </>
                ) : (
                  <p className="text-[12px] text-[var(--text-muted)]">No coupon matches the active filter.</p>
                )}
              </aside>
            );
          })()}
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
          <span className="font-mono-num">
            Showing {filtered.length === 0 ? 0 : pageStart + 1}–
            {Math.min(pageStart + rowsPerPage, filtered.length)} of {filtered.length} coupons
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous coupons page"
              className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="font-mono-num font-semibold px-2">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next coupons page"
              className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <label className="inline-flex items-center gap-2">
            <span>Rows per page:</span>
            <select
              value={rowsPerPage}
              onChange={(e) => setRowsPerPage(Number(e.target.value))}
              aria-label="Coupons rows per page"
              className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num"
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>
      </section>

      {/* Coupon Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Coupon Settings"
            data-testid="coupons-settings-modal"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[18px] font-bold">Coupon Settings</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Single non-stackable rule is enforced across customer checkout.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close coupon settings"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Default Per-User Redemption Limit</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!canWrite}
                  value={settingsDraft.defaultPerUserLimit}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      defaultPerUserLimit: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Expiring-Soon Warning Threshold (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={180}
                  disabled={!canWrite}
                  value={settingsDraft.expiringSoonDays}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      expiringSoonDays: Math.max(1, Number(e.target.value) || 30),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Default Minimum Order (Integer IDR)</span>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  disabled={!canWrite}
                  value={settingsDraft.defaultMinOrderIdr}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      defaultMinOrderIdr: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <p className="text-[12px] rounded-[var(--radius-md)] bg-[var(--bg-surface)] px-3 py-2 border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                Stacking policy: <strong>Disabled (locked single coupon per order)</strong>
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Close
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setConfirmSettings(true);
                  }}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Save Settings
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Coupon Modal */}
      {formOpen && canWrite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={form.id ? "Edit Coupon" : "Create Coupon"}
            data-testid="coupons-form-modal"
            className="w-full max-w-[540px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">
                {form.id ? `Edit Coupon · ${form.code}` : "Create Coupon"}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Close coupon modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Coupon Code</span>
                <input
                  type="text"
                  disabled={Boolean(form.id)}
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  placeholder="e.g., WELCOME15"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-60"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Discount Type</span>
                <select
                  value={form.discountType}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, discountType: e.target.value as DiscountType }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed_idr">Fixed IDR</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">
                  {form.discountType === "percentage" ? "Discount %" : "Discount Amount (IDR)"}
                </span>
                <input
                  type="number"
                  min={1}
                  value={form.discountValue}
                  onChange={(e) => setForm((f) => ({ ...f, discountValue: e.target.value }))}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Max Discount Cap (IDR)</span>
                <input
                  type="number"
                  min={0}
                  value={form.maxDiscountIdr}
                  onChange={(e) => setForm((f) => ({ ...f, maxDiscountIdr: e.target.value }))}
                  placeholder="Optional"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Minimum Order (IDR)</span>
                <input
                  type="number"
                  min={0}
                  value={form.minOrderIdr}
                  onChange={(e) => setForm((f) => ({ ...f, minOrderIdr: e.target.value }))}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Global Quota</span>
                <input
                  type="number"
                  min={1}
                  value={form.globalUsageLimit}
                  onChange={(e) => setForm((f) => ({ ...f, globalUsageLimit: e.target.value }))}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Starts (WIB)</span>
                <input
                  type="datetime-local"
                  value={form.startsAtLocal}
                  onChange={(e) => setForm((f) => ({ ...f, startsAtLocal: e.target.value }))}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Expires (WIB)</span>
                <input
                  type="datetime-local"
                  value={form.expiresAtLocal}
                  onChange={(e) => setForm((f) => ({ ...f, expiresAtLocal: e.target.value }))}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="font-medium block mb-1">Terms &amp; Description</span>
                <textarea
                  rows={2}
                  value={form.termsSummary}
                  onChange={(e) => setForm((f) => ({ ...f, termsSummary: e.target.value }))}
                  placeholder="Orders from Rp 400.000, capped at Rp 120.000."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="inline-flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.isDraft}
                  onChange={(e) => setForm((f) => ({ ...f, isDraft: e.target.checked }))}
                  className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                />
                <span>Save as Draft (hidden from storefront &amp; blocked at checkout)</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitCouponForm}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmSettings && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmSettings(false)}
          title="Save Coupon Settings"
          description="Type COUPON-SETTINGS to confirm campaign policy update."
          expectedToken="COUPON-SETTINGS"
          diffs={[
            {
              field: "expiringSoonDays",
              before: String(couponSettings.expiringSoonDays),
              after: String(settingsDraft.expiringSoonDays),
            },
            {
              field: "defaultMinOrderIdr",
              before: formatIdr(couponSettings.defaultMinOrderIdr),
              after: formatIdr(settingsDraft.defaultMinOrderIdr),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updateCouponSettings(settingsDraft, typedToken);
                await refreshCoupons();
                setToast("Coupon settings saved and audited.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Coupon settings update failed.");
              }
              return;
            }
            if (!staffUser) return;
            saveCouponSettings(
              settingsDraft,
              createAuditEntry(
                "governance",
                "COUPON_SETTINGS_UPDATED",
                staffUser,
                "coupon_settings",
                `warn ${couponSettings.expiringSoonDays}d`,
                `warn ${settingsDraft.expiringSoonDays}d`
              )
            );
            setToast("Coupon settings saved.");
          }}
        />
      )}

      {pendingCoupon && (
        <TypedConfirmCrudModal
          open
          onClose={() => setPendingCoupon(null)}
          title={`${pendingCoupon.mode === "create" ? "Create" : pendingCoupon.mode === "deactivate" ? "Deactivate" : "Update"} Coupon · ${pendingCoupon.coupon.code}`}
          description="Every coupon mutation requires exact Coupon Code confirmation."
          expectedToken={pendingCoupon.coupon.code}
          risk={pendingCoupon.mode === "deactivate" ? "destructive" : "standard"}
          diffs={[
            {
              field: "status",
              before: pendingCoupon.beforeSummary,
              after: pendingCoupon.coupon.isDraft ? "draft" : pendingCoupon.coupon.isActive ? "active" : "inactive",
            },
            {
              field: "terms",
              before: "—",
              after: pendingCoupon.coupon.termsSummary,
            },
          ]}
          onConfirm={async (typedToken) => {
            const c = pendingCoupon.coupon;
            if (liveMode) {
              try {
                if (pendingCoupon.mode === "create") {
                  await opsLiveApi.createCoupon(
                    {
                      code: c.code,
                      termsSummary: c.termsSummary,
                      discountType: c.discountType,
                      discountValue: c.discountValue,
                      maxDiscountIdr: c.maxDiscountIdr ?? null,
                      minOrderIdr: c.minOrderIdr,
                      perUserLimit: c.perUserLimit,
                      globalUsageLimit: c.globalUsageLimit,
                      startsAt: c.startsAt,
                      expiresAt: c.expiresAt,
                      isActive: c.isActive,
                      isDraft: Boolean(c.isDraft),
                    },
                    typedToken
                  );
                } else if (pendingCoupon.mode === "deactivate") {
                  await opsLiveApi.deactivateCoupon(c.id, typedToken);
                } else {
                  await opsLiveApi.updateCoupon(
                    c.id,
                    {
                      termsSummary: c.termsSummary,
                      discountValue: c.discountValue,
                      maxDiscountIdr: c.maxDiscountIdr ?? null,
                      minOrderIdr: c.minOrderIdr,
                      perUserLimit: c.perUserLimit,
                      globalUsageLimit: c.globalUsageLimit,
                      startsAt: c.startsAt,
                      expiresAt: c.expiresAt,
                      isActive: c.isActive,
                      isDraft: Boolean(c.isDraft),
                    },
                    typedToken
                  );
                }
                await refreshCoupons();
                setToast(`Coupon ${c.code} updated.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Coupon update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = saveCouponMock({
              coupon: c,
              typedConfirmationToken: typedToken,
              actor: staffUser,
              isNew: pendingCoupon.mode === "create",
            });
            if (res.ok) {
              saveCoupon({ ...res.coupon, isDraft: Boolean(c.isDraft) }, res.audit);
              setToast(`Coupon ${res.coupon.code} saved.`);
            } else {
              setErrorMsg(res.error);
            }
          }}
        />
      )}
    </div>
  );
}

// ============================================================================
// 2. SCHEDULED FLASH SALES & PROMO BANNERS (FR-add-06 — flash sale page.jpeg)
// ============================================================================
type FlashTab = "all" | "active" | "scheduled" | "ended_paused";

export function AdminFlashSalesPage() {
  const {
    liveMode,
    role,
    staffUser,
    products,
    flashSales,
    saveFlashSale,
    promoRules,
    savePromoRules,
    refreshFlashSales,
  } = useOps();

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<FlashTab>("all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "scheduled" | "paused" | "ended">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "flash_sale" | "promo_banner" | "seasonal_drop">("all");
  const [draftFlashFilters, setDraftFlashFilters] = useState<{
    status: "all" | "active" | "scheduled" | "paused" | "ended";
    type: "all" | "flash_sale" | "promo_banner" | "seasonal_drop";
  }>({ status: "all", type: "all" });

  // Inline scheduler form
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [newDiscountPct, setNewDiscountPct] = useState(15);
  const [newType, setNewType] = useState<"flash_sale" | "promo_banner" | "seasonal_drop">("flash_sale");
  const [newBannerUrl, setNewBannerUrl] = useState(DEFAULT_BANNER_WEBP);
  const [newStartLocal, setNewStartLocal] = useState("2026-12-25T00:00");
  const [newEndLocal, setNewEndLocal] = useState("2026-12-27T23:59");

  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<PromoRules>(promoRules);
  const [confirmRules, setConfirmRules] = useState(false);

  const [editTarget, setEditTarget] = useState<OpsFlashSale | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    action: "create" | "edit" | "pause" | "resume" | "cancel";
    promo: OpsFlashSale;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setRulesDraft(promoRules);
  }, [promoRules]);

  const enriched = useMemo(
    () =>
      flashSales.map((fs) => {
        const derivedStatus = getFlashSaleStatus(fs);
        const progressPct = getFlashSaleProgressPercent(fs.startsAt, fs.endsAt);
        const daysRemaining = getWibDaysLeft(fs.endsAt);
        const daysUntilStart = getWibDaysLeft(fs.startsAt);
        return { ...fs, derivedStatus, progressPct, daysRemaining, daysUntilStart };
      }),
    [flashSales]
  );

  const counts = useMemo(
    () => ({
      all: enriched.length,
      active: enriched.filter((f) => f.derivedStatus === "active").length,
      scheduled: enriched.filter((f) => f.derivedStatus === "scheduled").length,
      ended_paused: enriched.filter(
        (f) => f.derivedStatus === "ended" || f.derivedStatus === "paused"
      ).length,
    }),
    [enriched]
  );

  const promoRevenue = useMemo(
    () => enriched.reduce((sum, f) => sum + (f.attributedRevenueIdr ?? 0), 0),
    [enriched]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((f) => {
      if (activeTab === "active" && f.derivedStatus !== "active") return false;
      if (activeTab === "scheduled" && f.derivedStatus !== "scheduled") return false;
      if (activeTab === "ended_paused" && f.derivedStatus !== "ended" && f.derivedStatus !== "paused") {
        return false;
      }
      if (statusFilter !== "all" && f.derivedStatus !== statusFilter) return false;
      if (typeFilter !== "all" && (f.campaignType ?? "flash_sale") !== typeFilter) return false;
      if (
        q &&
        !f.title.toLowerCase().includes(q) &&
        !f.promoSlug.toLowerCase().includes(q) &&
        !f.bannerSubtitle.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [enriched, activeTab, statusFilter, typeFilter, search]);

  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Flash Sales Restricted"
        message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
      />
    );
  }

  const handleScheduleInline = () => {
    const title = newTitle.trim();
    const slug = newSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    const startsAt = wibLocalToIso(newStartLocal);
    const endsAt = wibLocalToIso(newEndLocal);
    if (title.length < 3 || slug.length < 3) {
      setErrorMsg("Enter a campaign name and URL slug (min. 3 characters each).");
      return;
    }
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      setErrorMsg("Schedule end time must be after start time.");
      return;
    }
    if (newDiscountPct > promoRules.maxDiscountPercent) {
      setErrorMsg(`Discount cannot exceed Promo Rules limit (${promoRules.maxDiscountPercent}%).`);
      return;
    }
    setErrorMsg(null);
    setConfirmTarget({
      action: "create",
      promo: {
        id: `fls_${generateNonSequentialId(18)}`,
        promoSlug: slug,
        title,
        bannerSubtitle: `${newDiscountPct}% off scheduled storefront promotion`,
        bannerUrl: newBannerUrl,
        campaignType: newType,
        discountType: "percentage",
        discountValue: newDiscountPct,
        startsAt,
        endsAt,
        status: "scheduled",
        effectiveStatus: "scheduled",
        isActive: true,
        isPaused: false,
        attributedRevenueIdr: 0,
        targetProductIds: [],
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap xl:flex-nowrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] sm:text-[26px] font-bold tracking-[-0.02em]">
            Scheduled Flash Sales &amp; Promo Banners
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Create, schedule, and monitor time-limited promotional events, discounted collections, and storefront promo banners.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <Link
            to="/admin/analytics"
            data-testid="flash-analytics-link"
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5"
          >
            <BarChart3 className="w-4 h-4" aria-hidden="true" />
            Performance Analytics
          </Link>
          <button
            type="button"
            data-testid="flash-rules-btn"
            onClick={() => {
              setRulesDraft(promoRules);
              setRulesOpen(true);
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" />
            Promo Rules
          </button>
          <button
            type="button"
            data-testid="flash-create-focus-btn"
            onClick={() => {
              nameInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              nameInputRef.current?.focus();
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Create Flash Sale
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Active Campaigns</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {counts.active} Active
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">
            {counts.active > 0 ? "Live on storefront" : "No live drop right now"}
          </p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Scheduled Events</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {counts.scheduled} Upcoming
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Queued for launch (WIB)</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Promo Traffic</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">—</p>
          <p className="text-[12px] text-[var(--text-muted)]">View telemetry not tracked</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Promo Revenue</p>
          <p className="text-[24px] sm:text-[26px] font-bold font-mono-num tracking-[-0.02em]">
            {formatIdr(promoRevenue)}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Attributed flash sale sales</p>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Storefront Preview Banner + Rules Summary (flash_sale_admin_page.jpeg) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div
          className="xl:col-span-8 rounded-[var(--radius-lg)] p-5 text-white flex flex-col justify-between gap-4 overflow-hidden"
          style={{ background: "linear-gradient(135deg, #B91C2E 0%, #DC2638 60%, #991B26 100%)" }}
          aria-label="Storefront Flash Sale Preview"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/20 text-[10.5px] font-semibold tracking-wide uppercase">
                Storefront Preview
              </span>
              <h2 className="text-[20px] sm:text-[22px] font-extrabold tracking-[-0.02em]">
                {enriched[0]?.title ?? "FLASH SALE"}
              </h2>
              <p className="text-[12.5px] text-white/90">
                {enriched[0]?.bannerSubtitle ?? "Verified IDR discounts synced live with the storefront strip."}
              </p>
            </div>
            <span className="text-[11.5px] font-mono-num bg-black/25 px-2.5 py-1 rounded-[var(--radius-sm)]">
              {counts.active > 0 ? `${counts.active} live drop(s)` : "No live drop"}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {products.filter((p) => !p.deletedAt && !p.isDraft).slice(0, 4).map((p) => {
              const basePrice = p.variants[0]?.priceIdr ?? 0;
              const pct = enriched[0]?.discountType === "percentage" ? enriched[0].discountValue : 15;
              const flashPrice = Math.round((basePrice * (100 - pct)) / 100);
              const totalPairs = p.variants.reduce((s, v) => s + v.stockAvailable, 0);
              return (
                <div key={p.id} className="rounded-[var(--radius-md)] bg-white text-[#1C1917] p-2.5 space-y-1.5 min-w-0">
                  <div className="relative h-14 flex items-center justify-center rounded bg-[#F8F5F2]">
                    <img
                      src={p.images[0]}
                      alt={p.name}
                      width={52}
                      height={52}
                      className="h-12 w-auto object-contain"
                    />
                    <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded-full bg-[#B91C2E] text-white text-[9.5px] font-bold font-mono-num">
                      -{pct}%
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold truncate">{p.name}</p>
                  <p className="text-[11px] font-mono-num font-bold text-[#B91C2E]">{formatIdr(flashPrice)}</p>
                  <p className="text-[10px] font-mono-num text-[#57534E]">{totalPairs} pairs left</p>
                </div>
              );
            })}
          </div>
        </div>
        <aside className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
          <h2 className="text-[15px] font-bold">Rules &amp; Stacking</h2>
          <dl className="space-y-2 text-[12.5px]">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">Max Discount</dt>
              <dd className="font-mono-num font-semibold">{promoRules.maxDiscountPercent}%</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">Concurrent Limit</dt>
              <dd className="font-mono-num font-semibold">{promoRules.maxConcurrentActive} active</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">Coupon Overlap</dt>
              <dd className="font-semibold">{promoRules.allowCouponOverlap ? "Allowed (1 coupon)" : "Non-stackable"}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">WebP Banner Gate</dt>
              <dd className="font-semibold">{promoRules.requireBannerPreview ? "Required" : "Optional"}</dd>
            </div>
          </dl>
          <Link
            to="/admin/settings"
            className="mt-2 inline-flex h-8 px-3 items-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold"
          >
            Manage in Settings →
          </Link>
        </aside>
      </div>

      {/* Inline Schedule New Flash Sale Form */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
        <div>
          <h2 className="text-[16px] font-bold">Schedule New Flash Sale</h2>
          <p className="text-[12px] text-[var(--text-muted)]">
            Configure promotional campaign title, slug, discount, and WIB schedule window.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 text-[13px] items-end">
          <label className="block xl:col-span-3">
            <span className="font-medium text-[12px] block mb-1">Campaign Name</span>
            <input
              ref={nameInputRef}
              type="text"
              data-testid="flash-inline-title"
              value={newTitle}
              onChange={(e) => {
                const v = e.target.value;
                setNewTitle(v);
                if (!slugTouched) setNewSlug(slugify(v));
              }}
              placeholder="e.g., Weekend Local Drop 15%"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
          </label>
          <label className="block xl:col-span-2">
            <span className="font-medium text-[12px] block mb-1">URL Slug</span>
            <input
              type="text"
              data-testid="flash-inline-slug"
              value={newSlug}
              onChange={(e) => {
                setSlugTouched(true);
                setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
              }}
              placeholder="weekend-local-drop"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
            />
          </label>
          <label className="block xl:col-span-2">
            <span className="font-medium text-[12px] block mb-1">Discount &amp; Rules</span>
            <select
              aria-label="Discount percent"
              value={newDiscountPct}
              onChange={(e) => setNewDiscountPct(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              {[10, 15, 20, 25, 30, 40, 50].map((pct) => (
                <option key={pct} value={pct}>
                  {pct}% Off · Storefront
                </option>
              ))}
            </select>
          </label>
          <label className="block xl:col-span-2">
            <span className="font-medium text-[12px] block mb-1">Starts (WIB)</span>
            <input
              type="datetime-local"
              value={newStartLocal}
              onChange={(e) => setNewStartLocal(e.target.value)}
              className="w-full h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
            />
          </label>
          <label className="block xl:col-span-2">
            <span className="font-medium text-[12px] block mb-1">Ends (WIB)</span>
            <input
              type="datetime-local"
              value={newEndLocal}
              onChange={(e) => setNewEndLocal(e.target.value)}
              className="w-full h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
            />
          </label>
          <button
            type="button"
            data-testid="flash-schedule-submit"
            onClick={handleScheduleInline}
            className="xl:col-span-1 h-10 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
          >
            Schedule
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
          <label className="inline-flex items-center gap-1.5">
            <span>Campaign Type:</span>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as typeof newType)}
              className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            >
              <option value="flash_sale">Flash Sale</option>
              <option value="promo_banner">Promo Banner</option>
              <option value="seasonal_drop">Seasonal Drop</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>WebP Banner:</span>
            <select
              value={newBannerUrl}
              onChange={(e) => setNewBannerUrl(e.target.value)}
              className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            >
              {BANNER_OPTIONS.map((opt) => (
                <option key={opt.url} value={opt.url}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* Campaigns List */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="px-4 pt-3 flex flex-wrap gap-5 border-b border-[var(--border-subtle)]" role="tablist" aria-label="Campaign status tabs">
          {(
            [
              { id: "all", label: "All Campaigns", count: counts.all },
              { id: "active", label: "Active", count: counts.active },
              { id: "scheduled", label: "Scheduled", count: counts.scheduled },
              { id: "ended_paused", label: "Ended / Paused", count: counts.ended_paused },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`flash-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer font-mono-num whitespace-nowrap ${
                  isActive
                    ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)]">
          <div className="relative flex-1 min-w-[200px] max-w-[380px]">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search flash sales"
              placeholder="Search campaigns, slugs, or collections..."
              className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
          </div>
          <FilterPopover
            label="Filters"
            testId="flash-filter-btn"
            activeCount={(statusFilter !== "all" ? 1 : 0) + (typeFilter !== "all" ? 1 : 0)}
            hasDraftChanges={
              draftFlashFilters.status !== statusFilter || draftFlashFilters.type !== typeFilter
            }
            onOpen={() => setDraftFlashFilters({ status: statusFilter, type: typeFilter })}
            onApply={() => {
              setStatusFilter(draftFlashFilters.status);
              setTypeFilter(draftFlashFilters.type);
            }}
            onReset={() => {
              setDraftFlashFilters({ status: "all", type: "all" });
              setStatusFilter("all");
              setTypeFilter("all");
            }}
          >
            <label className="block">
              <span className="font-medium block mb-1">Status</span>
              <select
                aria-label="Filter campaigns by status"
                value={draftFlashFilters.status}
                onChange={(e) => setDraftFlashFilters((d) => ({ ...d, status: e.target.value as typeof statusFilter }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="scheduled">Scheduled</option>
                <option value="paused">Paused</option>
                <option value="ended">Ended</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Campaign Type</span>
              <select
                aria-label="Filter campaigns by type"
                value={draftFlashFilters.type}
                onChange={(e) => setDraftFlashFilters((d) => ({ ...d, type: e.target.value as typeof typeFilter }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Types</option>
                <option value="flash_sale">Flash Sale</option>
                <option value="promo_banner">Promo Banner</option>
                <option value="seasonal_drop">Seasonal Drop</option>
              </select>
            </label>
          </FilterPopover>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {filtered.length === 0 ? (
            <p className="p-8 text-center text-[13px] text-[var(--text-muted)]">
              No promotional campaigns match your filters.
            </p>
          ) : (
            filtered.map((fs) => (
              <div
                key={fs.id}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[var(--bg-surface)]"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <img
                    src={fs.bannerUrl ?? DEFAULT_BANNER_WEBP}
                    alt={`${fs.title} preview`}
                    width={84}
                    height={56}
                    className="w-[84px] h-[56px] rounded-[var(--radius-md)] object-cover border border-[var(--border-subtle)] shoe-mat shrink-0"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold text-[var(--text-primary)]">{fs.title}</h3>
                      <StatusBadge
                        tone={
                          fs.derivedStatus === "active"
                            ? "success"
                            : fs.derivedStatus === "scheduled"
                              ? "info"
                              : fs.derivedStatus === "paused"
                                ? "warning"
                                : "neutral"
                        }
                      >
                        {fs.derivedStatus === "active"
                          ? "Active"
                          : fs.derivedStatus === "scheduled"
                            ? "Scheduled"
                            : fs.derivedStatus === "paused"
                              ? "Paused"
                              : "Ended"}
                      </StatusBadge>
                    </div>
                    <p className="text-[12.5px] text-[var(--text-secondary)]">
                      {fs.bannerSubtitle} ·{" "}
                      <span className="font-mono-num">
                        {formatIdr(fs.attributedRevenueIdr ?? 0)} revenue
                      </span>
                    </p>
                  </div>
                </div>

                <div className="w-full lg:w-[270px] space-y-1.5 shrink-0">
                  <p className="text-[11.5px] font-mono-num text-[var(--text-primary)]">
                    {formatDateWib(fs.startsAt, false)} → {formatDateWib(fs.endsAt, false)} WIB
                  </p>
                  <div
                    role="progressbar"
                    aria-label={`${fs.title} schedule progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={fs.progressPct}
                    className="h-2 rounded-full bg-[var(--bg-muted)] overflow-hidden"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--brand-primary-aa)]"
                      style={{ width: `${fs.progressPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono-num text-[var(--text-muted)]">
                    {fs.derivedStatus === "active"
                      ? `${fs.daysRemaining} day${fs.daysRemaining === 1 ? "" : "s"} remaining`
                      : fs.derivedStatus === "scheduled"
                        ? `Starts in ${fs.daysUntilStart} day${fs.daysUntilStart === 1 ? "" : "s"}`
                        : fs.derivedStatus === "paused"
                          ? "Paused — hidden on storefront"
                          : "Campaign ended"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 shrink-0">
                  <span className="text-[11.5px] font-mono text-[var(--text-muted)] mr-1">
                    Slug: {fs.promoSlug}
                  </span>
                  {fs.derivedStatus === "active" && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmTarget({
                          action: "pause",
                          promo: { ...fs, isPaused: true, isActive: false, effectiveStatus: "paused" },
                        })
                      }
                      className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                    >
                      Pause Sale
                    </button>
                  )}
                  {fs.derivedStatus === "paused" && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmTarget({
                          action: "resume",
                          promo: { ...fs, isPaused: false, isActive: true, status: "active", effectiveStatus: "active" },
                        })
                      }
                      className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
                    >
                      Resume
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditTarget(fs)}
                    className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                  >
                    Edit
                  </button>
                  {(fs.derivedStatus === "scheduled" || fs.derivedStatus === "paused") && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmTarget({
                          action: "cancel",
                          promo: { ...fs, isActive: false, status: "cancelled", effectiveStatus: "cancelled" },
                        })
                      }
                      className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                    >
                      Cancel Schedule
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Promo Rules Modal */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Promo Rules"
            data-testid="flash-rules-modal"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Promo Rules</h2>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                aria-label="Close promo rules"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Max Flash Sale Discount (%)</span>
                <input
                  type="number"
                  min={1}
                  max={80}
                  value={rulesDraft.maxDiscountPercent}
                  onChange={(e) =>
                    setRulesDraft((d) => ({
                      ...d,
                      maxDiscountPercent: Math.min(80, Math.max(1, Number(e.target.value) || 50)),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Max Concurrent Active Campaigns</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={rulesDraft.maxConcurrentActive}
                  onChange={(e) =>
                    setRulesDraft((d) => ({
                      ...d,
                      maxConcurrentActive: Math.max(1, Number(e.target.value) || 3),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={rulesDraft.requireBannerPreview}
                  onChange={(e) =>
                    setRulesDraft((d) => ({ ...d, requireBannerPreview: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                />
                Require WebP banner preview before launch
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={rulesDraft.allowCouponOverlap}
                  onChange={(e) =>
                    setRulesDraft((d) => ({ ...d, allowCouponOverlap: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                />
                Allow single coupon overlap on flash-sale SKUs
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setRulesOpen(false);
                  setConfirmRules(true);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Save Rules
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Flash Sale Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editTarget.promoSlug}`}
            className="w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Edit Campaign · {editTarget.promoSlug}</h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close edit flash sale modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Campaign Name</span>
                <input
                  type="text"
                  value={editTarget.title}
                  onChange={(e) => setEditTarget({ ...editTarget, title: e.target.value })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Subtitle</span>
                <input
                  type="text"
                  value={editTarget.bannerSubtitle}
                  onChange={(e) =>
                    setEditTarget({ ...editTarget, bannerSubtitle: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-medium block mb-1">Starts (WIB)</span>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(editTarget.startsAt)}
                    onChange={(e) =>
                      setEditTarget({ ...editTarget, startsAt: wibLocalToIso(e.target.value) })
                    }
                    className="w-full h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
                  />
                </label>
                <label className="block">
                  <span className="font-medium block mb-1">Ends (WIB)</span>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(editTarget.endsAt)}
                    onChange={(e) =>
                      setEditTarget({ ...editTarget, endsAt: wibLocalToIso(e.target.value) })
                    }
                    className="w-full h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
                  />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = editTarget;
                  setEditTarget(null);
                  setConfirmTarget({ action: "edit", promo: target });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRules && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmRules(false)}
          title="Save Promo Rules"
          description="Type PROMO-RULES to confirm promotional guardrails update."
          expectedToken="PROMO-RULES"
          diffs={[
            {
              field: "maxDiscountPercent",
              before: `${promoRules.maxDiscountPercent}%`,
              after: `${rulesDraft.maxDiscountPercent}%`,
            },
            {
              field: "maxConcurrentActive",
              before: String(promoRules.maxConcurrentActive),
              after: String(rulesDraft.maxConcurrentActive),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updatePromoRules(rulesDraft, typedToken);
                await refreshFlashSales();
                setToast("Promo rules saved and audited.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Promo rules update failed.");
              }
              return;
            }
            if (!staffUser) return;
            savePromoRules(
              rulesDraft,
              createAuditEntry(
                "products",
                "PROMO_RULES_UPDATED",
                staffUser,
                "promo_rules",
                `${promoRules.maxDiscountPercent}% max`,
                `${rulesDraft.maxDiscountPercent}% max`
              )
            );
            setToast("Promo rules saved.");
          }}
        />
      )}

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`${
            confirmTarget.action === "pause"
              ? "Pause"
              : confirmTarget.action === "resume"
                ? "Resume"
                : confirmTarget.action === "cancel"
                  ? "Cancel"
                  : confirmTarget.action === "create"
                    ? "Schedule"
                    : "Update"
          } Flash Sale · ${confirmTarget.promo.promoSlug}`}
          description="Type exact Promo Slug before mutating Flash Sale schedule."
          expectedToken={confirmTarget.promo.promoSlug}
          risk={confirmTarget.action === "cancel" ? "destructive" : "standard"}
          diffs={[
            { field: "title", before: "—", after: confirmTarget.promo.title },
            { field: "action", before: "—", after: confirmTarget.action },
          ]}
          onConfirm={async (typedToken) => {
            const p = confirmTarget.promo;
            if (liveMode) {
              try {
                if (confirmTarget.action === "cancel") {
                  await opsLiveApi.cancelFlashSale(p.id, typedToken);
                } else if (confirmTarget.action === "pause") {
                  await opsLiveApi.saveFlashSale({ paused: true }, typedToken, p.id);
                } else if (confirmTarget.action === "resume") {
                  await opsLiveApi.saveFlashSale({ paused: false, status: "active" }, typedToken, p.id);
                } else {
                  await opsLiveApi.saveFlashSale(
                    {
                      promoSlug: p.promoSlug,
                      title: p.title,
                      bannerSubtitle: p.bannerSubtitle,
                      bannerUrl: p.bannerUrl ?? DEFAULT_BANNER_WEBP,
                      campaignType: p.campaignType ?? "flash_sale",
                      discountPercent: p.discountType === "percentage" ? p.discountValue : 15,
                      startsAt: p.startsAt,
                      endsAt: p.endsAt,
                      status: p.status ?? "scheduled",
                    },
                    typedToken,
                    confirmTarget.action === "edit" ? p.id : undefined
                  );
                }
                await refreshFlashSales();
                setNewTitle("");
                setNewSlug("");
                setSlugTouched(false);
                setToast(`Flash Sale "${p.promoSlug}" updated.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Flash sale save failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = saveFlashSaleMock({
              promo: p,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            saveFlashSale(res.promo, res.audit);
            setNewTitle("");
            setNewSlug("");
            setSlugTouched(false);
            setToast(`Flash Sale "${res.promo.promoSlug}" updated.`);
          }}
        />
      )}
    </div>
  );
}

// ============================================================================
// 3. INDONESIAN SHIPPING COURIERS (FR-add-07 — shipping courier page.jpeg)
// ============================================================================
type CourierTab = "all" | "active" | "inactive" | "rates";

export function AdminCouriersPage() {
  const {
    liveMode,
    role,
    staffUser,
    couriers,
    saveCourier,
    shippingRules,
    saveShippingRules,
    refreshCouriers,
  } = useOps();

  // v1.7.0 FR-add-13: Technical courier config strictly gated to Admin Manager & Developer (Basic Admin -> 403)
  const canWrite = role === "admin_manager" || role === "developer";
  const [activeTab, setActiveTab] = useState<CourierTab>("all");
  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("all");
  const [trackingFilter, setTrackingFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"priority" | "name" | "cheapest">("priority");
  const [draftCourierFilters, setDraftCourierFilters] = useState<{
    region: string;
    tracking: string;
    sort: "priority" | "name" | "cheapest";
  }>({ region: "all", tracking: "all", sort: "priority" });

  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<ShippingRules>(shippingRules);
  const [confirmRules, setConfirmRules] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRates, setBulkRates] = useState<Record<string, string>>({});
  const [confirmBulk, setConfirmBulk] = useState(false);

  const [connectOpen, setConnectOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newRegion, setNewRegion] = useState<"nationwide" | "java_bali" | "jabodetabek">("nationwide");
  const [newTierName, setNewTierName] = useState("REG");
  const [newTierRate, setNewTierRate] = useState("15000");
  const [newEtaMin, setNewEtaMin] = useState("2");
  const [newEtaMax, setNewEtaMax] = useState("4");

  const [manageTarget, setManageTarget] = useState<OpsCourier | null>(null);
  const [confirmCourier, setConfirmCourier] = useState<{
    kind: "connect" | "manage" | "toggle_tier";
    courier: OpsCourier;
    diffLabel: string;
    beforeVal: string;
    afterVal: string;
    destructive?: boolean;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setRulesDraft(shippingRules);
  }, [shippingRules]);

  const counts = useMemo(
    () => ({
      all: couriers.length,
      active: couriers.filter((c) => c.isActive).length,
      inactive: couriers.filter((c) => !c.isActive).length,
      rates: couriers.reduce((s, c) => s + c.serviceTiers.length, 0),
    }),
    [couriers]
  );

  const kpis = useMemo(() => {
    const activeTiers = couriers
      .filter((c) => c.isActive)
      .flatMap((c) => c.serviceTiers.filter((t) => t.isActive));
    const avgEta =
      activeTiers.length > 0
        ? activeTiers.reduce((s, t) => s + (t.etaMinDays + t.etaMaxDays) / 2, 0) /
          activeTiers.length
        : 0;
    const autoAwbCount = couriers.filter(
      (c) => (c.trackingMode ?? "auto_awb") === "auto_awb"
    ).length;
    return {
      activeCouriers: counts.active,
      activeTiers: activeTiers.length,
      avgEta: avgEta.toFixed(1),
      autoAwbLabel: `${autoAwbCount} / ${couriers.length}`,
    };
  }, [couriers, counts.active]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = couriers.filter((c) => {
      if (activeTab === "active" && !c.isActive) return false;
      if (activeTab === "inactive" && c.isActive) return false;
      if (regionFilter !== "all" && (c.coverageRegion ?? "nationwide") !== regionFilter) {
        return false;
      }
      if (trackingFilter !== "all" && (c.trackingMode ?? "auto_awb") !== trackingFilter) {
        return false;
      }
      if (
        q &&
        !c.courierName.toLowerCase().includes(q) &&
        !c.courierCode.toLowerCase().includes(q) &&
        !c.serviceTiers.some((t) => t.tierName.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
    if (sortBy === "name") {
      return [...list].sort((a, b) => a.courierName.localeCompare(b.courierName));
    }
    if (sortBy === "cheapest") {
      const minRate = (c: OpsCourier) =>
        Math.min(...c.serviceTiers.map((t) => t.baseRateIdr), Number.MAX_SAFE_INTEGER);
      return [...list].sort((a, b) => minRate(a) - minRate(b));
    }
    return [...list].sort((a, b) => (a.priority ?? 10) - (b.priority ?? 10));
  }, [couriers, activeTab, regionFilter, trackingFilter, search, sortBy]);

  const openBulkEditor = () => {
    const map: Record<string, string> = {};
    for (const c of couriers) {
      for (const t of c.serviceTiers) {
        map[t.id] = String(t.baseRateIdr);
      }
    }
    setBulkRates(map);
    setBulkOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Indonesian Shipping Couriers
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Manage shipping providers, service tiers, base rates, and fulfillment rules for nationwide shipping.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          {canWrite && (
            <>
              <Link
                to="/admin/settings"
                data-testid="couriers-settings-link"
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5"
              >
                <Settings2 className="w-4 h-4" aria-hidden="true" />
                Settings
              </Link>
              <button
                type="button"
                data-testid="couriers-rules-btn"
                onClick={() => {
                  setRulesDraft(shippingRules);
                  setRulesOpen(true);
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings2 className="w-4 h-4" aria-hidden="true" />
                Shipping Rules
              </button>
              <button
                type="button"
                data-testid="couriers-bulk-rates-btn"
                onClick={openBulkEditor}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Update Rates
              </button>
              <button
                type="button"
                data-testid="couriers-connect-btn"
                onClick={() => {
                  setErrorMsg(null);
                  setConnectOpen(true);
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Connect Courier
              </button>
            </>
          )}
        </div>
      </div>

      {!canWrite && (
        <StatusBadge tone="info">
          Read-only view for Basic Admin — technical courier tier edits &amp; connections require Admin Manager or Developer.
        </StatusBadge>
      )}

      {/* Logistics Config Strip (redesign_courier_page_1.jpeg) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-[12.5px]">
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Ship-From Warehouse</p>
          <p className="font-semibold text-[var(--text-primary)]">Jakarta Warehouse</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Default Shoe Box</p>
          <p className="font-semibold font-mono-num text-[var(--text-primary)]">1.2 kg · 32x22x12 cm</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Pricing Mode</p>
          <p className="font-semibold text-[var(--status-success-ink)]">DB-Editable Live Rates</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Free Shipping Rule</p>
          <p className="font-semibold font-mono-num text-[var(--text-primary)]">
            Orders ≥ {formatIdr(shippingRules.freeShippingThresholdIdr)}
          </p>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[var(--status-success-ink)]" aria-hidden="true" />
            Active Couriers
          </p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {kpis.activeCouriers} Providers
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Configured for checkout</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Available Tiers</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {kpis.activeTiers} Services
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Regular, Next Day, Express</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Avg. Shipping Time</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {kpis.avgEta} Days
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Mean ETA across active tiers</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1">
          <p className="text-[12px] font-semibold text-[var(--text-secondary)]">Auto-AWB Ready</p>
          <p className="text-[28px] font-bold font-mono-num tracking-[-0.02em]">
            {kpis.autoAwbLabel}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Auto-generated tracking</p>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Tabs + Filters */}
      <div className="space-y-4">
        <div
          role="tablist"
          aria-label="Courier provider tabs"
          className="flex flex-wrap gap-5 border-b border-[var(--border-subtle)]"
        >
          {(
            [
              { id: "all", label: `All Providers (${counts.all})` },
              { id: "active", label: `Active (${counts.active})` },
              { id: "inactive", label: `Inactive (${counts.inactive})` },
              { id: "rates", label: "Service Rates" },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`couriers-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer font-mono-num whitespace-nowrap ${
                  isActive
                    ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-[360px]">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search couriers"
              placeholder="Search courier name, code, or tier..."
              className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
            />
          </div>
          <FilterPopover
            label="Filters"
            testId="couriers-filter-btn"
            activeCount={(regionFilter !== "all" ? 1 : 0) + (trackingFilter !== "all" ? 1 : 0) + (sortBy !== "priority" ? 1 : 0)}
            hasDraftChanges={
              draftCourierFilters.region !== regionFilter ||
              draftCourierFilters.tracking !== trackingFilter ||
              draftCourierFilters.sort !== sortBy
            }
            onOpen={() =>
              setDraftCourierFilters({ region: regionFilter, tracking: trackingFilter, sort: sortBy })
            }
            onApply={() => {
              setRegionFilter(draftCourierFilters.region);
              setTrackingFilter(draftCourierFilters.tracking);
              setSortBy(draftCourierFilters.sort);
            }}
            onReset={() => {
              setDraftCourierFilters({ region: "all", tracking: "all", sort: "priority" });
              setRegionFilter("all");
              setTrackingFilter("all");
              setSortBy("priority");
            }}
          >
            <label className="block">
              <span className="font-medium block mb-1">Coverage Region</span>
              <select
                aria-label="Filter by region"
                value={draftCourierFilters.region}
                onChange={(e) => setDraftCourierFilters((d) => ({ ...d, region: e.target.value }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Regions</option>
                <option value="nationwide">Nationwide</option>
                <option value="java_bali">Java &amp; Bali</option>
                <option value="jabodetabek">Jabodetabek</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Tracking Mode</span>
              <select
                aria-label="Filter by tracking mode"
                value={draftCourierFilters.tracking}
                onChange={(e) => setDraftCourierFilters((d) => ({ ...d, tracking: e.target.value }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="all">All Modes</option>
                <option value="auto_awb">Auto-AWB</option>
                <option value="manual_awb">Manual AWB</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium block mb-1">Sort By</span>
              <select
                aria-label="Sort couriers"
                value={draftCourierFilters.sort}
                onChange={(e) => setDraftCourierFilters((d) => ({ ...d, sort: e.target.value as typeof sortBy }))}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="priority">Priority</option>
                <option value="name">Name</option>
                <option value="cheapest">Lowest Rate</option>
              </select>
            </label>
          </FilterPopover>
        </div>
      </div>

      {/* Service Rates Comparison Table vs 2x2 Provider Grid */}
      {activeTab === "rates" ? (
        <div
          tabIndex={0}
          role="region"
          aria-label="Courier service rates comparison"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto"
        >
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-4 font-semibold">Provider</th>
                <th className="py-3 px-4 font-semibold">Service Tier</th>
                <th className="py-3 px-4 font-semibold">Region</th>
                <th className="py-3 px-4 font-semibold">ETA</th>
                <th className="py-3 px-4 font-semibold">Base Rate</th>
                <th className="py-3 px-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.flatMap((c) =>
                c.serviceTiers.map((t) => (
                  <tr key={t.id} className="h-[52px]">
                    <td className="px-4 font-semibold whitespace-nowrap">
                      {c.courierName} ({c.courierCode})
                    </td>
                    <td className="px-4 whitespace-nowrap">{t.tierName}</td>
                    <td className="px-4 whitespace-nowrap">
                      {formatRegionLabel(c.coverageRegion)}
                    </td>
                    <td className="px-4 font-mono-num whitespace-nowrap">
                      {t.etaMinDays}–{t.etaMaxDays}d
                    </td>
                    <td className="px-4 font-mono-num font-bold whitespace-nowrap">
                      {formatIdr(t.baseRateIdr)}
                    </td>
                    <td className="px-4 whitespace-nowrap">
                      <StatusBadge tone={c.isActive && t.isActive ? "success" : "neutral"}>
                        {c.isActive && t.isActive ? "Active" : "Disabled"}
                      </StatusBadge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.length === 0 ? (
            <p className="md:col-span-2 p-8 text-center text-[13px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
              No couriers match your filters.
            </p>
          ) : (
            filtered.map((c) => {
              const badge = courierBrandStyle(c.courierCode);
              return (
                <article
                  key={c.id}
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          aria-hidden="true"
                          className="w-9 h-9 rounded-[var(--radius-sm)] font-bold text-[11px] inline-flex items-center justify-center shrink-0 border border-[var(--border-subtle)]"
                          style={{ backgroundColor: badge.bg, color: badge.fg }}
                        >
                          {badge.abbr}
                        </span>
                        <h2 className="text-[16px] font-bold truncate">
                          {c.courierName} ({c.courierCode})
                        </h2>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusBadge tone={c.isActive ? "success" : "neutral"}>
                          {c.isActive ? "Active" : "Inactive"}
                        </StatusBadge>
                        <StatusBadge tone="info">API Connected</StatusBadge>
                      </div>
                    </div>

                    <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
                      {c.serviceTiers.map((t) => (
                        <div
                          key={t.id}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[var(--text-primary)]">
                              • {t.tierName} · ETA {t.etaMinDays}–{t.etaMaxDays}d
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono-num font-bold text-[var(--text-primary)]">
                              {formatIdr(t.baseRateIdr)}
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={t.isActive}
                              aria-label={`Toggle ${c.courierName} ${t.tierName} tier`}
                              disabled={!canWrite}
                              onClick={() => {
                                const nextActive = !t.isActive;
                                setConfirmCourier({
                                  kind: "toggle_tier",
                                  courier: {
                                    ...c,
                                    serviceTiers: c.serviceTiers.map((row) =>
                                      row.id === t.id ? { ...row, isActive: nextActive } : row
                                    ),
                                  },
                                  diffLabel: `${t.tierName}.isActive`,
                                  beforeVal: String(t.isActive),
                                  afterVal: String(nextActive),
                                  destructive: !nextActive,
                                });
                              }}
                              className={`relative w-10 h-6 rounded-full transition-colors ${
                                t.isActive
                                  ? "bg-[var(--brand-primary-aa)]"
                                  : "bg-[var(--border-strong)]"
                              } ${canWrite ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}
                            >
                              <span
                                className={`block w-4 h-4 rounded-full bg-white transition-transform mx-1 ${
                                  t.isActive ? "translate-x-4" : "translate-x-0"
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="text-[var(--text-muted)]">
                      {(c.trackingMode ?? "auto_awb") === "auto_awb"
                        ? "Auto-AWB active"
                        : "Manual AWB"}{" "}
                      · {c.notes ?? formatRegionLabel(c.coverageRegion)}
                    </span>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setManageTarget(c)}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] cursor-pointer"
                      >
                        Manage Tiers
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Customer Checkout Preview Panel (redesign_courier_page_1.jpeg) */}
      {activeTab !== "rates" && (
        <section
          aria-label="Customer Checkout Preview"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
        >
          <div>
            <h2 className="text-[15px] font-bold">Customer Checkout Preview</h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Live active courier tiers buyers see at checkout (1 pair shoe box · 1.2 kg).
            </p>
          </div>
          {(() => {
            const activeOptions = couriers
              .filter((c) => c.isActive)
              .flatMap((c) =>
                c.serviceTiers
                  .filter((t) => t.isActive)
                  .map((t) => ({
                    key: `${c.id}-${t.id}`,
                    courierName: c.courierName,
                    courierCode: c.courierCode,
                    tierName: t.tierName,
                    etaLabel: `${t.etaMinDays}–${t.etaMaxDays} days`,
                    etaMinDays: t.etaMinDays,
                    baseRateIdr: t.baseRateIdr,
                  }))
              )
              .sort((a, b) => a.baseRateIdr - b.baseRateIdr);
            const minRate = activeOptions[0]?.baseRateIdr ?? -1;
            const minEta = activeOptions.reduce((m, o) => Math.min(m, o.etaMinDays), 99);
            if (activeOptions.length === 0) {
              return <p className="text-[12.5px] text-[var(--text-muted)]">No active shipping tiers enabled.</p>;
            }
            return (
              <div className="divide-y divide-[var(--border-subtle)]">
                {activeOptions.slice(0, 6).map((o) => (
                  <div key={o.key} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {o.courierName} {o.tierName}
                      </span>
                      <span className="text-[var(--text-muted)] font-mono-num text-[12px]">
                        · {o.etaLabel} · {formatIdr(o.baseRateIdr)}
                      </span>
                      {o.baseRateIdr === minRate && <StatusBadge tone="success">Cheapest</StatusBadge>}
                      {o.etaMinDays === minEta && <StatusBadge tone="info">Fastest</StatusBadge>}
                    </div>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">{o.courierCode}</span>
                  </div>
                ))}
              </div>
            );
          })()}
        </section>
      )}

      {/* Shipping Rules Modal */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Shipping Rules"
            data-testid="couriers-rules-modal"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Shipping Rules</h2>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                aria-label="Close shipping rules"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Default Coverage Region</span>
                <select
                  disabled={!canWrite}
                  value={rulesDraft.defaultRegion}
                  onChange={(e) =>
                    setRulesDraft((d) => ({
                      ...d,
                      defaultRegion: e.target.value as ShippingRules["defaultRegion"],
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="nationwide">Nationwide</option>
                  <option value="java_bali">Java &amp; Bali</option>
                  <option value="jabodetabek">Jabodetabek</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Free Shipping Threshold (IDR)</span>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  disabled={!canWrite}
                  value={rulesDraft.freeShippingThresholdIdr}
                  onChange={(e) =>
                    setRulesDraft((d) => ({
                      ...d,
                      freeShippingThresholdIdr: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Insurance Required Above (IDR)</span>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  disabled={!canWrite}
                  value={rulesDraft.insuranceRequiredAboveIdr}
                  onChange={(e) =>
                    setRulesDraft((d) => ({
                      ...d,
                      insuranceRequiredAboveIdr: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canWrite}
                  checked={rulesDraft.autoAwbEnabled}
                  onChange={(e) =>
                    setRulesDraft((d) => ({ ...d, autoAwbEnabled: e.target.checked }))
                  }
                  className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                />
                Enable Auto-AWB generation
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Close
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setRulesOpen(false);
                    setConfirmRules(true);
                  }}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Save Rules
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Update Rates Modal */}
      {bulkOpen && canWrite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Update Courier Service Rates"
            data-testid="couriers-bulk-modal"
            className="w-full max-w-[520px] max-h-[85vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Bulk Update Rates (Integer IDR)</h2>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                aria-label="Close bulk rates modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              {couriers.flatMap((c) =>
                c.serviceTiers.map((t) => (
                  <label key={t.id} className="flex items-center justify-between gap-3">
                    <span className="font-medium truncate">
                      {c.courierName} · {t.tierName}
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={bulkRates[t.id] ?? String(t.baseRateIdr)}
                      onChange={(e) =>
                        setBulkRates((prev) => ({ ...prev, [t.id]: e.target.value }))
                      }
                      className="w-36 h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-right"
                    />
                  </label>
                ))
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const updates = Object.entries(bulkRates).map(([tierId, val]) => ({
                    tierId,
                    baseRateIdr: Number(val),
                  }));
                  const check = validateBulkRateUpdates(updates);
                  if (!check.ok) {
                    setErrorMsg(check.error);
                    return;
                  }
                  setErrorMsg(null);
                  setBulkOpen(false);
                  setConfirmBulk(true);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Connect Courier Modal */}
      {connectOpen && canWrite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Connect Courier"
            data-testid="couriers-connect-modal"
            className="w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Connect Courier Provider</h2>
              <button
                type="button"
                onClick={() => setConnectOpen(false)}
                aria-label="Close connect courier modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Courier Code</span>
                <input
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                  placeholder="e.g., PAXEL"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Courier Name</span>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Paxel Same Day"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Coverage Region</span>
                <select
                  value={newRegion}
                  onChange={(e) => setNewRegion(e.target.value as typeof newRegion)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="nationwide">Nationwide</option>
                  <option value="java_bali">Java &amp; Bali</option>
                  <option value="jabodetabek">Jabodetabek</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Default Tier Name</span>
                <input
                  type="text"
                  value={newTierName}
                  onChange={(e) => setNewTierName(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Base Rate (Integer IDR)</span>
                <input
                  type="number"
                  min={0}
                  value={newTierRate}
                  onChange={(e) => setNewTierRate(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="font-medium block mb-1">ETA Min (d)</span>
                  <input
                    type="number"
                    min={1}
                    value={newEtaMin}
                    onChange={(e) => setNewEtaMin(e.target.value)}
                    className="w-full h-10 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                  />
                </label>
                <label className="block">
                  <span className="font-medium block mb-1">ETA Max (d)</span>
                  <input
                    type="number"
                    min={1}
                    value={newEtaMax}
                    onChange={(e) => setNewEtaMax(e.target.value)}
                    className="w-full h-10 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                  />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConnectOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const code = newCode.trim().toUpperCase();
                  const rate = Number(newTierRate);
                  if (!/^[A-Z0-9_-]{2,16}$/.test(code) || newName.trim().length < 2) {
                    setErrorMsg("Enter a valid courier code and name.");
                    return;
                  }
                  if (!Number.isInteger(rate) || rate < 0) {
                    setErrorMsg("Base rate must be a non-negative integer IDR.");
                    return;
                  }
                  setErrorMsg(null);
                  setConnectOpen(false);
                  setConfirmCourier({
                    kind: "connect",
                    courier: {
                      id: `crr_${generateNonSequentialId(18)}`,
                      courierCode: code,
                      courierName: newName.trim(),
                      isActive: true,
                      coverageRegion: newRegion,
                      trackingMode: "auto_awb",
                      priority: couriers.length + 1,
                      notes: "Newly connected provider",
                      serviceTiers: [
                        {
                          id: `ctr_${generateNonSequentialId(18)}`,
                          tierName: newTierName.trim() || "REG",
                          pricingMode: "flat_idr",
                          baseRateIdr: rate,
                          etaMinDays: Math.max(1, Number(newEtaMin) || 1),
                          etaMaxDays: Math.max(Number(newEtaMin) || 1, Number(newEtaMax) || 2),
                          isActive: true,
                        },
                      ],
                    },
                    diffLabel: "provider",
                    beforeVal: "—",
                    afterVal: `${newName.trim()} (${code})`,
                  });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manage Tiers Modal */}
      {manageTarget && canWrite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Manage ${manageTarget.courierName} tiers`}
            className="w-full max-w-[520px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">
                Manage Tiers · {manageTarget.courierName}
              </h2>
              <button
                type="button"
                onClick={() => setManageTarget(null)}
                aria-label="Close manage tiers modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              {manageTarget.serviceTiers.map((t, idx) => (
                <div
                  key={t.id}
                  className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                >
                  <input
                    aria-label="Tier name"
                    value={t.tierName}
                    onChange={(e) =>
                      setManageTarget({
                        ...manageTarget,
                        serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                          i === idx ? { ...row, tierName: e.target.value } : row
                        ),
                      })
                    }
                    className="col-span-5 h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)]"
                  />
                  <input
                    aria-label="Base rate IDR"
                    type="number"
                    min={0}
                    step={500}
                    value={t.baseRateIdr}
                    onChange={(e) =>
                      setManageTarget({
                        ...manageTarget,
                        serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                          i === idx
                            ? { ...row, baseRateIdr: Math.max(0, Math.round(Number(e.target.value) || 0)) }
                            : row
                        ),
                      })
                    }
                    className="col-span-4 h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num"
                  />
                  <label className="col-span-3 inline-flex items-center justify-end gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={t.isActive}
                      onChange={(e) =>
                        setManageTarget({
                          ...manageTarget,
                          serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                            i === idx ? { ...row, isActive: e.target.checked } : row
                          ),
                        })
                      }
                      className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                    />
                    Active
                  </label>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManageTarget(null)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = manageTarget;
                  setManageTarget(null);
                  setConfirmCourier({
                    kind: "manage",
                    courier: target,
                    diffLabel: "serviceTiers",
                    beforeVal: "previous tier rates",
                    afterVal: `${target.serviceTiers.length} tier(s) updated`,
                  });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRules && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmRules(false)}
          title="Save Shipping Rules"
          description="Type SHIPPING-RULES to confirm fulfillment rules update."
          expectedToken="SHIPPING-RULES"
          diffs={[
            {
              field: "defaultRegion",
              before: shippingRules.defaultRegion,
              after: rulesDraft.defaultRegion,
            },
            {
              field: "freeShippingThresholdIdr",
              before: formatIdr(shippingRules.freeShippingThresholdIdr),
              after: formatIdr(rulesDraft.freeShippingThresholdIdr),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updateShippingRules(rulesDraft, typedToken);
                await refreshCouriers();
                setToast("Shipping rules saved and audited.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Shipping rules update failed.");
              }
              return;
            }
            if (!staffUser) return;
            saveShippingRules(
              rulesDraft,
              createAuditEntry(
                "orders",
                "SHIPPING_RULES_UPDATED",
                staffUser,
                "shipping_rules",
                shippingRules.defaultRegion,
                rulesDraft.defaultRegion
              )
            );
            setToast("Shipping rules saved.");
          }}
        />
      )}

      {confirmBulk && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmBulk(false)}
          title="Confirm Bulk Rate Update"
          description="Type BULK-RATES to apply updated integer IDR base rates."
          expectedToken="BULK-RATES"
          diffs={[
            {
              field: "tiersUpdated",
              before: "—",
              after: `${Object.keys(bulkRates).length} service tier(s)`,
            },
          ]}
          onConfirm={async (typedToken) => {
            const updates = Object.entries(bulkRates).map(([tierId, val]) => ({
              tierId,
              baseRateIdr: Number(val),
            }));
            if (liveMode) {
              try {
                await opsLiveApi.bulkUpdateCourierRates(updates, typedToken);
                await refreshCouriers();
                setToast("Bulk courier rates updated.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Bulk rate update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const rateMap = new Map(updates.map((u) => [u.tierId, u.baseRateIdr]));
            for (const c of couriers) {
              const nextTiers = c.serviceTiers.map((t) =>
                rateMap.has(t.id) ? { ...t, baseRateIdr: rateMap.get(t.id)! } : t
              );
              saveCourier(
                { ...c, serviceTiers: nextTiers },
                createAuditEntry(
                  "orders",
                  "COURIER_RATES_BULK_UPDATED",
                  staffUser,
                  c.courierCode,
                  "previous rates",
                  "bulk IDR rates saved"
                )
              );
            }
            setToast("Bulk courier rates updated.");
          }}
        />
      )}

      {confirmCourier && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmCourier(null)}
          title={`${confirmCourier.kind === "connect" ? "Connect" : "Update"} Courier · ${confirmCourier.courier.courierCode}`}
          description="Type exact Courier Code to confirm shipping provider mutation."
          expectedToken={confirmCourier.courier.courierCode}
          risk={confirmCourier.destructive ? "destructive" : "standard"}
          diffs={[
            {
              field: confirmCourier.diffLabel,
              before: confirmCourier.beforeVal,
              after: confirmCourier.afterVal,
            },
          ]}
          onConfirm={async (typedToken) => {
            const c = confirmCourier.courier;
            if (liveMode) {
              try {
                if (confirmCourier.kind === "connect") {
                  await opsLiveApi.createCourier(
                    {
                      courierCode: c.courierCode,
                      courierName: c.courierName,
                      isActive: c.isActive,
                      coverageRegion: c.coverageRegion ?? "nationwide",
                      trackingMode: c.trackingMode ?? "auto_awb",
                      priority: c.priority ?? 10,
                      notes: c.notes ?? null,
                      serviceTiers: c.serviceTiers,
                    },
                    typedToken
                  );
                } else {
                  await opsLiveApi.updateCourier(
                    c.id,
                    {
                      courierName: c.courierName,
                      isActive: c.isActive,
                      serviceTiers: c.serviceTiers,
                    },
                    typedToken
                  );
                }
                await refreshCouriers();
                setNewCode("");
                setNewName("");
                setToast(`Courier ${c.courierCode} updated.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Courier mutation failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = saveCourierMock({
              courier: c,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (res.ok) {
              saveCourier({ ...c, ...res.courier }, res.audit);
              setNewCode("");
              setNewName("");
              setToast(`Courier ${c.courierCode} updated.`);
            } else {
              setErrorMsg(res.error);
            }
          }}
        />
      )}
    </div>
  );
}
