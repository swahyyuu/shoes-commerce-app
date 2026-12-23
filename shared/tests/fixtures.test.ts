import { describe, expect, it } from "vitest";
import {
  CouponSchema,
  CourierSchema,
  FeeConfigSchema,
  NonSequentialIdSchema,
  ProductSchema,
} from "../contracts/index.js";
import {
  SEED_ANALYTICS_30_DAYS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_CUSTOMER_PERSONAS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
  SEED_PROVINCIAL_SALES,
  SEED_STAFF_PERSONAS,
} from "../fixtures/index.js";

describe("shared/fixtures", () => {
  it("seeds exact 8 canonical accounts (2 per staff role: 1 TOTP-linked / 1 unlinked + 2 customers) with non-sequential IDs", () => {
    expect(SEED_STAFF_PERSONAS).toHaveLength(6);
    for (const role of ["developer", "admin_manager", "ordinary_admin"] as const) {
      const group = SEED_STAFF_PERSONAS.filter((s) => s.role === role);
      expect(group).toHaveLength(2);
      expect(group.filter((s) => s.totpEnabled)).toHaveLength(1);
      expect(group.filter((s) => !s.totpEnabled)).toHaveLength(1);
      expect(group.every((s) => s.emailVerified && s.status === "active")).toBe(true);
    }
    const usernames = new Set(SEED_STAFF_PERSONAS.map((s) => s.username.toLowerCase()));
    expect(usernames.size).toBe(6);

    expect(SEED_CUSTOMER_PERSONAS).toHaveLength(2);
    expect(SEED_CUSTOMER_PERSONAS.filter((c) => c.isDormant30Days)).toHaveLength(1);
    expect(SEED_CUSTOMER_PERSONAS.filter((c) => !c.isDormant30Days)).toHaveLength(1);

    for (const id of [
      ...SEED_STAFF_PERSONAS.map((s) => s.id),
      ...SEED_CUSTOMER_PERSONAS.map((c) => c.id),
    ]) {
      expect(NonSequentialIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it("seeds 20 valid local/imported shoes covering all 4 genders and all 8 activity categories with unique ID pairs & SKUs", () => {
    expect(SEED_PRODUCTS).toHaveLength(20);
    expect(SEED_PRODUCTS.filter((p) => p.brandOrigin === "local")).toHaveLength(6);
    expect(SEED_PRODUCTS.filter((p) => p.brandOrigin === "imported")).toHaveLength(14);

    const genders = new Set(SEED_PRODUCTS.map((p) => p.gender));
    expect(genders).toEqual(new Set(["men", "women", "unisex", "kids"]));

    const categories = new Set(SEED_PRODUCTS.map((p) => p.activityCategory));
    expect(categories).toEqual(
      new Set([
        "running",
        "hiking_trail",
        "casual_lifestyle",
        "court_tennis",
        "basketball_hightop",
        "skate_street",
        "boots",
        "slipon_clogs_sandals",
      ])
    );
    expect(SEED_PRODUCTS.find((p) => p.seoSlug === "salomon-xt-6")?.activityCategory).toBe("hiking_trail");
    expect(SEED_PRODUCTS.find((p) => p.seoSlug === "dr-martens-1460")?.activityCategory).toBe("boots");
    expect(SEED_PRODUCTS.find((p) => p.seoSlug === "birkenstock-boston-clog")?.activityCategory).toBe("slipon_clogs_sandals");
    expect(SEED_PRODUCTS.find((p) => p.seoSlug === "nike-air-force-1-low")?.activityCategory).toBe("court_tennis");

    const pairs = new Set<string>();
    const skus = new Set<string>();
    for (const p of SEED_PRODUCTS) {
      expect(ProductSchema.safeParse(p).success).toBe(true);
      pairs.add(`${p.publicIds.idA}-${p.publicIds.idB}`);
      skus.add(p.skuBaseCode);
    }
    expect(pairs.size).toBe(20);
    expect(skus.size).toBe(20);
  });

  it("seeds 4 Indonesian couriers, 3 coupons, and default fee config", () => {
    expect(SEED_COURIERS).toHaveLength(4);
    expect(SEED_COURIERS.map((c) => c.courierCode)).toEqual([
      "JNE",
      "SICEPAT",
      "JNT",
      "ANTERAJA",
    ]);
    for (const c of SEED_COURIERS) {
      expect(CourierSchema.safeParse(c).success).toBe(true);
    }

    expect(SEED_COUPONS).toHaveLength(3);
    for (const cp of SEED_COUPONS) {
      expect(CouponSchema.safeParse(cp).success).toBe(true);
    }

    expect(FeeConfigSchema.safeParse(SEED_FEE_CONFIG).success).toBe(true);
    expect(SEED_FEE_CONFIG.taxRatePercent).toBe(11);
    expect(SEED_FEE_CONFIG.serviceChargeValue).toBe(2500);
  });

  it("seeds a 30-day analytics series and Indonesian provincial sales breakdown", () => {
    expect(SEED_ANALYTICS_30_DAYS).toHaveLength(30);
    expect(SEED_PROVINCIAL_SALES.length).toBeGreaterThanOrEqual(10);
    for (const pt of SEED_ANALYTICS_30_DAYS) {
      expect(pt.netRevenueIdr).toBeLessThanOrEqual(pt.grossRevenueIdr);
      expect(pt.ordersCount).toBeGreaterThan(0);
    }
  });
});
