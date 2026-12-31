import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_CATEGORY_LABELS,
} from "@aus/shared/contracts/common";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { InfoTooltip } from "@common/components/InfoTooltip";
import { formatDateWib, formatIdr } from "@common/format";
import { normalizeColorKey } from "@aus/shared/utils/format";
import type { OpsProduct } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { archiveProductMock, createAuditEntry } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  parseMultiParam,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { ProductEditorModal } from "./AdminProductNewPage";
import { getProductStockSummary, toOpsPreviewImageUrl } from "../utils/opsHelpers";

type ProductTab = "all" | "low" | "out" | "drafts";

export function AdminProductsPage() {
  const {
    role,
    staffUser,
    products,
    upsertProduct,
    productDraft,
    updateProductDraft,
    resetProductDraft,
    liveMode,
    refreshProducts,
  } = useOps();
  const [productModalOpen, setProductModalOpen] = useState(false);
  const addTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const originFilters = parseMultiParam(searchParams.get("origin"));
  const genderFilters = parseMultiParam(searchParams.get("gender"));
  const brandFilters = parseMultiParam(searchParams.get("brand"));
  const categoryFilters = parseMultiParam(searchParams.get("activityCategory"));
  const stockFilters = parseMultiParam(searchParams.get("stockStatus"));
  const rawDatePreset = searchParams.get("datePreset");
  const datePreset: "all" | "7d" | "30d" | "custom" =
    rawDatePreset === "7d" || rawDatePreset === "30d" || rawDatePreset === "custom"
      ? rawDatePreset
      : "all";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const sortMode: "default" | "recently_added" =
    searchParams.get("sort") === "recently_added" ? "recently_added" : "default";

  const activeTab: ProductTab =
    stockFilters.length === 1 &&
    (stockFilters[0] === "low" || stockFilters[0] === "out" || stockFilters[0] === "drafts")
      ? (stockFilters[0] as ProductTab)
      : "all";

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const menuPortalRef = useRef<HTMLDivElement | null>(null);
  const [draftFilters, setDraftFilters] = useState<{
    origins: string[];
    genders: string[];
    brands: string[];
    activityCategories: string[];
    stockStatuses: string[];
    datePreset: "all" | "7d" | "30d" | "custom";
    dateFrom: string;
    dateTo: string;
    sort: "default" | "recently_added";
  }>({
    origins: originFilters,
    genders: genderFilters,
    brands: brandFilters,
    activityCategories: categoryFilters,
    stockStatuses: stockFilters,
    datePreset,
    dateFrom,
    dateTo,
    sort: sortMode,
  });
  const [dateFilterError, setDateFilterError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [confirmMode, setConfirmMode] = useState<{ kind: "archive"; product: OpsProduct } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const originKey = serializeMultiParam(originFilters);
  const genderKey = serializeMultiParam(genderFilters);
  const brandKey = serializeMultiParam(brandFilters);
  const categoryKey = serializeMultiParam(categoryFilters);
  const stockKey = serializeMultiParam(stockFilters);

  useEffect(() => {
    setPage(1);
  }, [q, originKey, genderKey, brandKey, categoryKey, stockKey, datePreset, dateFrom, dateTo, sortMode, rowsPerPage]);

  const closeMenu = useCallback((restoreFocus = false) => {
    const prevId = openMenuId;
    setOpenMenuId(null);
    setMenuPos(null);
    if (restoreFocus && prevId) {
      menuTriggerRefs.current.get(prevId)?.focus();
    }
  }, [openMenuId]);

  const computeMenuPosition = useCallback((productId: string) => {
    const trigger = menuTriggerRefs.current.get(productId);
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 224;
    const estimatedHeight = 196;
    const margin = 8;
    const left = Math.max(
      margin,
      Math.min(window.innerWidth - menuWidth - margin, rect.right - menuWidth)
    );
    const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - margin;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(margin, rect.top - estimatedHeight - 6);
    return { top, left };
  }, []);

  useLayoutEffect(() => {
    if (!openMenuId) return;
    setMenuPos(computeMenuPosition(openMenuId));
  }, [openMenuId, computeMenuPosition]);

  useEffect(() => {
    if (!openMenuId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu(true);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuPortalRef.current?.contains(target)) return;
      const trigger = menuTriggerRefs.current.get(openMenuId);
      if (trigger?.contains(target)) return;
      closeMenu(false);
    };
    const onScroll = () => {
      const trigger = menuTriggerRefs.current.get(openMenuId);
      if (!trigger) {
        closeMenu(false);
        return;
      }
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        closeMenu(false);
        return;
      }
      setMenuPos(computeMenuPosition(openMenuId));
    };
    const onResize = () => closeMenu(false);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [openMenuId, closeMenu, computeMenuPosition]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const visibleProducts = products.filter((p) => !p.deletedAt);
  const counts = {
    all: visibleProducts.length,
    active: visibleProducts.filter((p) => !p.isDraft && !p.archivedAt).length,
    low: visibleProducts.filter(
      (p) => !p.isDraft && !p.archivedAt && getProductStockSummary(p.variants).status === "low"
    ).length,
    lowVariants: visibleProducts
      .filter((p) => !p.isDraft && !p.archivedAt)
      .reduce(
        (sum, p) =>
          sum +
          p.variants.filter((v) => v.stockAvailable > 0 && v.stockAvailable <= v.lowStockThreshold)
            .length,
        0
      ),
    out: visibleProducts.filter(
      (p) => !p.isDraft && !p.archivedAt && getProductStockSummary(p.variants).status === "out"
    ).length,
    drafts: visibleProducts.filter((p) => Boolean(p.isDraft)).length,
  };

  const brandOptions = Array.from(new Set(visibleProducts.map((p) => p.brand))).sort();

  const getWibTodayStr = () => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((pt) => pt.type === "year")?.value ?? "1970";
    const m = parts.find((pt) => pt.type === "month")?.value ?? "01";
    const d = parts.find((pt) => pt.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  };

  const shiftIso = (dateStr: string, deltaDays: number) => {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(Date.UTC(y!, m! - 1, d! + deltaDays)).toISOString().slice(0, 10);
  };

  const activeRangeBounds = (() => {
    if (datePreset === "7d" || datePreset === "30d") {
      const today = getWibTodayStr();
      const span = datePreset === "7d" ? 6 : 29;
      return {
        minMs: Date.parse(`${shiftIso(today, -span)}T00:00:00.000+07:00`),
        maxMs: Date.parse(`${today}T23:59:59.999+07:00`),
      };
    }
    if (datePreset === "custom" || dateFrom || dateTo) {
      return {
        minMs: dateFrom ? Date.parse(`${dateFrom}T00:00:00.000+07:00`) : Number.NEGATIVE_INFINITY,
        maxMs: dateTo ? Date.parse(`${dateTo}T23:59:59.999+07:00`) : Number.POSITIVE_INFINITY,
      };
    }
    return null;
  })();

  const filtered = visibleProducts.filter((p) => {
    if (originFilters.length > 0 && !originFilters.includes(p.brandOrigin)) return false;
    if (genderFilters.length > 0 && !genderFilters.includes(p.gender)) return false;
    if (brandFilters.length > 0 && !brandFilters.includes(p.brand)) return false;
    if (categoryFilters.length > 0 && !categoryFilters.includes(p.activityCategory)) return false;
    const stockSum = getProductStockSummary(p.variants);
    if (stockFilters.length > 0) {
      const matchesStock =
        (stockFilters.includes("in_stock") && !p.isDraft && !p.archivedAt && stockSum.status === "healthy") ||
        (stockFilters.includes("low") && !p.isDraft && stockSum.status === "low") ||
        (stockFilters.includes("out") && !p.isDraft && stockSum.status === "out") ||
        (stockFilters.includes("drafts") && Boolean(p.isDraft)) ||
        (stockFilters.includes("archived") && Boolean(p.archivedAt));
      if (!matchesStock) return false;
    }
    if (activeRangeBounds) {
      const ts = p.createdAt ? Date.parse(p.createdAt) : Number.NaN;
      if (!Number.isFinite(ts) || ts < activeRangeBounds.minMs || ts > activeRangeBounds.maxMs) {
        return false;
      }
    }
    if (
      q.trim() &&
      !p.name.toLowerCase().includes(q.toLowerCase()) &&
      !p.brand.toLowerCase().includes(q.toLowerCase()) &&
      !p.skuBaseCode.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const sortedFiltered =
    sortMode === "recently_added"
      ? [...filtered].sort((a, b) => {
          const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
          const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
          if (tb !== ta) return tb - ta;
          return b.id.localeCompare(a.id);
        })
      : filtered;

  const totalPages = Math.max(1, Math.ceil(sortedFiltered.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * rowsPerPage;
  const pageRows = sortedFiltered.slice(pageStart, pageStart + rowsPerPage);

  const canWrite = role === "admin_manager" || role === "developer";
  const activeFilterCount =
    originFilters.length +
    genderFilters.length +
    brandFilters.length +
    categoryFilters.length +
    stockFilters.length +
    (datePreset !== "all" ? 1 : 0) +
    (sortMode !== "default" ? 1 : 0);

  const openEditModal = (p: OpsProduct) => {
    closeMenu(false);
    const v0 = p.variants[0];
    updateProductDraft({
      editingProductId: p.id,
      name: p.name,
      brand: p.brand,
      brandOrigin: p.brandOrigin,
      gender: p.gender,
      activityCategory: p.activityCategory,
      skuBaseCode: p.skuBaseCode,
      description: p.description,
      weightGrams: String(p.weightGrams),
      colorway: v0?.colorway ?? "",
      sizeEu: String(v0?.sizeEu ?? 42),
      priceIdr: String(v0?.priceIdr ?? ""),
      stockAvailable: String(v0?.stockAvailable ?? 0),
      lowStockThreshold: String(v0?.lowStockThreshold ?? 5),
      status: p.isDraft ? "draft" : "active",
      isDraft: Boolean(p.isDraft),
      variants: p.variants.map((v) => ({
        id: v.id,
        groupKey: `norm:${normalizeColorKey(v.colorway) || "blank"}`,
        colorway: v.colorway,
        sizeEu: String(v.sizeEu),
        priceIdr: String(v.priceIdr),
        stockAvailable: String(v.stockAvailable),
        lowStockThreshold: String(v.lowStockThreshold ?? 5),
        sku: (v as { sku?: string }).sku ?? "",
      })),
    });
    setProductModalOpen(true);
  };

  const activeMenuProduct = openMenuId
    ? pageRows.find((p) => p.id === openMenuId) ?? null
    : null;

  const handleToggleDraft = async (p: OpsProduct) => {
    closeMenu(false);
    const nextDraft = !p.isDraft;
    if (liveMode) {
      try {
        await opsLiveApi.updateProduct(p.id, { isDraft: nextDraft }, p.skuBaseCode);
        await refreshProducts();
        setToast(`${p.skuBaseCode} moved to ${nextDraft ? "Drafts" : "Published"}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Draft status update failed.");
      }
      return;
    }
    if (!staffUser) return;
    upsertProduct(
      { ...p, isDraft: nextDraft },
      createAuditEntry(
        "products",
        nextDraft ? "PRODUCT_MOVED_TO_DRAFT" : "PRODUCT_PUBLISHED",
        staffUser,
        p.skuBaseCode,
        p.isDraft ? "draft" : "active",
        nextDraft ? "draft" : "active"
      )
    );
    setToast(`${p.skuBaseCode} moved to ${nextDraft ? "Drafts" : "Published"}.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Products &amp; Inventory
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Master catalog management, soft-delete, draft controls, and live low-stock alerts (≤ 5 pairs).
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/admin/products/attributes"
              data-testid="products-attributes-link"
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              Manage Attributes
            </Link>
            <button
              ref={addTriggerRef}
              type="button"
              data-testid="products-add-link"
              onClick={() => {
                if (productDraft.editingProductId !== null) {
                  resetProductDraft();
                }
                setProductModalOpen(true);
              }}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add Products
            </button>
          </div>
        )}
      </div>

      {/* Prominent Top KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5" data-testid="products-kpi-grid">
        {[
          { label: "Total Products", value: counts.all, sub: "Non-deleted SKUs", desc: "All active, draft, and archived footwear models in the catalog." },
          { label: "Active Products", value: counts.active, sub: "Live on storefront", desc: "Published models currently visible to shoppers." },
          { label: "Low Stock", value: counts.low, sub: `${counts.lowVariants} low variant SKUs`, desc: "Active models with at least one variant SKU at 1 to threshold pairs (0-stock SKUs are in Out of Stock).", tone: "text-[var(--status-warning-ink)]" },
          { label: "Out of Stock", value: counts.out, sub: "0 pairs left", desc: "Active models with no available stock needing restock.", tone: "text-[var(--status-danger-ink)]" },
          { label: "Drafts", value: counts.drafts, sub: "Hidden from buyers", desc: "Unpublished products awaiting completion or review." },
        ].map((k) => (
          <div key={k.label} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <p className="text-[12px] font-semibold text-[var(--text-secondary)]">{k.label}</p>
              <InfoTooltip title={k.label} description={k.desc} />
            </div>
            <p className={`text-[26px] font-bold font-mono-num tracking-[-0.02em] ${k.tone ?? ""}`}>
              {k.value}
            </p>
            <p className="text-[11.5px] text-[var(--text-muted)]">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* 4 Live-Counted Status Tabs */}
      <div
        role="tablist"
        aria-label="Product inventory tabs"
        className="flex flex-wrap gap-5 border-b border-[var(--border-subtle)]"
      >
        {(
          [
            { id: "all", label: "All Products", count: counts.all },
            { id: "low", label: "Low Stock Alerts", count: counts.low },
            { id: "out", label: "Out of Stock", count: counts.out },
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
              data-testid={`products-tab-${tab.id}`}
              onClick={() => setParam("stockStatus", tab.id === "all" ? "" : tab.id)}
              className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer font-mono-num ${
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

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Simplified Search + Single Filter Popover */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <AdminSearchAutocomplete
          ariaLabel="Search SKU or product name"
          value={q}
          onChange={(next) => setParam("q", next)}
          suggestions={visibleProducts.map(
            (p): AutocompleteSuggestion => ({
              id: `prd-${p.id}`,
              value: p.name,
              label: p.name,
              meta: `${p.skuBaseCode} · ${p.brand}`,
              keywords: [p.skuBaseCode, p.brand, p.activityCategory],
            })
          )}
          placeholder="Search SKU, product name, or brand..."
          testId="products-search-input"
          className="relative flex-1 min-w-[200px] max-w-[380px]"
        />
        <FilterPopover
          label="Filters"
          title="Products Filters"
          testId="products-filter-btn"
          activeCount={activeFilterCount}
          hasDraftChanges={
            serializeMultiParam(draftFilters.origins) !== originKey ||
            serializeMultiParam(draftFilters.genders) !== genderKey ||
            serializeMultiParam(draftFilters.brands) !== brandKey ||
            serializeMultiParam(draftFilters.activityCategories) !== categoryKey ||
            serializeMultiParam(draftFilters.stockStatuses) !== stockKey ||
            draftFilters.datePreset !== datePreset ||
            draftFilters.dateFrom !== dateFrom ||
            draftFilters.dateTo !== dateTo ||
            draftFilters.sort !== sortMode
          }
          onOpen={() => {
            setDateFilterError(null);
            setDraftFilters({
              origins: originFilters,
              genders: genderFilters,
              brands: brandFilters,
              activityCategories: categoryFilters,
              stockStatuses: stockFilters,
              datePreset,
              dateFrom,
              dateTo,
              sort: sortMode,
            });
          }}
          onApply={() => {
            if (
              draftFilters.datePreset === "custom" &&
              draftFilters.dateFrom &&
              draftFilters.dateTo &&
              draftFilters.dateFrom > draftFilters.dateTo
            ) {
              setDateFilterError("From date cannot be after To date.");
              return;
            }
            setDateFilterError(null);
            const next = new URLSearchParams(searchParams);
            const entries: Array<[string, string]> = [
              ["origin", serializeMultiParam(draftFilters.origins)],
              ["gender", serializeMultiParam(draftFilters.genders)],
              ["brand", serializeMultiParam(draftFilters.brands)],
              ["activityCategory", serializeMultiParam(draftFilters.activityCategories)],
              ["stockStatus", serializeMultiParam(draftFilters.stockStatuses)],
              ["datePreset", draftFilters.datePreset === "all" ? "" : draftFilters.datePreset],
              ["dateFrom", draftFilters.datePreset === "custom" ? draftFilters.dateFrom : ""],
              ["dateTo", draftFilters.datePreset === "custom" ? draftFilters.dateTo : ""],
              ["sort", draftFilters.sort === "default" ? "" : draftFilters.sort],
            ];
            for (const [k, v] of entries) {
              if (v) next.set(k, v);
              else next.delete(k);
            }
            setSearchParams(next, { replace: true });
          }}
          onReset={() => {
            setDateFilterError(null);
            setDraftFilters({
              origins: [],
              genders: [],
              brands: [],
              activityCategories: [],
              stockStatuses: [],
              datePreset: "all",
              dateFrom: "",
              dateTo: "",
              sort: "default",
            });
            setSearchParams({}, { replace: true });
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="products-filter-date-preset" className="font-medium block">
              Date Added
            </label>
            <select
              id="products-filter-date-preset"
              data-testid="products-filter-date-preset"
              value={draftFilters.datePreset}
              onChange={(e) => {
                const nextPreset = e.target.value as "all" | "7d" | "30d" | "custom";
                setDateFilterError(null);
                setDraftFilters((d) => ({
                  ...d,
                  datePreset: nextPreset,
                  ...(nextPreset !== "custom" ? { dateFrom: "", dateTo: "" } : {}),
                }));
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            >
              <option value="all">All Time</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>
            {draftFilters.datePreset === "custom" && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="block text-[11.5px] text-[var(--text-secondary)]">
                  <span className="block mb-0.5">From</span>
                  <input
                    type="date"
                    data-testid="products-filter-date-from"
                    value={draftFilters.dateFrom}
                    onChange={(e) => {
                      setDateFilterError(null);
                      setDraftFilters((d) => ({ ...d, dateFrom: e.target.value }));
                    }}
                    className="w-full h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-mono-num"
                  />
                </label>
                <label className="block text-[11.5px] text-[var(--text-secondary)]">
                  <span className="block mb-0.5">To</span>
                  <input
                    type="date"
                    data-testid="products-filter-date-to"
                    value={draftFilters.dateTo}
                    onChange={(e) => {
                      setDateFilterError(null);
                      setDraftFilters((d) => ({ ...d, dateTo: e.target.value }));
                    }}
                    className="w-full h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-mono-num"
                  />
                </label>
              </div>
            )}
            {dateFilterError && (
              <p role="alert" className="text-[11.5px] font-medium text-[var(--status-danger-ink)]">
                {dateFilterError}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="products-filter-sort" className="font-medium block">
              Sort Order
            </label>
            <select
              id="products-filter-sort"
              data-testid="products-filter-sort"
              value={draftFilters.sort}
              onChange={(e) =>
                setDraftFilters((d) => ({
                  ...d,
                  sort: e.target.value as "default" | "recently_added",
                }))
              }
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            >
              <option value="default">Default</option>
              <option value="recently_added">Recently Added (Newest first)</option>
            </select>
          </div>
          <FilterChecklistGroup
            label="Origin"
            testIdPrefix="products-filter-origin"
            selected={draftFilters.origins}
            onChange={(origins) => setDraftFilters((d) => ({ ...d, origins }))}
            options={[
              { value: "local", label: "Local Indonesian" },
              { value: "imported", label: "Imported Global" },
            ]}
          />
          <FilterChecklistGroup
            label="Fit"
            testIdPrefix="products-filter-gender"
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
            label="Brand"
            testIdPrefix="products-filter-brand"
            selected={draftFilters.brands}
            onChange={(brands) => setDraftFilters((d) => ({ ...d, brands }))}
            options={brandOptions.map((b) => ({ value: b, label: b }))}
          />
          <FilterChecklistGroup
            label="Category"
            testIdPrefix="products-filter-category"
            selected={draftFilters.activityCategories}
            onChange={(activityCategories) =>
              setDraftFilters((d) => ({ ...d, activityCategories }))
            }
            options={ACTIVITY_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
          />
          <FilterChecklistGroup
            label="Stock Level / Status"
            testIdPrefix="products-filter-stock"
            selected={draftFilters.stockStatuses}
            onChange={(stockStatuses) => setDraftFilters((d) => ({ ...d, stockStatuses }))}
            options={[
              { value: "in_stock", label: "In Stock" },
              { value: "low", label: "Low Stock (1..threshold)" },
              { value: "out", label: "Out of Stock" },
              { value: "drafts", label: "Drafts" },
              { value: "archived", label: "Archived" },
            ]}
          />
        </FilterPopover>
      </div>

      {pageRows.length === 0 ? (
        <SneakerEmptyState
          title="No products match filters"
          description="Reset search, tab, or facet filters to view catalog items."
        />
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
          <div tabIndex={0} role="region" aria-label="Products inventory table" className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
                <tr>
                  <th className="py-3 px-4 font-semibold">SKU</th>
                  <th className="py-3 px-4 font-semibold">Model</th>
                  <th className="py-3 px-4 font-semibold">Origin / Fit / Category</th>
                  <th className="py-3 px-4 font-semibold text-right">Base Price</th>
                  <th className="py-3 px-4 font-semibold">Stock Alert</th>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Created Date</th>
                  {canWrite && <th className="py-3 px-4 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pageRows.map((p) => {
                  const stockSum = getProductStockSummary(p.variants);
                  const menuOpen = openMenuId === p.id;
                  return (
                    <tr key={p.id} className="h-[58px] hover:bg-[var(--bg-surface)]">
                      <td className="px-4 font-mono text-[12px] font-semibold whitespace-nowrap">
                        {p.skuBaseCode}
                      </td>
                      <td className="px-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={toOpsPreviewImageUrl(p.images[0])}
                            alt=""
                            width={36}
                            height={36}
                            className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                          />
                          <span className="font-medium truncate max-w-[230px]">
                            {p.name}
                          </span>
                          {p.isDraft && <StatusBadge tone="neutral">Draft</StatusBadge>}
                          {p.archivedAt && <StatusBadge tone="neutral">Archived</StatusBadge>}
                        </div>
                      </td>
                      <td className="px-4 text-[var(--text-secondary)] whitespace-nowrap">
                        <span className="capitalize">
                          {p.brandOrigin} · {p.gender}
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          {ACTIVITY_CATEGORY_LABELS[p.activityCategory] ?? p.activityCategory}
                        </span>
                      </td>
                      <td className="px-4 font-mono-num text-right whitespace-nowrap font-semibold">
                        {formatIdr(p.variants[0]?.priceIdr ?? 0)}
                      </td>
                      <td className="px-4 whitespace-nowrap">
                        <StatusBadge tone={stockSum.tone}>{stockSum.label}</StatusBadge>
                      </td>
                      <td
                        data-testid={`product-created-at-${p.skuBaseCode}`}
                        data-created-at={p.createdAt ?? ""}
                        className="px-4 font-mono-num tabular-nums text-[12px] text-[var(--text-secondary)] whitespace-nowrap"
                      >
                        {p.createdAt ? formatDateWib(p.createdAt, true) : "—"}
                      </td>
                      {canWrite && (
                        <td className="px-4 text-right whitespace-nowrap">
                          <button
                            ref={(el) => {
                              if (el) menuTriggerRefs.current.set(p.id, el);
                              else menuTriggerRefs.current.delete(p.id);
                            }}
                            type="button"
                            aria-label={`Actions for ${p.skuBaseCode}`}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            data-testid={`product-actions-${p.skuBaseCode}`}
                            onClick={() => {
                              if (menuOpen) closeMenu(false);
                              else setOpenMenuId(p.id);
                            }}
                            className="w-8 h-8 rounded-[var(--radius-md)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
                          >
                            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
            <span className="font-mono-num">
              Showing {pageStart + 1}–{Math.min(pageStart + rowsPerPage, sortedFiltered.length)} of{" "}
              {sortedFiltered.length} products
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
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
                aria-label="Next page"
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
                aria-label="Rows per page"
                className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>
        </div>
      )}

      {confirmMode?.kind === "archive" && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmMode(null)}
          title={`${confirmMode.product.archivedAt ? "Restore" : "Delete"} ${confirmMode.product.skuBaseCode}`}
          description="Ordered products are soft-deleted only; historical receipts remain intact."
          expectedToken={confirmMode.product.skuBaseCode}
          risk="destructive"
          diffs={[
            {
              field: "visibility",
              before: confirmMode.product.archivedAt ? "soft-deleted" : "active",
              after: confirmMode.product.archivedAt ? "active" : "soft-deleted (hidden)",
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.archiveProduct(
                  confirmMode.product.id,
                  typedToken,
                  Boolean(confirmMode.product.archivedAt)
                );
                await refreshProducts();
                setToast(`Updated ${confirmMode.product.skuBaseCode}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Archive action failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = archiveProductMock({
              product: confirmMode.product,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            upsertProduct(
              {
                ...res.product,
                deletedAt: res.product.archivedAt ? res.product.archivedAt : null,
              },
              res.audit
            );
            setToast(`Updated ${res.product.skuBaseCode} (${res.audit.action}).`);
          }}
        />
      )}
      {activeMenuProduct && menuPos &&
        createPortal(
          <div
            ref={menuPortalRef}
            role="menu"
            aria-label={`More actions for ${activeMenuProduct.skuBaseCode}`}
            data-testid={`product-actions-menu-${activeMenuProduct.skuBaseCode}`}
            className="fixed z-[75] w-56 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] p-1.5 text-left text-[13px] transition-none"
            style={{
              top: menuPos.top,
              left: menuPos.left,
              boxShadow: "var(--shadow-float)",
            }}
          >
            <div className="px-2.5 py-1.5 mb-1 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)] truncate">
                {activeMenuProduct.skuBaseCode}
              </span>
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {activeMenuProduct.variants.length}{" "}
                {activeMenuProduct.variants.length === 1 ? "variant" : "variants"}
              </span>
            </div>
            <button
              type="button"
              role="menuitem"
              data-testid={`product-edit-${activeMenuProduct.skuBaseCode}`}
              onClick={() => openEditModal(activeMenuProduct)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-md)] hover:bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] cursor-pointer transition-none"
            >
              <Pencil className="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
              <span>Edit Product</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid={`product-toggle-draft-${activeMenuProduct.skuBaseCode}`}
              onClick={() => void handleToggleDraft(activeMenuProduct)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-md)] hover:bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] cursor-pointer transition-none"
            >
              {activeMenuProduct.isDraft ? (
                <Eye className="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
              ) : (
                <EyeOff className="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
              )}
              <span>{activeMenuProduct.isDraft ? "Publish Product" : "Move to Draft"}</span>
            </button>
            <div className="my-1.5 border-t border-[var(--border-subtle)]" role="separator" />
            <button
              type="button"
              role="menuitem"
              data-testid={`product-delete-${activeMenuProduct.skuBaseCode}`}
              onClick={() => {
                const target = activeMenuProduct;
                closeMenu(false);
                setConfirmMode({ kind: "archive", product: target });
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-md)] hover:bg-[var(--status-danger-bg)] font-semibold text-[var(--status-danger-ink)] cursor-pointer transition-none"
            >
              {activeMenuProduct.archivedAt ? (
                <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{activeMenuProduct.archivedAt ? "Restore Product" : "Archive / Delete"}</span>
            </button>
          </div>,
          document.body
        )}
      <ProductEditorModal
        open={productModalOpen}
        onClose={() => {
          setProductModalOpen(false);
          resetProductDraft();
          addTriggerRef.current?.focus();
        }}
        onSaved={() => {
          setProductModalOpen(false);
          setToast("Product saved to catalog.");
          addTriggerRef.current?.focus();
        }}
      />
    </div>
  );
}
