import { ShieldAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { PiiAccessScope } from "@aus/shared/contracts/common";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

interface PiiBreakGlassModalProps {
  open: boolean;
  onClose: () => void;
  initialScope?: PiiAccessScope;
  initialMinutes?: number;
  targetCustomerId?: string;
  requestId?: string;
  onGrant: (params: {
    scope: PiiAccessScope;
    minutes: number;
    targetCustomerId?: string;
    typedConfirmationToken: string;
    totpCode: string;
    requestId?: string;
  }) =>
    | { ok: true }
    | { ok: false; error: string }
    | Promise<{ ok: true } | { ok: false; error: string }>;
}

export function isPiiStepValid(
  step: 1 | 2 | 3,
  token: string,
  totp: string
): boolean {
  if (step === 1) return true;
  if (step === 2) return token === "GRANT-PII-ACCESS";
  return token === "GRANT-PII-ACCESS" && /^\d{6}$/.test(totp);
}

/**
 * 3-Step Triple Confirmation Developer PII Break-Glass Modal (FR-24 / DESIGN.md 17A).
 * Step 1: Scope & Timer Preview -> Step 2: Type GRANT-PII-ACCESS -> Step 3: Fresh TOTP code.
 */
export function PiiBreakGlassModal({
  open,
  onClose,
  initialScope = "single_customer",
  initialMinutes = 60,
  targetCustomerId,
  requestId,
  onGrant,
}: PiiBreakGlassModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [scope, setScope] = useState<PiiAccessScope>(initialScope);
  const [minutes, setMinutes] = useState(initialMinutes);
  const [token, setToken] = useState("");
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(open, onClose, dialogRef);

  useEffect(() => {
    if (open) {
      setScope(initialScope);
      setMinutes(initialMinutes);
    } else {
      setStep(1);
      setToken("");
      setTotp("");
      setError(null);
    }
  }, [open, initialScope, initialMinutes]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="bg-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-[#15110F]/60"
          />
          <motion.div
            key="bg-dialog"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Developer PII Break-Glass Triple Confirmation"
            data-testid="pii-break-glass-modal"
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.16 }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[94vw] max-w-[540px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden"
            style={{
              boxShadow: "var(--shadow-modal)",
              borderTop: "3px solid #F62440",
            }}
          >
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--brand-soft)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[var(--brand-primary)]" />
                <h3 className="text-[16px] font-bold">
                  PII Break-Glass Grant (3-Step Verification)
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close PII modal"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-4 flex items-center gap-2 text-[12px] font-semibold">
              {[
                { n: 1, label: "1. Scope & Timer" },
                { n: 2, label: "2. Type Token" },
                { n: 3, label: "3. TOTP Code" },
              ].map((s) => (
                <span
                  key={s.n}
                  aria-current={step === s.n ? "step" : undefined}
                  className={`px-2.5 py-1 rounded-full ${
                    step === s.n
                      ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                      : step > s.n
                        ? "bg-[var(--status-success-bg)] text-[var(--status-success-ink)]"
                        : "bg-[var(--bg-muted)] text-[var(--text-muted)]"
                  }`}
                >
                  {s.label}
                </span>
              ))}
            </div>

            <div className="p-5 space-y-4 text-[13px]">
              {error && (
                <p
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-3 py-2 text-[12px] text-[var(--status-danger-ink)]"
                >
                  {error}
                </p>
              )}

              {step === 1 && (
                <>
                  <p className="text-[var(--text-secondary)]">
                    Grants temporary <strong>read-only</strong> Customer PII Vault access to Admin Manager <strong>Rina Putri</strong>. Every record viewed logs <code className="font-mono">PII_RECORD_VIEWED</code>.
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setScope("single_customer");
                        setMinutes(60);
                      }}
                      className={`p-3 rounded-[var(--radius-md)] border text-left cursor-pointer ${
                        scope === "single_customer"
                          ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                          : "border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-semibold">Single Customer</p>
                      <p className="text-[11px] text-[var(--text-muted)]">Default 1 hour (60m)</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScope("full_directory");
                        setMinutes(240);
                      }}
                      className={`p-3 rounded-[var(--radius-md)] border text-left cursor-pointer ${
                        scope === "full_directory"
                          ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]"
                          : "border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-semibold">Full Directory</p>
                      <p className="text-[11px] text-[var(--text-muted)]">Max 4 hours (240m)</p>
                    </button>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
                    >
                      Continue to Step 2
                    </button>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <label htmlFor="pii-token" className="block text-[var(--text-secondary)]">
                    Type exact confirmation token{" "}
                    <code className="px-1.5 py-0.5 rounded bg-[var(--bg-muted)] font-mono font-semibold text-[var(--text-primary)]">
                      GRANT-PII-ACCESS
                    </code>
                    :
                  </label>
                  <input
                    id="pii-token"
                    data-testid="pii-token-input"
                    type="text"
                    autoFocus
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="GRANT-PII-ACCESS"
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                  />
                  <div className="flex justify-between">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={!isPiiStepValid(2, token, totp)}
                      onClick={() => setStep(3)}
                      className={`h-9 px-4 rounded-[var(--radius-md)] font-semibold ${
                        isPiiStepValid(2, token, totp)
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] cursor-pointer"
                          : "bg-[var(--bg-muted)] text-[var(--text-muted)] cursor-not-allowed"
                      }`}
                    >
                      Continue to TOTP
                    </button>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <label htmlFor="pii-totp" className="block text-[var(--text-secondary)]">
                    Enter fresh unused <strong>6-digit Google Authenticator TOTP</strong> code:
                  </label>
                  <input
                    id="pii-totp"
                    data-testid="pii-totp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoFocus
                    value={totp}
                    onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[20px] tracking-[0.4em] text-center"
                  />
                  <div className="flex justify-between">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      data-testid="pii-grant-submit"
                      disabled={!isPiiStepValid(3, token, totp)}
                      onClick={async () => {
                        const res = await onGrant({
                          scope,
                          minutes,
                          targetCustomerId,
                          typedConfirmationToken: token,
                          totpCode: totp,
                          requestId,
                        });
                        if (!res.ok) {
                          setError(res.error);
                          return;
                        }
                        onClose();
                      }}
                      className={`h-9 px-4 rounded-[var(--radius-md)] font-semibold ${
                        isPiiStepValid(3, token, totp)
                          ? "bg-[var(--status-danger-solid)] text-[#FFFDF9] cursor-pointer"
                          : "bg-[var(--bg-muted)] text-[var(--text-muted)] cursor-not-allowed"
                      }`}
                    >
                      Grant Temporary Read-Only Access
                    </button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
