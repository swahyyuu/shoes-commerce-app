import { describe, expect, it } from "vitest";
import {
  buildOtpAuthUri,
  computeTotpAtStep,
  decodeBase32,
  encodeBase32,
  generateBackupCodes,
  generateTotpSecretBase32,
  verifyTotpWindow,
} from "../../../src/admin-dev/totp.js";
import { assertTypedConfirmation } from "../../../src/admin-dev/typed-confirmation.js";

describe("admin-dev TOTP & TypedConfirmation unit guards", () => {
  it("round-trips Base32 secrets, verifies RFC 6238 ±1 30s window, and rejects ±2 drift", () => {
    const secret = generateTotpSecretBase32();
    expect(encodeBase32(decodeBase32(secret))).toBe(secret);
    expect(buildOtpAuthUri("staff1@aus.local", secret)).toContain(`secret=${secret}`);

    const fixedNowMs = 1_766_230_000_000;
    const step = Math.floor(fixedNowMs / 30_000);
    const codeCurrent = computeTotpAtStep(secret, step);
    const codePrev = computeTotpAtStep(secret, step - 1);
    const codeNext = computeTotpAtStep(secret, step + 1);
    const codeTooOld = computeTotpAtStep(secret, step - 2);

    expect(verifyTotpWindow(secret, codeCurrent, fixedNowMs)).toBe(step);
    expect(verifyTotpWindow(secret, codePrev, fixedNowMs)).toBe(step - 1);
    expect(verifyTotpWindow(secret, codeNext, fixedNowMs)).toBe(step + 1);
    expect(verifyTotpWindow(secret, codeTooOld, fixedNowMs)).toBeNull();
    expect(verifyTotpWindow(secret, "not6dg", fixedNowMs)).toBeNull();
  });

  it("generates 8 distinct XXXX-XXXX backup codes and enforces exact case-sensitive typedConfirmationToken", () => {
    const codes = generateBackupCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }

    expect(() => assertTypedConfirmation("CMP-GZL-LW-BW", "CMP-GZL-LW-BW")).not.toThrow();
    expect(() => assertTypedConfirmation(undefined, "CMP-GZL-LW-BW")).toThrowError(
      expect.objectContaining({ statusCode: 422, code: "TYPED_CONFIRMATION_MISMATCH" })
    );
    expect(() => assertTypedConfirmation("cmp-gzl-lw-bw", "CMP-GZL-LW-BW")).toThrowError(
      expect.objectContaining({ statusCode: 422, code: "TYPED_CONFIRMATION_MISMATCH" })
    );
  });
});
