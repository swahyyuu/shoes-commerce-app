import { ArrowLeft, Check, Copy, ExternalLink, Shield, UserCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { PermissionGuardCard, StatusBadge } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi, type LiveAuditActionDetail } from "../services/liveClient";
import { formatStaffRoleLabel } from "../utils/opsHelpers";

export type ActionDetailScope =
  | "order"
  | "product"
  | "flash_sale"
  | "coupon"
  | "support_ticket"
  | "return"
  | "courier"
  | "chat"
  | "full"
  | "staff_history"
  | "admins_history";

const SCOPE_META: Record<
  ActionDetailScope,
  { label: string; backPath: string; backLabel: string; mockScopes: string[] }
> = {
  order: {
    label: "Order Audit",
    backPath: "/admin/audit/orders",
    backLabel: "Back to Order Audit",
    mockScopes: ["orders"],
  },
  product: {
    label: "Product Audit",
    backPath: "/admin/audit/products",
    backLabel: "Back to Product Audit",
    mockScopes: ["products"],
  },
  flash_sale: {
    label: "Flash Sale Audit",
    backPath: "/dev/audit/flash-sales",
    backLabel: "Back to Flash Sale Audit",
    mockScopes: ["flash_sales"],
  },
  coupon: {
    label: "Coupon Audit",
    backPath: "/dev/audit/coupons",
    backLabel: "Back to Coupon Audit",
    mockScopes: ["coupons"],
  },
  support_ticket: {
    label: "Support Ticket Audit",
    backPath: "/dev/audit/tickets",
    backLabel: "Back to Support Ticket Audit",
    mockScopes: ["tickets"],
  },
  return: {
    label: "Return Audit",
    backPath: "/dev/audit/returns",
    backLabel: "Back to Return Audit",
    mockScopes: ["returns"],
  },
  courier: {
    label: "Courier Audit",
    backPath: "/dev/audit/couriers",
    backLabel: "Back to Courier Audit",
    mockScopes: ["couriers"],
  },
  chat: {
    label: "Chat Audit",
    backPath: "/admin/audit/chats",
    backLabel: "Back to Chat Audit",
    mockScopes: ["chats"],
  },
  full: {
    label: "Full Audit",
    backPath: "/dev/audit",
    backLabel: "Back to Full Audit",
    mockScopes: ["*"],
  },
  staff_history: {
    label: "Staff History",
    backPath: "/admin/staff",
    backLabel: "Back to Staff",
    mockScopes: ["accounts"],
  },
  admins_history: {
    label: "Admins History",
    backPath: "/dev/admins",
    backLabel: "Back to Admins",
    mockScopes: ["accounts"],
  },
};

function parseDiffRows(before: unknown, after: unknown): Array<{ field: string; before: string; after: string }> {
  const bObj = before && typeof before === "object" && !Array.isArray(before) ? (before as Record<string, unknown>) : null;
  const aObj = after && typeof after === "object" && !Array.isArray(after) ? (after as Record<string, unknown>) : null;
  if (!bObj && !aObj) {
    if (before === null && after === null) return [];
    if (before === undefined && after === undefined) return [];
    return [{ field: "value", before: formatVal(before), after: formatVal(after) }];
  }
  const keys = Array.from(new Set([...Object.keys(bObj ?? {}), ...Object.keys(aObj ?? {})]));
  return keys.map((k) => ({
    field: k,
    before: formatVal(bObj?.[k]),
    after: formatVal(aObj?.[k]),
  }));
}

function formatVal(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function maskEmailSimple(email: string | null | undefined): string {
  if (!email) return "—";
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${(local ?? "").slice(0, 2)}***@${domain}`;
}

function outcomeTone(outcome: "success" | "blocked" | "failure"): "success" | "warning" | "danger" {
  if (outcome === "blocked") return "warning";
  if (outcome === "failure") return "danger";
  return "success";
}

function buildHumanSummary(eventType: string, targetType: string, targetId: string): string {
  const readable = eventType
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  return `${readable} on ${targetType} ${targetId}.`;
}

export function AuditActionDetailPage({ scope }: { scope: ActionDetailScope }) {
  const { eventId = "" } = useParams<{ eventId: string }>();
  const { liveMode, role, auditLogs, staffList } = useOps();
  const meta = SCOPE_META[scope];

  const allowed = role === "developer";

  const [liveDetail, setLiveDetail] = useState<LiveAuditActionDetail | null>(null);
  const [loading, setLoading] = useState(liveMode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!liveMode || !allowed || !eventId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    opsLiveApi
      .getAuditActionDetail(scope, eventId)
      .then((res) => {
        if (active) setLiveDetail(res.event);
      })
      .catch((err) => {
        if (active) {
          setLiveDetail(null);
          setErrorMsg(err instanceof Error ? err.message : "Audit event not found.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, allowed, scope, eventId]);

  const mockDetail = useMemo<LiveAuditActionDetail | null>(() => {
    if (liveMode) return null;
    const found = auditLogs.find((a) => a.id === eventId);
    if (!found) return null;
    const matchesScope =
      meta.mockScopes.includes("*") || meta.mockScopes.includes(found.scope);
    if (!matchesScope) return null;
    const actorLower = found.actor.toLowerCase();
    const matchedStaff = staffList.find((s) =>
      actorLower.includes(s.fullName.toLowerCase())
    );
    const derivedRole = actorLower.includes("developer")
      ? "developer"
      : actorLower.includes("manager")
        ? "admin_manager"
        : "ordinary_admin";
    const outcome: "success" | "blocked" | "failure" =
      found.action.includes("BLOCKED") || found.action.includes("DENIED")
        ? "blocked"
        : found.action.includes("FAILED")
          ? "failure"
          : "success";
    const targetType =
      found.scope === "orders"
        ? "order"
        : found.scope === "products"
          ? "product"
          : found.scope === "flash_sales"
            ? "flash_sale"
            : found.scope === "coupons"
              ? "coupon"
              : found.scope === "tickets"
                ? "support_ticket"
                : found.scope === "returns"
                  ? "return_exchange"
                  : found.scope === "couriers"
                    ? "courier"
                    : found.scope === "chats"
                      ? "chat_thread"
                      : found.scope === "accounts"
                        ? "staff_account"
                        : "governance";
    const relatedRoute =
      found.scope === "orders"
        ? `/admin/orders?q=${encodeURIComponent(found.target)}`
        : found.scope === "products"
          ? `/admin/products?q=${encodeURIComponent(found.target)}`
          : found.scope === "flash_sales"
            ? `/admin/flash-sales/${encodeURIComponent(found.target)}`
            : found.scope === "coupons"
              ? `/admin/coupons?q=${encodeURIComponent(found.target)}`
              : found.scope === "tickets"
                ? `/admin/tickets/${encodeURIComponent(found.target)}`
                : found.scope === "returns"
                  ? `/admin/returns?q=${encodeURIComponent(found.target)}`
                  : found.scope === "couriers"
                    ? `/admin/couriers?q=${encodeURIComponent(found.target)}`
                    : found.scope === "chats"
                      ? "/admin/chats/general"
                      : found.scope === "accounts"
                        ? scope === "admins_history"
                          ? "/dev/admins"
                          : "/admin/staff"
                        : null;
    return {
      id: found.id,
      scope,
      occurredAt: found.at,
      occurredAtWib: formatDateWib(found.at, true),
      eventType: found.action,
      outcome,
      targetType,
      targetId: found.target,
      actorId: matchedStaff?.id ?? "stf_ops_audit",
      actorName: matchedStaff?.fullName ?? found.actor.split(" (")[0] ?? found.actor,
      actorRole: derivedRole,
      actorEmailMasked: maskEmailSimple(matchedStaff?.email),
      before: { summary: found.before },
      after: { summary: found.after },
      reason: `${found.before} → ${found.after}`,
      ipSummary: "127.0.0.x",
      userAgentSummary: "Alpha Operations Staff Console",
      requestId: `req_${found.id.replace(/^aud_/, "").slice(0, 14)}`,
      relatedRoute,
    };
  }, [liveMode, auditLogs, staffList, eventId, scope]);

  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title={`${meta.label} Detail Restricted`}
        message={`${meta.label} action details are strictly restricted to the Developer role.`}
      />
    );
  }

  const detail = liveMode ? liveDetail : mockDetail;
  const diffRows = detail ? parseDiffRows(detail.before, detail.after) : [];
  const redactedJson = detail
    ? JSON.stringify(
        {
          id: detail.id,
          eventType: detail.eventType,
          outcome: detail.outcome,
          targetType: detail.targetType,
          targetId: detail.targetId,
          before: detail.before,
          after: detail.after,
          reason: detail.reason,
        },
        null,
        2
      )
    : "";

  const copyText = async (text: string, which: "id" | "json") => {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Fallback ignored in restricted clipboard environments; still reflect feedback cleanly
    }
    if (which === "id") {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } else {
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    }
  };

  return (
    <div className="space-y-5" data-testid={`audit-detail-page-${scope}`}>
      {/* Breadcrumb & Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <Link
            to={meta.backPath}
            data-testid="audit-detail-back-link"
            className="inline-flex items-center gap-1 font-semibold text-[var(--brand-link-aa)] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            {meta.backLabel}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="font-mono truncate max-w-[240px]">{eventId}</span>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
              {meta.label} Action Detail
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <code
                data-testid="audit-detail-event-id"
                className="px-2 py-0.5 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[12px] break-all"
              >
                {eventId}
              </code>
              <button
                type="button"
                data-testid="audit-detail-copy-id"
                onClick={() => void copyText(eventId, "id")}
                className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId ? (
                  <>
                    <Check className="w-3 h-3 text-[var(--status-success-ink)]" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    Copy ID
                  </>
                )}
              </button>
              {detail && (
                <>
                  <StatusBadge tone="info">{detail.eventType}</StatusBadge>
                  <StatusBadge tone={outcomeTone(detail.outcome)}>
                    {detail.outcome === "blocked"
                      ? "Blocked"
                      : detail.outcome === "failure"
                        ? "Failure"
                        : "Success"}
                  </StatusBadge>
                </>
              )}
            </div>
          </div>

          {detail && (
            <p className="font-mono text-[12px] text-[var(--text-muted)] shrink-0">
              {detail.occurredAtWib}
            </p>
          )}
        </div>
      </div>

      {loading ? (
        <div role="status" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-8 text-center text-[13px] text-[var(--text-muted)]">
          Loading audit event details...
        </div>
      ) : !detail ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-8 text-center space-y-3">
          <p className="text-[15px] font-bold text-[var(--text-primary)]">
            Audit event not found in {meta.label}
          </p>
          <p className="text-[13px] text-[var(--text-muted)]">
            {errorMsg ?? "This event ID does not exist or belongs to a different audit scope."}
          </p>
          <Link
            to={meta.backPath}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            {meta.backLabel}
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: Action Summary + Diff & Redacted Payload */}
          <div className="lg:col-span-8 space-y-4 min-w-0">
            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-2.5">
              <h2 className="text-[15px] font-bold">Action Summary</h2>
              <p className="text-[13.5px] text-[var(--text-primary)]">
                {buildHumanSummary(detail.eventType, detail.targetType, detail.targetId)}
              </p>
              {detail.reason && (
                <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-secondary)] break-words">
                  <span className="font-semibold text-[var(--text-primary)]">Reason / Outcome: </span>
                  {detail.reason}
                </div>
              )}
            </section>

            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)]">
                <h2 className="text-[15px] font-bold">Structured Changes (Before → After)</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Sensitive credentials, tokens, hashes, and unmasked PII are redacted server-side.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Field</th>
                      <th className="py-2.5 px-4 font-medium">Before</th>
                      <th className="py-2.5 px-4 font-medium">After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {diffRows.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-6 px-4 text-center text-[var(--text-muted)]">
                          No before/after field diff recorded for this event.
                        </td>
                      </tr>
                    ) : (
                      diffRows.map((row) => (
                        <tr key={row.field}>
                          <td className="py-2.5 px-4 font-mono text-[12px] font-semibold whitespace-nowrap">
                            {row.field}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11.5px] text-[var(--text-muted)] break-all max-w-[260px]">
                            {row.before}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11.5px] text-[var(--text-primary)] break-all max-w-[260px]">
                            {row.after}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                <h2 className="text-[14.5px] font-bold">Redacted Metadata JSON</h2>
                <button
                  type="button"
                  data-testid="audit-detail-copy-json"
                  onClick={() => void copyText(redactedJson, "json")}
                  className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedJson ? (
                    <>
                      <Check className="w-3 h-3 text-[var(--status-success-ink)]" aria-hidden="true" />
                      Copied JSON
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      Copy JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 text-[11.5px] font-mono text-[var(--text-secondary)] bg-[var(--bg-canvas)] overflow-x-auto max-w-full whitespace-pre-wrap break-all">
                {redactedJson}
              </pre>
            </section>
          </div>

          {/* Right Column: Actor, Target Entity, Request & Security Metadata */}
          <aside className="lg:col-span-4 space-y-4 min-w-0">
            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 text-[12.5px]">
              <h2 className="text-[14.5px] font-bold inline-flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                Actor
              </h2>
              <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
                <div className="flex justify-between gap-2 pt-1">
                  <dt className="text-[var(--text-muted)]">Display Name</dt>
                  <dd className="font-semibold text-right break-words">{detail.actorName || detail.actorId}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Staff ID</dt>
                  <dd className="font-mono text-[11.5px] break-all text-right">{detail.actorId}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Role</dt>
                  <dd>
                    <StatusBadge tone="neutral">
                      {formatStaffRoleLabel(detail.actorRole as "ordinary_admin" | "admin_manager" | "developer")}
                    </StatusBadge>
                  </dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Email (Masked)</dt>
                  <dd className="font-mono text-[11.5px] text-right break-all">
                    {detail.actorEmailMasked || "—"}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 text-[12.5px]">
              <h2 className="text-[14.5px] font-bold">Target Entity</h2>
              <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
                <div className="flex justify-between gap-2 pt-1">
                  <dt className="text-[var(--text-muted)]">Entity Type</dt>
                  <dd className="font-mono text-[12px] font-semibold">{detail.targetType}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Target ID / Code</dt>
                  <dd className="font-mono text-[11.5px] break-all text-right">{detail.targetId}</dd>
                </div>
              </dl>
              {detail.relatedRoute && (
                <Link
                  to={detail.relatedRoute}
                  className="mt-2 h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  Open Related Record
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}
            </section>

            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 text-[12.5px]">
              <h2 className="text-[14.5px] font-bold inline-flex items-center gap-2">
                <Shield className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                Request &amp; Security Metadata
              </h2>
              <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
                <div className="flex justify-between gap-2 pt-1">
                  <dt className="text-[var(--text-muted)]">Correlation ID</dt>
                  <dd className="font-mono text-[11.5px] break-all text-right">{detail.requestId}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Masked IP</dt>
                  <dd className="font-mono text-[11.5px] text-right">{detail.ipSummary}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Client Summary</dt>
                  <dd className="text-right text-[12px]">{detail.userAgentSummary}</dd>
                </div>
                <div className="flex justify-between gap-2 pt-2.5">
                  <dt className="text-[var(--text-muted)]">Audit Scope</dt>
                  <dd className="font-mono text-[11.5px]">{detail.scope}</dd>
                </div>
              </dl>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
