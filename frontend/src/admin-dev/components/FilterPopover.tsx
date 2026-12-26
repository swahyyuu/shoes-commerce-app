import { Filter, MoreVertical, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

interface FilterPopoverProps {
  label?: string;
  title?: string;
  variant?: "default" | "kebab";
  activeCount: number;
  hasDraftChanges?: boolean;
  onOpen?: () => void;
  onApply?: () => void;
  onReset?: () => void;
  testId?: string;
  children: ReactNode;
}

/**
 * Single simplified Filter button (or vertical three-dots kebab button) + accessible popover.
 * Draft changes commit ONLY when "Apply" is clicked; Escape/outside click discards unapplied edits.
 */
export function FilterPopover({
  label = "Filters",
  title,
  variant = "default",
  activeCount,
  hasDraftChanges = false,
  onOpen,
  onApply,
  onReset,
  testId,
  children,
}: FilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dialogTitle = title ?? label;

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

  const toggleOpen = () => {
    if (!open) {
      onOpen?.();
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative inline-block">
      {variant === "kebab" ? (
        <button
          type="button"
          data-testid={testId}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggleOpen}
          className={`relative h-8 w-8 rounded-[var(--radius-md)] border inline-flex items-center justify-center cursor-pointer transition-colors ${
            activeCount > 0
              ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
          }`}
        >
          <MoreVertical className="w-4 h-4" aria-hidden="true" />
          {activeCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[var(--brand-primary-aa)] ring-2 ring-[var(--bg-elevated)]"
            />
          )}
        </button>
      ) : (
        <button
          type="button"
          data-testid={testId}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggleOpen}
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
      )}

      {open && (
        <div
          role="dialog"
          aria-label={dialogTitle}
          className="fixed inset-x-4 top-20 sm:inset-auto sm:top-auto sm:right-0 sm:absolute sm:mt-2 z-40 w-auto sm:w-[320px] max-h-[min(76vh,460px)] flex flex-col rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between gap-2 pb-2 shrink-0 border-b border-[var(--border-subtle)]">
            <h3 className="text-[13.5px] font-bold">{dialogTitle}</h3>
            <button
              type="button"
              aria-label={`Close ${dialogTitle}`}
              onClick={() => setOpen(false)}
              className="w-7 h-7 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto py-3 space-y-3 text-[12.5px] pr-0.5">
            {children}
          </div>
          <div className="pt-2.5 shrink-0 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
            {onReset ? (
              <button
                type="button"
                onClick={() => {
                  onReset();
                  setOpen(false);
                }}
                className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                disabled={activeCount === 0 && !hasDraftChanges}
              >
                Reset
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => {
                onApply?.();
                setOpen(false);
              }}
              className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
