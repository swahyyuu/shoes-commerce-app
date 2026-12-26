import { ArrowLeft, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BrandMark } from "@common/components/BrandMark";
import { ValidationSummary } from "@common/components/States";
import { useOps } from "../context/OpsContext";
import { sanitizeOpsNextPath } from "../components/RequireStaffRole";
import { TotpQrSvg } from "../components/TotpQrSvg";
import type { OpsStaffMember } from "../data/mockData";
import {
  completeStaffTotpSetupMock,
  SANDBOX_BACKUP_CODES,
  SANDBOX_STAFF_PASSWORD,
} from "../services/opsApi";
import { OpsApiError, opsLiveApi } from "../services/liveClient";

function SplitStaffAuth({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <div className="w-full max-w-[960px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-2 min-h-[540px]">
        <div className="hidden md:flex relative flex-col justify-between p-8 overflow-hidden bg-[#1A1411]">
          <img
            src="/media/auth/login-hero.webp"
            alt=""
            width={1200}
            height={1600}
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-[#15110F]/80 via-[#15110F]/45 to-[#15110F]/90"
          />
          <div className="relative z-10">
            <BrandMark subtitle="Operations" invertOnDarkScrim />
          </div>
          <div className="relative z-10 space-y-2.5">
            <h2 className="font-display text-[26px] font-bold leading-tight text-[#FFFDF9]">
              Alpha Operations Console
            </h2>
            <p className="text-[13.5px] leading-relaxed text-[#E7D8C9] max-w-[34ch]">
              Manage orders, footwear inventory, customer support, and store governance from one calm workspace.
            </p>
          </div>
        </div>
        <div className="p-6 sm:p-10 flex flex-col justify-center">
          <div className="md:hidden mb-6">
            <BrandMark subtitle="Operations" />
          </div>
          <h1 className="font-display text-[26px] font-bold tracking-[-0.02em]">{title}</h1>
          <p className="text-[13.5px] text-[var(--text-secondary)] mt-1">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

const DEMO_ACCOUNTS = [
  { email: "dev@aus.local", label: "Dev (2FA On)" },
  { email: "dev2@aus.local", label: "Dev (No 2FA)" },
  { email: "manager@aus.local", label: "Manager (2FA On)" },
  { email: "manager2@aus.local", label: "Manager (No 2FA)" },
  { email: "staff1@aus.local", label: "Admin (2FA On)" },
  { email: "staff2@aus.local", label: "Admin (No 2FA)" },
];

export function AdminLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { liveMode, signInStep1, signInStep2Totp, hydrateLiveStaff } = useOps();
  const [identifier, setIdentifier] = useState(liveMode ? "" : "manager@aus.local");
  const [password, setPassword] = useState(liveMode ? "" : SANDBOX_STAFF_PASSWORD);
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<"credentials" | "totp">("credentials");
  const [pendingStaffEmail, setPendingStaffEmail] = useState<string>("");
  const [pendingMockStaff, setPendingMockStaff] = useState<OpsStaffMember | null>(null);
  const [totp, setTotp] = useState("");
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const safeNext = sanitizeOpsNextPath(searchParams.get("next"));

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedId = identifier.trim().toLowerCase();
    if (!cleanedId || !password) {
      setError("Enter your email or username and password.");
      return;
    }

    if (liveMode) {
      setSubmitting(true);
      try {
        const res = await opsLiveApi.loginStep1Password(cleanedId, password);
        setError(null);
        if (res.mfaRequired) {
          setPendingStaffEmail(res.email);
          setTotp("");
          setUseBackup(false);
          setStep("totp");
          return;
        }
        hydrateLiveStaff(res.staff);
        navigate(safeNext, { replace: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Staff sign-in failed.";
        setError(msg);
        if (err instanceof OpsApiError) {
          if (err.code === "ONBOARDING_EMAIL_REQUIRED") {
            navigate(`/admin/verify?email=${encodeURIComponent(cleanedId)}`);
          } else if (err.code === "ONBOARDING_TOTP_REQUIRED") {
            navigate(`/admin/totp-setup?email=${encodeURIComponent(cleanedId)}`);
          }
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const res = signInStep1({ identifier: cleanedId, password });
    if (!res.ok) {
      setError(res.error);
      if (res.code === "ONBOARDING_EMAIL_REQUIRED") {
        navigate(`/admin/verify?email=${encodeURIComponent(cleanedId)}`);
      } else if (res.code === "ONBOARDING_TOTP_REQUIRED") {
        navigate(`/admin/totp-setup?email=${encodeURIComponent(cleanedId)}`);
      }
      return;
    }
    setError(null);
    if (res.mfaRequired) {
      setPendingMockStaff(res.staff);
      setPendingStaffEmail(res.staff.email);
      setTotp("");
      setUseBackup(false);
      setStep("totp");
      return;
    }
    navigate(safeNext, { replace: true });
  };

  const handleStep2Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCode = totp.trim();
    if (!cleanedCode) {
      setError(useBackup ? "Enter a single-use backup code." : "Enter your 6-digit authenticator code.");
      return;
    }

    if (liveMode) {
      setSubmitting(true);
      try {
        const res = await opsLiveApi.loginStep2Totp(cleanedCode);
        setError(null);
        hydrateLiveStaff(res.staff);
        navigate(safeNext, { replace: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Verification failed.";
        setError(msg);
        if (
          err instanceof OpsApiError &&
          (err.code === "MFA_CHALLENGE_EXPIRED" || err.code === "MFA_CHALLENGE_LOCKED")
        ) {
          setStep("credentials");
          setTotp("");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!pendingMockStaff) {
      setStep("credentials");
      return;
    }
    const res = signInStep2Totp({ staff: pendingMockStaff, totpOrBackup: cleanedCode });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    navigate(safeNext, { replace: true });
  };

  return (
    <SplitStaffAuth
      title={step === "credentials" ? "Staff Sign In" : "Two-Factor Verification"}
      subtitle={
        step === "credentials"
          ? "Sign in with your staff email or username and password."
          : `Enter the 6-digit Google Authenticator code for ${pendingStaffEmail || identifier}.`
      }
    >
      {step === "credentials" ? (
        <form onSubmit={(e) => void handleStep1Submit(e)} className="space-y-4">
          {!liveMode && (
            <div className="flex flex-wrap gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setIdentifier(acc.email);
                    setPassword(SANDBOX_STAFF_PASSWORD);
                    setError(null);
                  }}
                  className={`px-2 py-1 rounded-full border text-[11px] font-medium cursor-pointer ${
                    identifier === acc.email
                      ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                  }`}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          )}

          {error && <ValidationSummary errors={[error]} />}

          <div>
            <label htmlFor="stf-email" className="block text-[13px] font-medium mb-1">
              Email or Username
            </label>
            <input
              id="stf-email"
              data-testid="staff-login-email"
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="manager or manager@aus.local"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
            />
          </div>
          <div>
            <label htmlFor="stf-pw" className="block text-[13px] font-medium mb-1">
              Password
            </label>
            <div className="relative">
              <input
                id="stf-pw"
                data-testid="staff-login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter staff password"
                className="w-full h-10 pl-3 pr-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-[var(--radius-sm)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {!liveMode && (
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Mock password: <code className="font-mono">{SANDBOX_STAFF_PASSWORD}</code>. Accounts with 2FA enabled continue to a Google Authenticator step.
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={submitting}
            data-testid="staff-login-submit"
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60"
          >
            {submitting ? "Checking..." : "Continue"}
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void handleStep2Submit(e)} className="space-y-4">
          {error && <ValidationSummary errors={[error]} />}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="stf-totp" className="text-[13px] font-medium">
                {useBackup ? "Single-Use Backup Code" : "Google Authenticator (TOTP)"}
              </label>
              <button
                type="button"
                onClick={() => {
                  setUseBackup((v) => !v);
                  setTotp("");
                  setError(null);
                }}
                className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
              >
                {useBackup ? "Use 6-digit TOTP" : "Use Backup Code"}
              </button>
            </div>
            <input
              id="stf-totp"
              data-testid="staff-login-totp"
              type="text"
              inputMode={useBackup ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoFocus
              maxLength={useBackup ? 9 : 6}
              value={totp}
              onChange={(e) =>
                setTotp(
                  useBackup
                    ? e.target.value.toUpperCase()
                    : e.target.value.replace(/\D/g, "")
                )
              }
              placeholder={useBackup ? "AUS9-2K4M" : "000000"}
              className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[20px] tracking-[0.25em] text-center"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            data-testid="staff-login-totp-submit"
            className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer disabled:opacity-60"
          >
            {submitting ? "Verifying..." : "Verify & Sign In"}
          </button>

          <button
            type="button"
            data-testid="staff-login-back"
            onClick={() => {
              setStep("credentials");
              setTotp("");
              setError(null);
            }}
            className="w-full h-9 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12.5px] font-semibold text-[var(--text-secondary)] inline-flex items-center justify-center gap-1.5 hover:bg-[var(--bg-muted)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Email &amp; Password
          </button>
        </form>
      )}
    </SplitStaffAuth>
  );
}

export function AdminVerifyEmailPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { liveMode, completeEmailVerify, hydrateLiveStaff } = useOps();
  const [email, setEmail] = useState(searchParams.get("email") || (liveMode ? "" : "staff2@aus.local"));
  const [token, setToken] = useState(searchParams.get("token") || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  return (
    <SplitStaffAuth
      title="Verify Staff Email"
      subtitle="One-time 24-hour verification link required before setting up TOTP."
    >
      <div className="space-y-4">
        {error && <ValidationSummary errors={[error]} />}
        <div>
          <label htmlFor="verify-email" className="block text-[13px] font-medium mb-1">
            Invited Staff Email
          </label>
          <input
            id="verify-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        {liveMode && (
          <>
            <div>
              <label htmlFor="verify-token" className="block text-[13px] font-medium mb-1">
                24-Hour Verification Token
              </label>
              <input
                id="verify-token"
                type="text"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
              />
            </div>
            <div>
              <label htmlFor="verify-password" className="block text-[13px] font-medium mb-1">
                New Staff Password (min 12 chars)
              </label>
              <input
                id="verify-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
              />
            </div>
          </>
        )}
        {verified && (
          <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] p-4 text-[13px] flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[var(--status-success-ink)] shrink-0" />
            <p>
              Email verified for <strong>{email}</strong>. Proceed to Google Authenticator setup to activate access.
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={async () => {
            if (liveMode) {
              try {
                const res = await opsLiveApi.verifyEmail(token.trim(), password);
                hydrateLiveStaff(res.staff);
                setError(null);
                setVerified(true);
                navigate(`/admin/totp-setup?email=${encodeURIComponent(res.staff.email)}`);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Email verification failed.");
              }
              return;
            }
            completeEmailVerify(email);
            setVerified(true);
            navigate(`/admin/totp-setup?email=${encodeURIComponent(email.trim().toLowerCase())}`);
          }}
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Confirm 24h Email Token &amp; Continue
        </button>
      </div>
    </SplitStaffAuth>
  );
}

export function AdminTotpSetupPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { liveMode, completeTotpSetup, hydrateLiveStaff } = useOps();
  const email = searchParams.get("email") || (liveMode ? "" : "staff2@aus.local");
  const [totp, setTotp] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [provisionedSecret, setProvisionedSecret] = useState<string | null>(null);
  const [liveBackupCodes, setLiveBackupCodes] = useState<string[] | null>(null);

  return (
    <SplitStaffAuth
      title="Google Authenticator Setup"
      subtitle={`Scan the QR code for ${email || "your staff account"} and acknowledge your 8 single-use recovery codes.`}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (liveMode) {
            if (!ack) {
              setError("Acknowledge that you saved your 8 single-use backup codes.");
              return;
            }
            if (!/^\d{6}$/.test(totp)) {
              setError("Enter a valid 6-digit Google Authenticator verification code.");
              return;
            }
            try {
              const res = await opsLiveApi.setupTotp(totp);
              hydrateLiveStaff(res.staff);
              setError(null);
              navigate("/admin/dashboard", { replace: true });
            } catch (err) {
              setError(err instanceof Error ? err.message : "TOTP setup failed.");
            }
            return;
          }
          const res = completeStaffTotpSetupMock({
            totpCode: totp,
            acknowledgedBackupCodes: ack,
          });
          if (!res.ok) {
            setError(res.error);
            return;
          }
          completeTotpSetup(email);
          navigate("/admin/dashboard", { replace: true });
        }}
        className="space-y-4"
      >
        {error && <ValidationSummary errors={[error]} />}
        {liveMode && !provisionedSecret && (
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await opsLiveApi.provisionTotp();
                setProvisionedSecret(res.secret);
                setLiveBackupCodes(res.backupCodes);
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to provision TOTP.");
              }
            }}
            className="w-full h-10 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer"
          >
            Generate TOTP Secret &amp; 8 Backup Codes
          </button>
        )}
        <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] p-4 flex flex-col items-center justify-center gap-2">
          {!liveMode ? (
            <TotpQrSvg
              value={`otpauth://totp/${encodeURIComponent(`Alpha Universal Sneakers:${email || "staff2@aus.local"}`)}?secret=JBSWY3DPEHPK3PXP&issuer=${encodeURIComponent("Alpha Universal Sneakers")}&algorithm=SHA1&digits=6&period=30`}
              size={140}
            />
          ) : provisionedSecret ? (
            <TotpQrSvg
              value={`otpauth://totp/${encodeURIComponent(`Alpha Universal Sneakers:${email || "staff@aus.local"}`)}?secret=${provisionedSecret}&issuer=${encodeURIComponent("Alpha Universal Sneakers")}&algorithm=SHA1&digits=6&period=30`}
              size={140}
            />
          ) : null}
          <span className="font-mono text-[12px] font-semibold text-center break-all">
            {liveMode
              ? provisionedSecret ?? "Click Generate above"
              : "Manual key: JBSWY3DPEHPK3PXP"}
          </span>
        </div>
        <div>
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] mb-2">
            8 Single-Use Backup Codes (Save securely — never stored in browser):
          </p>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[12px]">
            {(liveMode ? liveBackupCodes ?? [] : SANDBOX_BACKUP_CODES).map((c) => (
              <div
                key={c}
                className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-center"
              >
                {c}
              </div>
            ))}
          </div>
        </div>
        <label className="flex items-start gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
            className="mt-0.5"
          />
          <span>I have saved my 8 single-use recovery backup codes in a safe place.</span>
        </label>
        <div>
          <label htmlFor="setup-totp" className="block text-[12px] font-medium mb-1">
            Verify 1st 6-Digit TOTP Code
          </label>
          <input
            id="setup-totp"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={totp}
            onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
            placeholder="000000"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[18px] tracking-[0.35em] text-center"
          />
        </div>
        <button
          type="submit"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Acknowledge &amp; Enter Dashboard
        </button>
      </form>
    </SplitStaffAuth>
  );
}
