export interface FilterChecklistOption {
  value: string;
  label: string;
  count?: number;
  swatch?: string;
}

interface FilterChecklistGroupProps {
  label: string;
  options: ReadonlyArray<FilterChecklistOption>;
  selected: readonly string[];
  onChange: (next: string[]) => void;
  testIdPrefix?: string;
  maxVisible?: number;
  columns?: "auto" | 1 | 2 | 3;
}

export function toggleChecklistValue(selected: readonly string[], value: string): string[] {
  return selected.includes(value)
    ? selected.filter((v) => v !== value)
    : [...selected, value];
}

export function parseMultiParam(raw: string | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "all" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function serializeMultiParam(values: readonly string[]): string {
  return values.filter((v) => v && v !== "all").join(",");
}

/**
 * Reusable accessible multi-select checklist group for Apply-gated portaled FilterPopover dialogs.
 * Renders options in compact responsive rows & columns (2–3 cols on desktop, 1 col on mobile).
 * Empty selection ([]) means "All" (OR within a dimension, AND across dimensions).
 */
export function FilterChecklistGroup({
  label,
  options,
  selected,
  onChange,
  testIdPrefix,
  maxVisible = 12,
  columns = "auto",
}: FilterChecklistGroupProps) {
  const scrollable = options.length > maxVisible;
  const hasLongLabel = options.some((opt) => opt.label.length > 22);
  const resolvedCols =
    columns === 1
      ? "grid-cols-1"
      : columns === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : columns === 3
          ? "grid-cols-1 sm:grid-cols-2 md:grid-cols-3"
          : hasLongLabel
            ? "grid-cols-1 sm:grid-cols-2"
            : "grid-cols-1 sm:grid-cols-2 md:grid-cols-3";

  return (
    <fieldset
      className="space-y-1.5 transition-none"
      data-testid={testIdPrefix ? `${testIdPrefix}-group` : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <legend className="font-semibold text-[12px] text-[var(--text-primary)]">{label}</legend>
        {selected.length > 0 && (
          <button
            type="button"
            data-testid={testIdPrefix ? `${testIdPrefix}-clear` : undefined}
            onClick={() => onChange([])}
            className="text-[11px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
          >
            Clear ({selected.length})
          </button>
        )}
      </div>
      <div
        data-grid-cols={hasLongLabel || columns === 2 ? "2" : columns === 1 ? "1" : "3"}
        className={`rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 transition-none ${
          scrollable ? "max-h-[188px] overflow-y-auto" : ""
        }`}
      >
        {options.length === 0 ? (
          <p className="py-1.5 px-1 text-[11.5px] text-[var(--text-muted)]">No options available</p>
        ) : (
          <div className={`grid ${resolvedCols} gap-1.5 transition-none`}>
            {options.map((opt) => {
              const checked = selected.includes(opt.value);
              return (
                <label
                  key={opt.value}
                  title={opt.label}
                  className={`min-w-0 flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-2.5 py-1.5 cursor-pointer select-none transition-none ${
                    checked
                      ? "border-[var(--brand-primary-aa)]/70 bg-[var(--bg-peach-soft)]/70"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      data-testid={testIdPrefix ? `${testIdPrefix}-${opt.value}` : undefined}
                      onChange={() => onChange(toggleChecklistValue(selected, opt.value))}
                      className="h-3.5 w-3.5 rounded accent-[var(--brand-primary-aa)] shrink-0 cursor-pointer"
                    />
                    {opt.swatch && (
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-[var(--border-strong)]"
                        style={{ backgroundColor: opt.swatch }}
                      />
                    )}
                    <span className="text-[12px] text-[var(--text-primary)] truncate">
                      {opt.label}
                    </span>
                  </span>
                  {opt.count !== undefined && (
                    <span className="text-[11px] font-mono-num text-[var(--text-muted)] shrink-0">
                      {opt.count}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        )}
      </div>
    </fieldset>
  );
}
