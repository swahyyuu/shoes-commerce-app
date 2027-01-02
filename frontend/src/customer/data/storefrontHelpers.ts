import type { ReviewTopic } from "@aus/shared/contracts/common";
import { formatIdr } from "@common/format";

export interface FlashCountdownParts {
  expired: boolean;
  mode: "dhm" | "hms";
  slots: Array<{ value: string; label: "DAYS" | "HRS" | "MIN" | "SEC" }>;
  ariaLabel: string;
}

/**
 * Formats remaining time until `endsAtIso` from `nowMs`.
 * Uses DAYS : HRS : MIN when >= 24h remain, switching to HRS : MIN : SEC when < 24h.
 */
export function computeFlashCountdown(
  endsAtIso: string | null | undefined,
  nowMs: number = Date.now()
): FlashCountdownParts {
  if (!endsAtIso) {
    return {
      expired: true,
      mode: "hms",
      slots: [
        { value: "00", label: "HRS" },
        { value: "00", label: "MIN" },
        { value: "00", label: "SEC" },
      ],
      ariaLabel: "Flash sale ended",
    };
  }
  const target = Date.parse(endsAtIso);
  const diff = Number.isFinite(target) ? Math.max(0, target - nowMs) : 0;
  const totalSec = Math.floor(diff / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");

  if (totalSec >= 86400) {
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    return {
      expired: false,
      mode: "dhm",
      slots: [
        { value: pad(days), label: "DAYS" },
        { value: pad(hours), label: "HRS" },
        { value: pad(minutes), label: "MIN" },
      ],
      ariaLabel: `Flash sale ends in ${days} days ${hours} hours ${minutes} minutes`,
    };
  }

  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return {
    expired: diff === 0,
    mode: "hms",
    slots: [
      { value: pad(hours), label: "HRS" },
      { value: pad(minutes), label: "MIN" },
      { value: pad(seconds), label: "SEC" },
    ],
    ariaLabel:
      diff === 0
        ? "Flash sale ended"
        : `Flash sale ends in ${hours} hours ${minutes} minutes ${seconds} seconds`,
  };
}

export type FitLabel = "Runs Small" | "True to Size" | "Runs Large";

/** Classifies fit sentiment strictly from real review comment phrasing; returns null if unmentioned. */
export function detectReviewFit(comment: string): { score: number; label: FitLabel } | null {
  const lower = comment.toLowerCase();
  if (
    /\b(true to size|true to eu|fits?\s+(?:just right|perfect|spot on|true)|accurate fit)\b/.test(
      lower
    )
  ) {
    return { score: 0.5, label: "True to Size" };
  }
  if (/\b(runs?\s+smaller?|ran\s+(?:noticeably\s+)?smaller?|too\s+small|too\s+tight|snug|narrow|size\s+up|half\s+size\s+up)\b/.test(lower)) {
    return { score: 0.15, label: "Runs Small" };
  }
  if (
    /\b(runs?\s+larger?|ran\s+(?:noticeably\s+)?larger?|too\s+big|roomy|half\s+size\s+down|size\s+down|exchanged?\b.*smaller)\b/.test(
      lower
    )
  ) {
    return { score: 0.85, label: "Runs Large" };
  }
  return null;
}

export interface ReviewSummaryMetrics {
  total: number;
  avgRating: number;
  wouldRecommendPct: number | null;
  fit: {
    hasData: boolean;
    sampleCount: number;
    markerPct: number;
    trueToSizePct: number;
  };
}

/** Computes honest summary metrics strictly from real breakdown counts and review text. */
export function computeReviewSummaryMetrics(input: {
  counts: Record<"1" | "2" | "3" | "4" | "5", number>;
  total: number;
  comments: string[];
  fallbackAvg?: number;
}): ReviewSummaryMetrics {
  const total = Math.max(0, input.total);
  const weightedSum =
    (input.counts["5"] ?? 0) * 5 +
    (input.counts["4"] ?? 0) * 4 +
    (input.counts["3"] ?? 0) * 3 +
    (input.counts["2"] ?? 0) * 2 +
    (input.counts["1"] ?? 0) * 1;
  const avgRating =
    total > 0 ? Math.round((weightedSum / total) * 10) / 10 : (input.fallbackAvg ?? 0);

  const recommended = (input.counts["5"] ?? 0) + (input.counts["4"] ?? 0);
  const wouldRecommendPct = total > 0 ? Math.round((recommended / total) * 100) : null;

  let fitSum = 0;
  let fitCount = 0;
  let trueCount = 0;
  for (const c of input.comments) {
    const parsed = detectReviewFit(c);
    if (!parsed) continue;
    fitSum += parsed.score;
    fitCount += 1;
    if (parsed.label === "True to Size") trueCount += 1;
  }

  return {
    total,
    avgRating,
    wouldRecommendPct,
    fit: {
      hasData: fitCount > 0,
      sampleCount: fitCount,
      markerPct: fitCount > 0 ? Math.round((fitSum / fitCount) * 100) : 50,
      trueToSizePct: fitCount > 0 ? Math.round((trueCount / fitCount) * 100) : 0,
    },
  };
}

export function getAuthorInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p.replace(/[^A-Za-z0-9]/g, ""));
  if (parts.length === 0) return "VB";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export type ReviewSortKey = "recent" | "highest" | "lowest" | "helpful";

export interface SortableReviewItem {
  id: string;
  rating: number;
  dateIso: string;
  topics: ReviewTopic[];
}

export function sortReviews<T extends SortableReviewItem>(
  items: T[],
  sort: ReviewSortKey,
  helpfulCounts: Record<string, number>
): T[] {
  const copy = [...items];
  switch (sort) {
    case "highest":
      return copy.sort((a, b) => b.rating - a.rating || Date.parse(b.dateIso) - Date.parse(a.dateIso));
    case "lowest":
      return copy.sort((a, b) => a.rating - b.rating || Date.parse(b.dateIso) - Date.parse(a.dateIso));
    case "helpful":
      return copy.sort(
        (a, b) =>
          (helpfulCounts[b.id] ?? 0) - (helpfulCounts[a.id] ?? 0) ||
          Date.parse(b.dateIso) - Date.parse(a.dateIso)
      );
    case "recent":
    default:
      return copy.sort((a, b) => Date.parse(b.dateIso) - Date.parse(a.dateIso));
  }
}

export interface RawCouponLike {
  code: string;
  termsSummary?: string | null;
  discountType: "percentage" | "fixed_idr";
  discountValue: number;
  startsAt?: string | null;
  expiresAt?: string | null;
  isActive?: boolean;
  isDraft?: boolean;
  globalUsageLimit?: number | null;
  globalUsedCount?: number | null;
}

export interface PublicCouponBannerItem {
  code: string;
  discountDisplay: string;
  label: string;
}

/** Filters strictly to active, started, non-expired, non-exhausted coupons and projects only public display fields. */
export function filterActivePublicCoupons(
  coupons: RawCouponLike[],
  nowMs: number = Date.now()
): PublicCouponBannerItem[] {
  const out: PublicCouponBannerItem[] = [];
  for (const c of coupons) {
    if (c.isActive === false || c.isDraft === true) continue;
    const startsMs = c.startsAt ? Date.parse(c.startsAt) : Number.NaN;
    const expiresMs = c.expiresAt ? Date.parse(c.expiresAt) : Number.NaN;
    if (Number.isFinite(startsMs) && startsMs > nowMs) continue;
    if (Number.isFinite(expiresMs) && expiresMs < nowMs) continue;
    if (
      typeof c.globalUsageLimit === "number" &&
      typeof c.globalUsedCount === "number" &&
      c.globalUsedCount >= c.globalUsageLimit
    ) {
      continue;
    }
    const code = c.code.trim().toUpperCase();
    if (!code) continue;
    const discountDisplay =
      c.discountType === "fixed_idr"
        ? `${formatIdr(c.discountValue)} OFF`
        : `${c.discountValue}% OFF`;
    const label = (c.termsSummary ?? "").trim() || "Eligible storefront orders";
    out.push({ code, discountDisplay, label });
  }
  return out;
}

export function formatCouponMarqueeLine(coupon: PublicCouponBannerItem): string {
  return `${coupon.code} • ${coupon.discountDisplay} • ${coupon.label}`;
}

export interface CatalogPromoInsetFlashInput {
  title: string;
  subtitle?: string | null;
  promoSlug?: string | null;
  status?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  promoBannerUrl?: string | null;
}

export interface CatalogPromoInset {
  kind: "flash_sale" | "coupon" | "collection";
  badge: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  href: string;
  image: string;
  imageAlt: string;
}

/** Resolves the Catalog mega-menu promo inset: live Flash Sale -> active coupon -> featured collection fallback. */
export function resolveCatalogPromoInset(input: {
  flashSale: CatalogPromoInsetFlashInput | null;
  activeCoupons: PublicCouponBannerItem[];
  nowMs?: number;
}): CatalogPromoInset {
  const nowMs = input.nowMs ?? Date.now();
  const fs = input.flashSale;
  const startsMs = fs?.startsAt ? Date.parse(fs.startsAt) : Number.NaN;
  const endsMs = fs?.endsAt ? Date.parse(fs.endsAt) : Number.NaN;
  const isFlashLive = Boolean(
    fs &&
      (!fs.status || fs.status === "active") &&
      (!Number.isFinite(startsMs) || startsMs <= nowMs) &&
      Number.isFinite(endsMs) &&
      endsMs > nowMs
  );

  if (isFlashLive && fs) {
    return {
      kind: "flash_sale",
      badge: "Flash Sale Live",
      title: fs.title,
      subtitle: (fs.subtitle ?? "").trim() || "Verified IDR discounts while stock lasts.",
      ctaLabel: "Shop Flash Sale",
      href: fs.promoSlug ? `/promo/${fs.promoSlug}` : "/catalog?onSaleOnly=true",
      image: fs.promoBannerUrl || "/media/landing/men-1.webp",
      imageAlt: `${fs.title} featured sneakers`,
    };
  }

  const topCoupon = input.activeCoupons[0];
  if (topCoupon) {
    return {
      kind: "coupon",
      badge: "Active Promo Code",
      title: `${topCoupon.code} — ${topCoupon.discountDisplay}`,
      subtitle: topCoupon.label,
      ctaLabel: "Shop Eligible Pairs",
      href: "/catalog",
      image: "/media/landing/hero-2.webp",
      imageAlt: "Featured sneakers eligible for active promo code",
    };
  }

  return {
    kind: "collection",
    badge: "Featured Collection",
    title: "New Season Drop",
    subtitle: "Fresh court, running, skate, and trail silhouettes ready to ship.",
    ctaLabel: "Explore New Drops",
    href: "/catalog?sort=newest",
    image: "/media/landing/hero-4.webp",
    imageAlt: "New season curated sneaker collection",
  };
}

/** Derives top active brands sorted by non-archived product count descending, then alphabetically. */
export function extractCatalogTopBrands(
  products: Array<{ brand: string; archivedAt?: string | null }>,
  limit: number = 8
): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const p of products) {
    if (p.archivedAt) continue;
    const name = p.brand.trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}

export function resolveWishlistToastText(saved: boolean): "Added to Wishlist" | "Removed from Wishlist" {
  return saved ? "Added to Wishlist" : "Removed from Wishlist";
}
