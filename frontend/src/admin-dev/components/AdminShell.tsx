import {
  BarChart3,
  Bell,
  ChevronDown,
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
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useOps } from "../context/OpsContext";
import { getStaffInitials } from "../utils/opsHelpers";
import { StaffIdleWarningModal } from "./StaffIdleWarningModal";
import { TotpEnrollmentReminder } from "./TotpEnrollmentReminder";

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  allowWithPiiGrant?: boolean;
  badgeKey?: "orders" | "returns" | "chats" | "products";
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "overview",
    label: "OVERVIEW",
    items: [
      {
        label: "Dashboard",
        to: "/admin/dashboard",
        icon: LayoutDashboard,
        roles: ["ordinary_admin", "admin_manager", "developer"],
      },
    ],
  },
  {
    id: "operations",
    label: "OPERATIONS",
    items: [
      {
        label: "Orders",
        to: "/admin/orders",
        icon: ShoppingBag,
        roles: ["ordinary_admin", "admin_manager", "developer"],
        badgeKey: "orders",
      },
      {
        label: "Returns",
        to: "/admin/returns",
        icon: RotateCcw,
        roles: ["ordinary_admin", "admin_manager", "developer"],
        badgeKey: "returns",
      },
      {
        label: "Couriers",
        to: "/admin/couriers",
        icon: Truck,
        roles: ["ordinary_admin", "admin_manager", "developer"],
      },
      {
        label: "Chats",
        to: "/admin/chats",
        icon: MessageSquare,
        roles: ["ordinary_admin", "admin_manager", "developer"],
        badgeKey: "chats",
      },
      {
        label: "Support Tickets",
        to: "/admin/tickets",
        icon: LifeBuoy,
        roles: ["ordinary_admin", "admin_manager", "developer"],
      },
      {
        label: "Flash Sales",
        to: "/admin/flash-sales",
        icon: Zap,
        roles: ["admin_manager", "developer"],
      },
    ],
  },
  {
    id: "catalog",
    label: "CATALOG",
    items: [
      {
        label: "Products",
        to: "/admin/products",
        icon: Package,
        roles: ["ordinary_admin", "admin_manager", "developer"],
        badgeKey: "products",
      },
      {
        label: "Coupons",
        to: "/admin/coupons",
        icon: Tag,
        roles: ["ordinary_admin", "admin_manager", "developer"],
      },
    ],
  },
  {
    id: "insights",
    label: "INSIGHTS",
    items: [
      {
        label: "Analytics",
        to: "/admin/analytics",
        icon: BarChart3,
        roles: ["admin_manager", "developer"],
      },
      {
        label: "Reports",
        to: "/admin/reports",
        icon: FileSpreadsheet,
        roles: ["admin_manager", "developer"],
      },
    ],
  },
  {
    id: "management",
    label: "MANAGEMENT & AUDIT",
    items: [
      {
        label: "Staff",
        to: "/admin/staff",
        icon: Users,
        roles: ["admin_manager", "developer"],
      },
      {
        label: "Admins",
        to: "/dev/admins",
        icon: Shield,
        roles: ["developer"],
      },
      {
        label: "Order Audit",
        to: "/admin/audit/orders",
        icon: History,
        roles: ["admin_manager", "developer"],
      },
      {
        label: "Product Audit",
        to: "/admin/audit/products",
        icon: History,
        roles: ["admin_manager", "developer"],
      },
      {
        label: "Tax & Fees",
        to: "/dev/fees",
        icon: Percent,
        roles: ["developer"],
      },
      {
        label: "PII Vault",
        to: "/dev/customers",
        icon: Lock,
        roles: ["developer"],
        allowWithPiiGrant: true,
      },
      {
        label: "Full Audit",
        to: "/dev/audit",
        icon: History,
        roles: ["developer"],
      },
    ],
  },
];

function isRouteActive(pathname: string, to: string): boolean {
  return (
    pathname === to ||
    (to === "/admin/orders" && pathname.startsWith("/admin/orders/")) ||
    (to === "/dev/customers" && pathname.startsWith("/dev/customers/"))
  );
}

function findActiveGroupId(pathname: string): string {
  for (const g of NAV_GROUPS) {
    if (g.items.some((item) => isRouteActive(pathname, item.to))) {
      return g.id;
    }
  }
  return "overview";
}

function AlphaOpsMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <span
        aria-hidden="true"
        className="w-8 h-8 rounded-[var(--radius-md)] bg-[var(--brand-soft)] flex items-center justify-center shrink-0"
      >
        <svg viewBox="0 0 28 20" className="w-5 h-3.5 text-[var(--brand-primary-aa)]" fill="currentColor">
          <path d="M2 14.5c0 .8.7 1.5 1.5 1.5h21a1.5 1.5 0 0 0 1.4-2c-.5-1.5-2.1-2.5-4.3-2.9l-3.7-.7L11.7 4a1.5 1.5 0 0 0-2.1-.1L7.3 6.1a1.5 1.5 0 0 0-.2 2l2.1 2.9L4.7 10a2.2 2.2 0 0 0-2.7 2.1v2.4Z" />
        </svg>
      </span>
      {!compact && (
        <span className="leading-none min-w-0">
          <span className="block font-display text-[14px] font-extrabold tracking-[0.06em] text-[var(--text-primary)]">
            ALPHA
          </span>
          <span className="block text-[9.5px] font-semibold tracking-[0.14em] uppercase text-[var(--text-muted)] mt-0.5">
            OPERATIONS
          </span>
        </span>
      )}
    </span>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    role,
    staffUser,
    orders,
    products,
    returns,
    chatThreads,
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
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const isDevRoute = location.pathname.startsWith("/dev");

  const activeGroupId = useMemo(
    () => findActiveGroupId(location.pathname),
    [location.pathname]
  );

  // Accordion state: active route's group is always expanded cleanly
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    overview: true,
    operations: true,
    catalog: true,
    insights: false,
    management: false,
    [findActiveGroupId(location.pathname)]: true,
  }));

  useEffect(() => {
    setExpandedGroups((prev) =>
      prev[activeGroupId] ? prev : { ...prev, [activeGroupId]: true }
    );
  }, [activeGroupId]);

  // Global Cmd/Ctrl+K shortcut focuses topbar search; Escape closes mobile drawer/search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      } else if (e.key === "Escape") {
        setSearchFocused(false);
        setBellOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.roles.includes(role) ||
            (item.allowWithPiiGrant &&
              role === "admin_manager" &&
              Boolean(piiGrant?.active))
        ),
      })).filter((g) => g.items.length > 0),
    [role, piiGrant?.active]
  );

  const badgeCounts = useMemo(
    () => ({
      orders: orders.length,
      returns: returns.filter((r) => r.status === "pending_review").length,
      chats: chatThreads.reduce((s, t) => s + t.unreadCount, 0),
      products: products.filter((p) => !p.deletedAt).length,
    }),
    [orders.length, returns, chatThreads, products]
  );

  const quickResults = useMemo(() => {
    const term = quickSearch.trim().toLowerCase();
    if (!term) return null;
    const pages = visibleGroups
      .flatMap((g) => g.items)
      .filter((i) => i.label.toLowerCase().includes(term))
      .slice(0, 4);
    const matchingOrders = orders
      .filter(
        (o) =>
          o.lookupCode.toLowerCase().includes(term) ||
          o.productName.toLowerCase().includes(term)
      )
      .slice(0, 3);
    const matchingProducts = products
      .filter(
        (p) =>
          p.skuBaseCode.toLowerCase().includes(term) ||
          p.name.toLowerCase().includes(term)
      )
      .slice(0, 3);
    return { pages, matchingOrders, matchingProducts };
  }, [quickSearch, visibleGroups, orders, products]);

  const roleLabel =
    role === "developer"
      ? "Developer"
      : role === "admin_manager"
        ? "Admin Manager"
        : "Ordinary Admin";

  const initials = getStaffInitials(staffUser?.fullName);

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const sidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[var(--bg-sidebar)]">
      <div className="h-16 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <Link to="/admin/dashboard" className="min-w-0">
          <AlphaOpsMark compact={collapsed && !isMobile} />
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
            {collapsed ? (
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      <nav
        aria-label="Operations navigation"
        className="flex-1 overflow-y-auto px-3 py-3 space-y-3"
      >
        {visibleGroups.map((group) => {
          const isExpanded = collapsed && !isMobile ? true : Boolean(expandedGroups[group.id]);
          const panelId = `ops-nav-group-${isMobile ? "mob-" : ""}${group.id}`;
          return (
            <div key={group.id} className="space-y-1">
              {(!collapsed || isMobile) && (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  onClick={() => toggleGroup(group.id)}
                  className="w-full px-2 py-1 flex items-center justify-between text-[10.5px] font-bold tracking-[0.08em] uppercase text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer rounded-[var(--radius-sm)]"
                >
                  <span>{group.label}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      isExpanded ? "rotate-0" : "-rotate-90"
                    }`}
                    aria-hidden="true"
                  />
                </button>
              )}
              {isExpanded && (
                <div id={panelId} className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = isRouteActive(location.pathname, item.to);
                    const Icon = item.icon;
                    const count = item.badgeKey ? badgeCounts[item.badgeKey] : 0;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        title={collapsed && !isMobile ? item.label : undefined}
                        className={`h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2.5 text-[13px] transition-colors ${
                          collapsed && !isMobile ? "justify-center px-0" : ""
                        } ${
                          active
                            ? "bg-[var(--brand-primary-aa)] text-[#FFFDF9] font-semibold"
                            : "text-[var(--text-secondary)] font-medium hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            active ? "text-[#FFFDF9]" : "text-[var(--text-muted)]"
                          }`}
                          aria-hidden="true"
                        />
                        {(!collapsed || isMobile) && (
                          <>
                            <span className="truncate flex-1">{item.label}</span>
                            {item.badgeKey && count > 0 && (
                              <span
                                className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold font-mono-num flex items-center justify-center ${
                                  active
                                    ? "bg-[#15110F]/45 text-[#FFFDF9]"
                                    : "bg-[var(--bg-muted)] text-[var(--text-secondary)]"
                                }`}
                              >
                                {count}
                              </span>
                            )}
                          </>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[var(--border-subtle)] space-y-1.5 shrink-0">
        <a
          href="http://127.0.0.1:5173"
          target="_blank"
          rel="noreferrer"
          className={`h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] ${
            collapsed && !isMobile ? "justify-center px-0" : ""
          }`}
        >
          <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
          {(!collapsed || isMobile) && <span>View Storefront ↗</span>}
        </a>
        <button
          type="button"
          data-testid="staff-signout-btn"
          onClick={() => {
            signOut("manual");
            navigate("/admin/login");
          }}
          className={`w-full h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2 text-[12.5px] font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--bg-muted)] cursor-pointer ${
            collapsed && !isMobile ? "justify-center px-0" : ""
          }`}
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          {(!collapsed || isMobile) && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="ops-shell min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* 2px Crimson Top Viewport Accent Bar on /dev/* */}
      {isDevRoute && (
        <div
          className="fixed top-0 inset-x-0 h-[2px] bg-[var(--brand-primary)] z-50"
          aria-hidden="true"
        />
      )}

      {/* Optional Google Authenticator enrollment reminder modal + dismissible amber banner */}
      <TotpEnrollmentReminder />

      {/* Manager & Developer Active PII Unlock Countdown Banner */}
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
          className={`no-print hidden lg:block shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] transition-[width] duration-150 ${
            collapsed ? "w-[72px]" : "w-[236px]"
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
                className="fixed inset-y-0 left-0 z-50 w-[264px] bg-[var(--bg-sidebar)] border-r border-[var(--border-strong)] lg:hidden"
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
                <Menu className="w-4 h-4" aria-hidden="true" />
              </button>

              <div ref={searchBoxRef} className="relative hidden md:block">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const term = quickSearch.trim();
                    setSearchFocused(false);
                    navigate(
                      term
                        ? `/admin/orders?q=${encodeURIComponent(term)}`
                        : "/admin/orders"
                    );
                  }}
                  className="flex items-center gap-2 h-9 px-3.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] w-[280px] lg:w-[320px] text-[12.5px] focus-within:border-[var(--border-strong)]"
                >
                  <Search
                    className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="search"
                    aria-label="Quick search orders, SKUs, or pages"
                    value={quickSearch}
                    onFocus={() => setSearchFocused(true)}
                    onChange={(e) => {
                      setQuickSearch(e.target.value);
                      setSearchFocused(true);
                    }}
                    placeholder="Search orders, SKUs, pages..."
                    className="flex-1 min-w-0 bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                  <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0">
                    ⌘K
                  </kbd>
                </form>

                {searchFocused && quickResults && (
                  <div
                    role="listbox"
                    aria-label="Quick search results"
                    className="absolute left-0 mt-2 w-full rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 space-y-2 z-50 text-[12.5px]"
                    style={{ boxShadow: "var(--shadow-float)" }}
                  >
                    {quickResults.pages.length === 0 &&
                    quickResults.matchingOrders.length === 0 &&
                    quickResults.matchingProducts.length === 0 ? (
                      <p className="px-2 py-3 text-center text-[var(--text-muted)]">
                        No matches for &ldquo;{quickSearch}&rdquo;
                      </p>
                    ) : (
                      <>
                        {quickResults.pages.length > 0 && (
                          <div>
                            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                              Pages
                            </p>
                            {quickResults.pages.map((p) => (
                              <button
                                key={p.to}
                                type="button"
                                onClick={() => {
                                  setSearchFocused(false);
                                  setQuickSearch("");
                                  navigate(p.to);
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] font-medium cursor-pointer"
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        )}
                        {quickResults.matchingOrders.length > 0 && (
                          <div>
                            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                              Orders
                            </p>
                            {quickResults.matchingOrders.map((o) => (
                              <button
                                key={o.orderToken}
                                type="button"
                                onClick={() => {
                                  setSearchFocused(false);
                                  setQuickSearch("");
                                  navigate(`/admin/orders/${o.orderToken}`);
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] flex justify-between gap-2 cursor-pointer"
                              >
                                <span className="font-mono font-semibold">{o.lookupCode}</span>
                                <span className="truncate text-[var(--text-muted)]">
                                  {o.productName}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                        {quickResults.matchingProducts.length > 0 && (
                          <div>
                            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                              Products
                            </p>
                            {quickResults.matchingProducts.map((pr) => (
                              <button
                                key={pr.id}
                                type="button"
                                onClick={() => {
                                  setSearchFocused(false);
                                  setQuickSearch("");
                                  navigate(
                                    `/admin/products?q=${encodeURIComponent(pr.skuBaseCode)}`
                                  );
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] flex justify-between gap-2 cursor-pointer"
                              >
                                <span className="font-mono font-semibold">{pr.skuBaseCode}</span>
                                <span className="truncate text-[var(--text-muted)]">
                                  {pr.name}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {isDevRoute && (
                <StatusBadge tone="brand">DEV GOVERNANCE</StatusBadge>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* R1: Strictly read-only authenticated role pill (NO dropdown/switcher) */}
              <span
                data-testid="role-badge-readonly"
                aria-label={`Authenticated role: ${roleLabel}`}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px] font-semibold text-[var(--text-primary)] whitespace-nowrap"
              >
                <span className="hidden sm:inline text-[var(--text-muted)] font-medium">
                  Role:
                </span>
                <span>{roleLabel}</span>
              </span>

              <button
                type="button"
                data-testid="simulate-idle-warning"
                onClick={triggerIdleWarningNow}
                title={`Session idle timeout: ${idleTimeoutMinutes}m (click to preview warning)`}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden xl:inline font-mono-num">
                  Idle {idleTimeoutMinutes}m
                </span>
              </button>

              <div className="relative hidden sm:block">
                <button
                  type="button"
                  data-testid="ops-notification-bell"
                  onClick={() => setBellOpen((v) => !v)}
                  aria-expanded={bellOpen}
                  className="relative w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] cursor-pointer"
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
                <span
                  data-testid="ops-user-initials"
                  className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0"
                >
                  {initials}
                </span>
                <div className="leading-tight hidden xl:block">
                  <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {staffUser?.fullName ?? "Staff"}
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
