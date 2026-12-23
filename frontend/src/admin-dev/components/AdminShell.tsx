import {
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Percent,
  RotateCcw,
  Search,
  Shield,
  ShoppingBag,
  Tag,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { BrandMark } from "@common/components/BrandMark";
import { StatusBadge } from "@common/components/States";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useOps } from "../context/OpsContext";
import { StaffIdleWarningModal } from "./StaffIdleWarningModal";
import { TotpEnrollmentReminder } from "./TotpEnrollmentReminder";

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  allowWithPiiGrant?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", to: "/admin/dashboard", icon: LayoutDashboard, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Orders", to: "/admin/orders", icon: ShoppingBag, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Products", to: "/admin/products", icon: Package, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Returns", to: "/admin/returns", icon: RotateCcw, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Coupons", to: "/admin/coupons", icon: Tag, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Couriers", to: "/admin/couriers", icon: Truck, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Chats", to: "/admin/chats", icon: MessageSquare, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Support Tickets", to: "/admin/tickets", icon: LifeBuoy, roles: ["ordinary_admin", "admin_manager", "developer"] },
  { label: "Flash Sales", to: "/admin/flash-sales", icon: Zap, roles: ["admin_manager", "developer"] },
  { label: "Analytics", to: "/admin/analytics", icon: BarChart3, roles: ["admin_manager", "developer"] },
  { label: "Reports", to: "/admin/reports", icon: FileSpreadsheet, roles: ["admin_manager", "developer"] },
  { label: "Staff", to: "/admin/staff", icon: Users, roles: ["admin_manager", "developer"] },
  { label: "Order Audit", to: "/admin/audit/orders", icon: History, roles: ["admin_manager", "developer"] },
  { label: "Product Audit", to: "/admin/audit/products", icon: History, roles: ["admin_manager", "developer"] },
  { label: "Admins", to: "/dev/admins", icon: Shield, roles: ["developer"] },
  { label: "Tax & Fees", to: "/dev/fees", icon: Percent, roles: ["developer"] },
  { label: "PII Vault", to: "/dev/customers", icon: Lock, roles: ["developer"], allowWithPiiGrant: true },
  { label: "Full Audit", to: "/dev/audit", icon: History, roles: ["developer"] },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    role,
    staffUser,
    switchSimulatedRole,
    signOut,
    piiGrant,
    piiRemainingLabel,
    revokePiiAccess,
    idleWarningOpen,
    idleSecondsLeft,
    idleTimeoutMinutes,
    triggerIdleWarningNow,
    staySignedIn,
    expireSessionNow,
    visibleNotifications,
    unreadNotificationsCount,
    markNotificationRead,
    markAllNotificationsRead,
  } = useOps();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const isDevRoute = location.pathname.startsWith("/dev");

  const visibleItems = NAV_ITEMS.filter(
    (item) =>
      item.roles.includes(role) ||
      (item.allowWithPiiGrant && role === "admin_manager" && Boolean(piiGrant?.active))
  );

  const roleLabel =
    role === "developer"
      ? "Developer"
      : role === "admin_manager"
        ? "Manager"
        : "Staff";

  const initials = (staffUser?.fullName ?? "ST")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const sidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <Link to="/admin/dashboard" className="min-w-0">
          <BrandMark compact={collapsed && !isMobile} subtitle="Operations" />
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="w-7 h-7 rounded-[var(--radius-sm)] hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        )}
      </div>

      <nav aria-label="Operations navigation" className="flex-1 overflow-y-auto p-3 space-y-1">
        {visibleItems.map((item) => {
          const active =
            location.pathname === item.to ||
            (item.to === "/admin/orders" && location.pathname.startsWith("/admin/orders/")) ||
            (item.to === "/dev/customers" && location.pathname.startsWith("/dev/customers/"));
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              title={collapsed && !isMobile ? item.label : undefined}
              className={`relative h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2.5 text-[13px] transition-colors ${
                active
                  ? "bg-[var(--bg-peach)] text-[var(--text-primary)] font-semibold"
                  : "text-[var(--text-secondary)] font-medium hover:bg-[var(--bg-muted)]/60 hover:text-[var(--text-primary)]"
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--brand-primary-aa)]"
                />
              )}
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? "text-[var(--brand-link-aa)]" : ""}`}
                aria-hidden="true"
              />
              {(!collapsed || isMobile) && (
                <span className="truncate">{item.label}</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[var(--border-subtle)] space-y-2 shrink-0">
        <a
          href="http://127.0.0.1:5173"
          target="_blank"
          rel="noreferrer"
          className="h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
          {(!collapsed || isMobile) && <span>View Storefront ↗</span>}
        </a>
        {(!collapsed || isMobile) && (
          <button
            type="button"
            data-testid="staff-signout-btn"
            onClick={() => {
              signOut("manual");
              navigate("/admin/login");
            }}
            className="w-full h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2 text-[12px] font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--bg-muted)] cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* 2px Crimson Top Viewport Accent Bar on /dev/* (DESIGN.md 14A) */}
      {isDevRoute && (
        <div
          className="fixed top-0 inset-x-0 h-[2px] bg-[#F62440] z-50"
          aria-hidden="true"
        />
      )}

      {/* Optional Google Authenticator enrollment reminder modal + banner for unlinked staff (#2) */}
      <TotpEnrollmentReminder />

      {/* Manager & Developer Active PII Unlock Countdown Banner (FR-24) */}
      {piiGrant?.active && (role === "admin_manager" || role === "developer") && (
        <div
          data-testid="pii-active-banner"
          className="no-print bg-[var(--brand-soft)] border-b border-[var(--brand-primary)]/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] z-40"
        >
          <span className="font-semibold text-[var(--brand-link-aa)] font-mono-num">
            PII Unlocked ·{" "}
            {piiGrant.scope === "single_customer" ? "Single Customer" : "Full Directory"} ·{" "}
            {piiRemainingLabel} remaining
          </span>
          <div className="flex items-center gap-3">
            <Link
              to="/dev/customers"
              className="text-[11px] font-semibold underline text-[var(--brand-link-aa)]"
            >
              Open Read-Only Vault
            </Link>
            {role === "developer" && (
              <button
                type="button"
                data-testid="pii-banner-revoke"
                onClick={revokePiiAccess}
                className="text-[11px] font-semibold underline text-[var(--brand-link-aa)] cursor-pointer"
              >
                Revoke Now
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside
          className={`no-print hidden lg:block shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width] duration-150 ${
            collapsed ? "w-[72px]" : "w-[240px]"
          }`}
        >
          <div className="sticky top-0 h-screen">{sidebarContent(false)}</div>
        </aside>

        {/* Mobile Drawer Sidebar */}
        <AnimatePresence>
          {mobileOpen && (
            <>
              <motion.div
                key="ops-mob-bg"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
                onClick={() => setMobileOpen(false)}
                className="fixed inset-0 z-50 bg-[#15110F]/50 lg:hidden"
              />
              <motion.aside
                key="ops-mob-drawer"
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="fixed inset-y-0 left-0 z-50 w-[260px] bg-[var(--bg-surface)] border-r border-[var(--border-strong)] lg:hidden"
              >
                {sidebarContent(true)}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <div className="flex-1 min-w-0 flex flex-col">
          {/* Sticky 64px Topbar */}
          <header className="no-print sticky top-0 z-30 h-16 px-4 sm:px-6 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation"
                className="lg:hidden w-9 h-9 shrink-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] flex items-center justify-center cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const term = quickSearch.trim();
                  navigate(
                    term
                      ? `/admin/orders?q=${encodeURIComponent(term)}`
                      : "/admin/orders"
                  );
                }}
                className="hidden md:flex items-center gap-2 h-9 px-3.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] w-[280px] text-[12px]"
              >
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Quick search orders"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Search orders, SKUs..."
                  className="flex-1 min-w-0 bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <kbd className="font-mono text-[10px] px-1 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]">
                  ⌘K
                </kbd>
              </form>
              {isDevRoute && (
                <StatusBadge tone="brand">DEV GOVERNANCE</StatusBadge>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Mock Role Simulator + Idle Trigger for Stage 1 RBAC / Expiry E2E */}
              <select
                value={role}
                onChange={(e) => switchSimulatedRole(e.target.value as StaffRole)}
                aria-label="Preview staff role"
                data-testid="role-preview-select"
                className="h-9 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-medium"
              >
                <option value="ordinary_admin">Role: Ordinary Admin</option>
                <option value="admin_manager">Role: Admin Manager</option>
                <option value="developer">Role: Developer</option>
              </select>

              <button
                type="button"
                data-testid="simulate-idle-warning"
                onClick={triggerIdleWarningNow}
                title={`Simulate ${idleTimeoutMinutes}m idle warning`}
                className="inline-flex items-center gap-1 h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">Idle {idleTimeoutMinutes}m</span>
              </button>

              <div className="relative hidden sm:block">
                <button
                  type="button"
                  data-testid="ops-notification-bell"
                  onClick={() => setBellOpen((v) => !v)}
                  aria-expanded={bellOpen}
                  className="relative w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
                >
                  <Bell className="w-4 h-4" aria-hidden="true" />
                  <span className="sr-only">Staff notifications</span>
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--brand-primary-aa)] text-[#FFFDF9] text-[10px] font-bold flex items-center justify-center font-mono-num">
                      {unreadNotificationsCount}
                    </span>
                  )}
                </button>
                {bellOpen && (
                  <div
                    role="region"
                    aria-label="Notifications feed"
                    className="absolute right-0 mt-2 w-[320px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 space-y-2 z-50"
                    style={{ boxShadow: "var(--shadow-float)" }}
                  >
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[13px] font-bold">Notifications</span>
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] max-h-[280px] overflow-y-auto">
                      {visibleNotifications.length === 0 ? (
                        <p className="py-4 text-center text-[12px] text-[var(--text-muted)]">
                          No notifications for this role.
                        </p>
                      ) : (
                        visibleNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              markNotificationRead(n.id);
                              setBellOpen(false);
                              navigate(n.href);
                            }}
                            className={`w-full text-left py-2.5 px-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] cursor-pointer ${
                              n.unread ? "bg-[var(--brand-soft)]/35" : ""
                            }`}
                          >
                            <p className="text-[12px] font-semibold text-[var(--text-primary)]">
                              {n.title}
                            </p>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              {n.body}
                            </p>
                            <p className="text-[10px] font-mono text-[var(--text-muted)] mt-0.5">
                              {formatDateWib(n.at, true)}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <ThemeToggle compact />

              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-[var(--border-subtle)]">
                <span className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center">
                  {initials}
                </span>
                <div className="leading-tight hidden xl:block">
                  <p className="text-[12px] font-semibold">{staffUser?.fullName ?? "Staff"}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">{roleLabel}</p>
                </div>
              </div>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
            {children}
          </main>
        </div>
      </div>

      <StaffIdleWarningModal
        open={idleWarningOpen}
        secondsLeft={idleSecondsLeft}
        timeoutMinutes={idleTimeoutMinutes}
        roleLabel={roleLabel}
        onStaySignedIn={staySignedIn}
        onExpireNow={() => {
          expireSessionNow();
          navigate("/admin/login");
        }}
      />
    </div>
  );
}
