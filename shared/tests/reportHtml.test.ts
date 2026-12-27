import { describe, expect, it } from "vitest";
import { buildPrintableHtmlReport, escapeHtml, HTML_ESCAPE_MAP } from "../utils/reportHtml.js";

describe("shared reportHtml helper", () => {
  it("escapes all HTML special characters via HTML_ESCAPE_MAP", () => {
    expect(Object.keys(HTML_ESCAPE_MAP).sort()).toEqual(['"', "&", "'", "<", ">"]);
    expect(escapeHtml(`<script>alert("x&'y")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;"
    );
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(42)).toBe("42");
  });

  it("builds a standalone escaped HTML report with zero <script> tags", () => {
    const html = buildPrintableHtmlReport({
      title: `Coupon <script>Report</script>`,
      subtitle: "Non-PII promotional export",
      generatedAtWib: "27 Dec 2026, 14:30 WIB",
      summaryPairs: [{ label: "Active", value: 3 }],
      headers: ["Code", "Terms"],
      rows: [["ALPHA10", `<img src=x onerror=alert(1)>`]],
      footerNote: "Generated cleanly",
    });
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;Report&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("Geist Mono");
    expect(html).not.toContain("JetBrains Mono");
  });

  it("renders empty-state row when rows are empty", () => {
    const html = buildPrintableHtmlReport({
      title: "Empty Report",
      subtitle: "None",
      generatedAtWib: "27 Dec 2026, 14:30 WIB",
      summaryPairs: [],
      headers: ["A", "B", "C"],
      rows: [],
    });
    expect(html).toContain('colspan="3"');
    expect(html).toContain("No records in selected range.");
  });
});
