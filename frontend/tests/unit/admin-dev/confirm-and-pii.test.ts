import { describe, expect, it } from "vitest";
import { isTypedTokenMatch } from "@admin-dev/components/TypedConfirmCrudModal";
import { isPiiStepValid } from "@admin-dev/components/PiiBreakGlassModal";
import { filterVisiblePiiCustomers } from "@admin-dev/pages/GovernancePages";
import {
  INITIAL_OPS_STAFF,
  OPS_CUSTOMER_PII_DETAILS,
  OPS_ORDERS,
  OPS_RETURNS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
} from "@admin-dev/data/mockData";
import {
  attemptCustomerPiiMutationMock,
  decideReturnRequestMock,
  grantPiiBreakGlassMock,
  saveCouponMock,
  saveCourierMock,
  transitionOrderStatusMock,
  updateFeeConfigMock,
  verifyTypedConfirmation,
} from "@admin-dev/services/opsApi";

describe("TypedConfirmCrudModal exact-token gating & 3-step PII Break-Glass", () => {
  const manager = INITIAL_OPS_STAFF.find((s) => s.role === "admin_manager")!;
  const dev = INITIAL_OPS_STAFF.find((s) => s.role === "developer")!;

  it("blocks mismatched or wrong-case tokens across every privileged CRUD mutation", () => {
    expect(isTypedTokenMatch("CONFIRM-FEES", "CONFIRM-FEES")).toBe(true);
    expect(isTypedTokenMatch("confirm-fees", "CONFIRM-FEES")).toBe(false);
    expect(isTypedTokenMatch("", "CONFIRM-FEES")).toBe(false);
    expect(verifyTypedConfirmation("wrong", "ALPHA10").ok).toBe(false);

    const badFee = updateFeeConfigMock({
      actor: dev,
      nextConfig: { ...SEED_FEE_CONFIG, serviceChargeValue: 3000 },
      previousConfig: SEED_FEE_CONFIG,
      changeReason: "Testing mismatch",
      typedConfirmationToken: "confirm-fees",
    });
    expect(badFee.ok).toBe(false);
    if (!badFee.ok) expect(badFee.status).toBe(422);

    const goodFee = updateFeeConfigMock({
      actor: dev,
      nextConfig: { ...SEED_FEE_CONFIG, serviceChargeValue: 3000 },
      previousConfig: SEED_FEE_CONFIG,
      changeReason: "Scheduled Q1 adjustment",
      typedConfirmationToken: "CONFIRM-FEES",
    });
    expect(goodFee.ok).toBe(true);

    const paidOrder = OPS_ORDERS.find((o) => o.status === "paid")!;
    expect(
      transitionOrderStatusMock({
        order: paidOrder,
        targetStatus: "packing",
        typedConfirmationToken: "WRONG-CODE",
        actor: manager,
      }).ok
    ).toBe(false);
    expect(
      transitionOrderStatusMock({
        order: paidOrder,
        targetStatus: "packing",
        typedConfirmationToken: paidOrder.lookupCode,
        actor: manager,
      }).ok
    ).toBe(true);

    expect(
      saveCouponMock({
        coupon: SEED_COUPONS[0]!,
        typedConfirmationToken: "alpha10",
        actor: manager,
      }).ok
    ).toBe(false);
    expect(
      saveCourierMock({
        courier: SEED_COURIERS[0]!,
        typedConfirmationToken: "jne",
        actor: manager,
      }).ok
    ).toBe(false);
    expect(
      decideReturnRequestMock({
        request: OPS_RETURNS[0]!,
        nextStatus: "approved",
        typedConfirmationToken: "WRONG-RET",
        actor: manager,
      }).ok
    ).toBe(false);
  });

  it("enforces 3-step Developer PII Break-Glass (Scope + GRANT-PII-ACCESS + 6-digit TOTP) and HTTP 405 read-only vault", () => {
    expect(isPiiStepValid(2, "grant-pii-access", "")).toBe(false);
    expect(isPiiStepValid(2, "GRANT-PII-ACCESS", "")).toBe(true);
    expect(isPiiStepValid(3, "GRANT-PII-ACCESS", "12345")).toBe(false);
    expect(isPiiStepValid(3, "GRANT-PII-ACCESS", "482917")).toBe(true);

    // Non-developer blocked 403 even with valid token & TOTP
    const nonDev = grantPiiBreakGlassMock({
      actor: manager,
      grantId: "pgr_K8mP2xLqR7vN4wTz",
      scope: "single_customer",
      durationMinutes: 60,
      typedConfirmationToken: "GRANT-PII-ACCESS",
      totpCode: "482917",
    });
    expect(nonDev.ok).toBe(false);
    if (!nonDev.ok) expect(nonDev.status).toBe(403);

    // Wrong token or non-6-digit TOTP rejected 422
    expect(
      grantPiiBreakGlassMock({
        actor: dev,
        grantId: "pgr_K8mP2xLqR7vN4wTz",
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "WRONG",
        totpCode: "482917",
      }).ok
    ).toBe(false);

    expect(
      grantPiiBreakGlassMock({
        actor: dev,
        grantId: "pgr_K8mP2xLqR7vN4wTz",
        scope: "single_customer",
        durationMinutes: 60,
        typedConfirmationToken: "GRANT-PII-ACCESS",
        totpCode: "12ab",
      }).ok
    ).toBe(false);

    const granted = grantPiiBreakGlassMock({
      actor: dev,
      grantId: "pgr_K8mP2xLqR7vN4wTz",
      scope: "full_directory",
      durationMinutes: 240,
      typedConfirmationToken: "GRANT-PII-ACCESS",
      totpCode: "654321",
    });
    expect(granted.ok).toBe(true);
    if (granted.ok) {
      expect(granted.grant.scope).toBe("full_directory");
      expect(granted.audit.action).toBe("PII_ACCESS_GRANTED");
    }

    expect(attemptCustomerPiiMutationMock().status).toBe(405);
  });

  it("scopes DevCustomersVaultPage rows strictly to targetCustomerId for single_customer manager grants", () => {
    const target = OPS_CUSTOMER_PII_DETAILS[0]!;
    const singleGrant = {
      grantId: "pgr_K8mP2xLqR7vN4wTz",
      scope: "single_customer" as const,
      targetCustomerId: target.id,
      grantedBy: dev.fullName,
      grantedAt: new Date().toISOString(),
      expiresAtMs: Date.now() + 3_600_000,
      active: true,
    };
    const allGrant = {
      ...singleGrant,
      scope: "full_directory" as const,
      targetCustomerId: undefined,
    };

    const mgrSingle = filterVisiblePiiCustomers(
      OPS_CUSTOMER_PII_DETAILS,
      "admin_manager",
      singleGrant
    );
    expect(mgrSingle).toHaveLength(1);
    expect(mgrSingle[0]?.id).toBe(target.id);

    const mgrAll = filterVisiblePiiCustomers(
      OPS_CUSTOMER_PII_DETAILS,
      "admin_manager",
      allGrant
    );
    expect(mgrAll).toHaveLength(OPS_CUSTOMER_PII_DETAILS.length);

    const devView = filterVisiblePiiCustomers(
      OPS_CUSTOMER_PII_DETAILS,
      "developer",
      singleGrant
    );
    expect(devView).toHaveLength(OPS_CUSTOMER_PII_DETAILS.length);
  });
});
