import {
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  Lock,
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
import { Link, useLocation } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { BrandMark } from "@common/components/BrandMark";
import { StatusBadge } from "@common/components/States";
import { ThemeToggle } from "@common/components/ThemeToggle";

interface AdminShellProps {
  role: StaffRole;
  onRoleChange: (role: StaffRole) => void;
  piiUnlocked: { active: boolean; scope: string; remaining: string };
  onRevokePii: () => void;
  children: ReactNode;
}

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  section?: "ops" | "manager" | "dev";
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", to: "/admin/dashboard", icon: LayoutDashboard, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Orders", to: "/admin/orders", icon: ShoppingBag, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Products", to: "/admin/products", icon: Package, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Returns", to: "/admin/returns", icon: RotateCcw, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Coupons", to: "/admin/coupons", icon: Tag, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Couriers", to: "/admin/couriers", icon: Truck, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Chats", to: "/admin/chats", icon: MessageSquare, roles: ["ordinary_admin", "admin_manager", "developer"], section: "ops" },
  { label: "Flash Sales", to: "/admin/flash-sales", icon: Zap, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Analytics", to: "/admin/analytics", icon: BarChart3, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Reports", to: "/admin/reports", icon: FileSpreadsheet, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Staff", to: "/admin/staff", icon: Users, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Order Audit", to: "/admin/audit/orders", icon: History, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Product Audit", to: "/admin/audit/products", icon: History, roles: ["admin_manager", "developer"], section: "manager" },
  { label: "Admins", to: "/dev/admins", icon: Shield, roles: ["developer"], section: "dev" },
  { label: "Tax & Fees", to: "/dev/fees", icon: Percent, roles: ["developer"], section: "dev" },
  { label: "PII Vault", to: "/dev/customers", icon: Lock, roles: ["developer"], section: "dev" },
  { label: "Full Audit", to: "/dev/audit", icon: History, roles: ["developer"], section: "dev" },
];

export function AdminShell({
  role,
  onRoleChange,
  piiUnlocked,
  onRevokePii,
  children,
}: AdminShellProps) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const isDevRoute = location.pathname.startsWith("/dev");

  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(role));
  const roleLabel =
    role === "developer"
      ? "Developer"
      : role === "admin_manager"
        ? "Manager"
        : "Staff";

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
            (item.to === "/admin/orders" && location.pathname.startsWith("/admin/orders/"));
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              title={collapsed && !isMobile ? item.label : undefined}
              className={`h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2.5 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-[var(--brand-soft)] text-[var(--brand-primary-aa)] dark:text-[#FF5C72]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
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
          <Link
            to="/admin/login"
            className="block px-2.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Auth / TOTP Onboarding
          </Link>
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

      {/* Manager Active PII Unlock Countdown Banner */}
      {piiUnlocked.active && (role === "admin_manager" || role === "developer") && (
        <div className="bg-[var(--brand-soft)] border-b border-[var(--brand-primary)]/40 px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] z-40">
          <span className="font-semibold text-[var(--brand-primary-aa)] dark:text-[#FF5C72] font-mono-num">
            PII Unlocked · {piiUnlocked.scope === "single_customer" ? "Single Customer" : "Full Directory"} · {piiUnlocked.remaining} remaining
          </span>
          {role === "developer" && (
            <button
              type="button"
              onClick={onRevokePii}
              className="text-[11px] font-semibold underline text-[var(--brand-primary-aa)] dark:text-[#FF5C72] cursor-pointer"
            >
              Revoke Now
            </button>
          )}
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden lg:block shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width] duration-150 ${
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
                className="lg:hidden w-9 h-9 rounded-[var(--radius-md)] border border-[var(--border-subtle)] flex items-center justify-center cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="hidden md:flex items-center gap-2 h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] w-[260px] text-[12px] text-[var(--text-muted)]">
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="flex-1 truncate">Search orders, SKUs...</span>
                <kbd className="font-mono text-[10px] px-1 rounded border border-[var(--border-subtle)]">
                  ⌘K
                </kbd>
              </div>
              {isDevRoute && (
                <StatusBadge tone="brand">DEV GOVERNANCE</StatusBadge>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Role Simulator Dropdown for Stage 0C RBAC Inspection */}
              <select
                value={role}
                onChange={(e) => onRoleChange(e.target.value as StaffRole)}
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
                aria-label="Staff notifications"
                className="relative w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer hidden sm:flex"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-[var(--brand-primary)]" />
              </button>

              <ThemeToggle compact />

              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-[var(--border-subtle)]">
                <span className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary-aa)] dark:text-[#FF5C72] text-[12px] font-bold flex items-center justify-center">
                  {role === "developer" ? "DP" : role === "admin_manager" ? "RP" : "BS"}
                </span>
                <div className="leading-tight hidden xl:block">
                  <p className="text-[12px] font-semibold">
                    {role === "developer" ? "Dimas Pratama" : role === "admin_manager" ? "Rina Putri" : "Budi Santoso"}
                  </p>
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
    </div>
  );
}
