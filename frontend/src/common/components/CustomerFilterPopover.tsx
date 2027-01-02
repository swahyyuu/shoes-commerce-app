import { Filter, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MultiSelectFilterOption {
  value: string;
  label: string;
  count?: number;
}

interface CustomerFilterPopoverProps {
  label?: string;
  title?: string;
  sectionLabel?: string;
  options: ReadonlyArray<MultiSelectFilterOption>;
  selected: readonly string[];
  onApply: (next: string[]) => void;
  onReset?: () => void;
  testId?: string;
  optionTestIdPrefix?: string;
}

/**
 * House Pattern 1.5 Customer multi-select filter trigger & portaled modal/bottom-sheet.
 * - Desktop: centered dialog with 2-col checklist grid.
 * - Mobile (< 640px): bottom sheet with 2-col checklist grid and 0px horizontal overflow.
 * - Explicit transition-none guarantees J-27 d=0px tp=none instant portal mount parity.
 */
export function CustomerFilterPopover({
  label = "Filters",
  title = "Filter Options",
  sectionLabel = "Categories",
  options,
  selected,
  onApply,
  onReset,
  testId = "customer-filter-trigger",
  optionTestIdPrefix = "filter-opt",
}: CustomerFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([...selected]);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const closeAndRestoreFocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleToggleOpen = () => {
    if (!open) {
      setDraft([...selected]);
      setOpen(true);
    } else {
      closeAndRestoreFocus();
    }
  };

  const toggleValue = (val: string) => {
    setDraft((prev) =>
      prev.includes(val) ? prev.filter((item) => item !== val) : [...prev, val]
    );
  };

  const activeCount = selected.length;

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={handleToggleOpen}
        className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none whitespace-nowrap ${
          activeCount > 0
            ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
        }`}
      >
        <Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        {activeCount > 0 && (
          <span
            data-testid={`${testId}-count`}
            className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10.5px] font-mono-num inline-flex items-center justify-center"
          >
            {activeCount}
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            data-testid="customer-filter-backdrop"
            className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center sm:p-4 bg-[#15110F]/50 transition-none"
            onMouseDown={(e) => {
              const target = e.target as Node | null;
              if (!target || panelRef.current?.contains(target)) return;
              closeAndRestoreFocus();
            }}
          >
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              data-testid="customer-filter-portal"
              className="flex flex-col w-full sm:w-[min(560px,calc(100vw-32px))] max-h-[85vh] rounded-t-[var(--radius-xl)] sm:rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden transition-none"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              {/* Header */}
              <div className="px-4 sm:px-5 py-3.5 shrink-0 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-[var(--radius-md)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)] inline-flex items-center justify-center shrink-0">
                    <Filter className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 id={titleId} className="font-display text-[15px] font-bold truncate">
                      {title}
                    </h2>
                    <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                      Choose one or more options, then click Apply.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Close ${title}`}
                  onClick={closeAndRestoreFocus}
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-none"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* 2-Column Multi-Select Checklist Body (2-col on mobile bottom sheet & desktop) */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
                <fieldset className="space-y-2 transition-none">
                  <div className="flex items-center justify-between gap-2">
                    <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {sectionLabel}
                    </legend>
                    {draft.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDraft([])}
                        className="text-[11.5px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
                      >
                        Clear ({draft.length})
                      </button>
                    )}
                  </div>
                  <div
                    data-grid-cols="2"
                    className="grid grid-cols-2 gap-2 transition-none"
                  >
                    {options.map((opt) => {
                      const checked = draft.includes(opt.value);
                      return (
                        <label
                          key={opt.value}
                          className={`min-w-0 flex items-center justify-between gap-1.5 rounded-[var(--radius-md)] border px-2.5 py-2 cursor-pointer select-none transition-none ${
                            checked
                              ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)]/80"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)]"
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              data-testid={`${optionTestIdPrefix}-${opt.value}`}
                              onChange={() => toggleValue(opt.value)}
                              className="h-3.5 w-3.5 rounded accent-[var(--brand-primary-aa)] shrink-0 cursor-pointer"
                            />
                            <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                              {opt.label}
                            </span>
                          </span>
                          {opt.count !== undefined && opt.count > 0 && (
                            <span className="text-[11px] font-mono-num text-[var(--text-muted)] shrink-0">
                              {opt.count}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>

              {/* Sticky Footer */}
              <div className="px-4 sm:px-5 py-3 shrink-0 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  data-testid="customer-filter-reset"
                  disabled={activeCount === 0 && draft.length === 0}
                  onClick={() => {
                    setDraft([]);
                    if (onReset) {
                      onReset();
                    } else {
                      onApply([]);
                    }
                    closeAndRestoreFocus();
                  }}
                  className="h-9 px-3 rounded-[var(--radius-sm)] text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-40 transition-none"
                >
                  Reset
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="customer-filter-cancel"
                    onClick={closeAndRestoreFocus}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer transition-none"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="customer-filter-apply"
                    onClick={() => {
                      onApply(draft);
                      closeAndRestoreFocus();
                    }}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer transition-none"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export interface ActiveFilterChipItem {
  key: string;
  label: string;
  onRemove: () => void;
}

export function ActiveFilterChips({
  chips,
  onClearAll,
  testId = "active-filter-chips",
  clearAllTestId = "clear-all-filters",
}: {
  chips: ActiveFilterChipItem[];
  onClearAll: () => void;
  testId?: string;
  clearAllTestId?: string;
}) {
  if (chips.length === 0) return null;
  return (
    <div
      data-testid={testId}
      className="flex flex-wrap items-center gap-1.5"
    >
      {chips.map((chip) => (
        <span
          key={chip.key}
          data-testid={`filter-chip-${chip.key}`}
          className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1.5 rounded-full border border-[var(--brand-primary-aa)]/40 bg-[var(--bg-peach-soft)] text-[12px] font-medium text-[var(--text-primary)]"
        >
          <span>{chip.label}</span>
          <button
            type="button"
            aria-label={`Remove ${chip.label} filter`}
            data-testid={`remove-chip-${chip.key}`}
            onClick={chip.onRemove}
            className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-none"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      <button
        type="button"
        data-testid={clearAllTestId}
        onClick={onClearAll}
        className="h-7 px-2 text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
      >
        Clear all
      </button>
    </div>
  );
}
