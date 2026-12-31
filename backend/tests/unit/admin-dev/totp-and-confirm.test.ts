import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { verifyTotpWithSecret } from "../../../src/admin-dev/routes/auth.js";
import type { StaffAccountRow } from "../../../src/admin-dev/auth-realm.js";
import {
  buildOtpAuthUri,
  computeTotpAtStep,
  decodeBase32,
  encodeBase32,
  generateBackupCodes,
  generateTotpSecretBase32,
  TOTP_PERIOD_SECONDS,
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

  it("rejects cross-boundary TOTP replay (base+29_900ms -> base+30_100ms) with 409 REPLAYED_TOTP and sets TTL >= 90s", async () => {
    const secret = generateTotpSecretBase32();
    const boundaryBaseMs = 1_766_230_020_000; // exact 30s epoch boundary
    const stepA = Math.floor(boundaryBaseMs / 30_000);
    const stepACode = computeTotpAtStep(secret, stepA);
    const redisStore = new Map<string, { value: string; ttlSeconds: number }>();

    const fakeRedis = {
      set: async (key: string, value: string, _ex: string, ttlSeconds: number, nx: string) => {
        if (nx === "NX" && redisStore.has(key)) return null;
        redisStore.set(key, { value, ttlSeconds });
        return "OK";
      },
    } as unknown as Redis;

    let persistedStep: number | null = null;
    const fakePool = {
      query: async (_sql: string, params: [string, number]) => {
        const nextStep = params[1];
        if (persistedStep !== null && persistedStep >= nextStep) {
          return { rowCount: 0, rows: [] };
        }
        persistedStep = nextStep;
        return { rowCount: 1, rows: [] };
      },
    } as unknown as Pool;

    const staff = { id: "stf_boundary_test", last_totp_step: null } as unknown as StaffAccountRow;

    const firstStep = await verifyTotpWithSecret(
      { pool: fakePool, redis: fakeRedis },
      staff,
      secret,
      stepACode,
      boundaryBaseMs + 29_900
    );
    expect(firstStep).toBe(stepA);

    // Every replay key TTL must cover the full ±1 step acceptance window (>= 90s)
    expect(redisStore.size).toBeGreaterThanOrEqual(2);
    for (const entry of redisStore.values()) {
      expect(entry.ttlSeconds).toBeGreaterThanOrEqual(TOTP_PERIOD_SECONDS * 3);
    }

    // Same code replayed across the 30s epoch rollover (matches step -1 of stepA + 1) -> 409
    await expect(
      verifyTotpWithSecret(
        { pool: fakePool, redis: fakeRedis },
        { ...staff, last_totp_step: persistedStep },
        secret,
        stepACode,
        boundaryBaseMs + 30_100
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "REPLAYED_TOTP" });

    // Even if Redis expired early or was flushed, monotonic DB last_totp_step still blocks replay
    redisStore.clear();
    await expect(
      verifyTotpWithSecret(
        { pool: fakePool, redis: fakeRedis },
        { ...staff, last_totp_step: null },
        secret,
        stepACode,
        boundaryBaseMs + 30_100
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "REPLAYED_TOTP" });
  });
});
