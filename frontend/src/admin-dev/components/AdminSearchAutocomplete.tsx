import { Search, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

export interface AutocompleteSuggestion {
  id: string;
  value: string;
  label: string;
  meta?: string;
  keywords?: string[];
}

interface AdminSearchAutocompleteProps {
  value: string;
  onChange: (next: string) => void;
  onSelect?: (item: AutocompleteSuggestion) => void;
  suggestions: AutocompleteSuggestion[];
  placeholder?: string;
  ariaLabel: string;
  testId?: string;
  className?: string;
  inputClassName?: string;
  maxSuggestions?: number;
  compact?: boolean;
  disabled?: boolean;
}

interface ListCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const VIEWPORT_MARGIN = 8;
const LIST_GAP = 4;
const MAX_LIST_HEIGHT = 264;

function computeListCoords(input: HTMLInputElement): ListCoords {
  const rect = input.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(rect.width, 220), vw - VIEWPORT_MARGIN * 2);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, vw - width - VIEWPORT_MARGIN));
  const spaceBelow = Math.max(96, vh - rect.bottom - LIST_GAP - VIEWPORT_MARGIN);
  const spaceAbove = Math.max(96, rect.top - LIST_GAP - VIEWPORT_MARGIN);
  const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;

  if (openUp) {
    return {
      left,
      width,
      bottom: Math.max(VIEWPORT_MARGIN, vh - rect.top + LIST_GAP),
      maxHeight: Math.min(MAX_LIST_HEIGHT, spaceAbove),
    };
  }
  return {
    left,
    width,
    top: Math.max(VIEWPORT_MARGIN, rect.bottom + LIST_GAP),
    maxHeight: Math.min(MAX_LIST_HEIGHT, spaceBelow),
  };
}

function renderHighlighted(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)] font-semibold rounded-[2px] px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

/**
 * Reusable, accessible, viewport-portaled search input with live suggestion listbox.
 * Sets data-portal-popover-ignore="true" on the listbox so selections work cleanly inside FilterPopover.
 */
export function AdminSearchAutocomplete({
  value,
  onChange,
  onSelect,
  suggestions,
  placeholder = "Search...",
  ariaLabel,
  testId,
  className = "relative flex-1 min-w-[200px]",
  inputClassName,
  maxSuggestions = 7,
  compact = false,
  disabled = false,
}: AdminSearchAutocompleteProps) {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<ListCoords | null>(null);

  const matches = useMemo(() => {
    const q = value.trim().toLowerCase();
    const seen = new Set<string>();
    const out: AutocompleteSuggestion[] = [];
    for (const item of suggestions) {
      const key = `${item.value.toLowerCase()}|${item.label.toLowerCase()}`;
      if (seen.has(key)) continue;
      if (q) {
        const hay = [item.label, item.value, item.meta ?? "", ...(item.keywords ?? [])]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      seen.add(key);
      out.push(item);
      if (out.length >= maxSuggestions) break;
    }
    return out;
  }, [suggestions, value, maxSuggestions]);

  const showList = open && !disabled && matches.length > 0;

  const updatePosition = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    setCoords(computeListCoords(input));
  }, []);

  useLayoutEffect(() => {
    if (!showList) {
      setCoords(null);
      return;
    }
    updatePosition();
  }, [showList, matches.length, updatePosition]);

  useEffect(() => {
    if (!showList) return;
    const onResizeOrScroll = (e: Event) => {
      if (e.target instanceof Node && listRef.current?.contains(e.target)) return;
      updatePosition();
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [showList, updatePosition]);

  useEffect(() => {
    if (activeIndex >= matches.length) {
      setActiveIndex(-1);
    }
  }, [matches.length, activeIndex]);

  const commitSelect = (item: AutocompleteSuggestion) => {
    onChange(item.value);
    onSelect?.(item);
    setOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const openWithCoords = () => {
    if (inputRef.current) {
      setCoords(computeListCoords(inputRef.current));
    }
    setOpen(true);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (matches.length === 0) return;
      e.preventDefault();
      if (!open) {
        openWithCoords();
        setActiveIndex(0);
      } else {
        setActiveIndex((prev) => (prev + 1) % matches.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (!showList) return;
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
      return;
    }
    if (e.key === "Enter" && showList && activeIndex >= 0 && matches[activeIndex]) {
      e.preventDefault();
      commitSelect(matches[activeIndex]!);
      return;
    }
    if (e.key === "Escape" && showList) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const defaultInputClass = compact
    ? `w-full h-8 pl-8 ${value.length > 0 ? "pr-7" : "pr-2.5"} rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]`
    : `w-full h-9 pl-9 ${value.length > 0 ? "pr-8" : "pr-3"} rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]`;

  return (
    <div className={className}>
      <Search
        className={`${compact ? "w-3.5 h-3.5 left-2.5" : "w-4 h-4 left-3"} text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 pointer-events-none`}
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-label={ariaLabel}
        aria-expanded={showList}
        aria-controls={showList ? listboxId : undefined}
        aria-activedescendant={
          showList && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
        }
        data-testid={testId}
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onFocus={openWithCoords}
        onBlur={() => {
          setOpen(false);
          setCoords(null);
          setActiveIndex(-1);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          openWithCoords();
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        className={
          inputClassName
            ? `${inputClassName} ${value.length > 0 ? "pr-8" : "pr-3"}`
            : defaultInputClass
        }
      />
      {value.length > 0 && !disabled && (
        <button
          type="button"
          aria-label={`Clear ${ariaLabel}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onChange("");
            setActiveIndex(-1);
            inputRef.current?.focus();
          }}
          className={`absolute ${compact ? "right-1.5 w-5 h-5" : "right-2 w-5 h-5"} top-1/2 -translate-y-1/2 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer`}
        >
          <X className="w-3 h-3" aria-hidden="true" />
        </button>
      )}

      {showList &&
        coords &&
        createPortal(
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={`${ariaLabel} suggestions`}
            data-portal-popover-ignore="true"
            data-autocomplete-listbox="true"
            data-testid={testId ? `${testId}-listbox` : undefined}
            className="fixed z-[85] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-1 text-[12.5px] text-[var(--text-primary)] transition-none"
            style={{
              left: coords.left,
              width: coords.width,
              top: coords.top,
              bottom: coords.bottom,
              maxHeight: coords.maxHeight,
              boxShadow: "var(--shadow-float)",
            }}
          >
            {matches.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li
                  key={item.id}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={isActive}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitSelect(item);
                  }}
                  className={`px-3 py-2 cursor-pointer transition-colors ${
                    isActive
                      ? "bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
                      : "hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
                  }`}
                >
                  <div className="font-medium truncate">
                    {renderHighlighted(item.label, value)}
                  </div>
                  {item.meta && (
                    <div className={`text-[11px] truncate font-mono ${isActive ? "text-[var(--brand-link-aa)]/90" : "text-[var(--text-muted)]"}`}>
                      {renderHighlighted(item.meta, value)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>,
          document.body
        )}
    </div>
  );
}
