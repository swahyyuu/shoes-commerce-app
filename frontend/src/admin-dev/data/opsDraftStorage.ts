export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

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

function resolveStorage(custom?: StorageLike): StorageLike | null {
  if (custom) return custom;
  if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }
  return null;
}

/** Recursively strip credentials, TOTP codes/secrets, backup codes, tokens, and keys from drafts. */
export function sanitizeOpsDraftPayload<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeOpsDraftPayload(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_OPS_KEY_PATTERN.test(k)) continue;
    clean[k] = sanitizeOpsDraftPayload(v);
  }
  return clean as T;
}

export function readOpsDraft<T>(
  key: OpsDraftKey,
  fallback: T,
  storage?: StorageLike
): T {
  const store = resolveStorage(storage);
  if (!store) return fallback;
  try {
    const raw = store.getItem(`${OPS_DRAFT_KEY_PREFIX}${key}`);
    if (!raw) return fallback;
    return sanitizeOpsDraftPayload(JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeOpsDraft<T>(
  key: OpsDraftKey,
  value: T,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const sanitized = sanitizeOpsDraftPayload(value);
    store.setItem(`${OPS_DRAFT_KEY_PREFIX}${key}`, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearOpsDraft(key: OpsDraftKey, storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(`${OPS_DRAFT_KEY_PREFIX}${key}`);
  } catch {
    // Ignore
  }
}

export function clearAllOpsDrafts(storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  for (const key of ALLOWED_OPS_DRAFT_KEYS) {
    try {
      store.removeItem(`${OPS_DRAFT_KEY_PREFIX}${key}`);
    } catch {
      // Ignore
    }
  }
}

export function readMockStaffPersonaId(storage?: StorageLike): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const val = store.getItem(MOCK_STAFF_PERSONA_KEY);
    if (!val || !STAFF_PERSONA_ID_PATTERN.test(val)) return null;
    return val;
  } catch {
    return null;
  }
}

export function writeMockStaffPersonaId(
  staffId: string | null,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (staffId && STAFF_PERSONA_ID_PATTERN.test(staffId)) {
      store.setItem(MOCK_STAFF_PERSONA_KEY, staffId);
    } else {
      store.removeItem(MOCK_STAFF_PERSONA_KEY);
    }
  } catch {
    // Ignore
  }
}
