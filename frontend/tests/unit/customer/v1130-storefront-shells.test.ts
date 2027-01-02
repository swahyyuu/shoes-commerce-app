import { describe, expect, it } from "vitest";
import {
  extractCatalogTopBrands,
  filterActivePublicCoupons,
  formatCouponMarqueeLine,
  resolveCatalogPromoInset,
  resolveWishlistToastText,
} from "../../../src/customer/data/storefrontHelpers";

describe("Wave 4c storefront shell helpers", () => {
  it("[FR-add-C5] filters out inactive, expired, future, and exhausted coupons and strips internal fields", () => {
    const now = Date.parse("2027-01-02T12:00:00.000Z");
    const rawCoupons = [
      {
        id: "cpn_active_pct",
        code: "ALPHA10",
        termsSummary: "10% off orders from Rp 500.000",
        discountType: "percentage" as const,
        discountValue: 10,
        startsAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2027-01-31T16:59:59.000Z",
        isActive: true,
        globalUsageLimit: 100,
        globalUsedCount: 12,
      },
      {
        id: "cpn_active_fixed",
        code: "LOCAL50K",
        termsSummary: "Rp 50.000 off Indonesian local brands",
        discountType: "fixed_idr" as const,
        discountValue: 50000,
        startsAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2027-02-28T16:59:59.000Z",
        isActive: true,
        globalUsageLimit: 50,
        globalUsedCount: 5,
      },
      {
        id: "cpn_inactive",
        code: "HIDDEN20",
        termsSummary: "Should not leak",
        discountType: "percentage" as const,
        discountValue: 20,
        startsAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2027-02-28T16:59:59.000Z",
        isActive: false,
      },
      {
        id: "cpn_expired",
        code: "OLD15",
        termsSummary: "Expired promo",
        discountType: "percentage" as const,
        discountValue: 15,
        startsAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2026-12-31T23:59:59.000Z",
        isActive: true,
      },
      {
        id: "cpn_future",
        code: "SOON25",
        termsSummary: "Not started yet",
        discountType: "percentage" as const,
        discountValue: 25,
        startsAt: "2027-01-10T00:00:00.000Z",
        expiresAt: "2027-02-10T00:00:00.000Z",
        isActive: true,
      },
      {
        id: "cpn_exhausted",
        code: "MAXEDOUT",
        termsSummary: "No uses left",
        discountType: "percentage" as const,
        discountValue: 30,
        startsAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2027-02-28T16:59:59.000Z",
        isActive: true,
        globalUsageLimit: 10,
        globalUsedCount: 10,
      },
    ];
    const result = filterActivePublicCoupons(rawCoupons, now);

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      code: "ALPHA10",
      discountDisplay: "10% OFF",
      label: "10% off orders from Rp 500.000",
    });
    expect(result[1]).toEqual({
      code: "LOCAL50K",
      discountDisplay: "Rp 50.000 OFF",
      label: "Rp 50.000 off Indonesian local brands",
    });
    expect(Object.keys(result[0]!).sort()).toEqual([
      "code",
      "discountDisplay",
      "label",
    ]);
    expect(formatCouponMarqueeLine(result[0]!)).toBe(
      "ALPHA10 • 10% OFF • 10% off orders from Rp 500.000"
    );
  });

  it("[FR-add-C4] resolves promo inset: live Flash Sale -> active coupon -> featured collection fallback", () => {
    const now = Date.parse("2027-01-02T12:00:00.000Z");

    const withLiveFlash = resolveCatalogPromoInset({
      flashSale: {
        title: "Weekend Speed Drop",
        subtitle: "Up to 25% off runners",
        promoSlug: "weekend-speed",
        status: "active",
        startsAt: "2027-01-01T00:00:00.000Z",
        endsAt: "2027-01-05T00:00:00.000Z",
        promoBannerUrl: "/media/landing/men-1.webp",
      },
      activeCoupons: [
        { code: "ALPHA10", discountDisplay: "10% OFF", label: "10% off orders" },
      ],
      nowMs: now,
    });
    expect(withLiveFlash.kind).toBe("flash_sale");
    expect(withLiveFlash.href).toBe("/promo/weekend-speed");
    expect(withLiveFlash.title).toBe("Weekend Speed Drop");

    const expiredFlashFallsBackToCoupon = resolveCatalogPromoInset({
      flashSale: {
        title: "Expired Drop",
        subtitle: "Ended",
        promoSlug: "expired-drop",
        status: "active",
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2026-12-28T00:00:00.000Z",
        promoBannerUrl: null,
      },
      activeCoupons: [
        { code: "ALPHA10", discountDisplay: "10% OFF", label: "10% off orders from Rp 500.000" },
      ],
      nowMs: now,
    });
    expect(expiredFlashFallsBackToCoupon.kind).toBe("coupon");
    expect(expiredFlashFallsBackToCoupon.title).toContain("ALPHA10");
    expect(expiredFlashFallsBackToCoupon.href).toBe("/catalog");

    const emptyFallsBackToCollection = resolveCatalogPromoInset({
      flashSale: null,
      activeCoupons: [],
      nowMs: now,
    });
    expect(emptyFallsBackToCollection.kind).toBe("collection");
    expect(emptyFallsBackToCollection.href).toBe("/catalog?sort=newest");
  });

  it("[FR-add-C4] derives top active brands ordered by count then alphabetically", () => {
    const brands = extractCatalogTopBrands(
      [
        { brand: "Vans", archivedAt: null },
        { brand: "Nike", archivedAt: null },
        { brand: "Adidas", archivedAt: null },
        { brand: "Nike", archivedAt: null },
        { brand: "Puma", archivedAt: "2026-12-01T00:00:00.000Z" },
        { brand: "Adidas", archivedAt: null },
        { brand: "Nike", archivedAt: null },
      ],
      3
    );
    expect(brands).toEqual([
      { name: "Nike", count: 3 },
      { name: "Adidas", count: 2 },
      { name: "Vans", count: 1 },
    ]);
  });

  it("[FR-add-C7] formats accessible wishlist toast copy", () => {
    expect(resolveWishlistToastText(true)).toBe("Added to Wishlist");
    expect(resolveWishlistToastText(false)).toBe("Removed from Wishlist");
  });
});
