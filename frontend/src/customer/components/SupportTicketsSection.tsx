import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  Package,
  Paperclip,
  Plus,
  Star,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ActiveFilterChips,
  CustomerFilterPopover,
  type ActiveFilterChipItem,
  type MultiSelectFilterGroup,
} from "@common/components/CustomerFilterPopover";
import { StatusBadge } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { useCustomer } from "../context/CustomerContext";
import { parseCsvFilterValues } from "../data/catalogHelpers";
import {
  SUPPORT_TICKETS_PAGE_SIZE,
  TICKET_CATEGORY_OPTIONS,
  clampPageNumber,
  filterAndPaginateTickets,
  formatTicketCategoryLabel,
  getCustomerTicketStatusMeta,
  readMockTicketsStore,
} from "../data/supportMeta";
import {
  customerLiveApi,
  type LiveSupportTicket,
} from "../services/liveClient";

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
] as const;

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
};

const VALID_STATUSES = new Set<string>(STATUS_OPTIONS.map((o) => o.value));

export function SupportTicketsSection({ nextPath = "/account/support" }: { nextPath?: string }) {
  const { liveMode, authStatus } = useCustomer();
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedCategories = useMemo(
    () => parseCsvFilterValues(searchParams.get("category")),
    [searchParams]
  );
  const selectedStatuses = useMemo(
    () =>
      parseCsvFilterValues(searchParams.get("status")).filter((s) => VALID_STATUSES.has(s)),
    [searchParams]
  );
  const rawPageParam = searchParams.get("page");
  const requestedPage = useMemo(() => clampPageNumber(rawPageParam, 9999), [rawPageParam]);

  const [mockTickets, setMockTickets] = useState<LiveSupportTicket[]>(() =>
    liveMode ? [] : readMockTicketsStore()
  );
  const [liveTickets, setLiveTickets] = useState<LiveSupportTicket[]>([]);
  const [livePagination, setLivePagination] = useState({
    page: 1,
    pageSize: SUPPORT_TICKETS_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [liveCounts, setLiveCounts] = useState<{
    all: number;
    byStatus: Record<string, number>;
    byCategory: Record<string, number>;
  }>({
    all: 0,
    byStatus: { open: 0, in_progress: 0, resolved: 0 },
    byCategory: {},
  });
  const [loading, setLoading] = useState(liveMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  const updateUrlParams = useCallback(
    (next: { categories?: string[]; statuses?: string[]; page?: number }) => {
      const params = new URLSearchParams(searchParams);
      const cats = next.categories ?? selectedCategories;
      const stats = next.statuses ?? selectedStatuses;
      const nextPage = next.page ?? 1;

      if (cats.length > 0) params.set("category", cats.join(","));
      else params.delete("category");

      if (stats.length > 0) params.set("status", stats.join(","));
      else params.delete("status");

      if (nextPage > 1) params.set("page", String(nextPage));
      else params.delete("page");

      setSearchParams(params, { replace: false });
    },
    [searchParams, selectedCategories, selectedStatuses, setSearchParams]
  );

  const categoryKey = selectedCategories.join(",");
  const statusKey = selectedStatuses.join(",");

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (!liveMode) {
      setMockTickets(readMockTicketsStore());
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    customerLiveApi
      .listSupportTickets({
        statuses: selectedStatuses,
        categories: selectedCategories,
        page: requestedPage,
        pageSize: SUPPORT_TICKETS_PAGE_SIZE,
      })
      .then((res) => {
        if (!active) return;
        setLiveTickets(res.tickets);
        const total = res.pagination?.total ?? res.tickets.length;
        const pageSize = res.pagination?.pageSize ?? SUPPORT_TICKETS_PAGE_SIZE;
        const totalPages = res.pagination?.totalPages ?? Math.max(1, Math.ceil(total / pageSize));
        const safePage = res.pagination?.page ?? clampPageNumber(requestedPage, totalPages);
        setLivePagination({ page: safePage, pageSize, total, totalPages });
        if (res.counts) {
          setLiveCounts(res.counts);
        }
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
  }, [liveMode, authStatus, categoryKey, statusKey, requestedPage]);

  const mockResult = useMemo(
    () =>
      filterAndPaginateTickets(mockTickets, {
        categories: selectedCategories,
        statuses: selectedStatuses,
        page: rawPageParam,
        pageSize: SUPPORT_TICKETS_PAGE_SIZE,
      }),
    [mockTickets, selectedCategories, selectedStatuses, rawPageParam]
  );

  const visibleTickets = liveMode ? liveTickets : mockResult.items;
  const pagination = liveMode ? livePagination : mockResult.pagination;
  const counts = liveMode ? liveCounts : mockResult.counts;

  // Normalize out-of-range or invalid ?page= in the URL bar safely
  useEffect(() => {
    if (loading || !rawPageParam) return;
    const expected = pagination.page > 1 ? String(pagination.page) : null;
    if (rawPageParam !== expected) {
      const next = new URLSearchParams(searchParams);
      if (expected) next.set("page", expected);
      else next.delete("page");
      setSearchParams(next, { replace: true });
    }
  }, [loading, rawPageParam, pagination.page, searchParams, setSearchParams]);

  const categoryOptions = useMemo(() => {
    const known = new Map<string, string>(
      TICKET_CATEGORY_OPTIONS.map((o) => [o.value, o.label])
    );
    for (const cat of Object.keys(counts.byCategory)) {
      if (!known.has(cat)) {
        known.set(cat, formatTicketCategoryLabel(cat));
      }
    }
    return Array.from(known.entries()).map(([value, label]) => ({
      value,
      label,
      count: counts.byCategory[value] ?? 0,
    }));
  }, [counts.byCategory]);

  const filterGroups = useMemo<MultiSelectFilterGroup[]>(
    () => [
      {
        key: "category",
        label: "Category",
        optionTestIdPrefix: "support-opt-cat",
        desktopCols: 2,
        options: categoryOptions,
      },
      {
        key: "status",
        label: "Status",
        optionTestIdPrefix: "support-opt-status",
        desktopCols: 2,
        options: STATUS_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
          count: counts.byStatus[opt.value] ?? 0,
        })),
      },
    ],
    [categoryOptions, counts.byStatus]
  );

  const selectedByGroup = useMemo(
    () => ({
      category: selectedCategories,
      status: selectedStatuses,
    }),
    [selectedCategories, selectedStatuses]
  );

  const activeChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = [];
    for (const cat of selectedCategories) {
      chips.push({
        key: `cat-${cat}`,
        label: formatTicketCategoryLabel(cat),
        onRemove: () =>
          updateUrlParams({
            categories: selectedCategories.filter((c) => c !== cat),
            page: 1,
          }),
      });
    }
    for (const st of selectedStatuses) {
      chips.push({
        key: `status-${st}`,
        label: STATUS_LABELS[st] ?? st,
        onRemove: () =>
          updateUrlParams({
            statuses: selectedStatuses.filter((s) => s !== st),
            page: 1,
          }),
      });
    }
    return chips;
  }, [selectedCategories, selectedStatuses, updateUrlParams]);

  const hasActiveFilters = selectedCategories.length > 0 || selectedStatuses.length > 0;
  const startIdx =
    pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const endIdx = Math.min(pagination.total, pagination.page * pagination.pageSize);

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

      {/* House Pattern 1.5 Multi-Select Category/Status Filter Toolbar + Active Chips */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <CustomerFilterPopover
            label="Filters"
            title="Filter Support Tickets"
            testId="support-filter-trigger"
            groups={filterGroups}
            selectedByGroup={selectedByGroup}
            showZeroCounts
            onApplyGroups={(next) =>
              updateUrlParams({
                categories: next.category ?? [],
                statuses: next.status ?? [],
                page: 1,
              })
            }
            onReset={() => updateUrlParams({ categories: [], statuses: [], page: 1 })}
          />

          <p
            data-testid="support-tickets-summary"
            className="text-[12px] font-mono-num text-[var(--text-muted)]"
          >
            {pagination.total === 0
              ? "0 tickets"
              : `Showing ${startIdx}–${endIdx} of ${pagination.total} ticket${pagination.total === 1 ? "" : "s"}`}
          </p>
        </div>

        <ActiveFilterChips
          chips={activeChips}
          onClearAll={() => updateUrlParams({ categories: [], statuses: [], page: 1 })}
          testId="support-active-chips"
          clearAllTestId="support-clear-filters"
        />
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
        <div
          data-testid="support-tickets-empty"
          className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-8 text-center space-y-3"
        >
          <p className="text-[14px] font-semibold text-[var(--text-primary)]">
            {hasActiveFilters ? "No tickets match your filters" : "No support tickets yet"}
          </p>
          <p className="text-[13px] text-[var(--text-secondary)] max-w-md mx-auto">
            {hasActiveFilters
              ? "Try clearing one or more category or status filters to see all your support tickets."
              : "Need help with sizing, delivery, or an exchange? Open a new ticket and our team will reply in WIB."}
          </p>
          {hasActiveFilters ? (
            <button
              type="button"
              data-testid="support-empty-clear-filters"
              onClick={() => updateUrlParams({ categories: [], statuses: [], page: 1 })}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
            >
              Clear filters
            </button>
          ) : (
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

      {/* URL-Synced Pagination (F1A: 10 tickets/page) */}
      {!loading && !loadError && pagination.totalPages > 1 && (
        <nav
          aria-label="Support tickets pagination"
          data-testid="support-tickets-pagination"
          className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]"
        >
          <button
            type="button"
            data-testid="support-prev-page"
            disabled={pagination.page <= 1}
            onClick={() => updateUrlParams({ page: Math.max(1, pagination.page - 1) })}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default transition-colors"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            <span>Previous</span>
          </button>

          <span
            data-testid="support-page-indicator"
            className="text-[12.5px] font-mono-num text-[var(--text-secondary)]"
          >
            Page {pagination.page} of {pagination.totalPages}
          </span>

          <button
            type="button"
            data-testid="support-next-page"
            disabled={pagination.page >= pagination.totalPages}
            onClick={() =>
              updateUrlParams({ page: Math.min(pagination.totalPages, pagination.page + 1) })
            }
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default transition-colors"
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
