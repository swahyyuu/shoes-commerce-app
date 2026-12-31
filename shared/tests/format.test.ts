import { describe, expect, it } from "vitest";
import { formatDateWib, formatIdr, getPriceDisplay, getProductPriceRange } from "../utils/index.js";

describe("shared/utils/format", () => {
  it("formats integer IDR amounts with dot separators", () => {
    expect(formatIdr(0)).toBe("Rp 0");
    expect(formatIdr(2500)).toBe("Rp 2.500");
    expect(formatIdr(438000)).toBe("Rp 438.000");
    expect(formatIdr(2599000)).toBe("Rp 2.599.000");
    expect(formatIdr(-50000)).toBe("-Rp 50.000");
  });

  it("rejects non-integer IDR amounts", () => {
    expect(() => formatIdr(1500.5)).toThrow(RangeError);
    expect(() => formatIdr(Number.NaN)).toThrow(RangeError);
  });

  it("formats dates strictly as DD Mon YYYY / DD Mon YYYY, HH:MM WIB", () => {
    expect(formatDateWib("2026-12-20T11:23:00.000Z")).toBe("20 Dec 2026");
    expect(formatDateWib("2026-12-20T11:23:00.000Z", true)).toBe(
      "20 Dec 2026, 18:23 WIB"
    );
    // September must always be 3-letter 'Sep', never 'Sept'
    expect(formatDateWib("2026-09-05T03:00:00.000Z")).toBe("05 Sep 2026");
  });

  it("rolls UTC timestamps past 17:00 UTC into the next WIB calendar day", () => {
    expect(formatDateWib("2026-12-20T17:30:00.000Z")).toBe("21 Dec 2026");
    expect(formatDateWib("2026-12-20T17:30:00.000Z", true)).toBe(
      "21 Dec 2026, 00:30 WIB"
    );
  });

  it("rejects invalid dates", () => {
    expect(() => formatDateWib("not-a-date")).toThrow(RangeError);
  });

  it("computes MSRP vs sale price hierarchy without inventing fake strikethroughs", () => {
    expect(
      getPriceDisplay({ priceIdr: 1549000, salePriceIdr: 1316000, compareAtPriceIdr: 1649000 })
    ).toEqual({
      currentPriceIdr: 1316000,
      originalPriceIdr: 1649000,
      discountPercent: 20,
      savingsIdr: 333000,
      hasDiscount: true,
    });
    expect(
      getPriceDisplay({ priceIdr: 2899000, salePriceIdr: null, compareAtPriceIdr: 3299000 })
    ).toEqual({
      currentPriceIdr: 2899000,
      originalPriceIdr: 3299000,
      discountPercent: 12,
      savingsIdr: 400000,
      hasDiscount: true,
    });
    expect(
      getPriceDisplay({ priceIdr: 899000, salePriceIdr: null, compareAtPriceIdr: null })
    ).toEqual({
      currentPriceIdr: 899000,
      originalPriceIdr: null,
      discountPercent: 0,
      savingsIdr: 0,
      hasDiscount: false,
    });
    expect(
      getPriceDisplay({ priceIdr: 899000, salePriceIdr: null, compareAtPriceIdr: 800000 })
    ).toEqual({
      currentPriceIdr: 899000,
      originalPriceIdr: null,
      discountPercent: 0,
      savingsIdr: 0,
      hasDiscount: false,
    });
  });

  it("computes min/max active variant price range and excludes soft-deleted variants", () => {
    expect(
      getProductPriceRange([
        { priceIdr: 1549000, salePriceIdr: 1316000 },
        { priceIdr: 1599000, salePriceIdr: null },
        { priceIdr: 999000, salePriceIdr: null, isActive: false },
      ])
    ).toEqual({
      minPriceIdr: 1316000,
      maxPriceIdr: 1599000,
      hasPriceRange: true,
    });
    expect(
      getProductPriceRange([
        { priceIdr: 1699000, salePriceIdr: 1359000 },
        { priceIdr: 1699000, salePriceIdr: 1359000 },
        { priceIdr: 500000, salePriceIdr: null, isActive: false },
      ])
    ).toEqual({
      minPriceIdr: 1359000,
      maxPriceIdr: 1359000,
      hasPriceRange: false,
    });
    expect(getProductPriceRange([])).toEqual({
      minPriceIdr: 0,
      maxPriceIdr: 0,
      hasPriceRange: false,
    });
  });
});
