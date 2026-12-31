import { Eye, Filter, RefreshCw, ShieldCheck, Webhook, X } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PaymentWebhookEventDto } from "@aus/shared/contracts/payments";
import { StatusBadge } from "@common/components/States";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

function formatWib(iso: string): string {
  try {
    const d = new Date(iso);
    return (
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(d) + " WIB"
    );
  } catch {
    return iso;
  }
}

export interface WebhookFilters {
  provider: string;
  status: string;
  signatureValid: string;
  dateFrom: string;
  dateTo: string;
}

export function WebhookLogsTab({
  events,
  providers,
  filters,
  isDeveloper,
  reprocessingId,
  onApplyFilters,
  onReprocess,
}: {
  events: PaymentWebhookEventDto[];
  providers: Array<{ code: string; displayName: string }>;
  filters: WebhookFilters;
  isDeveloper: boolean;
  reprocessingId: string | null;
  onApplyFilters: (next: WebhookFilters) => void;
  onReprocess: (ev: PaymentWebhookEventDto) => Promise<void>;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [inspectEvent, setInspectEvent] = useState<PaymentWebhookEventDto | null>(null);
  const [draftFilters, setDraftFilters] = useState<WebhookFilters>(filters);

  const activeFilterCount = [
    filters.provider,
    filters.status,
    filters.signatureValid,
    filters.dateFrom,
    filters.dateTo,
  ].filter(Boolean).length;

  return (
    <div className="space-y-4" data-testid="payments-webhooks-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="webhook-filters-btn"
            onClick={() => {
              setDraftFilters(filters);
              setFilterOpen(true);
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
          >
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </button>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() =>
                onApplyFilters({
                  provider: "",
                  status: "",
                  signatureValid: "",
                  dateFrom: "",
                  dateTo: "",
                })
              }
              className="h-9 px-3 rounded-[var(--radius-md)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
        <span className="text-[12px] font-mono text-[var(--text-muted)]">
          {events.length} event{events.length === 1 ? "" : "s"}
        </span>
      </div>

      {events.length === 0 ? (
        <div
          data-testid="webhooks-empty-state"
          className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-10 text-center space-y-2"
        >
          <Webhook className="w-7 h-7 mx-auto text-[var(--text-muted)]" aria-hidden="true" />
          <p className="text-[14px] font-semibold text-[var(--text-primary)]">No Events Yet</p>
          <p className="text-[12.5px] text-[var(--text-secondary)] max-w-[54ch] mx-auto">
            Signature-verified webhook deliveries from Midtrans, Xendit, and DOKU will appear here with redacted payloads.
          </p>
        </div>
      ) : (
        <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
          <table className="w-full text-[12px] min-w-[820px]" data-testid="webhooks-table">
            <thead className="bg-[var(--bg-surface)] text-left text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Timestamp (WIB)</th>
                <th className="py-2.5 px-3 font-semibold">Provider</th>
                <th className="py-2.5 px-3 font-semibold">Event Type</th>
                <th className="py-2.5 px-3 font-semibold">Order Code</th>
                <th className="py-2.5 px-3 font-semibold">Signature</th>
                <th className="py-2.5 px-3 font-semibold">HTTP</th>
                <th className="py-2.5 px-3 font-semibold">Latency</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Retries</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {events.map((ev) => (
                <tr key={ev.id} data-testid={`webhook-row-${ev.id}`}>
                  <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap text-[var(--text-secondary)]">
                    {formatWib(ev.receivedAt)}
                  </td>
                  <td className="py-2.5 px-3 font-semibold uppercase text-[var(--text-primary)]">
                    {ev.providerCode}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11.5px]">{ev.eventType}</td>
                  <td className="py-2.5 px-3 font-mono text-[11.5px]">{ev.orderCode ?? "—"}</td>
                  <td className="py-2.5 px-3">
                    {ev.signatureValid === true ? (
                      <StatusBadge tone="success">Valid</StatusBadge>
                    ) : ev.signatureValid === false ? (
                      <StatusBadge tone="danger">Invalid</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Unknown</StatusBadge>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono">{ev.httpStatus ?? "—"}</td>
                  <td className="py-2.5 px-3 font-mono text-[var(--text-muted)]">
                    {ev.latencyMs != null ? `${ev.latencyMs} ms` : "—"}
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusBadge
                      tone={
                        ev.processingStatus.includes("paid")
                          ? "success"
                          : ev.processingStatus.includes("mismatch") ||
                              ev.processingStatus.includes("fraud") ||
                              ev.processingStatus.includes("rejected")
                            ? "danger"
                            : "warning"
                      }
                    >
                      {ev.processingStatus}
                    </StatusBadge>
                  </td>
                  <td className="py-2.5 px-3 font-mono">{ev.retryCount}</td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`webhook-inspect-${ev.id}`}
                        onClick={() => setInspectEvent(ev)}
                        className="h-7 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-none"
                      >
                        <Eye className="w-3 h-3" aria-hidden="true" />
                        Inspect
                      </button>
                      {isDeveloper && (
                        <button
                          type="button"
                          data-testid={`webhook-reprocess-${ev.id}`}
                          disabled={ev.signatureValid !== true || reprocessingId === ev.id}
                          onClick={() => void onReprocess(ev)}
                          className="h-7 px-2 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer transition-none"
                        >
                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                          {reprocessingId === ev.id ? "..." : "Reprocess"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Webhook Filters Modal */}
      <WebhookFiltersModal
        open={filterOpen}
        draft={draftFilters}
        providers={providers}
        onChange={setDraftFilters}
        onClose={() => setFilterOpen(false)}
        onApply={() => {
          onApplyFilters(draftFilters);
          setFilterOpen(false);
        }}
      />

      {/* Payload Inspection Drawer */}
      <WebhookPayloadDrawer event={inspectEvent} onClose={() => setInspectEvent(null)} />
    </div>
  );
}

function WebhookFiltersModal({
  open,
  draft,
  providers,
  onChange,
  onClose,
  onApply,
}: {
  open: boolean;
  draft: WebhookFilters;
  providers: Array<{ code: string; displayName: string }>;
  onChange: (next: WebhookFilters) => void;
  onClose: () => void;
  onApply: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label="Webhook Filters"
          data-testid="webhook-filters-modal"
          className="pointer-events-auto w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-bold text-[var(--text-primary)]">Webhook Filters</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close webhook filters"
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
            <label className="block space-y-1">
              <span className="font-semibold">Provider</span>
              <select
                value={draft.provider}
                onChange={(e) => onChange({ ...draft, provider: e.target.value })}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">All Providers</option>
                {providers.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Signature Valid</span>
              <select
                value={draft.signatureValid}
                onChange={(e) => onChange({ ...draft, signatureValid: e.target.value })}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">Any</option>
                <option value="true">Valid Only</option>
                <option value="false">Invalid Only</option>
              </select>
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="font-semibold">Processing Status</span>
              <select
                value={draft.status}
                onChange={(e) => onChange({ ...draft, status: e.target.value })}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">All Statuses</option>
                <option value="processed_paid">processed_paid</option>
                <option value="processed_pending">processed_pending</option>
                <option value="processed_expired">processed_expired</option>
                <option value="processed_failed">processed_failed</option>
                <option value="fraud_review">fraud_review</option>
                <option value="amount_mismatch">amount_mismatch</option>
                <option value="ignored_stale">ignored_stale</option>
                <option value="rejected_invalid_signature">rejected_invalid_signature</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Date From (WIB)</span>
              <input
                type="date"
                value={draft.dateFrom}
                onChange={(e) => onChange({ ...draft, dateFrom: e.target.value })}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Date To (WIB)</span>
              <input
                type="date"
                value={draft.dateTo}
                onChange={(e) => onChange({ ...draft, dateTo: e.target.value })}
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="webhook-filters-apply"
              onClick={onApply}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer transition-none"
            >
              Apply Filters
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

function WebhookPayloadDrawer({
  event,
  onClose,
}: {
  event: PaymentWebhookEventDto | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(event), onClose, ref);
  if (!event || typeof document === "undefined") return null;

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Webhook Payload Inspection"
        data-testid="webhook-payload-drawer"
        className="fixed inset-y-0 right-0 z-[85] w-full max-w-[460px] border-l border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 flex flex-col gap-4 overflow-y-auto transition-none"
        style={{ boxShadow: "var(--shadow-modal)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold text-[var(--text-primary)]">
              Redacted Webhook Payload
            </h3>
            <p className="text-[12px] font-mono text-[var(--text-muted)]">
              {event.providerCode.toUpperCase()} · {event.eventType}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payload drawer"
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--brand-link-aa)] shrink-0" aria-hidden="true" />
          Sensitive headers, API secrets, card hints, and customer PII are redacted before storage.
        </div>

        <pre
          data-testid="webhook-payload-json"
          className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-[11.5px] font-mono overflow-x-auto text-[var(--text-primary)] leading-relaxed"
        >
          {JSON.stringify(event.redactedPayloadJson, null, 2)}
        </pre>
      </div>
    </>,
    document.body
  );
}
