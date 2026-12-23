import { describe, expect, it } from "vitest";
import { getPriceDisplay } from "@aus/shared/utils/format";
import {
  computeFlashCountdown,
  computeReviewSummaryMetrics,
  detectReviewFit,
  getAuthorInitials,
  sortReviews,
} from "../../../src/customer/data/storefrontHelpers";

describe("Wave 4 storefront helpers", () => {
  it("formats flash countdown as DAYS:HRS:MIN when >= 24h remain", () => {
    const now = Date.parse("2026-12-23T00:00:00.000Z");
    const end = Date.parse("2026-12-28T04:15:00.000Z");
    const out = computeFlashCountdown(new Date(end).toISOString(), now);
    expect(out.expired).toBe(false);
    expect(out.mode).toBe("dhm");
    expect(out.slots).toEqual([
      { value: "05", label: "DAYS" },
      { value: "04", label: "HRS" },
      { value: "15", label: "MIN" },
    ]);
  });

  it("switches flash countdown to HRS:MIN:SEC when < 24h remain and handles expired/null", () => {
    const now = Date.parse("2026-12-28T00:00:00.000Z");
    const end = now + (5 * 3600 + 4 * 60 + 9) * 1000;
    const out = computeFlashCountdown(new Date(end).toISOString(), now);
    expect(out.expired).toBe(false);
    expect(out.mode).toBe("hms");
    expect(out.slots).toEqual([
      { value: "05", label: "HRS" },
      { value: "04", label: "MIN" },
      { value: "09", label: "SEC" },
    ]);

    const expired = computeFlashCountdown(new Date(now - 5000).toISOString(), now);
    expect(expired.expired).toBe(true);
    expect(expired.slots.map((s) => s.value)).toEqual(["00", "00", "00"]);
    expect(computeFlashCountdown(null, now).expired).toBe(true);
  });

  it("computes accurate integer discount percentage without rounded mockup drift", () => {
    // GEL-Kayano example: Rp 2.149.000 vs Rp 2.599.000 is -17%, never -41%
    const kayano = getPriceDisplay({ priceIdr: 2599000, salePriceIdr: 2149000 });
    expect(kayano.discountPercent).toBe(17);
    expect(kayano.hasDiscount).toBe(true);
    expect(kayano.savingsIdr).toBe(450000);

    const oldSkool = getPriceDisplay({ priceIdr: 999000, salePriceIdr: 749000 });
    expect(oldSkool.discountPercent).toBe(25);
  });

  it("computes review summary metrics honestly from real counts and fit mentions", () => {
    const res = computeReviewSummaryMetrics({
      counts: { "5": 6, "4": 2, "3": 2, "2": 1, "1": 1 },
      total: 12,
      comments: [
        "Crisp leather and true to size.",
        "True to EU sizing with clean perforations.",
        "Slightly roomy — half size down works nicely.",
        "Ran noticeably larger than expected.",
        "Box arrived clean.",
      ],
    });
    expect(res.total).toBe(12);
    expect(res.avgRating).toBe(3.9);
    expect(res.wouldRecommendPct).toBe(67);
    expect(res.fit.hasData).toBe(true);
    expect(res.fit.sampleCount).toBe(4);
    expect(res.fit.trueToSizePct).toBe(50);

    const emptyFit = computeReviewSummaryMetrics({
      counts: { "5": 1, "4": 0, "3": 0, "2": 0, "1": 0 },
      total: 1,
      comments: ["Love the colorway!"],
    });
    expect(emptyFit.fit.hasData).toBe(false);
    expect(detectReviewFit("Snug around the midfoot")).toEqual({ score: 0.15, label: "Runs Small" });
  });

  it("extracts clean initials and sorts reviews by recent, highest, lowest, and helpful", () => {
    expect(getAuthorInitials("Budi Hartono")).toBe("BH");
    expect(getAuthorInitials("Dimas A.")).toBe("DA");
    expect(getAuthorInitials("Rina")).toBe("RI");

    const rows = [
      { id: "r1", rating: 3, dateIso: "2026-12-10T00:00:00.000Z", topics: [] },
      { id: "r2", rating: 5, dateIso: "2026-12-08T00:00:00.000Z", topics: [] },
      { id: "r3", rating: 1, dateIso: "2026-12-12T00:00:00.000Z", topics: [] },
    ];
    expect(sortReviews(rows, "recent", {}).map((r) => r.id)).toEqual(["r3", "r1", "r2"]);
    expect(sortReviews(rows, "highest", {}).map((r) => r.id)).toEqual(["r2", "r1", "r3"]);
    expect(sortReviews(rows, "lowest", {}).map((r) => r.id)).toEqual(["r3", "r1", "r2"]);
    expect(sortReviews(rows, "helpful", { r2: 1 }).map((r) => r.id)).toEqual(["r2", "r3", "r1"]);
  });
});
