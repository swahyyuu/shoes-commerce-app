import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BACKUP_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TOTP_PERIOD_SECONDS = 30;
/** Covers the full ±1 30-second verification window (90s) so replay keys never expire early. */
export const TOTP_REPLAY_TTL_SECONDS = TOTP_PERIOD_SECONDS * 3;

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return out;
}

export function decodeBase32(secretBase32: string): Buffer {
  const clean = secretBase32.replace(/[\s=]+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error("Invalid Base32 TOTP secret");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generate a 160-bit (20-byte) CSPRNG Base32 Google Authenticator TOTP secret. */
export function generateTotpSecretBase32(): string {
  return encodeBase32(randomBytes(20));
}

export function buildOtpAuthUri(email: string, secretBase32: string, issuer = "Alpha Universal Sneakers"): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const issuerParam = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuerParam}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpAtStep(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const key = decodeBase32(secretBase32);
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Verify a 6-digit TOTP code across the ±1 30-second step window using constant-time comparison.
 * Returns the matched 30s epoch step or null if invalid.
 */
export function verifyTotpWindow(
  secretBase32: string,
  candidateCode: string,
  nowMs = Date.now()
): number | null {
  if (!/^\d{6}$/.test(candidateCode)) return null;
  const candidateBuf = Buffer.from(candidateCode, "utf8");
  const currentStep = Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000));
  let matchedStep: number | null = null;

  for (const offset of [0, -1, 1]) {
    const step = currentStep + offset;
    const expectedBuf = Buffer.from(computeTotpAtStep(secretBase32, step), "utf8");
    if (expectedBuf.length === candidateBuf.length && timingSafeEqual(expectedBuf, candidateBuf)) {
      if (matchedStep === null) matchedStep = step;
    }
  }
  return matchedStep;
}

/** Generate 8 single-use recovery backup codes (`XXXX-XXXX`). */
export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(8);
    let chars = "";
    for (let j = 0; j < 8; j++) {
      chars += BACKUP_ALPHABET[raw[j]! % BACKUP_ALPHABET.length]!;
    }
    codes.push(`${chars.slice(0, 4)}-${chars.slice(4, 8)}`);
  }
  return codes;
}
