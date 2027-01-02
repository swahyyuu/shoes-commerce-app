import {
  Bell,
  Check,
  CheckCheck,
  Circle,
  MessageSquare,
  Package,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  CUSTOMER_NOTIFICATION_CATEGORIES,
  CUSTOMER_NOTIFICATION_CATEGORY_LABELS,
  formatUnreadBadgeCount,
  sanitizeInternalDeepLink,
  type CustomerNotificationCategory,
} from "@aus/shared/contracts/common";
import { formatDateWib } from "@common/format";
import { useCustomer } from "../context/CustomerContext";

const CATEGORY_ICONS: Record<CustomerNotificationCategory, typeof Package> = {
  orders_shipping: Package,
  returns_refunds: RotateCcw,
  support_chat: MessageSquare,
  account_security: ShieldCheck,
};

type BellTab = "all" | CustomerNotificationCategory;

export function NotificationBell() {
  const {
    authStatus,
    notifications,
    unreadNotificationCount,
    unreadNotificationsByCategory,
    setNotificationReadState,
    markAllNotificationsRead,
  } = useCustomer();

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<BellTab>("all");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filteredItems = useMemo(() => {
    const list =
      activeTab === "all"
        ? notifications
        : notifications.filter((n) => n.category === activeTab);
    return list.slice(0, 8);
  }, [notifications, activeTab]);

  // Completely hidden from unauthenticated guests
  if (authStatus !== "authenticated") {
    return null;
  }

  const badgeText = formatUnreadBadgeCount(unreadNotificationCount);
  const activeTabUnreadCount =
    activeTab === "all"
      ? unreadNotificationCount
      : (unreadNotificationsByCategory[activeTab] ?? 0);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        ref={triggerRef}
        type="button"
        data-testid="customer-notification-bell"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((prev) => !prev)}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded-full text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
      >
        <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
        <span className="sr-only">
          {badgeText
            ? `Notifications (${unreadNotificationCount} unread)`
            : "Notifications"}
        </span>
        {badgeText && (
          <span
            aria-hidden="true"
            data-testid="customer-notification-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10px] font-bold font-mono-num flex items-center justify-center"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Customer notifications"
          data-testid="customer-notification-dropdown"
          className="fixed sm:absolute right-3 sm:right-0 top-[64px] sm:top-full sm:mt-2 w-[min(390px,calc(100vw-24px))] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] overflow-hidden z-50 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          {/* Dropdown Header */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-[14px] font-bold text-[var(--text-primary)]">
                Notifications
              </span>
              <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
                {unreadNotificationCount} unread
              </span>
            </div>
            <button
              type="button"
              data-testid="bell-mark-all-read"
              disabled={activeTabUnreadCount === 0}
              onClick={() =>
                void markAllNotificationsRead(activeTab === "all" ? undefined : activeTab)
              }
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--brand-link-aa)] hover:underline disabled:opacity-40 cursor-pointer disabled:cursor-default transition-none"
            >
              <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          </div>

          {/* Category Tabs */}
          <div
            role="tablist"
            aria-label="Notification categories"
            className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto bg-[var(--bg-surface)]/60"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "all"}
              data-testid="bell-tab-all"
              onClick={() => setActiveTab("all")}
              className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer transition-none ${
                activeTab === "all"
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              All{unreadNotificationCount > 0 ? ` (${formatUnreadBadgeCount(unreadNotificationCount)})` : ""}
            </button>
            {CUSTOMER_NOTIFICATION_CATEGORIES.map((cat) => {
              const count = unreadNotificationsByCategory[cat] ?? 0;
              const isSelected = activeTab === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`bell-tab-${cat}`}
                  onClick={() => setActiveTab(cat)}
                  className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer transition-none ${
                    isSelected
                      ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                      : "bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {CUSTOMER_NOTIFICATION_CATEGORY_LABELS[cat]}
                  {count > 0 ? ` (${formatUnreadBadgeCount(count)})` : ""}
                </button>
              );
            })}
          </div>

          {/* Notification Items */}
          <div className="max-h-[340px] overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {filteredItems.length === 0 ? (
              <div
                data-testid="bell-empty-state"
                className="px-4 py-8 text-center space-y-1"
              >
                <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                  No notifications here yet
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Updates for this category will appear automatically.
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const Icon = CATEGORY_ICONS[item.category] ?? Bell;
                const safeHref = sanitizeInternalDeepLink(item.href);
                return (
                  <div
                    key={item.id}
                    data-testid={`bell-item-${item.id}`}
                    className={`px-3.5 py-3 flex items-start gap-2.5 ${
                      item.unread ? "bg-[var(--bg-peach-soft)]/55" : "bg-[var(--bg-elevated)]"
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-7 h-7 rounded-full inline-flex items-center justify-center shrink-0 ${
                        item.unread
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                          : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (item.unread) {
                            void setNotificationReadState(item.id, true);
                          }
                          setOpen(false);
                          if (safeHref) {
                            navigate(safeHref);
                          }
                        }}
                        className="w-full text-left space-y-0.5 cursor-pointer group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold text-[var(--text-secondary)] truncate">
                            {CUSTOMER_NOTIFICATION_CATEGORY_LABELS[item.category]}
                          </span>
                          <span className="text-[10.5px] font-mono-num text-[var(--text-muted)] shrink-0">
                            {formatDateWib(item.at, true)}
                          </span>
                        </div>
                        <p className="text-[12.5px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--brand-link-aa)] leading-snug">
                          {item.title}
                        </p>
                        <p className="text-[11.5px] text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                          {item.body}
                        </p>
                      </button>

                      <div className="flex items-center justify-end pt-0.5">
                        <button
                          type="button"
                          data-testid={`bell-toggle-read-${item.id}`}
                          onClick={() => void setNotificationReadState(item.id, item.unread)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer transition-none"
                        >
                          {item.unread ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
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
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Dropdown Footer */}
          <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 flex items-center justify-between">
            <span className="text-[11px] text-[var(--text-muted)]">
              Showing latest updates
            </span>
            <Link
              to="/account/notifications"
              data-testid="bell-view-all-link"
              onClick={() => setOpen(false)}
              className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline"
            >
              View All
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
