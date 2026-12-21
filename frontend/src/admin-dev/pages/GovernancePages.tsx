import { Download, Lock, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  generateSalesReportMock,
  mutateStaffAccountMock,
  updateFeeConfigMock,
} from "../services/opsApi";
import { opsLiveApi, type LiveAuditEntry } from "../services/liveClient";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { PiiBreakGlassModal } from "../components/PiiBreakGlassModal";

export function AdminReportsPage() {
  const { liveMode, role, staffUser, orders, feeConfig, appendAudit } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const startDate = searchParams.get("startDate") || "2026-12-01";
  const endDate = searchParams.get("endDate") || "2026-12-20";
  const [exported, setExported] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [livePreview, setLivePreview] = useState<{
    orderCount: number;
    gross: number;
    net: number;
  } | null>(null);

  useEffect(() => {
    if (!liveMode || role === "ordinary_admin") return;
    let active = true;
    opsLiveApi
      .getReportPreview(startDate, endDate)
      .then((res) => {
        if (!active) return;
        setLivePreview({
          orderCount: res.summary.orderCount,
          gross: res.summary.merchandiseSubtotalIdr,
          net: res.summary.netMerchandiseIdr,
        });
        setErrorMsg(null);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load report preview.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, role, startDate, endDate]);

  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Sales Reports Restricted"
        message="Bulk CSV/PDF Sales Reports (/admin/reports) are blocked for Ordinary Admin to prevent bulk contact/sales scraping."
      />
    );
  }

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const previewOrders = orders.filter((o) => {
    const ms = Date.parse(o.createdAt);
    const startMs = Date.parse(`${startDate}T00:00:00+07:00`);
    const endMs = Date.parse(`${endDate}T23:59:59+07:00`);
    return ms >= startMs && ms <= endMs;
  });
  const orderCount = liveMode ? (livePreview?.orderCount ?? 0) : previewOrders.length;
  const gross = liveMode
    ? (livePreview?.gross ?? 0)
    : previewOrders.reduce((s, o) => s + o.subtotalIdr, 0);
  const net = liveMode
    ? (livePreview?.net ?? 0)
    : previewOrders.reduce((s, o) => s + (o.subtotalIdr - o.discountIdr), 0);

  const handleExport = async (format: "csv" | "pdf") => {
    if (liveMode) {
      try {
        const { blob, filename } = await opsLiveApi.exportReportBinary(startDate, endDate, format);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        setErrorMsg(null);
        setExported(`${format.toUpperCase()} report downloaded (${filename}) & REPORT_GENERATED logged.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Report export failed.");
      }
      return;
    }
    if (!staffUser) return;
    const res = generateSalesReportMock({
      actor: staffUser,
      startDate,
      endDate,
      orders,
      format,
    });
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setErrorMsg(null);
    appendAudit(res.audit);
    if (format === "csv") {
      const blob = new Blob([res.csvContent], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aus-sales-${startDate}-${endDate}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
    setExported(`${format.toUpperCase()} report exported (${res.orderCount} orders) & REPORT_GENERATED logged.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold">Date-Range Sales Reports</h1>
          <p className="text-[13px] text-[var(--text-secondary)] font-mono">
            {formatDateWib(`${startDate}T00:00:00+07:00`)} – {formatDateWib(`${endDate}T00:00:00+07:00`)} (WIB) · PPN {feeConfig.taxRatePercent}% ({feeConfig.taxMode}) · Service {formatIdr(feeConfig.serviceChargeValue)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" aria-label="Report start date" value={startDate} onChange={(e) => setParam("startDate", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[12px]" />
          <input type="date" aria-label="Report end date" value={endDate} onChange={(e) => setParam("endDate", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[12px]" />
          <button
            type="button"
            data-testid="export-report-csv"
            onClick={() => void handleExport("csv")}
            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            data-testid="export-report-pdf"
            onClick={() => void handleExport("pdf")}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {errorMsg && <ValidationSummary errors={[errorMsg]} />}
      {exported && <StatusBadge tone="success">{exported}</StatusBadge>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Reconciled Orders</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">{orderCount}</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Gross Merchandise</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">{formatIdr(gross)}</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Net Revenue</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">{formatIdr(net)}</p>
        </div>
      </div>
    </div>
  );
}

export function AdminStaffPage({ devMode = false }: { devMode?: boolean }) {
  const { liveMode, role, staffUser, staffList, applyStaffMutation, refreshStaffList } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("ordinary_admin");
  const [confirmTarget, setConfirmTarget] = useState<{
    action: "create" | "suspend" | "reactivate" | "reset_totp";
    targetEmail: string;
    targetRole: StaffRole;
    fullName?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (devMode ? role !== "developer" : role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title={devMode ? "Developer Only (/dev/admins)" : "Staff Management Restricted"}
        message="You do not have permission to govern staff accounts at this tier."
      />
    );
  }

  const rows = (devMode
    ? staffList
    : staffList.filter((s) => s.role === "ordinary_admin")
  ).filter(
    (s) =>
      !q.trim() ||
      s.fullName.toLowerCase().includes(q.toLowerCase()) ||
      s.email.toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[26px] font-bold">
          {devMode ? "All Staff & Admin Tier Lifecycle (/dev/admins)" : "Ordinary Admin Staff Management (/admin/staff)"}
        </h1>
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
          placeholder="Search name or email..."
          className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        />
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 flex flex-wrap gap-2.5 items-center text-[13px]">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Full name" className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
        <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="staff@aus.local" className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono" />
        {devMode && (
          <select value={newRole} onChange={(e) => setNewRole(e.target.value as StaffRole)} aria-label="New staff role" className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
            <option value="ordinary_admin">Ordinary Admin</option>
            <option value="admin_manager">Admin Manager</option>
          </select>
        )}
        <button
          type="button"
          onClick={() => {
            const targetRole: StaffRole = devMode ? newRole : "ordinary_admin";
            if (!newEmail.trim().includes("@")) {
              setErrorMsg("Enter a valid staff email address.");
              return;
            }
            if (!canManageStaffTarget(role, targetRole)) {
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
          className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
        >
          Provision Account
        </button>
      </section>

      <div tabIndex={0} role="region" aria-label="Staff accounts table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Name</th>
              <th className="py-3 px-4 font-medium">Email</th>
              <th className="py-3 px-4 font-medium">Role Tier</th>
              <th className="py-3 px-4 font-medium">TOTP / Presence</th>
              <th className="py-3 px-4 font-medium">Last Seen (WIB)</th>
              <th className="py-3 px-4 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rows.map((s: OpsStaffMember) => (
              <tr key={s.id} className="h-[52px]">
                <td className="px-4 font-semibold">{s.fullName}</td>
                <td className="px-4 font-mono text-[12px]">{s.email}</td>
                <td className="px-4 capitalize">{s.role.replace("_", " ")}</td>
                <td className="px-4">
                  <StatusBadge
                    tone={s.suspended ? "danger" : s.totpEnabled ? "success" : "warning"}
                  >
                    {s.suspended
                      ? "Suspended"
                      : s.totpEnabled
                        ? `TOTP · ${s.presenceStatus}`
                        : "Pending Onboarding"}
                  </StatusBadge>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">
                  {formatDateWib(s.lastSeenAt, true)}
                </td>
                <td className="px-4 text-right space-x-2 whitespace-nowrap">
                  {canManageStaffTarget(role, s.role) && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmTarget({
                            action: s.suspended ? "reactivate" : "suspend",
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
                            targetEmail: s.email,
                            targetRole: s.role,
                          })
                        }
                        className="text-[12px] font-semibold brand-link hover:underline cursor-pointer"
                      >
                        Reset TOTP
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Confirm ${confirmTarget.action.replace("_", " ")} · ${confirmTarget.targetEmail}`}
          description="All staff lifecycle actions require typing target email and write to Developer-only Admin Account Audit History."
          expectedToken={confirmTarget.targetEmail}
          risk={confirmTarget.action === "suspend" ? "destructive" : "standard"}
          diffs={[
            { field: "targetEmail", before: confirmTarget.targetEmail, after: confirmTarget.targetEmail },
            { field: "action", before: "active", after: confirmTarget.action.toUpperCase() },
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
                } else {
                  const target = staffList.find(
                    (s) => s.email.toLowerCase() === confirmTarget.targetEmail.toLowerCase()
                  );
                  if (!target) throw new Error("Target staff account not found.");
                  await opsLiveApi.mutateStaff(
                    target.id,
                    confirmTarget.action === "suspend"
                      ? { action: "suspend" }
                      : confirmTarget.action === "reactivate"
                        ? { action: "reactivate" }
                        : { action: "reset_totp" },
                    typedToken,
                    devMode
                  );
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

export function AuditLogPage({ scope }: { scope: "orders" | "products" | "all" }) {
  const { liveMode, role, auditLogs } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") || "";
  const scopeFilter = searchParams.get("scope") || "";
  const [liveRows, setLiveRows] = useState<LiveAuditEntry[]>([]);

  useEffect(() => {
    if (!liveMode) return;
    if (scope === "all" ? role !== "developer" : role === "ordinary_admin") return;
    let active = true;
    opsLiveApi
      .getAuditLogs(scope, { q })
      .then((res) => {
        if (active) setLiveRows(res.logs);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, role, scope, q]);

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

  const rows = liveMode
    ? liveRows.map((a) => ({
        id: a.id,
        action: a.eventType,
        actor: `${a.actorId} (${a.actorRole})`,
        target: `${a.targetType}:${a.targetId}`,
        before: a.beforeJson ? JSON.stringify(a.beforeJson) : "—",
        after: a.afterJson ? JSON.stringify(a.afterJson) : a.reason ?? "—",
        at: a.createdAt,
      }))
    : auditLogs.filter((a) => {
        if (scope !== "all" && a.scope !== scope) return false;
        if (scope === "all" && scopeFilter && a.scope !== scopeFilter) return false;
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

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[26px] font-bold">
            {scope === "all"
              ? "Full Immutable Audit Trail (/dev/audit)"
              : `${scope === "orders" ? "Orders" : "Products"} Audit History`}
          </h1>
          <p className="text-[12px] text-[var(--text-muted)]">
            Append-only · Zero UPDATE/DELETE privileges granted on ops.audit_logs.
          </p>
        </div>
        <div className="flex gap-2">
          <input type="search" aria-label="Search audit events" value={q} onChange={(e) => setParam("q", e.target.value)} placeholder="Search action, actor, target..." className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]" />
          {scope === "all" && (
            <select value={scopeFilter} aria-label="Filter audit scope" onChange={(e) => setParam("scope", e.target.value)} className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]">
              <option value="">All Scopes</option>
              <option value="orders">Orders</option>
              <option value="products">Products</option>
              <option value="accounts">Admin Account History</option>
              <option value="governance">Governance &amp; PII</option>
            </select>
          )}
        </div>
      </div>

      <div tabIndex={0} role="region" aria-label="Audit logs table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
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
            {rows.map((a) => (
              <tr key={a.id} className="h-[52px]">
                <td className="px-4 font-mono text-[12px] font-semibold">{a.action}</td>
                <td className="px-4">{a.actor}</td>
                <td className="px-4 font-mono text-[12px]">{a.target}</td>
                <td className="px-4 text-[12px] text-[var(--text-secondary)]">
                  {a.before} → <strong>{a.after}</strong>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                  {formatDateWib(a.at, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DevFeesPage() {
  const { liveMode, role, staffUser, feeConfig, setFeeConfigWithAudit, refreshFeeConfig } = useOps();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [draft, setDraft] = useState(feeConfig);
  const [changeReason, setChangeReason] = useState("Annual statutory fee review");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(feeConfig);
  }, [feeConfig]);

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

  return (
    <div className="space-y-5 max-w-2xl">
      <h1 className="text-[26px] font-bold">Tax (PPN) &amp; Service Charge Config</h1>
      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4 text-[13px]">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.taxEnabled} onChange={(e) => setDraft({ ...draft, taxEnabled: e.target.checked })} />
            <span>Tax (PPN) Enabled</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.serviceChargeTaxable} onChange={(e) => setDraft({ ...draft, serviceChargeTaxable: e.target.checked })} />
            <span>Service Charge Taxable</span>
          </label>
          <div>
            <label htmlFor="dev-ppn-rate" className="block text-[12px] font-medium mb-1">Tax (PPN) Rate %</label>
            <input id="dev-ppn-rate" type="number" min={0} max={50} value={draft.taxRatePercent} onChange={(e) => setDraft({ ...draft, taxRatePercent: Number(e.target.value) })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
          </div>
          <div>
            <label htmlFor="dev-tax-mode" className="block text-[12px] font-medium mb-1">Tax Mode</label>
            <select id="dev-tax-mode" value={draft.taxMode} onChange={(e) => setDraft({ ...draft, taxMode: e.target.value as "exclusive" | "inclusive" })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
              <option value="exclusive">Exclusive</option>
              <option value="inclusive">Inclusive</option>
            </select>
          </div>
          <div>
            <label htmlFor="dev-service-fee" className="block text-[12px] font-medium mb-1">Service Charge Value</label>
            <input id="dev-service-fee" type="number" min={0} value={draft.serviceChargeValue} onChange={(e) => setDraft({ ...draft, serviceChargeValue: Number(e.target.value) })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
          </div>
          <div>
            <label htmlFor="dev-fee-reason" className="block text-[12px] font-medium mb-1">Change Reason</label>
            <input id="dev-fee-reason" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
          </div>
        </div>
        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
        >
          Save Fee Config (Token: CONFIRM-FEES)
        </button>
      </div>
      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Update Tax & Service Charge"
        description="Applies to new checkouts only; historical orders keep snapshotted amounts."
        expectedToken="CONFIRM-FEES"
        risk="destructive"
        diffs={[
          { field: "taxRatePercent", before: `${feeConfig.taxRatePercent}%`, after: `${draft.taxRatePercent}%` },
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
 * Zero edit/delete buttons or mutation handlers exist (PRD FR-24).
 */
export function DevCustomersVaultPage() {
  const { customerId } = useParams();
  const {
    liveMode,
    role,
    piiRequests,
    piiGrant,
    grantPiiAccess,
    revokePiiAccess,
    logPiiRecordViewed,
    refreshPiiGrants,
  } = useOps();
  const [modalOpen, setModalOpen] = useState(false);
  const [activeReqId, setActiveReqId] = useState<string | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(customerId ?? null);
  const [liveCustomers, setLiveCustomers] = useState<OpsCustomerPiiDetail[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const loggedIdsRef = useRef<Set<string>>(new Set());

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
            phone: c.phone,
            termsVersion: c.termsVersion,
            termsAcceptedAt: c.termsAcceptedAt,
            themePreference: "system",
            isDormant30Days: c.isDormant30Days,
            lastActiveAt: c.lastActiveAt,
            createdAt: c.termsAcceptedAt,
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
    return () => {
      active = false;
    };
  }, [liveMode, piiGrant?.grantId, piiGrant?.active]);

  const visibleCustomers = liveMode
    ? liveCustomers
    : filterVisiblePiiCustomers(OPS_CUSTOMER_PII_DETAILS, role, piiGrant);
  const selected = selectedId
    ? visibleCustomers.find((c) => c.id === selectedId) ?? null
    : null;
  const activeReq = activeReqId
    ? piiRequests.find((r) => r.id === activeReqId)
    : undefined;

  useEffect(() => {
    if (selected && !loggedIdsRef.current.has(selected.id)) {
      loggedIdsRef.current.add(selected.id);
      logPiiRecordViewed(selected.id, selected.fullName);
    }
  }, [selected, logPiiRecordViewed]);

  const isDev = role === "developer";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold flex items-center gap-2">
            <Lock className="w-5 h-5 text-[var(--brand-primary)]" />
            Customer PII Vault (Read-Only)
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Zero edit or delete controls exist (HTTP 405 on any mutation). Credential hashes &amp; secrets are excluded.
          </p>
        </div>
        {isDev && (
          <div className="flex gap-2">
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
                className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold cursor-pointer"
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
              className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldAlert className="w-4 h-4" />
              Toggle Break-Glass Access (3-Step)
            </button>
          </div>
        )}
      </div>

      {vaultError && <ValidationSummary errors={[vaultError]} />}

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

      <div tabIndex={0} role="region" aria-label="Customer PII vault table" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Customer Name</th>
              <th className="py-3 px-4 font-medium">Email (Unmasked RO)</th>
              <th className="py-3 px-4 font-medium">Phone (Unmasked RO)</th>
              <th className="py-3 px-4 font-medium">Dormant 30d</th>
              <th className="py-3 px-4 font-medium">Last Active (WIB)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {visibleCustomers.map((c) => (
              <tr
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className="h-[52px] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <td className="px-4 font-semibold">{c.fullName}</td>
                <td className="px-4 font-mono text-[12px]">{c.email}</td>
                <td className="px-4 font-mono-num text-[12px]">{c.phone}</td>
                <td className="px-4">
                  <StatusBadge tone={c.isDormant30Days ? "warning" : "success"}>
                    {c.isDormant30Days ? "Yes (Email OTP Gate)" : "Active"}
                  </StatusBadge>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">
                  {formatDateWib(c.lastActiveAt, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">
              Read-Only Record · {selected.fullName}
            </h2>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Close customer detail"
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">
            PII_RECORD_VIEWED logged · Terms {selected.termsVersion} accepted {formatDateWib(selected.termsAcceptedAt, true)} · {selected.ordersCount} orders
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Saved Addresses &amp; Coordinates</p>
              {selected.addresses.map((a, i) => (
                <p key={i} className="mt-1">
                  <strong>{a.label}:</strong> {a.street}, {a.city}, {a.province} {a.postalCode} ({a.lat}, {a.lng})
                </p>
              ))}
            </div>
            <div>
              <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Device History</p>
              {selected.devices.map((d, i) => (
                <p key={i} className="mt-1">
                  {d.label} · {d.city} · {formatDateWib(d.lastActiveAt, true)}
                </p>
              ))}
            </div>
          </div>
        </section>
      )}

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
            if (!params.requestId) {
              return { ok: false as const, error: "Select a pending Manager break-glass request first." };
            }
            try {
              await opsLiveApi.grantPiiAccess({
                grantId: params.requestId,
                scope: params.scope,
                durationMinutes: params.minutes,
                typedConfirmationToken: params.typedConfirmationToken as "GRANT-PII-ACCESS",
                totpCode: params.totpCode,
              });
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
