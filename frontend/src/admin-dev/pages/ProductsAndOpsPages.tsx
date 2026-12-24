import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Settings2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Coupon, Courier } from "@aus/shared/contracts/checkout";
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_CATEGORY_LABELS,
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
} from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  StatusBadge,
  UiStatePreviewBar,
  ValidationSummary,
  PermissionGuardCard,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import type { OpsFlashSale, OpsProduct, OpsReturn, ReturnPolicy } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import {
  archiveProductMock,
  commitBulkCsvMock,
  createAuditEntry,
  CSV_TEMPLATE_HEADER,
  decideReturnRequestMock,
  parseBulkProductCsv,
  saveCouponMock,
  saveCourierMock,
  saveFlashSaleMock,
  upsertProductMock,
} from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { buildCsv, downloadCsvFile } from "../utils/csv";
import { getProductStockSummary } from "../utils/opsHelpers";

const SAMPLE_VALID_CSV = `${CSV_TEMPLATE_HEADER}
PRD-NEW-RUN-01,Specs Accelerator Light,Specs,local,men,Crimson/White,42,549000,18,5`;

const SAMPLE_INVALID_CSV = `${CSV_TEMPLATE_HEADER}
PRD-NEW-RUN-01,Specs Accelerator Light,Specs,local,men,Crimson/White,42,549000,18,5
BAD-ROW-02,Malformed Sample,Compass,local,adult,Black/White,55,-100,4,5`;

type ProductTab = "all" | "low" | "out" | "drafts";

export function AdminProductsPage() {
  const {
    role,
    staffUser,
    products,
    upsertProduct,
    importProductsBatch,
    productDraft,
    updateProductDraft,
    resetProductDraft,
    appendAudit,
    liveMode,
    refreshProducts,
  } = useOps();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const origin = searchParams.get("origin") || "";
  const genderFilter = searchParams.get("gender") || "";
  const categoryFilter = searchParams.get("activityCategory") || "";
  const stockStatus = searchParams.get("stockStatus") || "";

  const activeTab: ProductTab =
    stockStatus === "low" || stockStatus === "out" || stockStatus === "drafts"
      ? stockStatus
      : "all";

  const [showForm, setShowForm] = useState(
    Boolean(productDraft.name || productDraft.skuBaseCode)
  );
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(SAMPLE_INVALID_CSV);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [confirmMode, setConfirmMode] = useState<
    | { kind: "product" }
    | { kind: "archive"; product: OpsProduct }
    | { kind: "csv" }
    | null
  >(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [q, origin, genderFilter, categoryFilter, stockStatus, rowsPerPage]);

  useEffect(() => {
    if (!openMenuId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openMenuId]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const existingSkus = products.map((p) => p.skuBaseCode);
  const csvPreview = parseBulkProductCsv(csvText, existingSkus);

  const visibleProducts = products.filter((p) => !p.deletedAt);
  const counts = {
    all: visibleProducts.length,
    low: visibleProducts.filter(
      (p) => !p.isDraft && getProductStockSummary(p.variants).status === "low"
    ).length,
    out: visibleProducts.filter(
      (p) => !p.isDraft && getProductStockSummary(p.variants).status === "out"
    ).length,
    drafts: visibleProducts.filter((p) => Boolean(p.isDraft)).length,
  };

  const filtered = visibleProducts.filter((p) => {
    if (origin && p.brandOrigin !== origin) return false;
    if (genderFilter && p.gender !== genderFilter) return false;
    if (categoryFilter && p.activityCategory !== categoryFilter) return false;
    const stockSum = getProductStockSummary(p.variants);
    if (stockStatus === "low" && (p.isDraft || stockSum.status !== "low")) return false;
    if (stockStatus === "out" && (p.isDraft || stockSum.status !== "out")) return false;
    if (stockStatus === "drafts" && !p.isDraft) return false;
    if (stockStatus === "archived" && !p.archivedAt) return false;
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

  const totalPages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * rowsPerPage;
  const pageRows = filtered.slice(pageStart, pageStart + rowsPerPage);

  const canWrite = role !== "developer";
  const hasFilters = Boolean(q || origin || genderFilter || categoryFilter || stockStatus);
  const activeEditingProduct = productDraft.editingProductId
    ? products.find((p) => p.id === productDraft.editingProductId)
    : undefined;

  const handleExportCatalog = async () => {
    if (liveMode) {
      try {
        const csv = await opsLiveApi.exportCatalogCsv();
        downloadCsvFile("aus-catalog.csv", csv);
        setToast("Catalog CSV exported (formula-safe).");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Catalog export failed.");
      }
      return;
    }
    const csv = buildCsv(
      [
        "skuBaseCode",
        "name",
        "brand",
        "brandOrigin",
        "gender",
        "activityCategory",
        "status",
        "basePriceIdr",
        "totalStock",
      ],
      filtered.map((p) => [
        p.skuBaseCode,
        p.name,
        p.brand,
        p.brandOrigin,
        p.gender,
        p.activityCategory,
        p.archivedAt ? "archived" : p.isDraft ? "draft" : "active",
        p.variants[0]?.priceIdr ?? 0,
        p.variants.reduce((s, v) => s + v.stockAvailable, 0),
      ])
    );
    downloadCsvFile("aus-catalog.csv", csv);
    if (staffUser) {
      appendAudit(
        createAuditEntry(
          "products",
          "CATALOG_EXPORTED",
          staffUser,
          `EXPORT (${filtered.length} SKUs)`,
          "—",
          "Sanitized CSV downloaded"
        )
      );
    }
    setToast(`Exported ${filtered.length} SKU(s) to sanitized CSV.`);
  };

  const handleToggleDraft = async (p: OpsProduct) => {
    setOpenMenuId(null);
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
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Products &amp; Inventory
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Master catalog management, CSV bulk validator, soft-delete, and low-stock alerts (≤ 5 pairs).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="products-export-csv-btn"
            onClick={() => void handleExportCatalog()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export Catalog
          </button>
          {canWrite && (
            <>
              <button
                type="button"
                onClick={() => setCsvOpen((v) => !v)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                Import CSV
              </button>
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add Product
              </button>
            </>
          )}
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
        </div>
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

      {csvOpen && canWrite && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--brand-link-aa)]" aria-hidden="true" />
              Bulk CSV Dry-Run Validation Preview
            </h2>
            <StatusBadge tone={csvPreview.canCommit ? "success" : "warning"}>
              {csvPreview.canCommit
                ? `${csvPreview.validRows.length} Valid Row(s) Ready`
                : `${csvPreview.errors.length} Error(s) Flagged`}
            </StatusBadge>
          </div>
          <div className="flex flex-wrap gap-2 text-[12px]">
            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_VALID_CSV)}
              className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
            >
              Load Valid Sample
            </button>
            <button
              type="button"
              onClick={() => setCsvText(SAMPLE_INVALID_CSV)}
              className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
            >
              Load Malformed Sample
            </button>
            <label className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] inline-flex items-center cursor-pointer">
              Upload .csv
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  file.text().then((txt) => setCsvText(txt));
                }}
              />
            </label>
          </div>
          <textarea
            rows={4}
            aria-label="Bulk CSV content"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[12px]"
          />
          <div className="text-[12px] font-mono rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1 max-h-[140px] overflow-y-auto">
            {csvPreview.validRows.map((r) => (
              <p key={r.rowNumber} className="text-[var(--status-success-ink)]">
                Row {r.rowNumber} OK · {r.skuBaseCode} · EU {r.sizeEu} · {formatIdr(r.priceIdr)} · Stock {r.stockAvailable}
              </p>
            ))}
            {csvPreview.errors.map((err, i) => (
              <p key={i} className="text-[var(--status-danger-ink)]">
                Row {err.rowNumber} ERR [{err.column}] · {err.message}
              </p>
            ))}
          </div>
          <button
            type="button"
            disabled={!csvPreview.canCommit}
            onClick={() => setConfirmMode({ kind: "csv" })}
            className={`h-9 px-4 rounded-[var(--radius-md)] text-[13px] font-semibold ${
              csvPreview.canCommit
                ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] cursor-pointer"
                : "bg-[var(--bg-muted)] text-[var(--text-muted)] cursor-not-allowed"
            }`}
          >
            Commit Valid Rows (Typed Token: IMPORT-CSV)
          </button>
        </section>
      )}

      {showForm && canWrite && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold">
              {activeEditingProduct
                ? `Edit Product · ${activeEditingProduct.skuBaseCode}`
                : "Add New Product"}
            </h2>
            <StatusBadge tone="info">Draft auto-saved (non-sensitive)</StatusBadge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
            <div>
              <label htmlFor="prod-name" className="block text-[12px] font-medium mb-1">
                Product Name
              </label>
              <input
                id="prod-name"
                data-testid="product-draft-name"
                value={productDraft.name}
                onChange={(e) => updateProductDraft({ name: e.target.value })}
                placeholder="e.g., Compass Gazelle Low Black White"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div>
              <label htmlFor="prod-brand" className="block text-[12px] font-medium mb-1">
                Brand
              </label>
              <input
                id="prod-brand"
                value={productDraft.brand}
                onChange={(e) => updateProductDraft({ brand: e.target.value })}
                placeholder="Select or enter brand, e.g., Compass / Nike"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div>
              <label htmlFor="prod-sku" className="block text-[12px] font-medium mb-1">
                SKU Base Code
              </label>
              <input
                id="prod-sku"
                value={productDraft.skuBaseCode}
                onChange={(e) =>
                  updateProductDraft({ skuBaseCode: e.target.value.toUpperCase() })
                }
                placeholder="e.g., CMP-GZL-LW-BW"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </div>
            <div>
              <label htmlFor="prod-origin" className="block text-[12px] font-medium mb-1">
                Brand Origin
              </label>
              <select
                id="prod-origin"
                value={productDraft.brandOrigin}
                onChange={(e) =>
                  updateProductDraft({ brandOrigin: e.target.value as BrandOrigin })
                }
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="local">Local Indonesian</option>
                <option value="imported">Imported Global</option>
              </select>
            </div>
            <div>
              <label htmlFor="prod-gender" className="block text-[12px] font-medium mb-1">
                Fit
              </label>
              <select
                id="prod-gender"
                value={productDraft.gender}
                onChange={(e) =>
                  updateProductDraft({ gender: e.target.value as Gender })
                }
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="men">Men</option>
                <option value="women">Women</option>
                <option value="unisex">Unisex</option>
                <option value="kids">Kids</option>
              </select>
            </div>
            <div>
              <label htmlFor="prod-activity" className="block text-[12px] font-medium mb-1">
                Activity Category
              </label>
              <select
                id="prod-activity"
                value={productDraft.activityCategory}
                onChange={(e) =>
                  updateProductDraft({
                    activityCategory: e.target.value as ActivityCategory,
                  })
                }
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                {ACTIVITY_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prod-weight" className="block text-[12px] font-medium mb-1">
                Weight (grams)
              </label>
              <input
                id="prod-weight"
                value={productDraft.weightGrams}
                onChange={(e) => updateProductDraft({ weightGrams: e.target.value })}
                placeholder="e.g., 950"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="prod-colorway" className="block text-[12px] font-medium mb-1">
                Variant Colorway
              </label>
              <input
                id="prod-colorway"
                value={productDraft.colorway}
                onChange={(e) => updateProductDraft({ colorway: e.target.value })}
                placeholder="e.g., Black/White"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div>
              <label htmlFor="prod-size" className="block text-[12px] font-medium mb-1">
                EU Size
              </label>
              <input
                id="prod-size"
                value={productDraft.sizeEu}
                onChange={(e) => updateProductDraft({ sizeEu: e.target.value })}
                placeholder="e.g., 42"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="prod-price" className="block text-[12px] font-medium mb-1">
                Price (IDR)
              </label>
              <input
                id="prod-price"
                value={productDraft.priceIdr}
                onChange={(e) => updateProductDraft({ priceIdr: e.target.value })}
                placeholder="e.g., 438000"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="prod-stock" className="block text-[12px] font-medium mb-1">
                Stock Available
              </label>
              <input
                id="prod-stock"
                value={productDraft.stockAvailable}
                onChange={(e) => updateProductDraft({ stockAvailable: e.target.value })}
                placeholder="e.g., 25"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="prod-lowstock" className="block text-[12px] font-medium mb-1">
                Low-Stock Threshold
              </label>
              <input
                id="prod-lowstock"
                value={productDraft.lowStockThreshold}
                onChange={(e) =>
                  updateProductDraft({ lowStockThreshold: e.target.value })
                }
                placeholder="e.g., 5"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="prod-desc" className="block text-[12px] font-medium mb-1">
                Description
              </label>
              <textarea
                id="prod-desc"
                rows={2}
                value={productDraft.description}
                onChange={(e) => updateProductDraft({ description: e.target.value })}
                placeholder="Material, sole type, fit guidance, box contents..."
                className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-[13px] font-medium cursor-pointer sm:col-span-2">
              <input
                type="checkbox"
                checked={Boolean(productDraft.isDraft)}
                onChange={(e) => updateProductDraft({ isDraft: e.target.checked })}
                className="w-4 h-4 accent-[var(--brand-primary-aa)]"
              />
              Save as Draft (hidden from customer storefront until published)
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                resetProductDraft();
                setShowForm(false);
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] cursor-pointer"
            >
              Cancel &amp; Clear Draft
            </button>
            <button
              type="button"
              onClick={() => {
                if (!productDraft.skuBaseCode.trim()) {
                  setErrorMsg("Enter a SKU Base Code before saving.");
                  return;
                }
                setErrorMsg(null);
                setConfirmMode({ kind: "product" });
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
            >
              Save Product (Typed Double-Confirm)
            </button>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search SKU or product name"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search SKU, product name, or brand..."
            className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          />
        </div>
        <select
          aria-label="Filter product origin"
          value={origin}
          onChange={(e) => setParam("origin", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">All Origins</option>
          <option value="local">Local Indonesian</option>
          <option value="imported">Imported Global</option>
        </select>
        <select
          aria-label="Filter product gender"
          value={genderFilter}
          onChange={(e) => setParam("gender", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">All Fits</option>
          <option value="men">Men</option>
          <option value="women">Women</option>
          <option value="unisex">Unisex</option>
          <option value="kids">Kids</option>
        </select>
        <select
          aria-label="Filter product category"
          value={categoryFilter}
          onChange={(e) => setParam("activityCategory", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">All Categories</option>
          {ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter stock alert"
          value={stockStatus}
          onChange={(e) => setParam("stockStatus", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">All Stock</option>
          <option value="low">Low Stock (≤ 5)</option>
          <option value="out">Out of Stock</option>
          <option value="drafts">Drafts</option>
          <option value="archived">Archived</option>
        </select>
        {hasFilters && (
          <button
            type="button"
            onClick={() => setSearchParams({}, { replace: true })}
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
          >
            Reset Filters
          </button>
        )}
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
                            src={p.images[0]}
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
                      {canWrite && (
                        <td className="px-4 text-right whitespace-nowrap relative">
                          <button
                            type="button"
                            aria-label={`Actions for ${p.skuBaseCode}`}
                            aria-expanded={menuOpen}
                            data-testid={`product-actions-${p.skuBaseCode}`}
                            onClick={() => setOpenMenuId(menuOpen ? null : p.id)}
                            className="w-8 h-8 rounded-[var(--radius-md)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
                          >
                            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                          </button>
                          {menuOpen && (
                            <div
                              role="menu"
                              className="absolute right-4 top-12 w-44 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 z-30 text-left text-[12.5px]"
                              style={{ boxShadow: "var(--shadow-float)" }}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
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
                                    isDraft: Boolean(p.isDraft),
                                  });
                                  setShowForm(true);
                                }}
                                className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] font-medium cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleToggleDraft(p)}
                                className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] font-medium cursor-pointer"
                              >
                                {p.isDraft ? "Publish Product" : "Move to Draft"}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setConfirmMode({ kind: "archive", product: p });
                                }}
                                className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] font-semibold text-[var(--status-danger-ink)] cursor-pointer"
                              >
                                {p.archivedAt ? "Restore" : "Soft-Delete"}
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
            <span className="font-mono-num">
              Showing {pageStart + 1}–{Math.min(pageStart + rowsPerPage, filtered.length)} of{" "}
              {filtered.length} products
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

      <TypedConfirmCrudModal
        open={confirmMode?.kind === "product"}
        onClose={() => setConfirmMode(null)}
        title="Confirm Product Save"
        description="Requires exact SKU Base Code before committing catalog mutation."
        expectedToken={productDraft.skuBaseCode.trim().toUpperCase() || "SKU"}
        diffs={[
          {
            field: "skuBaseCode",
            before: activeEditingProduct?.skuBaseCode ?? "—",
            after: productDraft.skuBaseCode.trim().toUpperCase(),
          },
          {
            field: "name",
            before: activeEditingProduct?.name ?? "—",
            after: productDraft.name || "—",
          },
          {
            field: "status",
            before: activeEditingProduct?.isDraft ? "draft" : "active",
            after: productDraft.isDraft ? "draft" : "active",
          },
        ]}
        onConfirm={async (typedToken) => {
          if (liveMode) {
            try {
              const payload = {
                skuBaseCode: productDraft.skuBaseCode.trim().toUpperCase(),
                name: productDraft.name.trim(),
                brand: productDraft.brand.trim(),
                brandOrigin: productDraft.brandOrigin,
                gender: productDraft.gender,
                activityCategory: productDraft.activityCategory,
                description: productDraft.description.trim(),
                weightGrams: Number(productDraft.weightGrams) || 700,
                isDraft: Boolean(productDraft.isDraft),
                variants: [
                  {
                    colorway: productDraft.colorway.trim() || "Default",
                    sizeEu: Number(productDraft.sizeEu) || 42,
                    priceIdr: Number(productDraft.priceIdr) || 499000,
                    stockAvailable: Number(productDraft.stockAvailable) || 10,
                    lowStockThreshold: Number(productDraft.lowStockThreshold) || 5,
                  },
                ],
              };
              if (activeEditingProduct) {
                await opsLiveApi.updateProduct(activeEditingProduct.id, payload, typedToken);
              } else {
                await opsLiveApi.createProduct(payload, typedToken);
              }
              await refreshProducts();
              setErrorMsg(null);
              resetProductDraft();
              setShowForm(false);
              setToast(`Saved ${payload.skuBaseCode}.`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Product save failed.");
            }
            return;
          }
          if (!staffUser) return;
          const res = upsertProductMock({
            draft: productDraft,
            existing: activeEditingProduct,
            typedConfirmationToken: typedToken,
            actor: staffUser,
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setErrorMsg(null);
          upsertProduct({ ...res.product, isDraft: Boolean(productDraft.isDraft) }, res.audit);
          resetProductDraft();
          setShowForm(false);
          setToast(`Saved ${res.product.skuBaseCode} & logged ${res.audit.action}.`);
        }}
      />

      {confirmMode?.kind === "archive" && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmMode(null)}
          title={`${confirmMode.product.archivedAt ? "Restore" : "Soft-Delete"} ${confirmMode.product.skuBaseCode}`}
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

      <TypedConfirmCrudModal
        open={confirmMode?.kind === "csv"}
        onClose={() => setConfirmMode(null)}
        title="Commit Bulk CSV Import"
        description="Validates and commits rows atomically inside a single transaction."
        expectedToken="IMPORT-CSV"
        diffs={[
          {
            field: "validRows",
            before: "0",
            after: `${csvPreview.validRows.length} row(s)`,
          },
          { field: "auditEvent", before: "—", after: "CSV_IMPORT_COMMITTED" },
        ]}
        onConfirm={async (typedToken) => {
          if (liveMode) {
            try {
              await opsLiveApi.bulkCsvCommit(csvText, typedToken);
              await refreshProducts();
              setErrorMsg(null);
              setCsvOpen(false);
              setToast("Bulk CSV committed cleanly.");
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "CSV import failed.");
            }
            return;
          }
          if (!staffUser) return;
          const res = commitBulkCsvMock({
            csvText,
            existingSkus,
            typedConfirmationToken: typedToken,
            actor: staffUser,
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setErrorMsg(null);
          importProductsBatch(res.products, res.audit);
          setCsvOpen(false);
          setToast(`Imported ${res.products.length} SKU(s) cleanly.`);
        }}
      />
    </div>
  );
}

type ReturnTab = "all" | "pending_review" | "approved" | "in_transit" | "completed" | "rejected";

export function AdminReturnsPage() {
  const {
    liveMode,
    role,
    staffUser,
    returns,
    orders,
    updateReturn,
    createReturn,
    returnPolicy,
    saveReturnPolicy,
    appendAudit,
    refreshReturns,
  } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "";
  const typeFilter = searchParams.get("type") || "";
  const timeframe = searchParams.get("timeframe") || "30d";

  const activeTab: ReturnTab =
    statusFilter === "pending_review" ||
    statusFilter === "approved" ||
    statusFilter === "in_transit" ||
    statusFilter === "completed" ||
    statusFilter === "rejected"
      ? statusFilter
      : "all";

  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<ReturnPolicy>(returnPolicy);
  const [newReturnOpen, setNewReturnOpen] = useState(false);
  const [newOrderCode, setNewOrderCode] = useState(
    orders.find((o) => o.status === "delivered")?.lookupCode ?? ""
  );
  const [newType, setNewType] = useState<"size_exchange" | "refund">("size_exchange");
  const [newReason, setNewReason] = useState("");
  const [detailReturn, setDetailReturn] = useState<OpsReturn | null>(null);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const [confirmItem, setConfirmItem] = useState<{
    req: OpsReturn;
    nextStatus: "approved" | "rejected" | "completed";
  } | null>(null);
  const [confirmPolicy, setConfirmPolicy] = useState(false);
  const [confirmCreateReturn, setConfirmCreateReturn] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPolicyDraft(returnPolicy);
  }, [returnPolicy, policyOpen]);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const counts = {
    all: returns.length,
    pending_review: returns.filter((r) => r.status === "pending_review").length,
    approved: returns.filter((r) => r.status === "approved").length,
    in_transit: returns.filter((r) => r.status === "in_transit").length,
    completed: returns.filter((r) => r.status === "completed").length,
    rejected: returns.filter((r) => r.status === "rejected").length,
  };

  const filtered = returns.filter((r) => {
    if (statusFilter && r.status !== statusFilter) return false;
    if (typeFilter && r.type !== typeFilter) return false;
    if (timeframe !== "all") {
      const days = timeframe === "7d" ? 7 : timeframe === "30d" ? 30 : 90;
      const cutoff = new Date("2026-12-24T00:00:00Z").getTime() - days * 86_400_000;
      if (Date.parse(r.createdAt) < cutoff) return false;
    }
    if (
      q.trim() &&
      !r.code.toLowerCase().includes(q.toLowerCase()) &&
      !r.orderCode.toLowerCase().includes(q.toLowerCase()) &&
      !r.item.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * rowsPerPage;
  const pageRows = filtered.slice(pageStart, pageStart + rowsPerPage);

  const canWrite = role !== "developer";

  const handleExportReturns = async () => {
    if (liveMode) {
      try {
        const csv = await opsLiveApi.exportReturnsCsv();
        downloadCsvFile("aus-returns-report.csv", csv);
        setToast("Returns CSV exported (formula-safe).");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Returns export failed.");
      }
      return;
    }
    const csv = buildCsv(
      ["returnCode", "orderCode", "type", "item", "province", "reason", "status", "createdAtWib"],
      filtered.map((r) => [
        r.code,
        r.orderCode,
        r.type,
        r.item,
        r.province ?? "Protected",
        r.reason,
        r.status,
        formatDateWib(r.createdAt, true),
      ])
    );
    downloadCsvFile("aus-returns-report.csv", csv);
    if (staffUser) {
      appendAudit(
        createAuditEntry(
          "orders",
          "RETURNS_EXPORTED",
          staffUser,
          `EXPORT (${filtered.length} rows)`,
          "—",
          "Sanitized CSV downloaded"
        )
      );
    }
    setToast(`Exported ${filtered.length} return request(s) to sanitized CSV.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Returns &amp; Size Exchanges
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Manage customer return requests, size exchanges, and refund claims within the {returnPolicy.windowDays}-day post-delivery window.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="returns-policy-btn"
            onClick={() => setPolicyOpen(true)}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" />
            Return Policy Settings
          </button>
          <button
            type="button"
            data-testid="returns-export-btn"
            onClick={() => void handleExportReturns()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export Reports
          </button>
          {canWrite && (
            <button
              type="button"
              data-testid="returns-new-btn"
              onClick={() => {
                setErrorMsg(null);
                setNewReturnOpen(true);
              }}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Process New Return
            </button>
          )}
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: "Pending Review",
            value: counts.pending_review,
            sub: "Requires action",
            tone: "warning" as const,
            badge: "Review",
          },
          {
            label: "Approved / Processing",
            value: counts.approved,
            sub: "In progress",
            tone: "info" as const,
            badge: "Status",
          },
          {
            label: "Exchange in Transit",
            value: counts.in_transit,
            sub: "Courier dispatched",
            tone: "info" as const,
            badge: "Transit",
          },
          {
            label: "Completed & Refunded",
            value: counts.completed,
            sub: "Last 30 days",
            tone: "success" as const,
            badge: "Done",
          },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4 space-y-1"
          >
            <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
              <span>{k.label}</span>
              <StatusBadge tone={k.tone}>{k.badge}</StatusBadge>
            </div>
            <p className="font-mono-num text-[24px] font-extrabold">{k.value}</p>
            <p className="text-[11.5px] text-[var(--text-muted)]">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* 6 Status Tabs */}
      <div
        role="tablist"
        aria-label="Returns status tabs"
        className="flex flex-wrap gap-5 border-b border-[var(--border-subtle)]"
      >
        {(
          [
            { id: "all", label: "All Requests", count: counts.all },
            { id: "pending_review", label: "Pending Review", count: counts.pending_review },
            { id: "approved", label: "Approved", count: counts.approved },
            { id: "in_transit", label: "In Transit", count: counts.in_transit },
            { id: "completed", label: "Completed", count: counts.completed },
            { id: "rejected", label: "Rejected", count: counts.rejected },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`returns-tab-${tab.id}`}
              onClick={() => setParam("status", tab.id === "all" ? "" : tab.id)}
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

      {/* Filter Bar */}
      <div className="flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search return code or order ID"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search by Return Code, Order ID, or item..."
            className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          />
        </div>
        <select
          aria-label="Filter return type"
          value={typeFilter}
          onChange={(e) => setParam("type", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">Type: All Types</option>
          <option value="size_exchange">Size Exchange</option>
          <option value="refund">Refund</option>
        </select>
        <select
          aria-label="Filter return status"
          value={statusFilter}
          onChange={(e) => setParam("status", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="">Status: All Statuses</option>
          <option value="pending_review">Pending Review</option>
          <option value="approved">Approved</option>
          <option value="in_transit">In Transit</option>
          <option value="completed">Completed</option>
          <option value="rejected">Rejected</option>
        </select>
        <select
          aria-label="Filter return timeframe"
          value={timeframe}
          onChange={(e) => setParam("timeframe", e.target.value)}
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="30d">Timeframe: Last 30 Days</option>
          <option value="7d">Timeframe: Last 7 Days</option>
          <option value="90d">Timeframe: Last 90 Days</option>
          <option value="all">Timeframe: All Time</option>
        </select>
      </div>

      {/* Returns Table */}
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div tabIndex={0} role="region" aria-label="Returns and exchanges table" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Return Code</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Order ID</th>
                <th className="py-3 px-3 font-semibold">Type &amp; Item</th>
                <th className="py-3 px-3 font-semibold">Reason &amp; Note</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Date Requested</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Status</th>
                <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[var(--text-muted)]">
                    No return or exchange requests match these filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => {
                  const ctaLabel =
                    r.status === "pending_review"
                      ? "Review Request"
                      : r.status === "approved"
                        ? "View Details"
                        : r.status === "in_transit"
                          ? "Track Package"
                          : "View Receipt";
                  return (
                    <tr
                      key={r.id}
                      className={`h-[62px] ${
                        r.status === "pending_review"
                          ? "bg-[var(--status-warning-bg)]/25 hover:bg-[var(--status-warning-bg)]/40"
                          : "hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <td className="px-3 font-mono font-semibold whitespace-nowrap">{r.code}</td>
                      <td className="px-3 font-mono whitespace-nowrap">{r.orderCode}</td>
                      <td className="px-3">
                        <div className="flex items-center gap-2 max-w-[200px]">
                          <img
                            src={r.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                            alt=""
                            width={34}
                            height={34}
                            className="w-8.5 h-8.5 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--text-primary)] leading-tight">
                              {r.type === "size_exchange" ? "Size Exchange" : "Refund"}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)] truncate">
                              {r.item}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 max-w-[180px]">
                        <p className="truncate text-[var(--text-primary)]">{r.reason}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Protected · {r.province ?? "Indonesia"}
                        </p>
                      </td>
                      <td className="px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(r.createdAt, true)}
                      </td>
                      <td className="px-3 whitespace-nowrap">
                        <StatusBadge
                          tone={
                            r.status === "completed"
                              ? "success"
                              : r.status === "rejected"
                                ? "danger"
                                : r.status === "pending_review"
                                  ? "warning"
                                  : "info"
                          }
                        >
                          {r.status.replace("_", " ")}
                        </StatusBadge>
                      </td>
                      <td className="px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailReturn(r)}
                          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold cursor-pointer"
                        >
                          {ctaLabel}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
          <span className="font-mono-num">
            Showing {filtered.length === 0 ? 0 : pageStart + 1}–
            {Math.min(pageStart + rowsPerPage, filtered.length)} of {filtered.length} requests
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous returns page"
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
              aria-label="Next returns page"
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
              aria-label="Returns rows per page"
              className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num"
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>
      </div>

      {/* Return Detail / Review Modal */}
      {detailReturn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Return ${detailReturn.code}`}
            className="w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-mono text-[18px] font-bold">{detailReturn.code}</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Order {detailReturn.orderCode} · {formatDateWib(detailReturn.createdAt, true)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailReturn(null)}
                aria-label="Close return details"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2 text-[13px] border-y border-[var(--border-subtle)] py-4">
              <p><strong>Type:</strong> {detailReturn.type === "size_exchange" ? "Size Exchange" : "Refund"}</p>
              <p><strong>Item:</strong> {detailReturn.item}</p>
              <p><strong>Reason:</strong> {detailReturn.reason}</p>
              <p><strong>Customer Location:</strong> Protected · {detailReturn.province ?? "Indonesia"}</p>
              {detailReturn.replacementAwb && (
                <p className="font-mono"><strong>Replacement AWB:</strong> {detailReturn.replacementAwb}</p>
              )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {canWrite && detailReturn.status === "pending_review" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailReturn;
                      setDetailReturn(null);
                      setConfirmItem({ req: target, nextStatus: "rejected" });
                    }}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[13px] font-semibold cursor-pointer"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailReturn;
                      setDetailReturn(null);
                      setConfirmItem({ req: target, nextStatus: "approved" });
                    }}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                  >
                    Approve Request
                  </button>
                </>
              )}
              {canWrite && (detailReturn.status === "approved" || detailReturn.status === "in_transit") && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailReturn;
                    setDetailReturn(null);
                    setConfirmItem({ req: target, nextStatus: "completed" });
                  }}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Mark Completed
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailReturn(null)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return Policy Settings Modal */}
      {policyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Return Policy Settings"
            data-testid="returns-policy-modal"
            className="w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Return Policy Settings</h2>
              <button
                type="button"
                onClick={() => setPolicyOpen(false)}
                aria-label="Close return policy modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Return Window (Days Post-Delivery)</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={policyDraft.windowDays}
                  onChange={(e) =>
                    setPolicyDraft((d) => ({ ...d, windowDays: Number(e.target.value) || 7 }))
                  }
                  disabled={!canWrite}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Restocking Fee (Integer IDR)</span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={policyDraft.restockingFeeIdr}
                  onChange={(e) =>
                    setPolicyDraft((d) => ({
                      ...d,
                      restockingFeeIdr: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  disabled={!canWrite}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <div className="flex flex-wrap gap-4 pt-1">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyDraft.allowSizeExchange}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setPolicyDraft((d) => ({ ...d, allowSizeExchange: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  Allow Size Exchange
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyDraft.allowRefund}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setPolicyDraft((d) => ({ ...d, allowRefund: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  Allow Refund
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPolicyOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Close
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setPolicyOpen(false);
                    setConfirmPolicy(true);
                  }}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Save Policy
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Staff-Initiated + Process New Return Modal */}
      {newReturnOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Process New Return"
            data-testid="returns-new-modal"
            className="w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-[18px] font-bold">Process New Return</h2>
              <button
                type="button"
                onClick={() => setNewReturnOpen(false)}
                aria-label="Close new return modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block">
                <span className="font-medium block mb-1">Delivered Order Code</span>
                <input
                  type="text"
                  value={newOrderCode}
                  onChange={(e) => setNewOrderCode(e.target.value.toUpperCase())}
                  placeholder="e.g., AUS-3R9W5T"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                />
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Request Type</span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as "size_exchange" | "refund")}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="size_exchange">Size Exchange</option>
                  <option value="refund">Refund</option>
                </select>
              </label>
              <label className="block">
                <span className="font-medium block mb-1">Reason &amp; Staff Note</span>
                <textarea
                  rows={3}
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="Describe customer claim or inspection note..."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewReturnOpen(false)}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!newOrderCode.trim() || newReason.trim().length < 5) {
                    setErrorMsg("Enter a delivered Order Code and reason (min. 5 characters).");
                    return;
                  }
                  setErrorMsg(null);
                  setNewReturnOpen(false);
                  setConfirmCreateReturn(true);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmPolicy && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmPolicy(false)}
          title="Save Return Policy Settings"
          description="Type RETURN-POLICY to confirm policy update and append audit log."
          expectedToken="RETURN-POLICY"
          diffs={[
            {
              field: "windowDays",
              before: String(returnPolicy.windowDays),
              after: String(policyDraft.windowDays),
            },
            {
              field: "restockingFeeIdr",
              before: formatIdr(returnPolicy.restockingFeeIdr),
              after: formatIdr(policyDraft.restockingFeeIdr),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updateReturnPolicy(policyDraft, typedToken);
                await refreshReturns();
                setToast("Return policy updated and audited.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Policy update failed.");
              }
              return;
            }
            if (!staffUser) return;
            saveReturnPolicy(
              policyDraft,
              createAuditEntry(
                "orders",
                "RETURN_POLICY_UPDATED",
                staffUser,
                "return_policy",
                `${returnPolicy.windowDays}d`,
                `${policyDraft.windowDays}d`
              )
            );
            setToast(`Return policy updated to ${policyDraft.windowDays}-day window.`);
          }}
        />
      )}

      {confirmCreateReturn && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmCreateReturn(false)}
          title={`Process New Return · ${newOrderCode}`}
          description="Type exact Order Lookup Code to create staff-initiated return request."
          expectedToken={newOrderCode.trim().toUpperCase()}
          diffs={[
            { field: "orderCode", before: "—", after: newOrderCode.trim().toUpperCase() },
            { field: "type", before: "—", after: newType },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.createReturn(
                  {
                    orderLookupCode: newOrderCode.trim().toUpperCase(),
                    requestType: newType,
                    reason: newReason.trim(),
                  },
                  typedToken
                );
                await refreshReturns();
                setNewReason("");
                setToast(`Staff return created for ${newOrderCode}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Create return failed.");
              }
              return;
            }
            if (!staffUser) return;
            const matchedOrder = orders.find(
              (o) => o.lookupCode.toUpperCase() === newOrderCode.trim().toUpperCase()
            );
            const code = `RET-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
            createReturn(
              {
                id: `ret_${generateNonSequentialId(16)}`,
                code,
                orderCode: newOrderCode.trim().toUpperCase(),
                customerName: "Protected",
                province: matchedOrder?.province ?? "DKI Jakarta",
                type: newType,
                item: matchedOrder
                  ? `${matchedOrder.productName} (EU ${matchedOrder.sizeEu})`
                  : "Delivered Order Item",
                image: matchedOrder?.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
                reason: newReason.trim(),
                status: "pending_review",
                createdAt: new Date().toISOString(),
              },
              createAuditEntry(
                "orders",
                "RETURN_CREATED_BY_STAFF",
                staffUser,
                code,
                "—",
                `${newType} for ${newOrderCode.trim().toUpperCase()}`
              )
            );
            setNewReason("");
            setToast(`Created return request ${code}.`);
          }}
        />
      )}

      {confirmItem && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmItem(null)}
          title={`Confirm Return Decision · ${confirmItem.req.code}`}
          description="Type the Return Request Code to approve, reject, or complete."
          expectedToken={confirmItem.req.code}
          risk={confirmItem.nextStatus === "rejected" ? "destructive" : "standard"}
          diffs={[
            {
              field: "status",
              before: confirmItem.req.status,
              after: confirmItem.nextStatus,
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.decideReturn(
                  confirmItem.req.id,
                  confirmItem.nextStatus,
                  typedToken
                );
                await refreshReturns();
                setToast(`${confirmItem.req.code} marked ${confirmItem.nextStatus}.`);
              } catch (err) {
                setToast(err instanceof Error ? err.message : "Return decision failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = decideReturnRequestMock({
              request: confirmItem.req,
              nextStatus: confirmItem.nextStatus,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (res.ok) {
              updateReturn(res.request, res.audit);
              setToast(`${res.request.code} marked ${res.request.status}.`);
            }
          }}
        />
      )}
    </div>
  );
}

export function AdminCouponsPage() {
  const { liveMode, role, staffUser, coupons, saveCoupon, refreshCoupons } = useOps();
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[26px] font-bold">Discount Coupons (Single Non-Stackable)</h1>
      </div>
      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      <div tabIndex={0} role="region" aria-label="Discount coupons table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Code</th>
              <th className="py-3 px-4 font-medium">Terms</th>
              <th className="py-3 px-4 font-medium">Quota Used</th>
              <th className="py-3 px-4 font-medium">Expires (WIB)</th>
              <th className="py-3 px-4 font-medium">Status</th>
              {role !== "developer" && <th className="py-3 px-4 font-medium text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {coupons.map((c) => (
              <tr key={c.id} className="h-[52px]">
                <td className="px-4 font-mono font-bold">{c.code}</td>
                <td className="px-4 text-[var(--text-secondary)]">{c.termsSummary}</td>
                <td className="px-4 font-mono-num">{c.globalUsedCount} / {c.globalUsageLimit}</td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">{formatDateWib(c.expiresAt)}</td>
                <td className="px-4">
                  <StatusBadge tone={c.isActive ? "success" : "neutral"}>
                    {c.isActive ? "Active" : "Paused"}
                  </StatusBadge>
                </td>
                {role !== "developer" && (
                  <td className="px-4 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(c)}
                      className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                    >
                      {c.isActive ? "Pause" : "Activate"}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <TypedConfirmCrudModal
          open
          onClose={() => setEditing(null)}
          title={`Toggle Coupon · ${editing.code}`}
          description="Every coupon mutation requires exact Coupon Code confirmation."
          expectedToken={editing.code}
          diffs={[{ field: "isActive", before: String(editing.isActive), after: String(!editing.isActive) }]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updateCoupon(
                  editing.id,
                  { isActive: !editing.isActive },
                  typedToken
                );
                await refreshCoupons();
                setToast(`Coupon ${editing.code} toggled.`);
              } catch (err) {
                setToast(err instanceof Error ? err.message : "Coupon update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = saveCouponMock({
              coupon: { ...editing, isActive: !editing.isActive },
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (res.ok) {
              saveCoupon(res.coupon, res.audit);
              setToast(`Coupon ${res.coupon.code} is now ${res.coupon.isActive ? "active" : "paused"}.`);
            }
          }}
        />
      )}
    </div>
  );
}

export function AdminCouriersPage() {
  const { liveMode, role, staffUser, couriers, saveCourier, refreshCouriers } = useOps();
  const [editing, setEditing] = useState<{ courier: Courier; tierId: string; rate: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Indonesian Shipping Couriers</h1>
      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {couriers.map((c) => (
          <div key={c.id} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-bold">{c.courierName} ({c.courierCode})</h2>
              <StatusBadge tone={c.isActive ? "success" : "neutral"}>
                {c.isActive ? "Active" : "Inactive"}
              </StatusBadge>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
              {c.serviceTiers.map((t) => (
                <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                  <span>{t.tierName} · ETA {t.etaMinDays}–{t.etaMaxDays}d</span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num font-semibold">{formatIdr(t.baseRateIdr)}</span>
                    {role !== "developer" && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({ courier: c, tierId: t.id, rate: t.baseRateIdr + 2000 })
                        }
                        className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
                      >
                        +Rp 2k
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {editing && (
        <TypedConfirmCrudModal
          open
          onClose={() => setEditing(null)}
          title={`Update Courier Rate · ${editing.courier.courierCode}`}
          description="Type exact Courier Code to confirm shipping tier adjustment."
          expectedToken={editing.courier.courierCode}
          diffs={[
            {
              field: "baseRateIdr",
              before: formatIdr(editing.courier.serviceTiers.find((t) => t.id === editing.tierId)?.baseRateIdr ?? 0),
              after: formatIdr(editing.rate),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.updateCourier(
                  editing.courier.id,
                  {
                    serviceTiers: editing.courier.serviceTiers.map((t) =>
                      t.id === editing.tierId ? { ...t, baseRateIdr: editing.rate } : t
                    ),
                  },
                  typedToken
                );
                await refreshCouriers();
                setToast(`Updated ${editing.courier.courierCode} tier rate.`);
              } catch (err) {
                setToast(err instanceof Error ? err.message : "Courier update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const nextCourier: Courier = {
              ...editing.courier,
              serviceTiers: editing.courier.serviceTiers.map((t) =>
                t.id === editing.tierId ? { ...t, baseRateIdr: editing.rate } : t
              ),
            };
            const res = saveCourierMock({
              courier: nextCourier,
              typedConfirmationToken: typedToken,
              actor: staffUser,
            });
            if (res.ok) {
              saveCourier(res.courier, res.audit);
              setToast(`Updated ${res.courier.courierCode} tier rate.`);
            }
          }}
        />
      )}
    </div>
  );
}

export function AdminChatsPage() {
  const {
    role,
    staffUser,
    chatThreads,
    chatReplyDraft,
    setChatReplyDraft,
    sendNamedStaffReply,
  } = useOps();
  const [selectedId, setSelectedId] = useState(chatThreads[0]?.id ?? "");
  const activeThread = chatThreads.find((t) => t.id === selectedId) ?? chatThreads[0];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-bold">Customer Chat Inbox (Named Attribution)</h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Replies persist exact <code className="font-mono">staff.full_name</code> &amp; role badge per message. Drafts persist across refresh.
        </p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside className="lg:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {chatThreads.map((th) => (
            <button
              key={th.id}
              type="button"
              onClick={() => setSelectedId(th.id)}
              className={`w-full text-left p-4 space-y-1 cursor-pointer ${
                activeThread?.id === th.id ? "bg-[var(--brand-soft)]/50" : "hover:bg-[var(--bg-surface)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold truncate">{th.customerName}</span>
                <StatusBadge tone={th.status === "open" ? "success" : "warning"}>
                  {th.status.replace("_", " ")}
                </StatusBadge>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)] truncate">{th.subject}</p>
            </button>
          ))}
        </aside>

        {activeThread && (
          <section className="lg:col-span-8 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="text-[15px] font-bold">{activeThread.customerName} — {activeThread.subject}</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {activeThread.productContext ?? activeThread.orderLookupCode ?? activeThread.topic}
                </p>
              </div>
              <StatusBadge tone="info">Replying as {staffUser?.fullName}</StatusBadge>
            </div>

            <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
              {activeThread.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-[var(--radius-md)] p-3 text-[13px] border ${
                    m.senderRole === "staff"
                      ? "bg-[var(--bg-surface)] border-[var(--border-strong)] ml-6"
                      : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] mr-6"
                  }`}
                >
                  <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                    {m.senderName}
                    {m.roleLabel ? ` · ${m.roleLabel}` : " · Customer"} ·{" "}
                    {formatDateWib(m.at, true)}
                  </p>
                  <p className="text-[var(--text-primary)]">{m.text}</p>
                </div>
              ))}
            </div>

            {role === "developer" ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                Developer has read-only audit view of customer chat threads.
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendNamedStaffReply(activeThread.id, chatReplyDraft);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  aria-label="Staff reply message"
                  value={chatReplyDraft}
                  onChange={(e) => setChatReplyDraft(e.target.value)}
                  placeholder={`Reply as ${staffUser?.fullName ?? "Staff"}...`}
                  className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                />
                <button
                  type="submit"
                  className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  Send
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export function AdminFlashSalesPage() {
  const { liveMode, role, staffUser, flashSales, saveFlashSale, refreshFlashSales } = useOps();
  const [confirmTarget, setConfirmTarget] = useState<OpsFlashSale | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Scheduled Flash Sales &amp; Promo Banners</h1>
      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
        <h2 className="text-[15px] font-bold">Schedule New Flash Sale</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g., Weekend Local Drop 15%" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
          <input value={newSlug} onChange={(e) => setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder="e.g., weekend-local-drop" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono" />
          <button
            type="button"
            onClick={() => {
              if (!newTitle.trim() || !newSlug.trim()) {
                setErrorMsg("Enter both title and promo slug.");
                return;
              }
              setErrorMsg(null);
              setConfirmTarget({
                id: `fls_${generateNonSequentialId(16)}`,
                promoSlug: newSlug.trim(),
                title: newTitle.trim(),
                bannerSubtitle: "Scheduled storefront promo banner",
                discountType: "percentage",
                discountValue: 15,
                startsAt: "2026-12-25T17:00:00.000Z",
                endsAt: "2026-12-28T16:59:59.000Z",
                isActive: true,
                targetProductIds: [],
              });
            }}
            className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
          >
            Save Promo (Typed Token)
          </button>
        </div>
      </section>

      <div className="space-y-3">
        {flashSales.map((fs) => (
          <div key={fs.id} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-[17px] font-bold">{fs.title}</h2>
                <StatusBadge tone={fs.isActive ? "brand" : "neutral"}>
                  {fs.isActive ? "Active" : "Scheduled / Paused"}
                </StatusBadge>
              </div>
              <p className="text-[13px] text-[var(--text-secondary)]">{fs.bannerSubtitle}</p>
              <p className="text-[12px] font-mono text-[var(--text-muted)]">
                Slug: {fs.promoSlug} · {formatDateWib(fs.startsAt, true)} → {formatDateWib(fs.endsAt, true)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmTarget({ ...fs, isActive: !fs.isActive })}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
            >
              {fs.isActive ? "Pause Sale" : "Activate Sale"}
            </button>
          </div>
        ))}
      </div>

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Confirm Flash Sale · ${confirmTarget.promoSlug}`}
          description="Type exact Promo Slug before mutating Flash Sale schedule."
          expectedToken={confirmTarget.promoSlug}
          diffs={[
            { field: "title", before: "—", after: confirmTarget.title },
            { field: "isActive", before: "—", after: String(confirmTarget.isActive) },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                await opsLiveApi.saveFlashSale(
                  {
                    promoSlug: confirmTarget.promoSlug,
                    title: confirmTarget.title,
                    bannerSubtitle: confirmTarget.bannerSubtitle,
                    discountPercent: confirmTarget.discountValue,
                    startsAt: confirmTarget.startsAt,
                    endsAt: confirmTarget.endsAt,
                    status: confirmTarget.isActive ? "active" : "scheduled",
                  },
                  typedToken
                );
                await refreshFlashSales();
                setNewTitle("");
                setNewSlug("");
                setToast(`Flash Sale "${confirmTarget.promoSlug}" saved.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Flash sale save failed.");
              }
              return;
            }
            if (!staffUser) return;
            const res = saveFlashSaleMock({
              promo: confirmTarget,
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
            setToast(`Flash Sale "${res.promo.promoSlug}" saved.`);
          }}
        />
      )}
    </div>
  );
}
