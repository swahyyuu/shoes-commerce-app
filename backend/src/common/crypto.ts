import {
  argon2 as nodeArgon2,
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export {
  buildProductPath,
  generateLookupCode,
  generateNonSequentialId,
  generateNumericId64,
  generatePublicProductIdPair,
  parseProductPathSlug,
} from "@aus/shared/utils";

const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LEN = 32;
const ARGON2_SALT_LEN = 16;

const PHC_RE = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

function deriveArgon2id(
  secret: string,
  salt: Buffer,
  memory: number,
  passes: number,
  parallelism: number,
  tagLength: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeArgon2(
      "argon2id",
      { message: secret, nonce: salt, memory, passes, parallelism, tagLength },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      }
    );
  });
}

function b64NoPad(buf: Buffer): string {
  return buf.toString("base64").replace(/=+$/g, "");
}

function keyFromHex(keyHex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error("Expected a 64-character hex key (32 bytes)");
  }
  return Buffer.from(keyHex, "hex");
}

/** Hash passwords, PINs, OTPs, and backup codes using Argon2id (m=65536, t=3, p=1). */
export async function hashSecret(plaintext: string): Promise<string> {
  const salt = randomBytes(ARGON2_SALT_LEN);
  const derived = await deriveArgon2id(
    plaintext,
    salt,
    ARGON2_MEMORY_KIB,
    ARGON2_PASSES,
    ARGON2_PARALLELISM,
    ARGON2_TAG_LEN
  );
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${b64NoPad(salt)}$${b64NoPad(derived)}`;
}

/** Verify a plaintext secret against a PHC Argon2id hash in constant time. */
export async function verifySecret(plaintext: string, phcHash: string): Promise<boolean> {
  const match = PHC_RE.exec(phcHash);
  if (!match) return false;
  const [, memStr, passesStr, parStr, saltB64, expectedB64] = match;
  const memory = Number(memStr);
  const passes = Number(passesStr);
  const parallelism = Number(parStr);
  if (
    !Number.isSafeInteger(memory) ||
    !Number.isSafeInteger(passes) ||
    !Number.isSafeInteger(parallelism) ||
    memory < 8 ||
    passes < 1 ||
    parallelism < 1
  ) {
    return false;
  }

  const salt = Buffer.from(saltB64!, "base64");
  const expected = Buffer.from(expectedB64!, "base64");
  if (expected.length === 0 || salt.length === 0) return false;

  const actual = await deriveArgon2id(plaintext, salt, memory, passes, parallelism, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Encrypt PII with AES-256-GCM into a versioned `v1:iv:tag:ciphertext` envelope. */
export function encryptPii(plaintext: string, keyHex: string): string {
  const key = keyFromHex(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

/** Decrypt a `v1:iv:tag:ciphertext` AES-256-GCM envelope; throws on any tampering. */
export function decryptPii(envelope: string, keyHex: string): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported or malformed ciphertext envelope");
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const key = keyFromHex(keyHex);
  const iv = Buffer.from(ivB64!, "base64url");
  const tag = Buffer.from(tagB64!, "base64url");
  const ct = Buffer.from(ctB64!, "base64url");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid IV or auth tag length");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/** Deterministic keyed HMAC-SHA256 blind index for normalized email/phone lookups. */
export function computeBlindIndex(value: string, hmacKeyHex: string): string {
  const key = keyFromHex(hmacKeyHex);
  return createHmac("sha256", key).update(value.trim().toLowerCase(), "utf8").digest("hex");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
