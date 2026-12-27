import { Filter, MoreVertical, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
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

interface PopoverCoords {
  width: number;
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;
const MAX_POPOVER_WIDTH = 320;
const MAX_POPOVER_HEIGHT = 460;

/**
 * Single simplified Filter button (or vertical three-dots kebab button) + viewport-portaled popover.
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
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dialogTitle = title ?? label;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(MAX_POPOVER_WIDTH, Math.max(200, vw - VIEWPORT_MARGIN * 2));
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.right - width, vw - width - VIEWPORT_MARGIN)
    );

    const spaceBelow = Math.max(120, vh - rect.bottom - TRIGGER_GAP - VIEWPORT_MARGIN);
    const spaceAbove = Math.max(120, rect.top - TRIGGER_GAP - VIEWPORT_MARGIN);
    const naturalHeight = panelRef.current?.scrollHeight || 340;
    const desiredHeight = Math.min(MAX_POPOVER_HEIGHT, naturalHeight);
    const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;

    if (openUp) {
      const maxHeight = Math.min(MAX_POPOVER_HEIGHT, spaceAbove);
      const bottom = Math.max(
        VIEWPORT_MARGIN,
        Math.min(vh - rect.top + TRIGGER_GAP, vh - maxHeight - VIEWPORT_MARGIN)
      );
      setCoords({ width, left, bottom, maxHeight });
    } else {
      const maxHeight = Math.min(MAX_POPOVER_HEIGHT, spaceBelow);
      const top = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rect.bottom + TRIGGER_GAP, vh - maxHeight - VIEWPORT_MARGIN)
      );
      setCoords({ width, left, top, maxHeight });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (
        containerRef.current?.contains(target) ||
        panelRef.current?.contains(target) ||
        target.closest('[data-portal-popover-ignore="true"]')
      ) {
        return;
      }
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (
        target &&
        (panelRef.current?.contains(target) ||
          (target instanceof Element && target.closest('[data-portal-popover-ignore="true"]')))
      ) {
        return;
      }
      updatePosition();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, updatePosition]);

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
          ref={triggerRef}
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
          ref={triggerRef}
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

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            data-testid="filter-popover-portal"
            aria-label={dialogTitle}
            className="fixed z-[75] flex flex-col rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 text-[var(--text-primary)]"
            style={{
              width: coords?.width ?? Math.min(MAX_POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2),
              left: coords?.left ?? VIEWPORT_MARGIN,
              top: coords?.top,
              bottom: coords?.bottom,
              maxHeight: coords?.maxHeight ?? Math.min(MAX_POPOVER_HEIGHT, window.innerHeight - VIEWPORT_MARGIN * 2),
              visibility: coords ? "visible" : "hidden",
              boxShadow: "var(--shadow-modal)",
            }}
          >
            <div className="flex items-center justify-between gap-2 pb-2 shrink-0 border-b border-[var(--border-subtle)]">
              <h3 className="text-[13.5px] font-bold">{dialogTitle}</h3>
              <button
                type="button"
                aria-label={`Close ${dialogTitle}`}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className="w-7 h-7 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto py-3 space-y-3 text-[12.5px] pr-0.5">
              {children}
            </div>
            <div className="pt-2.5 shrink-0 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]">
              {onReset ? (
                <button
                  type="button"
                  onClick={() => {
                    onReset();
                    setOpen(false);
                    triggerRef.current?.focus();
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
                  triggerRef.current?.focus();
                }}
                className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
