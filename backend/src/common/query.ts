import { z } from "zod";

/**
 * Parses comma-separated (?status=a,b), repeated (?status=a&status=b),
 * or legacy single-value (?status=a) query parameters into a deduplicated array.
 * Returns undefined when absent or empty (meaning "All").
 */
export function parseMultiQueryParam(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const parts = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (typeof part !== "string") continue;
    for (const token of part.split(",")) {
      const trimmed = token.trim();
      if (!trimmed || trimmed === "all") continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Zod schema accepting single string, comma-separated string, or repeated string array,
 * validating every element strictly against the provided schema/enum.
 */
export function multiQueryEnumSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.preprocess(
    (val) => parseMultiQueryParam(val),
    z.array(itemSchema).max(50).optional()
  );
}
