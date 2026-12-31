import { Bot, Pencil, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ALLOWED_CHAT_AUTO_REPLY_TOKENS,
  CHAT_AUTO_REPLY_MAX_LENGTH,
  DEFAULT_CHAT_AUTO_REPLY_BODY,
  computeChatStockStatus,
  renderChatAutoReplyTemplate,
  validateChatAutoReplyTemplate,
} from "@aus/shared/utils/chatAutoReply";
import { StatusBadge } from "@common/components/States";
import { useOps } from "../context/OpsContext";
import {
  opsLiveApi,
  type LiveChatAutoReplyGlobalTemplate,
  type LiveChatAutoReplyProductOverride,
} from "../services/liveClient";
import { createAuditEntry } from "../services/opsApi";

const MOCK_GLOBAL_KEY = "aus_mock_chat_auto_reply_global_v1";
const MOCK_OVERRIDES_KEY = "aus_mock_chat_auto_reply_overrides_v1";

interface EditableOverride {
  productId: string;
  productName: string;
  productBrand: string;
  productImage: string | null;
  sampleColorway: string | null;
  stockStatus: "In Stock" | "Low Stock" | "Out of Stock";
  enabled: boolean;
  bodyTemplate: string;
  isNew: boolean;
}

const SAMPLE_GLOBAL_VARS = {
  customerName: "Budi Hartono",
  productName: "Air Force 1 Low",
  colorway: "Triple White",
  stockStatus: "In Stock",
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function insertTokenAtCursor(
  textarea: HTMLTextAreaElement | null,
  currentValue: string,
  token: string,
  onChange: (next: string) => void
) {
  const snippet = `{{${token}}}`;
  if (!textarea) {
    onChange(`${currentValue}${currentValue && !currentValue.endsWith(" ") ? " " : ""}${snippet}`);
    return;
  }
  const start = textarea.selectionStart ?? currentValue.length;
  const end = textarea.selectionEnd ?? currentValue.length;
  const next = currentValue.slice(0, start) + snippet + currentValue.slice(end);
  onChange(next);
  requestAnimationFrame(() => {
    textarea.focus();
    const pos = start + snippet.length;
    textarea.setSelectionRange(pos, pos);
  });
}

export function ChatAutoReplySection({
  onToast,
  onError,
}: {
  onToast: (msg: string) => void;
  onError: (msg: string | null) => void;
}) {
  const { liveMode, role, staffUser, products, appendAudit } = useOps();
  const canEdit = role === "admin_manager" || role === "developer";

  const globalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const overrideTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [loading, setLoading] = useState(liveMode);
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [globalBody, setGlobalBody] = useState(DEFAULT_CHAT_AUTO_REPLY_BODY);
  const [globalMeta, setGlobalMeta] = useState<{ updatedAtWib?: string; updatedByName?: string | null }>({});
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [globalSaving, setGlobalSaving] = useState(false);

  const [overrides, setOverrides] = useState<LiveChatAutoReplyProductOverride[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [editing, setEditing] = useState<EditableOverride | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [overrideSaving, setOverrideSaving] = useState(false);
  const [revertTarget, setRevertTarget] = useState<LiveChatAutoReplyProductOverride | null>(null);
  const [reverting, setReverting] = useState(false);

  useEffect(() => {
    if (!canEdit) return;
    if (!liveMode) {
      const savedGlobal = readJson<{ enabled: boolean; bodyTemplate: string; updatedAtWib?: string } | null>(
        MOCK_GLOBAL_KEY,
        null
      );
      if (savedGlobal) {
        setGlobalEnabled(savedGlobal.enabled);
        setGlobalBody(savedGlobal.bodyTemplate);
        setGlobalMeta({ updatedAtWib: savedGlobal.updatedAtWib });
      }
      const savedOverrides = readJson<LiveChatAutoReplyProductOverride[]>(MOCK_OVERRIDES_KEY, []);
      setOverrides(savedOverrides);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    opsLiveApi
      .getChatAutoReplyTemplates()
      .then((res) => {
        if (cancelled) return;
        const g: LiveChatAutoReplyGlobalTemplate | null = res.globalTemplate;
        if (g) {
          setGlobalEnabled(g.enabled);
          setGlobalBody(g.bodyTemplate);
          setGlobalMeta({ updatedAtWib: g.updatedAtWib, updatedByName: g.updatedByName });
        }
        setOverrides(res.productOverrides);
      })
      .catch((err) => {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : "Failed to load Auto-Reply templates.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [liveMode, canEdit, onError]);

  const activeProducts = useMemo(
    () => products.filter((p) => !p.deletedAt && !p.archivedAt),
    [products]
  );

  const overrideProductIds = useMemo(
    () => new Set(overrides.map((o) => o.productId)),
    [overrides]
  );

  const availableProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (overrideProductIds.has(p.id)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        (p.skuBaseCode ?? "").toLowerCase().includes(q)
      );
    });
  }, [activeProducts, overrideProductIds, productSearch]);

  useEffect(() => {
    if (availableProducts.length === 0) {
      setSelectedProductId("");
      return;
    }
    if (!selectedProductId || !availableProducts.some((p) => p.id === selectedProductId)) {
      setSelectedProductId(availableProducts[0]!.id);
    }
  }, [availableProducts, selectedProductId]);

  const globalPreview = useMemo(
    () => renderChatAutoReplyTemplate(globalBody, SAMPLE_GLOBAL_VARS),
    [globalBody]
  );

  const overridePreview = useMemo(() => {
    if (!editing) return "";
    return renderChatAutoReplyTemplate(editing.bodyTemplate, {
      customerName: "Budi Hartono",
      productName: editing.productName,
      colorway: editing.sampleColorway ?? "selected style",
      stockStatus: editing.stockStatus,
    });
  }, [editing]);

  const handleSaveGlobal = async () => {
    onError(null);
    const check = validateChatAutoReplyTemplate(globalBody, globalEnabled);
    if (!check.ok) {
      setGlobalError(check.error);
      return;
    }
    setGlobalError(null);
    setGlobalSaving(true);
    try {
      if (liveMode) {
        const res = await opsLiveApi.saveGlobalChatAutoReplyTemplate({
          enabled: globalEnabled,
          bodyTemplate: check.normalized,
        });
        setGlobalBody(res.template.bodyTemplate);
        setGlobalEnabled(res.template.enabled);
        setGlobalMeta({
          updatedAtWib: res.template.updatedAtWib,
          updatedByName: res.template.updatedByName,
        });
      } else {
        const nowWib = "Just now";
        writeJson(MOCK_GLOBAL_KEY, {
          enabled: globalEnabled,
          bodyTemplate: check.normalized,
          updatedAtWib: nowWib,
        });
        setGlobalBody(check.normalized);
        setGlobalMeta({ updatedAtWib: nowWib, updatedByName: staffUser?.fullName ?? null });
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              "CHAT_AUTO_REPLY_UPDATED",
              staffUser,
              "global",
              "previous",
              `${globalEnabled ? "enabled" : "disabled"} (${check.normalized.length} chars)`
            )
          );
        }
      }
      onToast("Global default Auto-Reply saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save global Auto-Reply.";
      setGlobalError(msg);
    } finally {
      setGlobalSaving(false);
    }
  };

  const handleStartAddOverride = () => {
    const product = availableProducts.find((p) => p.id === selectedProductId);
    if (!product) return;
    const stockStatus = computeChatStockStatus(
      product.variants.map((v) => ({
        stockAvailable: v.stockAvailable,
        lowStockThreshold: v.lowStockThreshold,
      }))
    );
    setOverrideError(null);
    setEditing({
      productId: product.id,
      productName: product.name,
      productBrand: product.brand,
      productImage: product.images[0] ?? null,
      sampleColorway: product.variants[0]?.colorway ?? null,
      stockStatus,
      enabled: true,
      bodyTemplate: globalBody.trim() || DEFAULT_CHAT_AUTO_REPLY_BODY,
      isNew: true,
    });
  };

  const handleStartEditOverride = (item: LiveChatAutoReplyProductOverride) => {
    setOverrideError(null);
    setEditing({
      productId: item.productId,
      productName: item.productName,
      productBrand: item.productBrand,
      productImage: item.productImage,
      sampleColorway: item.sampleColorway,
      stockStatus: item.stockStatus,
      enabled: item.enabled,
      bodyTemplate: item.bodyTemplate,
      isNew: false,
    });
  };

  const handleSaveOverride = async () => {
    if (!editing) return;
    onError(null);
    const check = validateChatAutoReplyTemplate(editing.bodyTemplate, editing.enabled);
    if (!check.ok) {
      setOverrideError(check.error);
      return;
    }
    setOverrideError(null);
    setOverrideSaving(true);
    try {
      let saved: LiveChatAutoReplyProductOverride;
      if (liveMode) {
        const res = editing.isNew
          ? await opsLiveApi.createProductChatAutoReplyTemplate({
              productId: editing.productId,
              enabled: editing.enabled,
              bodyTemplate: check.normalized,
            })
          : await opsLiveApi.updateProductChatAutoReplyTemplate(editing.productId, {
              enabled: editing.enabled,
              bodyTemplate: check.normalized,
            });
        saved = res.template;
      } else {
        saved = {
          id: `cat_mock_${editing.productId}`,
          scope: "product",
          productId: editing.productId,
          productName: editing.productName,
          productBrand: editing.productBrand,
          productImage: editing.productImage,
          sampleColorway: editing.sampleColorway,
          stockStatus: editing.stockStatus,
          enabled: editing.enabled,
          bodyTemplate: check.normalized,
          updatedByName: staffUser?.fullName ?? null,
          updatedAt: new Date().toISOString(),
          updatedAtWib: "Just now",
        };
        const nextList = [
          ...overrides.filter((o) => o.productId !== editing.productId),
          saved,
        ].sort((a, b) => a.productName.localeCompare(b.productName));
        writeJson(MOCK_OVERRIDES_KEY, nextList);
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              "CHAT_AUTO_REPLY_UPDATED",
              staffUser,
              editing.productName,
              "global",
              `${editing.enabled ? "enabled" : "disabled"} (${check.normalized.length} chars)`
            )
          );
        }
      }
      setOverrides((prev) =>
        [...prev.filter((o) => o.productId !== saved.productId), saved].sort((a, b) =>
          a.productName.localeCompare(b.productName)
        )
      );
      setEditing(null);
      onToast(`Auto-Reply override saved for ${saved.productName}.`);
    } catch (err) {
      setOverrideError(
        err instanceof Error ? err.message : "Failed to save product Auto-Reply override."
      );
    } finally {
      setOverrideSaving(false);
    }
  };

  const handleConfirmRevert = async () => {
    if (!revertTarget) return;
    setReverting(true);
    onError(null);
    try {
      if (liveMode) {
        await opsLiveApi.deleteProductChatAutoReplyTemplate(revertTarget.productId);
      } else {
        const nextList = overrides.filter((o) => o.productId !== revertTarget.productId);
        writeJson(MOCK_OVERRIDES_KEY, nextList);
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              "CHAT_AUTO_REPLY_DELETED",
              staffUser,
              revertTarget.productName,
              "product override",
              "reverted to global default"
            )
          );
        }
      }
      setOverrides((prev) => prev.filter((o) => o.productId !== revertTarget.productId));
      if (editing?.productId === revertTarget.productId) {
        setEditing(null);
      }
      onToast(`${revertTarget.productName} reverted to the global default Auto-Reply.`);
      setRevertTarget(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to remove product override.");
      setRevertTarget(null);
    } finally {
      setReverting(false);
    }
  };

  return (
    <div className="space-y-4 max-w-[920px]" data-testid="chat-auto-reply-section">
      {/* Global Default Auto-Reply Card */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
              <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                Global Default Auto-Reply
              </h2>
            </div>
            <p className="text-[12px] text-[var(--text-muted)]">
              Sent once as an Automated system message when a customer opens a new product chat. Threads remain Unanswered until a human staff member replies.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-[13px] font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="auto-reply-global-toggle"
              checked={globalEnabled}
              disabled={!canEdit || loading}
              onChange={(e) => {
                setGlobalEnabled(e.target.checked);
                setGlobalError(null);
              }}
            />
            <span>{globalEnabled ? "Enabled" : "Disabled"}</span>
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
              Insert Allowlisted Token
            </span>
            <span
              data-testid="auto-reply-global-counter"
              className={`text-[12px] font-mono-num ${
                globalBody.trim().length > CHAT_AUTO_REPLY_MAX_LENGTH
                  ? "text-[var(--status-danger-ink)] font-semibold"
                  : "text-[var(--text-muted)]"
              }`}
            >
              {globalBody.trim().length} / {CHAT_AUTO_REPLY_MAX_LENGTH}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ALLOWED_CHAT_AUTO_REPLY_TOKENS.map((tok) => (
              <button
                key={tok}
                type="button"
                disabled={!canEdit || loading}
                data-testid={`auto-reply-token-${tok}`}
                onClick={() =>
                  insertTokenAtCursor(globalTextareaRef.current, globalBody, tok, (next) => {
                    setGlobalBody(next);
                    setGlobalError(null);
                  })
                }
                className="h-7 px-2.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-mono text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                {`{{${tok}}}`}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <label className="block space-y-1.5 text-[13px]">
            <span className="font-medium text-[var(--text-primary)]">Plain-Text Message</span>
            <textarea
              ref={globalTextareaRef}
              rows={4}
              value={globalBody}
              disabled={!canEdit || loading}
              data-testid="auto-reply-global-textarea"
              placeholder="Hi {{customer_name}}, thanks for asking about {{product_name}}..."
              onChange={(e) => {
                setGlobalBody(e.target.value);
                setGlobalError(null);
              }}
              className="w-full px-3 py-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y leading-relaxed"
            />
          </label>

          <div className="space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-primary)]">
              Live Preview (sample values)
            </span>
            <div
              data-testid="auto-reply-global-preview"
              className="min-h-[108px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2"
            >
              <div className="flex items-center gap-1.5">
                <StatusBadge tone="neutral">Auto-Reply</StatusBadge>
                <span className="text-[11px] text-[var(--text-muted)]">Automated</span>
              </div>
              <p className="text-[12.5px] text-[var(--text-primary)] whitespace-pre-wrap break-words leading-relaxed">
                {globalPreview || "No message entered."}
              </p>
            </div>
          </div>
        </div>

        {globalError && (
          <p
            role="alert"
            data-testid="auto-reply-global-error"
            className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--status-danger-ink)] break-words"
          >
            {globalError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11.5px] text-[var(--text-muted)]">
            {globalMeta.updatedAtWib
              ? `Last updated ${globalMeta.updatedAtWib}${globalMeta.updatedByName ? ` by ${globalMeta.updatedByName}` : ""}`
              : "Using starter default until saved"}
          </span>
          {canEdit && (
            <button
              type="button"
              disabled={globalSaving || loading}
              data-testid="auto-reply-global-save-btn"
              onClick={() => void handleSaveGlobal()}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
            >
              {globalSaving ? "Saving..." : "Save Global Auto-Reply"}
            </button>
          )}
        </div>
      </section>

      {/* Per-Product Overrides Card */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
            Per-Product Overrides
          </h2>
          <p className="text-[12px] text-[var(--text-muted)]">
            Override the global default for specific sneakers (for example sizing fit notes or limited stock notices).
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={productSearch}
                data-testid="auto-reply-product-search"
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search products..."
                aria-label="Search products for Auto-Reply override"
                className="w-full h-10 pl-8 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <select
              value={selectedProductId}
              data-testid="auto-reply-product-select"
              onChange={(e) => setSelectedProductId(e.target.value)}
              aria-label="Select product to override"
              disabled={availableProducts.length === 0}
              className="sm:w-[260px] h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)]"
            >
              {availableProducts.length === 0 ? (
                <option value="">No remaining products</option>
              ) : (
                availableProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={!selectedProductId}
              data-testid="auto-reply-add-override-btn"
              onClick={handleStartAddOverride}
              className="h-10 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add Override
            </button>
          </div>
        )}

        {editing && (
          <div
            data-testid="auto-reply-override-editor"
            className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {editing.productImage && (
                  <img
                    src={editing.productImage}
                    alt=""
                    width={36}
                    height={36}
                    className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain border border-[var(--border-subtle)] shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                    {editing.isNew ? "New Override:" : "Edit Override:"} {editing.productName}
                  </p>
                  <p className="text-[11.5px] text-[var(--text-muted)]">
                    Colorway: {editing.sampleColorway ?? "selected style"} · Stock: {editing.stockStatus}
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-[12.5px] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="auto-reply-override-toggle"
                  checked={editing.enabled}
                  onChange={(e) => {
                    setEditing({ ...editing, enabled: e.target.checked });
                    setOverrideError(null);
                  }}
                />
                <span>{editing.enabled ? "Enabled" : "Disabled"}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_CHAT_AUTO_REPLY_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    data-testid={`auto-reply-override-token-${tok}`}
                    onClick={() =>
                      insertTokenAtCursor(
                        overrideTextareaRef.current,
                        editing.bodyTemplate,
                        tok,
                        (next) => {
                          setEditing({ ...editing, bodyTemplate: next });
                          setOverrideError(null);
                        }
                      )
                    }
                    className="h-7 px-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[11px] font-mono text-[var(--text-primary)] cursor-pointer"
                  >
                    {`{{${tok}}}`}
                  </button>
                ))}
              </div>
              <span
                data-testid="auto-reply-override-counter"
                className={`text-[12px] font-mono-num ${
                  editing.bodyTemplate.trim().length > CHAT_AUTO_REPLY_MAX_LENGTH
                    ? "text-[var(--status-danger-ink)] font-semibold"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {editing.bodyTemplate.trim().length} / {CHAT_AUTO_REPLY_MAX_LENGTH}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <textarea
                ref={overrideTextareaRef}
                rows={4}
                value={editing.bodyTemplate}
                data-testid="auto-reply-override-textarea"
                aria-label={`Auto-Reply override message for ${editing.productName}`}
                onChange={(e) => {
                  setEditing({ ...editing, bodyTemplate: e.target.value });
                  setOverrideError(null);
                }}
                className="w-full px-3 py-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] resize-y leading-relaxed"
              />
              <div
                data-testid="auto-reply-override-preview"
                className="min-h-[104px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <StatusBadge tone="neutral">Auto-Reply</StatusBadge>
                  <span className="text-[11px] text-[var(--text-muted)]">Live product preview</span>
                </div>
                <p className="text-[12.5px] text-[var(--text-primary)] whitespace-pre-wrap break-words leading-relaxed">
                  {overridePreview || "No message entered."}
                </p>
              </div>
            </div>

            {overrideError && (
              <p
                role="alert"
                data-testid="auto-reply-override-error"
                className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--status-danger-ink)] break-words"
              >
                {overrideError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setOverrideError(null);
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={overrideSaving}
                data-testid="auto-reply-override-save-btn"
                onClick={() => void handleSaveOverride()}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
              >
                {overrideSaving ? "Saving..." : "Save Override"}
              </button>
            </div>
          </div>
        )}

        {overrides.length === 0 ? (
          <p className="text-[12.5px] text-[var(--text-muted)] py-2">
            No per-product overrides configured. All product chats use the Global Default Auto-Reply.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]" data-testid="auto-reply-overrides-list">
            {overrides.map((item) => (
              <li
                key={item.productId}
                data-testid={`auto-reply-override-row-${item.productId}`}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {item.productImage && (
                    <img
                      src={item.productImage}
                      alt=""
                      width={40}
                      height={40}
                      className="w-10 h-10 rounded-[var(--radius-sm)] shoe-mat object-contain border border-[var(--border-subtle)] shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                        {item.productName}
                      </p>
                      <StatusBadge tone={item.enabled ? "success" : "neutral"}>
                        {item.enabled ? "Enabled" : "Disabled"}
                      </StatusBadge>
                      <span className="text-[11px] text-[var(--text-muted)]">{item.stockStatus}</span>
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)] truncate">
                      {item.bodyTemplate || "(disabled — no message)"}
                    </p>
                  </div>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`auto-reply-edit-${item.productId}`}
                      onClick={() => handleStartEditOverride(item)}
                      className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      data-testid={`auto-reply-revert-${item.productId}`}
                      onClick={() => setRevertTarget(item)}
                      className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Revert to Global
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {revertTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55 transition-none"
            role="presentation"
            onClick={() => !reverting && setRevertTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="revert-autoreply-title"
              data-testid="auto-reply-revert-modal"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[440px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-[var(--status-danger-ink)] shrink-0" aria-hidden="true" />
                  <h3 id="revert-autoreply-title" className="text-[15px] font-bold text-[var(--text-primary)]">
                    Revert Override to Global?
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close confirmation"
                  onClick={() => !reverting && setRevertTarget(null)}
                  className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                Remove the custom Auto-Reply for <strong>{revertTarget.productName}</strong>? New chats on this sneaker will use the Global Default Auto-Reply instead.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={reverting}
                  onClick={() => setRevertTarget(null)}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={reverting}
                  data-testid="auto-reply-revert-confirm-btn"
                  onClick={() => void handleConfirmRevert()}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-ink)] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                >
                  {reverting ? "Reverting..." : "Revert to Global"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
