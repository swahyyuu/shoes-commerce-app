import {
  ArrowRight,
  Lock,
  Package,
  Paperclip,
  Plus,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { StatusBadge } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { useCustomer } from "../context/CustomerContext";
import {
  formatTicketCategoryLabel,
  getCustomerTicketStatusMeta,
  readMockTicketsStore,
} from "../data/supportMeta";
import {
  customerLiveApi,
  type LiveSupportTicket,
} from "../services/liveClient";

type TicketStatusFilter = "all" | "open" | "in_progress" | "resolved";

const FILTER_OPTIONS: Array<{ id: TicketStatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "in_progress", label: "In Progress" },
  { id: "resolved", label: "Resolved" },
];

export function SupportTicketsSection({ nextPath = "/account/support" }: { nextPath?: string }) {
  const { liveMode, authStatus } = useCustomer();
  const [statusFilter, setStatusFilter] = useState<TicketStatusFilter>("all");
  const [allTickets, setAllTickets] = useState<LiveSupportTicket[]>(() =>
    liveMode ? [] : readMockTicketsStore()
  );
  const [loading, setLoading] = useState(liveMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (!liveMode) {
      setAllTickets(readMockTicketsStore());
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    customerLiveApi
      .listSupportTickets("all")
      .then((res) => {
        if (!active) return;
        setAllTickets(res.tickets);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Could not load your support tickets.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, authStatus]);

  const counts = useMemo(() => {
    const out: Record<TicketStatusFilter, number> = {
      all: allTickets.length,
      open: 0,
      in_progress: 0,
      resolved: 0,
    };
    for (const t of allTickets) {
      const meta = getCustomerTicketStatusMeta(t);
      out[meta.customerStatus] = (out[meta.customerStatus] ?? 0) + 1;
    }
    return out;
  }, [allTickets]);

  const visibleTickets = useMemo(() => {
    if (statusFilter === "all") return allTickets;
    return allTickets.filter(
      (t) => getCustomerTicketStatusMeta(t).customerStatus === statusFilter
    );
  }, [allTickets, statusFilter]);

  if (authStatus !== "authenticated") {
    return (
      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-[18px] font-bold text-[var(--text-primary)]">
            Support Tickets
          </h2>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Sign in with your Customer account to submit a ticket, attach photos, and track support replies.
          </p>
        </div>
        <Link
          to={`/login?next=${encodeURIComponent(nextPath)}`}
          className="h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center transition-colors"
        >
          Sign In to Submit
        </Link>
      </section>
    );
  }

  return (
    <div className="space-y-5" data-testid="support-tickets-section">
      {/* Header + New Ticket Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-[20px] font-bold text-[var(--text-primary)]">
            My Support Tickets
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Track order issues, size exchanges, and replies from Alpha Support.
          </p>
        </div>
        <Link
          to="/account/support/new"
          data-testid="new-ticket-btn"
          className="inline-flex items-center justify-center gap-1.5 h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          New Ticket
        </Link>
      </div>

      {/* Status Filter Pills */}
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Filter tickets by status"
      >
        {FILTER_OPTIONS.map((opt) => {
          const active = statusFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              data-testid={`ticket-filter-${opt.id}`}
              onClick={() => setStatusFilter(opt.id)}
              className={`h-8 px-3.5 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              {opt.label} ({counts[opt.id]})
            </button>
          );
        })}
      </div>

      {loadError && (
        <p
          role="alert"
          className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-4 py-3 text-[13px] text-[var(--status-danger-ink)]"
        >
          {loadError}
        </p>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading support tickets">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="h-[104px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 skeleton-pulse"
            />
          ))}
        </div>
      ) : visibleTickets.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-8 text-center space-y-3">
          <p className="text-[14px] font-semibold text-[var(--text-primary)]">
            {statusFilter === "all"
              ? "No support tickets yet"
              : `No ${FILTER_OPTIONS.find((f) => f.id === statusFilter)?.label.toLowerCase()} tickets`}
          </p>
          <p className="text-[13px] text-[var(--text-secondary)] max-w-md mx-auto">
            Need help with sizing, delivery, or an exchange? Open a new ticket and our team will reply in WIB.
          </p>
          {statusFilter === "all" && (
            <Link
              to="/account/support/new"
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold"
            >
              Submit a Support Ticket
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3" data-testid="customer-tickets-list">
          {visibleTickets.map((t) => {
            const meta = getCustomerTicketStatusMeta(t);
            const photoCount = t.attachmentCount || t.attachments?.length || 0;
            return (
              <Link
                key={t.id}
                to={`/account/support/tickets/${encodeURIComponent(t.ticketCode)}`}
                data-testid={`customer-ticket-card-${t.ticketCode}`}
                className="group block rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] p-4 sm:p-5 transition-colors"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] whitespace-nowrap">
                        {t.ticketCode}
                      </span>
                      <StatusBadge tone={meta.tone}>
                        {meta.isFinalized && <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />}
                        {meta.label}
                      </StatusBadge>
                      <span className="inline-flex items-center rounded-full bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {formatTicketCategoryLabel(t.category)}
                      </span>
                      {t.orderLookupCode && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-mono text-[var(--text-primary)] whitespace-nowrap">
                          <Package className="w-3 h-3 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
                          {t.orderLookupCode}
                        </span>
                      )}
                    </div>

                    <p className="font-display text-[15px] font-bold text-[var(--text-primary)] group-hover:underline truncate">
                      {t.subject}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-muted)]">
                      <span className="font-mono">Opened {formatDateWib(t.createdAt, true)}</span>
                      {photoCount > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Paperclip className="w-3 h-3" aria-hidden="true" />
                          {photoCount} photo{photoCount === 1 ? "" : "s"}
                        </span>
                      )}
                      {t.ratingScore != null && (
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                          <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                          Rated {t.ratingScore} / 5
                        </span>
                      )}
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] group-hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] shrink-0 self-start sm:self-center transition-colors">
                    View Details
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
