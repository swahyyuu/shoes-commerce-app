const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WIB_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Format an integer IDR amount as Indonesian dot-separated Rupiah (e.g. `Rp 438.000`). */
export function formatIdr(amount: number): string {
  if (!Number.isInteger(amount)) {
    throw new RangeError(`IDR amount must be an integer, received ${amount}`);
  }
  const negative = amount < 0;
  const digits = Math.abs(amount).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return negative ? `-Rp ${grouped}` : `Rp ${grouped}`;
}

/**
 * Format a timestamp strictly in Asia/Jakarta (WIB) as `DD Mon YYYY`
 * or `DD Mon YYYY, HH:MM WIB` when `includeTime` is true.
 */
export function formatDateWib(
  input: Date | string | number,
  includeTime = false
): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date input: ${String(input)}`);
  }

  const parts = WIB_FORMATTER.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const day = get("day");
  const monthIdx = Number(get("month")) - 1;
  const month = MONTHS_SHORT[monthIdx];
  const year = get("year");

  if (!day || !month || !year) {
    throw new Error("Failed to format WIB date parts");
  }

  if (!includeTime) {
    return `${day} ${month} ${year}`;
  }

  const hour = get("hour");
  const minute = get("minute");
  return `${day} ${month} ${year}, ${hour}:${minute} WIB`;
}

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Format a date strictly in Asia/Jakarta (WIB) as `27 December 2026`. */
export function formatDateLongWib(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date input: ${String(input)}`);
  }
  const parts = WIB_FORMATTER.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const day = String(Number(get("day")));
  const monthIdx = Number(get("month")) - 1;
  const month = MONTHS_LONG[monthIdx];
  const year = get("year");
  if (!day || !month || !year) {
    throw new Error("Failed to format long WIB date parts");
  }
  return `${day} ${month} ${year}`;
}

/** Normalize a display title into a URL-safe lowercase hyphenated slug. */
export function slugify(value: string, fallback = "sneaker-model"): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

export interface PriceDisplay {
  currentPriceIdr: number;
  originalPriceIdr: number | null;
  discountPercent: number;
  savingsIdr: number;
  hasDiscount: boolean;
}

/** Compute authoritative MSRP vs. sale price display without inventing fake strikethrough prices. */
export function getPriceDisplay(input: {
  priceIdr: number;
  salePriceIdr?: number | null;
  compareAtPriceIdr?: number | null;
}): PriceDisplay {
  const currentPriceIdr =
    input.salePriceIdr != null && input.salePriceIdr > 0 && input.salePriceIdr < input.priceIdr
      ? input.salePriceIdr
      : input.priceIdr;

  const msrpCandidate =
    input.compareAtPriceIdr != null && input.compareAtPriceIdr > currentPriceIdr
      ? input.compareAtPriceIdr
      : input.salePriceIdr != null && input.salePriceIdr > 0 && input.priceIdr > input.salePriceIdr
        ? input.priceIdr
        : null;

  if (msrpCandidate === null || msrpCandidate <= currentPriceIdr) {
    return {
      currentPriceIdr,
      originalPriceIdr: null,
      discountPercent: 0,
      savingsIdr: 0,
      hasDiscount: false,
    };
  }

  const savingsIdr = msrpCandidate - currentPriceIdr;
  const discountPercent = Math.round((savingsIdr / msrpCandidate) * 100);
  return {
    currentPriceIdr,
    originalPriceIdr: msrpCandidate,
    discountPercent,
    savingsIdr,
    hasDiscount: discountPercent > 0,
  };
}

/** Normalize colorway text for duplicate detection (trim, collapse inner spaces, lowercase). */
export function normalizeColorKey(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface ProductPriceRange {
  minPriceIdr: number;
  maxPriceIdr: number;
  hasPriceRange: boolean;
}

/** Compute min/max effective integer IDR prices strictly across active variants. */
export function getProductPriceRange(
  variants: Array<{ priceIdr: number; salePriceIdr?: number | null; isActive?: boolean }>
): ProductPriceRange {
  const active = variants.filter((v) => v.isActive !== false);
  if (active.length === 0) {
    return { minPriceIdr: 0, maxPriceIdr: 0, hasPriceRange: false };
  }
  const effective = active.map((v) =>
    v.salePriceIdr != null && v.salePriceIdr > 0 && v.salePriceIdr < v.priceIdr
      ? v.salePriceIdr
      : v.priceIdr
  );
  const minPriceIdr = Math.min(...effective);
  const maxPriceIdr = Math.max(...effective);
  return {
    minPriceIdr,
    maxPriceIdr,
    hasPriceRange: minPriceIdr < maxPriceIdr,
  };
}
