import { KeyRound, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { SANDBOX_BACKUP_CODES } from "../services/opsApi";
import { TotpQrSvg } from "./TotpQrSvg";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

const MOCK_SETUP_SECRET = "JBSWY3DPEHPK3PXP"; // gitleaks:allow

/**
 * Recurring Google Authenticator enrollment reminder modal + non-blocking top banner
 * shown to active staff accounts where totpEnabled === false (v1.3.0 Wave 1 / #2).
 * Re-prompts on every new login/visit until TOTP verification completes.
 */
export function TotpEnrollmentReminder() {
  const {
    liveMode,
    staffUser,
    totpReminderDismissed,
    dismissTotpReminder,
    totpSetupModalOpen,
    openTotpSetupModal,
    closeTotpSetupModal,
    completeTotpSetup,
    hydrateLiveStaff,
  } = useOps();

  const reminderDialogRef = useRef<HTMLDivElement | null>(null);
  const setupDialogRef = useRef<HTMLDivElement | null>(null);

  const [loadingSetup, setLoadingSetup] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [manualKey, setManualKey] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [totpCode, setTotpCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [enrolledNotice, setEnrolledNotice] = useState(false);

  const [bannerClosed, setBannerClosed] = useState(false);

  const needsTotp = Boolean(
    staffUser &&
      staffUser.emailVerified &&
      staffUser.status === "active" &&
      !staffUser.suspended &&
      !staffUser.totpEnabled
  );

  const showReminderModal = needsTotp && !totpReminderDismissed && !totpSetupModalOpen;
  const showReminderBanner = needsTotp && totpReminderDismissed && !totpSetupModalOpen && !bannerClosed;
  const showSetupModal = needsTotp && totpSetupModalOpen;

  useDialogFocusTrap(showReminderModal, dismissTotpReminder, reminderDialogRef);
  useDialogFocusTrap(showSetupModal, closeTotpSetupModal, setupDialogRef);

  const staffUserId = staffUser?.id ?? null;
  const staffUserEmail = staffUser?.email ?? "";

  // Provision pending secret & otpauth URI exactly once per modal open
  useEffect(() => {
    if (!showSetupModal || !staffUserId || !staffUserEmail) return;
    let active = true;
    setSetupError(null);
    setTotpCode("");
    setEnrolledNotice(false);

    if (!liveMode) {
      const issuer = "Alpha Universal Sneakers";
      const label = encodeURIComponent(`${issuer}:${staffUserEmail}`);
      const issuerParam = encodeURIComponent(issuer);
      setManualKey(MOCK_SETUP_SECRET);
      setOtpauthUri(
        `otpauth://totp/${label}?secret=${MOCK_SETUP_SECRET}&issuer=${issuerParam}&algorithm=SHA1&digits=6&period=30`
      );
      setBackupCodes([...SANDBOX_BACKUP_CODES]);
      setLoadingSetup(false);
      return;
    }

    setLoadingSetup(true);
    opsLiveApi
      .startTotpSetup()
      .then((res) => {
        if (!active) return;
        setManualKey(res.manualKey || res.secret);
        setOtpauthUri(res.otpauthUri);
        setBackupCodes(res.backupCodes ?? []);
      })
      .catch((err) => {
        if (!active) return;
        setSetupError(
          err instanceof Error
            ? err.message
            : "Unable to start Google Authenticator setup."
        );
      })
      .finally(() => {
        if (active) setLoadingSetup(false);
      });

    return () => {
      active = false;
    };
  }, [showSetupModal, liveMode, staffUserId, staffUserEmail]);

  if (!needsTotp && !enrolledNotice) return null;

  const handleVerifySetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = totpCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(cleaned)) {
      setSetupError("Enter the 6-digit code shown in Google Authenticator.");
      return;
    }

    if (!liveMode) {
      if (!staffUser) return;
      completeTotpSetup(staffUser.email);
      closeTotpSetupModal();
      setEnrolledNotice(true);
      window.setTimeout(() => setEnrolledNotice(false), 4500);
      return;
    }

    setVerifying(true);
    setSetupError(null);
    try {
      const res = await opsLiveApi.verifyTotpSetup(cleaned, true);
      hydrateLiveStaff(res.staff);
      closeTotpSetupModal();
      setEnrolledNotice(true);
      window.setTimeout(() => setEnrolledNotice(false), 4500);
    } catch (err) {
      setSetupError(
        err instanceof Error
          ? err.message
          : "Invalid 6-digit code. Please check your authenticator app and try again."
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <>
      {enrolledNotice && (
        <div
          role="status"
          data-testid="totp-enrolled-toast"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-2.5 text-[13px] font-semibold text-[var(--status-success-ink)]"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          Google Authenticator enabled. Your next sign-in will ask for a 6-digit code.
        </div>
      )}

      {/* Non-blocking urgent RED top notice bar when 2FA is not yet enabled (v1.7.0 FR-add-04) */}
      {showReminderBanner && (
        <div
          role="alert"
          aria-label="Urgent two-factor authentication notice"
          data-testid="totp-reminder-banner"
          className="no-print bg-[var(--status-danger-bg)] border-b border-[var(--status-danger-ink)]/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--status-danger-ink)] z-40"
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            Security Alert: Google Authenticator is not linked to your account yet. Enable 2FA immediately to protect staff access.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="totp-banner-setup-link"
              onClick={openTotpSetupModal}
              className="h-7 px-3 rounded-[var(--radius-sm)] bg-[var(--status-danger-solid)] hover:opacity-90 text-[#FFFDF9] text-[12px] font-semibold cursor-pointer"
            >
              Set up 2FA
            </button>
            <button
              type="button"
              data-testid="totp-banner-dismiss"
              onClick={() => setBannerClosed(true)}
              aria-label="Dismiss 2FA reminder banner"
              className="w-7 h-7 rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-ink)]/15 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Recurring Reminder Dialog on entry while totp_enabled === false */}
      {showReminderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/60">
          <div
            ref={reminderDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="totp-reminder-title"
            data-testid="totp-reminder-modal"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
            style={{ boxShadow: "var(--shadow-float)" }}
          >
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <StatusBadge tone="danger">Urgent Security Notice</StatusBadge>
                <h2 id="totp-reminder-title" className="text-[18px] font-bold text-[var(--text-primary)]">
                  Protect your account with Google Authenticator
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Your account ({staffUser?.email}) does not have 2-factor authentication linked yet. Set it up in under a minute with a QR scan or manual Base32 key.
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                data-testid="totp-remind-later"
                onClick={dismissTotpReminder}
                className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
              >
                Remind Me Later
              </button>
              <button
                type="button"
                data-testid="totp-setup-now"
                onClick={openTotpSetupModal}
                className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Set Up Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual In-App TOTP Setup Modal (QR SVG + Base32 Key + Backup Codes + Verify Code) */}
      {showSetupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/65 overflow-y-auto">
          <div
            ref={setupDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="totp-setup-modal-title"
            data-testid="totp-setup-modal"
            className="w-full max-w-[540px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4 my-auto"
            style={{ boxShadow: "var(--shadow-float)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <StatusBadge tone="brand">Manual 2FA Enrollment</StatusBadge>
                <h2 id="totp-setup-modal-title" className="text-[19px] font-bold text-[var(--text-primary)] mt-1">
                  Link Google Authenticator
                </h2>
                <p className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
                  Scan the QR code below or enter the manual Base32 key into your authenticator app, then verify with a 6-digit code.
                </p>
              </div>
              <button
                type="button"
                onClick={closeTotpSetupModal}
                aria-label="Close authenticator setup dialog"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {setupError && <ValidationSummary errors={[setupError]} />}

            {loadingSetup ? (
              <div className="h-[220px] rounded-[var(--radius-lg)] skeleton-pulse" />
            ) : (
              <form onSubmit={(e) => void handleVerifySetup(e)} className="space-y-4">
                {otpauthUri && (
                  <div className="flex flex-col sm:flex-row items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <TotpQrSvg
                      value={otpauthUri}
                      size={160}
                      label={`Google Authenticator QR code for ${staffUser?.email ?? "staff account"}`}
                    />
                    <div className="min-w-0 flex-1 space-y-2 text-[12px]">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                        <KeyRound className="w-3.5 h-3.5 text-[var(--brand-link-aa)] shrink-0" aria-hidden="true" />
                        Manual Setup Key (Base32)
                      </div>
                      <code
                        data-testid="totp-manual-key"
                        className="block w-full break-all rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-[12.5px] font-semibold tracking-wider text-[var(--text-primary)] select-all"
                      >
                        {manualKey}
                      </code>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Account: <span className="font-mono">{staffUser?.email}</span> · Type: Time-based (30s)
                      </p>
                    </div>
                  </div>
                )}

                {backupCodes.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Single-use recovery backup codes (store safely):
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[11.5px]">
                      {backupCodes.map((code) => (
                        <div
                          key={code}
                          className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-center text-[var(--text-primary)]"
                        >
                          {code}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="modal-totp-code" className="block text-[12.5px] font-medium mb-1">
                    Enter 6-digit code from Google Authenticator
                  </label>
                  <input
                    id="modal-totp-code"
                    data-testid="totp-setup-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[20px] tracking-[0.3em] text-center"
                  />
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeTotpSetupModal}
                    className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={verifying || !manualKey}
                    data-testid="totp-setup-verify-submit"
                    className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {verifying ? "Verifying..." : "Verify & Enable 2FA"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
