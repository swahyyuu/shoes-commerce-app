import { ArrowLeft, Plus, Power, Save } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { generateAttributeCode, generateNonSequentialId } from "@aus/shared/utils/ids";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import { useOps } from "../context/OpsContext";
import type { CatalogAttribute, CatalogAttributeKind } from "../data/mockData";
import { createAuditEntry } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";

const TAXONOMY_GROUPS: Array<{
  kind: CatalogAttributeKind;
  label: string;
  description: string;
  hasNumeric?: boolean;
}> = [
  { kind: "brand", label: "Brand", description: "Footwear brands shown in product dropdowns." },
  { kind: "brand_origin", label: "Brand Origin", description: "Local Indonesian vs Imported Global classification." },
  { kind: "fit", label: "Fit", description: "Sizing and gender fit options (Men, Women, Unisex, Kids)." },
  { kind: "category", label: "Category", description: "Activity categories used in catalog filtering." },
  {
    kind: "low_stock_threshold",
    label: "Low-stock threshold",
    description: "Preset stock alert thresholds selectable on Add/Edit Product.",
    hasNumeric: true,
  },
];

export function AdminProductAttributesPage() {
  const {
    liveMode,
    role,
    staffUser,
    catalogAttributes,
    saveCatalogAttribute,
    toggleCatalogAttribute,
    refreshCatalogAttributes,
  } = useOps();

  const [selectedKind, setSelectedKind] = useState<CatalogAttributeKind>("brand");
  const [newLabel, setNewLabel] = useState("");
  const [newNumeric, setNewNumeric] = useState("5");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (role !== "admin_manager" && role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Taxonomy Management Restricted"
        message="Managing Brand, Origin, Fit, Category, and Low-stock threshold options is restricted to Admin Manager and Developer."
      />
    );
  }

  const activeGroup = TAXONOMY_GROUPS.find((g) => g.kind === selectedKind) ?? TAXONOMY_GROUPS[0]!;
  const items = catalogAttributes.filter((a) => a.kind === selectedKind);
  const numericPreviewVal = activeGroup.hasNumeric ? Math.max(0, Math.round(Number(newNumeric) || 0)) : null;
  const previewCode =
    newLabel.trim() || activeGroup.hasNumeric
      ? generateAttributeCode(
          selectedKind,
          newLabel.trim() || `${numericPreviewVal ?? 0}`,
          numericPreviewVal
        )
      : "";

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) {
      setErrorMsg("Enter a valid option label.");
      return;
    }
    const numericValue = activeGroup.hasNumeric ? Math.max(0, Math.round(Number(newNumeric) || 0)) : null;
    const baseCode = generateAttributeCode(selectedKind, label, numericValue);
    setErrorMsg(null);

    if (liveMode) {
      try {
        const res = await opsLiveApi.createCatalogAttribute({
          kind: selectedKind,
          label,
          numericValue,
          isActive: true,
        });
        await refreshCatalogAttributes();
        setNewLabel("");
        setToast(`Added "${label}" (${res.attribute.code}) to ${activeGroup.label}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to create attribute.");
      }
      return;
    }
    if (!staffUser) return;
    const existingCodes = new Set(items.map((i) => i.code.toLowerCase()));
    let resolvedCode = baseCode;
    let suffix = 2;
    while (existingCodes.has(resolvedCode.toLowerCase())) {
      resolvedCode = `${baseCode.slice(0, 44)}-${suffix}`;
      suffix += 1;
    }
    const created: CatalogAttribute = {
      id: `cat_${generateNonSequentialId(16)}`,
      kind: selectedKind,
      code: resolvedCode,
      label,
      numericValue,
      isActive: true,
    };
    saveCatalogAttribute(
      created,
      createAuditEntry("products", "CATALOG_ATTRIBUTE_CREATED", staffUser, `${selectedKind}:${resolvedCode}`, "—", label)
    );
    setNewLabel("");
    setToast(`Added "${label}" (${resolvedCode}) to ${activeGroup.label}.`);
  };

  const handleSaveEdit = async (attr: CatalogAttribute) => {
    const label = editLabel.trim();
    if (!label) return;
    if (liveMode) {
      try {
        await opsLiveApi.updateCatalogAttribute(attr.id, { label });
        await refreshCatalogAttributes();
        setEditingId(null);
        setToast(`Updated "${label}".`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Update failed.");
      }
      return;
    }
    if (!staffUser) return;
    saveCatalogAttribute(
      { ...attr, label },
      createAuditEntry("products", "CATALOG_ATTRIBUTE_UPDATED", staffUser, `${attr.kind}:${attr.code}`, attr.label, label)
    );
    setEditingId(null);
    setToast(`Updated "${label}".`);
  };

  const handleToggle = async (attr: CatalogAttribute) => {
    const nextActive = !attr.isActive;
    if (liveMode) {
      try {
        await opsLiveApi.updateCatalogAttribute(attr.id, { isActive: nextActive });
        await refreshCatalogAttributes();
        setToast(`${attr.label} ${nextActive ? "enabled" : "disabled"}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Toggle failed.");
      }
      return;
    }
    if (!staffUser) return;
    toggleCatalogAttribute(
      attr.id,
      nextActive,
      createAuditEntry(
        "products",
        nextActive ? "CATALOG_ATTRIBUTE_UPDATED" : "CATALOG_ATTRIBUTE_DEACTIVATED",
        staffUser,
        `${attr.kind}:${attr.code}`,
        String(attr.isActive),
        String(nextActive)
      )
    );
    setToast(`${attr.label} ${nextActive ? "enabled" : "disabled"}.`);
  };

  return (
    <div className="space-y-5" data-testid="products-taxonomy-page">
      <div className="space-y-1.5">
        <Link
          to="/admin/products"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--brand-link-aa)] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Products &amp; Inventory
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
              Catalog Attributes &amp; Taxonomy
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Manage dropdown options used when creating or editing sneaker products.
            </p>
          </div>
          <Link
            to="/admin/products/new"
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center"
          >
            Add Product →
          </Link>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Split-Screen Taxonomy Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Category Selector */}
        <aside
          aria-label="Taxonomy categories"
          className="lg:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 space-y-1"
        >
          {TAXONOMY_GROUPS.map((g) => {
            const count = catalogAttributes.filter((a) => a.kind === g.kind && a.isActive).length;
            const active = selectedKind === g.kind;
            return (
              <button
                key={g.kind}
                type="button"
                data-testid={`taxonomy-group-${g.kind}`}
                onClick={() => {
                  setSelectedKind(g.kind);
                  setEditingId(null);
                  setErrorMsg(null);
                }}
                className={`w-full text-left px-3.5 py-3 rounded-[var(--radius-md)] transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                  active
                    ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                    : "hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
                }`}
              >
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold">{g.label}</p>
                  <p
                    className={`text-[11.5px] truncate ${
                      active ? "text-white/85" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {g.description}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono-num font-semibold shrink-0 ${
                    active ? "bg-black/25 text-white" : "bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Right Live List + Add Form */}
        <section className="lg:col-span-8 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-5">
          <div>
            <h2 className="text-[17px] font-bold">{activeGroup.label}</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">{activeGroup.description}</p>
          </div>

          <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-[13px]">
            <label className={`block ${activeGroup.hasNumeric ? "sm:col-span-4" : "sm:col-span-5"}`}>
              <span className="text-[12px] font-medium block mb-1">Display Label</span>
              <input
                type="text"
                data-testid="taxonomy-add-label"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={activeGroup.hasNumeric ? "e.g., 20 pairs" : "e.g., Ortuseight"}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            {activeGroup.hasNumeric && (
              <label className="block sm:col-span-2">
                <span className="text-[12px] font-medium block mb-1">Pairs</span>
                <input
                  {...numericInputProps((next) => setNewNumeric(next), 4)}
                  data-testid="taxonomy-add-numeric"
                  value={newNumeric}
                  onChange={(e) => setNewNumeric(sanitizeNumericInput(e.target.value).slice(0, 4))}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
            )}
            <label className={`block ${activeGroup.hasNumeric ? "sm:col-span-3" : "sm:col-span-4"}`}>
              <span className="text-[12px] font-medium block mb-1">Code (auto-generated)</span>
              <input
                type="text"
                readOnly
                tabIndex={-1}
                data-testid="taxonomy-add-code"
                value={previewCode}
                placeholder="AUTO-PREVIEW"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] font-mono text-[12px] cursor-default"
              />
            </label>
            <button
              type="submit"
              data-testid="taxonomy-add-submit"
              className="sm:col-span-3 h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Option
            </button>
          </form>

          <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
            {items.length === 0 ? (
              <p className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                No options configured yet.
              </p>
            ) : (
              items.map((attr) => {
                const isEditing = editingId === attr.id;
                return (
                  <div
                    key={attr.id}
                    data-testid={`taxonomy-item-${attr.code}`}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          aria-label={`Edit label for ${attr.code}`}
                          className="h-8 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] max-w-[240px]"
                        />
                      ) : (
                        <span className="font-semibold text-[var(--text-primary)]">{attr.label}</span>
                      )}
                      <span className="font-mono text-[11px] text-[var(--text-muted)] bg-[var(--bg-canvas)] px-1.5 py-0.5 rounded border border-[var(--border-subtle)]">
                        {attr.code}
                      </span>
                      <StatusBadge tone={attr.isActive ? "success" : "neutral"}>
                        {attr.isActive ? "Active" : "Disabled"}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isEditing ? (
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(attr)}
                          className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" aria-hidden="true" />
                          Save
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(attr.id);
                            setEditLabel(attr.label);
                          }}
                          className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggle(attr)}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Power className="w-3.5 h-3.5" aria-hidden="true" />
                        {attr.isActive ? "Disable" : "Enable"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
