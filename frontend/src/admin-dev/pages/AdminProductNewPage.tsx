import { ArrowLeft, ChevronDown, ChevronRight, ImageIcon, Plus, RefreshCw, ShieldAlert, Trash2, Upload, X } from "lucide-react";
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
import { getProductPriceRange, normalizeColorKey } from "@aus/shared/utils/format";
import { formatDateWib, formatIdr } from "@common/format";
import {
  decimalInputProps,
  numericInputProps,
  sanitizeDecimalInput,
  sanitizeNumericInput,
} from "@common/utils/inputGuards";
import type { ProductVariantDraft } from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { createAuditEntry, upsertProductMock } from "../services/opsApi";
import { opsLiveApi, OpsApiError } from "../services/liveClient";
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
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [showSubmitVariantErrors, setShowSubmitVariantErrors] = useState(false);
  const groupSeqRef = useRef(1);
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
  const [customSkuEdited, setCustomSkuEdited] = useState(false);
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
    setShowSubmitVariantErrors(false);
    setExpandedGroups({});
    setCustomSkuEdited(false);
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

  const effectiveSku = activeEditingProduct
    ? activeEditingProduct.skuBaseCode
    : customSkuEdited
      ? productDraft.skuBaseCode
      : autoSku;
  const normalizedConfirmSku = effectiveSku.trim().toUpperCase();

  useEffect(() => {
    if (!activeEditingProduct && !customSkuEdited && productDraft.skuBaseCode !== autoSku) {
      updateProductDraft({ skuBaseCode: autoSku });
    }
  }, [activeEditingProduct, customSkuEdited, productDraft.skuBaseCode, autoSku, updateProductDraft]);

  const handleClose = () => {
    resetProductDraft();
    setFieldErrors({});
    setErrorMsg(null);
    setUploadError(null);
    setUploadNotice(null);
    setShowSubmitVariantErrors(false);
    setExpandedGroups({});
    setCustomSkuEdited(false);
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

  const variantRows: ProductVariantDraft[] =
    productDraft.variants && productDraft.variants.length > 0
      ? productDraft.variants
      : [
          {
            groupKey: "grp_0",
            colorway: productDraft.colorway,
            sizeEu: productDraft.sizeEu,
            priceIdr: productDraft.priceIdr,
            stockAvailable: productDraft.stockAvailable,
            lowStockThreshold: productDraft.lowStockThreshold,
            sku: "",
          },
        ];

  const getRowGroupKey = (row: ProductVariantDraft, idx: number): string => {
    if (row.groupKey) return row.groupKey;
    const norm = normalizeColorKey(row.colorway);
    return norm ? `norm:${norm}` : `grp_${idx}`;
  };

  const colorGroups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<
      string,
      {
        groupKey: string;
        firstIdx: number;
        colorway: string;
        normalizedColor: string;
        rows: Array<{ row: ProductVariantDraft; flatIdx: number }>;
        totalStock: number;
        hasPersisted: boolean;
      }
    >();
    variantRows.forEach((row, flatIdx) => {
      const groupKey = getRowGroupKey(row, flatIdx);
      const norm = normalizeColorKey(row.colorway);
      const cur = map.get(groupKey);
      if (cur) {
        cur.rows.push({ row, flatIdx });
        cur.totalStock += Number(row.stockAvailable) || 0;
        if (row.id) cur.hasPersisted = true;
      } else {
        order.push(groupKey);
        map.set(groupKey, {
          groupKey,
          firstIdx: flatIdx,
          colorway: row.colorway,
          normalizedColor: norm,
          rows: [{ row, flatIdx }],
          totalStock: Number(row.stockAvailable) || 0,
          hasPersisted: Boolean(row.id),
        });
      }
    });
    return order.map((k, idx) => ({
      ...map.get(k)!,
      groupIdx: idx,
      isPrimary: idx === 0,
    }));
  }, [variantRows]);

  const draftPriceRange = useMemo(
    () =>
      getProductPriceRange(
        variantRows
          .filter((v) => Number(v.priceIdr) > 0)
          .map((v) => ({ priceIdr: Number(v.priceIdr) }))
      ),
    [variantRows]
  );
  const pricePreview = draftPriceRange.minPriceIdr || Number(productDraft.priceIdr) || 0;
  const stockPreview = variantRows.reduce((sum, v) => sum + (Number(v.stockAvailable) || 0), 0);

  const isGroupExpanded = (groupKey: string, isPrimary: boolean): boolean => {
    if (groupKey in expandedGroups) return Boolean(expandedGroups[groupKey]);
    // Add Product: single blank accordion expanded; Edit Product: primary expanded, secondary collapsed.
    return isPrimary;
  };

  const toggleGroupExpanded = (groupKey: string, isPrimary: boolean) => {
    const current = isGroupExpanded(groupKey, isPrimary);
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !current }));
  };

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

  const applyProductFieldIssues = (
    issues: Array<{ path: string; code?: string; message: string }> | undefined,
    fallbackMessage: string,
    code?: string
  ) => {
    const nextErrors: Record<string, string> = {};
    const expandKeys = new Set<string>();
    for (const issue of issues ?? []) {
      if (issue.path === "name") {
        nextErrors.name = issue.message;
      } else if (issue.path === "skuBaseCode") {
        nextErrors.skuBaseCode = issue.message;
      } else {
        const match = /^variants\.(\d+)\.sku$/.exec(issue.path);
        if (match) {
          const idx = Number(match[1]);
          nextErrors[`variantSku:${idx}`] = issue.message;
          const targetRow = variantRows[idx];
          if (targetRow) expandKeys.add(getRowGroupKey(targetRow, idx));
        }
      }
    }
    if (Object.keys(nextErrors).length === 0) {
      if (code === "DUPLICATE_PRODUCT_NAME") {
        nextErrors.name = fallbackMessage || "Product name already exists";
      } else if (code === "DUPLICATE_SKU_BASE_CODE") {
        nextErrors.skuBaseCode = fallbackMessage || "SKU base code already exists";
      }
    }
    setFieldErrors((prev) => {
      const cleaned = { ...prev };
      for (const k of Object.keys(cleaned)) {
        if (k === "name" || k === "skuBaseCode" || k.startsWith("variantSku:")) {
          delete cleaned[k];
        }
      }
      return { ...cleaned, ...nextErrors };
    });
    if (expandKeys.size > 0) {
      setExpandedGroups((prev) => {
        const next = { ...prev };
        for (const k of expandKeys) next[k] = true;
        return next;
      });
    }
    setErrorMsg(fallbackMessage);
  };

  const handleVariantChange = (idx: number, patch: Partial<ProductVariantDraft>) => {
    const next = variantRows.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    if ("sku" in patch) {
      clearFieldError(`variantSku:${idx}`);
    }
    syncVariants(next);
  };

  const handleGroupColorwayChange = (groupKey: string, nextColorway: string) => {
    const next = variantRows.map((row, idx) =>
      getRowGroupKey(row, idx) === groupKey ? { ...row, colorway: nextColorway } : row
    );
    syncVariants(next);
    setErrorMsg(null);
  };

  const handleAddVariantOption = () => {
    const newGroupKey = `grp_opt_${groupSeqRef.current++}_${variantRows.length}`;
    setVariantNotice(null);
    setExpandedGroups((prev) => ({ ...prev, [newGroupKey]: true }));
    syncVariants([
      ...variantRows.map((r, idx) => (r.groupKey ? r : { ...r, groupKey: getRowGroupKey(r, idx) })),
      {
        groupKey: newGroupKey,
        colorway: "",
        // Keep Add Product blank (1A); default EU 42 on Edit Product so quick add options stay valid.
        sizeEu: activeEditingProduct ? "42" : "",
        priceIdr: "",
        stockAvailable: "",
        lowStockThreshold: activeEditingProduct ? productDraft.lowStockThreshold || "5" : "",
        sku: "",
      },
    ]);
  };

  const handleAddSizeToGroup = (groupKey: string, colorway: string) => {
    setVariantNotice(null);
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: true }));
    const normalizedRows = variantRows.map((r, idx) =>
      r.groupKey ? r : { ...r, groupKey: getRowGroupKey(r, idx) }
    );
    let insertAt = normalizedRows.length;
    for (let i = normalizedRows.length - 1; i >= 0; i--) {
      if (normalizedRows[i]!.groupKey === groupKey) {
        insertAt = i + 1;
        break;
      }
    }
    const newRow: ProductVariantDraft = {
      groupKey,
      colorway,
      sizeEu: "",
      priceIdr: "",
      stockAvailable: "",
      lowStockThreshold: "",
      sku: "",
    };
    const next = [...normalizedRows.slice(0, insertAt), newRow, ...normalizedRows.slice(insertAt)];
    syncVariants(next);
  };

  const handleRemoveUnsavedSizeRow = (flatIdx: number) => {
    const row = variantRows[flatIdx];
    if (!row || row.id) return;
    const gKey = getRowGroupKey(row, flatIdx);
    const siblings = variantRows.filter((r, i) => getRowGroupKey(r, i) === gKey);
    if (siblings.length <= 1) return;
    syncVariants(variantRows.filter((_, i) => i !== flatIdx));
    setErrorMsg(null);
  };

  const variantValidation = useMemo(() => {
    const duplicateColorByGroup: Record<string, string> = {};
    const seenColors = new Map<string, string>();
    for (const g of colorGroups) {
      if (!g.normalizedColor) continue;
      if (seenColors.has(g.normalizedColor)) {
        duplicateColorByGroup[g.groupKey] = "Colorway already added";
      } else {
        seenColors.set(g.normalizedColor, g.groupKey);
      }
    }

    const rowErrors: Record<number, { sizeEu?: string; priceIdr?: string; stockAvailable?: string; lowStockThreshold?: string; sku?: string }> = {};
    const setRowErr = (idx: number, field: keyof (typeof rowErrors)[number], msg: string) => {
      rowErrors[idx] = { ...rowErrors[idx], [field]: msg };
    };

    const seenSku = new Map<string, number>();
    const seenPairInGroup = new Map<string, Set<number>>();
    for (const g of colorGroups) {
      const seenSizes = seenPairInGroup.get(g.groupKey) ?? new Set<number>();
      seenPairInGroup.set(g.groupKey, seenSizes);
      for (const { row, flatIdx } of g.rows) {
        const trimmedSize = row.sizeEu.trim();
        const sz = Number(trimmedSize);
        if (trimmedSize && Number.isFinite(sz) && sz >= 35 && sz <= 48) {
          if (seenSizes.has(sz)) {
            setRowErr(flatIdx, "sizeEu", "EU size already exists for this color");
          } else {
            seenSizes.add(sz);
          }
        }
        const skuNorm = (row.sku ?? "").trim().toLowerCase();
        if (skuNorm) {
          if (seenSku.has(skuNorm)) {
            setRowErr(flatIdx, "sku", "Duplicate SKU across rows");
          } else {
            seenSku.set(skuNorm, flatIdx);
          }
        }
      }
    }

    const errorGroupKeys = new Set<string>(Object.keys(duplicateColorByGroup));
    const submitMessages: string[] = [];

    for (const g of colorGroups) {
      if (duplicateColorByGroup[g.groupKey]) {
        submitMessages.push(`Colorway "${g.colorway.trim()}" already added.`);
      }
      if (!g.colorway.trim()) {
        errorGroupKeys.add(g.groupKey);
        submitMessages.push(`Enter a colorway label for option ${g.groupIdx + 1}.`);
      }
      for (const { row, flatIdx } of g.rows) {
        const label = g.colorway.trim() || `Option ${g.groupIdx + 1}`;
        const existingErr = rowErrors[flatIdx];
        if (existingErr?.sizeEu) {
          errorGroupKeys.add(g.groupKey);
          submitMessages.push(`${existingErr.sizeEu} (${label} EU ${row.sizeEu}).`);
        } else {
          const sz = Number(row.sizeEu);
          if (!row.sizeEu.trim() || !Number.isFinite(sz) || sz < 35 || sz > 48) {
            errorGroupKeys.add(g.groupKey);
            setRowErr(flatIdx, "sizeEu", "Enter EU size 35–48");
            submitMessages.push(`EU size for "${label}" must be between 35 and 48.`);
          }
        }
        const pr = Number(row.priceIdr);
        if (!row.priceIdr.trim() || !Number.isInteger(pr) || pr <= 0) {
          errorGroupKeys.add(g.groupKey);
          setRowErr(flatIdx, "priceIdr", "Positive whole IDR");
          submitMessages.push(`Price (IDR) for "${label}" must be a positive whole number.`);
        }
        const st = Number(row.stockAvailable);
        if (!row.stockAvailable.trim() || !Number.isInteger(st) || st < 0) {
          errorGroupKeys.add(g.groupKey);
          setRowErr(flatIdx, "stockAvailable", "Must be 0 or more");
          submitMessages.push(`Stock Available for "${label}" must be 0 or greater.`);
        }
        if (row.lowStockThreshold.trim() !== "") {
          const lt = Number(row.lowStockThreshold);
          if (!Number.isInteger(lt) || lt < 0) {
            errorGroupKeys.add(g.groupKey);
            setRowErr(flatIdx, "lowStockThreshold", "Must be 0 or more");
            submitMessages.push(`Low-Stock Threshold for "${label}" must be 0 or greater.`);
          }
        }
        if (existingErr?.sku) {
          errorGroupKeys.add(g.groupKey);
          submitMessages.push(`Duplicate variant SKU "${row.sku?.trim()}".`);
        }
      }
    }

    const liveDuplicateKeys = new Set<string>(Object.keys(duplicateColorByGroup));
    for (const g of colorGroups) {
      if (g.rows.some(({ flatIdx }) => {
        const e = rowErrors[flatIdx];
        return e?.sizeEu === "EU size already exists for this color" || e?.sku === "Duplicate SKU across rows";
      })) {
        liveDuplicateKeys.add(g.groupKey);
      }
    }

    return {
      duplicateColorByGroup,
      rowErrors,
      errorGroupKeys,
      liveDuplicateKeys,
      submitMessages,
    };
  }, [colorGroups]);

  const activeColorOptionCount = colorGroups.length;
  const persistedColorwayCount = useMemo(() => {
    const set = new Set<string>();
    for (const row of variantRows) {
      const norm = normalizeColorKey(row.colorway);
      if (row.id && norm) set.add(norm);
    }
    return set.size;
  }, [variantRows]);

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
      const targetRow = variantRows[target.idx];
      const targetGroupKey = targetRow ? getRowGroupKey(targetRow, target.idx) : "";
      const next = variantRows.filter((r, i) => getRowGroupKey(r, i) !== targetGroupKey);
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

    const normalizedKey = normalizeColorKey(target.colorway);
    const remainingPersisted = new Set(
      variantRows
        .filter((r) => r.id && normalizeColorKey(r.colorway) !== normalizedKey)
        .map((r) => normalizeColorKey(r.colorway))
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
              groupKey: `norm:${normalizeColorKey(String(rv.colorway ?? "")) || "blank"}`,
              colorway: String(rv.colorway ?? ""),
              sizeEu: String(rv.sizeEu ?? 42),
              priceIdr: String(rv.priceIdr ?? ""),
              stockAvailable: String(rv.stockAvailable ?? 0),
              lowStockThreshold: String(rv.lowStockThreshold ?? 5),
              sku: String(rv.sku ?? ""),
            }))
          : variantRows.filter((r) => normalizeColorKey(r.colorway) !== normalizedKey);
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
      (r) => !(r.id && normalizeColorKey(r.colorway) === normalizedKey)
    );
    if (activeEditingProduct && staffUser) {
      const removedVars = activeEditingProduct.variants.filter(
        (v) => normalizeColorKey(v.colorway) === normalizedKey
      );
      const remainingVars = activeEditingProduct.variants.filter(
        (v) => normalizeColorKey(v.colorway) !== normalizedKey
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
              {pricePreview > 0
                ? draftPriceRange.hasPriceRange
                  ? `From ${formatIdr(pricePreview)}`
                  : formatIdr(pricePreview)
                : "Rp 0"}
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
                {activeEditingProduct ? "SKU Base Code" : "SKU Base Code (Auto)"}
              </label>
              {!activeEditingProduct && (
                <button
                  type="button"
                  data-testid="product-sku-regenerate"
                  onClick={() => {
                    setCustomSkuEdited(false);
                    clearFieldError("skuBaseCode");
                    setSkuSeed(
                      Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4).padEnd(4, "2")
                    );
                  }}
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
              readOnly={Boolean(activeEditingProduct)}
              aria-invalid={Boolean(fieldErrors.skuBaseCode)}
              value={effectiveSku}
              onChange={(e) => {
                if (activeEditingProduct) return;
                setCustomSkuEdited(true);
                updateProductDraft({ skuBaseCode: e.target.value });
                clearFieldError("skuBaseCode");
              }}
              placeholder="e.g., AUS-NKE-RUN-01"
              className={`w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] font-mono text-[12px] ${
                activeEditingProduct
                  ? "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  : "bg-[var(--bg-canvas)] text-[var(--text-primary)]"
              }`}
            />
            {fieldErrors.skuBaseCode && (
              <p role="alert" data-testid="product-err-sku" className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]">
                {fieldErrors.skuBaseCode}
              </p>
            )}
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

        {/* Collapsible Color Accordions & Independent Per-Variant Stock (FR-1200-04, 4A) */}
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
          <div className="p-3 space-y-2.5">
            {colorGroups.map((group) => {
              const expanded = isGroupExpanded(group.groupKey, group.isPrimary);
              const dupColorMsg = variantValidation.duplicateColorByGroup[group.groupKey];
              const hasLiveErr = variantValidation.liveDuplicateKeys.has(group.groupKey);
              const hasSubmitErr =
                showSubmitVariantErrors && variantValidation.errorGroupKeys.has(group.groupKey);
              const displayColor = group.colorway.trim() || "New Color Option";
              const canRemoveColor = group.hasPersisted
                ? persistedColorwayCount > 1
                : colorGroups.length > 1;
              const panelId = `color-accordion-panel-${group.groupIdx}`;
              const headerBtnId = `color-accordion-btn-${group.groupIdx}`;

              return (
                <div
                  key={group.groupKey}
                  data-testid={`product-color-accordion-${group.groupIdx}`}
                  className={`rounded-[var(--radius-md)] border overflow-hidden ${
                    hasLiveErr || hasSubmitErr
                      ? "border-[var(--status-danger-ink)]/60"
                      : "border-[var(--border-strong)]"
                  } bg-[var(--bg-elevated)]`}
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[var(--bg-surface)]">
                    <button
                      id={headerBtnId}
                      type="button"
                      data-testid={`product-color-accordion-toggle-${group.groupIdx}`}
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => toggleGroupExpanded(group.groupKey, group.isPrimary)}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                    >
                      {expanded ? (
                        <ChevronDown className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                      )}
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-semibold text-[13px] text-[var(--text-primary)] truncate max-w-full">
                          {displayColor}
                        </span>
                        {group.isPrimary && <StatusBadge tone="info">Primary</StatusBadge>}
                        <span className="text-[11px] text-[var(--text-muted)] font-mono-num tabular-nums shrink-0">
                          {group.rows.length} {group.rows.length === 1 ? "size" : "sizes"} · {group.totalStock} pairs
                        </span>
                        {(hasLiveErr || hasSubmitErr) && !expanded && (
                          <span className="text-[11px] font-semibold text-[var(--status-danger-ink)] shrink-0">
                            Fix errors
                          </span>
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid={`product-variant-remove-${group.firstIdx}`}
                      disabled={!canRemoveColor}
                      aria-disabled={!canRemoveColor}
                      aria-label={`Remove ${displayColor} color option`}
                      title={
                        canRemoveColor
                          ? `Remove ${displayColor} color option`
                          : "At least 1 primary color variant must remain active."
                      }
                      onClick={(e) => {
                        if (!canRemoveColor) return;
                        // Instant local removal before save on Add Product only; Edit Product keeps W5 double-confirm modal.
                        if (!activeEditingProduct && !group.hasPersisted && colorGroups.length > 1) {
                          const next = variantRows.filter(
                            (r, i) => getRowGroupKey(r, i) !== group.groupKey
                          );
                          syncVariants(next);
                          setVariantNotice(`Removed unsaved option "${displayColor}".`);
                          return;
                        }
                        removeTriggerRef.current = e.currentTarget;
                        setRemoveTarget({
                          idx: group.firstIdx,
                          colorway: group.colorway.trim() || `Option ${group.groupIdx + 1}`,
                          sizeCount: group.rows.length,
                          isPersisted: group.hasPersisted,
                        });
                      }}
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-sm)] border text-[11px] font-semibold shrink-0 transition-none ${
                        canRemoveColor
                          ? "border-[var(--border-strong)] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] cursor-pointer"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"
                      }`}
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      Remove
                    </button>
                  </div>

                  {expanded && (
                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={headerBtnId}
                      data-testid={`product-color-accordion-panel-${group.groupIdx}`}
                      className="border-t border-[var(--border-subtle)]"
                    >
                      <div className="p-3 flex flex-wrap items-end justify-between gap-2.5 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)]">
                        <div className="flex-1 min-w-[200px]">
                          <label
                            htmlFor={group.firstIdx === 0 ? "prod-colorway" : `prod-colorway-${group.firstIdx}`}
                            className="block text-[11.5px] font-medium mb-1"
                          >
                            Colorway / Label
                          </label>
                          <input
                            id={group.firstIdx === 0 ? "prod-colorway" : `prod-colorway-${group.firstIdx}`}
                            data-testid={`product-variant-colorway-${group.firstIdx}`}
                            aria-invalid={Boolean(dupColorMsg || (showSubmitVariantErrors && !group.colorway.trim()))}
                            value={group.colorway}
                            onChange={(e) => handleGroupColorwayChange(group.groupKey, e.target.value)}
                            placeholder="e.g., Sail / Crimson"
                            className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
                          />
                          {dupColorMsg ? (
                            <p
                              role="alert"
                              data-testid={`product-color-err-${group.groupIdx}`}
                              className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]"
                            >
                              {dupColorMsg}
                            </p>
                          ) : showSubmitVariantErrors && !group.colorway.trim() ? (
                            <p
                              role="alert"
                              data-testid={`product-color-err-${group.groupIdx}`}
                              className="mt-1 text-[11px] font-medium text-[var(--status-danger-ink)]"
                            >
                              Colorway is required.
                            </p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          data-testid={`product-color-add-size-${group.groupIdx}`}
                          onClick={() => handleAddSizeToGroup(group.groupKey, group.colorway)}
                          className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--brand-link-aa)] inline-flex items-center gap-1 cursor-pointer transition-none"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          Add Size
                        </button>
                      </div>

                      <div className="divide-y divide-[var(--border-subtle)]">
                        {group.rows.map(({ row: v, flatIdx }) => {
                          const rErr = variantValidation.rowErrors[flatIdx];
                          const sizeDupMsg =
                            rErr?.sizeEu === "EU size already exists for this color" ? rErr.sizeEu : undefined;
                          const serverSkuErr = fieldErrors[`variantSku:${flatIdx}`];
                          const skuDupMsg =
                            (rErr?.sku === "Duplicate SKU across rows" ? rErr.sku : undefined) ?? serverSkuErr;
                          const sizeErr = sizeDupMsg ?? (showSubmitVariantErrors ? rErr?.sizeEu : undefined);
                          const priceErr = showSubmitVariantErrors ? rErr?.priceIdr : undefined;
                          const stockErr = showSubmitVariantErrors ? rErr?.stockAvailable : undefined;
                          const thresholdErr = showSubmitVariantErrors ? rErr?.lowStockThreshold : undefined;
                          const canRemoveSizeRow = !v.id && group.rows.length > 1;
                          return (
                            <div
                              key={v.id ?? `new-var-${flatIdx}`}
                              data-testid={`product-variant-row-${flatIdx}`}
                              className="p-3 text-[12px]"
                            >
                              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[minmax(80px,0.75fr)_minmax(112px,1fr)_minmax(88px,0.8fr)_minmax(84px,0.75fr)_minmax(130px,1.2fr)_auto] gap-2.5 items-start">
                                <div>
                                  <label
                                    htmlFor={flatIdx === 0 ? "prod-size" : `prod-size-${flatIdx}`}
                                    className="block text-[11px] font-medium mb-1"
                                  >
                                    EU Size
                                  </label>
                                  <input
                                    id={flatIdx === 0 ? "prod-size" : `prod-size-${flatIdx}`}
                                    data-testid={`product-variant-size-${flatIdx}`}
                                    aria-invalid={Boolean(sizeErr)}
                                    {...decimalInputProps(
                                      (next) => handleVariantChange(flatIdx, { sizeEu: next }),
                                      1
                                    )}
                                    value={v.sizeEu}
                                    onChange={(e) =>
                                      handleVariantChange(flatIdx, {
                                        sizeEu: sanitizeDecimalInput(e.target.value, 1),
                                      })
                                    }
                                    placeholder="e.g., 42"
                                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                                  />
                                  {sizeErr && (
                                    <p
                                      role="alert"
                                      data-testid={`product-variant-err-size-${flatIdx}`}
                                      className="mt-1 text-[10.5px] font-medium text-[var(--status-danger-ink)] leading-snug"
                                    >
                                      {sizeErr}
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <label htmlFor={`prod-var-price-${flatIdx}`} className="block text-[11px] font-medium mb-1">
                                    Price (IDR)
                                  </label>
                                  <input
                                    id={`prod-var-price-${flatIdx}`}
                                    data-testid={`product-variant-price-${flatIdx}`}
                                    aria-invalid={Boolean(priceErr)}
                                    {...numericInputProps((next) =>
                                      handleVariantChange(flatIdx, { priceIdr: next })
                                    )}
                                    value={v.priceIdr}
                                    onChange={(e) =>
                                      handleVariantChange(flatIdx, {
                                        priceIdr: sanitizeNumericInput(e.target.value),
                                      })
                                    }
                                    placeholder="e.g., 438000"
                                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                                  />
                                  {priceErr && (
                                    <p role="alert" className="mt-1 text-[10.5px] font-medium text-[var(--status-danger-ink)] leading-snug">
                                      {priceErr}
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <label
                                    htmlFor={flatIdx === 0 ? "prod-stock" : `prod-stock-${flatIdx}`}
                                    className="block text-[11px] font-medium mb-1"
                                  >
                                    Stock
                                  </label>
                                  <input
                                    id={flatIdx === 0 ? "prod-stock" : `prod-stock-${flatIdx}`}
                                    data-testid={`product-variant-stock-${flatIdx}`}
                                    aria-invalid={Boolean(stockErr)}
                                    {...numericInputProps((next) =>
                                      handleVariantChange(flatIdx, { stockAvailable: next })
                                    )}
                                    value={v.stockAvailable}
                                    onChange={(e) =>
                                      handleVariantChange(flatIdx, {
                                        stockAvailable: sanitizeNumericInput(e.target.value),
                                      })
                                    }
                                    placeholder="e.g., 25"
                                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                                  />
                                  {stockErr && (
                                    <p role="alert" className="mt-1 text-[10.5px] font-medium text-[var(--status-danger-ink)] leading-snug">
                                      {stockErr}
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <label htmlFor={`prod-var-threshold-${flatIdx}`} className="block text-[11px] font-medium mb-1">
                                    Threshold
                                  </label>
                                  <input
                                    id={`prod-var-threshold-${flatIdx}`}
                                    data-testid={`product-variant-threshold-${flatIdx}`}
                                    aria-invalid={Boolean(thresholdErr)}
                                    {...numericInputProps((next) =>
                                      handleVariantChange(flatIdx, { lowStockThreshold: next })
                                    )}
                                    value={v.lowStockThreshold}
                                    onChange={(e) =>
                                      handleVariantChange(flatIdx, {
                                        lowStockThreshold: sanitizeNumericInput(e.target.value),
                                      })
                                    }
                                    placeholder="e.g., 5"
                                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                                  />
                                  {thresholdErr && (
                                    <p role="alert" className="mt-1 text-[10.5px] font-medium text-[var(--status-danger-ink)] leading-snug">
                                      {thresholdErr}
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <label htmlFor={`prod-var-sku-${flatIdx}`} className="block text-[11px] font-medium mb-1">
                                    SKU
                                  </label>
                                  <input
                                    id={`prod-var-sku-${flatIdx}`}
                                    data-testid={`product-variant-sku-${flatIdx}`}
                                    aria-invalid={Boolean(skuDupMsg)}
                                    value={v.sku ?? ""}
                                    onChange={(e) =>
                                      handleVariantChange(flatIdx, { sku: e.target.value })
                                    }
                                    placeholder={`${effectiveSku}-${v.sizeEu.trim() || "42"}`}
                                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[11.5px]"
                                  />
                                  {skuDupMsg && (
                                    <p
                                      role="alert"
                                      data-testid={`product-variant-err-sku-${flatIdx}`}
                                      className="mt-1 text-[10.5px] font-medium text-[var(--status-danger-ink)] leading-snug"
                                    >
                                      {skuDupMsg}
                                    </p>
                                  )}
                                </div>
                                <div className="pt-[21px]">
                                  <button
                                    type="button"
                                    data-testid={`product-variant-size-remove-${flatIdx}`}
                                    disabled={!canRemoveSizeRow}
                                    aria-label={`Remove EU ${v.sizeEu || "blank"} row`}
                                    title={
                                      canRemoveSizeRow
                                        ? "Remove unsaved size row"
                                        : v.id
                                          ? "Use Remove on the color header to soft-delete saved variants."
                                          : "Each color option needs at least 1 size row."
                                    }
                                    onClick={() => handleRemoveUnsavedSizeRow(flatIdx)}
                                    className={`w-9 h-9 rounded-[var(--radius-md)] border inline-flex items-center justify-center transition-none ${
                                      canRemoveSizeRow
                                        ? "border-[var(--border-strong)] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] cursor-pointer"
                                        : "border-[var(--border-subtle)] text-[var(--text-muted)] opacity-45 cursor-not-allowed"
                                    }`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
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
          if (!activeEditingProduct && normalizedConfirmSku.length < 3) {
            nextFieldErrors.skuBaseCode = "SKU Base Code must be at least 3 characters.";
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
          setShowSubmitVariantErrors(true);
          setFieldErrors(nextFieldErrors);
          if (variantValidation.errorGroupKeys.size > 0) {
            setExpandedGroups((prev) => {
              const next = { ...prev };
              for (const k of variantValidation.errorGroupKeys) next[k] = true;
              return next;
            });
          }
          const allErrors = [
            ...Object.values(nextFieldErrors),
            ...variantValidation.submitMessages,
          ];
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
      expectedToken={normalizedConfirmSku}
      diffs={[
        {
          field: "skuBaseCode",
          before: activeEditingProduct?.skuBaseCode ?? "—",
          after: normalizedConfirmSku,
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
              skuBaseCode: normalizedConfirmSku,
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
                lowStockThreshold:
                  v.lowStockThreshold.trim() !== ""
                    ? Number(v.lowStockThreshold)
                    : Number(productDraft.lowStockThreshold) || 5,
                sku: v.sku?.trim() ?? "",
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
            if (err instanceof OpsApiError && (err.status === 409 || err.issues?.length)) {
              applyProductFieldIssues(err.issues, err.message, err.code);
            } else {
              setErrorMsg(err instanceof Error ? err.message : "Product save failed.");
            }
          }
          return;
        }
        if (!staffUser) return;
        const res = upsertProductMock({
          draft: {
            ...productDraft,
            skuBaseCode: normalizedConfirmSku,
            variants: variantRows,
            status: finalStatus,
            isDraft: finalIsDraft,
          },
          existing: activeEditingProduct,
          existingProducts: products,
          typedConfirmationToken: typedToken,
          actor: staffUser,
        });
        if (!res.ok) {
          if (res.status === 409 || res.issues?.length) {
            applyProductFieldIssues(res.issues, res.error, res.code);
          } else {
            setErrorMsg(res.error);
          }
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
              {activeEditingProduct?.createdAt && (
                <p
                  data-testid="product-editor-created-date"
                  className="text-[11px] text-[var(--text-secondary)] font-mono-num tabular-nums mt-0.5 truncate"
                >
                  Created {formatDateWib(activeEditingProduct.createdAt, true)}
                </p>
              )}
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
            {activeEditingProduct?.createdAt && (
              <p
                data-testid="product-editor-created-date"
                className="text-[12px] text-[var(--text-secondary)] font-mono-num tabular-nums mt-1"
              >
                Created {formatDateWib(activeEditingProduct.createdAt, true)}
              </p>
            )}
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
