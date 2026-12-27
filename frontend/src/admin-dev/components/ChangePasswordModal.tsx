import { KeyRound, Mail, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ValidationSummary } from "@common/components/States";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { PasswordGuidanceInput, evaluateStaffPassword } from "./PasswordGuidanceInput";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const { liveMode, staffUser } = useOps();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useDialogFocusTrap(open, onClose, dialogRef);

  useEffect(() => {
    if (!open) {
      setCurrentPassword("");
      setOtpCode("");
      setNewPassword("");
      setCodeSent(false);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSendCode = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      if (liveMode) {
        await opsLiveApi.requestPasswordChangeCode();
      }
      setCodeSent(true);
      setSuccessMsg(`A 6-digit verification code was sent to ${staffUser?.email ?? "your email"}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send verification code.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!currentPassword) {
      setErrorMsg("Enter your current password.");
      return;
    }
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setErrorMsg("Enter the 6-digit verification code sent to your email.");
      return;
    }
    if (!evaluateStaffPassword(newPassword).isValid) {
      setErrorMsg("Your new password must satisfy all live strength requirements.");
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg("New password must differ from your current password.");
      return;
    }

    setBusy(true);
    try {
      if (liveMode) {
        await opsLiveApi.changeOwnPassword({
          currentPassword,
          verificationCode: otpCode.trim(),
          newPassword,
        });
      }
      setSuccessMsg("Password updated securely. Use your new password on next sign-in.");
      setCurrentPassword("");
      setOtpCode("");
      setNewPassword("");
      setCodeSent(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Password change failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-50 bg-[#15110F]/55" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Change Password"
          data-testid="change-password-modal"
          className="pointer-events-auto w-full max-w-[480px] max-h-[92vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                Change Password
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                Verify ownership of <strong>{staffUser?.email}</strong> with a 6-digit email code before saving.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close change password dialog"
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {successMsg && (
            <p
              role="status"
              className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
            >
              {successMsg}
            </p>
          )}
          {errorMsg && <ValidationSummary errors={[errorMsg]} />}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <div className="text-[12px]">
                <p className="font-semibold text-[var(--text-primary)]">Step 1 · Email Verification</p>
                <p className="text-[var(--text-muted)]">10-minute expiry · max 5 attempts</p>
              </div>
              <button
                type="button"
                data-testid="cpw-send-code-btn"
                disabled={busy}
                onClick={() => void handleSendCode()}
                className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                {codeSent ? "Resend Code" : "Send Verification Code"}
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[12.5px] font-semibold">Current Password</span>
              <input
                data-testid="cpw-current-input"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12.5px] font-semibold">Email Verification Code (6 digits)</span>
              <input
                data-testid="cpw-otp-input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num tracking-[0.25em]"
              />
            </label>

            <PasswordGuidanceInput
              id="cpw-new-password"
              label="New Password"
              testId="cpw-new-input"
              value={newPassword}
              onChange={setNewPassword}
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] font-semibold cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                data-testid="cpw-submit-btn"
                disabled={busy || !evaluateStaffPassword(newPassword).isValid}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] font-semibold cursor-pointer disabled:opacity-50"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
