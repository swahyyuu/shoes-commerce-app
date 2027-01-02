import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  StorefrontSkeleton,
  pickStorefrontSkeletonVariant,
  type StorefrontSkeletonVariant,
} from "../../../src/customer/components/StorefrontSkeleton";

describe("v1.13.0 Wave 4b — Storefront route skeletons [FR-add-E6]", () => {
  it("[FR-add-E6] maps every customer route category to its dimension-matched skeleton variant", () => {
    expect(pickStorefrontSkeletonVariant("/")).toBe("home");
    expect(pickStorefrontSkeletonVariant("/catalog")).toBe("catalog");
    expect(pickStorefrontSkeletonVariant("/search")).toBe("catalog");
    expect(pickStorefrontSkeletonVariant("/promo/flash-weekend")).toBe("catalog");
    expect(pickStorefrontSkeletonVariant("/wishlist")).toBe("catalog");
    expect(pickStorefrontSkeletonVariant("/local/compass-gazelle-ab12-cd34")).toBe("pdp");
    expect(pickStorefrontSkeletonVariant("/cart")).toBe("checkout");
    expect(pickStorefrontSkeletonVariant("/checkout")).toBe("checkout");
    expect(pickStorefrontSkeletonVariant("/checkout/confirmation/ord_123")).toBe("checkout");
    expect(pickStorefrontSkeletonVariant("/orders/ord_123/confirmation")).toBe("checkout");
    expect(pickStorefrontSkeletonVariant("/pay/ord_123")).toBe("checkout");
    expect(pickStorefrontSkeletonVariant("/orders")).toBe("account");
    expect(pickStorefrontSkeletonVariant("/account/orders")).toBe("account");
    expect(pickStorefrontSkeletonVariant("/account/notifications")).toBe("account");
    expect(pickStorefrontSkeletonVariant("/settings/profile")).toBe("account");
    expect(pickStorefrontSkeletonVariant("/chat")).toBe("account");
    expect(pickStorefrontSkeletonVariant("/login")).toBe("auth");
    expect(pickStorefrontSkeletonVariant("/register")).toBe("auth");
    expect(pickStorefrontSkeletonVariant("/verify-otp")).toBe("auth");
    expect(pickStorefrontSkeletonVariant("/support")).toBe("support");
    expect(pickStorefrontSkeletonVariant("/help")).toBe("support");
    expect(pickStorefrontSkeletonVariant("/account/support")).toBe("support");
    expect(pickStorefrontSkeletonVariant("/terms")).toBe("support");
    expect(pickStorefrontSkeletonVariant("/privacy")).toBe("support");
  });

  it("[FR-add-E6] renders accessible, pulse-safe, zero-transform skeletons for all 7 storefront variants", () => {
    const variants: StorefrontSkeletonVariant[] = [
      "home",
      "catalog",
      "pdp",
      "checkout",
      "account",
      "auth",
      "support",
    ];

    for (const variant of variants) {
      const html = renderToStaticMarkup(createElement(StorefrontSkeleton, { variant }));
      expect(html, `variant=${variant} role=status`).toContain('role="status"');
      expect(html, `variant=${variant} aria-busy`).toContain('aria-busy="true"');
      expect(html, `variant=${variant} aria-label`).toMatch(/aria-label="Loading /);
      expect(html, `variant=${variant} data-skeleton-variant`).toContain(
        `data-skeleton-variant="${variant}"`
      );
      expect(html, `variant=${variant} skeleton-pulse`).toContain("skeleton-pulse");
      expect(html, `variant=${variant} reserved height`).toMatch(/min-h-/);
      expect(html, `variant=${variant} no transition-all`).not.toContain("transition-all");
      expect(html, `variant=${variant} no transition-transform`).not.toContain(
        "transition-transform"
      );
    }
  });
});
