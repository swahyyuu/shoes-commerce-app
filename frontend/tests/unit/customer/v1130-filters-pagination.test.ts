import { describe, expect, it } from "vitest";
import { SEED_PRODUCTS } from "../../../src/customer/data/mockData";
import {
  computeCatalogFacets,
  filterCatalogProducts,
} from "../../../src/customer/data/catalogHelpers";
import {
  INITIAL_MOCK_SUPPORT_TICKETS,
  SUPPORT_TICKETS_PAGE_SIZE,
  clampPageNumber,
  filterAndPaginateTickets,
} from "../../../src/customer/data/supportMeta";
import type { LiveSupportTicket } from "../../../src/customer/services/liveClient";

function buildFixtureTickets(count: number): LiveSupportTicket[] {
  const base = INITIAL_MOCK_SUPPORT_TICKETS[0]!;
  const categories = [
    "size_exchange",
    "product_defect",
    "shipping_delivery",
    "sizing",
    "payments_coupons",
  ];
  const statuses: Array<"open" | "in_progress" | "resolved"> = [
    "open",
    "in_progress",
    "resolved",
  ];
  return Array.from({ length: count }, (_, idx) => {
    const status = statuses[idx % statuses.length]!;
    const category = categories[idx % categories.length]!;
    return {
      ...base,
      id: `tkt_unit_${idx + 1}`,
      ticketCode: `TKT-U${String(idx + 1).padStart(5, "0")}`,
      category,
      subject: `Fixture ticket #${idx + 1} (${category})`,
      status: status === "resolved" ? "closed" : status,
      customerStatus: status,
      isFinalized: status === "resolved",
      repliesAllowed: status !== "resolved",
      createdAt: new Date(Date.UTC(2026, 11, 1 + idx, 8, 0, 0)).toISOString(),
    };
  });
}

describe("v1.13.0 Wave 4a — Catalog multi-select filters, faceted counts, and Support pagination", () => {
  it("[FR-add-C3] filters catalog across multi-select CSV/array origins, fits, categories, brands, and EU sizes", () => {
    const localAndImported = filterCatalogProducts(SEED_PRODUCTS, {
      origin: "local,imported",
      gender: "men,unisex",
      sizeEu: "41,42",
    });
    expect(localAndImported.validationErrors).toEqual([]);
    expect(localAndImported.items.length).toBeGreaterThan(0);
    for (const p of localAndImported.items) {
      expect(["local", "imported"]).toContain(p.brandOrigin);
      expect(["men", "unisex"]).toContain(p.gender);
      expect(p.variants.some((v) => v.sizeEu === 41 || v.sizeEu === 42)).toBe(true);
    }

    const multiBrand = filterCatalogProducts(SEED_PRODUCTS, {
      brand: "Nike,Compass",
    });
    expect(multiBrand.validationErrors).toEqual([]);
    expect(multiBrand.items.length).toBeGreaterThan(0);
    expect(multiBrand.items.every((p) => p.brand === "Nike" || p.brand === "Compass")).toBe(true);

    const invalidOrigin = filterCatalogProducts(SEED_PRODUCTS, {
      origin: "local,martian",
    });
    expect(invalidOrigin.validationErrors.length).toBeGreaterThan(0);
  });

  it("[FR-add-C3] computes disjunctive faceted counts reflecting inventory and active sibling filters", () => {
    const active = SEED_PRODUCTS.filter((p) => !p.archivedAt);
    const baseFacets = computeCatalogFacets(active, {});
    expect((baseFacets.origin.local ?? 0) + (baseFacets.origin.imported ?? 0)).toBe(active.length);

    // Selecting origin=local keeps imported count accurate (disjunctive) while narrowing brand counts
    const localScoped = computeCatalogFacets(active, { origin: "local" });
    expect(localScoped.origin.imported).toBe(baseFacets.origin.imported);
    const localBrandsTotal = Object.values(localScoped.brand).reduce((a, b) => a + b, 0);
    expect(localBrandsTotal).toBe(baseFacets.origin.local);
  });

  it("[FR-add-C15] filters support tickets by multi-select categories and statuses with accurate counts", () => {
    const fixtures = buildFixtureTickets(15);
    const res = filterAndPaginateTickets(fixtures, {
      categories: ["size_exchange", "product_defect"],
      statuses: ["open", "in_progress"],
      page: 1,
    });
    expect(res.items.length).toBeGreaterThan(0);
    for (const t of res.items) {
      expect(["size_exchange", "product_defect"]).toContain(t.category);
      expect(["open", "in_progress"]).toContain(t.customerStatus);
    }
    expect(res.counts.byCategory.size_exchange).toBeGreaterThan(0);
    expect(res.counts.byStatus.open).toBeGreaterThan(0);
  });

  it("[FR-add-C11] paginates support tickets at exactly 10/page and clamps invalid, <1, and >maxPage safely", () => {
    expect(SUPPORT_TICKETS_PAGE_SIZE).toBe(10);
    expect(clampPageNumber("abc", 3)).toBe(1);
    expect(clampPageNumber(0, 3)).toBe(1);
    expect(clampPageNumber(-5, 3)).toBe(1);
    expect(clampPageNumber(99, 3)).toBe(3);
    expect(clampPageNumber("2", 3)).toBe(2);

    const fixtures = buildFixtureTickets(14);
    const p1 = filterAndPaginateTickets(fixtures, { page: 1 });
    expect(p1.items.length).toBe(10);
    expect(p1.pagination).toEqual({ page: 1, pageSize: 10, total: 14, totalPages: 2 });

    const p2 = filterAndPaginateTickets(fixtures, { page: 2 });
    expect(p2.items.length).toBe(4);
    expect(p2.pagination).toEqual({ page: 2, pageSize: 10, total: 14, totalPages: 2 });

    const clampedHigh = filterAndPaginateTickets(fixtures, { page: 999 });
    expect(clampedHigh.pagination.page).toBe(2);
    expect(clampedHigh.items.length).toBe(4);

    const clampedLow = filterAndPaginateTickets(fixtures, { page: 0 });
    expect(clampedLow.pagination.page).toBe(1);
    expect(clampedLow.items.length).toBe(10);
  });
});
