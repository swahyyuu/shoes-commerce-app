import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BrandMark } from "@common/components/BrandMark";
import { StatusBadge, ValidationSummary } from "@common/components/States";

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

export function AdminLoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("manager@aus.local");
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <SplitStaffAuth
      title="Staff Sign In"
      subtitle="Enter your staff credentials and 6-digit Google Authenticator code."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^\d{6}$/.test(totp)) {
            setError("Enter a valid 6-digit Google Authenticator TOTP code.");
            return;
          }
          setError(null);
          navigate("/admin/dashboard");
        }}
        className="space-y-4"
      >
        {error && <ValidationSummary errors={[error]} />}
        <div>
          <label htmlFor="stf-email" className="block text-[13px] font-medium mb-1">
            Staff Email
          </label>
          <input
            id="stf-email"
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
            type="password"
            placeholder="••••••••••••"
            className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[14px]"
          />
        </div>
        <div>
          <label htmlFor="stf-totp" className="block text-[13px] font-medium mb-1">
            Google Authenticator (TOTP)
          </label>
          <input
            id="stf-totp"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={totp}
            onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
            placeholder="000000"
            className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-[20px] tracking-[0.4em] text-center"
          />
        </div>
        <button
          type="submit"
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
  return (
    <SplitStaffAuth
      title="Verify Staff Email"
      subtitle="One-time 24-hour verification link required before setting up TOTP."
    >
      <div className="space-y-4">
        <div className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-[13px] flex items-start gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[var(--status-success-ink)] shrink-0" />
          <p>
            Email verified for <strong>staff2@aus.local</strong>. Proceed to Google Authenticator setup to activate access.
          </p>
        </div>
        <Link
          to="/admin/totp-setup"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold flex items-center justify-center"
        >
          Continue to TOTP Setup
        </Link>
      </div>
    </SplitStaffAuth>
  );
}

export function AdminTotpSetupPage() {
  const backupCodes = [
    "AUS9-2K4M", "PX7L-8N1Q", "W3R6-T9VB", "H5C2-J8ZD",
    "M4Q9-K7LP", "R8N1-X3FW", "T6V2-B9SY", "D3Z7-P4GH",
  ];
  return (
    <SplitStaffAuth
      title="Google Authenticator Setup"
      subtitle="Scan the QR code and acknowledge your 8 single-use recovery codes."
    >
      <div className="space-y-4">
        <div className="h-[150px] rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] flex flex-col items-center justify-center gap-1">
          <span className="font-mono text-[12px] text-[var(--text-muted)]">
            [QR Matrix · Sandbox Preview]
          </span>
          <span className="font-mono text-[12px] font-semibold">
            Manual key: JBSW Y3DP EHPK 3PXP
          </span>
        </div>
        <div>
          <p className="text-[12px] font-semibold text-[var(--text-secondary)] mb-2">
            8 Single-Use Backup Codes (Save securely):
          </p>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[12px]">
            {backupCodes.map((c) => (
              <div
                key={c}
                className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-center"
              >
                {c}
              </div>
            ))}
          </div>
        </div>
        <Link
          to="/admin/dashboard"
          className="w-full h-11 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold flex items-center justify-center"
        >
          Acknowledge &amp; Enter Dashboard
        </Link>
      </div>
    </SplitStaffAuth>
  );
}
