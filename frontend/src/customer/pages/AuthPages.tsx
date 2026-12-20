import { CheckCircle2, Fingerprint, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { BrandMark } from "@common/components/BrandMark";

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
            <img
              src="/images/shoes/compass-gazelle-low.svg"
              alt=""
              className="w-full max-w-[260px] mx-auto"
            />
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
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [otpChannel, setOtpChannel] = useState<"email" | "sms" | "whatsapp">("email");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: string[] = [];
    if (fullName.trim().length < 2) errs.push("Enter your full name.");
    if (!email.includes("@")) errs.push("Enter a valid email address.");
    if (!/^(\+628|08)\d{8,13}$/.test(phone.trim()))
      errs.push("Use an Indonesian mobile number (+628... or 08...).");
    if (!acceptedTerms) errs.push("You must accept Terms & Conditions (v1.0).");
    setErrors(errs);
    if (errs.length === 0) navigate(`/verify-otp?channel=${otpChannel}`);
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
                    ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-primary-aa)]"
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
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Send 6-Digit OTP
        </button>
        <p className="text-[13px] text-center text-[var(--text-secondary)]">
          Already have an account?{" "}
          <Link to="/login" className="brand-link font-semibold hover:underline">
            Sign In
          </Link>
        </p>
      </form>
    </SplitAuthCard>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("budi@aus.local");
  const [dormantDemo, setDormantDemo] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(pin) || ["000000", "123456", "654321"].includes(pin)) {
      setErrors(["Enter a valid non-trivial 6-digit PIN."]);
      return;
    }
    setErrors([]);
    if (dormantDemo) {
      navigate("/verify-otp?reason=dormant30d&channel=email");
    } else {
      navigate("/");
    }
  };

  return (
    <SplitAuthCard
      title="Welcome Back"
      subtitle="Sign in with your 6-digit PIN or browser Passkey."
    >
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
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            placeholder="••••••"
            className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[18px] tracking-[0.4em] text-center font-mono-num"
          />
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            5 failed attempts trigger a 15-minute lockout with OTP recovery.
          </p>
        </div>

        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={dormantDemo}
            onChange={(e) => setDormantDemo(e.target.checked)}
          />
          Simulate 30-day dormant account (triggers Email OTP double check)
        </label>

        <button
          type="submit"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Sign In with PIN
        </button>

        <button
          type="button"
          onClick={() => navigate("/")}
          className="w-full h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Fingerprint className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
          Sign In with Passkey
        </button>

        <p className="text-[13px] text-center text-[var(--text-secondary)]">
          New shopper?{" "}
          <Link to="/register" className="brand-link font-semibold hover:underline">
            Create Account
          </Link>
        </p>
      </form>
    </SplitAuthCard>
  );
}

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit numeric OTP code.");
      return;
    }
    setError(null);
    navigate("/");
  };

  return (
    <SplitAuthCard
      title="Verify 6-Digit OTP"
      subtitle="Valid for 5 minutes. Check the sandbox inbox banner below."
    >
      <div className="mb-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
        <ShieldCheck className="w-4 h-4 text-[var(--status-info-ink)] shrink-0" />
        <span>
          <StatusBadge tone="info">Sandbox Mode</StatusBadge> Enter any 6 digits to preview verification.
        </span>
      </div>
      <form onSubmit={onSubmit} className="space-y-4">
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
        <button
          type="submit"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Verify &amp; Continue
        </button>
      </form>
    </SplitAuthCard>
  );
}
