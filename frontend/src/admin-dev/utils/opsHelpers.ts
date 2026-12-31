import type { StaffRole } from "@aus/shared/contracts/common";

/** Display label mapping for staff roles (UI rename Ordinary Admin -> Basic Admin; DB/JWT enum unchanged). */
export function formatStaffRoleLabel(role: StaffRole): string {
  if (role === "developer") return "Developer";
  if (role === "admin_manager") return "Admin Manager";
  return "Basic Admin";
}

/** Shared Light/Dark WCAG AA styling tokens for Recharts tooltips & axes. */
export const OPS_CHART_TOOLTIP_STYLE = {
  background: "var(--bg-elevated)",
  border: "1px solid var(--border-strong)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--text-primary)",
  boxShadow: "var(--shadow-float)",
};

export const OPS_CHART_TOOLTIP_ITEM_STYLE = {
  color: "var(--text-primary)",
};

export const OPS_CHART_TOOLTIP_LABEL_STYLE = {
  color: "var(--text-secondary)",
  fontWeight: 600,
  marginBottom: 4,
};

export const OPS_CHART_AXIS_TICK = {
  fill: "var(--text-secondary)",
  fontSize: 11,
};

export const OPS_CHART_AXIS_TICK_SM = {
  fill: "var(--text-secondary)",
  fontSize: 10.5,
};

export interface StockVariantLike {
  stockAvailable: number;
  lowStockThreshold?: number;
}

export interface ProductStockSummary {
  totalStock: number;
  lowVariantCount: number;
  status: "out" | "low" | "healthy";
  label: string;
  tone: "danger" | "warning" | "success";
}

/**
 * Derive user initials dynamically from full name (e.g., "Fajar Nugroho" -> "FN").
 */
export function getStaffInitials(fullName: string | null | undefined): string {
  const parts = (fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts.at(-1)![0] ?? ""}`.toUpperCase();
}

/**
 * Classify product inventory strictly against the <= 5 low-stock threshold.
 * Never marks healthy stock (all variants > threshold) as Low SKU.
 */
export function getProductStockSummary(
  variants: StockVariantLike[],
  defaultThreshold = 5
): ProductStockSummary {
  const totalStock = variants.reduce((sum, v) => sum + v.stockAvailable, 0);
  // Canonical low-stock predicate: strictly 1..lowStockThreshold (0-stock belongs in Out of Stock)
  const lowVariantCount = variants.filter(
    (v) => v.stockAvailable > 0 && v.stockAvailable <= (v.lowStockThreshold ?? defaultThreshold)
  ).length;

  if (totalStock === 0) {
    return {
      totalStock: 0,
      lowVariantCount: 0,
      status: "out",
      label: "0 pairs · Out of Stock",
      tone: "danger",
    };
  }

  if (lowVariantCount > 0) {
    return {
      totalStock,
      lowVariantCount,
      status: "low",
      label:
        totalStock <= defaultThreshold
          ? `${totalStock} pairs · Low SKU`
          : `${totalStock} pairs · ${lowVariantCount} ${lowVariantCount === 1 ? "size" : "sizes"} low`,
      tone: "warning",
    };
  }

  return {
    totalStock,
    lowVariantCount: 0,
    status: "healthy",
    label: `${totalStock} pairs · In Stock`,
    tone: "success",
  };
}

export type CouponDerivedStatus = "active" | "scheduled" | "expired" | "draft";

export function getCouponStatus(
  coupon: {
    isDraft?: boolean;
    isActive: boolean;
    startsAt: string;
    expiresAt: string;
  },
  nowMs = Date.now()
): CouponDerivedStatus {
  if (coupon.isDraft || !coupon.isActive) return "draft";
  const startMs = Date.parse(coupon.startsAt);
  const endMs = Date.parse(coupon.expiresAt);
  if (Number.isFinite(endMs) && endMs < nowMs) return "expired";
  if (Number.isFinite(startMs) && startMs > nowMs) return "scheduled";
  return "active";
}

export function getWibDaysLeft(isoDate: string, nowMs = Date.now()): number {
  const endMs = Date.parse(isoDate);
  if (!Number.isFinite(endMs) || endMs <= nowMs) return 0;
  return Math.ceil((endMs - nowMs) / 86_400_000);
}

export type FlashSaleDerivedStatus = "active" | "scheduled" | "paused" | "ended";

export function getFlashSaleStatus(
  sale: {
    status?: string;
    effectiveStatus?: string;
    isActive: boolean;
    isPaused?: boolean;
    startsAt: string;
    endsAt: string;
  },
  nowMs = Date.now()
): FlashSaleDerivedStatus {
  if (sale.status === "cancelled" || sale.status === "ended" || sale.effectiveStatus === "cancelled" || sale.effectiveStatus === "ended") {
    return "ended";
  }
  if (sale.isPaused || sale.effectiveStatus === "paused") {
    return "paused";
  }
  const endMs = Date.parse(sale.endsAt);
  const startMs = Date.parse(sale.startsAt);
  if (Number.isFinite(endMs) && endMs < nowMs) return "ended";
  if (Number.isFinite(startMs) && startMs > nowMs) return "scheduled";
  if (!sale.isActive) return "paused";
  return "active";
}

export function getFlashSaleProgressPercent(
  startsAt: string,
  endsAt: string,
  nowMs = Date.now()
): number {
  const startMs = Date.parse(startsAt);
  const endMs = Date.parse(endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  if (nowMs <= startMs) return 0;
  if (nowMs >= endMs) return 100;
  return Math.round(((nowMs - startMs) / (endMs - startMs)) * 100);
}

export function validateBulkRateUpdates(
  updates: Array<{ tierId: string; baseRateIdr: number }>
): { ok: true } | { ok: false; error: string } {
  if (updates.length === 0) {
    return { ok: false, error: "Provide at least one tier rate update." };
  }
  for (const u of updates) {
    if (!u.tierId.trim()) {
      return { ok: false, error: "Missing courier tier ID." };
    }
    if (!Number.isInteger(u.baseRateIdr) || u.baseRateIdr < 0) {
      return {
        ok: false,
        error: "All shipping rates must be non-negative integer IDR values.",
      };
    }
  }
  return { ok: true };
}

export function maskEmailForVault(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local[0] ?? "*"}***@${domain}`;
}

export function maskPhoneForVault(phone: string | null | undefined): string {
  const clean = (phone ?? "").trim();
  if (clean.length < 6) return clean ? "****" : "—";
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

export function formatMinutesSeconds(expiresAtMs: number, nowMs = Date.now()): string {
  const secs = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const mm = Math.floor(secs / 60);
  const ss = secs % 60;
  return `${mm}m ${String(ss).padStart(2, "0")}s`;
}

/** Resolve the canonical customer storefront origin across local Vite (5173/5174) and Caddy (ops.localhost -> shop.localhost). */
export function getStorefrontOrigin(): string {
  const configured = import.meta.env.VITE_SHOP_ORIGIN as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/$/, "");
  }
  if (typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;
    if (hostname.startsWith("ops.")) {
      return `${protocol}//${hostname.replace(/^ops\./, "shop.")}${port ? `:${port}` : ""}`;
    }
    if (hostname === "127.0.0.1" || hostname === "localhost") {
      return `${protocol}//${hostname}:5173`;
    }
  }
  return "http://shop.localhost:8088";
}

export function formatShoeBoxLabel(box: {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightGrams: number;
}): string {
  const kg = (box.weightGrams / 1000).toFixed(box.weightGrams % 100 === 0 ? 1 : 2);
  return `${kg} kg · ${box.lengthCm}×${box.widthCm}×${box.heightCm} cm`;
}

/**
 * Maps storefront uploaded product image URLs to the admin-dev origin route.
 * ops.localhost only proxies /api/ops* (not /api/store*), so previewing /api/store/products/images/*
 * on ops would hit the SPA HTML fallback instead of serving image/webp.
 */
export function toOpsPreviewImageUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (url.startsWith("/api/store/products/images/")) {
    return url.replace("/api/store/products/images/", "/api/ops/products/images/");
  }
  return url;
}

/**
 * Converts hero image upload failures into specific, actionable inline messages
 * for the Product Hero Image card (never generic "unexpected error" or form validation noise).
 */
export function classifyProductImageUploadError(err: unknown): string {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  const rawMsg = err instanceof Error ? err.message : String(err ?? "");

  if (code === "UNSUPPORTED_FILE_TYPE" || code === "CORRUPT_IMAGE" || status === 415) {
    return "Unsupported file type. Upload a valid JPG, JPEG, PNG, or WebP image.";
  }
  if (code === "FILE_TOO_LARGE" || status === 413) {
    return "Image exceeds the 5 MB limit. Choose a smaller JPG, PNG, or WebP file.";
  }
  if (status === 401) {
    return "Session expired (401). Sign in again before uploading images.";
  }
  if (status === 403) {
    return "Permission denied (403). Only Admin Manager and Developer can upload product images.";
  }
  if (code === "STORAGE_UNAVAILABLE" || (typeof status === "number" && status >= 500)) {
    return `Server storage write error (${status ?? 500}). Please try uploading again or contact your administrator.`;
  }
  if (
    code === "NETWORK_ERROR" ||
    code === "TIMEOUT" ||
    status === 0 ||
    err instanceof TypeError ||
    /failed to fetch|networkerror|timed out/i.test(rawMsg)
  ) {
    return "Network unreachable — could not reach the upload server. Check your connection and retry.";
  }
  return rawMsg.trim() && !/unexpected error/i.test(rawMsg)
    ? rawMsg
    : "Product image upload failed. Please try again.";
}

export type CourierLifecycleStatus = "pending_approval" | "live" | "paused" | "archived";

export interface CourierLifecycleLike {
  isActive: boolean;
  storefrontStatus?: "pending_approval" | "live" | "paused";
  deletedAt?: string | null;
  unpublishedChanges?: Record<string, unknown> | null;
}

export function getCourierLifecycleStatus(c: CourierLifecycleLike): CourierLifecycleStatus {
  if (c.deletedAt) return "archived";
  if (c.storefrontStatus === "pending_approval") return "pending_approval";
  if (c.storefrontStatus === "paused") return "paused";
  if (c.storefrontStatus === "live") return c.isActive ? "live" : "paused";
  return c.isActive ? "live" : "paused";
}

export function getCourierLifecycleMeta(status: CourierLifecycleStatus): {
  label: string;
  tone: "success" | "warning" | "neutral" | "danger";
} {
  switch (status) {
    case "live":
      return { label: "Live on Checkout", tone: "success" };
    case "pending_approval":
      return { label: "Pending Approval", tone: "warning" };
    case "archived":
      return { label: "Soft-Deleted", tone: "danger" };
    default:
      return { label: "Paused", tone: "neutral" };
  }
}

export function formatShippingProviderLabel(
  provider: "biteship" | "rajaongkir_v2" | "direct_carrier" | null | undefined
): string {
  switch (provider) {
    case "biteship":
      return "Biteship";
    case "rajaongkir_v2":
      return "RajaOngkir V2";
    case "direct_carrier":
      return "Direct Carrier";
    default:
      return "Unselected";
  }
}

export function hasUnpublishedCourierChanges(c: CourierLifecycleLike): boolean {
  return Boolean(
    !c.deletedAt &&
      c.unpublishedChanges &&
      typeof c.unpublishedChanges === "object" &&
      Object.keys(c.unpublishedChanges).length > 0
  );
}

export function countLiveCheckoutCouriers(list: CourierLifecycleLike[]): number {
  return list.filter((c) => getCourierLifecycleStatus(c) === "live").length;
}

export function applyStagedCourierChanges<
  T extends {
    courierName: string;
    trackingUrlTemplate?: string;
    coverageRegion?: "nationwide" | "java_bali" | "jabodetabek";
    trackingMode?: "auto_awb" | "manual_awb";
    priority?: number;
    notes?: string | null;
    serviceTiers: Array<{
      id: string;
      tierName: string;
      pricingMode: "flat_idr" | "per_kg_idr";
      baseRateIdr: number;
      etaMinDays: number;
      etaMaxDays: number;
      isActive: boolean;
    }>;
    unpublishedChanges?: Record<string, unknown> | null;
  },
>(courier: T): T {
  const staged = courier.unpublishedChanges;
  if (!staged || typeof staged !== "object") return courier;
  return {
    ...courier,
    courierName:
      typeof staged.courierName === "string" ? staged.courierName : courier.courierName,
    trackingUrlTemplate:
      "trackingUrlTemplate" in staged
        ? ((staged.trackingUrlTemplate as string | undefined) ?? undefined)
        : courier.trackingUrlTemplate,
    coverageRegion:
      typeof staged.coverageRegion === "string"
        ? (staged.coverageRegion as T["coverageRegion"])
        : courier.coverageRegion,
    trackingMode:
      typeof staged.trackingMode === "string"
        ? (staged.trackingMode as T["trackingMode"])
        : courier.trackingMode,
    priority: typeof staged.priority === "number" ? staged.priority : courier.priority,
    notes: "notes" in staged ? (staged.notes as string | null) : courier.notes,
    serviceTiers: Array.isArray(staged.serviceTiers)
      ? (staged.serviceTiers as T["serviceTiers"])
      : courier.serviceTiers,
    unpublishedChanges: null,
  };
}
