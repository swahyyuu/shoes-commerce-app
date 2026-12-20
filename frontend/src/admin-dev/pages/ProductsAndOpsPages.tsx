import { FileSpreadsheet, Plus, Search, Upload } from "lucide-react";
import { useState } from "react";
import type { StaffRole } from "@aus/shared/contracts/common";
import {
  PermissionGuardCard,
  StatusBadge,
  UiStatePreviewBar,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  OPS_RETURNS,
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_PRODUCTS,
} from "../data/mockData";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

export function AdminProductsPage() {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [q, setQ] = useState("");
  const [origin, setOrigin] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [csvPreview, setCsvPreview] = useState(false);
  const [skuCode, setSkuCode] = useState("CMP-GZL-LW-BW");
  const [confirmMode, setConfirmMode] = useState<"product" | "csv" | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = SEED_PRODUCTS.filter((p) => {
    if (origin && p.brandOrigin !== origin) return false;
    if (q.trim() && !p.name.toLowerCase().includes(q.toLowerCase()) && !p.skuBaseCode.toLowerCase().includes(q.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">Products &amp; Inventory</h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Placeholder-filled Add/Edit form, Bulk CSV dry-run preview, and low-stock alerts (≤ 5 pairs).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCsvPreview((v) => !v)}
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
          <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}

      {/* Bulk CSV Import Dry-Run Preview */}
      {csvPreview && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--brand-primary)]" />
              Bulk CSV Dry-Run Validation Preview
            </h2>
            <StatusBadge tone="warning">1 Row Flagged</StatusBadge>
          </div>
          <div className="text-[12px] font-mono rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1">
            <p className="text-[var(--status-success-ink)]">Row 1 OK · CMP-GZL-LW-BW · EU 42 · Rp 438.000 · Stock 25</p>
            <p className="text-[var(--status-danger-ink)]">Row 2 ERR · invalid gender &ldquo;adult&rdquo; (expected men|women|unisex|kids)</p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmMode("csv")}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
          >
            Commit Valid Rows (Typed Token: IMPORT-CSV)
          </button>
        </section>
      )}

      {/* Placeholder-Filled Add/Edit Product Form (PRD FR-19) */}
      {showForm && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4">
          <h2 className="text-[16px] font-bold">Add / Edit Product</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
            <div>
              <label htmlFor="prod-name" className="block text-[12px] font-medium mb-1">Product Name</label>
              <input id="prod-name" placeholder="e.g., Compass Gazelle Low Black White" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
            <div>
              <label htmlFor="prod-brand" className="block text-[12px] font-medium mb-1">Brand</label>
              <input id="prod-brand" placeholder="Select or enter brand, e.g., Compass / Nike" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
            <div>
              <label htmlFor="prod-sku" className="block text-[12px] font-medium mb-1">SKU Base Code</label>
              <input id="prod-sku" value={skuCode} onChange={(e) => setSkuCode(e.target.value)} placeholder="e.g., CMP-GZL-LW-BW" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono" />
            </div>
            <div>
              <label htmlFor="prod-weight" className="block text-[12px] font-medium mb-1">Weight (grams)</label>
              <input id="prod-weight" placeholder="e.g., 950" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-price" className="block text-[12px] font-medium mb-1">Price (IDR)</label>
              <input id="prod-price" placeholder="e.g., 438000" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div>
              <label htmlFor="prod-lowstock" className="block text-[12px] font-medium mb-1">Low-Stock Threshold</label>
              <input id="prod-lowstock" placeholder="e.g., 5" className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="prod-desc" className="block text-[12px] font-medium mb-1">Description</label>
              <textarea id="prod-desc" rows={2} placeholder="Material, sole type, fit guidance, box contents..." className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setConfirmMode("product")}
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
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search SKU or product name..."
            className="w-full h-10 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          />
        </div>
        <select aria-label="Filter product origin" value={origin} onChange={(e) => setOrigin(e.target.value)} className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
          <option value="">All Origins</option>
          <option value="local">Local Indonesian</option>
          <option value="imported">Imported Global</option>
        </select>
      </div>

      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">SKU</th>
              <th className="py-3 px-4 font-medium">Model</th>
              <th className="py-3 px-4 font-medium">Origin / Gender</th>
              <th className="py-3 px-4 font-medium text-right">Base Price</th>
              <th className="py-3 px-4 font-medium">Stock Alert</th>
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
                      <img src={p.images[0]} alt="" className="w-9 h-9 rounded bg-[var(--bg-surface)] object-contain p-1" />
                      <span className="font-medium truncate max-w-[240px]">{p.name}</span>
                    </div>
                  </td>
                  <td className="px-4 capitalize text-[var(--text-secondary)]">
                    {p.brandOrigin} · {p.gender}
                  </td>
                  <td className="px-4 font-mono-num text-right">
                    {formatIdr(p.variants[0]?.priceIdr ?? 0)}
                  </td>
                  <td className="px-4">
                    <StatusBadge tone={low ? "warning" : "success"}>
                      {totalStock} pairs {low ? "· Low SKU" : ""}
                    </StatusBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <TypedConfirmCrudModal
        open={confirmMode === "product"}
        onClose={() => setConfirmMode(null)}
        title="Confirm Product Save"
        description="Requires exact SKU Base Code before committing catalog mutation."
        expectedToken={skuCode || "CMP-GZL-LW-BW"}
        diffs={[
          { field: "skuBaseCode", before: skuCode, after: skuCode },
          { field: "auditEvent", before: "—", after: "PRODUCT_UPDATED" },
        ]}
        onConfirm={() => setToast(`Saved ${skuCode} via TypedConfirmCrudModal.`)}
      />

      <TypedConfirmCrudModal
        open={confirmMode === "csv"}
        onClose={() => setConfirmMode(null)}
        title="Commit Bulk CSV Import"
        description="Validates and commits rows atomically inside a single transaction."
        expectedToken="IMPORT-CSV"
        diffs={[
          { field: "validRows", before: "0", after: "1 row" },
          { field: "auditEvent", before: "—", after: "CSV_IMPORT_COMMITTED" },
        ]}
        onConfirm={() => {
          setCsvPreview(false);
          setToast("CSV import committed cleanly.");
        }}
      />
    </div>
  );
}

export function AdminReturnsPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Returns &amp; Size Exchanges (7-Day Window)</h1>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Return Code</th>
              <th className="py-3 px-4 font-medium">Order</th>
              <th className="py-3 px-4 font-medium">Type &amp; Item</th>
              <th className="py-3 px-4 font-medium">Date</th>
              <th className="py-3 px-4 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {OPS_RETURNS.map((r) => (
              <tr key={r.id} className="h-[52px]">
                <td className="px-4 font-mono font-semibold">{r.code}</td>
                <td className="px-4 font-mono">{r.orderCode}</td>
                <td className="px-4">
                  <p className="font-medium">{r.item}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">{r.reason}</p>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">{formatDateWib(r.createdAt)}</td>
                <td className="px-4">
                  <StatusBadge tone={r.status === "approved" ? "success" : "warning"}>
                    {r.status.replace("_", " ")}
                  </StatusBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminCouponsPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Discount Coupons (Single Non-Stackable)</h1>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Code</th>
              <th className="py-3 px-4 font-medium">Terms</th>
              <th className="py-3 px-4 font-medium">Quota Used</th>
              <th className="py-3 px-4 font-medium">Expires (WIB)</th>
              <th className="py-3 px-4 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {SEED_COUPONS.map((c) => (
              <tr key={c.id} className="h-[52px]">
                <td className="px-4 font-mono font-bold">{c.code}</td>
                <td className="px-4 text-[var(--text-secondary)]">{c.termsSummary}</td>
                <td className="px-4 font-mono-num">{c.globalUsedCount} / {c.globalUsageLimit}</td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">{formatDateWib(c.expiresAt)}</td>
                <td className="px-4"><StatusBadge tone="success">Active</StatusBadge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminCouriersPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Indonesian Shipping Couriers</h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {SEED_COURIERS.map((c) => (
          <div key={c.id} className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-bold">{c.courierName} ({c.courierCode})</h2>
              <StatusBadge tone="success">Active</StatusBadge>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
              {c.serviceTiers.map((t) => (
                <div key={t.id} className="py-2 flex items-center justify-between">
                  <span>{t.tierName} · ETA {t.etaMinDays}–{t.etaMaxDays}d</span>
                  <span className="font-mono-num font-semibold">{formatIdr(t.baseRateIdr)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminChatsPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Customer Chat Inbox (Named Attribution)</h1>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div>
            <p className="font-semibold">Budi Hartono · Compass Gazelle Low Black White</p>
            <p className="text-[12px] text-[var(--text-muted)]">Last reply by Rina Putri (Manager) · {formatDateWib("2026-12-20T11:19:00.000Z", true)}</p>
          </div>
          <StatusBadge tone="success">Open</StatusBadge>
        </div>
        <p className="text-[var(--text-secondary)]">
          &ldquo;Also confirming our 7-day size exchange window applies if the pair is unworn in its original box.&rdquo;
        </p>
      </div>
    </div>
  );
}

export function AdminFlashSalesPage({ role }: { role: StaffRole }) {
  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        code="403"
        title="Flash Sales Restricted"
        message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
      />
    );
  }
  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">Scheduled Flash Sales &amp; Promo Banners</h1>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-bold">{SEED_ACTIVE_FLASH_SALE.title}</h2>
          <StatusBadge tone="brand">Active</StatusBadge>
        </div>
        <p className="text-[13px] text-[var(--text-secondary)]">{SEED_ACTIVE_FLASH_SALE.bannerSubtitle}</p>
        <p className="text-[12px] font-mono text-[var(--text-muted)]">
          Slug: {SEED_ACTIVE_FLASH_SALE.promoSlug} · {formatDateWib(SEED_ACTIVE_FLASH_SALE.startsAt, true)} → {formatDateWib(SEED_ACTIVE_FLASH_SALE.endsAt, true)}
        </p>
      </div>
    </div>
  );
}
