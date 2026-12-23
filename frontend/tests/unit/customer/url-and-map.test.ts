import { describe, expect, it } from "vitest";
import { SEED_PRODUCTS } from "@aus/shared/fixtures/catalog";
import {
  isWithinIndonesiaBounds,
  resolveProductByRouteParams,
  validateIndonesiaAddress,
} from "@customer/data/catalogHelpers";
import {
  checkDeletionEligibility,
  completeRegisterMock,
  isReturnWindowEligible,
  loginPasswordMock,
  loginWithPinMock,
  registerCustomerMock,
  submitCheckoutMock,
  validatePasswordRules,
} from "@customer/services/customerApi";
import {
  CUSTOMER_ORDERS,
  INITIAL_SAVED_ADDRESSES,
} from "@customer/data/mockData";
import { SEED_COURIERS } from "@aus/shared/fixtures/commerce";

describe("two-layer URL tampering & Indonesia map bounds validation", () => {
  it("resolves exact product URL and returns null (404) on +1 tampered IDs or sequential IDs", () => {
    const p = SEED_PRODUCTS[0]!;
    const validSlug = `${p.seoSlug}-${p.publicIds.idA}-${p.publicIds.idB}`;
    expect(
      resolveProductByRouteParams(p.brandOrigin, validSlug, SEED_PRODUCTS)?.id
    ).toBe(p.id);

    const bumpedB = (BigInt(p.publicIds.idB) + 1n).toString();
    const tamperedB = `${p.seoSlug}-${p.publicIds.idA}-${bumpedB}`;
    expect(
      resolveProductByRouteParams(p.brandOrigin, tamperedB, SEED_PRODUCTS)
    ).toBeNull();

    const bumpedA = (BigInt(p.publicIds.idA) + 1n).toString();
    const tamperedA = `${p.seoSlug}-${bumpedA}-${p.publicIds.idB}`;
    expect(
      resolveProductByRouteParams(p.brandOrigin, tamperedA, SEED_PRODUCTS)
    ).toBeNull();

    expect(
      resolveProductByRouteParams("local", `${p.seoSlug}-1-2`, SEED_PRODUCTS)
    ).toBeNull();
    const wrongOrigin = p.brandOrigin === "local" ? "imported" : "local";
    expect(
      resolveProductByRouteParams(wrongOrigin, validSlug, SEED_PRODUCTS)
    ).toBeNull();
  });

  it("enforces Indonesia latitude [-11.0, 6.5] and longitude [95.0, 141.5] bounds", () => {
    expect(isWithinIndonesiaBounds(-6.2297, 106.8091)).toBe(true);
    expect(isWithinIndonesiaBounds(-11.0, 95.0)).toBe(true);
    expect(isWithinIndonesiaBounds(6.5, 141.5)).toBe(true);
    expect(isWithinIndonesiaBounds(35.6762, 139.6503)).toBe(false);
    expect(isWithinIndonesiaBounds(-6.2, 142.0)).toBe(false);

    const base = {
      label: "Home",
      recipientName: "Budi Hartono",
      recipientPhone: "+6281234564821",
      province: "DKI Jakarta",
      city: "Jakarta Selatan",
      district: "Kebayoran Baru",
      postalCode: "12190",
      streetAddress: "Jl. Senopati No. 48",
      latitude: -6.2297,
      longitude: 106.8091,
      isDefault: true,
    };
    expect(validateIndonesiaAddress(base).success).toBe(true);
    expect(validateIndonesiaAddress({ ...base, latitude: -12.1 }).success).toBe(false);
    expect(validateIndonesiaAddress({ ...base, longitude: 94.5 }).success).toBe(false);
  });

  it("enforces registration T&C, email-only OTP, password rules, 5-attempt PIN lockout, 30-day dormant challenge, 7-day return & deletion guard", () => {
    expect(
      registerCustomerMock({
        fullName: "Budi Hartono",
        email: "budi@example.com",
        otpChannel: "email",
        acceptedTerms: false,
      }).ok
    ).toBe(false);

    expect(validatePasswordRules("weak").allValid).toBe(false);
    expect(validatePasswordRules("StrongPass1").allValid).toBe(true);
    expect(
      completeRegisterMock({
        fullName: "Dina Wijaya",
        password: "StrongPass1",
        confirmPassword: "WrongConfirm1",
        acceptedTerms: true,
      }).ok
    ).toBe(false);
    expect(loginPasswordMock("budi@aus.local", "").ok).toBe(false);
    expect(loginPasswordMock("budi@aus.local", "CustLocal!Pass2026").ok).toBe(true);

    const lockRes = loginWithPinMock({
      email: "budi@aus.local",
      pin: "999999",
      failedAttempts: 4,
      lockedUntilMs: null,
      nowMs: 1_000_000,
    });
    expect(lockRes.status).toBe(423);

    const dormantRes = loginWithPinMock({
      email: "sari@aus.local",
      pin: "482917",
      failedAttempts: 0,
      lockedUntilMs: null,
    });
    expect(dormantRes.status).toBe(202);

    const deliveredMs = Date.parse("2026-12-16T08:45:00.000Z");
    expect(
      isReturnWindowEligible("2026-12-16T08:45:00.000Z", deliveredMs + 6 * 86400_000)
    ).toBe(true);
    expect(
      isReturnWindowEligible("2026-12-16T08:45:00.000Z", deliveredMs + 8 * 86400_000)
    ).toBe(false);

    expect(checkDeletionEligibility(CUSTOMER_ORDERS, []).eligible).toBe(false);
    expect(
      checkDeletionEligibility(
        CUSTOMER_ORDERS.filter((o) => o.status === "delivered"),
        []
      ).eligible
    ).toBe(true);
  });

  it("persists dragged Leaflet pinCoords into order snapshot and rejects out-of-bounds pins", () => {
    const p = SEED_PRODUCTS[0]!;
    const v = p.variants[0]!;
    const addr = INITIAL_SAVED_ADDRESSES[0]!;
    const tierId = SEED_COURIERS[0]!.serviceTiers[0]!.id;

    const moved = submitCheckoutMock({
      addressId: addr.id,
      courierServiceId: tierId,
      paymentChannel: "gopay",
      cart: [{ productId: p.id, variantId: v.id, qty: 1, note: "" }],
      savedAddresses: INITIAL_SAVED_ADDRESSES,
      pinCoords: { lat: -6.2415, lng: 106.8214 },
    });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.order.shippingCoordinates).toEqual({
        lat: -6.2415,
        lng: 106.8214,
      });
    }

    const outOfBounds = submitCheckoutMock({
      addressId: addr.id,
      courierServiceId: tierId,
      paymentChannel: "gopay",
      cart: [{ productId: p.id, variantId: v.id, qty: 1, note: "" }],
      savedAddresses: INITIAL_SAVED_ADDRESSES,
      pinCoords: { lat: 35.67, lng: 139.65 },
    });
    expect(outOfBounds.ok).toBe(false);
    if (!outOfBounds.ok) {
      expect(outOfBounds.status).toBe(422);
    }
  });
});
