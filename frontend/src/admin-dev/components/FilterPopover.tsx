import { Filter, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

interface FilterPopoverProps {
  label?: string;
  activeCount: number;
  onReset?: () => void;
  testId?: string;
  children: ReactNode;
}

/**
 * Single simplified Filter button + accessible popover consolidating multi-dropdown bars.
 * Dismisses on Escape or outside pointer click; keeps 0px horizontal overflow on mobile.
 */
export function FilterPopover({
  label = "Filters",
  activeCount,
  onReset,
  testId,
  children,
}: FilterPopoverProps) {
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

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        data-testid={testId}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
          activeCount > 0
            ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
        }`}
      >
        <Filter className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{label}</span>
        {activeCount > 0 && (
          <span className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10.5px] font-mono-num inline-flex items-center justify-center">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="absolute right-0 mt-2 z-40 w-[min(320px,calc(100vw-2rem))] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 space-y-3"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <h3 className="text-[13.5px] font-bold">{label}</h3>
            <button
              type="button"
              aria-label={`Close ${label}`}
              onClick={() => setOpen(false)}
              className="w-7 h-7 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="space-y-3 text-[12.5px]">{children}</div>
          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
            {onReset ? (
              <button
                type="button"
                onClick={onReset}
                className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                disabled={activeCount === 0}
              >
                Reset
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
