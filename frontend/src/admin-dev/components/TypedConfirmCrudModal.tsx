import { AlertTriangle, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

interface DiffRow {
  field: string;
  before: string;
  after: string;
}

interface TypedConfirmCrudModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  expectedToken: string;
  risk?: "standard" | "destructive";
  diffs: DiffRow[];
  onConfirm: () => void;
}

/**
 * Tiered-risk 2-step Typed Double-Confirmation modal (PRD Policy A / DESIGN.md 17A).
 * Confirm & Execute remains disabled until the operator manually types the exact token.
 */
export function TypedConfirmCrudModal({
  open,
  onClose,
  title,
  description,
  expectedToken,
  risk = "standard",
  diffs,
  onConfirm,
}: TypedConfirmCrudModalProps) {
  const [typed, setTyped] = useState("");
  const matched = typed === expectedToken;
  const dialogRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      setTyped("");
      lastFocusRef.current?.focus();
      lastFocusRef.current = null;
      return;
    }
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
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
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="tc-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-[#15110F]/55"
          />
          <motion.div
            key="tc-dialog"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-[520px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div
              className={`px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 ${
                risk === "destructive"
                  ? "bg-[var(--brand-soft)]"
                  : "bg-[var(--bg-surface)]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    risk === "destructive"
                      ? "text-[var(--brand-primary)]"
                      : "text-[var(--status-warning-ink)]"
                  }`}
                  aria-hidden="true"
                />
                <div>
                  <h3 className="text-[16px] font-bold text-[var(--text-primary)]">
                    {title}
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                    {description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close confirmation modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)] mb-2">
                  Step 1 · Before → After Diff Preview
                </p>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] overflow-hidden">
                  <table className="w-full text-[12px]">
                    <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
                      <tr>
                        <th className="py-2 px-3 font-medium">Field</th>
                        <th className="py-2 px-3 font-medium">Before</th>
                        <th className="py-2 px-3 font-medium">After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {diffs.map((d) => (
                        <tr key={d.field}>
                          <td className="py-2 px-3 font-medium text-[var(--text-primary)]">
                            {d.field}
                          </td>
                          <td className="py-2 px-3 font-mono text-[var(--text-muted)]">
                            {d.before}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-[var(--text-primary)]">
                            {d.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <label
                  htmlFor="typed-confirm-input"
                  className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  Step 2 · Type{" "}
                  <code className="px-1.5 py-0.5 rounded bg-[var(--bg-muted)] font-mono font-semibold text-[var(--text-primary)]">
                    {expectedToken}
                  </code>{" "}
                  to confirm (case-sensitive):
                </label>
                <input
                  id="typed-confirm-input"
                  type="text"
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={expectedToken}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!matched}
                  onClick={() => {
                    onConfirm();
                    onClose();
                  }}
                  className={`h-9 px-4 rounded-[var(--radius-md)] text-[13px] font-semibold transition-colors ${
                    matched
                      ? risk === "destructive"
                        ? "bg-[var(--status-danger-solid)] text-[#FFFDF9] cursor-pointer"
                        : "bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] cursor-pointer"
                      : "bg-[var(--bg-muted)] text-[var(--text-muted)] cursor-not-allowed"
                  }`}
                >
                  Confirm &amp; Execute
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
