import { resolveStorage, type StorageLike } from "@common/utils/storage";

export const RECENT_SEARCHES_KEY = "aus_recent_searches";
export const MAX_RECENT_SEARCHES = 6;

function normalizeTerms(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_RECENT_SEARCHES) break;
  }
  return out;
}

export function readRecentSearches(storage?: StorageLike): string[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    return normalizeTerms(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function addRecentSearch(query: string, storage?: StorageLike): string[] {
  const trimmed = query.trim();
  const current = readRecentSearches(storage);
  if (!trimmed) return current;
  const next = normalizeTerms([trimmed, ...current]);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }
  return next;
}

export function removeRecentSearch(query: string, storage?: StorageLike): string[] {
  const needle = query.trim().toLowerCase();
  const next = readRecentSearches(storage).filter(
    (item) => item.toLowerCase() !== needle
  );
  const store = resolveStorage(storage);
  if (store) {
    try {
      if (next.length === 0) store.removeItem(RECENT_SEARCHES_KEY);
      else store.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

export function clearRecentSearches(storage?: StorageLike): string[] {
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // Ignore
    }
  }
  return [];
}
