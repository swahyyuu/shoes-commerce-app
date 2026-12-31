import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Plus,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  buildCouponTermsSummaryList,
  COUPON_CUSTOMER_NOTE_MAX_LENGTH,
} from "@aus/shared/contracts/checkout";
import type { DiscountType } from "@aus/shared/contracts/common";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { CourierLogo } from "@common/components/CourierLogo";
import { useOps } from "../context/OpsContext";
import type {
  CouponSettings,
  OpsCoupon,
} from "../data/mockData";
import {
  createAuditEntry,
  saveCouponMock,
} from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { ExportFormatMenu, type ExportFormat } from "../components/ExportFormatMenu";
import { buildCsv, downloadCsvFile } from "../utils/csv";
import {
  buildPrintableHtmlReport,
  buildSimplePdfBlob,
  downloadBlobFile,
} from "../utils/reportExport";
import {
  countLiveCheckoutCouriers,
  formatShoeBoxLabel,
  formatShippingProviderLabel,
  getCouponStatus,
  getCourierLifecycleMeta,
  getCourierLifecycleStatus,
  getWibDaysLeft,
  hasUnpublishedCourierChanges,
  applyStagedCourierChanges,
} from "../utils/opsHelpers";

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

type CouponConditionType =
  | "min_buy"
  | "min_qty"
  | "specific_product"
  | "specific_category"
  | "first_order"
  | "max_per_customer"
  | "usage_limit";

const COUPON_CONDITION_META: ReadonlyArray<{
  type: CouponConditionType;
  label: string;
}> = [
  { type: "min_buy", label: "Minimum Purchase Amount (IDR)" },
  { type: "min_qty", label: "Minimum Number of Items (qty)" },
  { type: "specific_product", label: "Specific Product(s)" },
  { type: "specific_category", label: "Specific Category / Categories" },
  { type: "first_order", label: "First-Time Buyer / New Customer Only" },
  { type: "max_per_customer", label: "Max Redemptions Per Customer" },
  { type: "usage_limit", label: "Total Campaign Redemption Cap" },
];

interface CouponConditionRow {
  rowId: string;
  type: CouponConditionType;
}

interface CouponFormState {
  id?: string;
  code: string;
  termsSummary: string;
  discountType: DiscountType;
  discountValue: string;
  maxDiscountIdr: string;
  conditions: CouponConditionRow[];
  minOrderIdr: string;
  minQty: string;
  applicableProductIds: string[];
  applicableCategories: string[];
  firstOrderOnly: boolean;
  perUserLimit: string;
  globalUsageLimit: string;
  customerNote: string;
  customRules: string;
  startsAtLocal: string;
  expiresAtLocal: string;
  isDraft: boolean;
}

function makeCondRowId(type: CouponConditionType): string {
  return `cond_${type}_${Math.random().toString(36).slice(2, 7)}`;
}

function emptyCouponForm(defaults: CouponSettings): CouponFormState {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
  const initialConditions: CouponConditionRow[] = [];
  if (defaults.defaultMinOrderIdr > 0) {
    initialConditions.push({ rowId: makeCondRowId("min_buy"), type: "min_buy" });
  }
  return {
    code: "",
    termsSummary: "",
    discountType: "percentage",
    discountValue: "10",
    maxDiscountIdr: "150000",
    conditions: initialConditions,
    minOrderIdr: String(defaults.defaultMinOrderIdr > 0 ? defaults.defaultMinOrderIdr : 500000),
    minQty: "2",
    applicableProductIds: [],
    applicableCategories: [],
    firstOrderOnly: false,
    perUserLimit: String(defaults.defaultPerUserLimit || 1),
    globalUsageLimit: "500",
    customerNote: "",
    customRules: "",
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
    products,
    catalogAttributes,
    coupons,
    saveCoupon,
    couponSettings,
    refreshCoupons,
    appendAudit,
  } = useOps();

  const categoryOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "category" && a.isActive),
    [catalogAttributes]
  );

  // v1.8.0 FR-180-12: Mutations & Generate Report strictly gated to Admin Manager & Developer (Basic Admin -> 403)
  const canWrite = role === "admin_manager" || role === "developer";
  const [activeTab, setActiveTab] = useState<CouponTab>("all");
  const [search, setSearch] = useState("");
  const [typeFilters, setTypeFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [conditionFilters, setConditionFilters] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<"newest" | "expiring" | "most_used">("newest");
  const [draftCouponFilters, setDraftCouponFilters] = useState<{
    types: string[];
    statuses: string[];
    conditions: string[];
    sort: "newest" | "expiring" | "most_used";
  }>({ types: [], statuses: [], conditions: [], sort: "newest" });
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [selectedCouponId, setSelectedCouponId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const couponModalTitleId = useId();
  const createBtnRef = useRef<HTMLButtonElement | null>(null);
  const [productSearch, setProductSearch] = useState("");
  const [form, setForm] = useState<CouponFormState>(() => emptyCouponForm(couponSettings));
  const [pendingCoupon, setPendingCoupon] = useState<{
    mode: "create" | "edit" | "toggle_draft" | "deactivate";
    coupon: OpsCoupon;
    beforeSummary: string;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeCatalogProducts = useMemo(
    () => products.filter((p) => !p.deletedAt),
    [products]
  );

  const filteredPickerProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return activeCatalogProducts.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.skuBaseCode.toLowerCase().includes(q)
    );
  }, [activeCatalogProducts, productSearch]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, search, typeFilters, statusFilters, conditionFilters, sortBy, rowsPerPage]);

  useEffect(() => {
    if (!openMenuId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openMenuId]);

  useEffect(() => {
    if (!formOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (document.querySelector('[data-portal-popover-ignore="true"]')) return;
        e.stopPropagation();
        setFormOpen(false);
        createBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [formOpen]);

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
      if (typeFilters.length > 0 && !typeFilters.includes(c.discountType)) return false;
      if (statusFilters.length > 0 && !statusFilters.includes(c.derivedStatus)) return false;
      if (conditionFilters.length > 0) {
        const matchesCond = conditionFilters.some((cond) => {
          if (cond === "min_buy") return Math.max(Number(c.minBuyIdr ?? 0), Number(c.minOrderIdr ?? 0)) > 0;
          if (cond === "min_qty") return Number(c.minQty ?? 0) > 0;
          if (cond === "specific_product") return (c.applicableProductIds?.length ?? 0) > 0;
          if (cond === "specific_category") return (c.applicableCategories?.length ?? 0) > 0;
          if (cond === "first_order") return Boolean(c.firstOrderOnly ?? c.termsJson?.firstOrderOnly);
          return false;
        });
        if (!matchesCond) return false;
      }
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
  }, [enriched, activeTab, typeFilters, statusFilters, conditionFilters, search, sortBy]);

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

  const handleGenerateReport = async (format: ExportFormat) => {
    setErrorMsg(null);
    if (!canWrite) return;
    if (liveMode) {
      try {
        const { blob, filename } = await opsLiveApi.exportCouponsReportBinary(format);
        downloadBlobFile(filename, blob);
        setToast(`Generated coupon report (${filename}).`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Coupon report generation failed.");
      }
      return;
    }
    const headers = [
      "code",
      "termsSummary",
      "discountType",
      "discountValue",
      "minBuyIdr",
      "productScope",
      "globalUsedCount",
      "globalUsageLimit",
      "discountGivenIdr",
      "status",
      "expiresAtWib",
    ];
    const rows = filtered.map((c) => [
      c.code,
      c.termsSummary,
      c.discountType,
      c.discountValue,
      c.minBuyIdr ?? c.minOrderIdr,
      (c.applicableProductIds?.length ?? 0) > 0
        ? `${c.applicableProductIds!.length} specific product(s)`
        : "All eligible non-flash products",
      c.globalUsedCount,
      c.globalUsageLimit,
      c.estimatedDiscountGiven,
      c.derivedStatus,
      formatDateWib(c.expiresAt, false),
    ]);
    const filename = `aus-coupons-report.${format}`;
    if (format === "csv") {
      downloadCsvFile(filename, buildCsv(headers, rows));
    } else if (format === "html") {
      const html = buildPrintableHtmlReport({
        title: "Alpha Operations — Discount Coupons Report",
        subtitle: "Promotional rules, redemption quotas & discount spend (zero customer PII)",
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Coupons", value: filtered.length },
          { label: "Active", value: counts.active },
          { label: "Discount Given", value: formatIdr(kpis.totalDiscountGiven) },
          { label: "Customer PII", value: "Excluded" },
        ],
        headers,
        rows,
        footerNote: "Non-stackable with Flash Sale items. Zero raw customer PII included.",
      });
      downloadBlobFile(filename, new Blob([html], { type: "text/html;charset=utf-8" }));
    } else {
      const lines = [
        `Promotional rules & redemption summary · Generated ${formatDateWib(new Date(), true)}`,
        headers.join(" | "),
        ...rows.slice(0, 35).map((r) => r.map((v) => String(v ?? "")).join(" | ").slice(0, 120)),
      ];
      downloadBlobFile(filename, buildSimplePdfBlob("Alpha Operations — Discount Coupons Report", lines));
    }
    if (staffUser) {
      appendAudit(
        createAuditEntry(
          "governance",
          "COUPONS_REPORT_EXPORTED",
          staffUser,
          `REPORT:${format.toUpperCase()} (${filtered.length})`,
          "—",
          `Generated ${filename} (zero PII)`
        )
      );
    }
    setToast(`Generated ${filename} (${filtered.length} coupons, zero PII).`);
  };

  const openCreateModal = () => {
    setErrorMsg(null);
    setProductSearch("");
    setForm(emptyCouponForm(couponSettings));
    setFormOpen(true);
  };

  const openEditModal = (c: OpsCoupon) => {
    setErrorMsg(null);
    setProductSearch("");
    setOpenMenuId(null);
    const minBuyVal = Math.max(Number(c.minBuyIdr ?? 0), Number(c.minOrderIdr ?? 0));
    const prodIds = Array.isArray(c.applicableProductIds) ? c.applicableProductIds : [];
    const cats = Array.isArray(c.applicableCategories) ? c.applicableCategories : [];
    const minQtyVal = c.minQty ?? null;
    const perCustVal = c.maxUsesPerCustomer ?? c.perUserLimit;
    const capVal = c.usageLimit ?? c.globalUsageLimit;
    const activeFirstOrder = Boolean(c.firstOrderOnly ?? c.termsJson?.firstOrderOnly);
    const hydratedConditions: CouponConditionRow[] = [];
    if (minBuyVal > 0) hydratedConditions.push({ rowId: makeCondRowId("min_buy"), type: "min_buy" });
    if (minQtyVal !== null && minQtyVal >= 1) hydratedConditions.push({ rowId: makeCondRowId("min_qty"), type: "min_qty" });
    if (prodIds.length > 0) hydratedConditions.push({ rowId: makeCondRowId("specific_product"), type: "specific_product" });
    if (cats.length > 0) hydratedConditions.push({ rowId: makeCondRowId("specific_category"), type: "specific_category" });
    if (activeFirstOrder) hydratedConditions.push({ rowId: makeCondRowId("first_order"), type: "first_order" });
    if (perCustVal >= 1 && perCustVal < 1000) hydratedConditions.push({ rowId: makeCondRowId("max_per_customer"), type: "max_per_customer" });
    if (capVal >= 1 && capVal < 100000) hydratedConditions.push({ rowId: makeCondRowId("usage_limit"), type: "usage_limit" });
    setForm({
      id: c.id,
      code: c.code,
      termsSummary: c.termsSummary,
      discountType: c.discountType,
      discountValue: String(c.discountValue),
      maxDiscountIdr: c.maxDiscountIdr !== null && c.maxDiscountIdr !== undefined ? String(c.maxDiscountIdr) : "",
      conditions: hydratedConditions,
      minOrderIdr: String(minBuyVal > 0 ? minBuyVal : 500000),
      minQty: String(minQtyVal ?? 2),
      applicableProductIds: prodIds,
      applicableCategories: cats,
      firstOrderOnly: activeFirstOrder,
      perUserLimit: String(perCustVal >= 1 && perCustVal < 1000 ? perCustVal : 1),
      globalUsageLimit: String(capVal >= 1 && capVal < 100000 ? capVal : 500),
      customerNote: c.customerNote ?? "",
      customRules: typeof c.termsJson?.customRules === "string" ? c.termsJson.customRules : "",
      startsAtLocal: toDatetimeLocalValue(c.startsAt),
      expiresAtLocal: toDatetimeLocalValue(c.expiresAt),
      isDraft: Boolean(c.isDraft || !c.isActive),
    });
    setFormOpen(true);
  };

  const hasCond = (type: CouponConditionType) => form.conditions.some((r) => r.type === type);

  const addConditionRow = () => {
    const used = new Set(form.conditions.map((r) => r.type));
    const nextMeta = COUPON_CONDITION_META.find((m) => !used.has(m.type));
    if (!nextMeta) return;
    setForm((f) => ({
      ...f,
      conditions: [...f.conditions, { rowId: makeCondRowId(nextMeta.type), type: nextMeta.type }],
      firstOrderOnly: nextMeta.type === "first_order" ? true : f.firstOrderOnly,
    }));
  };

  const changeConditionType = (rowId: string, nextType: CouponConditionType) => {
    setForm((f) => {
      const old = f.conditions.find((r) => r.rowId === rowId);
      if (!old || old.type === nextType) return f;
      return {
        ...f,
        conditions: f.conditions.map((r) => (r.rowId === rowId ? { ...r, type: nextType } : r)),
        firstOrderOnly:
          nextType === "first_order" ? true : old.type === "first_order" ? false : f.firstOrderOnly,
        applicableProductIds: old.type === "specific_product" ? [] : f.applicableProductIds,
        applicableCategories: old.type === "specific_category" ? [] : f.applicableCategories,
      };
    });
  };

  const removeConditionRow = (rowId: string) => {
    setForm((f) => {
      const removed = f.conditions.find((r) => r.rowId === rowId);
      if (!removed) return f;
      return {
        ...f,
        conditions: f.conditions.filter((r) => r.rowId !== rowId),
        minOrderIdr: removed.type === "min_buy" ? "0" : f.minOrderIdr,
        minQty: removed.type === "min_qty" ? "2" : f.minQty,
        applicableProductIds: removed.type === "specific_product" ? [] : f.applicableProductIds,
        applicableCategories: removed.type === "specific_category" ? [] : f.applicableCategories,
        firstOrderOnly: removed.type === "first_order" ? false : f.firstOrderOnly,
      };
    });
  };

  const submitCouponForm = () => {
    const code = form.code.trim().toUpperCase();
    const discountValue = Number(form.discountValue);
    const enableMinBuy = hasCond("min_buy");
    const enableMinQty = hasCond("min_qty");
    const enableProducts = hasCond("specific_product");
    const enableCategories = hasCond("specific_category");
    const firstOrderOnly = hasCond("first_order");
    const enablePerCustomer = hasCond("max_per_customer");
    const enableGlobalCap = hasCond("usage_limit");

    const minOrderIdr = enableMinBuy ? Number(form.minOrderIdr || "0") : 0;
    const minQty = enableMinQty ? Number(form.minQty || "0") : null;
    const applicableProductIds = enableProducts ? form.applicableProductIds : [];
    const applicableCategories = enableCategories ? form.applicableCategories : [];
    const globalUsageLimit = enableGlobalCap ? Number(form.globalUsageLimit) : 100000;
    const perUserLimit = enablePerCustomer ? Number(form.perUserLimit || "1") : 1000;
    const customerNote = form.customerNote.trim().slice(0, COUPON_CUSTOMER_NOTE_MAX_LENGTH);
    const maxDiscountIdr = form.maxDiscountIdr.trim() ? Number(form.maxDiscountIdr) : null;
    const startsAt = wibLocalToIso(form.startsAtLocal);
    const expiresAt = wibLocalToIso(form.expiresAtLocal);

    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      setErrorMsg("Coupon code must be 3–32 uppercase alphanumeric characters.");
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
    if (enableMinBuy && (!Number.isInteger(minOrderIdr) || minOrderIdr < 1)) {
      setErrorMsg("Minimum purchase amount must be a positive integer IDR value.");
      return;
    }
    if (enableMinQty && (minQty === null || !Number.isInteger(minQty) || minQty < 1)) {
      setErrorMsg("Minimum number of items must be an integer of at least 1.");
      return;
    }
    if (enableProducts && applicableProductIds.length === 0) {
      setErrorMsg("Select at least one product or remove the Specific Product(s) condition.");
      return;
    }
    if (enableCategories && applicableCategories.length === 0) {
      setErrorMsg("Select at least one category or remove the Specific Category condition.");
      return;
    }
    if (enableGlobalCap && (!Number.isInteger(globalUsageLimit) || globalUsageLimit < 1)) {
      setErrorMsg("Total campaign redemption cap must be at least 1.");
      return;
    }
    if (enablePerCustomer && (!Number.isInteger(perUserLimit) || perUserLimit < 1)) {
      setErrorMsg("Max redemptions per customer must be at least 1.");
      return;
    }
    if (Date.parse(expiresAt) <= Date.parse(startsAt)) {
      setErrorMsg("Expiry date must be after start date.");
      return;
    }

    const termsSummaryList = buildCouponTermsSummaryList({
      minBuyIdr: minOrderIdr,
      minQty,
      applicableProductIds,
      applicableCategories,
      firstOrderOnly,
      maxUsesPerCustomer: enablePerCustomer ? perUserLimit : null,
    });
    const termsSummary =
      form.termsSummary.trim().length >= 5
        ? form.termsSummary.trim()
        : termsSummaryList.join(" · ").slice(0, 240);

    const existing = form.id ? coupons.find((c) => c.id === form.id) : undefined;
    const nextCoupon: OpsCoupon = {
      id: existing?.id ?? `cpn_${generateNonSequentialId(18)}`,
      code,
      termsSummary,
      discountType: form.discountType,
      discountValue,
      maxDiscountIdr,
      minOrderIdr,
      minBuyIdr: minOrderIdr,
      minQty,
      applicableProductIds,
      applicableCategories,
      firstOrderOnly,
      maxUsesPerCustomer: perUserLimit,
      usageLimit: globalUsageLimit,
      customerNote: customerNote || null,
      termsSummaryList,
      termsJson: {
        firstOrderOnly,
        perCustomerLimit: perUserLimit,
        ...(form.customRules.trim() ? { customRules: form.customRules.trim() } : {}),
      },
      scopeOrigin: existing?.scopeOrigin ?? null,
      scopeGender: existing?.scopeGender ?? null,
      scopeBrand: existing?.scopeBrand ?? null,
      perUserLimit,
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
          {canWrite && (
            <>
              <ExportFormatMenu
                label="Generate Report"
                testId="coupons-generate-report-btn"
                onSelect={(fmt) => void handleGenerateReport(fmt)}
              />
              <button
                ref={createBtnRef}
                type="button"
                data-testid="coupons-create-btn"
                onClick={openCreateModal}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Create Coupon
              </button>
            </>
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

      {toast && (
        <p
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
        >
          {toast}
        </p>
      )}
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
          <AdminSearchAutocomplete
            ariaLabel="Search coupons"
            value={search}
            onChange={setSearch}
            suggestions={enriched.map(
              (c): AutocompleteSuggestion => ({
                id: `cpn-${c.id}`,
                value: c.code,
                label: c.code,
                meta: c.termsSummary,
                keywords: [c.termsSummary, c.discountType],
              })
            )}
            placeholder="Search code, campaign, or terms..."
            testId="coupons-search-input"
            className="relative flex-1 min-w-[200px] max-w-[360px]"
            inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <FilterPopover
            label="Filters"
            title="Coupons Filters"
            testId="coupons-filter-btn"
            activeCount={
              typeFilters.length +
              statusFilters.length +
              conditionFilters.length +
              (sortBy !== "newest" ? 1 : 0)
            }
            hasDraftChanges={
              serializeMultiParam(draftCouponFilters.types) !== serializeMultiParam(typeFilters) ||
              serializeMultiParam(draftCouponFilters.statuses) !== serializeMultiParam(statusFilters) ||
              serializeMultiParam(draftCouponFilters.conditions) !== serializeMultiParam(conditionFilters) ||
              draftCouponFilters.sort !== sortBy
            }
            onOpen={() =>
              setDraftCouponFilters({
                types: typeFilters,
                statuses: statusFilters,
                conditions: conditionFilters,
                sort: sortBy,
              })
            }
            onApply={() => {
              setTypeFilters(draftCouponFilters.types);
              setStatusFilters(draftCouponFilters.statuses);
              setConditionFilters(draftCouponFilters.conditions);
              setSortBy(draftCouponFilters.sort);
              setPage(1);
            }}
            onReset={() => {
              setDraftCouponFilters({ types: [], statuses: [], conditions: [], sort: "newest" });
              setTypeFilters([]);
              setStatusFilters([]);
              setConditionFilters([]);
              setSortBy("newest");
              setPage(1);
            }}
          >
            <FilterChecklistGroup
              label="Discount Type"
              testIdPrefix="coupons-filter-type"
              selected={draftCouponFilters.types}
              onChange={(types) => setDraftCouponFilters((d) => ({ ...d, types }))}
              options={[
                { value: "percentage", label: "Percentage (%)" },
                { value: "fixed_idr", label: "Fixed IDR" },
              ]}
            />
            <FilterChecklistGroup
              label="Status"
              testIdPrefix="coupons-filter-status"
              selected={draftCouponFilters.statuses}
              onChange={(statuses) => setDraftCouponFilters((d) => ({ ...d, statuses }))}
              options={[
                { value: "active", label: "Active" },
                { value: "scheduled", label: "Scheduled" },
                { value: "expired", label: "Expired" },
                { value: "draft", label: "Draft" },
              ]}
            />
            <FilterChecklistGroup
              label="Condition Flags"
              testIdPrefix="coupons-filter-condition"
              selected={draftCouponFilters.conditions}
              onChange={(conditions) => setDraftCouponFilters((d) => ({ ...d, conditions }))}
              options={[
                { value: "min_buy", label: "Min. Purchase Amount" },
                { value: "min_qty", label: "Min. Quantity" },
                { value: "specific_product", label: "Specific Product(s)" },
                { value: "specific_category", label: "Specific Category" },
                { value: "first_order", label: "First-Order Only" },
              ]}
            />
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

        {/* Compact Rows & Columns Coupons View + Inspection Rail */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 p-4">
          <div className="xl:col-span-9 min-w-0" role="region" aria-label="Discount coupons inventory">
            {pageRows.length === 0 ? (
              <p className="p-8 text-center text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-[var(--radius-md)]">
                No coupons match your current filters.
              </p>
            ) : (
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] overflow-x-auto bg-[var(--bg-canvas)]">
                <table className="w-full text-[12px]" data-testid="coupons-compact-table">
                  <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Code</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Discount</th>
                      <th className="py-2.5 px-3 font-semibold">Terms &amp; Notes</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Usage</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Validity (WIB)</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {pageRows.map((c) => {
                      const isCopied = copiedCode === c.code;
                      const isSelected = (selectedCouponId ?? pageRows[0]?.id) === c.id;
                      const termTags = buildCouponTermsSummaryList({
                        minBuyIdr: c.minBuyIdr ?? c.minOrderIdr,
                        minQty: c.minQty,
                        applicableProductIds: c.applicableProductIds,
                        applicableCategories: c.applicableCategories,
                        firstOrderOnly: c.firstOrderOnly ?? c.termsJson?.firstOrderOnly,
                        maxUsesPerCustomer: c.maxUsesPerCustomer ?? c.perUserLimit,
                        scopeOrigin: c.scopeOrigin,
                        scopeGender: c.scopeGender,
                        scopeBrand: c.scopeBrand,
                      });
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedCouponId(c.id)}
                          className={`cursor-pointer transition-none ${
                            isSelected
                              ? "bg-[var(--bg-peach-soft)]/45"
                              : "bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)]"
                          }`}
                        >
                          <td className="py-2 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCopyCode(c.code);
                              }}
                              aria-label={`Copy coupon code ${c.code}`}
                              data-testid={`copy-coupon-${c.code}`}
                              className="inline-flex items-center gap-1.5 font-mono font-bold text-[12px] text-[var(--text-primary)] hover:text-[var(--brand-link-aa)] cursor-pointer px-2 py-1 rounded-[var(--radius-sm)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                            >
                              <span>{c.code}</span>
                              {isCopied ? (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[var(--status-success-ink)] shrink-0">
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                  COPIED
                                </span>
                              ) : (
                                <Copy className="w-3 h-3 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                              )}
                            </button>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="font-bold text-[12.5px] text-[var(--text-primary)] block">
                              {formatCouponDiscountLabel(c)}
                            </span>
                            {c.maxDiscountIdr ? (
                              <span className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                                Cap {formatIdr(c.maxDiscountIdr)}
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2 px-3 min-w-[200px] max-w-[280px]">
                            <div className="flex flex-wrap gap-1 mb-0.5">
                              {termTags.length === 0 ? (
                                <span className="text-[11px] text-[var(--text-muted)]">All eligible items</span>
                              ) : (
                                termTags.slice(0, 3).map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-medium text-[var(--text-secondary)] whitespace-nowrap"
                                  >
                                    {tag}
                                  </span>
                                ))
                              )}
                              {termTags.length > 3 && (
                                <span className="px-1.5 py-0.5 rounded bg-[var(--bg-muted)] text-[10px] font-mono-num text-[var(--text-secondary)]">
                                  +{termTags.length - 3}
                                </span>
                              )}
                            </div>
                            {c.customerNote && (
                              <p className="text-[10.5px] text-[var(--text-muted)] truncate" title={c.customerNote}>
                                {c.customerNote}
                              </p>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="w-[100px] space-y-1">
                              <span className="block font-mono-num text-[11px] text-[var(--text-secondary)]">
                                {c.globalUsedCount} / {c.globalUsageLimit.toLocaleString("id-ID")}
                              </span>
                              <div
                                role="progressbar"
                                aria-label={`${c.code} redemption progress`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(c.usagePct)}
                                className="h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden"
                              >
                                <div
                                  className="h-full rounded-full bg-[var(--brand-primary-aa)]"
                                  style={{ width: `${c.usagePct}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono-num text-[11px] text-[var(--text-secondary)]">
                            <span className="block">{formatDateWib(c.expiresAt, false)}</span>
                            <span className="text-[10.5px] text-[var(--text-muted)]">
                              {c.derivedStatus === "expired"
                                ? "Ended"
                                : `${c.daysLeft}d left`}
                            </span>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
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
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap relative" onClick={(e) => e.stopPropagation()}>
                            {canWrite ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(c)}
                                  className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold cursor-pointer"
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
                                  className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold cursor-pointer"
                                >
                                  {c.derivedStatus === "draft" ? "Publish" : "Pause"}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`More actions for ${c.code}`}
                                  aria-expanded={openMenuId === c.id}
                                  onClick={() => setOpenMenuId((cur) => (cur === c.id ? null : c.id))}
                                  className="w-7 h-7 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] inline-flex items-center justify-center cursor-pointer"
                                >
                                  <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                                {openMenuId === c.id && (
                                  <div className="absolute right-3 top-10 z-30 w-36 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 text-left shadow-lg">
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
                                      className="w-full px-2.5 py-1.5 text-[12px] font-medium rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] text-left cursor-pointer"
                                    >
                                      Deactivate
                                    </button>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11.5px] text-[var(--text-muted)]">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Right Inspection Panel */}
          {(() => {
            const inspected =
              pageRows.find((c) => c.id === selectedCouponId) ?? pageRows[0] ?? null;
            return (
              <aside
                aria-label="Active Coupon Inspection"
                className="xl:col-span-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-3 h-fit"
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
                      {inspected.customerNote && (
                        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
                          <dt className="text-[11px] font-semibold text-[var(--text-secondary)]">
                            Customer Note
                          </dt>
                          <dd className="text-[12px] text-[var(--text-primary)] leading-snug">
                            {inspected.customerNote}
                          </dd>
                        </div>
                      )}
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

      {/* Wide Independent Create / Edit Coupon Modal w/ Dynamic "+ Add Option" T&C Builder */}
      {formOpen &&
        canWrite &&
        createPortal(
          <div
            data-testid="coupons-modal-backdrop"
            className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 bg-[#15110F]/55 transition-none"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setFormOpen(false);
                createBtnRef.current?.focus();
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={couponModalTitleId}
              data-testid="coupons-form-modal"
              className="flex flex-col w-[calc(100vw-16px)] sm:w-[min(1000px,calc(100vw-32px))] max-h-[92vh] sm:max-h-[min(90vh,820px)] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden transition-none"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              {/* Sticky Header */}
              <div className="px-4 sm:px-6 py-3.5 shrink-0 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 bg-[var(--bg-elevated)]">
                <div className="min-w-0">
                  <h2 id={couponModalTitleId} className="font-display text-[17px] sm:text-[19px] font-bold truncate">
                    {form.id ? `Edit Coupon · ${form.code}` : "Create Coupon"}
                  </h2>
                  <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                    Configure discount rules, dynamic AND-enforced Terms &amp; Conditions, and customer notes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    createBtnRef.current?.focus();
                  }}
                  aria-label="Close coupon modal"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-none"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Independently Scrollable Body */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 text-[13px]">
                {errorMsg && <ValidationSummary errors={[errorMsg]} />}

                {/* Row 1: Code, Type, Value, Max Cap */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Coupon Code</span>
                    <input
                      type="text"
                      disabled={Boolean(form.id)}
                      value={form.code}
                      onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                      placeholder="e.g., WELCOME15"
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-60"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Discount Type</span>
                    <select
                      value={form.discountType}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, discountType: e.target.value as DiscountType }))
                      }
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="fixed_idr">Fixed IDR</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">
                      {form.discountType === "percentage" ? "Discount %" : "Discount Amount (IDR)"}
                    </span>
                    <input
                      {...numericInputProps((next) => setForm((f) => ({ ...f, discountValue: next })))}
                      value={form.discountValue}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, discountValue: sanitizeNumericInput(e.target.value) }))
                      }
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Max Discount Cap (IDR)</span>
                    <input
                      {...numericInputProps((next) => setForm((f) => ({ ...f, maxDiscountIdr: next })))}
                      value={form.maxDiscountIdr}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, maxDiscountIdr: sanitizeNumericInput(e.target.value) }))
                      }
                      placeholder="Optional"
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                    />
                  </label>
                </div>

                {/* Row 2: Validity Window + Status */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Valid From (WIB)</span>
                    <input
                      type="datetime-local"
                      value={form.startsAtLocal}
                      onChange={(e) => setForm((f) => ({ ...f, startsAtLocal: e.target.value }))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Valid Until (WIB)</span>
                    <input
                      type="datetime-local"
                      value={form.expiresAtLocal}
                      onChange={(e) => setForm((f) => ({ ...f, expiresAtLocal: e.target.value }))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12px]"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-[12px] block mb-1">Short Campaign Label</span>
                    <input
                      type="text"
                      value={form.termsSummary}
                      onChange={(e) => setForm((f) => ({ ...f, termsSummary: e.target.value }))}
                      placeholder="Auto-generated if blank"
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
                    />
                  </label>
                  <label className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] inline-flex items-center gap-2 text-[12px] font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isDraft}
                      onChange={(e) => setForm((f) => ({ ...f, isDraft: e.target.checked }))}
                      className="w-4 h-4 accent-[var(--brand-primary-aa)] shrink-0"
                    />
                    <span>Save as Draft</span>
                  </label>
                </div>

                {/* Row 3: Dynamic "+ Add Option" Terms & Conditions Builder */}
                <div
                  data-testid="coupon-tc-builder"
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[13px] text-[var(--text-primary)]">
                        Terms &amp; Conditions Builder (Strict AND · Server-Enforced)
                      </p>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        Customers must satisfy every added condition to apply this coupon. Non-stackable with Flash Sales.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="coupon-add-option-btn"
                      disabled={form.conditions.length >= COUPON_CONDITION_META.length}
                      onClick={addConditionRow}
                      className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--brand-primary-aa)]/70 bg-[var(--bg-elevated)] hover:bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 transition-none shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add Option
                    </button>
                  </div>

                  {form.conditions.length === 0 ? (
                    <p
                      data-testid="coupon-tc-empty"
                      className="rounded-[var(--radius-md)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3 text-[12px] text-[var(--text-muted)]"
                    >
                      No extra conditions — coupon applies to all eligible regular-priced items.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {form.conditions.map((row, idx) => {
                        const usedByOthers = new Set(
                          form.conditions.filter((r) => r.rowId !== row.rowId).map((r) => r.type)
                        );
                        const availableTypes = COUPON_CONDITION_META.filter(
                          (m) => m.type === row.type || !usedByOthers.has(m.type)
                        );
                        return (
                          <div
                            key={row.rowId}
                            data-testid={`coupon-condition-row-${row.type}`}
                            className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start"
                          >
                            <div className="md:col-span-4">
                              <label className="block text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1">
                                Condition {idx + 1}
                              </label>
                              <select
                                aria-label={`Condition ${idx + 1} type`}
                                data-testid={`coupon-condition-select-${idx}`}
                                value={row.type}
                                onChange={(e) =>
                                  changeConditionType(row.rowId, e.target.value as CouponConditionType)
                                }
                                className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
                              >
                                {availableTypes.map((m) => (
                                  <option key={m.type} value={m.type}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="md:col-span-7">
                              <span className="block text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-1">
                                Requirement Value
                              </span>
                              {row.type === "min_buy" && (
                                <input
                                  {...numericInputProps((next) =>
                                    setForm((f) => ({ ...f, minOrderIdr: next }))
                                  )}
                                  data-testid="coupon-min-buy-input"
                                  aria-label="Minimum purchase amount in IDR"
                                  value={form.minOrderIdr}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      minOrderIdr: sanitizeNumericInput(e.target.value),
                                    }))
                                  }
                                  placeholder="e.g., 500000"
                                  className="w-full h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12.5px]"
                                />
                              )}
                              {row.type === "min_qty" && (
                                <input
                                  {...numericInputProps((next) =>
                                    setForm((f) => ({ ...f, minQty: next }))
                                  )}
                                  data-testid="coupon-min-qty-input"
                                  aria-label="Minimum number of items"
                                  value={form.minQty}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      minQty: sanitizeNumericInput(e.target.value),
                                    }))
                                  }
                                  className="w-full h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12.5px]"
                                />
                              )}
                              {row.type === "max_per_customer" && (
                                <input
                                  {...numericInputProps(
                                    (next) => setForm((f) => ({ ...f, perUserLimit: next })),
                                    3
                                  )}
                                  data-testid="coupon-per-customer-input"
                                  aria-label="Max redemptions per customer"
                                  value={form.perUserLimit}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      perUserLimit: sanitizeNumericInput(e.target.value).slice(0, 3),
                                    }))
                                  }
                                  className="w-full h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12.5px]"
                                />
                              )}
                              {row.type === "usage_limit" && (
                                <input
                                  {...numericInputProps(
                                    (next) => setForm((f) => ({ ...f, globalUsageLimit: next })),
                                    5
                                  )}
                                  data-testid="coupon-global-cap-input"
                                  aria-label="Total campaign redemption cap"
                                  value={form.globalUsageLimit}
                                  onChange={(e) =>
                                    setForm((f) => ({
                                      ...f,
                                      globalUsageLimit: sanitizeNumericInput(e.target.value).slice(0, 5),
                                    }))
                                  }
                                  className="w-full h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[12.5px]"
                                />
                              )}
                              {row.type === "first_order" && (
                                <div className="h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--status-info-ink)]/30 bg-[var(--status-info-bg)] text-[var(--status-info-ink)] text-[12px] font-medium flex items-center">
                                  Active — eligible only on a customer&apos;s first non-cancelled order.
                                </div>
                              )}
                              {row.type === "specific_product" && (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                                    <span>{form.applicableProductIds.length} product(s) selected</span>
                                    {form.applicableProductIds.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setForm((f) => ({ ...f, applicableProductIds: [] }))}
                                        className="font-semibold brand-link hover:underline cursor-pointer"
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>
                                  <AdminSearchAutocomplete
                                    ariaLabel="Search catalog shoes for coupon"
                                    value={productSearch}
                                    onChange={setProductSearch}
                                    suggestions={products.map(
                                      (p): AutocompleteSuggestion => ({
                                        id: `cpn-pick-${p.id}`,
                                        value: p.name,
                                        label: p.name,
                                        meta: `${p.brand} · ${p.skuBaseCode}`,
                                        keywords: [p.brand, p.skuBaseCode],
                                      })
                                    )}
                                    placeholder="Search catalog shoes by name, brand, or SKU..."
                                    testId="coupon-product-search-input"
                                    className="relative w-full"
                                    inputClassName="w-full h-8 pl-8 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                  />
                                  <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1 p-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                                    {filteredPickerProducts.slice(0, 24).map((p) => {
                                      const checked = form.applicableProductIds.includes(p.id);
                                      return (
                                        <label
                                          key={p.id}
                                          title={`${p.name} (${p.skuBaseCode})`}
                                          className="px-2 py-1 rounded-[var(--radius-sm)] flex items-center gap-1.5 text-[11.5px] hover:bg-[var(--bg-surface)] cursor-pointer min-w-0"
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                              setForm((f) => ({
                                                ...f,
                                                applicableProductIds: checked
                                                  ? f.applicableProductIds.filter((id) => id !== p.id)
                                                  : [...f.applicableProductIds, p.id],
                                              }))
                                            }
                                            className="w-3.5 h-3.5 accent-[var(--brand-primary-aa)] shrink-0"
                                          />
                                          <span className="truncate flex-1">{p.name}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                              {row.type === "specific_category" && (
                                <div className="flex flex-wrap gap-1.5">
                                  {categoryOptions.map((cat) => {
                                    const code = cat.code.toLowerCase();
                                    const checked = form.applicableCategories.includes(code);
                                    return (
                                      <label
                                        key={cat.id}
                                        className={`px-2.5 py-1 rounded-full border text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer ${
                                          checked
                                            ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--text-primary)] font-semibold"
                                            : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setForm((f) => ({
                                              ...f,
                                              applicableCategories: checked
                                                ? f.applicableCategories.filter((x) => x !== code)
                                                : [...f.applicableCategories, code],
                                            }))
                                          }
                                          className="w-3.5 h-3.5 accent-[var(--brand-primary-aa)]"
                                        />
                                        {cat.label}
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            <div className="md:col-span-1 flex md:justify-end md:pt-5">
                              <button
                                type="button"
                                data-testid={`coupon-condition-remove-${row.type}`}
                                aria-label={`Remove ${COUPON_CONDITION_META.find((m) => m.type === row.type)?.label ?? "condition"}`}
                                onClick={() => removeConditionRow(row.rowId)}
                                className="h-9 w-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--status-danger-bg)] hover:text-[var(--status-danger-ink)] inline-flex items-center justify-center cursor-pointer transition-none"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Row 4: Customer Notes (How This Coupon Works) */}
                <label className="block">
                  <span className="flex items-center justify-between gap-2 font-medium text-[12.5px] mb-1">
                    <span>Customer Notes (How This Coupon Works)</span>
                    <span
                      data-testid="coupon-customer-note-counter"
                      className="font-mono text-[11.5px] text-[var(--text-muted)] tabular-nums whitespace-nowrap shrink-0"
                    >
                      {form.customerNote.length} / {COUPON_CUSTOMER_NOTE_MAX_LENGTH}
                    </span>
                  </span>
                  <textarea
                    rows={3}
                    maxLength={COUPON_CUSTOMER_NOTE_MAX_LENGTH}
                    data-testid="coupon-customer-note-input"
                    value={form.customerNote}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        customerNote: e.target.value.slice(0, COUPON_CUSTOMER_NOTE_MAX_LENGTH),
                      }))
                    }
                    placeholder="Write clear instructions for shoppers (e.g., valid on full-price running shoes, cannot combine with Flash Sale items)."
                    className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
                  />
                </label>
              </div>

              {/* Sticky Footer */}
              <div className="px-4 sm:px-6 py-3 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-[var(--text-muted)] font-mono-num">
                  {form.conditions.length} condition{form.conditions.length === 1 ? "" : "s"} active
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormOpen(false);
                      createBtnRef.current?.focus();
                    }}
                    className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer transition-none"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="coupon-submit-btn"
                    onClick={submitCouponForm}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer transition-none"
                  >
                    Continue to Confirm
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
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
                      minBuyIdr: c.minBuyIdr ?? c.minOrderIdr,
                      minQty: c.minQty ?? null,
                      applicableProductIds: c.applicableProductIds ?? [],
                      applicableCategories: c.applicableCategories ?? [],
                      firstOrderOnly: Boolean(c.firstOrderOnly),
                      maxUsesPerCustomer: c.maxUsesPerCustomer ?? c.perUserLimit,
                      usageLimit: c.usageLimit ?? c.globalUsageLimit,
                      customerNote: c.customerNote ?? null,
                      termsJson: c.termsJson ?? {},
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
                      minBuyIdr: c.minBuyIdr ?? c.minOrderIdr,
                      minQty: c.minQty ?? null,
                      applicableProductIds: c.applicableProductIds ?? [],
                      applicableCategories: c.applicableCategories ?? [],
                      firstOrderOnly: Boolean(c.firstOrderOnly),
                      maxUsesPerCustomer: c.maxUsesPerCustomer ?? c.perUserLimit,
                      usageLimit: c.usageLimit ?? c.globalUsageLimit,
                      customerNote: c.customerNote ?? null,
                      termsJson: c.termsJson ?? {},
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
// 3. INDONESIAN SHIPPING COURIERS — ROLLOUT & DOUBLE-CONFIRMATION CONSOLE (v1.12.0 W5)
//    Add/Edit/Soft-Delete live in /admin/settings?tab=couriers; rollout actions run here.
// ============================================================================
type CourierTab = "all" | "active" | "pending" | "inactive" | "archived" | "rates";

export function AdminCouriersPage() {
  const {
    liveMode,
    role,
    staffUser,
    couriers,
    saveCourier,
    refreshCouriers,
    shippingRules,
    defaultShoeBox,
  } = useOps();
  const canManageRollout = role === "admin_manager" || role === "developer";
  const boxLabel = formatShoeBoxLabel(defaultShoeBox);

  const [activeTab, setActiveTab] = useState<CourierTab>("all");
  const [search, setSearch] = useState("");
  const [regionFilters, setRegionFilters] = useState<string[]>([]);
  const [trackingFilters, setTrackingFilters] = useState<string[]>([]);
  const [courierStatusFilters, setCourierStatusFilters] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<"priority" | "name" | "cheapest">("priority");
  const [draftCourierFilters, setDraftCourierFilters] = useState<{
    regions: string[];
    trackings: string[];
    statuses: string[];
    sort: "priority" | "name" | "cheapest";
  }>({ regions: [], trackings: [], statuses: [], sort: "priority" });
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rolloutConfirm, setRolloutConfirm] = useState<{
    action: "apply" | "apply_changes" | "pause" | "restore";
    courier: (typeof couriers)[number];
  } | null>(null);

  const nonDeletedCouriers = useMemo(
    () => couriers.filter((c) => getCourierLifecycleStatus(c) !== "archived"),
    [couriers]
  );

  const counts = useMemo(
    () => ({
      all: nonDeletedCouriers.length,
      active: nonDeletedCouriers.filter((c) => getCourierLifecycleStatus(c) === "live").length,
      pending: nonDeletedCouriers.filter((c) => getCourierLifecycleStatus(c) === "pending_approval").length,
      inactive: nonDeletedCouriers.filter((c) => getCourierLifecycleStatus(c) === "paused").length,
      archived: couriers.filter((c) => getCourierLifecycleStatus(c) === "archived").length,
      rates: nonDeletedCouriers.reduce((s, c) => s + c.serviceTiers.length, 0),
    }),
    [couriers, nonDeletedCouriers]
  );

  const liveCourierCount = useMemo(() => countLiveCheckoutCouriers(couriers), [couriers]);

  const kpis = useMemo(() => {
    const activeTiers = nonDeletedCouriers
      .filter((c) => getCourierLifecycleStatus(c) === "live")
      .flatMap((c) => c.serviceTiers.filter((t) => t.isActive));
    const avgEta =
      activeTiers.length > 0
        ? activeTiers.reduce((s, t) => s + (t.etaMinDays + t.etaMaxDays) / 2, 0) /
          activeTiers.length
        : 0;
    const autoAwbCount = nonDeletedCouriers.filter(
      (c) => (c.trackingMode ?? "auto_awb") === "auto_awb"
    ).length;
    return {
      activeCouriers: counts.active,
      activeTiers: activeTiers.length,
      avgEta: avgEta.toFixed(1),
      autoAwbLabel: `${autoAwbCount} / ${nonDeletedCouriers.length}`,
    };
  }, [nonDeletedCouriers, counts.active]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = couriers.filter((c) => {
      const lc = getCourierLifecycleStatus(c);
      if (activeTab === "archived") {
        if (lc !== "archived") return false;
      } else {
        if (lc === "archived") return false;
        if (activeTab === "active" && lc !== "live") return false;
        if (activeTab === "pending" && lc !== "pending_approval") return false;
        if (activeTab === "inactive" && lc !== "paused") return false;
      }
      if (courierStatusFilters.length > 0) {
        const legacyMatch =
          (courierStatusFilters.includes("active") && lc === "live") ||
          (courierStatusFilters.includes("inactive") && lc !== "live");
        if (!courierStatusFilters.includes(lc) && !legacyMatch) return false;
      }
      if (
        regionFilters.length > 0 &&
        !regionFilters.includes(c.coverageRegion ?? "nationwide")
      ) {
        return false;
      }
      if (
        trackingFilters.length > 0 &&
        !trackingFilters.includes(c.trackingMode ?? "auto_awb")
      ) {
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
      const minRate = (c: (typeof couriers)[number]) =>
        Math.min(...c.serviceTiers.map((t) => t.baseRateIdr), Number.MAX_SAFE_INTEGER);
      return [...list].sort((a, b) => minRate(a) - minRate(b));
    }
    return [...list].sort((a, b) => (a.priority ?? 10) - (b.priority ?? 10));
  }, [couriers, activeTab, regionFilters, trackingFilters, courierStatusFilters, search, sortBy]);

  return (
    <div className="space-y-5" data-testid="ops-couriers-overview">
      <div className="space-y-1">
        <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
          Indonesian Shipping Couriers
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Approve, publish, pause, and restore shipping providers for nationwide checkout with typed double-confirmation.
          {canManageRollout && (
            <>
              {" "}
              To add, edit, or soft-delete couriers, rates, or the default shoe box, go to{" "}
              <Link to="/admin/settings?tab=couriers" className="brand-link font-semibold hover:underline">
                Management &amp; Audit → Shipping Courier
              </Link>
              .
            </>
          )}
        </p>
      </div>

      {actionToast && (
        <p
          role="status"
          data-testid="couriers-action-toast"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)]"
        >
          {actionToast}
        </p>
      )}
      {actionError && <ValidationSummary errors={[actionError]} />}

      {/* Logistics Config Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-[12.5px]">
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Ship-From Warehouse</p>
          <p className="font-semibold text-[var(--text-primary)]">Jakarta Warehouse</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-[var(--text-muted)]">Default Shoe Box</p>
          <p
            data-testid="couriers-default-box-label"
            className="font-semibold font-mono-num text-[var(--text-primary)]"
          >
            {boxLabel}
          </p>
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
              { id: "active", label: `Live on Checkout (${counts.active})` },
              { id: "pending", label: `Pending Approval (${counts.pending})` },
              { id: "inactive", label: `Paused (${counts.inactive})` },
              { id: "archived", label: `Archived (${counts.archived})` },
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
          <AdminSearchAutocomplete
            ariaLabel="Search couriers"
            value={search}
            onChange={setSearch}
            suggestions={couriers.map(
              (c): AutocompleteSuggestion => ({
                id: `cur-${c.id}`,
                value: c.courierName,
                label: c.courierName,
                meta: `${c.courierCode} · ${c.serviceTiers.map((t) => t.tierName).join(", ")}`,
                keywords: [c.courierCode, ...c.serviceTiers.map((t) => t.tierName)],
              })
            )}
            placeholder="Search courier name, code, or tier..."
            testId="couriers-search-input"
            className="relative flex-1 min-w-[200px] max-w-[360px]"
          />
          <FilterPopover
            label="Filters"
            title="Couriers Filters"
            testId="couriers-filter-btn"
            activeCount={
              regionFilters.length +
              trackingFilters.length +
              courierStatusFilters.length +
              (sortBy !== "priority" ? 1 : 0)
            }
            hasDraftChanges={
              serializeMultiParam(draftCourierFilters.regions) !== serializeMultiParam(regionFilters) ||
              serializeMultiParam(draftCourierFilters.trackings) !== serializeMultiParam(trackingFilters) ||
              serializeMultiParam(draftCourierFilters.statuses) !== serializeMultiParam(courierStatusFilters) ||
              draftCourierFilters.sort !== sortBy
            }
            onOpen={() =>
              setDraftCourierFilters({
                regions: regionFilters,
                trackings: trackingFilters,
                statuses: courierStatusFilters,
                sort: sortBy,
              })
            }
            onApply={() => {
              setRegionFilters(draftCourierFilters.regions);
              setTrackingFilters(draftCourierFilters.trackings);
              setCourierStatusFilters(draftCourierFilters.statuses);
              setSortBy(draftCourierFilters.sort);
            }}
            onReset={() => {
              setDraftCourierFilters({ regions: [], trackings: [], statuses: [], sort: "priority" });
              setRegionFilters([]);
              setTrackingFilters([]);
              setCourierStatusFilters([]);
              setSortBy("priority");
            }}
          >
            <FilterChecklistGroup
              label="Status"
              testIdPrefix="couriers-filter-status"
              selected={draftCourierFilters.statuses}
              onChange={(statuses) => setDraftCourierFilters((d) => ({ ...d, statuses }))}
              options={[
                { value: "live", label: "Live on Checkout" },
                { value: "pending_approval", label: "Pending Approval" },
                { value: "paused", label: "Paused" },
                { value: "archived", label: "Archived" },
              ]}
            />
            <FilterChecklistGroup
              label="Coverage Region"
              testIdPrefix="couriers-filter-region"
              selected={draftCourierFilters.regions}
              onChange={(regions) => setDraftCourierFilters((d) => ({ ...d, regions }))}
              options={[
                { value: "nationwide", label: "Nationwide" },
                { value: "java_bali", label: "Java & Bali" },
                { value: "jabodetabek", label: "Jabodetabek" },
              ]}
            />
            <FilterChecklistGroup
              label="Tracking Mode"
              testIdPrefix="couriers-filter-tracking"
              selected={draftCourierFilters.trackings}
              onChange={(trackings) => setDraftCourierFilters((d) => ({ ...d, trackings }))}
              options={[
                { value: "auto_awb", label: "Auto-AWB" },
                { value: "manual_awb", label: "Manual AWB" },
              ]}
            />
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

      {/* Service Rates Comparison Table vs 2x2 Read-Only Provider Grid */}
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
                      <span className="inline-flex items-center gap-2.5">
                        <CourierLogo code={c.courierCode} name={c.courierName} size="sm" />
                        <span>{c.courierName} ({c.courierCode})</span>
                      </span>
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
              const lifecycle = getCourierLifecycleStatus(c);
              const meta = getCourierLifecycleMeta(lifecycle);
              const hasUnpublished = hasUnpublishedCourierChanges(c);
              const isLastLive = lifecycle === "live" && liveCourierCount <= 1;
              return (
                <article
                  key={c.id}
                  data-testid={`courier-card-${c.courierCode}`}
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <CourierLogo code={c.courierCode} name={c.courierName} size="md" />
                        <h2 className="text-[16px] font-bold truncate">
                          {c.courierName} ({c.courierCode})
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                        <StatusBadge tone={meta.tone}>
                          {meta.label}
                        </StatusBadge>
                        <span data-testid={`courier-api-status-badge-${c.courierCode}`}>
                          <StatusBadge
                            tone={c.externalApiSummary?.apiEnabled ? "info" : "neutral"}
                          >
                            {c.externalApiSummary?.apiEnabled
                              ? `API Enabled · ${formatShippingProviderLabel(c.externalApiSummary.provider)}`
                              : "Flat Rate"}
                          </StatusBadge>
                        </span>
                        {hasUnpublished && (
                          <span data-testid={`courier-unpublished-badge-${c.courierCode}`}>
                            <StatusBadge tone="warning">Unpublished changes</StatusBadge>
                          </span>
                        )}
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
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="font-mono-num font-bold text-[var(--text-primary)]">
                              {formatIdr(t.baseRateIdr)}
                            </span>
                            <StatusBadge tone={lifecycle === "live" && t.isActive ? "success" : "neutral"}>
                              {lifecycle === "live" && t.isActive ? "On" : "Off"}
                            </StatusBadge>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5 text-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">
                        {(c.trackingMode ?? "auto_awb") === "auto_awb"
                          ? "Auto-AWB active"
                          : "Manual AWB"}{" "}
                        · {c.notes ?? formatRegionLabel(c.coverageRegion)}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        Priority #{c.priority ?? 10}
                      </span>
                    </div>

                    {canManageRollout && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {(lifecycle === "pending_approval" || lifecycle === "paused") && (
                            <button
                              type="button"
                              data-testid={`courier-apply-btn-${c.courierCode}`}
                              onClick={() => setRolloutConfirm({ action: "apply", courier: c })}
                              className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer transition-none"
                            >
                              Apply to Checkout
                            </button>
                          )}
                          {lifecycle === "live" && hasUnpublished && (
                            <button
                              type="button"
                              data-testid={`courier-apply-changes-btn-${c.courierCode}`}
                              onClick={() => setRolloutConfirm({ action: "apply_changes", courier: c })}
                              className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer transition-none"
                            >
                              Apply Changes
                            </button>
                          )}
                          {lifecycle === "live" && (
                            <button
                              type="button"
                              data-testid={`courier-pause-btn-${c.courierCode}`}
                              disabled={isLastLive}
                              title={
                                isLastLive
                                  ? "At least one live courier must remain active for Customer Checkout."
                                  : undefined
                              }
                              onClick={() => {
                                if (isLastLive) return;
                                setRolloutConfirm({ action: "pause", courier: c });
                              }}
                              className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-none"
                            >
                              Pause from Checkout
                            </button>
                          )}
                          {lifecycle === "archived" && (
                            <button
                              type="button"
                              data-testid={`courier-restore-btn-${c.courierCode}`}
                              onClick={() => setRolloutConfirm({ action: "restore", courier: c })}
                              className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer transition-none"
                            >
                              Restore
                            </button>
                          )}
                        </div>
                        {isLastLive && (
                          <span
                            data-testid={`courier-min-one-hint-${c.courierCode}`}
                            className="text-[11px] font-medium text-[var(--status-warning-ink)]"
                          >
                            Minimum 1 live courier required
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Customer Checkout Preview Panel */}
      {activeTab !== "rates" && (
        <section
          aria-label="Customer Checkout Preview"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
        >
          <div>
            <h2 className="text-[15px] font-bold">Customer Checkout Preview</h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Live active courier tiers buyers see at checkout (1 pair shoe box · {boxLabel}).
            </p>
          </div>
          {(() => {
            const activeOptions = couriers
              .filter((c) => getCourierLifecycleStatus(c) === "live")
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
                      <CourierLogo code={o.courierCode} name={o.courierName} size="sm" />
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

      {rolloutConfirm && (
        <TypedConfirmCrudModal
          open
          onClose={() => setRolloutConfirm(null)}
          risk={rolloutConfirm.action === "pause" ? "destructive" : "standard"}
          title={
            rolloutConfirm.action === "apply"
              ? `Apply to Checkout · ${rolloutConfirm.courier.courierName}`
              : rolloutConfirm.action === "apply_changes"
                ? `Apply Unpublished Changes · ${rolloutConfirm.courier.courierName}`
                : rolloutConfirm.action === "pause"
                  ? `Pause from Checkout · ${rolloutConfirm.courier.courierName}`
                  : `Restore Courier · ${rolloutConfirm.courier.courierName}`
          }
          description={
            rolloutConfirm.action === "restore"
              ? "Restores this courier strictly to Pending Approval (not directly live on Customer Checkout)."
              : rolloutConfirm.action === "pause"
                ? "Removes this courier from Customer Checkout. Existing and in-flight orders keep their courier snapshot."
                : rolloutConfirm.action === "apply_changes"
                  ? "Publishes staged Unpublished changes to Customer Checkout and clears the staged snapshot."
                  : "Publishes this courier to live Customer Checkout immediately."
          }
          expectedToken={
            rolloutConfirm.action === "pause"
              ? `PAUSE ${rolloutConfirm.courier.courierCode}`
              : rolloutConfirm.action === "restore"
                ? `RESTORE ${rolloutConfirm.courier.courierCode}`
                : `APPLY ${rolloutConfirm.courier.courierCode}`
          }
          diffs={[
            {
              field: "storefrontStatus",
              before: getCourierLifecycleStatus(rolloutConfirm.courier),
              after:
                rolloutConfirm.action === "pause"
                  ? "paused"
                  : rolloutConfirm.action === "restore"
                    ? "pending_approval"
                    : "live",
            },
          ]}
          onConfirm={async (tok) => {
            const { action, courier } = rolloutConfirm;
            setActionError(null);
            try {
              if (liveMode) {
                if (action === "apply" || action === "apply_changes") {
                  await opsLiveApi.applyCourier(courier.id, tok);
                } else if (action === "pause") {
                  await opsLiveApi.pauseCourier(courier.id, tok);
                } else {
                  await opsLiveApi.restoreCourier(courier.id, tok);
                }
                await refreshCouriers();
              } else if (staffUser) {
                if (action === "apply" || action === "apply_changes") {
                  const merged = applyStagedCourierChanges(courier);
                  saveCourier(
                    {
                      ...merged,
                      isActive: true,
                      storefrontStatus: "live",
                      deletedAt: null,
                      unpublishedChanges: null,
                      approvedByStaffId: staffUser.id,
                      approvedAt: new Date().toISOString(),
                    },
                    createAuditEntry(
                      "couriers",
                      action === "apply_changes"
                        ? "COURIER_CHANGES_APPLIED"
                        : "COURIER_APPLIED_TO_CHECKOUT",
                      staffUser,
                      courier.courierCode,
                      getCourierLifecycleStatus(courier),
                      "live"
                    )
                  );
                } else if (action === "pause") {
                  if (countLiveCheckoutCouriers(couriers) <= 1) {
                    setActionError(
                      "At least one live courier must remain active for Customer Checkout (MIN_ONE_ACTIVE_COURIER)."
                    );
                    return;
                  }
                  saveCourier(
                    { ...courier, isActive: false, storefrontStatus: "paused" },
                    createAuditEntry(
                      "couriers",
                      "COURIER_PAUSED",
                      staffUser,
                      courier.courierCode,
                      "live",
                      "paused"
                    )
                  );
                } else {
                  saveCourier(
                    {
                      ...courier,
                      isActive: true,
                      deletedAt: null,
                      storefrontStatus: "pending_approval",
                    },
                    createAuditEntry(
                      "couriers",
                      "COURIER_RESTORED",
                      staffUser,
                      courier.courierCode,
                      "archived",
                      "pending_approval"
                    )
                  );
                }
              }
              setActionToast(
                action === "restore"
                  ? `${courier.courierName} restored to Pending Approval.`
                  : action === "pause"
                    ? `${courier.courierName} paused from Customer Checkout.`
                    : action === "apply_changes"
                      ? `Published updated settings for ${courier.courierName} to Customer Checkout.`
                      : `${courier.courierName} is now Live on Checkout.`
              );
            } catch (err) {
              setActionError(err instanceof Error ? err.message : "Courier action failed.");
            }
          }}
        />
      )}
    </div>
  );
}
