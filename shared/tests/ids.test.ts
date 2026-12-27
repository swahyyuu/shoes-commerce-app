import { describe, expect, it } from "vitest";
import { NonSequentialIdSchema } from "../contracts/index.js";
import {
  buildProductPath,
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
});
