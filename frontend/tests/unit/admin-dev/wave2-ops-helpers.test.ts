import { describe, expect, it } from "vitest";
import {
  getCouponStatus,
  getFlashSaleStatus,
  getWibDaysLeft,
  validateBulkRateUpdates,
} from "../../../src/admin-dev/utils/opsHelpers";

describe("v1.6.0 Wave 2 pure ops helpers", () => {
  it("classifies coupons as draft, scheduled, expired, or active accurately", () => {
    const now = Date.parse("2026-12-24T10:00:00.000Z");
    expect(
      getCouponStatus({ isDraft: true, isActive: true, startsAt: "2026-12-01T00:00:00Z", expiresAt: "2027-01-31T00:00:00Z" }, now)
    ).toBe("draft");
    expect(
      getCouponStatus({ isDraft: false, isActive: true, startsAt: "2026-12-28T00:00:00Z", expiresAt: "2027-01-31T00:00:00Z" }, now)
    ).toBe("scheduled");
    expect(
      getCouponStatus({ isDraft: false, isActive: true, startsAt: "2026-11-01T00:00:00Z", expiresAt: "2026-12-01T00:00:00Z" }, now)
    ).toBe("expired");
    expect(
      getCouponStatus({ isDraft: false, isActive: false, startsAt: "2026-12-01T00:00:00Z", expiresAt: "2027-01-31T00:00:00Z" }, now)
    ).toBe("draft");
    expect(
      getCouponStatus({ isDraft: false, isActive: true, startsAt: "2026-12-01T00:00:00Z", expiresAt: "2027-01-31T00:00:00Z" }, now)
    ).toBe("active");
  });

  it("computes remaining WIB days honestly and clamps expired values to 0", () => {
    const now = Date.parse("2026-12-24T10:00:00.000Z");
    expect(getWibDaysLeft("2027-01-31T10:00:00.000Z", now)).toBe(38);
    expect(getWibDaysLeft("2026-12-20T00:00:00.000Z", now)).toBe(0);
  });

  it("classifies flash sale status with paused precedence over active", () => {
    const now = Date.parse("2026-12-24T10:00:00.000Z");
    expect(
      getFlashSaleStatus({ isActive: true, isPaused: true, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-28T00:00:00Z" }, now)
    ).toBe("paused");
    expect(
      getFlashSaleStatus({ isActive: true, startsAt: "2026-12-26T00:00:00Z", endsAt: "2026-12-28T00:00:00Z" }, now)
    ).toBe("scheduled");
    expect(
      getFlashSaleStatus({ isActive: false, startsAt: "2026-12-31T17:00:00Z", endsAt: "2027-01-05T17:00:00Z" }, now)
    ).toBe("scheduled");
    expect(
      getFlashSaleStatus({ isActive: false, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-28T00:00:00Z" }, now)
    ).toBe("paused");
    expect(
      getFlashSaleStatus({ isActive: true, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-28T00:00:00Z" }, now)
    ).toBe("active");
    expect(
      getFlashSaleStatus({ status: "cancelled", isActive: false, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-28T00:00:00Z" }, now)
    ).toBe("ended");
  });

  it("validates bulk courier rate edits strictly as non-negative integer IDR", () => {
    expect(validateBulkRateUpdates([{ tierId: "ctr_1", baseRateIdr: 15000 }]).ok).toBe(true);
    expect(validateBulkRateUpdates([{ tierId: "ctr_1", baseRateIdr: 15000.5 }]).ok).toBe(false);
    expect(validateBulkRateUpdates([{ tierId: "ctr_1", baseRateIdr: -100 }]).ok).toBe(false);
    expect(validateBulkRateUpdates([]).ok).toBe(false);
  });
});
