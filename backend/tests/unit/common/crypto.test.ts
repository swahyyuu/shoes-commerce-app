import { describe, expect, it } from "vitest";
import {
  computeBlindIndex,
  decryptPii,
  encryptPii,
  hashSecret,
  sha256Hex,
  verifySecret,
} from "../../../src/common/crypto.js";

const KEY_A = "11".repeat(32); // gitleaks:allow
const KEY_B = "22".repeat(32); // gitleaks:allow

describe("crypto helpers (Argon2id, AES-256-GCM, HMAC blind index)", () => {
  it("hashes secrets with Argon2id (m=65536,t=3,p=1) and random salt", async () => {
    const h1 = await hashSecret("482917");
    const h2 = await hashSecret("482917");
    expect(h1).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$[^$]+\$[^$]+$/);
    expect(h1).not.toBe(h2);
  });

  it("verifies matching secrets and rejects wrong or malformed hashes", async () => {
    const hash = await hashSecret("StrongDummy!Pass123"); // gitleaks:allow
    expect(await verifySecret("StrongDummy!Pass123", hash)).toBe(true); // gitleaks:allow
    expect(await verifySecret("WrongDummy!Pass123", hash)).toBe(false); // gitleaks:allow
    expect(await verifySecret("anything", "not-a-valid-phc-hash")).toBe(false);
    expect(await verifySecret("anything", "$argon2id$v=19$m=abc,t=3,p=1$AA$BB")).toBe(false);
  });

  it("encrypts and decrypts PII with versioned AES-256-GCM and unique IV per call", () => {
    const plaintext = "Jl. Sudirman Kav. 52, Kebayoran Baru — Jakarta Selatan";
    const c1 = encryptPii(plaintext, KEY_A);
    const c2 = encryptPii(plaintext, KEY_A);

    expect(c1).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(c1).not.toBe(c2);
    expect(decryptPii(c1, KEY_A)).toBe(plaintext);
    expect(decryptPii(c2, KEY_A)).toBe(plaintext);
  });

  it("throws on tampered ciphertext, tag, IV, wrong version, or wrong key", () => {
    const envelope = encryptPii("+6281234564821", KEY_A);
    const [ver, iv, tag, ct] = envelope.split(":");
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);

    expect(() => decryptPii(`${ver}:${iv}:${tag}:${flip(ct!)}`, KEY_A)).toThrow();
    expect(() => decryptPii(`${ver}:${iv}:${flip(tag!)}:${ct}`, KEY_A)).toThrow();
    expect(() => decryptPii(`${ver}:${flip(iv!)}:${tag}:${ct}`, KEY_A)).toThrow();
    expect(() => decryptPii(`v2:${iv}:${tag}:${ct}`, KEY_A)).toThrow();
    expect(() => decryptPii(envelope, KEY_B)).toThrow();
  });

  it("computes deterministic, normalized, key-dependent HMAC-SHA256 blind indexes", () => {
    const idx1 = computeBlindIndex("  Budi@AUS.Local ", KEY_A);
    const idx2 = computeBlindIndex("budi@aus.local", KEY_A);
    const idxOtherKey = computeBlindIndex("budi@aus.local", KEY_B);

    expect(idx1).toMatch(/^[0-9a-f]{64}$/);
    expect(idx1).toBe(idx2);
    expect(idx1).not.toBe(idxOtherKey);
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });
});
