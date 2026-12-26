import { ChevronDown, Download, FileCode2, FileSpreadsheet, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type ExportFormat = "pdf" | "csv" | "html";

interface ExportFormatMenuProps {
  label: string;
  testId?: string;
  disabled?: boolean;
  onSelect: (format: ExportFormat) => void;
}

/**
 * Simplified single button opening a multi-format (.pdf, .csv, .html) export menu.
 */
export function ExportFormatMenu({
  label,
  testId,
  disabled = false,
  onSelect,
}: ExportFormatMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const items: Array<{ format: ExportFormat; title: string; hint: string; icon: typeof FileText }> = [
    { format: "pdf", title: "Export as .PDF", hint: "Printable formatted report", icon: FileText },
    { format: "csv", title: "Export as .CSV", hint: "Formula-safe spreadsheet", icon: FileSpreadsheet },
    { format: "html", title: "Export as .HTML", hint: "Standalone escaped report", icon: FileCode2 },
  ];

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        data-testid={testId}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={`${label} formats`}
          className="absolute right-0 mt-2 z-40 w-56 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 space-y-0.5"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.format}
                type="button"
                role="menuitem"
                data-testid={testId ? `${testId}-${item.format}` : undefined}
                onClick={() => {
                  setOpen(false);
                  onSelect(item.format);
                }}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-left flex items-start gap-2.5 cursor-pointer"
              >
                <Icon className="w-4 h-4 mt-0.5 text-[var(--brand-link-aa)] shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {item.title}
                  </span>
                  <span className="block text-[11px] text-[var(--text-muted)]">
                    {item.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
