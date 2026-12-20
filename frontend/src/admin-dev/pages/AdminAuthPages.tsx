import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BrandMark } from "@common/components/BrandMark";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { useOps } from "../context/OpsContext";
import { sanitizeOpsNextPath } from "../components/RequireStaffRole";
import {
  completeStaffTotpSetupMock,
  SANDBOX_BACKUP_CODES,
  SANDBOX_STAFF_PASSWORD,
} from "../services/opsApi";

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
      <div className="w-full max-w-[920px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-2">
        <div className="hidden md:flex flex-col justify-between p-8 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)]">
          <BrandMark subtitle="Operations" />
          <div className="space-y-3">
            <StatusBadge tone="brand">TOTP Required</StatusBadge>
            <h2 className="text-[22px] font-bold leading-snug">
              3-Tier Protected Operations &amp; Governance Console
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Enforces Argon2id credentials, Google Authenticator TOTP, server idle timeouts (30m Staff/Manager · 15m Developer), and typed double-confirmation on every mutation.
            </p>
          </div>
          <p className="text-[11px] font-mono text-[var(--text-muted)]">
            ops.localhost · SameSite=Strict Cookie Realm
          </p>
        </div>
        <div className="p-6 sm:p-8 flex flex-col justify-center">
          <h1 className="text-[24px] font-bold">{title}</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

const DEMO_ACCOUNTS = [
  { email: "dev@aus.local", label: "Developer (15m idle)" },
  { email: "manager@aus.local", label: "Manager (30m idle)" },
  { email: "staff1@aus.local", label: "Staff (30m idle)" },
  { email: "staff2@aus.local", label: "Pending Onboarding" },
];

export function AdminLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signIn } = useOps();
  const [email, setEmail] = useState("manager@aus.local");
  const [password, setPassword] = useState(SANDBOX_STAFF_PASSWORD);
  const [totp, setTotp] = useState("");
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeNext = sanitizeOpsNextPath(searchParams.get("next"));

  return (
    <SplitStaffAuth
      title="Staff Sign In"
      subtitle="Enter your staff credentials and 6-digit Google Authenticator code (or single-use backup code)."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const res = signIn({ email, password, totpOrBackup: totp });
          if (!res.ok) {
            setError(res.error);
            if (res.code === "ONBOARDING_EMAIL_REQUIRED") {
              navigate(`/admin/verify?email=${encodeURIComponent(email.trim().toLowerCase())}`);
            } else if (res.code === "ONBOARDING_TOTP_REQUIRED") {
              navigate(`/admin/totp-setup?email=${encodeURIComponent(email.trim().toLowerCase())}`);
            }
            return;
          }
          setError(null);
          navigate(safeNext, { replace: true });
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap gap-1.5">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              type="button"
              onClick={() => {
                setEmail(acc.email);
                setPassword(SANDBOX_STAFF_PASSWORD);
                setError(null);
              }}
              className={`px-2 py-1 rounded-full border text-[11px] font-medium cursor-pointer ${
                email === acc.email
                  ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
              }`}
            >
              {acc.label}
            </button>
          ))}
        </div>

        {error && <ValidationSummary errors={[error]} />}

        <div>
          <label htmlFor="stf-email" className="block text-[13px] font-medium mb-1">
            Staff Email
          </label>
          <input
            id="stf-email"
            data-testid="staff-login-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        <div>
          <label htmlFor="stf-pw" className="block text-[13px] font-medium mb-1">
            Password
          </label>
          <input
            id="stf-pw"
            data-testid="staff-login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Min. 12 chars (upper, lower, digit, symbol)"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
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
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            Sandbox mode: use password <code className="font-mono">{SANDBOX_STAFF_PASSWORD}</code> and any unused 6-digit code.
          </p>
        </div>
        <button
          type="submit"
          data-testid="staff-login-submit"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
        >
          Sign In to Operations
        </button>
        <div className="flex items-center justify-between text-[12px]">
          <Link to="/admin/verify" className="brand-link hover:underline">
            First-time Email Verify
          </Link>
          <Link to="/admin/totp-setup" className="brand-link hover:underline">
            Setup TOTP QR
          </Link>
        </div>
      </form>
    </SplitStaffAuth>
  );
}

export function AdminVerifyEmailPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { completeEmailVerify } = useOps();
  const [email, setEmail] = useState(
    searchParams.get("email") || "staff2@aus.local"
  );
  const [verified, setVerified] = useState(false);

  return (
    <SplitStaffAuth
      title="Verify Staff Email"
      subtitle="One-time 24-hour verification link required before setting up TOTP."
    >
      <div className="space-y-4">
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
          onClick={() => {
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
  const { completeTotpSetup } = useOps();
  const email = searchParams.get("email") || "staff2@aus.local";
  const [totp, setTotp] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <SplitStaffAuth
      title="Google Authenticator Setup"
      subtitle={`Scan the QR code for ${email} and acknowledge your 8 single-use recovery codes.`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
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
        <div className="h-[130px] rounded-[var(--radius-md)] bg-[var(--bg-surface)] flex flex-col items-center justify-center gap-1">
          <span className="font-mono text-[12px] text-[var(--text-muted)]">
            [QR Matrix · Sandbox Preview]
          </span>
          <span className="font-mono text-[12px] font-semibold">
            Manual key: JBSW Y3DP EHPK 3PXP
          </span>
        </div>
        <div>
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] mb-2">
            8 Single-Use Backup Codes (Save securely — never stored in browser):
          </p>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[12px]">
            {SANDBOX_BACKUP_CODES.map((c) => (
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
