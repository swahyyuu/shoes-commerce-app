import { CheckCircle2, Fingerprint, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { BrandMark } from "@common/components/BrandMark";
import { useCustomer } from "../context/CustomerContext";
import { sanitizeNextPath } from "../components/RequireCustomerAuth";
import {
  CUSTOMER_MOCK_PERSONAS,
  type SafeCustomerProfile,
} from "../data/mockData";
import {
  SANDBOX_DEMO_PIN,
  loginWithPasskeyMock,
  loginWithPinMock,
  registerCustomerMock,
  verifyOtpMock,
} from "../services/customerApi";
import { CustomerApiError, customerLiveApi } from "../services/liveClient";

function SplitAuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-6">
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-2">
        <div className="hidden md:flex flex-col justify-between p-8 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)]">
          <BrandMark />
          <div className="space-y-4">
            <div className="rounded-[var(--radius-lg)] shoe-mat p-4 max-w-[260px] mx-auto">
              <img
                src="/shoes-catalog/nike-air-force-1-low/01-hero.webp"
                alt=""
                className="w-full object-contain shoe-cutout-img"
              />
            </div>
            <ul className="space-y-2.5 text-[13px] text-[var(--text-secondary)]">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success-ink)] shrink-0" />
                Argon2id-class hashed 6-digit PIN &amp; WebAuthn Passkeys
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success-ink)] shrink-0" />
                30-day dormant account Email OTP double verification
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success-ink)] shrink-0" />
                7-day unworn shoe size exchange &amp; verified reviews
              </li>
            </ul>
          </div>
          <p className="text-[11px] font-mono text-[var(--text-muted)]">
            Sandbox Mode · Indonesia (WIB)
          </p>
        </div>

        <div className="p-6 sm:p-8 flex flex-col justify-center">
          <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            {title}
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            {subtitle}
          </p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { authStatus, liveMode } = useCustomer();
  const nextPath = sanitizeNextPath(params.get("next"));

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [otpChannel, setOtpChannel] = useState<"email" | "sms" | "whatsapp">(
    "email"
  );
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  if (authStatus === "authenticated") {
    return <Navigate to={nextPath} replace />;
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode) {
      if (!acceptedTerms) {
        setErrors(["You must accept Terms & Conditions (v1.0) to register."]);
        return;
      }
      setSubmitting(true);
      try {
        const res = await customerLiveApi.register({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          otpChannel,
          acceptedTerms,
        });
        setErrors([]);
        navigate(
          `/verify-otp?reason=register&channel=${otpChannel}&email=${encodeURIComponent(
            email.trim().toLowerCase()
          )}&challengeId=${encodeURIComponent(res.challengeId)}&next=${encodeURIComponent(nextPath)}`
        );
      } catch (err) {
        setErrors([err instanceof Error ? err.message : "Registration failed."]);
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const res = registerCustomerMock({
      fullName,
      email,
      phone,
      otpChannel,
      acceptedTerms,
    });
    if (!res.ok) {
      setErrors(res.errors);
      return;
    }
    setErrors([]);
    navigate(
      `/verify-otp?reason=register&channel=${otpChannel}&email=${encodeURIComponent(
        res.data.email
      )}&next=${encodeURIComponent(nextPath)}`
    );
  };

  return (
    <SplitAuthCard
      title="Create Customer Account"
      subtitle="Register once with multi-channel OTP verification."
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ValidationSummary errors={errors} />
        <div>
          <label htmlFor="reg-name" className="block text-[13px] font-medium mb-1">
            Full Name
          </label>
          <input
            id="reg-name"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g., Budi Hartono"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        <div>
          <label htmlFor="reg-email" className="block text-[13px] font-medium mb-1">
            Email Address
          </label>
          <input
            id="reg-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="e.g., budi@example.com"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        <div>
          <label htmlFor="reg-phone" className="block text-[13px] font-medium mb-1">
            Indonesian Mobile Number
          </label>
          <input
            id="reg-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g., 081234567890"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px] font-mono-num"
          />
        </div>
        <div>
          <span className="block text-[13px] font-medium mb-1.5">
            OTP Delivery Channel (Sandbox)
          </span>
          <div className="grid grid-cols-3 gap-2">
            {(["email", "sms", "whatsapp"] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setOtpChannel(ch)}
                aria-pressed={otpChannel === ch}
                className={`h-9 rounded-[var(--radius-md)] border text-[13px] font-medium capitalize cursor-pointer ${
                  otpChannel === ch
                    ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                }`}
              >
                {ch === "whatsapp" ? "WhatsApp" : ch.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-start gap-2.5 text-[12px] text-[var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I agree to the versioned Terms &amp; Conditions (<strong>v1.0</strong>) and Privacy Policy.
          </span>
        </label>
        <button
          type="submit"
          disabled={submitting}
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60"
        >
          {submitting ? "Sending OTP..." : "Send 6-Digit OTP"}
        </button>
        <p className="text-[13px] text-center text-[var(--text-secondary)]">
          Already have an account?{" "}
          <Link
            to={`/login${nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`}
            className="brand-link font-semibold hover:underline"
          >
            Sign In
          </Link>
        </p>
      </form>
    </SplitAuthCard>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { authStatus, liveMode, signInAsPersona, hydrateLiveUser } = useCustomer();
  const nextPath = sanitizeNextPath(params.get("next"));

  const [email, setEmail] = useState(liveMode ? "" : "budi@aus.local");
  const [pin, setPin] = useState("");
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntilMs, setLockedUntilMs] = useState<number | null>(null);
  const [lockSecsLeft, setLockSecsLeft] = useState(0);
  const [dormantDemo, setDormantDemo] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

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

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode) {
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail || !/^\d{6}$/.test(pin)) {
        setErrors(["Enter your email address and 6-digit numeric PIN."]);
        return;
      }
      setSubmitting(true);
      try {
        const res = await customerLiveApi.loginWithPin(cleanEmail, pin);
        if (res.status === 202 && res.data.challengeId) {
          setErrors([]);
          navigate(
            `/verify-otp?reason=dormant30d&channel=email&email=${encodeURIComponent(
              cleanEmail
            )}&challengeId=${encodeURIComponent(res.data.challengeId)}&next=${encodeURIComponent(nextPath)}`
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
          }
          setErrors([err.message]);
        } else {
          setErrors([err instanceof Error ? err.message : "Sign-in failed."]);
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const res = loginWithPinMock({
      email,
      pin,
      failedAttempts,
      lockedUntilMs,
      forceDormant: dormantDemo,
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
        `/verify-otp?reason=dormant30d&channel=email&email=${encodeURIComponent(
          res.profile.email
        )}&next=${encodeURIComponent(nextPath)}`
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
  };

  const handlePasskey = () => {
    if (liveMode) {
      if (typeof window === "undefined" || !("PublicKeyCredential" in window)) {
        setErrors(["Passkeys are not supported in this browser. Sign in with your 6-digit PIN."]);
        return;
      }
      setErrors([
        "Passkey sign-in requires a registered biometric credential on this device. Use your 6-digit PIN to sign in.",
      ]);
      return;
    }
    const res = loginWithPasskeyMock(email, dormantDemo);
    if (res.ok) {
      signInAsPersona(res.profile);
      navigate(nextPath, { replace: true });
    } else {
      navigate(
        `/verify-otp?reason=dormant30d&channel=email&email=${encodeURIComponent(
          res.profile.email
        )}&next=${encodeURIComponent(nextPath)}`
      );
    }
  };

  return (
    <SplitAuthCard
      title="Welcome Back"
      subtitle="Sign in with your 6-digit PIN or browser Passkey."
    >
      {!liveMode && (
        <div className="mb-4 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[12px] text-[var(--text-secondary)] space-y-1">
          <p className="flex items-center gap-2">
            <StatusBadge tone="info">Sandbox Mode</StatusBadge>
            Demo PIN: <strong className="font-mono-num">{SANDBOX_DEMO_PIN}</strong>
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Use <code>budi@aus.local</code> (active) or <code>sari@aus.local</code> (30-day dormant Email OTP challenge).
          </p>
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ValidationSummary errors={errors} />
        <div>
          <label htmlFor="login-email" className="block text-[13px] font-medium mb-1">
            Email Address
          </label>
          <input
            id="login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        <div>
          <label htmlFor="login-pin" className="block text-[13px] font-medium mb-1">
            6-Digit Customer PIN
          </label>
          <input
            id="login-pin"
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            disabled={lockSecsLeft > 0}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            placeholder="••••••"
            className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[18px] tracking-[0.4em] text-center font-mono-num disabled:opacity-60"
          />
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            {lockSecsLeft > 0
              ? `Locked (HTTP 423): ${Math.floor(lockSecsLeft / 60)}:${String(lockSecsLeft % 60).padStart(2, "0")} remaining.`
              : `5 failed attempts trigger a 15-minute lockout (${failedAttempts}/5 used).`}
          </p>
        </div>

        {!liveMode && (
          <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={dormantDemo}
              onChange={(e) => setDormantDemo(e.target.checked)}
            />
            Simulate 30-day dormant account (triggers Email OTP double check)
          </label>
        )}

        {lockSecsLeft > 0 && (
          <Link
            to={`/verify-otp?reason=pin_recovery&channel=email&email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`}
            className="block w-full text-center text-[12px] font-semibold brand-link hover:underline"
          >
            Recover locked PIN via 6-digit OTP →
          </Link>
        )}

        <button
          type="submit"
          disabled={lockSecsLeft > 0 || submitting}
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-50"
        >
          {submitting ? "Signing In..." : "Sign In with PIN"}
        </button>

        <button
          type="button"
          onClick={handlePasskey}
          className="w-full h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Fingerprint className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
          Sign In with Passkey
        </button>

        <p className="text-[13px] text-center text-[var(--text-secondary)]">
          New shopper?{" "}
          <Link
            to={`/register${nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`}
            className="brand-link font-semibold hover:underline"
          >
            Create Account
          </Link>
        </p>
      </form>
    </SplitAuthCard>
  );
}

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { liveMode, signInAsPersona, hydrateLiveUser } = useCustomer();

  const reason = params.get("reason") ?? "register";
  const channel = (params.get("channel") ?? "email") as "email" | "sms" | "whatsapp";
  const email = params.get("email") ?? (liveMode ? "" : "budi@aus.local");
  const initialChallengeId = params.get("challengeId") ?? "";
  const nextPath = sanitizeNextPath(params.get("next"));

  const [challengeId, setChallengeId] = useState(initialChallengeId);
  const [otp, setOtp] = useState("");
  const [newPin, setNewPin] = useState("");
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
      return;
    }
    try {
      const res =
        reason === "pin_recovery"
          ? await customerLiveApi.requestPinReset(email, channel)
          : await customerLiveApi.resendOtp({
              email,
              channel,
              purpose: reason === "dormant30d" ? "dormant_verify" : "signup",
            });
      if (res.challengeId) setChallengeId(res.challengeId);
      setCooldown(60);
      setError(null);
      setNotice("A new 6-digit verification code has been dispatched.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend OTP.");
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode) {
      if (!/^\d{6}$/.test(otp)) {
        setError("Enter the 6-digit numeric OTP code.");
        return;
      }
      if (!challengeId) {
        setError("Verification challenge missing. Request a new OTP code.");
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
        setError(err instanceof Error ? err.message : "OTP verification failed.");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const res = verifyOtpMock(otp);
    if (!res.ok) {
      setError(res.error ?? "Enter the 6-digit numeric OTP code.");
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
      title={
        reason === "dormant30d"
          ? "30-Day Security Verification"
          : reason === "pin_recovery"
            ? "Recover PIN via OTP"
            : "Verify 6-Digit OTP"
      }
      subtitle={
        reason === "dormant30d"
          ? `Your account has been inactive for 30+ days. Enter the Email OTP sent to ${email}.`
          : `Sent via ${channel.toUpperCase()} to ${email}. Valid for 5 minutes.`
      }
    >
      <div className="mb-4 rounded-[var(--radius-md)] bg-[var(--bg-surface)] p-3 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
        <ShieldCheck className="w-4 h-4 text-[var(--status-info-ink)] shrink-0" />
        <span>
          {liveMode ? (
            "Enter the 6-digit code sent to your inbox (Mailpit in local sandbox)."
          ) : (
            <>
              <StatusBadge tone="info">Sandbox Mode</StatusBadge> Enter any 6 digits to preview verification.
            </>
          )}
        </span>
      </div>
      <form onSubmit={onSubmit} className="space-y-4">
        {notice && <StatusBadge tone="success">{notice}</StatusBadge>}
        {error && <ValidationSummary errors={[error]} />}
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
          placeholder="000000"
          aria-label="6-digit OTP code"
          className="w-full h-12 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[22px] tracking-[0.5em] text-center font-mono-num"
        />
        {liveMode && reason === "pin_recovery" && (
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
            placeholder="New 6-digit PIN"
            aria-label="New 6-digit PIN"
            className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[18px] tracking-[0.4em] text-center font-mono-num"
          />
        )}
        <button
          type="submit"
          disabled={submitting}
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60"
        >
          {submitting ? "Verifying..." : "Verify & Continue"}
        </button>
        <div className="text-center">
          <button
            type="button"
            disabled={cooldown > 0}
            onClick={() => void onResend()}
            className="text-[12px] font-semibold brand-link hover:underline disabled:opacity-50 cursor-pointer"
          >
            {cooldown > 0 ? `Resend OTP in ${cooldown}s` : "Resend 6-digit OTP"}
          </button>
        </div>
      </form>
    </SplitAuthCard>
  );
}
