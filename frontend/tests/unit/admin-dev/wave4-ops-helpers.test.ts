import { describe, expect, it } from "vitest";
import {
  formatMinutesSeconds,
  maskEmailForVault,
  maskPhoneForVault,
} from "../../../src/admin-dev/utils/opsHelpers";

describe("v1.6.0 Wave 4 PII vault helpers", () => {
  it("masks email addresses preserving first character and domain", () => {
    expect(maskEmailForVault("budi@aus.local")).toBe("b***@aus.local");
    expect(maskEmailForVault("sari@aus.local")).toBe("s***@aus.local");
    expect(maskEmailForVault("invalid")).toBe("***");
  });

  it("masks phone numbers preserving country prefix and last 4 digits", () => {
    expect(maskPhoneForVault("+6281234564821")).toBe("+628****4821");
    expect(maskPhoneForVault("")).toBe("—");
    expect(maskPhoneForVault("123")).toBe("****");
  });

  it("formats break-glass countdown minutes and seconds cleanly", () => {
    const now = 1_000_000;
    expect(formatMinutesSeconds(now + 14 * 60_000 + 5_000, now)).toBe("14m 05s");
    expect(formatMinutesSeconds(now - 5_000, now)).toBe("0m 00s");
  });
});
