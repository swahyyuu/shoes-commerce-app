import type { ReviewTopic } from "@aus/shared/contracts/common";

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
