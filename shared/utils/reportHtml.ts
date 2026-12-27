export type ReportCellValue = string | number | boolean | null | undefined;

export const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(val: ReportCellValue): string {
  const raw = val === null || val === undefined ? "" : String(val);
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export interface PrintableHtmlReportInput {
  title: string;
  subtitle: string;
  generatedAtWib: string;
  summaryPairs: Array<{ label: string; value: ReportCellValue }>;
  headers: string[];
  rows: ReportCellValue[][];
  footerNote?: string;
}

/**
 * Generates a standalone printable HTML report with strict entity escaping,
 * static CSS only, and zero <script> tags (safe with nosniff + attachment).
 */
export function buildPrintableHtmlReport(input: PrintableHtmlReportInput): string {
  const summaryHtml = input.summaryPairs
    .map(
      (item) =>
        `<div class="kpi"><div class="kpi-label">${escapeHtml(item.label)}</div><div class="kpi-value">${escapeHtml(item.value)}</div></div>`
    )
    .join("");

  const headerHtml = input.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const bodyHtml =
    input.rows.length === 0
      ? `<tr><td colspan="${Math.max(1, input.headers.length)}" class="empty">No records in selected range.</td></tr>`
      : input.rows
          .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
          .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(input.title)}</title>
<style>
  :root { color-scheme: light; }
  body { font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1c1917; background: #faf8f6; margin: 0; padding: 24px; line-height: 1.45; }
  .sheet { max-width: 1120px; margin: 0 auto; background: #ffffff; border: 1px solid #e7e0da; border-radius: 12px; padding: 24px; }
  h1 { font-family: "Plus Jakarta Sans", "Inter", sans-serif; font-size: 22px; margin: 0 0 6px; letter-spacing: -0.02em; }
  .meta { color: #57534e; font-size: 12.5px; margin: 0 0 18px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .kpi { background: #fdfaf7; border: 1px solid #e7e0da; border-radius: 8px; padding: 10px 12px; }
  .kpi-label { font-size: 11px; color: #57534e; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; }
  .kpi-value { font-family: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 15px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { background: #f8efe9; color: #44403c; text-align: left; padding: 8px 10px; border-bottom: 1px solid #dfd6ce; white-space: nowrap; }
  td { padding: 8px 10px; border-bottom: 1px solid #efe9e3; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #fcfaf8; }
  .empty { text-align: center; color: #78716c; padding: 18px; }
  .footer { margin-top: 14px; font-size: 11px; color: #78716c; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; border-radius: 0; padding: 0; } }
</style>
</head>
<body>
  <main class="sheet">
    <h1>${escapeHtml(input.title)}</h1>
    <p class="meta">${escapeHtml(input.subtitle)} · Generated ${escapeHtml(input.generatedAtWib)}</p>
    <section class="kpis">${summaryHtml}</section>
    <table>
      <thead><tr>${headerHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table>
    ${input.footerNote ? `<p class="footer">${escapeHtml(input.footerNote)}</p>` : ""}
  </main>
</body>
</html>`;
}
