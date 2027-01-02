import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Circle,
  MessageSquare,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CUSTOMER_NOTIFICATION_CATEGORIES,
  CUSTOMER_NOTIFICATION_CATEGORY_LABELS,
  CustomerNotificationCategorySchema,
  sanitizeInternalDeepLink,
  type CustomerNotificationCategory,
} from "@aus/shared/contracts/common";
import {
  ActiveFilterChips,
  CustomerFilterPopover,
  type ActiveFilterChipItem,
} from "@common/components/CustomerFilterPopover";
import { formatDateWib } from "@common/format";
import { ProfileDashboardLayout } from "../components/ProfileDashboardLayout";
import { useCustomer } from "../context/CustomerContext";
import type { CustomerNotification } from "../data/mockData";
import { customerLiveApi } from "../services/liveClient";

const PAGE_SIZE = 10;

const CATEGORY_ICONS: Record<CustomerNotificationCategory, typeof Package> = {
  orders_shipping: Package,
  returns_refunds: RotateCcw,
  support_chat: MessageSquare,
  account_security: ShieldCheck,
};

function parseCategoriesFromUrl(raw: string | null): CustomerNotificationCategory[] {
  if (!raw) return [];
  const out: CustomerNotificationCategory[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    const parsed = CustomerNotificationCategorySchema.safeParse(trimmed);
    if (parsed.success && !seen.has(parsed.data)) {
      seen.add(parsed.data);
      out.push(parsed.data);
    }
  }
  return out;
}

function parsePageFromUrl(raw: string | null): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return 1;
  const n = Number(raw.trim());
  return n >= 1 ? n : 1;
}

export function NotificationsPage() {
  const {
    liveMode,
    notifications: ctxNotifications,
    unreadNotificationCount,
    unreadNotificationsByCategory,
    setNotificationReadState,
    markAllNotificationsRead,
    refreshNotifications,
  } = useCustomer();

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const selectedCategories = useMemo(
    () => parseCategoriesFromUrl(searchParams.get("category")),
    [searchParams]
  );
  const unreadOnly = searchParams.get("unreadOnly") === "true";
  const page = useMemo(() => parsePageFromUrl(searchParams.get("page")), [searchParams]);

  // Live API paginated state
  const [liveItems, setLiveItems] = useState<CustomerNotification[]>([]);
  const [liveTotal, setLiveTotal] = useState(0);
  const [liveTotalPages, setLiveTotalPages] = useState(1);
  const [loading, setLoading] = useState(liveMode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const updateUrlParams = useCallback(
    (next: {
      categories?: CustomerNotificationCategory[];
      unreadOnly?: boolean;
      page?: number;
    }) => {
      const params = new URLSearchParams();
      const cats = next.categories ?? selectedCategories;
      const uOnly = next.unreadOnly ?? unreadOnly;
      const nextPage = next.page ?? 1;
      if (cats.length > 0) params.set("category", cats.join(","));
      if (uOnly) params.set("unreadOnly", "true");
      if (nextPage > 1) params.set("page", String(nextPage));
      setSearchParams(params, { replace: false });
    },
    [selectedCategories, unreadOnly, setSearchParams]
  );

  const fetchLivePage = useCallback(async () => {
    if (!liveMode) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await customerLiveApi.getNotifications({
        categories: selectedCategories,
        page,
        limit: PAGE_SIZE,
        unreadOnly,
      });
      setLiveItems(
        res.items.map((n) => ({
          id: n.id,
          category: n.category,
          title: n.title,
          body: n.body,
          at: n.createdAt,
          unread: !n.isRead,
          readAt: n.readAt,
          href: n.deepLinkPath,
          entityRef: n.entityRef,
        }))
      );
      setLiveTotal(res.total);
      setLiveTotalPages(res.totalPages);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "We could not load your notifications right now. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }, [liveMode, selectedCategories, page, unreadOnly]);

  useEffect(() => {
    if (liveMode) {
      void fetchLivePage();
    }
  }, [liveMode, fetchLivePage]);

  // Mock mode client-side filtering & pagination (mirrors backend semantics 1:1)
  const mockView = useMemo(() => {
    const filtered = ctxNotifications.filter((n) => {
      if (selectedCategories.length > 0 && !selectedCategories.includes(n.category)) {
        return false;
      }
      if (unreadOnly && !n.unread) return false;
      return true;
    });
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return {
      items: filtered.slice(start, start + PAGE_SIZE),
      total,
      totalPages,
      currentPage: safePage,
    };
  }, [ctxNotifications, selectedCategories, unreadOnly, page]);

  const items = liveMode ? liveItems : mockView.items;
  const total = liveMode ? liveTotal : mockView.total;
  const totalPages = liveMode ? liveTotalPages : mockView.totalPages;
  const currentPage = liveMode ? Math.min(page, totalPages) : mockView.currentPage;

  const filterOptions = useMemo(
    () =>
      CUSTOMER_NOTIFICATION_CATEGORIES.map((cat) => ({
        value: cat,
        label: CUSTOMER_NOTIFICATION_CATEGORY_LABELS[cat],
        count: unreadNotificationsByCategory[cat] ?? 0,
      })),
    [unreadNotificationsByCategory]
  );

  const activeChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = selectedCategories.map((cat) => ({
      key: cat,
      label: CUSTOMER_NOTIFICATION_CATEGORY_LABELS[cat],
      onRemove: () =>
        updateUrlParams({
          categories: selectedCategories.filter((c) => c !== cat),
          page: 1,
        }),
    }));
    if (unreadOnly) {
      chips.push({
        key: "unreadOnly",
        label: "Unread only",
        onRemove: () => updateUrlParams({ unreadOnly: false, page: 1 }),
      });
    }
    return chips;
  }, [selectedCategories, unreadOnly, updateUrlParams]);

  const handleToggleRead = async (item: CustomerNotification) => {
    const nextIsRead = item.unread;
    setMutatingId(item.id);
    try {
      await setNotificationReadState(item.id, nextIsRead);
      if (liveMode) {
        await fetchLivePage();
      }
    } finally {
      setMutatingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    const scopedCategory =
      selectedCategories.length === 1 ? selectedCategories[0] : undefined;
    await markAllNotificationsRead(scopedCategory);
    if (liveMode) {
      await Promise.all([fetchLivePage(), refreshNotifications()]);
    }
  };

  const handleOpenDeepLink = async (item: CustomerNotification) => {
    const safeHref = sanitizeInternalDeepLink(item.href);
    if (item.unread) {
      await setNotificationReadState(item.id, true);
    }
    if (safeHref) {
      navigate(safeHref);
    }
  };

  const startIdx = total === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(total, currentPage * PAGE_SIZE);

  return (
    <ProfileDashboardLayout activeTab="notifications">
      <section className="space-y-5">
        {/* Page Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                Notifications
              </h1>
              <span
                data-testid="notifications-unread-summary"
                className="inline-flex items-center h-6 px-2.5 rounded-full bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)] text-[11.5px] font-semibold font-mono-num"
              >
                {unreadNotificationCount} unread
              </span>
            </div>
            <p className="text-[13.5px] text-[var(--text-secondary)]">
              Track order milestones, return decisions, support replies, and security alerts.
            </p>
          </div>

          <button
            type="button"
            data-testid="notifications-mark-all-read"
            disabled={unreadNotificationCount === 0}
            onClick={() => void handleMarkAllRead()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-default transition-colors"
          >
            <CheckCheck className="w-4 h-4 text-[var(--brand-link-aa)]" aria-hidden="true" />
            <span>
              {selectedCategories.length === 1
                ? `Mark ${CUSTOMER_NOTIFICATION_CATEGORY_LABELS[selectedCategories[0]!]} read`
                : "Mark all read"}
            </span>
          </button>
        </div>

        {/* Filter & Status Toolbar (House Pattern 1.5) */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <CustomerFilterPopover
                label="Filters"
                title="Filter Notifications"
                sectionLabel="Categories"
                options={filterOptions}
                selected={selectedCategories}
                testId="notifications-filter-trigger"
                optionTestIdPrefix="notif-cat"
                onApply={(next) =>
                  updateUrlParams({
                    categories: next as CustomerNotificationCategory[],
                    page: 1,
                  })
                }
                onReset={() => updateUrlParams({ categories: [], page: 1 })}
              />

              <button
                type="button"
                data-testid="notifications-unread-only-toggle"
                aria-pressed={unreadOnly}
                onClick={() => updateUrlParams({ unreadOnly: !unreadOnly, page: 1 })}
                className={`h-9 px-3.5 rounded-[var(--radius-md)] border text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  unreadOnly
                    ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach-soft)] text-[var(--brand-link-aa)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                }`}
              >
                <Circle className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                <span>Unread only</span>
              </button>
            </div>

            <p className="text-[12px] font-mono-num text-[var(--text-muted)]">
              {total === 0
                ? "0 notifications"
                : `Showing ${startIdx}–${endIdx} of ${total}`}
            </p>
          </div>

          <ActiveFilterChips
            chips={activeChips}
            testId="notifications-active-chips"
            clearAllTestId="notifications-clear-filters"
            onClearAll={() =>
              updateUrlParams({ categories: [], unreadOnly: false, page: 1 })
            }
          />
        </div>

        {/* Error State */}
        {errorMsg && (
          <div
            role="alert"
            data-testid="notifications-error-state"
            className="rounded-[var(--radius-xl)] border border-[var(--status-danger-ink)]/40 bg-[var(--bg-elevated)] p-5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3 min-w-0">
              <AlertCircle
                className="w-5 h-5 text-[var(--status-danger-ink)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-0.5 min-w-0">
                <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                  Unable to load notifications
                </p>
                <p className="text-[12.5px] text-[var(--text-secondary)]">{errorMsg}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchLivePage()}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {loading && !errorMsg && (
          <div
            data-testid="notifications-loading-state"
            aria-busy="true"
            className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)] overflow-hidden"
          >
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="p-4 flex items-start gap-3 animate-pulse">
                <div className="w-9 h-9 rounded-full bg-[var(--bg-muted)] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-32 rounded bg-[var(--bg-muted)]" />
                  <div className="h-4 w-3/5 rounded bg-[var(--bg-muted)]" />
                  <div className="h-3.5 w-4/5 rounded bg-[var(--bg-muted)]" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {!loading && !errorMsg && items.length === 0 && (
          <div
            data-testid="notifications-empty-state"
            className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-6 py-12 text-center space-y-3"
          >
            <span className="mx-auto w-11 h-11 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] inline-flex items-center justify-center text-[var(--text-muted)]">
              <Bell className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                {selectedCategories.length > 0 || unreadOnly
                  ? "No notifications match your filters"
                  : "You're all caught up"}
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] max-w-[42ch] mx-auto">
                {selectedCategories.length > 0 || unreadOnly
                  ? "Try clearing one or more category filters or turning off Unread only."
                  : "New order updates, return decisions, chat replies, and account alerts will show up here."}
              </p>
            </div>
            {(selectedCategories.length > 0 || unreadOnly) && (
              <button
                type="button"
                onClick={() =>
                  updateUrlParams({ categories: [], unreadOnly: false, page: 1 })
                }
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {/* Notification Rows */}
        {!loading && !errorMsg && items.length > 0 && (
          <div
            data-testid="notifications-list"
            className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)] overflow-hidden"
          >
            {items.map((item) => {
              const Icon = CATEGORY_ICONS[item.category] ?? Bell;
              const safeHref = sanitizeInternalDeepLink(item.href);
              return (
                <article
                  key={item.id}
                  data-testid={`notification-row-${item.id}`}
                  data-category={item.category}
                  data-unread={item.unread ? "true" : "false"}
                  className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4 ${
                    item.unread ? "bg-[var(--bg-peach-soft)]/50" : "bg-[var(--bg-elevated)]"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span
                      className={`mt-0.5 w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 ${
                        item.unread
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                          : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                      }`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center h-5 px-2 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-secondary)]">
                          {CUSTOMER_NOTIFICATION_CATEGORY_LABELS[item.category]}
                        </span>
                        {item.unread && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-link-aa)]">
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[var(--brand-primary-aa)]"
                            />
                            Unread
                          </span>
                        )}
                        <time
                          dateTime={item.at}
                          className="text-[11.5px] font-mono-num text-[var(--text-muted)] sm:ml-auto"
                        >
                          {formatDateWib(item.at, true)}
                        </time>
                      </div>

                      <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)] leading-snug">
                        {item.title}
                      </h2>
                      <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed max-w-[70ch]">
                        {item.body}
                      </p>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 sm:flex-col sm:items-end sm:justify-start shrink-0 pl-12 sm:pl-0">
                    {safeHref && (
                      <button
                        type="button"
                        data-testid={`notification-open-${item.id}`}
                        onClick={() => void handleOpenDeepLink(item)}
                        className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <span>View</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`notification-toggle-read-${item.id}`}
                      disabled={mutatingId === item.id}
                      onClick={() => void handleToggleRead(item)}
                      className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {item.unread ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Mark read</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Mark unread</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* URL-Synced Pagination */}
        {!loading && !errorMsg && totalPages > 1 && (
          <nav
            aria-label="Notifications pagination"
            data-testid="notifications-pagination"
            className="flex items-center justify-between gap-2 pt-1"
          >
            <button
              type="button"
              data-testid="notifications-prev-page"
              disabled={currentPage <= 1}
              onClick={() => updateUrlParams({ page: Math.max(1, currentPage - 1) })}
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default transition-colors"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              <span>Previous</span>
            </button>

            <span
              data-testid="notifications-page-indicator"
              className="text-[12.5px] font-mono-num text-[var(--text-secondary)]"
            >
              Page {currentPage} of {totalPages}
            </span>

            <button
              type="button"
              data-testid="notifications-next-page"
              disabled={currentPage >= totalPages}
              onClick={() =>
                updateUrlParams({ page: Math.min(totalPages, currentPage + 1) })
              }
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default transition-colors"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>
    </ProfileDashboardLayout>
  );
}
