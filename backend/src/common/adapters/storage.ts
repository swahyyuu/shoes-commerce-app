import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { generateNonSequentialId } from "../crypto.js";
import { AppError } from "../errors.js";

export type AllowedImageFolder = "returns" | "reviews" | "chat" | "avatars" | "tickets" | "banners" | "products";

export const TICKET_EVIDENCE_MAX_FILES = 3;
export const TICKET_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per file (Option 1B universal cap)
export const TICKET_EVIDENCE_MAX_WIDTH = 1600;
export const TICKET_EVIDENCE_WEBP_QUALITY = 80;

export const ALLOWED_IMAGE_UPLOAD_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export function assertDeclaredImageMime(rawMime: string | undefined, filename?: string): void {
  if (rawMime) {
    const clean = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
    // Allow generic octet-stream from some multipart clients; real magic bytes are always enforced after.
    if (clean && clean !== "application/octet-stream" && !ALLOWED_IMAGE_UPLOAD_MIMES.has(clean)) {
      throw new AppError(
        415,
        "UNSUPPORTED_FILE_TYPE",
        "Only valid JPG, JPEG, PNG, or WebP images are accepted"
      );
    }
  }
  if (filename) {
    const ext = path.extname(filename).toLowerCase();
    if (ext && ![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
      throw new AppError(
        415,
        "UNSUPPORTED_FILE_TYPE",
        "Only valid JPG, JPEG, PNG, or WebP images are accepted"
      );
    }
  }
}

export interface DetectedImageType {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  ext: ".jpg" | ".png" | ".webp";
}

export interface SaveImageInput {
  buffer: Buffer;
  originalFilename?: string;
  declaredMimeType?: string;
  folder: AllowedImageFolder;
}

export interface StoredFile {
  storageKey: string;
  mimeType: "image/webp";
  sizeBytes: number;
}

export interface IStorageAdapter {
  saveImage(input: SaveImageInput): Promise<StoredFile>;
  deleteFile(storageKey: string): Promise<void>;
  resolveSafePath(storageKey: string): string;
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per image
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Strict magic-byte inspection — accepts JPEG, PNG, and WebP only. */
export function detectImageSignature(buffer: Buffer): DetectedImageType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: ".jpg" };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    return { mimeType: "image/png", ext: ".png" };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: ".webp" };
  }
  return null;
}

export function sanitizeAttachmentFilename(raw: string | undefined): string {
  const base = path.basename((raw ?? "evidence").replace(/\\/g, "/")).replace(/\0/g, "");
  const withoutExt = base.replace(/\.[a-z0-9]{1,8}$/i, "");
  const cleaned = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 100);
  return `${cleaned || "evidence"}.webp`;
}

export interface StoredTicketEvidence {
  storageKey: string;
  originalNameSanitized: string;
  mimeType: "image/webp";
  sizeBytes: number;
  width: number;
  height: number;
}

/**
 * Universal Option 1B pipeline: validates MIME + JPG/PNG/WebP magic bytes,
 * strips EXIF/XMP/IPTC/GPS metadata, re-encodes via sharp to clean .webp,
 * verifies WebP output magic bytes, and writes outside webroot with mode 0o600.
 */
async function transcodeAndSaveWebp(
  storage: IStorageAdapter,
  input: {
    buffer: Buffer;
    originalFilename?: string;
    declaredMimeType?: string;
    folder: AllowedImageFolder;
    maxBytes: number;
    maxWidth: number;
    quality: number;
    label: string;
    keyName?: string;
  }
): Promise<StoredTicketEvidence & { filename: string }> {
  assertSafeFilename(input.originalFilename);
  assertDeclaredImageMime(input.declaredMimeType, input.originalFilename);

  if (input.buffer.length === 0) {
    throw new AppError(400, "EMPTY_FILE", `${input.label} file is empty`);
  }
  if (input.buffer.length > input.maxBytes) {
    throw new AppError(
      413,
      "FILE_TOO_LARGE",
      `${input.label} must be ${Math.round(input.maxBytes / (1024 * 1024))} MB or smaller`
    );
  }
  const sourceSig = detectImageSignature(input.buffer);
  if (!sourceSig) {
    throw new AppError(
      415,
      "UNSUPPORTED_FILE_TYPE",
      "Only valid JPG, JPEG, PNG, or WebP images are accepted"
    );
  }

  let outputBuffer: Buffer;
  let width: number;
  let height: number;
  try {
    // sharp strips EXIF/XMP/IPTC metadata by default when withMetadata() is not called.
    const result = await sharp(input.buffer, { limitInputPixels: 25_000_000, failOn: "error" })
      .rotate()
      .resize({ width: input.maxWidth, withoutEnlargement: true })
      .webp({ quality: input.quality })
      .toBuffer({ resolveWithObject: true });
    outputBuffer = result.data;
    width = result.info.width;
    height = result.info.height;
  } catch {
    throw new AppError(
      415,
      "CORRUPT_IMAGE",
      "Uploaded file could not be decoded as a valid JPG, PNG, or WebP image"
    );
  }

  const verified = detectImageSignature(outputBuffer);
  if (!verified || verified.mimeType !== "image/webp" || width <= 0 || height <= 0) {
    throw new AppError(500, "WEBP_CONVERSION_FAILED", `Failed to produce valid WebP ${input.label}`);
  }

  const filename = input.keyName ?? `${crypto.randomUUID()}.webp`;
  const storageKey = `${input.folder}/${filename}`;
  const targetPath = storage.resolveSafePath(storageKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, outputBuffer, { flag: "wx", mode: 0o600 });

  return {
    storageKey,
    filename,
    originalNameSanitized: sanitizeAttachmentFilename(input.originalFilename),
    mimeType: "image/webp",
    sizeBytes: outputBuffer.length,
    width,
    height,
  };
}

/**
 * Validates JPG/PNG/WebP MIME + magic bytes, re-encodes to EXIF-stripped WebP via sharp,
 * and saves under tickets/<uuid>.webp outside webroot.
 */
export async function saveTicketEvidenceWebp(
  storage: IStorageAdapter,
  input: { buffer: Buffer; originalFilename?: string; declaredMimeType?: string }
): Promise<StoredTicketEvidence> {
  const saved = await transcodeAndSaveWebp(storage, {
    ...input,
    folder: "tickets",
    maxBytes: TICKET_EVIDENCE_MAX_BYTES,
    maxWidth: TICKET_EVIDENCE_MAX_WIDTH,
    quality: TICKET_EVIDENCE_WEBP_QUALITY,
    label: "Evidence image",
  });
  return {
    storageKey: saved.storageKey,
    originalNameSanitized: saved.originalNameSanitized,
    mimeType: saved.mimeType,
    sizeBytes: saved.sizeBytes,
    width: saved.width,
    height: saved.height,
  };
}

export async function readPrivateWebp(storage: IStorageAdapter, storageKey: string): Promise<Buffer> {
  const fullPath = storage.resolveSafePath(storageKey);
  try {
    return await fs.readFile(fullPath);
  } catch {
    throw new AppError(404, "ATTACHMENT_NOT_FOUND", "Evidence attachment file not found");
  }
}

/**
 * Validates JPG/PNG/WebP MIME + magic bytes (<= 5 MB), re-encodes via sharp to strip EXIF/metadata,
 * and saves under banners/<uuid>.webp outside webroot.
 */
export async function savePromoBannerWebp(
  storage: IStorageAdapter,
  input: { buffer: Buffer; originalFilename?: string; declaredMimeType?: string }
): Promise<{ storageKey: string; filename: string; sizeBytes: number; width: number; height: number }> {
  const saved = await transcodeAndSaveWebp(storage, {
    ...input,
    folder: "banners",
    maxBytes: TICKET_EVIDENCE_MAX_BYTES,
    maxWidth: 1920,
    quality: 84,
    label: "Promo banner",
  });
  return {
    storageKey: saved.storageKey,
    filename: saved.filename,
    sizeBytes: saved.sizeBytes,
    width: saved.width,
    height: saved.height,
  };
}

/**
 * Validates JPG/PNG/WebP MIME + magic bytes (<= 5 MB), re-encodes via sharp to strip EXIF/metadata,
 * and saves under products/<uuid>.webp outside webroot.
 */
export async function saveProductImageWebp(
  storage: IStorageAdapter,
  input: { buffer: Buffer; originalFilename?: string; declaredMimeType?: string }
): Promise<{ storageKey: string; filename: string; sizeBytes: number; width: number; height: number }> {
  const saved = await transcodeAndSaveWebp(storage, {
    ...input,
    folder: "products",
    maxBytes: TICKET_EVIDENCE_MAX_BYTES,
    maxWidth: 1600,
    quality: 84,
    label: "Product image",
  });
  return {
    storageKey: saved.storageKey,
    filename: saved.filename,
    sizeBytes: saved.sizeBytes,
    width: saved.width,
    height: saved.height,
  };
}

function assertSafeFilename(filename: string | undefined): void {
  if (filename === undefined) return;
  if (
    filename.length === 0 ||
    filename.length > 200 ||
    filename.includes("\0") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("..")
  ) {
    throw new AppError(400, "INVALID_FILENAME", "Filename contains disallowed path characters");
  }
}

// shortcut: swap to S3/GCS/R2 when >10GB uploads or >1 API replica
export class LocalDiskStorageAdapter implements IStorageAdapter {
  private readonly rootDir: string;
  private readonly maxBytes: number;

  constructor(uploadDir: string, maxBytes = DEFAULT_MAX_BYTES) {
    if (!uploadDir || uploadDir.trim().length === 0) {
      throw new Error("UPLOAD_DIR must be a non-empty directory path");
    }
    const resolved = path.resolve(uploadDir);
    const normalized = resolved.replace(/\\/g, "/").toLowerCase();
    if (normalized.includes("/frontend/public")) {
      throw new Error("UPLOAD_DIR must not reside inside frontend/public");
    }
    this.rootDir = resolved;
    this.maxBytes = maxBytes;
  }

  resolveSafePath(storageKey: string): string {
    if (
      !storageKey ||
      storageKey.includes("\0") ||
      storageKey.includes("\\") ||
      storageKey.startsWith("/") ||
      storageKey.split("/").includes("..")
    ) {
      throw new AppError(400, "INVALID_STORAGE_KEY", "Invalid storage key");
    }
    const fullPath = path.resolve(this.rootDir, storageKey);
    const rootWithSep = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
    if (!fullPath.startsWith(rootWithSep)) {
      throw new AppError(400, "INVALID_STORAGE_KEY", "Storage key escapes upload root");
    }
    return fullPath;
  }

  async saveImage(input: SaveImageInput): Promise<StoredFile> {
    assertSafeFilename(input.originalFilename);
    assertDeclaredImageMime(input.declaredMimeType, input.originalFilename);

    if (input.buffer.length === 0) {
      throw new AppError(422, "EMPTY_FILE", "Uploaded file is empty");
    }
    if (input.buffer.length > this.maxBytes) {
      throw new AppError(
        422,
        "FILE_TOO_LARGE",
        `Uploaded file exceeds maximum size of ${this.maxBytes} bytes`
      );
    }

    const detected = detectImageSignature(input.buffer);
    if (!detected) {
      throw new AppError(
        415,
        "UNSUPPORTED_FILE_SIGNATURE",
        "Only valid JPG, JPEG, PNG, and WebP images are accepted"
      );
    }

    let outputBuffer: Buffer;
    try {
      // sharp strips EXIF/XMP/IPTC/GPS metadata by default when withMetadata() is not called.
      outputBuffer = await sharp(input.buffer, { limitInputPixels: 25_000_000, failOn: "error" })
        .rotate()
        .resize({ width: TICKET_EVIDENCE_MAX_WIDTH, withoutEnlargement: true })
        .webp({ quality: TICKET_EVIDENCE_WEBP_QUALITY })
        .toBuffer();
    } catch {
      throw new AppError(
        415,
        "CORRUPT_IMAGE",
        "Uploaded file could not be decoded as a valid JPG, PNG, or WebP image"
      );
    }

    const verified = detectImageSignature(outputBuffer);
    if (!verified || verified.mimeType !== "image/webp") {
      throw new AppError(500, "WEBP_CONVERSION_FAILED", "Failed to produce valid WebP image");
    }

    const storageKey = `${input.folder}/${generateNonSequentialId(24)}.webp`;
    const targetPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, outputBuffer, { flag: "wx", mode: 0o600 });

    return {
      storageKey,
      mimeType: "image/webp",
      sizeBytes: outputBuffer.length,
    };
  }

  async deleteFile(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }
}
