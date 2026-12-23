import { describe, expect, it } from "vitest";
import {
  MAX_RECENT_SEARCHES,
  RECENT_SEARCHES_KEY,
  addRecentSearch,
  clearRecentSearches,
  readRecentSearches,
  removeRecentSearch,
} from "@customer/data/recentSearches";
import { createMemoryStorage } from "../../helpers/memoryStorage";

describe("recentSearches localStorage helper", () => {
  it("returns empty array when storage is empty or contains corrupt JSON", () => {
    const store = createMemoryStorage();
    expect(readRecentSearches(store)).toEqual([]);

    store.setItem(RECENT_SEARCHES_KEY, "{not-valid-json");
    expect(readRecentSearches(store)).toEqual([]);

    store.setItem(RECENT_SEARCHES_KEY, JSON.stringify({ nope: true }));
    expect(readRecentSearches(store)).toEqual([]);

    store.setItem(RECENT_SEARCHES_KEY, JSON.stringify([42, null, "  ", "Vans"]));
    expect(readRecentSearches(store)).toEqual(["Vans"]);
  });

  it("dedupes case-insensitively, promotes newest first, ignores blanks, and caps at 6", () => {
    const store = createMemoryStorage();
    addRecentSearch("   ", store);
    expect(readRecentSearches(store)).toEqual([]);

    for (const term of [
      "Air Force",
      "Superstar",
      "Vans",
      "Salomon",
      "Timberland",
      "Compass",
      "New Balance",
    ]) {
      addRecentSearch(term, store);
    }

    const capped = readRecentSearches(store);
    expect(capped).toHaveLength(MAX_RECENT_SEARCHES);
    expect(capped[0]).toBe("New Balance");
    expect(capped).not.toContain("Air Force");

    addRecentSearch("vans", store);
    const deduped = readRecentSearches(store);
    expect(deduped).toHaveLength(MAX_RECENT_SEARCHES);
    expect(deduped[0]).toBe("vans");
    expect(deduped.filter((x) => x.toLowerCase() === "vans")).toHaveLength(1);
  });

  it("removes individual terms and clears all terms cleanly", () => {
    const store = createMemoryStorage();
    addRecentSearch("Nike", store);
    addRecentSearch("Puma", store);
    addRecentSearch("Adidas", store);

    expect(removeRecentSearch("puma", store)).toEqual(["Adidas", "Nike"]);
    expect(readRecentSearches(store)).toEqual(["Adidas", "Nike"]);

    expect(clearRecentSearches(store)).toEqual([]);
    expect(store.getItem(RECENT_SEARCHES_KEY)).toBeNull();
  });
});
