import { Filter, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface MultiSelectFilterOption {
  value: string;
  label: string;
  count?: number;
}

export interface MultiSelectFilterGroup {
  key: string;
  label: string;
  options: ReadonlyArray<MultiSelectFilterOption>;
  selectionMode?: "multi" | "single";
  optionTestIdPrefix?: string;
  desktopCols?: 2 | 3;
}

interface CustomerFilterPopoverBaseProps {
  label?: string;
  title?: string;
  testId?: string;
  showZeroCounts?: boolean;
  extraActiveCount?: number;
  extraContent?: ReactNode;
  onReset?: () => void;
}

interface SingleGroupProps extends CustomerFilterPopoverBaseProps {
  groups?: undefined;
  sectionLabel?: string;
  options: ReadonlyArray<MultiSelectFilterOption>;
  selected: readonly string[];
  onApply: (next: string[]) => void;
  optionTestIdPrefix?: string;
  selectedByGroup?: undefined;
  onApplyGroups?: undefined;
  onDraftGroupsChange?: undefined;
}

interface MultiGroupProps extends CustomerFilterPopoverBaseProps {
  groups: ReadonlyArray<MultiSelectFilterGroup>;
  selectedByGroup: Record<string, readonly string[]>;
  onApplyGroups: (next: Record<string, string[]>) => void;
  onDraftGroupsChange?: (draft: Record<string, string[]>) => void;
  sectionLabel?: undefined;
  options?: undefined;
  selected?: undefined;
  onApply?: undefined;
  optionTestIdPrefix?: undefined;
}

export type CustomerFilterPopoverProps = SingleGroupProps | MultiGroupProps;

function cloneGroupSelection(
  groups: ReadonlyArray<MultiSelectFilterGroup>,
  src: Record<string, readonly string[]>
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const g of groups) {
    out[g.key] = [...(src[g.key] ?? [])];
  }
  return out;
}

/**
 * House Pattern 1.5 Customer multi-select filter trigger & portaled modal/bottom-sheet.
 * - Desktop: centered dialog with 2-3 column checklist grids.
 * - Mobile (< 640px): bottom sheet with 2-col checklist grid and 0px horizontal overflow.
 * - Explicit transition-none guarantees J-27 d=0px tp=none instant portal mount parity.
 */
export function CustomerFilterPopover(props: CustomerFilterPopoverProps) {
  const {
    label = "Filters",
    title = "Filter Options",
    testId = "customer-filter-trigger",
    showZeroCounts = false,
    extraActiveCount = 0,
    extraContent,
    onReset,
  } = props;

  const isMultiGroup = Array.isArray(props.groups);
  const resolvedGroups = useMemo<ReadonlyArray<MultiSelectFilterGroup>>(() => {
    if (props.groups) return props.groups;
    return [
      {
        key: "default",
        label: props.sectionLabel ?? "Categories",
        options: props.options,
        optionTestIdPrefix: props.optionTestIdPrefix ?? "filter-opt",
        desktopCols: 2,
      },
    ];
  }, [props]);

  const currentSelection = useMemo<Record<string, readonly string[]>>(() => {
    if (props.groups) return props.selectedByGroup;
    return { default: props.selected };
  }, [props]);

  const [open, setOpen] = useState(false);
  const [draftByGroup, setDraftByGroup] = useState<Record<string, string[]>>(() =>
    cloneGroupSelection(resolvedGroups, currentSelection)
  );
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
      const nextDraft = cloneGroupSelection(resolvedGroups, currentSelection);
      setDraftByGroup(nextDraft);
      if (isMultiGroup) {
        props.onDraftGroupsChange?.(nextDraft);
      }
      setOpen(true);
    } else {
      closeAndRestoreFocus();
    }
  };

  const toggleGroupValue = (group: MultiSelectFilterGroup, val: string) => {
    setDraftByGroup((prev) => {
      const curr = prev[group.key] ?? [];
      let nextVals: string[];
      if (group.selectionMode === "single") {
        nextVals = curr.includes(val) ? [] : [val];
      } else {
        nextVals = curr.includes(val) ? curr.filter((item) => item !== val) : [...curr, val];
      }
      const nextAll = { ...prev, [group.key]: nextVals };
      if (isMultiGroup) {
        props.onDraftGroupsChange?.(nextAll);
      }
      return nextAll;
    });
  };

  const clearGroup = (groupKey: string) => {
    setDraftByGroup((prev) => {
      const nextAll = { ...prev, [groupKey]: [] };
      if (isMultiGroup) {
        props.onDraftGroupsChange?.(nextAll);
      }
      return nextAll;
    });
  };

  const activeCount = useMemo(() => {
    let total = extraActiveCount;
    for (const g of resolvedGroups) {
      total += (currentSelection[g.key] ?? []).length;
    }
    return total;
  }, [resolvedGroups, currentSelection, extraActiveCount]);

  const draftCount = useMemo(() => {
    let total = extraActiveCount;
    for (const g of resolvedGroups) {
      total += (draftByGroup[g.key] ?? []).length;
    }
    return total;
  }, [resolvedGroups, draftByGroup, extraActiveCount]);

  const hasThreeColGroup = resolvedGroups.some((g) => g.desktopCols === 3);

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
              className={`flex flex-col w-full ${
                hasThreeColGroup
                  ? "sm:w-[min(760px,calc(100vw-32px))]"
                  : isMultiGroup
                    ? "sm:w-[min(640px,calc(100vw-32px))]"
                    : "sm:w-[min(560px,calc(100vw-32px))]"
              } max-h-[85vh] rounded-t-[var(--radius-xl)] sm:rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden transition-none`}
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

              {/* Multi-Column Multi-Select Checklist Body (2-col mobile bottom sheet, 2-3 col desktop) */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
                {resolvedGroups.map((group) => {
                  const groupDraft = draftByGroup[group.key] ?? [];
                  const prefix = group.optionTestIdPrefix ?? `filter-${group.key}`;
                  const colClass =
                    group.desktopCols === 3
                      ? "grid-cols-2 md:grid-cols-3"
                      : "grid-cols-2";
                  return (
                    <fieldset
                      key={group.key}
                      data-testid={`filter-group-${group.key}`}
                      className="space-y-2 transition-none"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <legend className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                          {group.label}
                        </legend>
                        {groupDraft.length > 0 && (
                          <button
                            type="button"
                            data-testid={`filter-group-clear-${group.key}`}
                            onClick={() => clearGroup(group.key)}
                            className="text-[11.5px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
                          >
                            Clear ({groupDraft.length})
                          </button>
                        )}
                      </div>
                      <div
                        data-grid-cols={group.desktopCols === 3 ? "3" : "2"}
                        className={`grid ${colClass} gap-2 transition-none`}
                      >
                        {group.options.map((opt) => {
                          const checked = groupDraft.includes(opt.value);
                          const showCount =
                            opt.count !== undefined && (showZeroCounts || opt.count > 0);
                          return (
                            <label
                              key={opt.value}
                              title={opt.label}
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
                                  data-testid={`${prefix}-${opt.value}`}
                                  onChange={() => toggleGroupValue(group, opt.value)}
                                  className="h-3.5 w-3.5 rounded accent-[var(--brand-primary-aa)] shrink-0 cursor-pointer"
                                />
                                <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                                  {opt.label}
                                </span>
                              </span>
                              {showCount && (
                                <span
                                  data-testid={`${prefix}-${opt.value}-count`}
                                  className={`text-[11px] font-mono-num shrink-0 ${
                                    opt.count === 0
                                      ? "text-[var(--text-muted)] opacity-60"
                                      : "text-[var(--text-muted)]"
                                  }`}
                                >
                                  {opt.count}
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  );
                })}
                {extraContent}
              </div>

              {/* Sticky Footer */}
              <div className="px-4 sm:px-5 py-3 shrink-0 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  data-testid="customer-filter-reset"
                  disabled={activeCount === 0 && draftCount === 0}
                  onClick={() => {
                    const empty: Record<string, string[]> = {};
                    for (const g of resolvedGroups) empty[g.key] = [];
                    setDraftByGroup(empty);
                    if (isMultiGroup) {
                      props.onDraftGroupsChange?.(empty);
                    }
                    if (onReset) {
                      onReset();
                    } else if (props.groups) {
                      props.onApplyGroups(empty);
                    } else {
                      props.onApply([]);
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
                      if (props.groups) {
                        props.onApplyGroups(draftByGroup);
                      } else {
                        props.onApply(draftByGroup.default ?? []);
                      }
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
