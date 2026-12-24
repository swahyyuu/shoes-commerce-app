import { describe, expect, it } from "vitest";
import { buildCsv, sanitizeCsvCell } from "@admin-dev/utils/csv";
import {
  getProductStockSummary,
  getStaffInitials,
} from "@admin-dev/utils/opsHelpers";

describe("v1.6.0 Wave 1 Ops frontend utilities", () => {
  it("neutralizes spreadsheet formula-injection characters in CSV exports", () => {
    expect(sanitizeCsvCell("=1+1")).toBe("'=1+1");
    expect(sanitizeCsvCell("+cmd")).toBe("'+cmd");
    expect(sanitizeCsvCell("-danger")).toBe("'-danger");
    expect(sanitizeCsvCell("@formula")).toBe("'@formula");
    expect(sanitizeCsvCell("\ttab")).toBe("'\ttab");
    expect(sanitizeCsvCell(-2500)).toBe("-2500");

    const out = buildCsv(["colA", "colB"], [["=SUM(1)", "Safe, Value"]]);
    expect(out).toBe('colA,colB\r\n\'=SUM(1),"Safe, Value"');
  });

  it("derives initials dynamically from real staff full names (never hardcoded FH)", () => {
    expect(getStaffInitials("Fajar Nugroho")).toBe("FN");
    expect(getStaffInitials("Dimas Pratama")).toBe("DP");
    expect(getStaffInitials("Rina Putri")).toBe("RP");
    expect(getStaffInitials("Budi")).toBe("BU");
    expect(getStaffInitials("")).toBe("ST");
  });

  it("classifies product stock strictly at <= 5 low-stock threshold and 0 out-of-stock", () => {
    const outOfStock = getProductStockSummary([
      { stockAvailable: 0, lowStockThreshold: 5 },
      { stockAvailable: 0, lowStockThreshold: 5 },
    ]);
    expect(outOfStock).toEqual({
      totalStock: 0,
      lowVariantCount: 2,
      status: "out",
      label: "0 pairs · Out of Stock",
      tone: "danger",
    });

    const healthy = getProductStockSummary([
      { stockAvailable: 20, lowStockThreshold: 5 },
      { stockAvailable: 22, lowStockThreshold: 5 },
    ]);
    expect(healthy).toEqual({
      totalStock: 42,
      lowVariantCount: 0,
      status: "healthy",
      label: "42 pairs · In Stock",
      tone: "success",
    });

    const low = getProductStockSummary([
      { stockAvailable: 4, lowStockThreshold: 5 },
      { stockAvailable: 12, lowStockThreshold: 5 },
    ]);
    expect(low).toEqual({
      totalStock: 16,
      lowVariantCount: 1,
      status: "low",
      label: "16 pairs · 1 size low",
      tone: "warning",
    });

    const lowTotal = getProductStockSummary([
      { stockAvailable: 2, lowStockThreshold: 5 },
      { stockAvailable: 2, lowStockThreshold: 5 },
    ]);
    expect(lowTotal.label).toBe("4 pairs · Low SKU");
  });
});
