import { describe, expect, it } from "vitest";
import { SEED_PRODUCTS } from "@aus/shared/fixtures/catalog";
import { SEED_COUPONS, SEED_FEE_CONFIG } from "@aus/shared/fixtures/commerce";
import {
  clampCartQty,
  computeCheckoutPricing,
  validateCoupon,
  type CartItem,
} from "@customer/data/pricing";

const NOW = "2026-12-20T12:00:00.000Z";
const LOCAL_SHOE = SEED_PRODUCTS.find((p) => p.brandOrigin === "local")!;
const IMPORTED_SHOE = SEED_PRODUCTS.find((p) => p.brandOrigin === "imported")!;

describe("pricing & single non-stackable coupon engine", () => {
  it("computes locked 8-step integer IDR pricing with exclusive tax and flat service charge", () => {
    const items: CartItem[] = [
      {
        productId: IMPORTED_SHOE.id,
        variantId: IMPORTED_SHOE.variants[0]!.id,
        qty: 1,
        note: "",
      },
    ];
    const unitPrice =
      IMPORTED_SHOE.variants[0]!.salePriceIdr ??
      IMPORTED_SHOE.variants[0]!.priceIdr;
    const expectedDiscount = Math.min(Math.round((unitPrice * 10) / 100), 150000);
    const expectedNet = unitPrice - expectedDiscount;
    const expectedTax = Math.round((expectedNet * 11) / 100);
    const expectedTotal = expectedNet + 15000 + 2500 + expectedTax;

    const result = computeCheckoutPricing(
      items,
      15000,
      "ALPHA10",
      SEED_PRODUCTS,
      SEED_COUPONS,
      SEED_FEE_CONFIG,
      NOW
    );

    expect(result.subtotal).toBe(unitPrice);
    expect(result.discount).toBe(expectedDiscount);
    expect(result.net).toBe(expectedNet);
    expect(result.shippingFee).toBe(15000);
    expect(result.serviceCharge).toBe(2500);
    expect(result.tax).toBe(expectedTax);
    expect(result.total).toBe(expectedTotal);
    expect(result.appliedCoupon).toBe("ALPHA10");
    expect(Number.isInteger(result.total)).toBe(true);
  });

  it("supports percentage service charge, taxable service charge, and inclusive tax", () => {
    const items: CartItem[] = [
      {
        productId: LOCAL_SHOE.id,
        variantId: LOCAL_SHOE.variants[0]!.id,
        qty: 1,
        note: "",
      },
    ];
    const result = computeCheckoutPricing(
      items,
      15000,
      null,
      SEED_PRODUCTS,
      SEED_COUPONS,
      {
        taxEnabled: true,
        taxRatePercent: 11,
        taxMode: "inclusive",
        serviceChargeEnabled: true,
        serviceChargeType: "percentage",
        serviceChargeValue: 2,
        serviceChargeLabel: "Platform Fee",
        serviceChargeTaxable: true,
      },
      NOW
    );
    const unit =
      LOCAL_SHOE.variants[0]!.salePriceIdr ?? LOCAL_SHOE.variants[0]!.priceIdr;
    const svc = Math.round((unit * 2) / 100);
    expect(result.serviceCharge).toBe(svc);
    expect(result.total).toBe(unit + 15000 + svc);
  });

  it("rejects coupons below minimum order or outside brand origin scope", () => {
    const cheapLocal: CartItem[] = [
      {
        productId: LOCAL_SHOE.id,
        variantId: LOCAL_SHOE.variants[0]!.id,
        qty: 1,
        note: "",
      },
    ];
    const highMinCoupon = {
      ...SEED_COUPONS.find((c) => c.code === "ALPHA10")!,
      minOrderIdr: 5000000,
    };
    const belowMin = validateCoupon(
      "ALPHA10",
      cheapLocal,
      SEED_PRODUCTS,
      [highMinCoupon],
      NOW
    );
    expect(belowMin.valid).toBe(false);
    expect(belowMin.error).toContain("Rp 5.000.000");

    const importedOnly: CartItem[] = [
      {
        productId: IMPORTED_SHOE.id,
        variantId: IMPORTED_SHOE.variants[0]!.id,
        qty: 1,
        note: "",
      },
    ];
    const wrongOrigin = validateCoupon(
      "LOCAL50K",
      importedOnly,
      SEED_PRODUCTS,
      SEED_COUPONS,
      NOW
    );
    expect(wrongOrigin.valid).toBe(false);
    expect(wrongOrigin.error).toContain("local brand");
  });

  it("clamps cart item quantities to min(10, stockAvailable)", () => {
    expect(clampCartQty(0, 20)).toBe(1);
    expect(clampCartQty(15, 20)).toBe(10);
    expect(clampCartQty(8, 4)).toBe(4);
    expect(clampCartQty(3, 0)).toBe(0);
  });
});
