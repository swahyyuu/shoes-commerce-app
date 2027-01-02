import { Filter, MoreVertical, X } from "lucide-react";
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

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

interface FilterSectionMeta {
  index: number;
  label: string;
  selectedCount: number;
  node: ReactNode;
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node).trim();
  if (Array.isArray(node)) {
    for (const item of node) {
      const text = extractNodeText(item);
      if (text) return text;
    }
  }
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return extractNodeText(props.children);
  }
  return "";
}

function inspectChildSection(child: ReactNode, idx: number): FilterSectionMeta {
  if (!isValidElement(child)) {
    return { index: idx, label: `Filter ${idx + 1}`, selectedCount: 0, node: child };
  }
  const el = child as ReactElement<{
    label?: unknown;
    selected?: unknown;
    children?: ReactNode;
    className?: string;
    "data-filter-section"?: string;
    "aria-label"?: string;
  }>;
  const explicitLabel =
    typeof el.props["data-filter-section"] === "string"
      ? el.props["data-filter-section"]
      : typeof el.props.label === "string"
        ? el.props.label
        : null;

  const selectedCount = Array.isArray(el.props.selected) ? el.props.selected.length : 0;

  if (explicitLabel) {
    return { index: idx, label: explicitLabel, selectedCount, node: child };
  }

  // Detect date-range grids (two <input type="date"> fields side by side)
  const rawHtmlHint = JSON.stringify(el.props.children ?? "", (_k, v) =>
    typeof v === "function" || typeof v === "symbol" ? undefined : v
  );
  if (
    rawHtmlHint.includes('"type":"date"') ||
    /date range|from date|to date/i.test(extractNodeText(el.props.children))
  ) {
    return { index: idx, label: "Date Range", selectedCount: 0, node: child };
  }

  const derived = extractNodeText(el.props.children);
  const shortLabel = derived
    ? derived.split(/\n|\s{2,}/)[0]!.slice(0, 28)
    : `Section ${idx + 1}`;
  return {
    index: idx,
    label: shortLabel || `Section ${idx + 1}`,
    selectedCount,
    node: child,
  };
}

/**
 * Shared Filter trigger (compact "Filters" button or vertical three-dots kebab)
 * opening an independent, centered, 2-column split pop-up modal screen portaled to document.body.
 * Draft changes commit ONLY when "Apply" is clicked; Cancel / Escape / backdrop click discards drafts.
 * Explicit transition-none guarantees 0px first-frame jump and instant mount.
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
  const [activeSectionIdx, setActiveSectionIdx] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const titleId = useId();
  const dialogTitle = title ?? label;

  const sections = useMemo<FilterSectionMeta[]>(() => {
    const items = Children.toArray(children).filter(
      (c) => c !== null && c !== undefined && typeof c !== "boolean"
    );
    return items.map((child, idx) => inspectChildSection(child, idx));
  }, [children]);

  const draftSelectedTotal = useMemo(
    () => sections.reduce((sum, s) => sum + s.selectedCount, 0),
    [sections]
  );

  const displayCount = Math.max(draftSelectedTotal, activeCount);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Let nested autocomplete listbox handle Escape first if open
        if (document.querySelector('[data-portal-popover-ignore="true"]')) return;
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

  const toggleOpen = () => {
    if (!open) {
      onOpen?.();
      setActiveSectionIdx(0);
      setOpen(true);
    } else {
      closeAndRestoreFocus();
    }
  };

  const jumpToSection = (idx: number) => {
    setActiveSectionIdx(idx);
    const el = sectionRefs.current[idx];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div className="relative inline-block">
      {variant === "kebab" ? (
        <button
          ref={triggerRef}
          type="button"
          data-testid={testId}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggleOpen}
          className={`relative h-8 w-8 rounded-[var(--radius-md)] border inline-flex items-center justify-center cursor-pointer transition-none ${
            activeCount > 0
              ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
          }`}
        >
          <MoreVertical className="w-4 h-4" aria-hidden="true" />
          {activeCount > 0 && (
            <span
              data-testid={testId ? `${testId}-count` : undefined}
              className="absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[9.5px] font-mono-num font-bold inline-flex items-center justify-center ring-2 ring-[var(--bg-elevated)]"
            >
              {activeCount}
            </span>
          )}
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          data-testid={testId}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggleOpen}
          className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none whitespace-nowrap ${
            activeCount > 0
              ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
          }`}
        >
          <Filter className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{label}</span>
          {activeCount > 0 && (
            <span
              data-testid={testId ? `${testId}-count` : undefined}
              className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10.5px] font-mono-num inline-flex items-center justify-center"
            >
              {activeCount}
            </span>
          )}
        </button>
      )}

      {open &&
        createPortal(
          <div
            data-testid="filter-modal-backdrop"
            className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 bg-[#15110F]/50 transition-none"
            onMouseDown={(e) => {
              const target = e.target as Element | null;
              if (!target) return;
              if (
                panelRef.current?.contains(target) ||
                target.closest('[data-portal-popover-ignore="true"]')
              ) {
                return;
              }
              closeAndRestoreFocus();
            }}
          >
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              data-testid="filter-popover-portal"
              className="flex flex-col w-[calc(100vw-16px)] sm:w-[min(820px,calc(100vw-32px))] max-h-[90vh] sm:max-h-[min(86vh,720px)] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden transition-none"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              {/* Sticky Top Header */}
              <div className="px-4 sm:px-5 py-3.5 shrink-0 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 bg-[var(--bg-elevated)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-[var(--radius-md)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)] inline-flex items-center justify-center shrink-0">
                    <Filter className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 id={titleId} className="text-[15px] font-bold truncate">
                      {dialogTitle}
                    </h2>
                    <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                      Select filters below and click Apply to update results.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Close ${dialogTitle}`}
                  onClick={closeAndRestoreFocus}
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer shrink-0 transition-none"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Responsive 2-Column Split Body (stacked on < 640px mobile) */}
              <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
                {/* Left Navigation Rail / Mobile Horizontal Section Pills */}
                <aside
                  aria-label="Filter sections"
                  className="sm:w-[220px] shrink-0 bg-[var(--bg-surface)]/70 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] flex flex-col sm:justify-between overflow-hidden"
                >
                  <div className="p-2.5 sm:p-3 flex sm:flex-col gap-1.5 overflow-x-auto sm:overflow-y-auto">
                    {sections.map((sec) => {
                      const isActive = activeSectionIdx === sec.index;
                      return (
                        <button
                          key={sec.index}
                          type="button"
                          onClick={() => jumpToSection(sec.index)}
                          className={`shrink-0 sm:w-full px-2.5 py-2 rounded-[var(--radius-md)] text-left text-[12px] font-semibold flex items-center justify-between gap-2 cursor-pointer transition-none whitespace-nowrap ${
                            isActive
                              ? "bg-[var(--bg-elevated)] text-[var(--brand-link-aa)] border border-[var(--brand-primary-aa)]/40"
                              : "border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="truncate">{sec.label}</span>
                          {sec.selectedCount > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10px] font-mono-num inline-flex items-center justify-center shrink-0">
                              {sec.selectedCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="hidden sm:block px-3.5 py-3 border-t border-[var(--border-subtle)] space-y-2 text-[11.5px]">
                    <p className="font-mono-num text-[var(--text-secondary)]">
                      <strong className="text-[var(--text-primary)]">{displayCount}</strong>{" "}
                      {displayCount === 1 ? "filter" : "filters"} selected
                    </p>
                    {onReset && (activeCount > 0 || hasDraftChanges || draftSelectedTotal > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          onReset();
                          closeAndRestoreFocus();
                        }}
                        className="text-[11.5px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
                      >
                        Clear All Draft
                      </button>
                    )}
                  </div>
                </aside>

                {/* Right Independently Scrollable Filter Controls Pane */}
                <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 text-[12.5px] bg-[var(--bg-elevated)]">
                  {sections.map((sec) => (
                    <div
                      key={sec.index}
                      ref={(el) => {
                        sectionRefs.current[sec.index] = el;
                      }}
                      data-filter-section-idx={sec.index}
                      className="scroll-mt-3"
                    >
                      {sec.node}
                    </div>
                  ))}
                </div>
              </div>

              {/* Sticky Bottom Footer */}
              <div className="px-4 sm:px-5 py-3 shrink-0 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]">
                {onReset ? (
                  <button
                    type="button"
                    onClick={() => {
                      onReset();
                      closeAndRestoreFocus();
                    }}
                    className="h-9 px-3 rounded-[var(--radius-sm)] text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-40 transition-none"
                    disabled={activeCount === 0 && !hasDraftChanges && draftSelectedTotal === 0}
                  >
                    Reset
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeAndRestoreFocus}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer transition-none"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onApply?.();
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
