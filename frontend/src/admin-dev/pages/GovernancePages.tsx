import { Download, Lock, ShieldAlert } from "lucide-react";
import { useState } from "react";
import type { StaffRole } from "@aus/shared/contracts/common";
import {
  PermissionGuardCard,
  StatusBadge,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import {
  AUDIT_LOGS,
  SEED_CUSTOMER_PERSONAS,
  SEED_FEE_CONFIG,
  SEED_STAFF_PERSONAS,
} from "../data/mockData";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { PiiBreakGlassModal } from "../components/PiiBreakGlassModal";

export function AdminReportsPage({ role }: { role: StaffRole }) {
  const [exported, setExported] = useState<string | null>(null);
  if (role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        code="403"
        title="Sales Reports Restricted"
        message="Bulk CSV/PDF Sales Reports (/admin/reports) are blocked for Ordinary Admin to prevent bulk contact/sales scraping."
      />
    );
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-bold">Date-Range Sales Reports</h1>
          <p className="text-[13px] text-[var(--text-secondary)] font-mono">
            21 Nov 2026 – 20 Dec 2026 (WIB) · Tax PPN 11% · Service Charge {formatIdr(SEED_FEE_CONFIG.serviceChargeValue)}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setExported("CSV report exported & REPORT_GENERATED logged.")}
            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setExported("PDF report exported & REPORT_GENERATED logged.")}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>
      {exported && <StatusBadge tone="success">{exported}</StatusBadge>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Reconciled Orders</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">594</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Gross Merchandise</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">{formatIdr(546000000)}</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5">
          <p className="text-[12px] text-[var(--text-muted)]">Net Revenue</p>
          <p className="font-mono-num text-[26px] font-bold mt-1">{formatIdr(513240000)}</p>
        </div>
      </div>
    </div>
  );
}

export function AdminStaffPage({
  role,
  devMode = false,
}: {
  role: StaffRole;
  devMode?: boolean;
}) {
  if (devMode ? role !== "developer" : role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        code="403"
        title={devMode ? "Developer Only (/dev/admins)" : "Staff Management Restricted"}
        message="You do not have permission to govern staff accounts at this tier."
      />
    );
  }
  const rows = devMode
    ? SEED_STAFF_PERSONAS
    : SEED_STAFF_PERSONAS.filter((s) => s.role === "ordinary_admin");

  return (
    <div className="space-y-5">
      <h1 className="text-[26px] font-bold">
        {devMode ? "All Staff & Admin Tier Lifecycle (/dev/admins)" : "Ordinary Admin Staff Management (/admin/staff)"}
      </h1>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left">
            <tr>
              <th className="py-3 px-4 font-medium">Name</th>
              <th className="py-3 px-4 font-medium">Email</th>
              <th className="py-3 px-4 font-medium">Role Tier</th>
              <th className="py-3 px-4 font-medium">TOTP / Presence</th>
              <th className="py-3 px-4 font-medium">Last Seen (WIB)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rows.map((s) => (
              <tr key={s.id} className="h-[52px]">
                <td className="px-4 font-semibold">{s.fullName}</td>
                <td className="px-4 font-mono text-[12px]">{s.email}</td>
                <td className="px-4 capitalize">{s.role.replace("_", " ")}</td>
                <td className="px-4">
                  <StatusBadge tone={s.totpEnabled ? "success" : "warning"}>
                    {s.totpEnabled ? `TOTP · ${s.presenceStatus}` : "Pending Onboarding"}
                  </StatusBadge>
                </td>
                <td className="px-4 font-mono text-[12px] text-[var(--text-muted)]">
                  {formatDateWib(s.lastSeenAt, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AuditLogPage({
  role,
  scope,
}: {
  role: StaffRole;
  scope: "orders" | "products" | "all";
}) {
  if (scope === "all" ? role !== "developer" : role === "ordinary_admin") {
    return (
      <PermissionGuardCard
        code="403"
        title="Audit Trail Restricted"
        message="Immutable audit logs require Admin Manager (scoped) or Developer (full) clearance."
      />
    );
  }
  const rows =
    scope === "all" ? AUDIT_LOGS : AUDIT_LOGS.filter((a) => a.scope === scope);
  return (
    <div className="space-y-5">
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
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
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

export function DevFeesPage({ role }: { role: StaffRole }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [serviceFee, setServiceFee] = useState(String(SEED_FEE_CONFIG.serviceChargeValue));
  const [toast, setToast] = useState<string | null>(null);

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
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4 text-[13px]">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="dev-ppn-rate" className="block text-[12px] font-medium mb-1">Tax (PPN) Rate %</label>
            <input id="dev-ppn-rate" defaultValue={SEED_FEE_CONFIG.taxRatePercent} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
          </div>
          <div>
            <label htmlFor="dev-service-fee" className="block text-[12px] font-medium mb-1">Service Charge (Flat Rp)</label>
            <input id="dev-service-fee" value={serviceFee} onChange={(e) => setServiceFee(e.target.value)} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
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
          { field: "serviceChargeValue", before: formatIdr(SEED_FEE_CONFIG.serviceChargeValue), after: formatIdr(Number(serviceFee) || 0) },
          { field: "auditEvent", before: "—", after: "FEE_CONFIG_UPDATED" },
        ]}
        onConfirm={() => setToast("Fee config updated & FEE_CONFIG_UPDATED logged.")}
      />
    </div>
  );
}

export function DevCustomersVaultPage({
  role,
  onGrantPii,
}: {
  role: StaffRole;
  onGrantPii: (scope: "single_customer" | "full_directory", minutes: number) => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);

  if (role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Customer PII Vault Restricted (/dev/customers)"
        message="Read-only Customer PII Vault is strictly restricted to Developer (or Admin Manager only during an active Triple-Confirmed break-glass grant)."
      />
    );
  }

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
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ShieldAlert className="w-4 h-4" />
          Toggle Break-Glass Access (3-Step)
        </button>
      </div>

      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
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
            {SEED_CUSTOMER_PERSONAS.map((c) => (
              <tr key={c.id} className="h-[52px]">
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

      <PiiBreakGlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onGrant={onGrantPii}
      />
    </div>
  );
}
