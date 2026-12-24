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
  const lowVariantCount = variants.filter(
    (v) => v.stockAvailable <= (v.lowStockThreshold ?? defaultThreshold)
  ).length;

  if (totalStock === 0) {
    return {
      totalStock: 0,
      lowVariantCount,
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
