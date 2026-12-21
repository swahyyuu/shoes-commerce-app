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

export const OPS_DRAFT_KEY_PREFIX = "aus:ops:draft:";

export const ALLOWED_OPS_DRAFT_KEYS = [
  "productForm",
  "chatReplyDraft",
  "analyticsFilters",
  "reportFilters",
] as const;

export type OpsDraftKey = (typeof ALLOWED_OPS_DRAFT_KEYS)[number];

// shortcut: Stage 1 mock staff persona ID for F5 session persistence; replaced by HttpOnly SameSite=Strict cookie in Stage 2
export const MOCK_STAFF_PERSONA_KEY = "aus:ops:mock-persona-id";

export const SENSITIVE_OPS_KEY_PATTERN =
  /(password|passwd|passkey|pin|otp|totp|secret|token|cookie|backup.?code|authorization|key)/i;

const STAFF_PERSONA_ID_PATTERN = /^stf_(dev|mgr|adm)_[A-Za-z0-9_-]{12,24}$/;

/** Recursively strip credentials, TOTP codes/secrets, backup codes, tokens, and keys from drafts. */
export function sanitizeOpsDraftPayload<T>(value: T): T {
  return sanitizeKeysByPattern(value, SENSITIVE_OPS_KEY_PATTERN);
}

export function readOpsDraft<T>(
  key: OpsDraftKey,
  fallback: T,
  storage?: StorageLike
): T {
  return readScopedDraft(
    `${OPS_DRAFT_KEY_PREFIX}${key}`,
    fallback,
    SENSITIVE_OPS_KEY_PATTERN,
    storage
  );
}

export function writeOpsDraft<T>(
  key: OpsDraftKey,
  value: T,
  storage?: StorageLike
): void {
  writeScopedDraft(
    `${OPS_DRAFT_KEY_PREFIX}${key}`,
    value,
    SENSITIVE_OPS_KEY_PATTERN,
    storage
  );
}

export function clearOpsDraft(key: OpsDraftKey, storage?: StorageLike): void {
  removeScopedKey(`${OPS_DRAFT_KEY_PREFIX}${key}`, storage);
}

export function clearAllOpsDrafts(storage?: StorageLike): void {
  clearScopedPrefix(OPS_DRAFT_KEY_PREFIX, ALLOWED_OPS_DRAFT_KEYS, storage);
}

export function readMockStaffPersonaId(storage?: StorageLike): string | null {
  return readValidatedKey(MOCK_STAFF_PERSONA_KEY, STAFF_PERSONA_ID_PATTERN, storage);
}

export function writeMockStaffPersonaId(
  staffId: string | null,
  storage?: StorageLike
): void {
  writeValidatedKey(MOCK_STAFF_PERSONA_KEY, staffId, STAFF_PERSONA_ID_PATTERN, storage);
}
