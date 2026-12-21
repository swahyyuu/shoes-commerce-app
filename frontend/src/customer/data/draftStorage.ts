export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const DRAFT_KEY_PREFIX = "aus:customer:draft:";

export const ALLOWED_DRAFT_KEYS = [
  "cart",
  "checkout",
  "chatDraft",
  "wishlist",
  "stockAlerts",
] as const;

export type DraftKey = (typeof ALLOWED_DRAFT_KEYS)[number];

// shortcut: Stage 1 mock customer ID for F5 session persistence; replaced by HttpOnly session cookie in Stage 2
export const MOCK_SESSION_ID_KEY = "aus:customer:mock-session-id";

export const SENSITIVE_KEY_PATTERN =
  /(pin|otp|pass(word|wd|key)?|secret|token|auth(orization)?|cookie|totp|private.?key|cvv|pan)/i;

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

/** Recursively strip any key whose name matches sensitive credential/token patterns. */
export function sanitizeDraftPayload<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDraftPayload(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    clean[k] = sanitizeDraftPayload(v);
  }
  return clean as T;
}

export function readDraft<T>(
  key: DraftKey,
  fallback: T,
  storage?: StorageLike
): T {
  const store = resolveStorage(storage);
  if (!store) return fallback;
  try {
    const raw = store.getItem(`${DRAFT_KEY_PREFIX}${key}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return sanitizeDraftPayload(parsed);
  } catch {
    return fallback;
  }
}

export function writeDraft<T>(
  key: DraftKey,
  value: T,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const sanitized = sanitizeDraftPayload(value);
    store.setItem(`${DRAFT_KEY_PREFIX}${key}`, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearDraft(key: DraftKey, storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(`${DRAFT_KEY_PREFIX}${key}`);
  } catch {
    // Ignore
  }
}

export function clearAllCustomerDrafts(storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  for (const key of ALLOWED_DRAFT_KEYS) {
    try {
      store.removeItem(`${DRAFT_KEY_PREFIX}${key}`);
    } catch {
      // Ignore
    }
  }
}

export function readMockSessionId(storage?: StorageLike): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const val = store.getItem(MOCK_SESSION_ID_KEY);
    if (!val || !/^cst_[A-Za-z0-9_-]{12,32}$/.test(val)) return null;
    return val;
  } catch {
    return null;
  }
}

export function writeMockSessionId(
  customerId: string | null,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (customerId && /^cst_[A-Za-z0-9_-]{12,32}$/.test(customerId)) {
      store.setItem(MOCK_SESSION_ID_KEY, customerId);
    } else {
      store.removeItem(MOCK_SESSION_ID_KEY);
    }
  } catch {
    // Ignore
  }
}
