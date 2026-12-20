import fs from "node:fs/promises";
import path from "node:path";
import { generateNonSequentialId } from "../crypto.js";
import { AppError } from "../errors.js";

export type AllowedImageFolder = "returns" | "reviews" | "chat" | "avatars";

export interface DetectedImageType {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  ext: ".jpg" | ".png" | ".webp";
}

export interface SaveImageInput {
  buffer: Buffer;
  originalFilename?: string;
  folder: AllowedImageFolder;
}

export interface StoredFile {
  storageKey: string;
  mimeType: DetectedImageType["mimeType"];
  sizeBytes: number;
}

export interface IStorageAdapter {
  saveImage(input: SaveImageInput): Promise<StoredFile>;
  deleteFile(storageKey: string): Promise<void>;
  resolveSafePath(storageKey: string): string;
}

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MB per image (PRD FR-12, FR-13)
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
        "Only valid JPEG, PNG, and WebP images are accepted"
      );
    }

    const storageKey = `${input.folder}/${generateNonSequentialId(24)}${detected.ext}`;
    const targetPath = this.resolveSafePath(storageKey);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, input.buffer, { flag: "wx", mode: 0o600 });

    return {
      storageKey,
      mimeType: detected.mimeType,
      sizeBytes: input.buffer.length,
    };
  }

  async deleteFile(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await fs.rm(targetPath, { force: true });
  }
}
