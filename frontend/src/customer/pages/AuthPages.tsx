import { ArrowLeft, Check, CheckCircle2, Clock, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { AusLogo } from "../components/AusLogo";
import { FloatingInput } from "@common/components/FloatingInput";
import {
  alphaInputProps,
  numericInputProps,
  sanitizeAlphaInput,
  sanitizeNumericInput,
} from "@common/utils/inputGuards";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { useCustomer } from "../context/CustomerContext";
import { sanitizeNextPath } from "../components/RequireCustomerAuth";
import {
  CUSTOMER_MOCK_PERSONAS,
  type SafeCustomerProfile,
} from "../data/mockData";
import {
  completeRegisterMock,
  loginPasswordMock,
  loginWithPinMock,
  requestRegisterEmailOtpMock,
  validatePasswordRules,
  verifyOtpMock,
} from "../services/customerApi";
import { CustomerApiError, customerLiveApi, getCustomerApiBase } from "../services/liveClient";

const TRIVIAL_PINS = new Set(["000000", "123456", "654321"]);

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  oauth_cancelled: "Google sign-in was cancelled. You can try again or sign in with email and password.",
  oauth_unverified_local_email:
    "An unverified account already exists with this email. Please verify your email before linking Google sign-in.",
  oauth_account_conflict: "This email is already linked to a different Google account.",
  oauth_failed: "Google sign-in could not be completed. Please try again.",
  oauth_unconfigured: "Google sign-in is not configured in this environment yet.",
};

function PasswordEyeButton({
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
      aria-pressed={shown}
      aria-label={shown ? `Hide ${fieldLabel}` : `Show ${fieldLabel}`}
      className="h-9 w-9 inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer transition-colors"
    >
      {shown ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
    </button>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.83z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.1-6.7-4.93H1.3v3.09A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.3 14.31A7.2 7.2 0 0 1 4.92 12c0-.8.14-1.58.38-2.31V6.6H1.3A12 12 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.6 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.3 6.6l4 3.09c.94-2.83 3.58-4.93 6.7-4.93z"
      />
    </svg>
  );
}

function GoogleAuthButton({ nextPath, liveMode }: { nextPath: string; liveMode: boolean }) {
  const [configured, setConfigured] = useState<boolean | null>(liveMode ? null : false);
  const [showUnavailableHint, setShowUnavailableHint] = useState(false);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .getGoogleOAuthStatus()
      .then((res) => {
        if (active) setConfigured(res.configured);
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode]);

  const handleClick = () => {
    if (liveMode && configured) {
      const target = `${getCustomerApiBase()}/auth/google?next=${encodeURIComponent(nextPath)}`;
      window.location.assign(target);
      return;
    }
    setShowUnavailableHint(true);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-[var(--border-subtle)]" aria-hidden="true" />
        <span className="text-[12px] text-[var(--text-muted)]">or</span>
        <span className="h-px flex-1 bg-[var(--border-subtle)]" aria-hidden="true" />
      </div>
      <button
        type="button"
        data-testid="google-oauth-button"
        onClick={handleClick}
        className="w-full h-11 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[14px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-2.5 cursor-pointer transition-colors"
      >
        <GoogleIcon />
        <span>Continue with Google</span>
      </button>
      {showUnavailableHint && !configured && (
        <p
          role="status"
          data-testid="google-oauth-unavailable"
          className="text-[12px] text-center text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[var(--radius-md)] px-3 py-2"
        >
          Google sign-in is not configured in this environment yet. Please continue with your email address.
        </p>
      )}
    </div>
  );
}

function SplitAuthCard({
  imageSrc,
  imageAlt,
  heroEyebrow,
  heroCaption,
  title,
  subtitle,
  children,
}: {
  imageSrc: string;
  imageAlt: string;
  heroEyebrow: string;
  heroCaption: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-[1040px] px-4 sm:px-6 py-6 sm:py-10">
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[600px]">
        <div className="relative md:col-span-6 h-[200px] md:h-auto bg-[#15110F] overflow-hidden">
          <img
            src={imageSrc}
            alt={imageAlt}
            width={800}
            height={1000}
            loading="eager"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#15110F]/85 via-[#15110F]/30 to-[#15110F]/15"
          />
          <div className="relative z-10 h-full p-5 sm:p-8 flex flex-col justify-between">
            <div className="inline-flex w-fit items-center rounded-[var(--radius-lg)] bg-[#FFFDF9]/94 px-3.5 py-2 backdrop-blur-sm">
              <AusLogo size="auth" lightBg />
            </div>
            <div className="space-y-1 max-w-[340px]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#FFE5BF]">
                {heroEyebrow}
              </p>
              <p className="text-[18px] sm:text-[22px] font-bold leading-tight text-[#FFFDF9] font-display">
                {heroCaption}
              </p>
            </div>
          </div>
        </div>

        <div className="md:col-span-6 p-6 sm:p-10 flex flex-col justify-center bg-[var(--bg-elevated)]">
          <h1 className="text-[24px] sm:text-[28px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            {title}
          </h1>
          <p className="mt-1.5 text-[14px] text-[var(--text-secondary)]">
            {subtitle}
          </p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

const REGISTER_STEPS = [
  { num: 1, label: "Email" },
  { num: 2, label: "Verify Code" },
  { num: 3, label: "Account Details" },
] as const;

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { authStatus, liveMode } = useCustomer();
  const nextPath = sanitizeNextPath(params.get("next"));

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState("");
  const [emailMasked, setEmailMasked] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [registrationToken, setRegistrationToken] = useState("");

  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  if (authStatus === "authenticated") {
    return <Navigate to={nextPath} replace />;
  }

  const pwRules = validatePasswordRules(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  const maskPreviewEmail = (addr: string) => {
    const [local, domain] = addr.split("@");
    if (!local || !domain) return addr;
    return `${local[0] ?? "*"}***@${domain}`;
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setNotice(null);
    if (!liveMode) {
      const check = requestRegisterEmailOtpMock(cleanEmail);
      if (!check.ok) {
        setErrors(check.errors);
        return;
      }
      setErrors([]);
      setEmail(check.email);
      setEmailMasked(maskPreviewEmail(check.email));
      setCooldown(60);
      setStep(2);
      setNotice("Enter the 6-digit verification code sent to your email.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await customerLiveApi.requestRegisterOtp(cleanEmail);
      setErrors([]);
      setEmail(cleanEmail);
      setEmailMasked(res.emailMasked);
      setChallengeId(res.challengeId);
      setCooldown(res.cooldownSeconds || 60);
      setStep(2);
      setNotice("A 6-digit verification code has been sent to your email inbox.");
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Could not send verification code."]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0) return;
    if (!liveMode) {
      setCooldown(60);
      setNotice("A new verification code has been sent to your email.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await customerLiveApi.requestRegisterOtp(email);
      setChallengeId(res.challengeId);
      setCooldown(res.cooldownSeconds || 60);
      setErrors([]);
      setNotice("A new 6-digit verification code has been sent to your email.");
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Could not resend verification code."]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!/^\d{6}$/.test(otpCode)) {
      setErrors(["Enter the 6-digit numeric verification code."]);
      return;
    }
    if (!liveMode) {
      const check = verifyOtpMock(otpCode);
      if (!check.ok) {
        setErrors([check.error ?? "Invalid verification code."]);
        return;
      }
      setErrors([]);
      setRegistrationToken("mock_reg_token");
      setStep(3);
      return;
    }
    setSubmitting(true);
    try {
      const res = await customerLiveApi.verifyRegisterOtp(challengeId, otpCode);
      setErrors([]);
      setRegistrationToken(res.registrationToken);
      setEmailMasked(res.emailMasked);
      setStep(3);
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Invalid or expired verification code."]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const localErrors: string[] = [];
    if (fullName.trim().length < 2) localErrors.push("Full name must be at least 2 characters.");
    if (!pwRules.allValid) {
      localErrors.push("Password must be 8+ characters and include uppercase, lowercase, and a number.");
    }
    if (password !== confirmPassword) localErrors.push("Passwords do not match.");
    if (!acceptedTerms) {
      localErrors.push("You must agree to the Terms & Conditions and Privacy Policy.");
    }
    if (localErrors.length > 0) {
      setErrors(localErrors);
      return;
    }

    if (!liveMode) {
      const res = completeRegisterMock({
        fullName: fullName.trim(),
        password,
        confirmPassword,
        acceptedTerms,
      });
      if (!res.ok) {
        setErrors(res.errors);
        return;
      }
      setErrors([]);
      navigate(
        `/login?registered=1&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`
      );
      return;
    }

    setSubmitting(true);
    try {
      await customerLiveApi.completeRegister({
        registrationToken,
        fullName: fullName.trim(),
        password,
        confirmPassword,
        acceptedTerms,
      });
      setErrors([]);
      navigate(
        `/login?registered=1&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`,
        { replace: true }
      );
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Could not create account."]);
    } finally {
      setSubmitting(false);
    }
  };

  const stepMeta =
    step === 1
      ? {
          title: "Create Your Account",
          subtitle: "Start with your email address to receive a 6-digit verification code.",
        }
      : step === 2
        ? {
            title: "Verify Your Email",
            subtitle: `Enter the 6-digit code sent to ${emailMasked || email}.`,
          }
        : {
            title: "Finish Account Setup",
            subtitle: "Add your name, create a strong password, and review our policies.",
          };

  return (
    <SplitAuthCard
      imageSrc="/media/auth/register-hero.webp"
      imageAlt="Fresh sneakers styled for everyday wear"
      heroEyebrow="Alpha Universal Sneakers"
      heroCaption="Every drop, size alert, and order tracked in one place."
      title={stepMeta.title}
      subtitle={stepMeta.subtitle}
    >
      <nav aria-label="Registration progress" className="mb-6">
        <ol className="flex items-center gap-2 text-[12px]">
          {REGISTER_STEPS.map((item, idx) => {
            const isCurrent = step === item.num;
            const isDone = step > item.num;
            return (
              <li
                key={item.num}
                aria-current={isCurrent ? "step" : undefined}
                className={`flex items-center gap-2 ${idx < REGISTER_STEPS.length - 1 ? "flex-1" : ""}`}
              >
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold shrink-0 ${
                    isDone
                      ? "bg-[var(--status-success-bg)] text-[var(--status-success-ink)]"
                      : isCurrent
                        ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-strong)]"
                  }`}
                >
                  {isDone ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : item.num}
                </span>
                <span
                  className={`whitespace-nowrap ${
                    isCurrent
                      ? "font-semibold text-[var(--text-primary)]"
                      : isDone
                        ? "font-medium text-[var(--status-success-ink)]"
                        : "text-[var(--text-muted)] hidden sm:inline"
                  }`}
                >
                  {item.label}
                </span>
                {idx < REGISTER_STEPS.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={`h-px flex-1 ${
                      isDone ? "bg-[var(--status-success-ink)]" : "bg-[var(--border-subtle)]"
                    }`}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {step === 1 && (
        <form onSubmit={handleRequestOtp} className="space-y-4" noValidate>
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="reg-email"
            label="Email Address"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            helperText="Example: name@example.com"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
          >
            {submitting ? "Sending Code..." : "Send Verification Code"}
          </button>

          <GoogleAuthButton nextPath={nextPath} liveMode={liveMode} />

          <p className="text-[13px] text-center text-[var(--text-secondary)] pt-1">
            Already have an account?{" "}
            <Link
              to={`/login${nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`}
              className="brand-link font-semibold hover:underline"
            >
              Sign In
            </Link>
          </p>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleVerifyOtp} className="space-y-4" noValidate>
          {notice && <StatusBadge tone="info">{notice}</StatusBadge>}
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="reg-otp-code"
            label="6-Digit Email Verification Code"
            autoComplete="one-time-code"
            {...numericInputProps((next) => setOtpCode(next), 6)}
            value={otpCode}
            onChange={(e) => setOtpCode(sanitizeNumericInput(e.target.value).slice(0, 6))}
            inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
            helperText="Example: 482917 · Code expires in 5 minutes"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
          >
            {submitting ? "Verifying..." : "Verify Code"}
          </button>
          <div className="flex items-center justify-between text-[13px]">
            <button
              type="button"
              onClick={() => {
                setStep(1);
                setOtpCode("");
                setErrors([]);
                setNotice(null);
              }}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Change email
            </button>
            <button
              type="button"
              disabled={cooldown > 0 || submitting}
              onClick={() => void handleResendOtp()}
              className="font-semibold brand-link hover:underline disabled:opacity-50 cursor-pointer"
            >
              {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
            </button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={handleCompleteRegister} className="space-y-4" noValidate>
          <div className="flex items-center gap-2 text-[12px] text-[var(--status-success-ink)] bg-[var(--status-success-bg)] rounded-[var(--radius-md)] px-3 py-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Email verified: <strong>{emailMasked || email}</strong></span>
          </div>
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="reg-name"
            label="Full Name"
            autoComplete="name"
            {...alphaInputProps((next) => setFullName(next), 80)}
            value={fullName}
            onChange={(e) => setFullName(sanitizeAlphaInput(e.target.value).slice(0, 80))}
            helperText="Example: Budi Hartono"
          />
          <FloatingInput
            id="reg-password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText="Example: Use a unique passphrase with numbers"
            endAdornment={
              <PasswordEyeButton
                shown={showPassword}
                onToggle={() => setShowPassword((s) => !s)}
                fieldLabel="password"
              />
            }
          />
          <ul
            aria-label="Password requirements"
            className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]"
          >
            {[
              { ok: pwRules.minLength, text: "8+ characters" },
              { ok: pwRules.hasUpper, text: "Uppercase letter" },
              { ok: pwRules.hasLower, text: "Lowercase letter" },
              { ok: pwRules.hasDigit, text: "At least one number" },
            ].map((rule) => (
              <li
                key={rule.text}
                className={`flex items-center gap-1.5 ${
                  rule.ok ? "text-[var(--status-success-ink)] font-medium" : "text-[var(--text-muted)]"
                }`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{rule.text}</span>
              </li>
            ))}
          </ul>
          <FloatingInput
            id="reg-confirm-password"
            label="Confirm Password"
            type={showConfirmPassword ? "text" : "password"}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            helperText={
              confirmPassword.length === 0
                ? "Re-enter the exact same password"
                : passwordsMatch
                  ? "Passwords match"
                  : "Passwords do not match yet"
            }
            endAdornment={
              <PasswordEyeButton
                shown={showConfirmPassword}
                onToggle={() => setShowConfirmPassword((s) => !s)}
                fieldLabel="confirm password"
              />
            }
          />
          <label className="flex items-start gap-2.5 text-[12px] text-[var(--text-secondary)] cursor-pointer leading-relaxed">
            <input
              id="reg-terms"
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--brand-primary-aa)]"
            />
            <span>
              I agree to the{" "}
              <Link to="/terms" className="brand-link font-semibold hover:underline">
                Terms &amp; Conditions
              </Link>{" "}
              and{" "}
              <Link to="/privacy" className="brand-link font-semibold hover:underline">
                Privacy Policy
              </Link>
              .
            </span>
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
          >
            {submitting ? "Creating Account..." : "Create Account"}
          </button>
          <p className="text-[12px] text-center text-[var(--text-muted)]">
            After creating your account, you will set a 6-digit security PIN on your first sign-in.
          </p>
        </form>
      )}
    </SplitAuthCard>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { authStatus, liveMode, signInAsPersona, hydrateLiveUser, clearAuthRedirectReason } =
    useCustomer();
  const nextPath = sanitizeNextPath(params.get("next"));
  const reasonParam = params.get("reason");
  const mfaParam = params.get("mfa");
  const registeredParam = params.get("registered");
  const oauthErrorParam = params.get("error");
  const initialEmail = params.get("email") ?? (liveMode ? "" : "budi@aus.local");

  useEffect(() => {
    if (reasonParam === "session_expired") {
      clearAuthRedirectReason();
    }
  }, [reasonParam, clearAuthRedirectReason]);

  const [step, setStep] = useState<"password" | "pin_verify" | "pin_setup">("password");
  const [email, setEmail] = useState(initialEmail);
  const [emailMasked, setEmailMasked] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntilMs, setLockedUntilMs] = useState<number | null>(null);
  const [lockSecsLeft, setLockSecsLeft] = useState(0);

  const [errors, setErrors] = useState<string[]>(() =>
    oauthErrorParam && OAUTH_ERROR_MESSAGES[oauthErrorParam]
      ? [OAUTH_ERROR_MESSAGES[oauthErrorParam]!]
      : []
  );
  const [submitting, setSubmitting] = useState(false);

  // Resume Step 2 safely after Google OAuth callback redirect (token stays strictly in HttpOnly cookie).
  useEffect(() => {
    if (!liveMode || !mfaParam) return;
    let active = true;
    customerLiveApi
      .getMfaStatus()
      .then((res) => {
        if (!active || !res.active) return;
        setEmailMasked(res.emailMasked);
        setStep(res.mode === "pin_setup" ? "pin_setup" : "pin_verify");
      })
      .catch(() => {
        if (!active) return;
        setStep("password");
        setErrors(["Verification step expired. Please sign in again."]);
      });
    return () => {
      active = false;
    };
  }, [liveMode, mfaParam]);

  useEffect(() => {
    if (!lockedUntilMs) {
      setLockSecsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockedUntilMs - Date.now()) / 1000));
      setLockSecsLeft(rem);
      if (rem === 0) {
        setLockedUntilMs(null);
        setFailedAttempts(0);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [lockedUntilMs]);

  if (authStatus === "authenticated") {
    return <Navigate to={nextPath} replace />;
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setErrors(["Enter your email address and password."]);
      return;
    }

    if (!liveMode) {
      const check = loginPasswordMock(cleanEmail, password);
      if (!check.ok) {
        setErrors([check.error]);
        return;
      }
      setErrors([]);
      setEmailMasked(check.profile.emailMasked);
      setStep("pin_verify");
      return;
    }

    setSubmitting(true);
    try {
      const res = await customerLiveApi.loginWithPassword(cleanEmail, password);
      setErrors([]);
      setEmailMasked(res.emailMasked);
      setPassword("");
      setStep(res.mode === "pin_setup" ? "pin_setup" : "pin_verify");
    } catch (err) {
      setErrors([err instanceof Error ? err.message : "Invalid email or password."]);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePinVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(pin)) {
      setErrors(["Enter your 6-digit numeric PIN."]);
      return;
    }

    if (!liveMode) {
      const res = loginWithPinMock({
        email,
        pin,
        failedAttempts,
        lockedUntilMs,
      });
      if (res.ok) {
        setErrors([]);
        setFailedAttempts(0);
        signInAsPersona(res.profile);
        navigate(nextPath, { replace: true });
        return;
      }
      if (res.status === 202) {
        setErrors([]);
        navigate(
          `/verify-otp?reason=dormant30d&email=${encodeURIComponent(res.profile.email)}&next=${encodeURIComponent(nextPath)}`
        );
        return;
      }
      if (res.status === 423) {
        setLockedUntilMs(res.lockedUntilMs);
        setErrors([res.error]);
        return;
      }
      if (res.status === 401) {
        setFailedAttempts(res.failedAttempts);
        setErrors([res.error]);
        return;
      }
      setErrors([res.error]);
      return;
    }

    setSubmitting(true);
    try {
      const res = await customerLiveApi.verifyLoginPin(pin);
      if (res.status === 202 && res.data.challengeId) {
        setErrors([]);
        navigate(
          `/verify-otp?reason=dormant30d&email=${encodeURIComponent(email.trim().toLowerCase())}&challengeId=${encodeURIComponent(res.data.challengeId)}&next=${encodeURIComponent(nextPath)}`
        );
        return;
      }
      if (res.data.user) {
        setErrors([]);
        setFailedAttempts(0);
        hydrateLiveUser(res.data.user);
        navigate(nextPath, { replace: true });
        return;
      }
      setErrors(["Unexpected authentication response. Please try again."]);
    } catch (err) {
      if (err instanceof CustomerApiError) {
        if (err.status === 423) {
          const remSecs =
            typeof err.details?.remainingSeconds === "number"
              ? err.details.remainingSeconds
              : 15 * 60;
          setLockedUntilMs(Date.now() + remSecs * 1000);
        } else if (err.status === 401 && typeof err.details?.attemptsRemaining === "number") {
          setFailedAttempts(Math.max(0, 5 - err.details.attemptsRemaining));
        } else if (err.status === 429 || err.code === "MFA_EXPIRED" || err.code === "MFA_REQUIRED") {
          setStep("password");
          setPin("");
        }
        setErrors([err.message]);
      } else {
        setErrors([err instanceof Error ? err.message : "PIN verification failed."]);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handlePinSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(pin)) {
      setErrors(["PIN must be exactly 6 digits."]);
      return;
    }
    if (TRIVIAL_PINS.has(pin)) {
      setErrors(["Choose a stronger PIN (avoid 000000, 123456, or 654321)."]);
      return;
    }
    if (pin !== confirmPin) {
      setErrors(["PINs do not match."]);
      return;
    }

    if (!liveMode) {
      const matched =
        CUSTOMER_MOCK_PERSONAS.find((p) => p.email === email.trim().toLowerCase()) ??
        CUSTOMER_MOCK_PERSONAS[0]!;
      signInAsPersona(matched);
      navigate(nextPath, { replace: true });
      return;
    }

    setSubmitting(true);
    try {
      const res = await customerLiveApi.setupInitialPin(pin, confirmPin);
      setErrors([]);
      hydrateLiveUser(res.user);
      navigate(nextPath, { replace: true });
    } catch (err) {
      if (err instanceof CustomerApiError && (err.code === "MFA_EXPIRED" || err.code === "MFA_REQUIRED")) {
        setStep("password");
        setPin("");
        setConfirmPin("");
      }
      setErrors([err instanceof Error ? err.message : "Could not save PIN."]);
    } finally {
      setSubmitting(false);
    }
  };

  const headingMeta =
    step === "password"
      ? {
          title: "Welcome Back",
          subtitle: "Sign in with your email and password.",
        }
      : step === "pin_setup"
        ? {
            title: "Create Your 6-Digit PIN",
            subtitle: `Set a security PIN for ${emailMasked || email} to complete sign-in.`,
          }
        : {
            title: "Enter Your 6-Digit PIN",
            subtitle: `Complete sign-in for ${emailMasked || email}.`,
          };

  return (
    <SplitAuthCard
      imageSrc="/media/auth/login-hero.webp"
      imageAlt="Curated sneaker pair ready for delivery"
      heroEyebrow="Alpha Universal Sneakers"
      heroCaption="Step back into your orders, wishlist, and size alerts."
      title={headingMeta.title}
      subtitle={headingMeta.subtitle}
    >
      {reasonParam === "session_expired" && step === "password" && (
        <div
          role="status"
          data-testid="login-session-expired-notice"
          className="mb-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] px-3.5 py-2.5 text-[13px] flex items-start gap-2.5"
        >
          <Clock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Your session expired due to inactivity. Please sign in again to continue.
          </span>
        </div>
      )}

      {reasonParam === "cart" && step === "password" && (
        <div
          role="status"
          data-testid="login-cart-notice"
          className="mb-4 rounded-[var(--radius-md)] bg-[var(--status-info-bg)] text-[var(--status-info-ink)] px-3 py-2.5 text-[13px] flex items-center gap-2"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Sign in as a customer to add items to your cart.</span>
        </div>
      )}

      {registeredParam === "1" && step === "password" && (
        <div className="mb-4 rounded-[var(--radius-md)] bg-[var(--status-success-bg)] text-[var(--status-success-ink)] px-3 py-2.5 text-[13px] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Account created! Sign in below to set your 6-digit security PIN.</span>
        </div>
      )}

      {step === "password" && (
        <form onSubmit={handlePasswordSubmit} className="space-y-4" noValidate>
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="login-email"
            label="Email Address"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            helperText="Example: name@example.com"
          />
          <FloatingInput
            id="login-password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText="Enter the password you set when creating your account"
            endAdornment={
              <PasswordEyeButton
                shown={showPassword}
                onToggle={() => setShowPassword((s) => !s)}
                fieldLabel="password"
              />
            }
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
          >
            {submitting ? "Checking Credentials..." : "Continue"}
          </button>

          <GoogleAuthButton nextPath={nextPath} liveMode={liveMode} />

          <p className="text-[13px] text-center text-[var(--text-secondary)] pt-1">
            Don&apos;t have an account?{" "}
            <Link
              to={`/register${nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`}
              className="brand-link font-semibold hover:underline"
            >
              Create Account
            </Link>
          </p>
        </form>
      )}

      {step === "pin_verify" && (
        <form onSubmit={handlePinVerifySubmit} className="space-y-4" noValidate>
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="login-pin"
            label="6-Digit Security PIN"
            type={showPin ? "text" : "password"}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={pin}
            disabled={lockSecsLeft > 0}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
            helperText={
              lockSecsLeft > 0
                ? `Locked (HTTP 423): ${Math.floor(lockSecsLeft / 60)}:${String(lockSecsLeft % 60).padStart(2, "0")} remaining.`
                : `5 failed attempts trigger a 15-minute lockout (${failedAttempts}/5 used).`
            }
            endAdornment={
              <PasswordEyeButton
                shown={showPin}
                onToggle={() => setShowPin((s) => !s)}
                fieldLabel="PIN"
              />
            }
          />
          {lockSecsLeft > 0 && (
            <Link
              to={`/verify-otp?reason=pin_recovery&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`}
              className="block w-full text-center text-[13px] font-semibold brand-link hover:underline"
            >
              Recover locked PIN via Email OTP →
            </Link>
          )}
          <button
            type="submit"
            disabled={lockSecsLeft > 0 || submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-50 transition-colors"
          >
            {submitting ? "Verifying PIN..." : "Verify PIN & Sign In"}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep("password");
              setPin("");
              setErrors([]);
            }}
            className="w-full text-[13px] inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to email &amp; password
          </button>
        </form>
      )}

      {step === "pin_setup" && (
        <form onSubmit={handlePinSetupSubmit} className="space-y-4" noValidate>
          <ValidationSummary errors={errors} />
          <FloatingInput
            id="setup-pin"
            label="New 6-Digit PIN"
            type={showPin ? "text" : "password"}
            inputMode="numeric"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
            helperText="Avoid obvious sequences like 000000, 123456, or 654321"
            endAdornment={
              <PasswordEyeButton
                shown={showPin}
                onToggle={() => setShowPin((s) => !s)}
                fieldLabel="new PIN"
              />
            }
          />
          <FloatingInput
            id="setup-confirm-pin"
            label="Confirm 6-Digit PIN"
            type={showConfirmPin ? "text" : "password"}
            inputMode="numeric"
            maxLength={6}
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
            inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
            helperText="Re-enter your 6-digit security PIN"
            endAdornment={
              <PasswordEyeButton
                shown={showConfirmPin}
                onToggle={() => setShowConfirmPin((s) => !s)}
                fieldLabel="confirm PIN"
              />
            }
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
          >
            {submitting ? "Saving PIN..." : "Save PIN & Sign In"}
          </button>
        </form>
      )}
    </SplitAuthCard>
  );
}

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { liveMode, signInAsPersona, hydrateLiveUser } = useCustomer();

  const reason = params.get("reason") ?? "dormant30d";
  const email = params.get("email") ?? (liveMode ? "" : "sari@aus.local");
  const initialChallengeId = params.get("challengeId") ?? "";
  const nextPath = sanitizeNextPath(params.get("next"));

  const [challengeId, setChallengeId] = useState(initialChallengeId);
  const [otp, setOtp] = useState("");
  const [newPin, setNewPin] = useState("");
  const [showNewPin, setShowNewPin] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const onResend = async () => {
    if (!liveMode) {
      setCooldown(60);
      setNotice("A new 6-digit verification code has been sent to your email.");
      return;
    }
    try {
      const res =
        reason === "pin_recovery"
          ? await customerLiveApi.requestPinReset(email)
          : await customerLiveApi.resendOtp({
              email,
              channel: "email",
              purpose: reason === "dormant30d" ? "dormant_verify" : "signup",
            });
      if (res.challengeId) setChallengeId(res.challengeId);
      setCooldown(60);
      setError(null);
      setNotice("A new 6-digit verification code has been dispatched to your email.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend verification code.");
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit numeric verification code.");
      return;
    }
    if (liveMode) {
      if (!challengeId) {
        setError("Verification challenge missing. Request a new email code.");
        return;
      }
      setSubmitting(true);
      try {
        if (reason === "pin_recovery") {
          if (!/^\d{6}$/.test(newPin)) {
            setError("Enter a valid 6-digit new PIN.");
            setSubmitting(false);
            return;
          }
          await customerLiveApi.confirmPinReset(challengeId, otp, newPin);
          setError(null);
          navigate("/login", { replace: true });
          return;
        }
        const res =
          reason === "dormant30d"
            ? await customerLiveApi.verifyDormantOtp(challengeId, otp)
            : await customerLiveApi.verifyOtp(challengeId, otp);
        setError(null);
        hydrateLiveUser(res.user);
        navigate(nextPath, { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Verification failed.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const res = verifyOtpMock(otp);
    if (!res.ok) {
      setError(res.error ?? "Enter the 6-digit numeric verification code.");
      return;
    }
    setError(null);
    const matched: SafeCustomerProfile =
      CUSTOMER_MOCK_PERSONAS.find((p) => p.email === email.toLowerCase()) ??
      CUSTOMER_MOCK_PERSONAS[0]!;
    signInAsPersona({ ...matched, isDormant30Days: false });
    navigate(nextPath, { replace: true });
  };

  return (
    <SplitAuthCard
      imageSrc="/media/auth/login-hero.webp"
      imageAlt="Curated sneaker pair ready for delivery"
      heroEyebrow="Account Security"
      heroCaption="Quick email check to keep your account protected."
      title={
        reason === "dormant30d"
          ? "30-Day Security Verification"
          : reason === "pin_recovery"
            ? "Recover PIN via Email"
            : "Verify Email Code"
      }
      subtitle={
        reason === "dormant30d"
          ? `Your account has been inactive for 30+ days. Enter the code sent to ${email}.`
          : `Enter the 6-digit code sent to ${email}. Valid for 5 minutes.`
      }
    >
      <div className="mb-4 rounded-[var(--radius-md)] bg-[var(--bg-surface)] p-3 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
        <ShieldCheck className="w-4 h-4 text-[var(--status-info-ink)] shrink-0" aria-hidden="true" />
        <span>Check your email inbox for your 6-digit verification code.</span>
      </div>
      <form onSubmit={onSubmit} className="space-y-4">
        {notice && <StatusBadge tone="success">{notice}</StatusBadge>}
        {error && <ValidationSummary errors={[error]} />}
        <FloatingInput
          id="verify-otp-code"
          label="6-Digit OTP Code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
          inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
          helperText="Example: 482917 · Single-use code"
        />
        {liveMode && reason === "pin_recovery" && (
          <FloatingInput
            id="recovery-new-pin"
            label="New 6-Digit PIN"
            type={showNewPin ? "text" : "password"}
            inputMode="numeric"
            maxLength={6}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
            inputClassName="text-[18px] tracking-[0.4em] font-mono-num"
            helperText="Avoid obvious sequences like 000000 or 123456"
            endAdornment={
              <PasswordEyeButton
                shown={showNewPin}
                onToggle={() => setShowNewPin((s) => !s)}
                fieldLabel="new PIN"
              />
            }
          />
        )}
        <button
          type="submit"
          disabled={submitting}
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60 transition-colors"
        >
          {submitting ? "Verifying..." : "Verify & Continue"}
        </button>
        <div className="text-center">
          <button
            type="button"
            disabled={cooldown > 0}
            onClick={() => void onResend()}
            className="text-[13px] font-semibold brand-link hover:underline disabled:opacity-50 cursor-pointer"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend 6-digit code"}
          </button>
        </div>
      </form>
    </SplitAuthCard>
  );
}

export function TermsPage() {
  return (
    <div className="mx-auto max-w-[780px] px-4 sm:px-6 py-10 space-y-6">
      <div>
        <Link to="/register" className="text-[13px] font-semibold brand-link hover:underline">
          ← Back to Registration
        </Link>
        <h1 className="mt-3 text-[28px] sm:text-[32px] font-bold text-[var(--text-primary)]">
          Terms &amp; Conditions
        </h1>
        <p className="text-[13px] text-[var(--text-muted)] mt-1">
          Version 1.2 · Effective December 2026
        </p>
      </div>
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-4 text-[14px] text-[var(--text-secondary)] leading-relaxed">
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">1. Account Security</h2>
          <p>
            You are responsible for safeguarding your email account, password, and 6-digit security PIN. Never share verification codes sent to your email address.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">2. Orders, Pricing &amp; Stock Holds</h2>
          <p>
            All prices are displayed in Indonesian Rupiah (IDR). Confirmed unpaid orders reserve selected shoe sizes for 30 minutes before automatic expiry.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">3. 7-Day Easy Exchange &amp; Returns</h2>
          <p>
            Unworn sneakers with original box and tags may be requested for size exchange or refund within 7 days of confirmed delivery.
          </p>
        </section>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <div className="mx-auto max-w-[780px] px-4 sm:px-6 py-10 space-y-6">
      <div>
        <Link to="/register" className="text-[13px] font-semibold brand-link hover:underline">
          ← Back to Registration
        </Link>
        <h1 className="mt-3 text-[28px] sm:text-[32px] font-bold text-[var(--text-primary)]">
          Privacy Policy
        </h1>
        <p className="text-[13px] text-[var(--text-muted)] mt-1">
          Version 1.2 · Effective December 2026
        </p>
      </div>
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-4 text-[14px] text-[var(--text-secondary)] leading-relaxed">
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">1. Information We Collect</h2>
          <p>
            We collect your name, verified email address, optional delivery phone number, and shipping addresses solely to fulfill sneaker orders and protect your account.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">2. Encryption &amp; Protection</h2>
          <p>
            Personal contact details and street addresses are encrypted at rest. Passwords and 6-digit security PINs are stored exclusively as one-way salted cryptographic hashes.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-[17px] font-bold text-[var(--text-primary)]">3. Public Reviews &amp; Data Rights</h2>
          <p>
            Public product reviews never display your city, region, or contact details. You may export or request anonymizing deletion of your account from Account Settings when no active orders remain.
          </p>
        </section>
      </div>
    </div>
  );
}
