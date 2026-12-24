import { describe, expect, it } from "vitest";
import { buildCsv, sanitizeCsvCell } from "../../../src/admin-dev/csv.js";

describe("Ops CSV formula-injection neutralization (v1.6.0 Wave 1)", () => {
  it("prefixes formula-leading strings with single quote", () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell("-10+20")).toBe("'-10+20");
    expect(sanitizeCsvCell("@HYPERLINK(\"https://evil.test\")")).toBe(
      "\"'@HYPERLINK(\"\"https://evil.test\"\")\""
    );
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell("\r=1+1")).toBe("\"\r=1+1\"".replace("\r", "'\r"));
  });

  it("keeps numeric values unprefixed and RFC-4180 escapes commas, quotes, and newlines", () => {
    expect(sanitizeCsvCell(-5000)).toBe("-5000");
    expect(sanitizeCsvCell(438000)).toBe("438000");
    expect(sanitizeCsvCell(null)).toBe("");
    expect(sanitizeCsvCell('Nike "AF1", Low')).toBe('"Nike ""AF1"", Low"');
  });

  it("builds multi-line CSV documents with neutralized header and rows", () => {
    const csv = buildCsv(
      ["sku", "name", "priceIdr"],
      [
        ["SKU-1", "=EVIL()", 100000],
        ["SKU-2", "Compass, Low", 438000],
      ]
    );
    expect(csv).toBe(
      'sku,name,priceIdr\r\nSKU-1,\'=EVIL(),100000\r\nSKU-2,"Compass, Low",438000'
    );
  });
});
