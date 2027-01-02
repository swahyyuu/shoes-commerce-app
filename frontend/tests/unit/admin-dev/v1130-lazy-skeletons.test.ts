import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  OpsPageSkeleton,
  pickOpsSkeletonVariant,
  type OpsSkeletonVariant,
} from "../../../src/admin-dev/components/OpsPageSkeleton";

describe("v1.13.0 Wave 4b — Admin/Dev route skeletons [FR-add-E6]", () => {
  it("[FR-add-E6] maps every admin/dev route category to its dimension-matched skeleton variant", () => {
    expect(pickOpsSkeletonVariant("/admin/dashboard")).toBe("dashboard");
    expect(pickOpsSkeletonVariant("/admin/analytics")).toBe("analytics");
    expect(pickOpsSkeletonVariant("/admin/reports")).toBe("analytics");
    expect(pickOpsSkeletonVariant("/admin/orders")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/products")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/returns")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/coupons")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/couriers")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/payments")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/tickets")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/staff")).toBe("table");
    expect(pickOpsSkeletonVariant("/dev/admins")).toBe("table");
    expect(pickOpsSkeletonVariant("/dev/audit")).toBe("table");
    expect(pickOpsSkeletonVariant("/dev/customers")).toBe("table");
    expect(pickOpsSkeletonVariant("/admin/orders/ord_123")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/products/new")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/products/attributes")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/returns/ret_123")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/tickets/TKT-123")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/flash-sales/new")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/settings")).toBe("detail");
    expect(pickOpsSkeletonVariant("/dev/fees")).toBe("detail");
    expect(pickOpsSkeletonVariant("/admin/login")).toBe("auth");
    expect(pickOpsSkeletonVariant("/admin/verify")).toBe("auth");
    expect(pickOpsSkeletonVariant("/admin/totp-setup")).toBe("auth");
  });

  it("[FR-add-E6] renders accessible, pulse-safe, zero-transform skeletons for all 5 admin/dev variants", () => {
    const variants: OpsSkeletonVariant[] = [
      "dashboard",
      "analytics",
      "table",
      "detail",
      "auth",
    ];

    for (const variant of variants) {
      const html = renderToStaticMarkup(createElement(OpsPageSkeleton, { variant }));
      expect(html, `variant=${variant} role=status`).toContain('role="status"');
      expect(html, `variant=${variant} aria-busy`).toContain('aria-busy="true"');
      expect(html, `variant=${variant} aria-label`).toMatch(/aria-label="Loading /);
      expect(html, `variant=${variant} data-skeleton-variant`).toContain(
        `data-skeleton-variant="${variant}"`
      );
      expect(html, `variant=${variant} skeleton-pulse`).toContain("skeleton-pulse");
      expect(html, `variant=${variant} no transition-all`).not.toContain("transition-all");
      expect(html, `variant=${variant} no transition-transform`).not.toContain(
        "transition-transform"
      );
    }
  });
});
