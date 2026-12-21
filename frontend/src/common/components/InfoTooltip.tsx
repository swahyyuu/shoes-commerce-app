import { Info } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";

interface InfoTooltipProps {
  title: string;
  description: string;
  formula: string;
  scope?: string;
}

/**
 * Accessible (i) info tooltip for Analytics charts & Dashboard KPI cards (DESIGN.md 13A).
 * Opens on hover, keyboard focus (dismiss Escape), and click/tap (390px touch-friendly).
 */
export function InfoTooltip({
  title,
  description,
  formula,
  scope = "WIB (UTC+7) · Active filter scope",
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const openedByFocusRef = useRef(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  const openWithClamp = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) {
      setAlignRight(rect.left + 140 > window.innerWidth - 16);
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative inline-flex items-center"
      onMouseEnter={openWithClamp}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`About ${title}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onFocus={() => {
          openedByFocusRef.current = true;
          openWithClamp();
        }}
        onBlur={() => {
          openedByFocusRef.current = false;
          setOpen(false);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (openedByFocusRef.current) {
            openedByFocusRef.current = false;
            return;
          }
          if (open) setOpen(false);
          else openWithClamp();
        }}
        className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--brand-link-aa)] hover:bg-[var(--bg-muted)] transition-colors cursor-pointer"
      >
        <Info className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={id}
            role="tooltip"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute z-50 top-full mt-2 w-[260px] max-w-[85vw] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-left pointer-events-auto ${
              alignRight ? "right-0" : "left-1/2 -translate-x-1/2"
            }`}
            style={{ boxShadow: "var(--shadow-float)" }}
          >
            <p className="text-[12px] font-semibold text-[var(--text-primary)] leading-snug">
              {description}
            </p>
            <p className="text-[11px] font-mono text-[var(--text-secondary)] mt-1.5 leading-snug">
              {formula}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1.5 border-t border-[var(--border-subtle)] pt-1">
              {scope}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
