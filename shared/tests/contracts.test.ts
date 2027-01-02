import { describe, expect, it } from "vitest";
import {
  AddressSchema,
  CustomerNotificationCategorySchema,
  CustomerNotificationListQuerySchema,
  CustomerNotificationReadAllSchema,
  CustomerNotificationReadPatchSchema,
  CustomerPinSchema,
  CustomerPinSetupConfirmSchema,
  CustomerRegisterCompleteSchema,
  CustomerRegisterRequestOtpSchema,
  CustomerRegisterSchema,
  FeeConfigUpdateSchema,
  formatUnreadBadgeCount,
  isSafeInternalDeepLink,
  OtpChannelSchema,
  PiiBreakGlassGrantSchema,
  PublicProductIdPairSchema,
  sanitizeInternalDeepLink,
} from "../contracts/index.js";

describe("shared/contracts", () => {
  it("enforces email-only OTP and rejects SMS/WhatsApp channels", () => {
    expect(OtpChannelSchema.safeParse("email").success).toBe(true);
    expect(OtpChannelSchema.safeParse("sms").success).toBe(false);
    expect(OtpChannelSchema.safeParse("whatsapp").success).toBe(false);

    const valid = CustomerRegisterSchema.safeParse({
      fullName: "Budi Hartono",
      email: "BUDI@Example.com",
      otpChannel: "email",
      acceptedTerms: true,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("budi@example.com");
    }

    const rejectedWa = CustomerRegisterSchema.safeParse({
      fullName: "Budi Hartono",
      email: "budi@example.com",
      otpChannel: "whatsapp",
      acceptedTerms: true,
    });
    expect(rejectedWa.success).toBe(false);

    const unchecked = CustomerRegisterSchema.safeParse({
      fullName: "Budi Hartono",
      email: "budi@example.com",
      otpChannel: "email",
      acceptedTerms: false,
    });
    expect(unchecked.success).toBe(false);
  });

  it("validates 3-step email registration & password/PIN confirmation rules", () => {
    expect(CustomerRegisterRequestOtpSchema.safeParse({ email: "USER@Example.com" }).success).toBe(true);
    expect(CustomerRegisterRequestOtpSchema.safeParse({ email: "not-an-email" }).success).toBe(false);

    expect(
      CustomerRegisterCompleteSchema.safeParse({
        registrationToken: "a".repeat(24),
        fullName: "Dina Wijaya",
        password: "StrongPassword1",
        confirmPassword: "StrongPassword1",
        acceptedTerms: true,
      }).success
    ).toBe(true);

    expect(
      CustomerRegisterCompleteSchema.safeParse({
        registrationToken: "a".repeat(24),
        fullName: "Dina Wijaya",
        password: "weak",
        confirmPassword: "weak",
        acceptedTerms: true,
      }).success
    ).toBe(false);

    expect(
      CustomerRegisterCompleteSchema.safeParse({
        registrationToken: "a".repeat(24),
        fullName: "Dina Wijaya",
        password: "StrongPassword1",
        confirmPassword: "MismatchPassword2",
        acceptedTerms: true,
      }).success
    ).toBe(false);

    expect(CustomerPinSetupConfirmSchema.safeParse({ pin: "482917", confirmPin: "482917" }).success).toBe(true);
    expect(CustomerPinSetupConfirmSchema.safeParse({ pin: "123456", confirmPin: "123456" }).success).toBe(false);
    expect(CustomerPinSetupConfirmSchema.safeParse({ pin: "482917", confirmPin: "482918" }).success).toBe(false);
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

  it("[FR-add-C12] validates customer notification categories, query pagination/clamping, safe deep-links, and 99+ badge cap", () => {
    expect(CustomerNotificationCategorySchema.safeParse("orders_shipping").success).toBe(true);
    expect(CustomerNotificationCategorySchema.safeParse("returns_refunds").success).toBe(true);
    expect(CustomerNotificationCategorySchema.safeParse("support_chat").success).toBe(true);
    expect(CustomerNotificationCategorySchema.safeParse("account_security").success).toBe(true);
    expect(CustomerNotificationCategorySchema.safeParse("marketing_spam").success).toBe(false);

    const parsed = CustomerNotificationListQuerySchema.safeParse({
      category: "orders_shipping,support_chat",
      page: "2",
      limit: "120",
      unreadOnly: "true",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.categories).toEqual(["orders_shipping", "support_chat"]);
      expect(parsed.data.page).toBe(2);
      expect(parsed.data.limit).toBe(50);
      expect(parsed.data.unreadOnly).toBe(true);
    }

    const lowLimit = CustomerNotificationListQuerySchema.safeParse({ limit: "0" });
    expect(lowLimit.success).toBe(true);
    if (lowLimit.success) expect(lowLimit.data.limit).toBe(1);

    expect(
      CustomerNotificationListQuerySchema.safeParse({ category: "orders_shipping,bogus" }).success
    ).toBe(false);
    expect(CustomerNotificationListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(CustomerNotificationListQuerySchema.safeParse({ page: "-3" }).success).toBe(false);
    expect(CustomerNotificationListQuerySchema.safeParse({ page: "abc" }).success).toBe(false);

    expect(CustomerNotificationReadPatchSchema.safeParse({ isRead: true }).success).toBe(true);
    expect(CustomerNotificationReadPatchSchema.safeParse({ isRead: false }).success).toBe(true);
    expect(CustomerNotificationReadAllSchema.safeParse({ category: "account_security" }).success).toBe(true);
    expect(CustomerNotificationReadAllSchema.safeParse({ category: "invalid" }).success).toBe(false);

    // Safe internal customer deep-link allowlist (no open redirect, no cross-app admin links)
    expect(isSafeInternalDeepLink("/account/orders/DMO-W10S1D")).toBe(true);
    expect(isSafeInternalDeepLink("/orders/ord_tkn_K8mP2xLqR7vN4wTz")).toBe(true);
    expect(isSafeInternalDeepLink("/chat")).toBe(true);
    expect(isSafeInternalDeepLink("/account/support/tickets/TKT-123456")).toBe(true);
    expect(isSafeInternalDeepLink("/settings/privacy")).toBe(true);
    expect(isSafeInternalDeepLink("/account/notifications?page=2")).toBe(true);
    expect(isSafeInternalDeepLink("https://evil.example/phish")).toBe(false);
    expect(isSafeInternalDeepLink("//evil.example/phish")).toBe(false);
    expect(isSafeInternalDeepLink("/\\evil.example")).toBe(false);
    expect(isSafeInternalDeepLink("javascript:alert(1)")).toBe(false);
    expect(isSafeInternalDeepLink("/admin/orders")).toBe(false);
    expect(isSafeInternalDeepLink("/dev/customers")).toBe(false);
    expect(sanitizeInternalDeepLink("https://evil.example")).toBeNull();
    expect(sanitizeInternalDeepLink("/chat")).toBe("/chat");

    // Unread badge cap at 99+
    expect(formatUnreadBadgeCount(0)).toBeNull();
    expect(formatUnreadBadgeCount(-5)).toBeNull();
    expect(formatUnreadBadgeCount(1)).toBe("1");
    expect(formatUnreadBadgeCount(99)).toBe("99");
    expect(formatUnreadBadgeCount(100)).toBe("99+");
    expect(formatUnreadBadgeCount(999)).toBe("99+");
  });
});
