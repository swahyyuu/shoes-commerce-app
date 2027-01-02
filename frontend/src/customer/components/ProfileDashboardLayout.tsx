import {
  Bell,
  ChevronDown,
  Heart,
  HelpCircle,
  MapPin,
  MessageSquare,
  Package,
  ShieldCheck,
  User,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

export type ProfileTabKey =
  | "profile"
  | "orders"
  | "notifications"
  | "wishlist"
  | "addresses"
  | "chat"
  | "support"
  | "privacy";

export const PROFILE_DASHBOARD_TABS: Array<{
  key: ProfileTabKey;
  label: string;
  to: string;
  icon: typeof User;
}> = [
  { key: "profile", label: "Profile Information", to: "/settings/profile", icon: User },
  { key: "orders", label: "Order History & Tracking", to: "/account/orders", icon: Package },
  { key: "notifications", label: "Notifications", to: "/account/notifications", icon: Bell },
  { key: "wishlist", label: "Wishlist", to: "/wishlist", icon: Heart },
  { key: "addresses", label: "Delivery Address", to: "/settings/addresses", icon: MapPin },
  { key: "chat", label: "Product Live Chat", to: "/chat", icon: MessageSquare },
  { key: "support", label: "Help & Support", to: "/settings/support", icon: HelpCircle },
  { key: "privacy", label: "Settings & Privacy", to: "/settings/privacy", icon: ShieldCheck },
];

export function ProfileDashboardLayout({
  activeTab,
  children,
}: {
  activeTab: ProfileTabKey;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const currentTab =
    PROFILE_DASHBOARD_TABS.find((t) => t.key === activeTab) ?? PROFILE_DASHBOARD_TABS[0]!;
  const CurrentIcon = currentTab.icon;

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Mobile Collapsible Tab Selector (0px horizontal overflow on 390x844) */}
        <div className="no-print lg:hidden rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-controls="profile-mobile-nav"
            data-testid="profile-mobile-nav-toggle"
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-[13.5px] font-semibold text-[var(--text-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              <CurrentIcon className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
              <span className="truncate">{currentTab.label}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform ${
                mobileOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>
          {mobileOpen && (
            <nav
              id="profile-mobile-nav"
              aria-label="Account navigation"
              className="border-t border-[var(--border-subtle)] p-2 grid grid-cols-1 gap-1"
            >
              {PROFILE_DASHBOARD_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = tab.key === activeTab;
                return (
                  <Link
                    key={tab.key}
                    to={tab.to}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[var(--radius-md)] text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--bg-peach)] text-[var(--text-primary)] font-semibold border-l-[3px] border-l-[var(--brand-primary-aa)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        {/* Desktop Persistent Left Navigation Sidebar */}
        <aside className="no-print hidden lg:block lg:col-span-3 lg:sticky lg:top-[92px] rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            My Account
          </p>
          <nav aria-label="Account navigation" className="space-y-1">
            {PROFILE_DASHBOARD_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = tab.key === activeTab;
              return (
                <Link
                  key={tab.key}
                  to={tab.to}
                  aria-current={active ? "page" : undefined}
                  data-testid={`profile-tab-${tab.key}`}
                  className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-[var(--radius-md)] text-[13px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-peach)] text-[var(--text-primary)] font-semibold border-l-[3px] border-l-[var(--brand-primary-aa)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? "text-[var(--brand-primary-aa)]" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{tab.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* Right-Side Content Panel (always renders active tab's panel here) */}
        <div
          data-testid={`profile-panel-${activeTab}`}
          className="lg:col-span-9 min-w-0 space-y-6"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
