import {
  clearScopedPrefix,
  readScopedDraft,
  readValidatedKey,
  removeScopedKey,
  sanitizeKeysByPattern,
  writeScopedDraft,
  writeValidatedKey,
  type StorageLike,
} from "@common/utils/storage";

export type { StorageLike };

export const DRAFT_KEY_PREFIX = "aus:customer:draft:";

export const ALLOWED_DRAFT_KEYS = [
  "cart",
  "cartNotes",
  "checkout",
  "chatDraft",
  "wishlist",
  "stockAlerts",
  "notifications",
] as const;

export type DraftKey = (typeof ALLOWED_DRAFT_KEYS)[number];

// shortcut: Stage 1 mock customer ID for F5 session persistence; replaced by HttpOnly session cookie in Stage 2
export const MOCK_SESSION_ID_KEY = "aus:customer:mock-session-id";

export const SENSITIVE_KEY_PATTERN =
  /(pin|otp|pass(word|wd|key)?|secret|token|auth(orization)?|cookie|totp|private.?key|cvv|pan)/i;

const CUSTOMER_SESSION_ID_PATTERN = /^cst_[A-Za-z0-9_-]{12,32}$/;

/** Recursively strip any key whose name matches sensitive credential/token patterns. */
export function sanitizeDraftPayload<T>(value: T): T {
  return sanitizeKeysByPattern(value, SENSITIVE_KEY_PATTERN);
}

export function readDraft<T>(
  key: DraftKey,
  fallback: T,
  storage?: StorageLike
): T {
  return readScopedDraft(`${DRAFT_KEY_PREFIX}${key}`, fallback, SENSITIVE_KEY_PATTERN, storage);
}

export function writeDraft<T>(
  key: DraftKey,
  value: T,
  storage?: StorageLike
): void {
  writeScopedDraft(`${DRAFT_KEY_PREFIX}${key}`, value, SENSITIVE_KEY_PATTERN, storage);
}

export function clearDraft(key: DraftKey, storage?: StorageLike): void {
  removeScopedKey(`${DRAFT_KEY_PREFIX}${key}`, storage);
}

export function clearAllCustomerDrafts(storage?: StorageLike): void {
  clearScopedPrefix(DRAFT_KEY_PREFIX, ALLOWED_DRAFT_KEYS, storage);
}

export function readMockSessionId(storage?: StorageLike): string | null {
  return readValidatedKey(MOCK_SESSION_ID_KEY, CUSTOMER_SESSION_ID_PATTERN, storage);
}

export function writeMockSessionId(
  customerId: string | null,
  storage?: StorageLike
): void {
  writeValidatedKey(MOCK_SESSION_ID_KEY, customerId, CUSTOMER_SESSION_ID_PATTERN, storage);
}
