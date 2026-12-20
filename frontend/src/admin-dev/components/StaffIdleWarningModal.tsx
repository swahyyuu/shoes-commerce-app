import { Clock } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef } from "react";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

interface StaffIdleWarningModalProps {
  open: boolean;
  secondsLeft: number;
  timeoutMinutes: 15 | 30;
  roleLabel: string;
  onStaySignedIn: () => void;
  onExpireNow: () => void;
}

/** Server-enforced idle timeout warning modal (FR-05 / DESIGN.md Section 6). */
export function StaffIdleWarningModal({
  open,
  secondsLeft,
  timeoutMinutes,
  roleLabel,
  onStaySignedIn,
  onExpireNow,
}: StaffIdleWarningModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onStaySignedIn, dialogRef);

  const mm = String(Math.floor(Math.max(0, secondsLeft) / 60)).padStart(2, "0");
  const ss = String(Math.max(0, secondsLeft) % 60).padStart(2, "0");

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="idle-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 bg-[#15110F]/65"
          />
          <motion.div
            key="idle-dialog"
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-label="Session idle timeout warning"
            data-testid="idle-warning-modal"
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4 text-center"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="w-12 h-12 rounded-full bg-[var(--status-warning-bg)] mx-auto flex items-center justify-center">
              <Clock className="w-6 h-6 text-[var(--status-warning-ink)]" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[20px] font-bold text-[var(--text-primary)]">
                Session Expiring Soon
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                {roleLabel} sessions expire after <strong>{timeoutMinutes} minutes</strong> of inactivity. Expiring clears local drafts and logs <code className="font-mono">SESSION_IDLE_TIMEOUT</code>.
              </p>
            </div>
            <p className="font-mono-num text-[38px] font-bold text-[var(--brand-link-aa)] tracking-wider">
              {mm}:{ss}
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                data-testid="idle-expire-now"
                onClick={onExpireNow}
                className="flex-1 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-semibold text-[var(--status-danger-ink)] cursor-pointer"
              >
                Expire Session Now
              </button>
              <button
                type="button"
                data-testid="idle-stay-signed-in"
                onClick={onStaySignedIn}
                autoFocus
                className="flex-1 h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Stay Signed In
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
