export {
  buildPrintableHtmlReport,
  escapeHtml,
  HTML_ESCAPE_MAP,
  type PrintableHtmlReportInput,
  type ReportCellValue,
} from "@aus/shared/utils/reportHtml";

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
