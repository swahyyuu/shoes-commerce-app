import type { CsvCellValue } from "./csv";

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(val: CsvCellValue): string {
  const raw = val === null || val === undefined ? "" : String(val);
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export function buildPrintableHtmlReport(input: {
  title: string;
  subtitle: string;
  generatedAtWib: string;
  summaryPairs: Array<{ label: string; value: CsvCellValue }>;
  headers: string[];
  rows: CsvCellValue[][];
  footerNote?: string;
}): string {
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
          .map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
          .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(input.title)}</title>
<style>
  body { font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1c1917; background: #faf8f6; margin: 0; padding: 24px; }
  .sheet { max-width: 1120px; margin: 0 auto; background: #fff; border: 1px solid #e7e0da; border-radius: 12px; padding: 24px; }
  h1 { font-family: "Plus Jakarta Sans", "Inter", sans-serif; font-size: 22px; margin: 0 0 6px; }
  .meta { color: #57534e; font-size: 12.5px; margin: 0 0 18px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .kpi { background: #fdfaf7; border: 1px solid #e7e0da; border-radius: 8px; padding: 10px 12px; }
  .kpi-label { font-size: 11px; color: #57534e; font-weight: 600; text-transform: uppercase; }
  .kpi-value { font-family: "Geist Mono", ui-monospace, monospace; font-size: 15px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { background: #f8efe9; color: #44403c; text-align: left; padding: 8px 10px; border-bottom: 1px solid #dfd6ce; }
  td { padding: 8px 10px; border-bottom: 1px solid #efe9e3; font-variant-numeric: tabular-nums; }
  .empty { text-align: center; color: #78716c; padding: 18px; }
  .footer { margin-top: 14px; font-size: 11px; color: #78716c; }
</style>
</head>
<body>
  <main class="sheet">
    <h1>${escapeHtml(input.title)}</h1>
    <p class="meta">${escapeHtml(input.subtitle)} · Generated ${escapeHtml(input.generatedAtWib)}</p>
    <section class="kpis">${summaryHtml}</section>
    <table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
    ${input.footerNote ? `<p class="footer">${escapeHtml(input.footerNote)}</p>` : ""}
  </main>
</body>
</html>`;
}

export function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pdfEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a compact, valid single-page PDF-1.4 blob for @mock downloads.
 * Live mode uses server-side pdfkit binary streams.
 */
export function buildSimplePdfBlob(title: string, lines: string[]): Blob {
  const safeLines = [title, ...lines].slice(0, 42).map((l) => l.replace(/[^\x20-\x7E]/g, " "));
  const ops = [
    "BT",
    "/F1 14 Tf",
    "40 790 Td",
    `(${pdfEscape(safeLines[0] ?? "AUS Report")}) Tj`,
    "/F1 9 Tf",
    "0 -22 Td",
    ...safeLines.slice(1).flatMap((line) => [`(${pdfEscape(line)}) Tj`, "0 -14 Td"]),
    "ET",
  ].join("\n");

  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${ops.length} >> stream\n${ops}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}
