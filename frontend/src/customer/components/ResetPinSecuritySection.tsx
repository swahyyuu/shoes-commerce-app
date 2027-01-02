import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, MailCheck, ShieldAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { FloatingInput } from "@common/components/FloatingInput";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import { useCustomer } from "../context/CustomerContext";
import { CustomerApiError, customerLiveApi } from "../services/liveClient";

const TRIVIAL_PINS = new Set(["000000", "123456", "654321"]);
const MOCK_ACCOUNT_PASSWORD = "CustLocal!Pass2026"; // gitleaks:allow
const MOCK_OTP_SEQUENCE = ["739184", "846291", "519273"] as const;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 15 * 60;

type ResetStep = "idle" | "request" | "confirm" | "success";

interface ErrorState {
  code: string;
  message: string;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function VisibilityToggleButton({
  shown,
  onToggle,
  fieldLabel,
}: {
  shown: boolean;
  onToggle: () => void;
  fieldLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={shown ? `Hide ${fieldLabel}` : `Show ${fieldLabel}`}
      aria-pressed={shown}
      className="w-9 h-9 rounded-[var(--radius-sm)] inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
    >
      {shown ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
    </button>
  );
}

export function ResetPinSecuritySection() {
  const { liveMode, user, refreshNotifications, pushMockNotification } = useCustomer();

  const [step, setStep] = useState<ResetStep>("idle");
  const [currentPassword, setCurrentPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);

  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [emailMasked, setEmailMasked] = useState(user?.emailMasked ?? "");
  const [otp, setOtp] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);

  const [busy, setBusy] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [error, setError] = useState<ErrorState | null>(null);

  // Mock-mode state (never used when VITE_USE_MOCKS=false)
  const [mockRound, setMockRound] = useState(0);
  const [mockActiveOtp, setMockActiveOtp] = useState<string | null>(null);
  const [mockUsedOtps, setMockUsedOtps] = useState<string[]>([]);
  const [mockFailedAttempts, setMockFailedAttempts] = useState(0);

  useEffect(() => {
    if (user?.emailMasked && !emailMasked) {
      setEmailMasked(user.emailMasked);
    }
  }, [user?.emailMasked, emailMasked]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = window.setInterval(() => setCooldownSeconds((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          setMockFailedAttempts(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockoutSeconds]);

  if (!user) return null;

  const isLocked = lockoutSeconds > 0;

  const clearTransientInputs = () => {
    setCurrentPassword("");
    setOtp("");
    setNewPin("");
    setConfirmPin("");
    setShowCurrentPassword(false);
    setShowNewPin(false);
    setShowConfirmPin(false);
  };

  const openFlow = () => {
    setError(null);
    setChallengeId(null);
    clearTransientInputs();
    setStep("request");
  };

  const closeFlow = () => {
    setError(null);
    setChallengeId(null);
    clearTransientInputs();
    setStep("idle");
  };

  const applyApiError = (err: unknown, fallbackMessage: string) => {
    if (err instanceof CustomerApiError) {
      const code = err.code ?? `HTTP_${err.status}`;
      const retryAfter =
        typeof err.details?.retryAfterSeconds === "number" ? err.details.retryAfterSeconds : 0;
      if (err.status === 429 && code === "PIN_RESET_LOCKED") {
        setLockoutSeconds(retryAfter > 0 ? retryAfter : LOCKOUT_SECONDS);
      } else if (err.status === 429 && code === "OTP_COOLDOWN" && retryAfter > 0) {
        setCooldownSeconds(retryAfter);
      }
      setError({ code, message: err.message });
      return;
    }
    setError({
      code: "UNKNOWN_ERROR",
      message: err instanceof Error ? err.message : fallbackMessage,
    });
  };

  const recordMockFailure = (code: string, baseMessage: string) => {
    const next = mockFailedAttempts + 1;
    setMockFailedAttempts(next);
    if (next >= MAX_FAILED_ATTEMPTS) {
      setLockoutSeconds(LOCKOUT_SECONDS);
      setError({
        code: "PIN_RESET_LOCKED",
        message: "Too many failed verification attempts. Try again in 15 minute(s).",
      });
      return;
    }
    const remaining = MAX_FAILED_ATTEMPTS - next;
    setError({
      code,
      message: `${baseMessage} (${remaining} attempt${remaining === 1 ? "" : "s"} remaining).`,
    });
  };

  const submitPasswordStep = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isLocked) return;

    // Never trim or mutate currentPassword.
    if (currentPassword.length === 0) {
      setError({ code: "VALIDATION_ERROR", message: "Enter your current account password." });
      return;
    }

    setBusy(true);
    setError(null);

    if (liveMode) {
      try {
        const res = await customerLiveApi.requestAccountPinReset(currentPassword);
        setChallengeId(res.challengeId);
        setEmailMasked(res.emailMasked);
        setCooldownSeconds(res.cooldownSeconds);
        setOtp("");
        setNewPin("");
        setConfirmPin("");
        setStep("confirm");
      } catch (err) {
        applyApiError(err, "Unable to send verification code.");
      } finally {
        setBusy(false);
      }
      return;
    }

    // Mock mode parity (@mock only)
    if (currentPassword !== MOCK_ACCOUNT_PASSWORD) {
      recordMockFailure("INVALID_PASSWORD", "Current password is incorrect.");
      setBusy(false);
      return;
    }

    const nextOtp = MOCK_OTP_SEQUENCE[mockRound % MOCK_OTP_SEQUENCE.length]!;
    setMockRound((r) => r + 1);
    setMockActiveOtp(nextOtp);
    setChallengeId(`prt_mock_${mockRound + 1}_K9mP4xLq`);
    setEmailMasked(user.emailMasked);
    setCooldownSeconds(60);
    setOtp("");
    setNewPin("");
    setConfirmPin("");
    setStep("confirm");
    setBusy(false);
  };

  const submitConfirmStep = async (e: FormEvent) => {
    e.preventDefault();
    if (isLocked) return;

    if (!/^\d{6}$/.test(otp)) {
      setError({ code: "VALIDATION_ERROR", message: "Enter the 6-digit Email OTP code." });
      return;
    }
    if (!/^\d{6}$/.test(newPin)) {
      setError({ code: "VALIDATION_ERROR", message: "New PIN must be exactly 6 digits." });
      return;
    }
    if (TRIVIAL_PINS.has(newPin)) {
      setError({
        code: "VALIDATION_ERROR",
        message: "Choose a stronger 6-digit PIN (avoid 000000, 123456, or 654321).",
      });
      return;
    }
    if (newPin !== confirmPin) {
      setError({ code: "VALIDATION_ERROR", message: "New PIN and confirm PIN do not match." });
      return;
    }

    setBusy(true);
    setError(null);

    if (liveMode) {
      try {
        await customerLiveApi.confirmAccountPinReset({
          ...(challengeId ? { challengeId } : {}),
          otp,
          newPin,
          confirmPin,
        });
        void refreshNotifications();
        clearTransientInputs();
        setChallengeId(null);
        setStep("success");
      } catch (err) {
        applyApiError(err, "Unable to reset security PIN.");
      } finally {
        setBusy(false);
      }
      return;
    }

    // Mock mode parity (@mock only): single-use 409 lock + 5-strike 429 lockout + notification
    if (mockUsedOtps.includes(otp)) {
      setError({
        code: "OTP_ALREADY_USED",
        message: "This verification code has already been used. Request a new code.",
      });
      setBusy(false);
      return;
    }

    if (!mockActiveOtp || otp !== mockActiveOtp) {
      recordMockFailure("OTP_MISMATCH", "Invalid 6-digit verification code.");
      setBusy(false);
      return;
    }

    setMockUsedOtps((prev) => [...prev, otp]);
    setMockActiveOtp(null);
    setMockFailedAttempts(0);
    pushMockNotification({
      category: "account_security",
      title: "Security PIN Reset",
      body: "Your 6-digit security PIN was successfully reset after password and email OTP verification.",
      href: "/settings/privacy",
    });
    clearTransientInputs();
    setChallengeId(null);
    setStep("success");
    setBusy(false);
  };

  return (
    <div
      data-testid="account-security-pin-section"
      className="border-t border-[var(--border-subtle)] pt-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h2 className="text-[16px] font-bold text-[var(--text-primary)] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
            <span>Account Security &amp; PIN</span>
          </h2>
          <p className="text-[12.5px] text-[var(--text-secondary)] max-w-[62ch]">
            Forgot your 6-digit security PIN? Verify your current account password and a single-use 6-digit Email OTP to set a new PIN.
          </p>
        </div>

        {step === "idle" ? (
          <button
            type="button"
            data-testid="open-reset-pin-btn"
            onClick={openFlow}
            className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            Forgot / Reset PIN
          </button>
        ) : (
          <button
            type="button"
            data-testid="close-reset-pin-btn"
            onClick={closeFlow}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
          >
            {step === "success" ? "Done" : "Cancel"}
          </button>
        )}
      </div>

      {isLocked && (
        <div
          role="alert"
          data-testid="reset-pin-lockout-banner"
          className="rounded-[var(--radius-md)] border border-[var(--status-danger-solid)] bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-ink)] flex items-start gap-2.5"
        >
          <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-semibold">PIN reset temporarily locked (HTTP 429)</p>
            <p className="text-[12.5px]">
              Too many failed verification attempts. Try again in{" "}
              <span className="font-mono-num font-semibold" data-testid="reset-pin-lockout-timer">
                {formatCountdown(lockoutSeconds)}
              </span>
              .
            </p>
          </div>
        </div>
      )}

      {step !== "idle" && (
        <div
          data-testid="reset-pin-panel"
          className="transition-none rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4"
        >
          {error && !isLocked && (
            <div
              role="alert"
              data-testid="reset-pin-error"
              data-error-code={error.code}
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-solid)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--status-danger-ink)] flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error.message}</span>
            </div>
          )}

          {step === "request" && (
            <form onSubmit={submitPasswordStep} className="space-y-4" noValidate>
              <div className="space-y-1">
                <h3 className="text-[14.5px] font-bold text-[var(--text-primary)]">
                  Step 1 of 2 · Confirm Your Account Password
                </h3>
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                  We will send a single-use 6-digit verification code to{" "}
                  <span className="font-mono text-[var(--text-primary)]">{emailMasked || user.emailMasked}</span>{" "}
                  (valid for 10 minutes).
                </p>
              </div>

              <div className="max-w-[440px]">
                <FloatingInput
                  id="reset-pin-current-password"
                  data-testid="reset-pin-current-password"
                  label="Current Account Password"
                  type={showCurrentPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={currentPassword}
                  disabled={busy || isLocked}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  endAdornment={
                    <VisibilityToggleButton
                      shown={showCurrentPassword}
                      onToggle={() => setShowCurrentPassword((v) => !v)}
                      fieldLabel="current password"
                    />
                  }
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={busy || isLocked}
                  data-testid="reset-pin-request-btn"
                  className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? "Sending Verification Code..." : "Send 6-Digit Email OTP"}
                </button>
              </div>
            </form>
          )}

          {step === "confirm" && (
            <form onSubmit={submitConfirmStep} className="space-y-4" noValidate>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-secondary)] flex items-start gap-2">
                <MailCheck className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Verification code sent to{" "}
                  <strong className="font-mono text-[var(--text-primary)]">{emailMasked || user.emailMasked}</strong>.
                  Enter the 6-digit code within 10 minutes to set your new PIN.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <FloatingInput
                  id="reset-pin-otp-input"
                  data-testid="reset-pin-otp-input"
                  label="6-Digit Email OTP"
                  {...numericInputProps((next) => setOtp(next), 6)}
                  autoComplete="one-time-code"
                  value={otp}
                  disabled={busy || isLocked}
                  onChange={(e) => setOtp(sanitizeNumericInput(e.target.value).slice(0, 6))}
                  inputClassName="font-mono-num tracking-[0.25em]"
                  helperText="Single-use code from your email"
                />

                <FloatingInput
                  id="reset-pin-new-pin-input"
                  data-testid="reset-pin-new-pin-input"
                  label="New 6-Digit PIN"
                  type={showNewPin ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="new-password"
                  value={newPin}
                  disabled={busy || isLocked}
                  onChange={(e) => setNewPin(sanitizeNumericInput(e.target.value).slice(0, 6))}
                  inputClassName="font-mono-num tracking-[0.25em]"
                  helperText="Avoid 000000, 123456, 654321"
                  endAdornment={
                    <VisibilityToggleButton
                      shown={showNewPin}
                      onToggle={() => setShowNewPin((v) => !v)}
                      fieldLabel="new PIN"
                    />
                  }
                />

                <FloatingInput
                  id="reset-pin-confirm-pin-input"
                  data-testid="reset-pin-confirm-pin-input"
                  label="Confirm 6-Digit PIN"
                  type={showConfirmPin ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="new-password"
                  value={confirmPin}
                  disabled={busy || isLocked}
                  onChange={(e) => setConfirmPin(sanitizeNumericInput(e.target.value).slice(0, 6))}
                  inputClassName="font-mono-num tracking-[0.25em]"
                  helperText="Re-enter your new 6-digit PIN"
                  endAdornment={
                    <VisibilityToggleButton
                      shown={showConfirmPin}
                      onToggle={() => setShowConfirmPin((v) => !v)}
                      fieldLabel="confirm PIN"
                    />
                  }
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={busy || isLocked}
                  data-testid="reset-pin-confirm-btn"
                  className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? "Updating Security PIN..." : "Confirm & Reset PIN"}
                </button>
                <button
                  type="button"
                  disabled={busy || isLocked || cooldownSeconds > 0}
                  data-testid="reset-pin-resend-btn"
                  onClick={() => void submitPasswordStep()}
                  className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {cooldownSeconds > 0 ? `Resend in ${cooldownSeconds}s` : "Resend Code"}
                </button>
              </div>
            </form>
          )}

          {step === "success" && (
            <div
              role="status"
              data-testid="reset-pin-success"
              className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)] bg-[var(--status-success-bg)]/45 px-4 py-3.5 text-[13px] text-[var(--text-primary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[var(--status-success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-[var(--status-success-ink)]">
                    Security PIN Updated
                  </p>
                  <p className="text-[12.5px] text-[var(--text-secondary)]">
                    Your 6-digit security PIN has been reset. Any previous unused codes were invalidated and a security alert was added to your notifications.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/account/notifications"
                  data-testid="reset-pin-view-notifications"
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center"
                >
                  View Alerts
                </Link>
                <button
                  type="button"
                  data-testid="reset-pin-again-btn"
                  onClick={openFlow}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
                >
                  Reset Again
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
