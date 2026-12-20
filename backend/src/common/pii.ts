/** Normalize Indonesian mobile numbers (`08...` -> `+628...`), stripping spaces/hyphens. */
export function normalizeIndonesianPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s-]/g, "");
  if (cleaned.startsWith("08")) return `+62${cleaned.slice(1)}`;
  return cleaned;
}

export function maskEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.indexOf("@");
  if (at <= 0) return "***";
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  return `${local[0] ?? "*"}***@${domain}`;
}

export function maskPhone(phone: string): string {
  const normalized = normalizeIndonesianPhone(phone);
  if (normalized.length <= 8) return `${normalized.slice(0, 3)}****`;
  return `${normalized.slice(0, 4)}****${normalized.slice(-4)}`;
}

export function summarizeIp(ip: string | undefined): string {
  if (!ip) return "127.0.0.1";
  const first = ip.split(",")[0]?.trim() ?? "";
  return first.slice(0, 64) || "127.0.0.1";
}

/** Escape SQL LIKE/ILIKE wildcard characters so user input matches literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
