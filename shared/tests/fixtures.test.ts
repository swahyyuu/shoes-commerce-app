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
  it("seeds exact 5-role demo persona counts with non-sequential IDs", () => {
    expect(SEED_STAFF_PERSONAS.filter((s) => s.role === "developer")).toHaveLength(1);
    expect(SEED_STAFF_PERSONAS.filter((s) => s.role === "admin_manager")).toHaveLength(1);
    const ordinaryAdmins = SEED_STAFF_PERSONAS.filter((s) => s.role === "ordinary_admin");
    expect(ordinaryAdmins).toHaveLength(2);
    expect(ordinaryAdmins.filter((s) => s.totpEnabled)).toHaveLength(1);
    expect(ordinaryAdmins.filter((s) => !s.totpEnabled)).toHaveLength(1);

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

  it("seeds 20 valid local/imported shoes covering all 4 genders with unique ID pairs & SKUs", () => {
    expect(SEED_PRODUCTS).toHaveLength(20);
    expect(SEED_PRODUCTS.filter((p) => p.brandOrigin === "local")).toHaveLength(6);
    expect(SEED_PRODUCTS.filter((p) => p.brandOrigin === "imported")).toHaveLength(14);

    const genders = new Set(SEED_PRODUCTS.map((p) => p.gender));
    expect(genders).toEqual(new Set(["men", "women", "unisex", "kids"]));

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
