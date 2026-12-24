export type CsvCellValue = string | number | boolean | null | undefined;

/**
 * Neutralize spreadsheet formula injection on string cells starting with
 * =, +, -, @, \t, or \r, then RFC-4180 quote when needed.
 */
export function sanitizeCsvCell(val: CsvCellValue): string {
  const raw = val === null || val === undefined ? "" : String(val);
  const safe =
    typeof val === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsv(headers: string[], rows: CsvCellValue[][]): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(",");
  const dataLines = rows.map((row) => row.map((c) => sanitizeCsvCell(c)).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
