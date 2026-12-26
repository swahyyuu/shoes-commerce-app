import { describe, expect, it } from "vitest";
import {
  isBackwardOrderTransition,
  isValidForwardOrderTransition,
} from "@aus/shared/contracts/common";
import { formatStaffRoleLabel } from "../../../src/admin-dev/utils/opsHelpers";
import { normalizeConfirmTokenInput } from "../../../src/admin-dev/components/TypedConfirmCrudModal";

describe("v1.7.0 Wave 1 helpers", () => {
  it("formats ordinary_admin as Basic Admin while preserving manager/developer labels", () => {
    expect(formatStaffRoleLabel("ordinary_admin")).toBe("Basic Admin");
    expect(formatStaffRoleLabel("admin_manager")).toBe("Admin Manager");
    expect(formatStaffRoleLabel("developer")).toBe("Developer");
  });

  it("enforces monotonic forward-only order transitions and flags backward jumps", () => {
    expect(isValidForwardOrderTransition("paid", "packing")).toBe(true);
    expect(isValidForwardOrderTransition("packing", "shipped")).toBe(true);
    expect(isValidForwardOrderTransition("shipped", "delivered")).toBe(true);
    expect(isValidForwardOrderTransition("delivered", "packing")).toBe(false);
    expect(isBackwardOrderTransition("delivered", "packing")).toBe(true);
    expect(isBackwardOrderTransition("shipped", "paid")).toBe(true);
    expect(isBackwardOrderTransition("packing", "pending_payment")).toBe(true);
    expect(isBackwardOrderTransition("paid", "delivered")).toBe(false);
    expect(isBackwardOrderTransition("cancelled", "delivered")).toBe(true);
  });

  it("uppercases typed double-confirmation input automatically", () => {
    expect(normalizeConfirmTokenInput("confirm")).toBe("CONFIRM");
    expect(normalizeConfirmTokenInput("confirm-fees")).toBe("CONFIRM-FEES");
    expect(normalizeConfirmTokenInput("Aus-12ab")).toBe("AUS-12AB");
  });
});
