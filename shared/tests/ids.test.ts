import { describe, expect, it } from "vitest";
import { buildCouponTermsSummaryList, NonSequentialIdSchema } from "../contracts/index.js";
import {
  buildProductPath,
  generateAttributeCode,
  generateAutoSkuBaseCode,
  generateLookupCode,
  generateNonSequentialId,
  generateNumericId64,
  generatePublicProductIdPair,
  parseProductPathSlug,
} from "../utils/index.js";

describe("shared/utils/ids", () => {
  it("generates CSPRNG non-sequential IDs matching NonSequentialIdSchema", () => {
    const a = generateNonSequentialId();
    const b = generateNonSequentialId();
    expect(a).not.toBe(b);
    expect(NonSequentialIdSchema.safeParse(a).success).toBe(true);
    expect(NonSequentialIdSchema.safeParse(b).success).toBe(true);
  });

  it("generates 19-digit non-zero-leading numeric IDs and pairs", () => {
    const num = generateNumericId64();
    expect(num).toMatch(/^[1-9]\d{18}$/);
    const pair = generatePublicProductIdPair();
    expect(pair.idA).not.toBe(pair.idB);
  });

  it("round-trips two-layer product URLs and rejects tampered/sequential slugs", () => {
    const path = buildProductPath(
      "local",
      "compass-gazelle-low-black-white",
      "7382910465128394715",
      "4920183746501928374"
    );
    expect(path).toBe(
      "/local/compass-gazelle-low-black-white-7382910465128394715-4920183746501928374"
    );

    const slugPart = path.replace("/local/", "");
    expect(parseProductPathSlug(slugPart)).toEqual({
      seoSlug: "compass-gazelle-low-black-white",
      idA: "7382910465128394715",
      idB: "4920183746501928374",
    });

    expect(parseProductPathSlug("compass-gazelle-1-2")).toBeNull();
    expect(parseProductPathSlug("compass-gazelle-7382910465128394715")).toBeNull();
    expect(parseProductPathSlug("INVALID_SLUG-7382910465128394715-4920183746501928374")).toBeNull();
  });

  it("generates unambiguous prefixed lookup codes", () => {
    expect(generateLookupCode("AUS")).toMatch(/^AUS-[2-9A-HJ-NP-Z]{6}$/);
    expect(generateLookupCode("RET", 6)).toMatch(/^RET-[2-9A-HJ-NP-Z]{6}$/);
    expect(generateLookupCode("TKT")).toMatch(/^TKT-[2-9A-HJ-NP-Z]{6}$/);
  });

  it("generates deterministic uppercase alphanumeric auto-SKU base codes", () => {
    const sku1 = generateAutoSkuBaseCode({
      brand: "New Balance",
      category: "running",
      suffix: "7K2P",
    });
    expect(sku1).toBe("AUS-NEW-RUN-7K2P");
    expect(sku1).toMatch(/^[A-Z0-9-]+$/);

    const skuRand = generateAutoSkuBaseCode({
      brand: "ASICS",
      category: "court_tennis",
    });
    expect(skuRand).toMatch(/^AUS-ASI-COU-[2-9A-HJ-NP-Z]{4}$/);
    expect(skuRand).not.toContain("_");

    const skuShort = generateAutoSkuBaseCode({ brand: "", category: "" });
    expect(skuShort).toMatch(/^AUS-GEN-SHU-[2-9A-HJ-NP-Z]{4}$/);
  });

  it("generates deterministic uppercase URL/SKU-safe attribute codes", () => {
    expect(generateAttributeCode("brand", "Ortuseight")).toBe("ORTUSEIGHT");
    expect(generateAttributeCode("category", "Trail & Running!!")).toBe("TRAIL-RUNNING");
    expect(generateAttributeCode("low_stock_threshold", "20 pairs", 20)).toBe("LOW-STOCK-20");
    expect(generateAttributeCode("brand", "123")).toBe("BRD-123");
    expect(generateAttributeCode("brand", "スニーカー")).toMatch(/^BRD-[A-Z0-9]+$/);
    expect(generateAttributeCode("fit", "Men / Wide")).toMatch(/^[A-Z0-9-]+$/);
  });

  it("builds concise customer-friendly coupon terms summary list", () => {
    const list = buildCouponTermsSummaryList({
      minBuyIdr: 500000,
      minQty: 2,
      applicableProductIds: ["prd_1", "prd_2"],
      applicableCategories: ["running"],
      firstOrderOnly: true,
      maxUsesPerCustomer: 1,
    });
    expect(list).toContain("Min. purchase Rp 500.000");
    expect(list).toContain("Min. 2 items");
    expect(list).toContain("2 selected products");
    expect(list).toContain("Categories: running");
    expect(list).toContain("First-time buyers only");
    expect(list).toContain("Max 1× per customer");
    expect(list).toContain("Not valid with Flash Sale items");
  });
});
