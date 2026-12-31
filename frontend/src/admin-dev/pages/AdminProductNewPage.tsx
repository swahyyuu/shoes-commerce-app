import { ArrowLeft, ImageIcon, Plus, RefreshCw, ShieldAlert, Trash2, Upload, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import {
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
} from "@aus/shared/contracts/common";
import { generateAutoSkuBaseCode } from "@aus/shared/utils/ids";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { formatIdr } from "@common/format";
import {
  decimalInputProps,
  numericInputProps,
  sanitizeDecimalInput,
  sanitizeNumericInput,
} from "@common/utils/inputGuards";
import type { ProductVariantDraft } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { createAuditEntry, upsertProductMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import {
  classifyProductImageUploadError,
  toOpsPreviewImageUrl,
} from "../utils/opsHelpers";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const MAX_HERO_IMAGE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MOCK_FALLBACK_IMAGE = "/shoes-catalog/nike-air-force-1-low/01-hero.webp";

async function hasValidImageMagicBytes(file: File): Promise<boolean> {
  try {
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const isJpeg = header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng =
      header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a;
    const isWebp =
      header.length >= 12 &&
      String.fromCharCode(header[0]!, header[1]!, header[2]!, header[3]!) === "RIFF" &&
      String.fromCharCode(header[8]!, header[9]!, header[10]!, header[11]!) === "WEBP";
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read the selected image file."));
    reader.readAsDataURL(file);
  });
}

interface ProductSplitFormProps {
  mode: "page" | "modal";
  onClose?: () => void;
  onSaved?: () => void;
}

/**
 * Shared 2-column split Add/Edit Product form used by both:
 * - Wide portaled independent modal on /admin/products (FR-1100-22)
 * - Direct route /admin/products/new
 */
export function ProductSplitForm({ mode, onClose, onSaved }: ProductSplitFormProps) {
  const navigate = useNavigate();
  const {
    staffUser,
    products,
    catalogAttributes,
    upsertProduct,
    productDraft,
    updateProductDraft,
    resetProductDraft,
    liveMode,
    refreshProducts,
  } = useOps();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [variantNotice, setVariantNotice] = useState<string | null>(null);
  const [selectedImageUrl, setSelectedImageUrl] = useState<string>("");
  const [previewImageUrl, setPreviewImageUrl] = useState<string>("");
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const lastUploadFileRef = useRef<File | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{
    idx: number;
    colorway: string;
    sizeCount: number;
    isPersisted: boolean;
  } | null>(null);
  const [removingColorway, setRemovingColorway] = useState(false);
  const removeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const removeModalTitleId = useId();
  const [skuSeed, setSkuSeed] = useState(() =>
    Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4).padEnd(4, "2")
  );
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  const brandOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "brand" && a.isActive),
    [catalogAttributes]
  );
  const originOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "brand_origin" && a.isActive),
    [catalogAttributes]
  );
  const fitOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "fit" && a.isActive),
    [catalogAttributes]
  );
  const categoryOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "category" && a.isActive),
    [catalogAttributes]
  );
  const thresholdOptions = useMemo(
    () => catalogAttributes.filter((a) => a.kind === "low_stock_threshold" && a.isActive),
    [catalogAttributes]
  );

  const activeEditingProduct = productDraft.editingProductId
    ? products.find((p) => p.id === productDraft.editingProductId)
    : undefined;

  useEffect(() => {
    if (activeEditingProduct?.images[0]) {
      setSelectedImageUrl(activeEditingProduct.images[0]);
      setPreviewImageUrl(toOpsPreviewImageUrl(activeEditingProduct.images[0]));
    } else if (!activeEditingProduct) {
      setSelectedImageUrl("");
      setPreviewImageUrl("");
    }
    setUploadError(null);
    setUploadNotice(null);
    lastUploadFileRef.current = null;
  }, [activeEditingProduct?.id]);

  const resolvedStatus: "" | "active" | "draft" = activeEditingProduct
    ? (productDraft.status || (productDraft.isDraft ? "draft" : "active"))
    : (productDraft.status ?? "");

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setErrorMsg(null);
  };

  const autoSku = useMemo(
    () =>
      generateAutoSkuBaseCode({
        brand: productDraft.brand || "AUS",
        category: productDraft.activityCategory || "casual_lifestyle",
        suffix: skuSeed,
      }),
    [productDraft.brand, productDraft.activityCategory, skuSeed]
  );

  const effectiveSku = activeEditingProduct ? activeEditingProduct.skuBaseCode : autoSku;

  useEffect(() => {
    if (!activeEditingProduct && productDraft.skuBaseCode !== autoSku) {
      updateProductDraft({ skuBaseCode: autoSku });
    }
  }, [activeEditingProduct, productDraft.skuBaseCode, autoSku, updateProductDraft]);

  const handleClose = () => {
    resetProductDraft();
    setFieldErrors({});
    setErrorMsg(null);
    setUploadError(null);
    setUploadNotice(null);
    setSelectedImageUrl("");
    setPreviewImageUrl("");
    lastUploadFileRef.current = null;
    if (onClose) onClose();
    else navigate("/admin/products");
  };

  const handleCancelAndClear = () => {
    handleClose();
  };

  const processHeroImageFile = async (file: File) => {
    lastUploadFileRef.current = file;
    const allowedMime = ["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(file.type);
    const allowedExt = /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!allowedMime && !allowedExt) {
      setUploadError("Unsupported file type. Upload a valid JPG, JPEG, PNG, or WebP image.");
      setUploadNotice(null);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_HERO_IMAGE_BYTES) {
      setUploadError("Image exceeds the 5 MB limit. Choose a smaller JPG, PNG, or WebP file.");
      setUploadNotice(null);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
      return;
    }
    setUploadError(null);
    setUploadNotice(null);
    setUploadingImage(true);
    try {
      if (liveMode) {
        const dataBase64 = await readFileAsDataUrl(file);
        const uploaded = await opsLiveApi.uploadProductImage({
          filename: file.name,
          mimeType: file.type || undefined,
          dataBase64,
        });
        setSelectedImageUrl(uploaded.publicUrl);
        setPreviewImageUrl(uploaded.url || toOpsPreviewImageUrl(uploaded.publicUrl));
        setUploadNotice(
          `Converted & uploaded ${uploaded.width}×${uploaded.height} WebP (${Math.round(uploaded.sizeBytes / 1024)} KB)`
        );
      } else {
        const validMagic = await hasValidImageMagicBytes(file);
        if (!validMagic) {
          setUploadError("Unsupported file type. Upload a valid JPG, JPEG, PNG, or WebP image.");
          setUploadNotice(null);
          return;
        }
        const dataUrl = await readFileAsDataUrl(file);
        setSelectedImageUrl(DEFAULT_MOCK_FALLBACK_IMAGE);
        setPreviewImageUrl(dataUrl);
        setUploadNotice(
          `Loaded ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB) — optimized WebP preview ready`
        );
      }
    } catch (err) {
      setUploadError(classifyProductImageUploadError(err));
      setUploadNotice(null);
    } finally {
      setUploadingImage(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  };

  const handleWebpFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void processHeroImageFile(file);
  };

  const handleRemoveHeroImage = () => {
    setSelectedImageUrl("");
    setPreviewImageUrl("");
    setUploadNotice(null);
    setUploadError(null);
    lastUploadFileRef.current = null;
    if (uploadInputRef.current) uploadInputRef.current.value = "";
  };

  const pricePreview = Number(productDraft.priceIdr) || 0;
  const variantRows: ProductVariantDraft[] =
    productDraft.variants && productDraft.variants.length > 0
      ? productDraft.variants
      : [
          {
            colorway: productDraft.colorway,
            sizeEu: productDraft.sizeEu,
            priceIdr: productDraft.priceIdr,
            stockAvailable: productDraft.stockAvailable,
            lowStockThreshold: productDraft.lowStockThreshold || "5",
          },
        ];
  const stockPreview = variantRows.reduce((sum, v) => sum + (Number(v.stockAvailable) || 0), 0);

  const syncVariants = (next: ProductVariantDraft[]) => {
    const first = next[0];
    updateProductDraft({
      variants: next,
      ...(first
        ? {
            colorway: first.colorway,
            sizeEu: first.sizeEu,
            priceIdr: first.priceIdr,
            stockAvailable: first.stockAvailable,
            lowStockThreshold: first.lowStockThreshold,
          }
        : {}),
    });
  };

  const handleVariantChange = (idx: number, patch: Partial<ProductVariantDraft>) => {
    const next = variantRows.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    syncVariants(next);
  };

  const handleAddVariantOption = () => {
    const base = variantRows[0];
    setVariantNotice(null);
    syncVariants([
      ...variantRows,
      {
        colorway: "",
        sizeEu: base?.sizeEu || "42",
        priceIdr: base?.priceIdr || productDraft.priceIdr || "",
        stockAvailable: "0",
        lowStockThreshold: productDraft.lowStockThreshold || "5",
      },
    ]);
  };

  const colorwayGroups = useMemo(() => {
    const map = new Map<string, { label: string; count: number; hasPersisted: boolean }>();
    for (const row of variantRows) {
      const raw = row.colorway.trim();
      const key = raw.toLowerCase() || "__blank__";
      const cur = map.get(key);
      if (cur) {
        cur.count += 1;
        if (row.id) cur.hasPersisted = true;
      } else {
        map.set(key, { label: raw || "Untitled Option", count: 1, hasPersisted: Boolean(row.id) });
      }
    }
    return map;
  }, [variantRows]);

  const activeColorOptionCount = colorwayGroups.size;
  const persistedColorwayCount = useMemo(() => {
    const set = new Set<string>();
    for (const row of variantRows) {
      if (row.id && row.colorway.trim()) {
        set.add(row.colorway.trim().toLowerCase());
      }
    }
    return set.size;
  }, [variantRows]);
  const primaryColorKey = variantRows[0]?.colorway.trim().toLowerCase() || "__blank__";

  const closeRemoveModal = () => {
    if (removingColorway) return;
    setRemoveTarget(null);
    removeTriggerRef.current?.focus();
  };

  useEffect(() => {
    if (!removeTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRemoveModal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [removeTarget, removingColorway]);

  const handleConfirmRemoveVariant = async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    setErrorMsg(null);

    if (!target.isPersisted) {
      const next = variantRows.filter((_, i) => i !== target.idx);
      if (next.length === 0) {
        setErrorMsg("At least 1 primary color variant must remain active.");
        setRemoveTarget(null);
        return;
      }
      syncVariants(next);
      setVariantNotice(`Removed unsaved option "${target.colorway}".`);
      setRemoveTarget(null);
      removeTriggerRef.current?.focus();
      return;
    }

    const normalizedKey = target.colorway.trim().toLowerCase();
    const remainingPersisted = new Set(
      variantRows
        .filter((r) => r.id && r.colorway.trim().toLowerCase() !== normalizedKey)
        .map((r) => r.colorway.trim().toLowerCase())
    );
    if (remainingPersisted.size === 0) {
      setErrorMsg("At least 1 primary color variant must remain active.");
      setRemoveTarget(null);
      return;
    }

    if (liveMode && activeEditingProduct) {
      setRemovingColorway(true);
      try {
        const res = await opsLiveApi.deactivateProductColorway(
          activeEditingProduct.id,
          target.colorway
        );
        await refreshProducts();
        const refreshed = (res.product as { variants?: Array<Record<string, unknown>> }).variants;
        const nextDraftRows: ProductVariantDraft[] = Array.isArray(refreshed)
          ? refreshed.map((rv) => ({
              id: String(rv.id ?? ""),
              colorway: String(rv.colorway ?? ""),
              sizeEu: String(rv.sizeEu ?? 42),
              priceIdr: String(rv.priceIdr ?? ""),
              stockAvailable: String(rv.stockAvailable ?? 0),
              lowStockThreshold: String(rv.lowStockThreshold ?? 5),
            }))
          : variantRows.filter((r) => r.colorway.trim().toLowerCase() !== normalizedKey);
        syncVariants(nextDraftRows);
        setVariantNotice(
          `Removed "${target.colorway}" (${res.deactivatedCount} ${res.deactivatedCount === 1 ? "size" : "sizes"}) — hidden from storefront, order history preserved.`
        );
        setRemoveTarget(null);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to remove color variant option."
        );
        setRemoveTarget(null);
      } finally {
        setRemovingColorway(false);
      }
      return;
    }

    // Mock mode: commit immediately to active product state so reopening/navigating reflects removal
    const nextRows = variantRows.filter(
      (r) => !(r.id && r.colorway.trim().toLowerCase() === normalizedKey)
    );
    if (activeEditingProduct && staffUser) {
      const removedVars = activeEditingProduct.variants.filter(
        (v) => v.colorway.trim().toLowerCase() === normalizedKey
      );
      const remainingVars = activeEditingProduct.variants.filter(
        (v) => v.colorway.trim().toLowerCase() !== normalizedKey
      );
      upsertProduct(
        { ...activeEditingProduct, variants: remainingVars },
        createAuditEntry(
          "products",
          "VARIANT_COLOR_DEACTIVATED",
          staffUser,
          activeEditingProduct.skuBaseCode,
          `${target.colorway} (${removedVars.length} ${removedVars.length === 1 ? "size" : "sizes"}, active)`,
          `${target.colorway} (soft-deleted, hidden from storefront)`
        )
      );
    }
    syncVariants(nextRows);
    setVariantNotice(
      `Removed "${target.colorway}" (${target.sizeCount} ${target.sizeCount === 1 ? "size" : "sizes"}) — hidden from storefront, order history preserved.`
    );
    setRemoveTarget(null);
  };

  const splitColumns = (
    <div className="flex flex-col lg:flex-row gap-5 min-h-0 flex-1 overflow-hidden">
      {/* Left Column: Media Upload (Option 1B), Quick Selectors, Visibility & Live Summary */}
      <aside className="lg:w-[340px] shrink-0 space-y-4 lg:overflow-y-auto pr-0.5">
        <div
          data-testid="product-hero-image-card"
          className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3"
        >
          <div className="flex items-center gap-3">
            {previewImageUrl ? (
              <img
                src={previewImageUrl}
                alt="Product hero preview"
                data-testid="product-hero-preview-img"
                width={72}
                height={72}
                className="w-[72px] h-[72px] rounded-[var(--radius-md)] shoe-mat object-contain p-1 border border-[var(--border-subtle)] shrink-0"
              />
            ) : (
              <div
                data-testid="product-hero-preview-placeholder"
                className="w-[72px] h-[72px] rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] flex flex-col items-center justify-center text-[var(--text-muted)] shrink-0"
              >
                <ImageIcon className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0 space-y-0.5 text-[12px]">
              <p className="font-semibold text-[var(--text-primary)]">Product Hero Image</p>
              <p className="text-[var(--text-muted)] leading-snug">
                JPG, PNG, or WebP — auto-converted to optimized WebP (max 5 MB).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`flex-1 min-w-[140px] h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-none ${
                uploadingImage ? "opacity-60 pointer-events-none" : ""
              }`}
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {uploadingImage ? "Uploading..." : previewImageUrl ? "Replace Image" : "Upload Image"}
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                data-testid="product-webp-upload"
                disabled={uploadingImage}
                onChange={handleWebpFileChange}
                className="sr-only"
              />
            </label>
            {previewImageUrl && (
              <button
                type="button"
                data-testid="product-hero-remove-btn"
                onClick={handleRemoveHeroImage}
                className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--status-danger-bg)] text-[12px] font-semibold text-[var(--status-danger-ink)] inline-flex items-center gap-1 cursor-pointer transition-none"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
          {uploadNotice && (
            <p
              data-testid="product-hero-upload-notice"
              className="rounded-[var(--radius-md)] bg-[var(--status-success-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--status-success-ink)] leading-snug break-words"
            >
              {uploadNotice}
            </p>
          )}
          {uploadError && (
            <div
              role="alert"
              data-testid="product-hero-upload-error"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-3 py-2 text-[12px] text-[var(--status-danger-ink)] space-y-1.5"
            >
              <p className="font-medium leading-snug">{uploadError}</p>
              <div className="flex items-center gap-2">
                {lastUploadFileRef.current && (
                  <button
                    type="button"
                    data-testid="product-hero-upload-retry"
                    onClick={() => {
                      if (lastUploadFileRef.current) {
                        void processHeroImageFile(lastUploadFileRef.current);
                      }
                    }}
                    className="font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Upload again
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 grid grid-cols-2 gap-2.5 text-[12.5px]">
          <div className="col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="prod-brand" className="block text-[11.5px] font-medium">
                Brand
              </label>
              <Link
                to="/admin/products/attributes"
                onClick={() => onClose?.()}
                className="text-[11px] font-semibold text-[var(--brand-link-aa)] hover:underline"
              >
                Manage →
              </Link>
            </div>
            <select
              id="prod-brand"
              data-testid="product-draft-brand"
              aria-invalid={Boolean(fieldErrors.brand)}
              value={productDraft.brand}
              onChange={(e) => {
                updateProductDraft({ brand: e.target.value });
                clearFieldError("brand");
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="">Select brand...</option>
              {brandOptions.map((b) => (
                <option key={b.id} value={b.label}>{b.label}</option>
              ))}
            </select>
            {fieldErrors.brand && (
              <p role="alert" data-testid="product-err-brand" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.brand}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="prod-origin" className="block text-[11.5px] font-medium mb-1">
              Brand Origin
            </label>
            <select
              id="prod-origin"
              data-testid="product-draft-origin"
              aria-invalid={Boolean(fieldErrors.brandOrigin)}
              value={productDraft.brandOrigin}
              onChange={(e) => {
                updateProductDraft({ brandOrigin: e.target.value as BrandOrigin | "" });
                clearFieldError("brandOrigin");
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="">Select origin...</option>
              {originOptions.map((o) => (
                <option key={o.id} value={o.code}>{o.label}</option>
              ))}
            </select>
            {fieldErrors.brandOrigin && (
              <p role="alert" data-testid="product-err-origin" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.brandOrigin}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="prod-gender" className="block text-[11.5px] font-medium mb-1">
              Fit / Gender
            </label>
            <select
              id="prod-gender"
              data-testid="product-draft-fit"
              aria-invalid={Boolean(fieldErrors.gender)}
              value={productDraft.gender}
              onChange={(e) => {
                updateProductDraft({ gender: e.target.value as Gender | "" });
                clearFieldError("gender");
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="">Select gender...</option>
              {fitOptions.map((f) => (
                <option key={f.id} value={f.code}>{f.label}</option>
              ))}
            </select>
            {fieldErrors.gender && (
              <p role="alert" data-testid="product-err-gender" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.gender}
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label htmlFor="prod-activity" className="block text-[11.5px] font-medium mb-1">
              Category
            </label>
            <select
              id="prod-activity"
              data-testid="product-draft-category"
              aria-invalid={Boolean(fieldErrors.activityCategory)}
              value={productDraft.activityCategory}
              onChange={(e) => {
                updateProductDraft({ activityCategory: e.target.value as ActivityCategory | "" });
                clearFieldError("activityCategory");
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="">Select category...</option>
              {categoryOptions.map((c) => (
                <option key={c.id} value={c.code}>{c.label}</option>
              ))}
            </select>
            {fieldErrors.activityCategory && (
              <p role="alert" data-testid="product-err-category" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.activityCategory}
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label htmlFor="prod-status" className="block text-[11.5px] font-medium mb-1">
              Status
            </label>
            <select
              id="prod-status"
              data-testid="product-draft-status"
              aria-invalid={Boolean(fieldErrors.status)}
              value={resolvedStatus}
              onChange={(e) => {
                const next = e.target.value as "" | "active" | "draft";
                updateProductDraft({
                  status: next,
                  isDraft: next === "draft",
                });
                clearFieldError("status");
              }}
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="">Select status...</option>
              <option value="active">Active (Published)</option>
              <option value="draft">Draft (Hidden)</option>
            </select>
            {fieldErrors.status && (
              <p role="alert" data-testid="product-err-status" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.status}
              </p>
            )}
          </div>
        </div>

        {/* Live Summary Card */}
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-[12px] space-y-1.5">
          <p className="font-semibold text-[var(--text-secondary)] uppercase tracking-wide text-[10.5px]">
            Live Preview Summary
          </p>
          <p className="font-bold text-[13.5px] text-[var(--text-primary)] truncate">
            {productDraft.name.trim() || "Untitled Sneaker Model"}
          </p>
          <div className="flex items-center justify-between gap-2 font-mono-num">
            <span className="text-[var(--text-muted)]">{effectiveSku}</span>
            <span className="font-bold text-[var(--brand-link-aa)]">
              {pricePreview > 0 ? formatIdr(pricePreview) : "Rp 0"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
            <span>EU {productDraft.sizeEu || "—"} · {productDraft.colorway || "Colorway"}</span>
            <span className="font-mono-num">{stockPreview} pairs</span>
          </div>
        </div>
      </aside>

      {/* Right Column: Compact Rows & Columns Form Fields */}
      <div className="flex-1 min-w-0 lg:overflow-y-auto space-y-4 pr-0.5">
        {errorMsg && <ValidationSummary errors={[errorMsg]} />}
        {variantNotice && <StatusBadge tone="success">{variantNotice}</StatusBadge>}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-[13px]">
          <div className="sm:col-span-2">
            <label htmlFor="prod-name" className="block text-[12px] font-medium mb-1">
              Product Name
            </label>
            <input
              id="prod-name"
              data-testid="product-draft-name"
              aria-invalid={Boolean(fieldErrors.name)}
              value={productDraft.name}
              onChange={(e) => {
                updateProductDraft({ name: e.target.value });
                clearFieldError("name");
              }}
              placeholder="e.g., Compass Gazelle Low Black White"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
            {fieldErrors.name && (
              <p role="alert" data-testid="product-err-name" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.name}
              </p>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="prod-sku" className="block text-[12px] font-medium">
                SKU Base Code (Auto)
              </label>
              {!activeEditingProduct && (
                <button
                  type="button"
                  data-testid="product-sku-regenerate"
                  onClick={() =>
                    setSkuSeed(
                      Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4).padEnd(4, "2")
                    )
                  }
                  className="text-[11px] font-semibold text-[var(--brand-link-aa)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Regenerate
                </button>
              )}
            </div>
            <input
              id="prod-sku"
              data-testid="product-draft-sku"
              readOnly
              value={effectiveSku}
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] font-mono text-[12px] text-[var(--text-secondary)]"
            />
          </div>

          <div>
            <label htmlFor="prod-price" className="block text-[12px] font-medium mb-1">
              Price (IDR)
            </label>
            <input
              id="prod-price"
              data-testid="product-draft-price"
              {...numericInputProps((next) => {
                if (variantRows.length > 0) {
                  handleVariantChange(0, { priceIdr: next });
                } else {
                  updateProductDraft({ priceIdr: next });
                }
              })}
              value={productDraft.priceIdr}
              onChange={(e) => {
                const next = sanitizeNumericInput(e.target.value);
                if (variantRows.length > 0) {
                  handleVariantChange(0, { priceIdr: next });
                } else {
                  updateProductDraft({ priceIdr: next });
                }
              }}
              placeholder="e.g., 438000"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="prod-weight" className="block text-[12px] font-medium mb-1">
              Weight (grams)
            </label>
            <input
              id="prod-weight"
              data-testid="product-draft-weight"
              aria-invalid={Boolean(fieldErrors.weightGrams)}
              {...numericInputProps((next) => {
                updateProductDraft({ weightGrams: next });
                clearFieldError("weightGrams");
              }, 5)}
              value={productDraft.weightGrams}
              onChange={(e) => {
                updateProductDraft({ weightGrams: sanitizeNumericInput(e.target.value).slice(0, 5) });
                clearFieldError("weightGrams");
              }}
              placeholder="e.g., 950"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
            {fieldErrors.weightGrams && (
              <p role="alert" data-testid="product-err-weight" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.weightGrams}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="prod-lowstock" className="block text-[12px] font-medium mb-1">
              Low-Stock Threshold
            </label>
            <select
              id="prod-lowstock"
              data-testid="product-draft-lowstock"
              aria-invalid={Boolean(fieldErrors.lowStockThreshold)}
              value={productDraft.lowStockThreshold}
              onChange={(e) => {
                updateProductDraft({ lowStockThreshold: e.target.value });
                clearFieldError("lowStockThreshold");
              }}
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            >
              <option value="">Select threshold...</option>
              {thresholdOptions.map((t) => (
                <option key={t.id} value={String(t.numericValue ?? t.code)}>
                  {t.label}
                </option>
              ))}
            </select>
            {fieldErrors.lowStockThreshold && (
              <p role="alert" data-testid="product-err-lowstock" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.lowStockThreshold}
              </p>
            )}
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="prod-desc" className="block text-[12px] font-medium mb-1">
              Description
            </label>
            <textarea
              id="prod-desc"
              rows={3}
              aria-invalid={Boolean(fieldErrors.description)}
              value={productDraft.description}
              onChange={(e) => {
                updateProductDraft({ description: e.target.value });
                clearFieldError("description");
              }}
              placeholder="Material, sole type, fit guidance, box contents..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
            {fieldErrors.description && (
              <p role="alert" data-testid="product-err-description" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.description}
              </p>
            )}
          </div>
        </div>

        {/* Multi-Color Variant & Stock Table (FR-1110-05) */}
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[12px] font-bold text-[var(--text-primary)]">
                Primary Variant &amp; Stock
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {activeColorOptionCount} {activeColorOptionCount === 1 ? "color option" : "color options"} · {variantRows.length} {variantRows.length === 1 ? "SKU row" : "SKU rows"} · EU sizing (soft-delete preserves order history)
              </p>
            </div>
            <button
              type="button"
              data-testid="product-add-variant-option-btn"
              onClick={handleAddVariantOption}
              className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] text-[12px] font-semibold text-[var(--brand-link-aa)] inline-flex items-center gap-1 cursor-pointer transition-none"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Option
            </button>
          </div>
          {persistedColorwayCount <= 1 && activeColorOptionCount === 1 && (
            <div
              data-testid="product-variant-min-one-hint"
              className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11.5px] text-[var(--text-muted)]"
            >
              At least 1 primary color variant must remain active.
            </div>
          )}
          <div className="divide-y divide-[var(--border-subtle)]">
            {variantRows.map((v, idx) => {
              const isPrimary = idx === 0;
              const isPersisted = Boolean(v.id);
              const colorKey = v.colorway.trim().toLowerCase() || "__blank__";
              const isPrimaryColorGroup = colorKey === primaryColorKey;
              const groupInfo = colorwayGroups.get(colorKey);
              const displayColor = v.colorway.trim() || `Option ${idx + 1}`;
              const label = isPrimary
                ? "Primary Color Option"
                : v.colorway.trim()
                  ? `Color Option · ${v.colorway.trim()}`
                  : `Color Option ${idx + 1}`;
              const canRemove = isPersisted
                ? persistedColorwayCount > 1
                : variantRows.length > 1;
              return (
                <div
                  key={v.id ?? `new-var-${idx}`}
                  data-testid={`product-variant-row-${idx}`}
                  className="p-3.5 space-y-2.5 text-[12.5px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11.5px] font-semibold text-[var(--text-secondary)]">
                        {label}
                      </span>
                      {(isPrimary || isPrimaryColorGroup) && idx === 0 && (
                        <StatusBadge tone="info">Primary</StatusBadge>
                      )}
                      {isPersisted && (
                        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                          ID preserved
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid={`product-variant-remove-${idx}`}
                      disabled={!canRemove}
                      aria-disabled={!canRemove}
                      aria-label={`Remove ${displayColor} color option`}
                      title={
                        canRemove
                          ? `Remove ${displayColor} color option`
                          : "At least 1 primary color variant must remain active."
                      }
                      onClick={(e) => {
                        if (!canRemove) return;
                        removeTriggerRef.current = e.currentTarget;
                        setRemoveTarget({
                          idx,
                          colorway: v.colorway.trim() || `Option ${idx + 1}`,
                          sizeCount: isPersisted ? (groupInfo?.count ?? 1) : 1,
                          isPersisted,
                        });
                      }}
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-sm)] border text-[11px] font-semibold transition-none ${
                        canRemove
                          ? "border-[var(--status-danger-border,var(--border-strong))] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] cursor-pointer"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor={`prod-colorway-${idx}`} className="block text-[11.5px] font-medium mb-1">
                        Colorway / Label
                      </label>
                      <input
                        id={isPrimary ? "prod-colorway" : `prod-colorway-${idx}`}
                        data-testid={`product-variant-colorway-${idx}`}
                        value={v.colorway}
                        onChange={(e) => handleVariantChange(idx, { colorway: e.target.value })}
                        placeholder="e.g., Sail / Crimson"
                        className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                    </div>
                    <div>
                      <label htmlFor={`prod-size-${idx}`} className="block text-[11.5px] font-medium mb-1">
                        EU Size
                      </label>
                      <input
                        id={isPrimary ? "prod-size" : `prod-size-${idx}`}
                        data-testid={`product-variant-size-${idx}`}
                        {...decimalInputProps(
                          (next) => handleVariantChange(idx, { sizeEu: next }),
                          1
                        )}
                        value={v.sizeEu}
                        onChange={(e) =>
                          handleVariantChange(idx, {
                            sizeEu: sanitizeDecimalInput(e.target.value, 1),
                          })
                        }
                        placeholder="e.g., 42"
                        className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                      />
                    </div>
                    <div>
                      <label htmlFor={`prod-var-price-${idx}`} className="block text-[11.5px] font-medium mb-1">
                        Price (IDR)
                      </label>
                      <input
                        id={`prod-var-price-${idx}`}
                        data-testid={`product-variant-price-${idx}`}
                        {...numericInputProps((next) =>
                          handleVariantChange(idx, { priceIdr: next })
                        )}
                        value={v.priceIdr}
                        onChange={(e) =>
                          handleVariantChange(idx, {
                            priceIdr: sanitizeNumericInput(e.target.value),
                          })
                        }
                        placeholder="e.g., 438000"
                        className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                      />
                    </div>
                    <div>
                      <label htmlFor={`prod-stock-${idx}`} className="block text-[11.5px] font-medium mb-1">
                        Stock Available
                      </label>
                      <input
                        id={isPrimary ? "prod-stock" : `prod-stock-${idx}`}
                        data-testid={`product-variant-stock-${idx}`}
                        {...numericInputProps((next) =>
                          handleVariantChange(idx, { stockAvailable: next })
                        )}
                        value={v.stockAvailable}
                        onChange={(e) =>
                          handleVariantChange(idx, {
                            stockAvailable: sanitizeNumericInput(e.target.value),
                          })
                        }
                        placeholder="e.g., 25"
                        className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  const footerBar = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        onClick={handleCancelAndClear}
        className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer transition-none"
      >
        Cancel &amp; Clear Draft
      </button>
      <button
        type="button"
        data-testid="product-new-save-btn"
        onClick={() => {
          const nextFieldErrors: Record<string, string> = {};
          if (!productDraft.name.trim() || productDraft.name.trim().length < 2) {
            nextFieldErrors.name = "Product Name is required (min 2 characters).";
          }
          if (!productDraft.brand.trim()) {
            nextFieldErrors.brand = "Select a brand.";
          }
          if (!productDraft.brandOrigin) {
            nextFieldErrors.brandOrigin = "Select a brand origin.";
          }
          if (!productDraft.gender) {
            nextFieldErrors.gender = "Select a fit / gender.";
          }
          if (!productDraft.activityCategory) {
            nextFieldErrors.activityCategory = "Select a category.";
          }
          if (!resolvedStatus) {
            nextFieldErrors.status = "Select a product status.";
          }
          if (!productDraft.lowStockThreshold) {
            nextFieldErrors.lowStockThreshold = "Select a low-stock threshold.";
          }
          if (!productDraft.description.trim() || productDraft.description.trim().length < 10) {
            nextFieldErrors.description = "Description is required (min 10 characters).";
          }
          const wt = Number(productDraft.weightGrams);
          if (!productDraft.weightGrams.trim() || !Number.isInteger(wt) || wt < 100 || wt > 5000) {
            nextFieldErrors.weightGrams = "Weight must be between 100 and 5000 grams.";
          }
          const seenKeys = new Set<string>();
          let variantError: string | null = null;
          for (const [idx, v] of variantRows.entries()) {
            const cw = v.colorway.trim();
            if (!cw) {
              variantError = `Enter a colorway label for option ${idx + 1}.`;
              break;
            }
            const sz = Number(v.sizeEu);
            if (!v.sizeEu.trim() || !Number.isFinite(sz) || sz < 35 || sz > 48) {
              variantError = `EU size for "${cw}" must be between 35 and 48.`;
              break;
            }
            const pr = Number(v.priceIdr);
            if (!v.priceIdr.trim() || !Number.isInteger(pr) || pr <= 0) {
              variantError = `Price (IDR) for "${cw}" must be a positive whole number.`;
              break;
            }
            if (!v.stockAvailable.trim() || !Number.isInteger(Number(v.stockAvailable)) || Number(v.stockAvailable) < 0) {
              variantError = `Stock Available for "${cw}" must be 0 or greater.`;
              break;
            }
            const key = `${cw.toLowerCase()}::${sz}`;
            if (seenKeys.has(key)) {
              variantError = `Duplicate variant option for "${cw}" EU ${sz}.`;
              break;
            }
            seenKeys.add(key);
          }
          setFieldErrors(nextFieldErrors);
          const allErrors = [...Object.values(nextFieldErrors), ...(variantError ? [variantError] : [])];
          if (allErrors.length > 0) {
            setErrorMsg(allErrors[0]!);
            return;
          }
          setErrorMsg(null);
          setConfirmOpen(true);
        }}
        className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer transition-none"
      >
        Save Product
      </button>
    </div>
  );

  const confirmModal = (
    <TypedConfirmCrudModal
      open={confirmOpen}
      onClose={() => setConfirmOpen(false)}
      title="Confirm Product Save"
      description="Requires exact SKU Base Code before committing catalog mutation."
      expectedToken={effectiveSku}
      diffs={[
        {
          field: "skuBaseCode",
          before: activeEditingProduct?.skuBaseCode ?? "—",
          after: effectiveSku,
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
        const finalStatus = resolvedStatus || "active";
        const finalIsDraft = finalStatus === "draft";
        const finalImageUrl = selectedImageUrl || DEFAULT_MOCK_FALLBACK_IMAGE;
        if (liveMode) {
          try {
            const payload = {
              skuBaseCode: effectiveSku,
              name: productDraft.name.trim(),
              brand: productDraft.brand.trim(),
              brandOrigin: productDraft.brandOrigin,
              gender: productDraft.gender,
              activityCategory: productDraft.activityCategory,
              description: productDraft.description.trim(),
              weightGrams: Number(productDraft.weightGrams) || 700,
              lowStockThreshold: Number(productDraft.lowStockThreshold) || 5,
              images: [finalImageUrl],
              status: finalStatus,
              isDraft: finalIsDraft,
              variants: variantRows.map((v) => ({
                ...(v.id ? { id: v.id } : {}),
                colorway: v.colorway.trim() || "Default",
                sizeEu: Number(v.sizeEu) || 42,
                priceIdr: Number(v.priceIdr) || 499000,
                stockAvailable: Number(v.stockAvailable) || 0,
                lowStockThreshold: Number(v.lowStockThreshold || productDraft.lowStockThreshold) || 5,
              })),
            };
            if (activeEditingProduct) {
              await opsLiveApi.updateProduct(activeEditingProduct.id, payload, typedToken);
            } else {
              await opsLiveApi.createProduct(payload, typedToken);
            }
            await refreshProducts();
            resetProductDraft();
            if (onSaved) onSaved();
            else navigate("/admin/products");
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "Product save failed.");
          }
          return;
        }
        if (!staffUser) return;
        const res = upsertProductMock({
          draft: { ...productDraft, skuBaseCode: effectiveSku, variants: variantRows, status: finalStatus, isDraft: finalIsDraft },
          existing: activeEditingProduct,
          typedConfirmationToken: typedToken,
          actor: staffUser,
        });
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        upsertProduct(
          { ...res.product, images: [finalImageUrl], isDraft: finalIsDraft },
          res.audit
        );
        resetProductDraft();
        if (onSaved) onSaved();
        else navigate("/admin/products");
      }}
    />
  );

  const removeConfirmModal = removeTarget
    ? createPortal(
        <div
          data-testid="variant-remove-confirm-backdrop"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-[#15110F]/60 transition-none"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeRemoveModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={removeModalTitleId}
            data-testid="variant-remove-confirm-modal"
            className="w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] p-5 sm:p-6 space-y-4 transition-none"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 id={removeModalTitleId} className="font-display text-[17px] font-bold">
                  Remove Color Variant?
                </h3>
                <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                  {removeTarget.isPersisted ? (
                    <>
                      Soft-delete <strong className="text-[var(--text-primary)]">&ldquo;{removeTarget.colorway}&rdquo;</strong>{" "}
                      ({removeTarget.sizeCount} {removeTarget.sizeCount === 1 ? "size" : "sizes"}) from this product?
                      It will be hidden from the storefront immediately while past order history remains preserved.
                    </>
                  ) : (
                    <>
                      Remove unsaved color option{" "}
                      <strong className="text-[var(--text-primary)]">&ldquo;{removeTarget.colorway}&rdquo;</strong>{" "}
                      from this form?
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                data-testid="variant-remove-cancel-btn"
                disabled={removingColorway}
                onClick={closeRemoveModal}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer transition-none"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="variant-remove-confirm-btn"
                disabled={removingColorway}
                onClick={() => void handleConfirmRemoveVariant()}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] hover:opacity-90 text-[13px] font-semibold cursor-pointer transition-none"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  if (mode === "modal") {
    return (
      <>
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-testid="admin-product-new-modal"
          className="flex flex-col w-[calc(100vw-16px)] sm:w-[min(1080px,calc(100vw-32px))] max-h-[92vh] sm:max-h-[min(90vh,820px)] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="px-4 sm:px-6 py-3.5 shrink-0 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 bg-[var(--bg-elevated)]">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-[17px] sm:text-[19px] font-bold truncate">
                {activeEditingProduct
                  ? `Edit Product · ${activeEditingProduct.skuBaseCode}`
                  : "Add New Product"}
              </h2>
              <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                Split media &amp; catalog editor · Option 1B WebP upload · typed CAPSLOCK confirm.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <StatusBadge tone="info">Draft auto-saved</StatusBadge>
              <button
                type="button"
                aria-label="Close product modal"
                onClick={handleClose}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden p-4 sm:p-5 flex flex-col">
            {splitColumns}
          </div>
          <div className="px-4 sm:px-6 py-3 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            {footerBar}
          </div>
        </div>
        {confirmModal}
        {removeConfirmModal}
      </>
    );
  }

  return (
    <div className="space-y-5" data-testid="admin-product-new-page">
      <div className="space-y-2">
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
              {activeEditingProduct
                ? `Edit Product · ${activeEditingProduct.skuBaseCode}`
                : "Add New Product"}
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Create or edit master sneaker SKUs with WebP media validation and typed CAPSLOCK confirmation.
            </p>
          </div>
          <StatusBadge tone="info">Draft auto-saved (non-sensitive)</StatusBadge>
        </div>
      </div>
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-5">
        {splitColumns}
        <div className="pt-3 border-t border-[var(--border-subtle)]">{footerBar}</div>
      </section>
      {confirmModal}
      {removeConfirmModal}
    </div>
  );
}

export function ProductEditorModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Ignore Escape if a nested typed-confirmation dialog is currently open
        if (document.querySelectorAll('[role="dialog"]').length > 1) return;
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      data-testid="product-modal-backdrop"
      className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 bg-[#15110F]/55 transition-none"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <ProductSplitForm mode="modal" onClose={onClose} onSaved={onSaved} />
    </div>,
    document.body
  );
}

export function AdminProductNewPage() {
  const { role, productDraft, resetProductDraft } = useOps();
  useEffect(() => {
    if (productDraft.editingProductId !== null) {
      resetProductDraft();
    }
  }, [productDraft.editingProductId, resetProductDraft]);
  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Product Creation Restricted"
        message="Adding or editing products is restricted to Admin Manager and Developer."
      />
    );
  }
  return <ProductSplitForm mode="page" />;
}
