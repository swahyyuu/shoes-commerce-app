import type { BrandOrigin } from "../contracts/common.js";

const ID_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function randomChars(alphabet: string, length: number): string {
  const out: string[] = [];
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  const buf = new Uint8Array(Math.max(length * 2, 16));

  while (out.length < length) {
    globalThis.crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < limit && out.length < length) {
        out.push(alphabet[byte % alphabet.length]!);
      }
    }
  }
  return out.join("");
}

/** Generate a cryptographically random non-sequential ID (default 21 chars). */
export function generateNonSequentialId(length = 21): string {
  if (!Number.isInteger(length) || length < 16 || length > 36) {
    throw new RangeError(`ID length must be between 16 and 36, got ${length}`);
  }
  return randomChars(ID_ALPHABET, length);
}

/** Generate a 19-digit CSPRNG numeric string with a non-zero leading digit. */
export function generateNumericId64(): string {
  const first = randomChars("123456789", 1);
  const rest = randomChars("0123456789", 18);
  return `${first}${rest}`;
}

/** Generate the two-layer unguessable public product ID pair. */
export function generatePublicProductIdPair(): { idA: string; idB: string } {
  return { idA: generateNumericId64(), idB: generateNumericId64() };
}

/** Generate a short unambiguous lookup code (e.g. `AUS-8K4P2M`). */
export function generateLookupCode(prefix = "AUS", length = 6): string {
  return `${prefix.toUpperCase()}-${randomChars(CODE_ALPHABET, length)}`;
}

/** Generate an uppercase alphanumeric SKU Base Code (`AUS-<BRAND3>-<CAT3>-<ALNUM4>`). */
export function generateAutoSkuBaseCode(input: {
  brand: string;
  category: string;
  suffix?: string;
}): string {
  const brandCode =
    input.brand.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "GEN";
  const catCode =
    input.category.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "SHU";
  const rawSuffix = input.suffix
    ? input.suffix.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)
    : randomChars(CODE_ALPHABET, 4);
  return `AUS-${brandCode}-${catCode}-${rawSuffix || randomChars(CODE_ALPHABET, 4)}`;
}

/** Build the Tokopedia-style two-layer product URL path. */
export function buildProductPath(
  origin: BrandOrigin,
  seoSlug: string,
  idA: string,
  idB: string
): string {
  return `/${origin}/${seoSlug}-${idA}-${idB}`;
}

/** Parse `{seoSlug}-{idA}-{idB}` strictly; returns null for tampered or sequential values. */
export function parseProductPathSlug(
  slugWithIds: string
): { seoSlug: string; idA: string; idB: string } | null {
  const match = slugWithIds.match(
    /^([a-z0-9]+(?:-[a-z0-9]+)*)-(\d{18,20})-(\d{18,20})$/
  );
  if (!match) return null;
  const [, seoSlug, idA, idB] = match;
  if (!seoSlug || !idA || !idB) return null;
  return { seoSlug, idA, idB };
}
