import { describe, expect, it } from "vitest";
import {
  AddressSchema,
  CustomerPinSchema,
  CustomerRegisterSchema,
  FeeConfigUpdateSchema,
  PiiBreakGlassGrantSchema,
  PublicProductIdPairSchema,
} from "../contracts/index.js";

describe("shared/contracts", () => {
  it("accepts valid Customer registration and rejects unchecked T&C", () => {
    const valid = CustomerRegisterSchema.safeParse({
      fullName: "Budi Hartono",
      email: "BUDI@Example.com",
      phone: "081234567890",
      otpChannel: "whatsapp",
      acceptedTerms: true,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("budi@example.com");
    }

    const unchecked = CustomerRegisterSchema.safeParse({
      fullName: "Budi Hartono",
      email: "budi@example.com",
      phone: "+6281234567890",
      otpChannel: "email",
      acceptedTerms: false,
    });
    expect(unchecked.success).toBe(false);
  });

  it("rejects trivial 6-digit PINs and accepts non-trivial PINs", () => {
    expect(CustomerPinSchema.safeParse("000000").success).toBe(false);
    expect(CustomerPinSchema.safeParse("123456").success).toBe(false);
    expect(CustomerPinSchema.safeParse("654321").success).toBe(false);
    expect(CustomerPinSchema.safeParse("12345").success).toBe(false);
    expect(CustomerPinSchema.safeParse("482917").success).toBe(true);
  });

  it("validates Indonesian address coordinate bounds", () => {
    const base = {
      label: "Home",
      recipientName: "Budi Hartono",
      recipientPhone: "+6281234564821",
      province: "DKI Jakarta",
      city: "Jakarta Selatan",
      district: "Kebayoran Baru",
      postalCode: "12110",
      streetAddress: "Jl. Senopati No. 12",
      latitude: -6.2297,
      longitude: 106.809,
    };
    expect(AddressSchema.safeParse(base).success).toBe(true);
    expect(AddressSchema.safeParse({ ...base, latitude: 35.67 }).success).toBe(false);
    expect(AddressSchema.safeParse({ ...base, longitude: 150.0 }).success).toBe(false);
    expect(AddressSchema.safeParse({ ...base, postalCode: "123" }).success).toBe(false);
  });

  it("enforces exact literal confirmation tokens for Break-Glass PII and Fee updates", () => {
    expect(
      PiiBreakGlassGrantSchema.safeParse({
        grantId: "grt_K9mP2xLqR7vN4wTz",
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "wrong-token",
        totpCode: "123456",
      }).success
    ).toBe(false);

    expect(
      PiiBreakGlassGrantSchema.safeParse({
        grantId: "grt_K9mP2xLqR7vN4wTz",
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "GRANT-PII-ACCESS",
        totpCode: "491208",
      }).success
    ).toBe(true);

    expect(
      FeeConfigUpdateSchema.safeParse({
        taxEnabled: true,
        taxRatePercent: 11,
        taxMode: "exclusive",
        serviceChargeEnabled: true,
        serviceChargeType: "flat_idr",
        serviceChargeValue: 2500,
        serviceChargeLabel: "Service Charge",
        serviceChargeTaxable: false,
        changeReason: "Annual policy alignment",
        typedConfirmationToken: "CONFIRM-FEES",
      }).success
    ).toBe(true);
  });

  it("enforces 18-20 digit non-sequential product ID pairs", () => {
    expect(
      PublicProductIdPairSchema.safeParse({
        idA: "7382910465128394715",
        idB: "4920183746501928374",
      }).success
    ).toBe(true);
    expect(
      PublicProductIdPairSchema.safeParse({ idA: "1", idB: "2" }).success
    ).toBe(false);
  });
});
