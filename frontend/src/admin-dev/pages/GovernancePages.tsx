import {
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import {
  OPS_CUSTOMER_PII_DETAILS,
  type ActivePiiGrant,
  type OpsCustomerPiiDetail,
  type OpsStaffMember,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import {
  canManageStaffTarget,
  createAuditEntry,
  mutateStaffAccountMock,
  updateFeeConfigMock,
} from "../services/opsApi";
import { opsLiveApi, type LiveAuditEntry } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { PiiBreakGlassModal } from "../components/PiiBreakGlassModal";
import { useDialogFocusTrap } from "../components/useDialogFocusTrap";
import { buildCsv, downloadCsvFile } from "../utils/csv";
import {
  formatMinutesSeconds,
  getStaffInitials,
  maskEmailForVault,
  maskPhoneForVault,
} from "../utils/opsHelpers";

const DEFAULT_STAFF_RULES = {
  requireTotpForNewStaff: false,
  inviteExpiryHours: 24,
  idleTimeoutMinutes: 30,
  allowManagerSuspendOrdinary: true,
  allowManagerResetTotp: true,
};

const DEFAULT_ADMIN_POLICIES = {
  developerIdleTimeoutMinutes: 15,
  requireTypedConfirmForRoleChange: true,
  blockSelfSuspension: true,
  blockSelfRoleStrip: true,
  sessionRevokeOnTotpReset: true,
};

const DEFAULT_TAX_RULES = {
  statutoryPpnPercent: 11,
  referenceLaw: "UU HPP (Indonesia VAT)",
  exclusiveFormula: "tax = round(taxableBase * rate / 100)",
  inclusiveFormula: "tax = round(taxableBase - taxableBase / (1 + rate / 100))",
  appliesTo: "New checkouts only; historical orders keep snapshotted amounts.",
};

const DEFAULT_VAULT_POLICIES = {
  dormancyThresholdDays: 30,
  breakGlassTtlMinutes: 15,
  maxBreakGlassDurationMinutes: 240,
  requireTripleConfirm: true,
  exportIncludesRawPii: false as const,
  httpMutationPolicy: "405 Method Not Allowed" as const,
};

interface FeeHistoryItem {
  id: string;
  occurredAt: string;
  occurredAtWib: string;
  changedBy: string;
  actorRole: string;
  settingChanged: string;
  previousValue: string;
  newValue: string;
  changeReason: string;
  authTokenTag: string;
  bucket: "tax_updates" | "service_charges" | "status_toggles";
}

function KpiCard({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  sub: string;
  tone?: "neutral" | "warning" | "success";
}) {
  const valColor =
    tone === "warning"
      ? "text-[var(--status-warning-ink)]"
      : tone === "success"
        ? "text-[var(--status-success-ink)]"
        : "text-[var(--text-primary)]";
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5">
      <p className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</p>
      <div className={`font-display text-[22px] sm:text-[24px] font-bold mt-1 font-mono-num flex flex-wrap items-center gap-2 ${valColor}`}>
        {value}
      </div>
      <p className="text-[11.5px] text-[var(--text-muted)] mt-1">{sub}</p>
    </div>
  );
}

function PaginationBar({
  total,
  page,
  pageSize,
  label,
  onPage,
}: {
  total: number;
  page: number;
  pageSize: number;
  label: string;
  onPage: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  return (
    <div className="px-4 py-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
      <span>
        Showing <strong className="text-[var(--text-primary)]">{start}–{end}</strong> of {total} {label}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous page"
          disabled={safePage <= 1}
          onClick={() => onPage(safePage - 1)}
          className="w-7 h-7 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <span className="px-2 font-mono-num font-semibold text-[var(--text-primary)]">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          aria-label="Next page"
          disabled={safePage >= totalPages}
          onClick={() => onPage(safePage + 1)}
          className="w-7 h-7 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function ModalShell({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);
  if (!open) return null;
  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-50 bg-[#15110F]/55" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="pointer-events-auto w-full max-w-[500px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)]"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <div className="p-5 space-y-4 text-[13px]">{children}</div>
        </div>
      </div>
    </>
  );
}

function formatRoleLabel(role: string): string {
  if (role === "developer") return "Developer";
  if (role === "admin_manager") return "Admin Manager";
  if (role === "ordinary_admin") return "Basic Admin";
  return role.replace("_", " ");
}

function matchesAccountCategory(entry: { eventType: string }, cat: string): boolean {
  if (cat === "all") return true;
  if (cat === "role_updates" || cat === "role_changes") return entry.eventType === "ACCOUNT_UPDATED";
  if (cat === "totp_resets") return entry.eventType.includes("TOTP");
  if (cat === "suspensions" || cat === "suspended") {
    return (
      entry.eventType === "ACCOUNT_SUSPENDED" ||
      entry.eventType === "ACCOUNT_REACTIVATED" ||
      entry.eventType === "SELF_ACTION_BLOCKED"
    );
  }
  if (cat === "created") return entry.eventType === "ACCOUNT_CREATED";
  return true;
}

export function AdminStaffPage({ devMode = false }: { devMode?: boolean }) {
  const {
    liveMode,
    role,
    staffUser,
    staffList,
    auditLogs,
    appendAudit,
    applyStaffMutation,
    refreshStaffList,
  } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("ordinary_admin");
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [roleUpdateTarget, setRoleUpdateTarget] = useState<{ staff: OpsStaffMember; nextRole: StaffRole } | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [staffRules, setStaffRules] = useState(DEFAULT_STAFF_RULES);
  const [adminPolicies, setAdminPolicies] = useState(DEFAULT_ADMIN_POLICIES);
  const [rulesConfirmOpen, setRulesConfirmOpen] = useState(false);

  const [histQuery, setHistQuery] = useState("");
  const [histCategory, setHistCategory] = useState("all");
  const [histPage, setHistPage] = useState(1);
  const [liveAudit, setLiveAudit] = useState<LiveAuditEntry[]>([]);

  const [confirmTarget, setConfirmTarget] = useState<{
    action: "create" | "suspend" | "reactivate" | "reset_totp" | "resend_invite" | "role_change";
    staffId?: string;
    targetEmail: string;
    targetRole: StaffRole;
    fullName?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allowed = devMode ? role === "developer" : role !== "ordinary_admin";

  useEffect(() => {
    if (!liveMode || !allowed) return;
    let active = true;
    const req = devMode
      ? opsLiveApi.getAdminAudit({ category: histCategory, q: histQuery, page: histPage, limit: 50 })
      : opsLiveApi.getStaffAudit({ category: histCategory, q: histQuery, page: histPage, limit: 50 });
    req
      .then((res) => {
        if (active) setLiveAudit(res.entries);
      })
      .catch(() => undefined);
    if (devMode) {
      opsLiveApi.getAdminAccessPolicies().then((r) => active && setAdminPolicies(r.policies)).catch(() => undefined);
    } else {
      opsLiveApi.getStaffAccessRules().then((r) => active && setStaffRules(r.rules)).catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [liveMode, allowed, devMode, histCategory, histQuery, histPage]);

  const scopedAll = devMode ? staffList : staffList.filter((s) => s.role === "ordinary_admin");
  const rows = scopedAll.filter(
    (s) =>
      !q.trim() ||
      s.fullName.toLowerCase().includes(q.toLowerCase()) ||
      s.email.toLowerCase().includes(q.toLowerCase()) ||
      s.role.toLowerCase().includes(q.toLowerCase())
  );

  const onlineCount = scopedAll.filter((s) => !s.suspended && s.totpEnabled && s.presenceStatus === "online").length;
  const offlineCount = scopedAll.filter((s) => !s.suspended && s.totpEnabled && s.presenceStatus !== "online").length;
  const pendingCount = scopedAll.filter((s) => !s.suspended && !s.totpEnabled).length;
  const totpEnabledCount = scopedAll.filter((s) => s.totpEnabled).length;
  const mgrCount = staffList.filter((s) => s.role === "admin_manager").length;
  const devCount = staffList.filter((s) => s.role === "developer").length;
  const ordCount = staffList.filter((s) => s.role === "ordinary_admin").length;

  const accountHistory = useMemo(() => {
    const base = liveMode
      ? liveAudit.map((e) => ({
          id: e.id,
          actor: `${e.actorId} (${formatRoleLabel(e.actorRole)})`,
          target: e.targetId,
          eventType: e.eventType,
          details: e.reason ?? (e.afterJson ? JSON.stringify(e.afterJson) : "Verified update"),
          at: e.occurredAt ?? e.createdAt ?? "",
        }))
      : auditLogs
          .filter((a) => a.scope === "accounts")
          .map((a) => ({
            id: a.id,
            actor: a.actor,
            target: a.target,
            eventType: a.action,
            details: `${a.before} → ${a.after}`,
            at: a.at,
          }));
    return base.filter((e) => {
      if (!matchesAccountCategory(e, histCategory)) return false;
      if (!histQuery.trim()) return true;
      const needle = histQuery.toLowerCase();
      return (
        e.actor.toLowerCase().includes(needle) ||
        e.target.toLowerCase().includes(needle) ||
        e.eventType.toLowerCase().includes(needle) ||
        e.details.toLowerCase().includes(needle)
      );
    });
  }, [liveMode, liveAudit, auditLogs, histCategory, histQuery]);

  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title={devMode ? "Developer Only (/dev/admins)" : "Staff Management Restricted"}
        message="You do not have permission to govern staff accounts at this tier."
      />
    );
  }

  const pageSize = 5;
  const pagedHistory = accountHistory.slice((histPage - 1) * pageSize, histPage * pageSize);

  const handleExportAudit = async () => {
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportStaffAuditCsv(devMode);
        downloadCsvFile(devMode ? "aus-admin-audit.csv" : "aus-staff-audit.csv", csv);
      } else {
        const csv = buildCsv(
          ["changed_by_actor", "target_account", "action", "details", "date_time_wib"],
          accountHistory.map((e) => [e.actor, e.target, e.eventType, e.details, formatDateWib(e.at, true)])
        );
        downloadCsvFile(devMode ? "aus-admin-audit.csv" : "aus-staff-audit.csv", csv);
        if (staffUser) {
          appendAudit(
            createAuditEntry("accounts", devMode ? "ADMIN_AUDIT_EXPORTED" : "STAFF_AUDIT_EXPORTED", staffUser, "Audit Log CSV", "—", `Exported ${accountHistory.length} sanitized rows`)
          );
        }
      }
      setToast("Sanitized audit log CSV exported (zero secrets/hashes).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Audit export failed.");
    }
  };

  const filterPills = devMode
    ? [
        { id: "all", label: "All Events" },
        { id: "created", label: "Created" },
        { id: "suspended", label: "Suspended" },
        { id: "totp_resets", label: "TOTP Resets" },
        { id: "role_changes", label: "Role Changes" },
      ]
    : [
        { id: "all", label: "All Actions" },
        { id: "role_updates", label: "Role Updates" },
        { id: "totp_resets", label: "TOTP Resets" },
        { id: "suspensions", label: "Suspensions" },
      ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
            {devMode
              ? "All Staff & Admin Tier Lifecycle (/dev/admins)"
              : "Admin Staff Management (/admin/staff)"}
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            {devMode
              ? "Admin staff directory, provisioning, role tier management, TOTP configuration, and account modification history."
              : "Manage internal staff accounts, provision permissions, configure TOTP/MFA, and audit account modification logs."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <label className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search staff"
              value={q}
              onChange={(e) => {
                const next = new URLSearchParams(searchParams);
                if (e.target.value) next.set("q", e.target.value);
                else next.delete("q");
                setSearchParams(next, { replace: true });
              }}
              placeholder="Search name, email, or role..."
              className="h-9 pl-8 pr-3 w-[200px] sm:w-[220px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12.5px]"
            />
          </label>
          <button
            type="button"
            data-testid={devMode ? "admins-export-audit-btn" : "staff-export-audit-btn"}
            onClick={() => void handleExportAudit()}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Audit Log
          </button>
          <button
            type="button"
            data-testid={devMode ? "admins-policies-btn" : "staff-rules-btn"}
            onClick={() => setRulesOpen(true)}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            {devMode ? "Access Policies" : "Access Rules"}
          </button>
          <button
            type="button"
            onClick={() => nameInputRef.current?.focus()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {devMode ? "Provision Account" : "Provision Staff"}
          </button>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {devMode ? (
          <>
            <KpiCard label="Total Accounts" value={scopedAll.length} sub={`${totpEnabledCount} Active · ${pendingCount} Pending`} />
            <KpiCard label="Admin Managers" value={mgrCount} sub="Scoped staff & audit access" />
            <KpiCard label="Developers" value={devCount} sub="Governance, Tax & PII Vault" />
            <KpiCard label="Basic Admins" value={ordCount} sub="Orders, Catalog & Support" />
          </>
        ) : (
          <>
            <KpiCard label="Total Staff Accounts" value={scopedAll.length} sub={`${onlineCount} Online · ${offlineCount} Offline · ${pendingCount} Pending`} />
            <KpiCard label="Pending Onboarding" value={pendingCount} sub="Invitation sent" tone={pendingCount > 0 ? "warning" : "neutral"} />
            <KpiCard label="TOTP / MFA Enabled" value={totpEnabledCount} sub="2FA active" tone="success" />
            <KpiCard label="Account Modifications" value={accountHistory.length} sub="Audit verified" />
          </>
        )}
      </div>

      {/* Inline Provision Form */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3">
        <div>
          <h2 className="text-[14.5px] font-bold">
            {devMode ? "Provision Admin / Staff Account" : "Provision New Staff Account"}
          </h2>
          <p className="text-[12px] text-[var(--text-muted)]">
            {devMode
              ? "Issue credentials and assign access tier. Default permission templates apply."
              : "Create access for a Basic Admin staff member. Default permissions apply."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
          <input
            ref={nameInputRef}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Full name"
            className="h-9 px-3 flex-1 min-w-[180px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
          />
          <input
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="staff@aus.local"
            className="h-9 px-3 flex-1 min-w-[200px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
          />
          {devMode ? (
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as StaffRole)}
              aria-label="New staff role"
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="ordinary_admin">Role Tier: Basic Admin</option>
              <option value="admin_manager">Role Tier: Admin Manager</option>
              <option value="developer">Role Tier: Developer</option>
            </select>
          ) : (
            <span className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12.5px] font-medium inline-flex items-center text-[var(--text-secondary)]">
              Role Tier: Basic Admin
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              const targetRole: StaffRole = devMode ? newRole : "ordinary_admin";
              if (!newEmail.trim().includes("@")) {
                setErrorMsg("Enter a valid staff email address.");
                return;
              }
              if (!canManageStaffTarget(role, targetRole) && !(devMode && role === "developer")) {
                setErrorMsg(`HTTP 403: ${role} cannot create ${targetRole}.`);
                return;
              }
              setErrorMsg(null);
              setConfirmTarget({
                action: "create",
                targetEmail: newEmail.trim().toLowerCase(),
                targetRole,
                fullName: newName.trim() || "New Staff",
              });
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
          >
            Provision Account
          </button>
        </div>
      </section>

      {/* Staff / Admin Directory Table */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)]">
          <h2 className="text-[14.5px] font-bold">
            {devMode ? `Staff & Admin Directory (${rows.length})` : `Staff Members (${rows.length})`}
          </h2>
        </div>
        <div tabIndex={0} role="region" aria-label="Staff accounts table" className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Name</th>
                <th className="py-2.5 px-4 font-medium">Email</th>
                <th className="py-2.5 px-4 font-medium">Role Tier</th>
                <th className="py-2.5 px-4 font-medium">TOTP / Presence</th>
                <th className="py-2.5 px-4 font-medium">Last Seen (WIB)</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((s: OpsStaffMember) => {
                const isSelf = Boolean(staffUser && s.id === staffUser.id);
                const canAct = !isSelf && canManageStaffTarget(role, s.role);
                return (
                  <tr key={s.id} className="h-[52px] hover:bg-[var(--bg-surface)]/50">
                    <td className="px-4 font-semibold whitespace-nowrap">
                      <span className="inline-flex items-center gap-2.5">
                        <span className="w-7 h-7 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                          {getStaffInitials(s.fullName)}
                        </span>
                        <span>{s.fullName}</span>
                      </span>
                    </td>
                    <td className="px-4 font-mono text-[12px] whitespace-nowrap">{s.email}</td>
                    <td className="px-4 whitespace-nowrap">{formatRoleLabel(s.role)}</td>
                    <td className="px-4 whitespace-nowrap">
                      <StatusBadge tone={s.suspended ? "danger" : s.totpEnabled ? "success" : "warning"}>
                        {s.suspended ? "Suspended" : s.totpEnabled ? `TOTP · ${s.presenceStatus}` : "Pending Onboarding"}
                      </StatusBadge>
                    </td>
                    <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(s.lastSeenAt, true)}
                    </td>
                    <td className="px-4 text-right whitespace-nowrap relative">
                      {isSelf ? (
                        <span
                          data-testid={`self-action-guard-${s.id}`}
                          title="Self-action guard: cannot suspend, strip role, or reset own TOTP"
                          className="text-[var(--text-muted)] font-mono px-2"
                        >
                          —
                        </span>
                      ) : canAct ? (
                        <div className="inline-flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmTarget({
                                action: s.suspended ? "reactivate" : "suspend",
                                staffId: s.id,
                                targetEmail: s.email,
                                targetRole: s.role,
                              })
                            }
                            className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                          >
                            {s.suspended ? "Reactivate" : "Suspend"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmTarget({
                                action: "reset_totp",
                                staffId: s.id,
                                targetEmail: s.email,
                                targetRole: s.role,
                              })
                            }
                            className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                          >
                            Reset TOTP
                          </button>
                          <button
                            type="button"
                            aria-label={`More actions for ${s.email}`}
                            aria-expanded={menuOpenId === s.id}
                            onClick={() => setMenuOpenId((prev) => (prev === s.id ? null : s.id))}
                            className="w-7 h-7 rounded-[var(--radius-sm)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
                          >
                            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                          </button>
                          {menuOpenId === s.id && (
                            <div
                              className="absolute right-4 top-11 z-30 w-44 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 text-left"
                              style={{ boxShadow: "var(--shadow-float)" }}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  setConfirmTarget({
                                    action: "resend_invite",
                                    staffId: s.id,
                                    targetEmail: s.email,
                                    targetRole: s.role,
                                  });
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12px] font-medium cursor-pointer"
                              >
                                Resend Invite
                              </button>
                              {devMode && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setRoleUpdateTarget({
                                      staff: s,
                                      nextRole: s.role === "ordinary_admin" ? "admin_manager" : "ordinary_admin",
                                    });
                                  }}
                                  className="w-full text-left px-2.5 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12px] font-medium cursor-pointer"
                                >
                                  Update Role Tier
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[var(--text-muted)] font-mono px-2">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Account Change & Update History */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-bold">
              {devMode ? "Account Modification & Change History" : "Account Change & Update History"}
            </h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Comprehensive audit log of account creation, suspensions, role updates, and TOTP resets.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search account history"
                value={histQuery}
                onChange={(e) => {
                  setHistQuery(e.target.value);
                  setHistPage(1);
                }}
                placeholder="Search actor or target..."
                className="h-8 pl-8 pr-3 w-[190px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]"
              />
            </label>
            <div className="flex flex-wrap gap-1">
              {filterPills.map((fp) => (
                <button
                  key={fp.id}
                  type="button"
                  onClick={() => {
                    setHistCategory(fp.id);
                    setHistPage(1);
                  }}
                  className={`h-8 px-2.5 rounded-full text-[11.5px] font-semibold border cursor-pointer ${
                    histCategory === fp.id
                      ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] border-transparent"
                      : "bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  {fp.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Account modification history" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Changed By (Actor)</th>
                <th className="py-2.5 px-4 font-medium">Target Account</th>
                <th className="py-2.5 px-4 font-medium">Action / Event</th>
                <th className="py-2.5 px-4 font-medium">Details / Changes</th>
                <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pagedHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-[var(--text-muted)]">
                    No audit entries match the active filter.
                  </td>
                </tr>
              ) : (
                pagedHistory.map((e) => (
                  <tr key={e.id} className="h-[46px]">
                    <td className="px-4 font-medium whitespace-nowrap">{e.actor}</td>
                    <td className="px-4 font-mono text-[11.5px] whitespace-nowrap">{e.target}</td>
                    <td className="px-4 whitespace-nowrap font-semibold">{e.eventType}</td>
                    <td className="px-4 text-[var(--text-secondary)]">{e.details}</td>
                    <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(e.at, true)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar total={accountHistory.length} page={histPage} pageSize={pageSize} label="audit entries" onPage={setHistPage} />
      </section>

      {/* Access Rules / Policies Modal */}
      <ModalShell open={rulesOpen} title={devMode ? "Admin Access Policies" : "Staff Access Rules"} onClose={() => setRulesOpen(false)}>
        {devMode ? (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-2">
              <span>Block self-suspension (server-enforced)</span>
              <input type="checkbox" checked={adminPolicies.blockSelfSuspension} onChange={(e) => setAdminPolicies({ ...adminPolicies, blockSelfSuspension: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Block self role-tier stripping</span>
              <input type="checkbox" checked={adminPolicies.blockSelfRoleStrip} onChange={(e) => setAdminPolicies({ ...adminPolicies, blockSelfRoleStrip: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Revoke active sessions on TOTP reset</span>
              <input type="checkbox" checked={adminPolicies.sessionRevokeOnTotpReset} onChange={(e) => setAdminPolicies({ ...adminPolicies, sessionRevokeOnTotpReset: e.target.checked })} />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium block mb-1">Developer Idle Timeout (minutes)</span>
              <input type="number" min={5} max={60} value={adminPolicies.developerIdleTimeoutMinutes} onChange={(e) => setAdminPolicies({ ...adminPolicies, developerIdleTimeoutMinutes: Number(e.target.value) })} className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-2">
              <span>Require TOTP prompt for new staff</span>
              <input type="checkbox" checked={staffRules.requireTotpForNewStaff} onChange={(e) => setStaffRules({ ...staffRules, requireTotpForNewStaff: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Allow Manager to suspend Basic Admin</span>
              <input type="checkbox" checked={staffRules.allowManagerSuspendOrdinary} onChange={(e) => setStaffRules({ ...staffRules, allowManagerSuspendOrdinary: e.target.checked })} />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium block mb-1">Invite Link Expiry (hours)</span>
              <input type="number" min={1} max={168} value={staffRules.inviteExpiryHours} onChange={(e) => setStaffRules({ ...staffRules, inviteExpiryHours: Number(e.target.value) })} className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            </label>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={() => setRulesOpen(false)} className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setRulesOpen(false);
              setRulesConfirmOpen(true);
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
          >
            Save &amp; Confirm
          </button>
        </div>
      </ModalShell>

      <TypedConfirmCrudModal
        open={rulesConfirmOpen}
        onClose={() => setRulesConfirmOpen(false)}
        title={devMode ? "Confirm Admin Access Policies Update" : "Confirm Staff Access Rules Update"}
        description="Updates are logged immutably in ops.audit_logs."
        expectedToken={devMode ? "ADMIN-ACCESS-POLICIES" : "STAFF-ACCESS-RULES"}
        diffs={
          devMode
            ? [{ field: "developerIdleTimeoutMinutes", before: "15m", after: `${adminPolicies.developerIdleTimeoutMinutes}m` }]
            : [{ field: "inviteExpiryHours", before: "24h", after: `${staffRules.inviteExpiryHours}h` }]
        }
        onConfirm={async (tok) => {
          try {
            if (liveMode) {
              if (devMode) await opsLiveApi.updateAdminAccessPolicies(adminPolicies, tok);
              else await opsLiveApi.updateStaffAccessRules(staffRules, tok);
            } else if (staffUser) {
              appendAudit(
                createAuditEntry("accounts", devMode ? "ADMIN_ACCESS_POLICIES_UPDATED" : "STAFF_ACCESS_RULES_UPDATED", staffUser, devMode ? "admin_access_policies" : "staff_access_rules", "previous", "updated policy")
              );
            }
            setToast(devMode ? "Admin access policies updated." : "Staff access rules updated.");
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "Failed to save policy.");
          }
        }}
      />

      {/* Update Role Tier Modal (Dev only) */}
      <ModalShell open={Boolean(roleUpdateTarget)} title="Update Role Tier" onClose={() => setRoleUpdateTarget(null)}>
        {roleUpdateTarget && (
          <>
            <p className="text-[var(--text-secondary)]">
              Change role tier for <strong>{roleUpdateTarget.staff.fullName}</strong> ({roleUpdateTarget.staff.email}):
            </p>
            <select
              aria-label="Target role tier"
              value={roleUpdateTarget.nextRole}
              onChange={(e) => setRoleUpdateTarget({ ...roleUpdateTarget, nextRole: e.target.value as StaffRole })}
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="ordinary_admin">Basic Admin</option>
              <option value="admin_manager">Admin Manager</option>
              <option value="developer">Developer</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRoleUpdateTarget(null)} className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = roleUpdateTarget;
                  setRoleUpdateTarget(null);
                  setConfirmTarget({
                    action: "role_change",
                    staffId: t.staff.id,
                    targetEmail: t.staff.email,
                    targetRole: t.nextRole,
                    fullName: t.staff.fullName,
                  });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </>
        )}
      </ModalShell>

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Confirm ${confirmTarget.action.replace("_", " ")} · ${confirmTarget.targetEmail}`}
          description="All staff lifecycle actions require typing target email and write to immutable Account Modification History."
          expectedToken={confirmTarget.targetEmail}
          risk={confirmTarget.action === "suspend" ? "destructive" : "standard"}
          diffs={[
            { field: "targetEmail", before: confirmTarget.targetEmail, after: confirmTarget.targetEmail },
            { field: "action", before: "current", after: confirmTarget.action === "role_change" ? `ROLE -> ${confirmTarget.targetRole}` : confirmTarget.action.toUpperCase() },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                if (confirmTarget.action === "create") {
                  await opsLiveApi.createStaff(
                    {
                      fullName: confirmTarget.fullName || "New Staff",
                      email: confirmTarget.targetEmail,
                      role: devMode ? confirmTarget.targetRole : "ordinary_admin",
                      typedConfirmationToken: typedToken,
                    },
                    devMode
                  );
                } else if (confirmTarget.action === "resend_invite" && confirmTarget.staffId) {
                  await opsLiveApi.resendStaffInvite(confirmTarget.staffId, typedToken, devMode);
                } else if (confirmTarget.staffId) {
                  const payload =
                    confirmTarget.action === "suspend"
                      ? { status: "suspended" }
                      : confirmTarget.action === "reactivate"
                        ? { status: "active" }
                        : confirmTarget.action === "role_change"
                          ? { role: confirmTarget.targetRole }
                          : { resetTotp: true };
                  await opsLiveApi.mutateStaff(confirmTarget.staffId, payload, typedToken, devMode);
                }
                await refreshStaffList(devMode);
                setErrorMsg(null);
                setNewName("");
                setNewEmail("");
                setToast(`Executed ${confirmTarget.action} for ${confirmTarget.targetEmail}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Staff mutation failed.");
              }
              return;
            }
            if (!staffUser) return;
            if (confirmTarget.action === "resend_invite") {
              appendAudit(createAuditEntry("accounts", "ACCOUNT_INVITE_RESENT", staffUser, confirmTarget.targetEmail, "pending", "Onboarding invitation resent"));
              setToast(`Invitation resent to ${confirmTarget.targetEmail}.`);
              return;
            }
            if (confirmTarget.action === "role_change") {
              applyStaffMutation({
                audit: createAuditEntry("accounts", "ACCOUNT_UPDATED", staffUser, confirmTarget.targetEmail, "previous tier", `Updated role to ${formatRoleLabel(confirmTarget.targetRole)}`),
                targetEmail: confirmTarget.targetEmail,
                patch: { role: confirmTarget.targetRole },
              });
              setToast(`Updated role tier for ${confirmTarget.targetEmail}.`);
              return;
            }
            const res = mutateStaffAccountMock({
              actor: staffUser,
              targetEmail: confirmTarget.targetEmail,
              targetRole: confirmTarget.targetRole,
              action: confirmTarget.action,
              typedConfirmationToken: typedToken,
              fullName: confirmTarget.fullName,
            });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            applyStaffMutation({
              audit: res.audit,
              createdStaff: res.staff,
              targetEmail: confirmTarget.targetEmail,
              patch:
                confirmTarget.action === "suspend"
                  ? { suspended: true, presenceStatus: "offline" }
                  : confirmTarget.action === "reactivate"
                    ? { suspended: false }
                    : confirmTarget.action === "reset_totp"
                      ? { totpEnabled: false }
                      : undefined,
            });
            setNewName("");
            setNewEmail("");
            setToast(`Executed ${res.audit.action} for ${confirmTarget.targetEmail}.`);
          }}
        />
      )}
    </div>
  );
}

export function AdminSettingsPage() {
  const { role } = useOps();
  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Settings Restricted"
        message="Centralized operational Settings (/admin/settings) are restricted to Admin Manager and Developer."
      />
    );
  }
  const sections = [
    {
      title: "Customer Chat & Ticket Policies",
      caption: "Auto-close inactivity thresholds, assignment defaults, and response SLAs.",
      href: "/admin/chats",
    },
    {
      title: "Courier Tiers & Shipping Rules",
      caption: "Service tier toggles, new courier connections, and shipping rules.",
      href: "/admin/couriers",
    },
    {
      title: "Return & Exchange Policy",
      caption: "Return window rules, eligible item conditions, and exchange options.",
      href: "/admin/returns",
    },
    {
      title: "Coupons & Promo Rules",
      caption: "Global coupon limits, draft guardrails, and flash sale scheduling defaults.",
      href: "/admin/coupons",
    },
  ];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
          Platform Settings
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)] mt-1">
          Centralized technical configuration hub for Admin Manager and Developer roles. Controls consolidate here across v1.7.0 Waves 3–5.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sections.map((s) => (
          <div
            key={s.title}
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-2"
          >
            <h2 className="text-[15px] font-bold text-[var(--text-primary)]">{s.title}</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">{s.caption}</p>
            <a
              href={s.href}
              title={`Open ${s.title}`}
              className="inline-flex text-[12px] font-semibold brand-link hover:underline pt-1"
            >
              Manage configuration →
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AuditLogPage({ scope }: { scope: "orders" | "products" | "chats" | "all" }) {
  const { liveMode, role, auditLogs } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const scopeFilter = searchParams.get("scope") || "";
  const roleFilter = searchParams.get("role") || "";
  const startDate = searchParams.get("startDate") || "";
  const endDate = searchParams.get("endDate") || "";
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [liveRows, setLiveRows] = useState<LiveAuditEntry[]>([]);
  const [liveTotalPages, setLiveTotalPages] = useState(1);
  const [liveTotal, setLiveTotal] = useState(0);

  useEffect(() => {
    if (!liveMode) return;
    if (scope === "all" ? role !== "developer" : role === "ordinary_admin") return;
    let active = true;
    opsLiveApi
      .getAuditLogs(scope, {
        q: q || undefined,
        actorRole: roleFilter || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        page,
        limit: pageSize,
      })
      .then((res) => {
        if (!active) return;
        const list = res.entries ?? res.logs ?? [];
        setLiveRows(list);
        setLiveTotal(res.total ?? list.length);
        setLiveTotalPages(res.totalPages ?? 1);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, role, scope, q, roleFilter, startDate, endDate, page]);

  if (scope === "all" ? role !== "developer" : role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Audit Trail Restricted"
        message="Immutable audit logs require Admin Manager (scoped) or Developer (full) clearance."
      />
    );
  }

  const allRows = liveMode
    ? liveRows.map((a) => ({
        id: a.id,
        action: a.eventType,
        actor: a.actorName ? `${a.actorName} (${a.actorRole})` : `${a.actorId} (${a.actorRole})`,
        target: `${a.targetType}:${a.targetId}`,
        before: a.before ?? a.beforeJson ? JSON.stringify(a.before ?? a.beforeJson) : "—",
        after: a.after ?? a.afterJson ? JSON.stringify(a.after ?? a.afterJson) : (a.reason ?? "—"),
        at: a.occurredAt ?? a.createdAt ?? new Date().toISOString(),
      }))
    : auditLogs.filter((a) => {
        if (scope !== "all" && a.scope !== scope) return false;
        if (scope === "all" && scopeFilter && a.scope !== scopeFilter) return false;
        if (roleFilter && !a.actor.toLowerCase().includes(roleFilter.toLowerCase())) return false;
        if (startDate && Date.parse(a.at) < Date.parse(startDate)) return false;
        if (endDate && Date.parse(a.at) > Date.parse(`${endDate}T23:59:59+07:00`)) return false;
        if (
          q.trim() &&
          !a.action.toLowerCase().includes(q.toLowerCase()) &&
          !a.actor.toLowerCase().includes(q.toLowerCase()) &&
          !a.target.toLowerCase().includes(q.toLowerCase())
        ) {
          return false;
        }
        return true;
      });

  const totalCount = liveMode ? liveTotal : allRows.length;
  const totalPages = liveMode ? liveTotalPages : Math.max(1, Math.ceil(allRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const rows = liveMode ? allRows : allRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  return (
    <div className="space-y-5" data-testid={`audit-page-${scope}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[26px] font-bold">
            {scope === "all"
              ? "Full Immutable Audit Trail (/dev/audit)"
              : scope === "chats"
                ? "Chat Audit History"
                : `${scope === "orders" ? "Orders" : "Products"} Audit History`}
          </h1>
          <p className="text-[12.5px] text-[var(--text-muted)]">
            {scope === "chats"
              ? "Tracks every chat claim, Focus Mode toggle, reply, and status change with responsible actor name and role."
              : "Append-only · Zero UPDATE/DELETE privileges granted on ops.audit_logs."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            aria-label="Search audit events"
            value={q}
            onChange={(e) => setParam("q", e.target.value)}
            placeholder="Search action, actor, target..."
            className="h-9 min-w-[230px] px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
          />
          <select
            value={roleFilter}
            aria-label="Filter actor role"
            onChange={(e) => setParam("role", e.target.value)}
            className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
          >
            <option value="">All Roles</option>
            <option value="ordinary_admin">Basic Admin</option>
            <option value="admin_manager">Admin Manager</option>
            <option value="developer">Developer</option>
          </select>
          <input
            type="date"
            aria-label="Audit start date"
            value={startDate}
            onChange={(e) => setParam("startDate", e.target.value)}
            className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
          />
          <input
            type="date"
            aria-label="Audit end date"
            value={endDate}
            onChange={(e) => setParam("endDate", e.target.value)}
            className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
          />
          {scope === "all" && (
            <select
              value={scopeFilter}
              aria-label="Filter audit scope"
              onChange={(e) => setParam("scope", e.target.value)}
              className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
            >
              <option value="">All Scopes</option>
              <option value="orders">Orders</option>
              <option value="products">Products</option>
              <option value="chats">Chats</option>
              <option value="accounts">Admin Account History</option>
              <option value="governance">Governance &amp; PII</option>
            </select>
          )}
        </div>
      </div>

      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div tabIndex={0} role="region" aria-label="Audit logs table" className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
              <tr>
                <th className="py-3 px-4 font-medium">Action</th>
                <th className="py-3 px-4 font-medium">Actor</th>
                <th className="py-3 px-4 font-medium">Target</th>
                <th className="py-3 px-4 font-medium">Before → After</th>
                <th className="py-3 px-4 font-medium">Timestamp (WIB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[var(--text-muted)]">
                    No audit entries match these filters.
                  </td>
                </tr>
              ) : (
                rows.map((a) => (
                  <tr key={a.id} className="h-[52px]">
                    <td className="px-4 font-mono text-[12px] font-semibold">{a.action}</td>
                    <td className="px-4">{a.actor}</td>
                    <td className="px-4 font-mono text-[12px]">{a.target}</td>
                    <td className="px-4 text-[12px] text-[var(--text-secondary)] max-w-[360px] truncate">
                      {a.before} → <strong>{a.after}</strong>
                    </td>
                    <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(a.at, true)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
          <span className="font-mono-num">
            Page {safePage} of {totalPages} · {totalCount} event(s)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DevFeesPage() {
  const { liveMode, role, staffUser, feeConfig, auditLogs, appendAudit, setFeeConfigWithAudit, refreshFeeConfig } = useOps();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [taxRules, setTaxRules] = useState(DEFAULT_TAX_RULES);
  const [draft, setDraft] = useState(feeConfig);
  const [changeReason, setChangeReason] = useState("Annual statutory fee review");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [histQuery, setHistQuery] = useState("");
  const [histCat, setHistCat] = useState("all");
  const [histPage, setHistPage] = useState(1);
  const [liveHist, setLiveHist] = useState<FeeHistoryItem[]>([]);

  useEffect(() => {
    setDraft(feeConfig);
  }, [feeConfig]);

  useEffect(() => {
    if (!liveMode || role !== "developer") return;
    let active = true;
    opsLiveApi.getFeeRules().then((r) => active && setTaxRules(r.rules)).catch(() => undefined);
    opsLiveApi
      .getFeeHistory({ category: histCat, q: histQuery, page: histPage, limit: 50 })
      .then((res) => {
        if (active) setLiveHist(res.entries as FeeHistoryItem[]);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, role, histCat, histQuery, histPage, feeConfig.serviceChargeValue, feeConfig.taxRatePercent]);

  const feeHistory: FeeHistoryItem[] = useMemo(() => {
    const base: FeeHistoryItem[] = liveMode
      ? liveHist
      : auditLogs
          .filter((a) => a.action === "FEE_CONFIG_UPDATED")
          .map((a) => ({
            id: a.id,
            occurredAt: a.at,
            occurredAtWib: formatDateWib(a.at, true),
            changedBy: a.actor,
            actorRole: "developer",
            settingChanged: "Tax (PPN) & Service Charge",
            previousValue: a.before,
            newValue: a.after,
            changeReason: a.after.includes("·") ? a.after.split("·").slice(1).join("·").trim() : "Policy update",
            authTokenTag: "CONFIRM-FEES",
            bucket: a.after.toLowerCase().includes("svc") ? "service_charges" : "tax_updates",
          }));
    return base.filter((e) => {
      if (histCat !== "all" && e.bucket !== histCat) return false;
      if (!histQuery.trim()) return true;
      const n = histQuery.toLowerCase();
      return (
        e.changedBy.toLowerCase().includes(n) ||
        e.settingChanged.toLowerCase().includes(n) ||
        e.changeReason.toLowerCase().includes(n)
      );
    });
  }, [liveMode, liveHist, auditLogs, histCat, histQuery]);

  if (role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Developer Governance Only (/dev/fees)"
        message="Tax (PPN) and Service Charge configuration is strictly restricted to the Developer role."
      />
    );
  }

  const pageSize = 5;
  const pagedHist = feeHistory.slice((histPage - 1) * pageSize, histPage * pageSize);

  const handleExport = async () => {
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportFeeAuditCsv();
        downloadCsvFile("aus-tax-fee-audit.csv", csv);
      } else {
        const csv = buildCsv(
          ["changed_by", "date_wib", "setting_changed", "previous_value", "new_value", "reason", "auth_token"],
          feeHistory.map((e) => [e.changedBy, e.occurredAtWib, e.settingChanged, e.previousValue, e.newValue, e.changeReason, e.authTokenTag])
        );
        downloadCsvFile("aus-tax-fee-audit.csv", csv);
        if (staffUser) {
          appendAudit(createAuditEntry("governance", "FEE_AUDIT_EXPORTED", staffUser, "Tax & Fee Audit CSV", "—", `Exported ${feeHistory.length} rows`));
        }
      }
      setToast("Tax & fee audit log CSV exported.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const openConfirm = () => {
    if (!changeReason.trim() || changeReason.trim().length < 5) {
      setErrorMsg("Enter a Change Reason (minimum 5 characters) before saving fee config.");
      return;
    }
    setErrorMsg(null);
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
            Tax (PPN) &amp; Service Charge Config
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Configure platform tax rates, billing modes, and order service charges. All modifications are strictly logged.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <button
            type="button"
            data-testid="fees-export-audit-btn"
            onClick={() => void handleExport()}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Audit Log
          </button>
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
          >
            View Tax Rules
          </button>
          <button
            type="button"
            onClick={openConfirm}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
          >
            Save Fee Config (Token: CONFIRM-FEES)
          </button>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          label="Tax (PPN) Status"
          value={
            <>
              <span>{feeConfig.taxRatePercent}%</span>
              <StatusBadge tone={feeConfig.taxEnabled ? "success" : "warning"}>
                {feeConfig.taxEnabled ? feeConfig.taxMode : "Disabled"}
              </StatusBadge>
            </>
          }
          sub={feeConfig.taxEnabled ? "Active & Enabled" : "Tax collection paused"}
        />
        <KpiCard
          label="Service Charge"
          value={formatIdr(feeConfig.serviceChargeValue)}
          sub={`Flat fee per order, ${feeConfig.serviceChargeTaxable ? "taxable" : "non-taxable"}`}
        />
        <KpiCard
          label="Last Updated"
          value={<span className="text-[16px] sm:text-[18px]">{feeHistory[0]?.occurredAtWib ?? "—"}</span>}
          sub={feeHistory[0]?.changedBy ?? "Baseline seed"}
        />
        <KpiCard label="Total Updates" value={`${feeHistory.length} Changes`} sub="Immutable audit history" />
      </div>

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4 text-[13px]">
        <div>
          <h2 className="text-[15px] font-bold">Tax &amp; Service Charge Settings</h2>
          <p className="text-[12px] text-[var(--text-muted)]">Manage active VAT/PPN and operational order fees.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input type="checkbox" checked={draft.taxEnabled} onChange={(e) => setDraft({ ...draft, taxEnabled: e.target.checked })} />
            <span>Tax (PPN) Enabled</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input type="checkbox" checked={draft.serviceChargeTaxable} onChange={(e) => setDraft({ ...draft, serviceChargeTaxable: e.target.checked })} />
            <span>Service Charge Taxable</span>
          </label>
          <div>
            <label htmlFor="dev-ppn-rate" className="block text-[12px] font-medium mb-1">Tax (PPN) Rate %</label>
            <input id="dev-ppn-rate" type="number" min={0} max={50} value={draft.taxRatePercent} onChange={(e) => setDraft({ ...draft, taxRatePercent: Number(e.target.value) })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Standard Indonesian PPN rate</p>
          </div>
          <div>
            <label htmlFor="dev-tax-mode" className="block text-[12px] font-medium mb-1">Tax Mode</label>
            <select id="dev-tax-mode" value={draft.taxMode} onChange={(e) => setDraft({ ...draft, taxMode: e.target.value as "exclusive" | "inclusive" })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
              <option value="exclusive">Exclusive</option>
              <option value="inclusive">Inclusive</option>
            </select>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              {draft.taxMode === "exclusive" ? "Added to base price at checkout" : "Included inside listed item prices"}
            </p>
          </div>
          <div>
            <label htmlFor="dev-service-fee" className="block text-[12px] font-medium mb-1">Service Charge Value</label>
            <input id="dev-service-fee" type="number" min={0} value={draft.serviceChargeValue} onChange={(e) => setDraft({ ...draft, serviceChargeValue: Number(e.target.value) })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Integer IDR flat rate applied per order</p>
          </div>
          <div>
            <label htmlFor="dev-fee-reason" className="block text-[12px] font-medium mb-1">Change Reason</label>
            <input id="dev-fee-reason" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">State business or legal justification for auditing</p>
          </div>
        </div>
        <button
          type="button"
          onClick={openConfirm}
          className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
        >
          Save Fee Config (Token: CONFIRM-FEES)
        </button>
      </section>

      {/* Modification History */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-bold">Tax &amp; Service Charge Modification History</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Immutable audit log of all changes made to tax rates, modes, and service charge fees.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
              <input type="search" aria-label="Search fee history" value={histQuery} onChange={(e) => { setHistQuery(e.target.value); setHistPage(1); }} placeholder="Search actor or reason..." className="h-8 pl-8 pr-3 w-[190px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]" />
            </label>
            <div className="flex flex-wrap gap-1">
              {[
                { id: "all", label: "All Changes" },
                { id: "tax_updates", label: "Tax Updates" },
                { id: "service_charges", label: "Service Charges" },
                { id: "status_toggles", label: "Status Toggles" },
              ].map((fp) => (
                <button
                  key={fp.id}
                  type="button"
                  onClick={() => { setHistCat(fp.id); setHistPage(1); }}
                  className={`h-8 px-2.5 rounded-full text-[11.5px] font-semibold border cursor-pointer ${
                    histCat === fp.id
                      ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] border-transparent"
                      : "bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                  }`}
                >
                  {fp.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Fee modification history" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Changed By (Actor)</th>
                <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
                <th className="py-2.5 px-4 font-medium">Setting Changed</th>
                <th className="py-2.5 px-4 font-medium">Previous Value</th>
                <th className="py-2.5 px-4 font-medium">New Value</th>
                <th className="py-2.5 px-4 font-medium">Reason for Change</th>
                <th className="py-2.5 px-4 font-medium">Auth Token</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pagedHist.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[var(--text-muted)]">No fee modification entries yet.</td>
                </tr>
              ) : (
                pagedHist.map((e) => (
                  <tr key={e.id} className="h-[48px]">
                    <td className="px-4 font-medium whitespace-nowrap">{e.changedBy}</td>
                    <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">{e.occurredAtWib}</td>
                    <td className="px-4 font-semibold whitespace-nowrap">{e.settingChanged}</td>
                    <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)]">{e.previousValue}</td>
                    <td className="px-4 font-mono text-[11.5px] font-semibold">{e.newValue}</td>
                    <td className="px-4">{e.changeReason}</td>
                    <td className="px-4 font-mono text-[11px] whitespace-nowrap">{e.authTokenTag}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar total={feeHistory.length} page={histPage} pageSize={pageSize} label="changes logged" onPage={setHistPage} />
      </section>

      <ModalShell open={rulesOpen} title="Indonesian Tax (PPN) Rules Reference" onClose={() => setRulesOpen(false)}>
        <dl className="space-y-2.5">
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Reference Law</dt>
            <dd className="font-semibold">{taxRules.referenceLaw}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Statutory PPN Rate</dt>
            <dd className="font-mono-num">{taxRules.statutoryPpnPercent}%</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Exclusive Formula</dt>
            <dd className="font-mono text-[12px] bg-[var(--bg-surface)] px-2.5 py-1.5 rounded-[var(--radius-sm)]">{taxRules.exclusiveFormula}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Inclusive Formula</dt>
            <dd className="font-mono text-[12px] bg-[var(--bg-surface)] px-2.5 py-1.5 rounded-[var(--radius-sm)]">{taxRules.inclusiveFormula}</dd>
          </div>
          <p className="text-[12px] text-[var(--text-muted)] pt-1">{taxRules.appliesTo}</p>
        </dl>
      </ModalShell>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Update Tax & Service Charge"
        description="Applies to new checkouts only; historical orders keep snapshotted amounts."
        expectedToken="CONFIRM-FEES"
        risk="destructive"
        diffs={[
          { field: "taxRatePercent", before: `${feeConfig.taxRatePercent}%`, after: `${draft.taxRatePercent}%` },
          { field: "taxMode", before: feeConfig.taxMode, after: draft.taxMode },
          { field: "serviceChargeValue", before: formatIdr(feeConfig.serviceChargeValue), after: formatIdr(draft.serviceChargeValue) },
        ]}
        onConfirm={async (typedToken) => {
          if (liveMode) {
            try {
              await opsLiveApi.updateFeeConfig({
                ...draft,
                changeReason,
                typedConfirmationToken: typedToken as "CONFIRM-FEES",
              });
              await refreshFeeConfig();
              setErrorMsg(null);
              setToast("Fee config updated & FEE_CONFIG_UPDATED logged.");
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Fee config update failed.");
            }
            return;
          }
          if (!staffUser) return;
          const res = updateFeeConfigMock({
            actor: staffUser,
            nextConfig: draft,
            previousConfig: feeConfig,
            changeReason,
            typedConfirmationToken: typedToken,
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setErrorMsg(null);
          setFeeConfigWithAudit(res.feeConfig, res.audit);
          setToast("Fee config updated & FEE_CONFIG_UPDATED logged.");
        }}
      />
    </div>
  );
}

export function filterVisiblePiiCustomers(
  customers: OpsCustomerPiiDetail[],
  role: StaffRole,
  piiGrant: ActivePiiGrant | null
): OpsCustomerPiiDetail[] {
  if (
    role === "admin_manager" &&
    piiGrant?.scope === "single_customer" &&
    piiGrant.targetCustomerId
  ) {
    return customers.filter((c) => c.id === piiGrant.targetCustomerId);
  }
  return customers;
}

/**
 * Strictly READ-ONLY Customer PII Vault (/dev/customers & /dev/customers/:customerId).
 * Masked by default unless a valid 3-step Break-Glass session is active.
 * Zero edit/delete buttons or mutation handlers exist (PRD FR-24 / FR-add-15).
 */
export function DevCustomersVaultPage() {
  const { customerId } = useParams();
  const {
    liveMode,
    role,
    staffUser,
    auditLogs,
    appendAudit,
    piiRequests,
    piiGrant,
    grantPiiAccess,
    revokePiiAccess,
    logPiiRecordViewed,
    refreshPiiGrants,
  } = useOps();
  const [modalOpen, setModalOpen] = useState(false);
  const [policiesOpen, setPoliciesOpen] = useState(false);
  const [policiesConfirmOpen, setPoliciesConfirmOpen] = useState(false);
  const [vaultPolicies, setVaultPolicies] = useState(DEFAULT_VAULT_POLICIES);
  const [activeReqId, setActiveReqId] = useState<string | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(customerId ?? null);
  const [recQuery, setRecQuery] = useState("");
  const [recFilter, setRecFilter] = useState<"all" | "active" | "dormant">("all");
  const [histQuery, setHistQuery] = useState("");
  const [histCat, setHistCat] = useState("all");
  const [histPage, setHistPage] = useState(1);
  const [liveCustomers, setLiveCustomers] = useState<OpsCustomerPiiDetail[]>([]);
  const [liveAudit, setLiveAudit] = useState<LiveAuditEntry[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loggedIdsRef = useRef<Set<string>>(new Set());

  const isDev = role === "developer";
  const isBreakGlassActive = Boolean(piiGrant?.active);

  useEffect(() => {
    if (!isBreakGlassActive) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isBreakGlassActive]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    opsLiveApi
      .listCustomersVault()
      .then((res) => {
        if (!active) return;
        setVaultError(null);
        setLiveCustomers(
          res.customers.map((c) => ({
            id: c.id,
            fullName: c.fullName,
            email: c.email,
            phone: c.phone ?? "",
            termsVersion: c.termsVersion,
            termsAcceptedAt: c.termsAcceptedAtWib,
            themePreference: "system",
            isDormant30Days: c.isDormant30Days,
            lastActiveAt: c.lastActiveAt,
            createdAt: c.termsAcceptedAtWib,
            ordersCount: 0,
            addresses: [],
            devices: [],
          }))
        );
      })
      .catch((err) => {
        if (!active) return;
        setLiveCustomers([]);
        setVaultError(err instanceof Error ? err.message : "Access restricted.");
      });
    if (isDev) {
      opsLiveApi.getVaultPolicies().then((r) => active && setVaultPolicies(r.policies)).catch(() => undefined);
      opsLiveApi
        .getPiiAudit({ category: histCat, q: histQuery, page: histPage, limit: 50 })
        .then((res) => active && setLiveAudit(res.entries))
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [liveMode, isDev, piiGrant?.grantId, piiGrant?.active, histCat, histQuery, histPage]);

  const baseCustomers = liveMode
    ? liveCustomers
    : filterVisiblePiiCustomers(OPS_CUSTOMER_PII_DETAILS, role, piiGrant);

  const visibleCustomers = baseCustomers.filter((c) => {
    if (recFilter === "active" && c.isDormant30Days) return false;
    if (recFilter === "dormant" && !c.isDormant30Days) return false;
    if (!recQuery.trim()) return true;
    const n = recQuery.toLowerCase();
    return c.fullName.toLowerCase().includes(n) || c.email.toLowerCase().includes(n) || c.phone.toLowerCase().includes(n);
  });

  const activeCount = baseCustomers.filter((c) => !c.isDormant30Days).length;
  const dormantCount = baseCustomers.filter((c) => c.isDormant30Days).length;
  const selected = selectedId ? baseCustomers.find((c) => c.id === selectedId) ?? null : null;
  const activeReq = activeReqId ? piiRequests.find((r) => r.id === activeReqId) : undefined;

  useEffect(() => {
    if (selected && !loggedIdsRef.current.has(selected.id)) {
      loggedIdsRef.current.add(selected.id);
      logPiiRecordViewed(selected.id, selected.fullName);
    }
  }, [selected, logPiiRecordViewed]);

  const vaultAuditRows = useMemo(() => {
    const base = liveMode
      ? liveAudit.map((e) => ({
          id: e.id,
          actor: `${e.actorId} (${formatRoleLabel(e.actorRole)})`,
          at: e.occurredAt ?? e.createdAt ?? "",
          eventType: e.eventType,
          target: e.targetId,
          details: e.reason ?? (e.afterJson ? JSON.stringify(e.afterJson) : "Verified vault event"),
          verification:
            e.eventType === "PII_MUTATION_BLOCKED"
              ? "HTTP 405 Denied"
              : e.eventType === "PII_ACCESS_GRANTED"
                ? "3-Step · MFA"
                : e.eventType === "PII_POLICY_UPDATED"
                  ? "3-Step · Signed"
                  : "Audit Verified",
        }))
      : auditLogs
          .filter((a) => a.action.startsWith("PII_") || a.target.toLowerCase().includes("pii"))
          .map((a) => ({
            id: a.id,
            actor: a.actor,
            at: a.at,
            eventType: a.action,
            target: a.target,
            details: `${a.before} → ${a.after}`,
            verification: a.action === "PII_MUTATION_BLOCKED" ? "HTTP 405 Denied" : "3-Step · MFA",
          }));
    return base.filter((e) => {
      if (histCat === "access_opened" && !e.eventType.includes("GRANTED") && !e.eventType.includes("REQUESTED")) return false;
      if (histCat === "policy_changes" && !e.eventType.includes("POLICY") && !e.eventType.includes("REVOKED")) return false;
      if (histCat === "record_views" && !e.eventType.includes("VIEWED")) return false;
      if (histCat === "blocked_405" && e.eventType !== "PII_MUTATION_BLOCKED") return false;
      if (!histQuery.trim()) return true;
      const n = histQuery.toLowerCase();
      return e.actor.toLowerCase().includes(n) || e.target.toLowerCase().includes(n) || e.eventType.toLowerCase().includes(n);
    });
  }, [liveMode, liveAudit, auditLogs, histCat, histQuery]);

  const pageSize = 5;
  const pagedVaultAudit = vaultAuditRows.slice((histPage - 1) * pageSize, histPage * pageSize);

  const handleExportAccessLog = async () => {
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportPiiAuditCsv();
        downloadCsvFile("aus-pii-vault-access-log.csv", csv);
      } else {
        // Strictly audit metadata only — zero raw unmasked emails/phones!
        const csv = buildCsv(
          ["actor", "date_time_wib", "event_type", "target_scope", "verification"],
          vaultAuditRows.map((e) => [e.actor, formatDateWib(e.at, true), e.eventType, e.target, e.verification])
        );
        downloadCsvFile("aus-pii-vault-access-log.csv", csv);
        if (staffUser) {
          appendAudit(createAuditEntry("governance", "PII_AUDIT_EXPORTED", staffUser, "PII Access Log CSV", "—", `Exported ${vaultAuditRows.length} audit rows (zero raw PII)`));
        }
      }
      setToast("Exported PII-free access log CSV (audit metadata only).");
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : "Access log export failed.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight flex items-center gap-2">
            <Lock className="w-5 h-5 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
            <span>Customer PII Vault (Read-Only)</span>
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Zero edit or delete controls exist (HTTP 405 on any mutation). Credential hashes &amp; secrets are excluded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          {isDev && (
            <>
              <button
                type="button"
                data-testid="pii-export-log-btn"
                onClick={() => void handleExportAccessLog()}
                className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export Access Log
              </button>
              <button
                type="button"
                data-testid="pii-policies-btn"
                onClick={() => setPoliciesOpen(true)}
                className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
              >
                Access Policies
              </button>
              {piiGrant?.active && (
                <button
                  type="button"
                  data-testid="revoke-pii-grant"
                  onClick={async () => {
                    if (liveMode && piiGrant.grantId) {
                      try {
                        await opsLiveApi.revokePiiGrant(piiGrant.grantId);
                        await refreshPiiGrants();
                      } catch (err) {
                        setVaultError(err instanceof Error ? err.message : "Failed to revoke grant.");
                      }
                      return;
                    }
                    revokePiiAccess();
                  }}
                  className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
                >
                  Revoke Active Grant
                </button>
              )}
              <button
                type="button"
                data-testid="open-pii-break-glass"
                onClick={() => {
                  setActiveReqId(undefined);
                  setModalOpen(true);
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                Toggle Break-Glass Access (3-Step)
              </button>
            </>
          )}
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {vaultError && <ValidationSummary errors={[vaultError]} />}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard label="Total Customer Records" value={baseCustomers.length} sub={`${activeCount} Active · ${dormantCount} Dormant (${vaultPolicies.dormancyThresholdDays}d)`} />
        <KpiCard
          label="Access Mode"
          value={
            <>
              <span>Read-Only</span>
              <StatusBadge tone="success">HTTP 405</StatusBadge>
            </>
          }
          sub={isBreakGlassActive ? "Unmasked via Break-Glass" : "Masked by default"}
        />
        <KpiCard
          label="Break-Glass Status"
          value={
            isBreakGlassActive ? (
              <>
                <span>Active</span>
                <StatusBadge tone="warning">3-Step Verified</StatusBadge>
              </>
            ) : (
              <span>Masked / Locked</span>
            )
          }
          sub={isBreakGlassActive && piiGrant ? `Session expires in ${formatMinutesSeconds(piiGrant.expiresAtMs, nowMs)}` : "Requires 3-step verification"}
        />
        <KpiCard label="Vault Audit Events" value={vaultAuditRows.length} sub="Immutable history logged" />
      </div>

      {isDev && piiRequests.some((r) => r.status === "pending") && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 space-y-2.5 text-[13px]">
          <h2 className="text-[14px] font-bold">Pending Manager Break-Glass Requests</h2>
          {piiRequests
            .filter((r) => r.status === "pending")
            .map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                <div>
                  <p className="font-semibold">
                    {r.requestedByName} · {r.scope === "single_customer" ? "Single Customer" : "Full Directory"} ({r.durationMinutes}m)
                  </p>
                  <p className="text-[12px] text-[var(--text-secondary)]">{r.reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveReqId(r.id);
                    setModalOpen(true);
                  }}
                  className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
                >
                  Review &amp; 3-Step Unlock
                </button>
              </div>
            ))}
        </section>
      )}

      {/* Customer PII Records Table (ZERO buttons in tbody!) */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-bold">Customer PII Records (Read-Only)</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Protected customer contact directory. Mutation controls disabled.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
              <input type="search" aria-label="Search customer records" value={recQuery} onChange={(e) => setRecQuery(e.target.value)} placeholder="Search customer, email, or phone..." className="h-8 pl-8 pr-3 w-[220px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]" />
            </label>
            <select aria-label="Filter customer status" value={recFilter} onChange={(e) => setRecFilter(e.target.value as "all" | "active" | "dormant")} className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]">
              <option value="all">All Records</option>
              <option value="active">Active</option>
              <option value="dormant">Dormant (30d)</option>
            </select>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Customer PII vault table" className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Customer Name</th>
                <th className="py-2.5 px-4 font-medium">{isBreakGlassActive ? "Email (Unmasked RO)" : "Email (Masked RO)"}</th>
                <th className="py-2.5 px-4 font-medium">{isBreakGlassActive ? "Phone (Unmasked RO)" : "Phone (Masked RO)"}</th>
                <th className="py-2.5 px-4 font-medium">Dormant 30d</th>
                <th className="py-2.5 px-4 font-medium">Last Active (WIB)</th>
                <th className="py-2.5 px-4 font-medium">Access Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {visibleCustomers.map((c) => {
                const emailShown = liveMode || isBreakGlassActive ? c.email : maskEmailForVault(c.email);
                const phoneShown = liveMode || isBreakGlassActive ? c.phone : maskPhoneForVault(c.phone);
                return (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    className="h-[52px] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    <td className="px-4 font-semibold whitespace-nowrap">
                      <span className="inline-flex items-center gap-2.5">
                        <span className="w-7 h-7 rounded-full bg-[var(--bg-muted)] text-[var(--text-primary)] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                          {getStaffInitials(c.fullName)}
                        </span>
                        <span>{c.fullName}</span>
                      </span>
                    </td>
                    <td className="px-4 font-mono text-[12px] whitespace-nowrap">{emailShown}</td>
                    <td className="px-4 font-mono-num text-[12px] whitespace-nowrap">{phoneShown}</td>
                    <td className="px-4 whitespace-nowrap">
                      <StatusBadge tone={c.isDormant30Days ? "warning" : "success"}>
                        {c.isDormant30Days ? "Dormant 30d" : "Active"}
                      </StatusBadge>
                    </td>
                    <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(c.lastActiveAt, true)}
                    </td>
                    <td className="px-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)]">
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        {isBreakGlassActive ? "RO · Verified" : "RO · Masked"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
          HTTP 405 enforced on PUT / PATCH / DELETE · Showing {visibleCustomers.length} of {baseCustomers.length} records
        </p>
      </section>

      {selected && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">Read-Only Record · {selected.fullName}</h2>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Close customer detail"
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">
            PII_RECORD_VIEWED logged · Terms {selected.termsVersion} · {selected.ordersCount} orders
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Saved Addresses &amp; Coordinates</p>
              {isBreakGlassActive ? (
                selected.addresses.map((a, i) => (
                  <p key={i} className="mt-1">
                    <strong>{a.label}:</strong> {a.street}, {a.city}, {a.province} {a.postalCode} ({a.lat}, {a.lng})
                  </p>
                ))
              ) : (
                <p className="mt-1 text-[var(--text-muted)]">Masked — open 3-step Break-Glass session to view street address &amp; coordinates.</p>
              )}
            </div>
            <div>
              <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Device History</p>
              {selected.devices.map((d, i) => (
                <p key={i} className="mt-1">{d.label} · {d.city} · {formatDateWib(d.lastActiveAt, true)}</p>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Vault Access, Change & Policy History */}
      {isDev && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
          <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14.5px] font-bold">Vault Access, Change &amp; Policy History</h2>
              <p className="text-[12px] text-[var(--text-muted)]">Immutable audit log of Break-Glass access, record views, policy updates, and blocked 405 mutations.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
                <input type="search" aria-label="Search vault history" value={histQuery} onChange={(e) => { setHistQuery(e.target.value); setHistPage(1); }} placeholder="Search actor, target, or event..." className="h-8 pl-8 pr-3 w-[195px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px]" />
              </label>
              <div className="flex flex-wrap gap-1">
                {[
                  { id: "all", label: "All Events" },
                  { id: "access_opened", label: "Access Opened" },
                  { id: "policy_changes", label: "Policy Changes" },
                  { id: "record_views", label: "Record Views" },
                  { id: "blocked_405", label: "Blocked (405)" },
                ].map((fp) => (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => { setHistCat(fp.id); setHistPage(1); }}
                    className={`h-8 px-2.5 rounded-full text-[11.5px] font-semibold border cursor-pointer ${
                      histCat === fp.id
                        ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] border-transparent"
                        : "bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                    }`}
                  >
                    {fp.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div tabIndex={0} role="region" aria-label="Vault access history table" className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Actor / Changed By</th>
                  <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
                  <th className="py-2.5 px-4 font-medium">Event / Action</th>
                  <th className="py-2.5 px-4 font-medium">Target / Scope</th>
                  <th className="py-2.5 px-4 font-medium">Details &amp; Reason</th>
                  <th className="py-2.5 px-4 font-medium">Verification / Auth</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedVaultAudit.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[var(--text-muted)]">No vault events logged for this filter.</td>
                  </tr>
                ) : (
                  pagedVaultAudit.map((e) => (
                    <tr key={e.id} className="h-[46px]">
                      <td className="px-4 font-medium whitespace-nowrap">{e.actor}</td>
                      <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">{formatDateWib(e.at, true)}</td>
                      <td className="px-4 whitespace-nowrap">
                        <StatusBadge tone={e.eventType === "PII_MUTATION_BLOCKED" ? "danger" : e.eventType.includes("GRANTED") ? "warning" : "info"}>
                          {e.eventType}
                        </StatusBadge>
                      </td>
                      <td className="px-4 font-mono text-[11.5px] whitespace-nowrap">{e.target}</td>
                      <td className="px-4 text-[var(--text-secondary)]">{e.details}</td>
                      <td className="px-4 font-mono text-[11px] whitespace-nowrap">{e.verification}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar total={vaultAuditRows.length} page={histPage} pageSize={pageSize} label="audit entries" onPage={setHistPage} />
        </section>
      )}

      {/* Vault Policies Modal */}
      <ModalShell open={policiesOpen} title="PII Vault Access Policies" onClose={() => setPoliciesOpen(false)}>
        <div className="space-y-3">
          <label className="block">
            <span className="text-[12px] font-medium block mb-1">Dormancy Alert Threshold (days)</span>
            <input type="number" min={7} max={365} value={vaultPolicies.dormancyThresholdDays} onChange={(e) => setVaultPolicies({ ...vaultPolicies, dormancyThresholdDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
          </label>
          <label className="block">
            <span className="text-[12px] font-medium block mb-1">Default Break-Glass TTL (minutes)</span>
            <input type="number" min={5} max={240} value={vaultPolicies.breakGlassTtlMinutes} onChange={(e) => setVaultPolicies({ ...vaultPolicies, breakGlassTtlMinutes: Number(e.target.value) })} className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
          </label>
          <p className="text-[12px] text-[var(--text-muted)]">
            HTTP Mutation Policy: <strong>405 Method Not Allowed</strong> (locked). Access log exports exclude raw unmasked PII.
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={() => setPoliciesOpen(false)} className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setPoliciesOpen(false);
              setPoliciesConfirmOpen(true);
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
          >
            Save &amp; Confirm
          </button>
        </div>
      </ModalShell>

      <TypedConfirmCrudModal
        open={policiesConfirmOpen}
        onClose={() => setPoliciesConfirmOpen(false)}
        title="Confirm Vault Policy Update"
        description="Updates vault policy settings and records PII_POLICY_UPDATED in immutable audit history."
        expectedToken="VAULT-POLICIES"
        diffs={[
          { field: "dormancyThresholdDays", before: "30d", after: `${vaultPolicies.dormancyThresholdDays}d` },
          { field: "breakGlassTtlMinutes", before: "15m", after: `${vaultPolicies.breakGlassTtlMinutes}m` },
        ]}
        onConfirm={async (tok) => {
          try {
            if (liveMode) await opsLiveApi.updateVaultPolicies(vaultPolicies, tok);
            else if (staffUser) {
              appendAudit(createAuditEntry("governance", "PII_POLICY_UPDATED", staffUser, "Dormancy Threshold", "30d", `${vaultPolicies.dormancyThresholdDays}d`));
            }
            setToast("Vault access policies updated.");
          } catch (err) {
            setVaultError(err instanceof Error ? err.message : "Failed to update vault policies.");
          }
        }}
      />

      <PiiBreakGlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        requestId={activeReqId}
        initialScope={activeReq?.scope}
        initialMinutes={activeReq?.durationMinutes}
        targetCustomerId={
          activeReq?.targetCustomerId ?? selectedId ?? OPS_CUSTOMER_PII_DETAILS[0]?.id
        }
        onGrant={async (params) => {
          if (liveMode) {
            try {
              if (params.requestId) {
                await opsLiveApi.grantPiiAccess({
                  grantId: params.requestId,
                  scope: params.scope,
                  durationMinutes: params.minutes,
                  typedConfirmationToken: params.typedConfirmationToken as "GRANT-PII-ACCESS",
                  totpCode: params.totpCode,
                });
              } else {
                await opsLiveApi.grantSelfPiiBreakGlass({
                  scope: params.scope,
                  durationMinutes: params.minutes,
                  targetCustomerId: params.scope === "single_customer" ? params.targetCustomerId : undefined,
                  reason: "Developer read-only audit review",
                  typedConfirmationToken: params.typedConfirmationToken as "GRANT-PII-ACCESS",
                  totpCode: params.totpCode,
                });
              }
              await refreshPiiGrants();
              return { ok: true as const };
            } catch (err) {
              return { ok: false as const, error: err instanceof Error ? err.message : "Break-glass grant failed." };
            }
          }
          return grantPiiAccess({
            scope: params.scope,
            durationMinutes: params.minutes,
            targetCustomerId:
              params.scope === "single_customer" ? params.targetCustomerId : undefined,
            typedConfirmationToken: params.typedConfirmationToken,
            totpCode: params.totpCode,
            requestId: params.requestId,
          });
        }}
      />
    </div>
  );
}
