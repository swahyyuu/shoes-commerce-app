import { AlertTriangle, Clock } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface SessionTimeoutModalProps {
  open: boolean;
  secondsLeft: number;
  refreshing: boolean;
  capWarning: string | null;
  onStaySignedIn: () => void;
  onLogOut: () => void;
}

export function formatSessionCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/**
 * Accessible portaled customer session timeout warning modal (FR-add-C10 / C10A).
 * Uses explicit transition-none instant mount for J-27 parity (d=0px, tp=none) and .theme-switching safety.
 */
export function SessionTimeoutModal({
  open,
  secondsLeft,
  refreshing,
  capWarning,
  onStaySignedIn,
  onLogOut,
}: SessionTimeoutModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      lastFocusRef.current?.focus();
      lastFocusRef.current = null;
      return;
    }
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    primaryBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const formatted = formatSessionCountdown(secondsLeft);

  return createPortal(
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[90] bg-[#15110F]/65 transition-none"
      />
      <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={dialogRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="customer-session-timeout-title"
          aria-describedby="customer-session-timeout-desc"
          data-testid="session-timeout-modal"
          className="pointer-events-auto w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4 text-center transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="w-12 h-12 rounded-full bg-[var(--status-warning-bg)] mx-auto flex items-center justify-center">
            <Clock
              className="w-6 h-6 text-[var(--status-warning-ink)]"
              aria-hidden="true"
            />
          </div>

          <div className="space-y-1.5">
            <h2
              id="customer-session-timeout-title"
              className="font-display text-[20px] font-bold tracking-[-0.02em] text-[var(--text-primary)]"
            >
              Session Expiring Soon
            </h2>
            <p
              id="customer-session-timeout-desc"
              className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]"
            >
              For your account security, you will be signed out automatically when the timer reaches zero.
            </p>
          </div>

          <div className="py-1">
            <p
              data-testid="session-timeout-countdown"
              className="font-mono-num text-[38px] leading-none font-bold text-[var(--brand-link-aa)] tracking-wider"
            >
              {formatted}
            </p>
          </div>

          {capWarning && (
            <div
              role="alert"
              data-testid="session-timeout-cap-warning"
              className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] px-3 py-2.5 text-[12.5px] text-left flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{capWarning}</span>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              data-testid="session-timeout-logout-btn"
              onClick={onLogOut}
              disabled={refreshing}
              className="flex-1 h-11 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13.5px] font-semibold text-[var(--text-primary)] cursor-pointer disabled:opacity-50 transition-none"
            >
              Log Out
            </button>
            <button
              ref={primaryBtnRef}
              type="button"
              data-testid="session-timeout-stay-btn"
              onClick={onStaySignedIn}
              disabled={refreshing}
              className="flex-1 h-11 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13.5px] font-semibold cursor-pointer disabled:opacity-60 transition-none"
            >
              {refreshing ? "Refreshing..." : "Stay Signed In"}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
