import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PaymentChannel } from "@aus/shared/contracts/common";
import { SandboxIdrPaymentAdapter } from "../../../src/common/adapters/payment-gateway.js";
import {
  LocalDiskStorageAdapter,
  detectImageSignature,
} from "../../../src/common/adapters/storage.js";

const WORKTREE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.."
);
const TEST_UPLOAD_ROOT = path.join(WORKTREE_ROOT, "tmp", `test-uploads-${Date.now()}`);
const DUMMY_WEBHOOK_SECRET = "dummy-unit-webhook-hmac-secret-32-chars-0001"; // gitleaks:allow

const ALL_PAYMENT_CHANNELS: PaymentChannel[] = [
  "gopay",
  "ovo",
  "dana",
  "va_bca",
  "va_bni",
  "va_bri",
  "va_mandiri",
  "va_permata",
  "qris",
  "alfamart",
  "indomaret",
];

// Minimal valid magic-byte buffers
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const VALID_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x24, 0x00, 0x00, 0x00, // size
  0x57, 0x45, 0x42, 0x50, // WEBP
  0x56, 0x50, 0x38, 0x20,
]);

describe("SandboxIdrPaymentAdapter (IPaymentGatewayAdapter)", () => {
  it("rejects empty or placeholder webhook secrets at construction time", () => {
    expect(() => new SandboxIdrPaymentAdapter("")).toThrow();
    expect(() => new SandboxIdrPaymentAdapter("<replace-with-secret>")).toThrow();
    expect(() => new SandboxIdrPaymentAdapter("short")).toThrow();
  });

  it("creates non-sequential payment instructions with 30m expiry for all 11 channels", async () => {
    const adapter = new SandboxIdrPaymentAdapter(DUMMY_WEBHOOK_SECRET);
    const refs = new Set<string>();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    for (const channel of ALL_PAYMENT_CHANNELS) {
      const instruction = await adapter.createPaymentInstruction({
        orderToken: "ord_tkn_Test1234567890", // gitleaks:allow
        lookupCode: "AUS-TEST01",
        channel,
        amountIdr: 450000,
        expiresAt,
      });

      expect(instruction.channel).toBe(channel);
      expect(instruction.label.length).toBeGreaterThan(2);
      expect(instruction.referenceCode.length).toBeGreaterThanOrEqual(8);
      expect(instruction.amountIdr).toBe(450000);
      expect(instruction.expiresAt).toBe(expiresAt.toISOString());
      expect(instruction.sandboxMode).toBe(true);
      expect(instruction.instructions.length).toBeGreaterThan(0);
      refs.add(instruction.referenceCode);
    }

    expect(refs.size).toBe(ALL_PAYMENT_CHANNELS.length);
  });

  it("signs and verifies HMAC-SHA256 webhooks in constant time and rejects invalid signatures", () => {
    const adapter = new SandboxIdrPaymentAdapter(DUMMY_WEBHOOK_SECRET);
    const otherAdapter = new SandboxIdrPaymentAdapter(
      "other-dummy-unit-webhook-hmac-secret-32-chars" // gitleaks:allow
    );
    const rawBody = JSON.stringify({
      orderToken: "ord_tkn_Test1234567890", // gitleaks:allow
      event: "paid",
      amountIdr: 450000,
    });
    const sig = adapter.signWebhookPayload(rawBody);

    expect(adapter.verifyWebhookSignature(rawBody, sig)).toBe(true);
    expect(adapter.verifyWebhookSignature(rawBody, `sha256=${sig}`)).toBe(true);
    expect(otherAdapter.verifyWebhookSignature(rawBody, sig)).toBe(false);
    expect(adapter.verifyWebhookSignature(`${rawBody} `, sig)).toBe(false);
    expect(adapter.verifyWebhookSignature(rawBody, undefined)).toBe(false);
    expect(adapter.verifyWebhookSignature(rawBody, "")).toBe(false);
    expect(adapter.verifyWebhookSignature(rawBody, "not-hex-at-all")).toBe(false);
    expect(adapter.verifyWebhookSignature(rawBody, "ab".repeat(16))).toBe(false);
  });
});

describe("LocalDiskStorageAdapter (IStorageAdapter)", () => {
  beforeAll(async () => {
    await fs.mkdir(TEST_UPLOAD_ROOT, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(TEST_UPLOAD_ROOT, { recursive: true, force: true });
  });

  it("refuses to store uploads inside frontend/public", () => {
    const forbidden = path.join(WORKTREE_ROOT, "frontend", "public", "uploads");
    expect(() => new LocalDiskStorageAdapter(forbidden)).toThrow(/public/i);
  });

  it("accepts valid JPEG, PNG, and WebP images, converts all to EXIF-stripped WebP, and writes random filenames", async () => {
    const storage = new LocalDiskStorageAdapter(TEST_UPLOAD_ROOT);
    expect(detectImageSignature(VALID_PNG)?.mimeType).toBe("image/png");
    expect(detectImageSignature(VALID_JPEG)?.mimeType).toBe("image/jpeg");
    expect(detectImageSignature(VALID_WEBP)?.mimeType).toBe("image/webp");

    const realPng = await sharp({
      create: { width: 12, height: 12, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const realJpeg = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 185, g: 28, b: 46 } },
    })
      .withExif({ IFD0: { Copyright: "TEST-EXIF-GPS-SECRET" } })
      .jpeg()
      .toBuffer();
    const realWebp = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 40, g: 160, b: 80 } },
    })
      .webp()
      .toBuffer();

    const samples = [
      { buf: realPng, name: "photo.png" },
      { buf: realJpeg, name: "receipt.jpg" },
      { buf: realWebp, name: "shoe.webp" },
    ];

    for (const s of samples) {
      const stored = await storage.saveImage({
        buffer: s.buf,
        originalFilename: s.name,
        folder: "returns",
      });
      expect(stored.mimeType).toBe("image/webp");
      expect(stored.sizeBytes).toBeGreaterThan(0);
      expect(stored.storageKey.startsWith("returns/")).toBe(true);
      expect(stored.storageKey.endsWith(".webp")).toBe(true);
      expect(stored.storageKey).not.toContain(s.name);

      const diskPath = storage.resolveSafePath(stored.storageKey);
      const written = await fs.readFile(diskPath);
      expect(detectImageSignature(written)?.mimeType).toBe("image/webp");
      const meta = await sharp(written).metadata();
      expect(meta.exif).toBeUndefined();

      await storage.deleteFile(stored.storageKey);
      await expect(fs.access(diskPath)).rejects.toThrow();
    }
  });

  it("rejects spoofed HTML, SVG, EXE, and random bytes even when named .jpg", async () => {
    const storage = new LocalDiskStorageAdapter(TEST_UPLOAD_ROOT);
    const spoofed = [
      Buffer.from("<html><script>alert(1)</script></html>"),
      Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]), // PE/EXE MZ
      Buffer.from("just plain text pretending to be jpeg"),
    ];

    for (const buf of spoofed) {
      await expect(
        storage.saveImage({ buffer: buf, originalFilename: "proof.jpg", folder: "returns" })
      ).rejects.toMatchObject({ statusCode: 415, code: "UNSUPPORTED_FILE_SIGNATURE" });
    }
  });

  it("rejects empty files and files exceeding maxBytes", async () => {
    const storage = new LocalDiskStorageAdapter(TEST_UPLOAD_ROOT, 32);
    await expect(
      storage.saveImage({ buffer: Buffer.alloc(0), originalFilename: "empty.png", folder: "returns" })
    ).rejects.toMatchObject({ statusCode: 422 });

    const tooBig = Buffer.concat([VALID_PNG, Buffer.alloc(64)]);
    await expect(
      storage.saveImage({ buffer: tooBig, originalFilename: "big.png", folder: "returns" })
    ).rejects.toMatchObject({ statusCode: 422, code: "FILE_TOO_LARGE" });
  });

  it("rejects path traversal in originalFilename and resolveSafePath", async () => {
    const storage = new LocalDiskStorageAdapter(TEST_UPLOAD_ROOT);
    for (const badName of ["../evil.png", "sub/evil.png", "sub\\evil.png", "evil\0.png"]) {
      await expect(
        storage.saveImage({ buffer: VALID_PNG, originalFilename: badName, folder: "returns" })
      ).rejects.toMatchObject({ statusCode: 400, code: "INVALID_FILENAME" });
    }
    expect(() => storage.resolveSafePath("../etc/passwd")).toThrow();
    expect(() => storage.resolveSafePath("returns/../../secret.env")).toThrow();
  });
});
