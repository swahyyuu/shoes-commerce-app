import { FileSpreadsheet, Plus, Search, Send, Upload } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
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
  PermissionGuardCard,
  StatusBadge,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import type { OpsFlashSale, OpsReturn } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import {
  archiveProductMock,
  commitBulkCsvMock,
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

const SAMPLE_VALID_CSV = `${CSV_TEMPLATE_HEADER}
PRD-NEW-RUN-01,Specs Accelerator Light,Specs,local,men,Crimson/White,42,549000,18,5`;

const SAMPLE_INVALID_CSV = `${CSV_TEMPLATE_HEADER}
PRD-NEW-RUN-01,Specs Accelerator Light,Specs,local,men,Crimson/White,42,549000,18,5
BAD-ROW-02,Malformed Sample,Compass,local,adult,Black/White,55,-100,4,5`;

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

  const [showForm, setShowForm] = useState(
    Boolean(productDraft.name || productDraft.skuBaseCode)
  );
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(SAMPLE_INVALID_CSV);
  const [confirmMode, setConfirmMode] = useState<
    | { kind: "product" }
    | { kind: "archive"; product: Product }
    | { kind: "csv" }
    | null
  >(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const existingSkus = products.map((p) => p.skuBaseCode);
  const csvPreview = parseBulkProductCsv(csvText, existingSkus);

  const filtered = products.filter((p) => {
    if (origin && p.brandOrigin !== origin) return false;
    if (genderFilter && p.gender !== genderFilter) return false;
    if (categoryFilter && p.activityCategory !== categoryFilter) return false;
    const isLow = p.variants.some((v) => v.stockAvailable <= v.lowStockThreshold);
    if (stockStatus === "low" && !isLow) return false;
    if (stockStatus === "archived" && !p.archivedAt) return false;
    if (
      q.trim() &&
      !p.name.toLowerCase().includes(q.toLowerCase()) &&
      !p.skuBaseCode.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const canWrite = role !== "developer";
  const hasFilters = Boolean(q || origin || genderFilter || categoryFilter || stockStatus);
  const activeEditingProduct = productDraft.editingProductId
    ? products.find((p) => p.id === productDraft.editingProductId)
    : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">Products &amp; Inventory</h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Refresh-safe draft form (aus:ops:draft:productForm), Bulk CSV dry-run validator, soft-delete, and low-stock alerts (≤ 5 pairs).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <>
              <button
                type="button"
                onClick={() => setCsvOpen((v) => !v)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Bulk CSV Import
              </button>
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Product
              </button>
            </>
          )}
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {csvOpen && canWrite && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--brand-primary)]" />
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
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">
              {activeEditingProduct ? `Edit Product · ${activeEditingProduct.skuBaseCode}` : "Add New Product"}
            </h2>
            <StatusBadge tone="info">Draft auto-saved (non-sensitive)</StatusBadge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
            <div>
              <label htmlFor="prod-name" className="block text-[12px] font-medium mb-1">Product Name</label>
              <input id="prod-name" data-testid="product-draft-name" value={productDraft.name} onChange={(e) => updateProductDraft({ name: e.target.value })} placeholder="e.g., Compass Gazelle Low Black White" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
            <div>
              <label htmlFor="prod-brand" className="block text-[12px] font-medium mb-1">Brand</label>
              <input id="prod-brand" value={productDraft.brand} onChange={(e) => updateProductDraft({ brand: e.target.value })} placeholder="Select or enter brand, e.g., Compass / Nike" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
            <div>
              <label htmlFor="prod-sku" className="block text-[12px] font-medium mb-1">SKU Base Code</label>
              <input id="prod-sku" value={productDraft.skuBaseCode} onChange={(e) => updateProductDraft({ skuBaseCode: e.target.value.toUpperCase() })} placeholder="e.g., CMP-GZL-LW-BW" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono" />
            </div>
            <div>
              <label htmlFor="prod-origin" className="block text-[12px] font-medium mb-1">Brand Origin</label>
              <select id="prod-origin" value={productDraft.brandOrigin} onChange={(e) => updateProductDraft({ brandOrigin: e.target.value as BrandOrigin })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                <option value="local">Local Indonesian</option>
                <option value="imported">Imported Global</option>
              </select>
            </div>
            <div>
              <label htmlFor="prod-gender" className="block text-[12px] font-medium mb-1">Fit</label>
              <select id="prod-gender" value={productDraft.gender} onChange={(e) => updateProductDraft({ gender: e.target.value as Gender })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                <option value="men">Men</option>
                <option value="women">Women</option>
                <option value="unisex">Unisex</option>
                <option value="kids">Kids</option>
              </select>
            </div>
            <div>
              <label htmlFor="prod-activity" className="block text-[12px] font-medium mb-1">Activity Category</label>
              <select id="prod-activity" value={productDraft.activityCategory} onChange={(e) => updateProductDraft({ activityCategory: e.target.value as ActivityCategory })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                {ACTIVITY_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prod-weight" className="block text-[12px] font-medium mb-1">Weight (grams)</label>
              <input id="prod-weight" value={productDraft.weightGrams} onChange={(e) => updateProductDraft({ weightGrams: e.target.value })} placeholder="e.g., 950" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-colorway" className="block text-[12px] font-medium mb-1">Variant Colorway</label>
              <input id="prod-colorway" value={productDraft.colorway} onChange={(e) => updateProductDraft({ colorway: e.target.value })} placeholder="e.g., Black/White" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
            <div>
              <label htmlFor="prod-size" className="block text-[12px] font-medium mb-1">EU Size</label>
              <input id="prod-size" value={productDraft.sizeEu} onChange={(e) => updateProductDraft({ sizeEu: e.target.value })} placeholder="e.g., 42" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-price" className="block text-[12px] font-medium mb-1">Price (IDR)</label>
              <input id="prod-price" value={productDraft.priceIdr} onChange={(e) => updateProductDraft({ priceIdr: e.target.value })} placeholder="e.g., 438000" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-stock" className="block text-[12px] font-medium mb-1">Stock Available</label>
              <input id="prod-stock" value={productDraft.stockAvailable} onChange={(e) => updateProductDraft({ stockAvailable: e.target.value })} placeholder="e.g., 25" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-lowstock" className="block text-[12px] font-medium mb-1">Low-Stock Threshold</label>
              <input id="prod-lowstock" value={productDraft.lowStockThreshold} onChange={(e) => updateProductDraft({ lowStockThreshold: e.target.value })} placeholder="e.g., 5" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="prod-desc" className="block text-[12px] font-medium mb-1">Description</label>
              <textarea id="prod-desc" rows={2} value={productDraft.description} onChange={(e) => updateProductDraft({ description: e.target.value })} placeholder="Material, sole type, fit guidance, box contents..." className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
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

      <div className="flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search SKU or product name"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search SKU or product name..."
            className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          />
        </div>
        <select aria-label="Filter product origin" value={origin} onChange={(e) => setParam("origin", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Origins</option>
          <option value="local">Local Indonesian</option>
          <option value="imported">Imported Global</option>
        </select>
        <select aria-label="Filter product gender" value={genderFilter} onChange={(e) => setParam("gender", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Fits</option>
          <option value="men">Men</option>
          <option value="women">Women</option>
          <option value="unisex">Unisex</option>
          <option value="kids">Kids</option>
        </select>
        <select aria-label="Filter product category" value={categoryFilter} onChange={(e) => setParam("activityCategory", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Categories</option>
          {ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <select aria-label="Filter stock alert" value={stockStatus} onChange={(e) => setParam("stockStatus", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Stock</option>
          <option value="low">Low Stock (≤ 5)</option>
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

      {filtered.length === 0 ? (
        <SneakerEmptyState title="No products match filters" description="Reset search or facet filters." />
      ) : (
        <div tabIndex={0} role="region" aria-label="Products inventory table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
              <tr>
                <th className="py-3 px-4 font-medium">SKU</th>
                <th className="py-3 px-4 font-medium">Model</th>
                <th className="py-3 px-4 font-medium">Origin / Fit / Category</th>
                <th className="py-3 px-4 font-medium text-right">Base Price</th>
                <th className="py-3 px-4 font-medium">Stock Alert</th>
                {canWrite && <th className="py-3 px-4 font-medium text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((p) => {
                const low = p.variants.some((v) => v.stockAvailable <= v.lowStockThreshold);
                const totalStock = p.variants.reduce((s, v) => s + v.stockAvailable, 0);
                return (
                  <tr key={p.id} className="h-[54px] hover:bg-[var(--bg-surface)]">
                    <td className="px-4 font-mono text-[12px] font-semibold">{p.skuBaseCode}</td>
                    <td className="px-4">
                      <div className="flex items-center gap-2.5">
                        <img src={p.images[0]} alt="" className="w-9 h-9 rounded shoe-mat object-contain shoe-cutout-img p-1" />
                        <span className="font-medium truncate max-w-[220px]">{p.name}</span>
                        {p.archivedAt && <StatusBadge tone="neutral">Archived</StatusBadge>}
                      </div>
                    </td>
                    <td className="px-4 text-[var(--text-secondary)]">
                      <span className="capitalize">{p.brandOrigin} · {p.gender}</span>
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        {ACTIVITY_CATEGORY_LABELS[p.activityCategory] ?? p.activityCategory}
                      </span>
                    </td>
                    <td className="px-4 font-mono-num text-right">
                      {formatIdr(p.variants[0]?.priceIdr ?? 0)}
                    </td>
                    <td className="px-4">
                      <StatusBadge tone={low ? "warning" : "success"}>
                        {totalStock} pairs {low ? "· Low SKU" : ""}
                      </StatusBadge>
                    </td>
                    {canWrite && (
                      <td className="px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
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
                            });
                            setShowForm(true);
                          }}
                          className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmMode({ kind: "archive", product: p })}
                          className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                        >
                          {p.archivedAt ? "Restore" : "Archive"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <TypedConfirmCrudModal
        open={confirmMode?.kind === "product"}
        onClose={() => setConfirmMode(null)}
        title="Confirm Product Save"
        description="Requires exact SKU Base Code before committing catalog mutation."
        expectedToken={productDraft.skuBaseCode.trim().toUpperCase() || "SKU"}
        diffs={[
          { field: "skuBaseCode", before: activeEditingProduct?.skuBaseCode ?? "—", after: productDraft.skuBaseCode.trim().toUpperCase() },
          { field: "name", before: activeEditingProduct?.name ?? "—", after: productDraft.name || "—" },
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
                variants: [
                  {
                    colorway: productDraft.colorway.trim() || "Default",
                    sizeEu: 42,
                    priceIdr: Number(productDraft.priceIdr) || 499000,
                    stockAvailable: Number(productDraft.stockAvailable) || 10,
                    lowStockThreshold: 5,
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
          upsertProduct(res.product, res.audit);
          resetProductDraft();
          setShowForm(false);
          setToast(`Saved ${res.product.skuBaseCode} & logged ${res.audit.action}.`);
        }}
      />

      {confirmMode?.kind === "archive" && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmMode(null)}
          title={`${confirmMode.product.archivedAt ? "Restore" : "Archive (Soft-Delete)"} ${confirmMode.product.skuBaseCode}`}
          description="Ordered products are soft-deleted only; historical receipts remain intact."
          expectedToken={confirmMode.product.skuBaseCode}
          risk="destructive"
          diffs={[
            {
              field: "archivedAt",
              before: confirmMode.product.archivedAt ? "archived" : "active",
              after: confirmMode.product.archivedAt ? "active" : "soft-deleted",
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
            upsertProduct(res.product, res.audit);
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
          { field: "validRows", before: "0", after: `${csvPreview.validRows.length} row(s)` },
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

export function AdminReturnsPage() {
  const { liveMode, role, staffUser, returns, updateReturn, refreshReturns } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const statusFilter = searchParams.get("status") || "";
  const typeFilter = searchParams.get("type") || "";
  const [confirmItem, setConfirmItem] = useState<{
    req: OpsReturn;
    nextStatus: "approved" | "rejected" | "completed";
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = returns.filter((r) => {
    if (statusFilter && r.status !== statusFilter) return false;
    if (typeFilter && r.type !== typeFilter) return false;
    if (
      q.trim() &&
      !r.code.toLowerCase().includes(q.toLowerCase()) &&
      !r.orderCode.toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Returns &amp; Size Exchanges (7-Day Window)</h1>
      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      <div className="flex flex-wrap gap-2.5">
        <input type="search" aria-label="Search return code" value={q} onChange={(e) => setParam("q", e.target.value)} placeholder="Search RET or AUS code..." className="flex-1 min-w-[200px] h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]" />
        <select aria-label="Filter return type" value={typeFilter} onChange={(e) => setParam("type", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Types</option>
          <option value="size_exchange">Size Exchange</option>
          <option value="refund">Refund</option>
        </select>
        <select aria-label="Filter return status" value={statusFilter} onChange={(e) => setParam("status", e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Statuses</option>
          <option value="pending_review">Pending Review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="completed">Completed</option>
        </select>
      </div>
      <div tabIndex={0} role="region" aria-label="Returns and exchanges table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Return Code</th>
              <th className="py-3 px-4 font-medium">Order</th>
              <th className="py-3 px-4 font-medium">Type &amp; Item</th>
              <th className="py-3 px-4 font-medium">Date</th>
              <th className="py-3 px-4 font-medium">Status</th>
              {role !== "developer" && <th className="py-3 px-4 font-medium text-right">Decision</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {filtered.map((r) => (
              <tr key={r.id} className="h-[52px]">
                <td className="px-4 font-mono font-semibold">{r.code}</td>
                <td className="px-4 font-mono">{r.orderCode}</td>
                <td className="px-4">
                  <p className="font-medium">{r.item}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">{r.reason}</p>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">{formatDateWib(r.createdAt)}</td>
                <td className="px-4">
                  <StatusBadge
                    tone={
                      r.status === "approved" || r.status === "completed"
                        ? "success"
                        : r.status === "rejected"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {r.status.replace("_", " ")}
                  </StatusBadge>
                </td>
                {role !== "developer" && (
                  <td className="px-4 text-right space-x-2 whitespace-nowrap">
                    {r.status === "pending_review" && (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmItem({ req: r, nextStatus: "approved" })}
                          className="text-[12px] font-semibold text-[var(--status-success-ink)] hover:underline cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmItem({ req: r, nextStatus: "rejected" })}
                          className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {r.status === "approved" && (
                      <button
                        type="button"
                        onClick={() => setConfirmItem({ req: r, nextStatus: "completed" })}
                        className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                      >
                        Complete
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {confirmItem && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmItem(null)}
          title={`Confirm Return Decision · ${confirmItem.req.code}`}
          description="Type the Return Request Code to approve, reject, or complete."
          expectedToken={confirmItem.req.code}
          risk={confirmItem.nextStatus === "rejected" ? "destructive" : "standard"}
          diffs={[{ field: "status", before: confirmItem.req.status, after: confirmItem.nextStatus }]}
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
