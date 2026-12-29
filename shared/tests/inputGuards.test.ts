import { describe, expect, it } from "vitest";
import {
  ALPHA_NAME_REGEX,
  NUMERIC_ONLY_REGEX,
  alphaOnlyNameSchema,
  numericOnlyStringSchema,
  positiveIntStringSchema,
  sanitizeAlphaInput,
  sanitizeDecimalInput,
  sanitizeNumericInput,
} from "../utils/index.js";

describe("shared/utils/inputGuards", () => {
  it("strips non-ASCII digits from numeric-only inputs", () => {
    expect(sanitizeNumericInput("abc123def!45")).toBe("12345");
    expect(sanitizeNumericInput("Rp 438.000")).toBe("438000");
    expect(sanitizeNumericInput("+62 812-3456-7890")).toBe("6281234567890");
    expect(sanitizeNumericInput("no-digits-here")).toBe("");
    expect(NUMERIC_ONLY_REGEX.test("08123456789")).toBe(true);
    expect(NUMERIC_ONLY_REGEX.test("0812abc")).toBe(false);
  });

  it("allows digits and at most one decimal point with precision cap in decimal inputs", () => {
    expect(sanitizeDecimalInput("11.5abc", 2)).toBe("11.5");
    expect(sanitizeDecimalInput("12.3456", 2)).toBe("12.34");
    expect(sanitizeDecimalInput("1..2.3", 2)).toBe("1.23");
    expect(sanitizeDecimalInput("abc", 2)).toBe("");
  });

  it("strips digits and disallowed symbols from alpha-only name inputs while keeping punctuation", () => {
    expect(sanitizeAlphaInput("Rina Putri 123!")).toBe("Rina Putri ");
    expect(sanitizeAlphaInput("D'Angelo-Cruz Jr.")).toBe("D'Angelo-Cruz Jr.");
    expect(sanitizeAlphaInput("DKI Jakarta 40115")).toBe("DKI Jakarta ");
    expect(sanitizeAlphaInput("Jürgen Müller")).toBe("Jürgen Müller");
    expect(ALPHA_NAME_REGEX.test("Budi Hartono")).toBe(true);
    expect(ALPHA_NAME_REGEX.test("Budi 2")).toBe(false);
    expect(ALPHA_NAME_REGEX.test("O'Connor-Smith Jr.")).toBe(true);
    expect(ALPHA_NAME_REGEX.test("Name@domain")).toBe(false);
  });

  it("validates matching Zod schemas for numeric and alpha fields", () => {
    expect(numericOnlyStringSchema("Phone").safeParse("081234567890").success).toBe(true);
    expect(numericOnlyStringSchema("Phone").safeParse("0812abc").success).toBe(false);
    expect(positiveIntStringSchema("Price").safeParse("438000").success).toBe(true);
    expect(positiveIntStringSchema("Price").safeParse("0").success).toBe(false);
    expect(positiveIntStringSchema("Price").safeParse("12a").success).toBe(false);
    expect(alphaOnlyNameSchema("Recipient name").safeParse("Sari Kusuma").success).toBe(true);
    expect(alphaOnlyNameSchema("Recipient name").safeParse("Sari 99").success).toBe(false);
  });
});
