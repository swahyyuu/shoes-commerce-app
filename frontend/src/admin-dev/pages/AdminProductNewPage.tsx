import { ArrowLeft, Upload } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ACTIVITY_CATEGORIES,
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
} from "@aus/shared/contracts/common";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { useOps } from "../context/OpsContext";
import { upsertProductMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

const PRODUCT_IMAGE_PRESETS = [
  { label: "Air Force 1 Low", url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp" },
  { label: "Adidas Superstar", url: "/shoes-catalog/adidas-superstar/01-hero.webp" },
  { label: "Vans Old Skool", url: "/shoes-catalog/vans-old-skool/01-hero.webp" },
  { label: "ASICS GEL-Kayano", url: "/shoes-catalog/asics-gel-kayano/01-hero.webp" },
];

export function AdminProductNewPage() {
  const navigate = useNavigate();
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedImageUrl, setSelectedImageUrl] = useState(PRODUCT_IMAGE_PRESETS[0]!.url);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  if (role === "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Product Creation Restricted"
        message="Developer governance role is read-only for catalog mutations. Use Basic Admin or Admin Manager."
      />
    );
  }

  const activeEditingProduct = productDraft.editingProductId
    ? products.find((p) => p.id === productDraft.editingProductId)
    : undefined;

  const handleWebpFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isWebpMime = file.type === "image/webp";
    const isWebpExt = file.name.toLowerCase().endsWith(".webp");
    if (!isWebpMime && !isWebpExt) {
      setErrorMsg("Only WebP (.webp) product images are allowed.");
      setUploadNotice(null);
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg("Product WebP image must be 5 MB or smaller.");
      setUploadNotice(null);
      e.target.value = "";
      return;
    }
    setErrorMsg(null);
    setUploadNotice(`Validated WebP asset: ${file.name} (${Math.round(file.size / 1024)} KB)`);
  };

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

      {errorMsg && <ValidationSummary errors={[errorMsg]} />}
      {uploadNotice && <StatusBadge tone="success">{uploadNotice}</StatusBadge>}

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-[13px]">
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
              rows={3}
              value={productDraft.description}
              onChange={(e) => updateProductDraft({ description: e.target.value })}
              placeholder="Material, sole type, fit guidance, box contents..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
          </div>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={selectedImageUrl}
              alt="Product hero preview"
              width={56}
              height={56}
              className="w-14 h-14 rounded-[var(--radius-md)] shoe-mat object-contain p-1 border border-[var(--border-subtle)] shrink-0"
            />
            <div className="min-w-0 space-y-1 text-[12.5px]">
              <p className="font-semibold text-[var(--text-primary)]">Product Hero Image (WebP Only)</p>
              <p className="text-[var(--text-muted)]">
                Only .webp assets up to 5 MB are accepted to protect storefront LCP.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Select WebP preset image"
              value={selectedImageUrl}
              onChange={(e) => setSelectedImageUrl(e.target.value)}
              className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
            >
              {PRODUCT_IMAGE_PRESETS.map((p) => (
                <option key={p.url} value={p.url}>{p.label}</option>
              ))}
            </select>
            <label className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Validate .webp
              <input
                type="file"
                accept=".webp,image/webp"
                data-testid="product-webp-upload"
                onChange={handleWebpFileChange}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-[13px] font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(productDraft.isDraft)}
            onChange={(e) => updateProductDraft({ isDraft: e.target.checked })}
            className="w-4 h-4 accent-[var(--brand-primary-aa)]"
          />
          Save as Draft (hidden from customer storefront until published)
        </label>

        <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              resetProductDraft();
              navigate("/admin/products");
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
          >
            Cancel &amp; Clear Draft
          </button>
          <button
            type="button"
            data-testid="product-new-save-btn"
            onClick={() => {
              if (!productDraft.skuBaseCode.trim()) {
                setErrorMsg("Enter a SKU Base Code before saving.");
                return;
              }
              if (!productDraft.name.trim()) {
                setErrorMsg("Enter a Product Name before saving.");
                return;
              }
              setErrorMsg(null);
              setConfirmOpen(true);
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
          >
            Save Product
          </button>
        </div>
      </section>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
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
                images: [selectedImageUrl],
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
              resetProductDraft();
              navigate("/admin/products");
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
          upsertProduct(
            { ...res.product, images: [selectedImageUrl], isDraft: Boolean(productDraft.isDraft) },
            res.audit
          );
          resetProductDraft();
          navigate("/admin/products");
        }}
      />
    </div>
  );
}
