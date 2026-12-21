export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function resolveStorage(custom?: StorageLike): StorageLike | null {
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

/** Recursively strip object keys matching the caller-supplied sensitive pattern. */
export function sanitizeKeysByPattern<T>(value: T, pattern: RegExp): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeKeysByPattern(item, pattern)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (pattern.test(k)) continue;
    clean[k] = sanitizeKeysByPattern(v, pattern);
  }
  return clean as T;
}

export function readScopedDraft<T>(
  storageKey: string,
  fallback: T,
  sensitivePattern: RegExp,
  storage?: StorageLike
): T {
  const store = resolveStorage(storage);
  if (!store) return fallback;
  try {
    const raw = store.getItem(storageKey);
    if (!raw) return fallback;
    return sanitizeKeysByPattern(JSON.parse(raw) as T, sensitivePattern);
  } catch {
    return fallback;
  }
}

export function writeScopedDraft<T>(
  storageKey: string,
  value: T,
  sensitivePattern: RegExp,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(storageKey, JSON.stringify(sanitizeKeysByPattern(value, sensitivePattern)));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function removeScopedKey(storageKey: string, storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(storageKey);
  } catch {
    // Ignore
  }
}

export function clearScopedPrefix(
  prefix: string,
  keys: readonly string[],
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  for (const key of keys) {
    try {
      store.removeItem(`${prefix}${key}`);
    } catch {
      // Ignore
    }
  }
}

export function readValidatedKey(
  storageKey: string,
  pattern: RegExp,
  storage?: StorageLike
): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const val = store.getItem(storageKey);
    if (!val || !pattern.test(val)) return null;
    return val;
  } catch {
    return null;
  }
}

export function writeValidatedKey(
  storageKey: string,
  value: string | null,
  pattern: RegExp,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (value && pattern.test(value)) {
      store.setItem(storageKey, value);
    } else {
      store.removeItem(storageKey);
    }
  } catch {
    // Ignore
  }
}
