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
