import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PaymentImpactPreviewDto, TripleConfirmPayload } from "@aus/shared/contracts/payments";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

export interface TripleConfirmTarget {
  action: "DEACTIVATE" | "DELETE";
  kind: "gateway" | "channel" | "account";
  id: string;
  code: string;
  displayName: string;
  expectedPhrase: string;
  impact: PaymentImpactPreviewDto | null;
  impactLoading?: boolean;
}

interface TripleConfirmPaymentModalProps {
  target: TripleConfirmTarget | null;
  onClose: () => void;
  onConfirm: (payload: TripleConfirmPayload) => Promise<void>;
  serverError?: string | null;
  submitting?: boolean;
}

/**
 * PM4A 3-step Triple Confirmation modal for every payment deactivation & soft-delete:
 *   Step 1: Impact Review + acknowledgment checkbox
 *   Step 2: Auto-CAPSLOCK typed confirmation phrase
 *   Step 3: Required audit reason (>= 5 chars) + Confirm button
 * Portaled with explicit transition-none for 0px first-frame jump and instant mount (J-27).
 */
export function TripleConfirmPaymentModal({
  target,
  onClose,
  onConfirm,
  serverError,
  submitting = false,
}: TripleConfirmPaymentModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [acknowledged, setAcknowledged] = useState(false);
  const [typedPhrase, setTypedPhrase] = useState("");
  const [auditReason, setAuditReason] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(Boolean(target), onClose, dialogRef);

  useEffect(() => {
    if (!target) {
      setStep(1);
      setAcknowledged(false);
      setTypedPhrase("");
      setAuditReason("");
    }
  }, [target]);

  if (!target || typeof document === "undefined") return null;

  const expectedUpper = target.expectedPhrase.toUpperCase();
  const phraseMatches = expectedUpper.length > 0 && typedPhrase === expectedUpper;
  const reasonTrimmed = auditReason.trim();
  const reasonValid = reasonTrimmed.length >= 5;
  const minOneBlocked = Boolean(target.impact?.wouldViolateMinOneGuard);
  const isDelete = target.action === "DELETE";

  return createPortal(
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-[90] bg-[#15110F]/55 transition-none"
      />
      <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={`${isDelete ? "Soft-Delete" : "Deactivate"} ${target.displayName}`}
          data-testid="payment-triple-confirm-modal"
          className="pointer-events-auto w-full max-w-[540px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div
            className={`px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 ${
              isDelete ? "bg-[var(--brand-soft)]" : "bg-[var(--bg-surface)]"
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {isDelete ? (
                <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[var(--status-warning-ink)]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <h3 className="text-[16px] font-bold text-[var(--text-primary)] break-words">
                  {isDelete ? "Soft-Delete" : "Deactivate"} {target.displayName}
                </h3>
                <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                  3-step safety confirmation · Step {step} of 3
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close confirmation modal"
              data-testid="triple-confirm-close"
              className="w-8 h-8 shrink-0 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer transition-none"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-5 pt-4 flex items-center gap-2 text-[11.5px] font-semibold">
            {[
              { n: 1 as const, label: "Impact Review" },
              { n: 2 as const, label: "Typed Phrase" },
              { n: 3 as const, label: "Audit Reason" },
            ].map((s) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <div
                  key={s.n}
                  className={`flex-1 py-1.5 px-2.5 rounded-[var(--radius-sm)] border text-center truncate transition-none ${
                    active
                      ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                      : done
                        ? "border-[var(--status-success-ink)]/40 bg-[var(--status-success-bg)] text-[var(--status-success-ink)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                  }`}
                >
                  {done ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {s.label}
                    </span>
                  ) : (
                    <span>{s.n}. {s.label}</span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="p-5 space-y-4">
            {step === 1 && (
              <div className="space-y-4" data-testid="triple-confirm-step-1">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2 text-[13px]">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-secondary)]">Target</span>
                    <span className="font-semibold text-[var(--text-primary)]">{target.displayName}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-secondary)]">Type</span>
                    <span className="font-mono text-[12px] uppercase text-[var(--text-primary)]">
                      {target.kind} · {target.code}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--text-secondary)]">In-flight pending_payment orders</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {target.impactLoading ? "Checking…" : target.impact?.pendingPaymentOrdersCount ?? 0}
                    </span>
                  </div>
                  {target.kind === "gateway" && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Active linked sub-channels ({target.impact?.activeLinkedChannels.length ?? 0}):
                      </p>
                      {(target.impact?.activeLinkedChannels.length ?? 0) > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {target.impact!.activeLinkedChannels.map((lbl) => (
                            <span
                              key={lbl}
                              className="px-2 py-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px] font-medium"
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[12px] text-[var(--text-muted)]">None currently active.</p>
                      )}
                    </div>
                  )}
                </div>

                {minOneBlocked && (
                  <div
                    role="alert"
                    data-testid="triple-confirm-min-one-warning"
                    className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 bg-[var(--status-danger-bg)] p-3 text-[12.5px] text-[var(--status-danger-ink)]"
                  >
                    Cannot proceed: at least 1 active payment method must remain visible on Customer Checkout. Activate another provider or channel first.
                  </div>
                )}

                <label className="flex items-start gap-2.5 text-[12.5px] text-[var(--text-primary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="triple-confirm-ack-checkbox"
                    checked={acknowledged}
                    disabled={minOneBlocked}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[var(--brand-primary-aa)] cursor-pointer"
                  />
                  <span>
                    I understand the checkout impact above. Existing historical and in-flight{" "}
                    <code className="font-mono text-[11.5px]">pending_payment</code> order snapshots remain preserved.
                  </span>
                </label>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3" data-testid="triple-confirm-step-2">
                <label
                  htmlFor="payment-triple-phrase-input"
                  className="block text-[13px] text-[var(--text-secondary)]"
                >
                  Type{" "}
                  <code className="px-1.5 py-0.5 rounded bg-[var(--bg-muted)] font-mono font-semibold text-[var(--text-primary)]">
                    {expectedUpper}
                  </code>{" "}
                  to confirm (automatically uppercased):
                </label>
                <input
                  id="payment-triple-phrase-input"
                  data-testid="triple-confirm-phrase-input"
                  type="text"
                  autoFocus
                  value={typedPhrase}
                  onChange={(e) => setTypedPhrase(e.target.value.toUpperCase())}
                  placeholder={expectedUpper}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px] uppercase text-[var(--text-primary)] transition-none"
                />
                {typedPhrase.length > 0 && !phraseMatches && (
                  <p className="text-[11.5px] text-[var(--status-danger-ink)]">
                    Phrase does not match &ldquo;{expectedUpper}&rdquo;.
                  </p>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3" data-testid="triple-confirm-step-3">
                <label
                  htmlFor="payment-triple-reason-input"
                  className="block text-[13px] font-medium text-[var(--text-primary)]"
                >
                  Audit Reason (required, minimum 5 characters)
                </label>
                <textarea
                  id="payment-triple-reason-input"
                  data-testid="triple-confirm-reason-input"
                  rows={3}
                  autoFocus
                  value={auditReason}
                  onChange={(e) => setAuditReason(e.target.value)}
                  placeholder="Describe why this payment provider or method is being changed…"
                  className="w-full px-3 py-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] resize-none transition-none"
                />
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className={reasonValid ? "text-[var(--status-success-ink)]" : "text-[var(--text-muted)]"}>
                    {reasonValid ? "Ready for audit log." : "Enter at least 5 characters."}
                  </span>
                  <span className="font-mono text-[var(--text-muted)]">{reasonTrimmed.length}/300</span>
                </div>
              </div>
            )}

            {serverError && (
              <div
                role="alert"
                data-testid="triple-confirm-server-error"
                className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 bg-[var(--status-danger-bg)] p-3 text-[12.5px] text-[var(--status-danger-ink)]"
              >
                {serverError}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                data-testid="triple-confirm-cancel"
                onClick={onClose}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-medium cursor-pointer transition-none"
              >
                Cancel
              </button>
              <div className="flex items-center gap-2">
                {step > 1 && (
                  <button
                    type="button"
                    onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none"
                  >
                    Back
                  </button>
                )}
                {step === 1 && (
                  <button
                    type="button"
                    data-testid="triple-confirm-continue-1"
                    disabled={!acknowledged || minOneBlocked || target.impactLoading}
                    onClick={() => setStep(2)}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold disabled:bg-[var(--bg-muted)] disabled:text-[var(--text-muted)] disabled:cursor-not-allowed cursor-pointer transition-none"
                  >
                    Continue
                  </button>
                )}
                {step === 2 && (
                  <button
                    type="button"
                    data-testid="triple-confirm-continue-2"
                    disabled={!phraseMatches}
                    onClick={() => setStep(3)}
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold disabled:bg-[var(--bg-muted)] disabled:text-[var(--text-muted)] disabled:cursor-not-allowed cursor-pointer transition-none"
                  >
                    Continue
                  </button>
                )}
                {step === 3 && (
                  <button
                    type="button"
                    data-testid="triple-confirm-submit"
                    disabled={!reasonValid || submitting}
                    onClick={() =>
                      void onConfirm({
                        confirmAcknowledge: true,
                        typedPhrase: expectedUpper,
                        auditReason: reasonTrimmed,
                      })
                    }
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[13px] font-semibold disabled:bg-[var(--bg-muted)] disabled:text-[var(--text-muted)] disabled:cursor-not-allowed cursor-pointer transition-none"
                  >
                    {submitting
                      ? "Applying…"
                      : isDelete
                        ? "Confirm Soft-Delete"
                        : "Confirm Deactivate"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
