import {
  BarChart3,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  History,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Percent,
  RotateCcw,
  Settings,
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
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationCategory,
  type StaffRole,
} from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useOps } from "../context/OpsContext";
import { formatStaffRoleLabel, getStaffInitials, getStorefrontOrigin } from "../utils/opsHelpers";
import { StaffIdleWarningModal } from "./StaffIdleWarningModal";
import { TotpEnrollmentReminder } from "./TotpEnrollmentReminder";
import { ChangePasswordModal } from "./ChangePasswordModal";

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  roles: StaffRole[];
  allowWithPiiGrant?: boolean;
  badgeKey?: "orders" | "returns" | "chats" | "products";
  children?: NavItem[];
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
        label: "Payment Gateways",
        to: "/admin/payments",
        icon: CreditCard,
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
        label: "Staffs & Admins",
        to: "/admin/staff",
        icon: Users,
        roles: ["admin_manager", "developer"],
        children: [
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
        ],
      },
      {
        label: "Settings",
        to: "/admin/settings",
        icon: Settings,
        roles: ["admin_manager", "developer"],
      },
      {
        label: "Audit",
        to: "/dev/audit",
        icon: History,
        roles: ["developer"],
        children: [
          {
            label: "Full Audit",
            to: "/dev/audit",
            icon: History,
            roles: ["developer"],
          },
          {
            label: "Order Audit",
            to: "/admin/audit/orders",
            icon: ShoppingBag,
            roles: ["developer"],
          },
          {
            label: "Product Audit",
            to: "/admin/audit/products",
            icon: Package,
            roles: ["developer"],
          },
          {
            label: "Flash Sale Audit",
            to: "/dev/audit/flash-sales",
            icon: Zap,
            roles: ["developer"],
          },
          {
            label: "Coupon Audit",
            to: "/dev/audit/coupons",
            icon: Tag,
            roles: ["developer"],
          },
          {
            label: "Support Ticket Audit",
            to: "/dev/audit/tickets",
            icon: LifeBuoy,
            roles: ["developer"],
          },
          {
            label: "Return Audit",
            to: "/dev/audit/returns",
            icon: RotateCcw,
            roles: ["developer"],
          },
          {
            label: "Courier Audit",
            to: "/dev/audit/couriers",
            icon: Truck,
            roles: ["developer"],
          },
          {
            label: "Chat Audit",
            to: "/admin/audit/chats",
            icon: MessageSquare,
            roles: ["developer"],
          },
        ],
      },
      {
        label: "Tax & Fees",
        to: "/dev/fees",
        icon: Percent, roles: ["developer"],
      },
      {
        label: "PII Requests",
        to: "/admin/pii-requests",
        icon: Lock,
        roles: ["admin_manager"],
      },
      { label: "PII Vault", to: "/dev/customers", icon: Lock, roles: ["developer"], allowWithPiiGrant: true },
    ],
  },
];
function isRouteActive(pathname: string, to: string): boolean {
  return (
    pathname === to ||
    (to === "/admin/payments" && pathname.startsWith("/admin/payments/")) ||
    (to === "/admin/orders" && pathname.startsWith("/admin/orders/")) ||
    (to === "/admin/returns" && pathname.startsWith("/admin/returns/")) ||
    (to === "/admin/chats" && pathname.startsWith("/admin/chats/")) ||
    (to === "/admin/flash-sales" && pathname.startsWith("/admin/flash-sales/")) ||
    (to === "/admin/products" && pathname.startsWith("/admin/products/")) ||
    (to === "/admin/tickets" && pathname.startsWith("/admin/tickets/")) ||
    (to === "/admin/staff" && pathname.startsWith("/admin/staff/")) ||
    (to === "/dev/admins" && pathname.startsWith("/dev/admins/")) ||
    (to === "/admin/audit/orders" && pathname.startsWith("/admin/audit/orders/")) ||
    (to === "/admin/audit/products" && pathname.startsWith("/admin/audit/products/")) ||
    (to === "/dev/audit/flash-sales" && pathname.startsWith("/dev/audit/flash-sales/")) ||
    (to === "/dev/audit/coupons" && pathname.startsWith("/dev/audit/coupons/")) ||
    (to === "/dev/audit/tickets" && pathname.startsWith("/dev/audit/tickets/")) ||
    (to === "/dev/audit/returns" && pathname.startsWith("/dev/audit/returns/")) ||
    (to === "/dev/audit/couriers" && pathname.startsWith("/dev/audit/couriers/")) ||
    (to === "/admin/audit/chats" && pathname.startsWith("/admin/audit/chats/")) ||
    (to === "/dev/audit" &&
      pathname.startsWith("/dev/audit/") &&
      !/^\/dev\/audit\/(flash-sales|coupons|tickets|returns|couriers|chats)(\/|$)/.test(pathname)) ||
    (to === "/dev/customers" && pathname.startsWith("/dev/customers/"))
  );
}

function isItemOrChildActive(pathname: string, item: NavItem): boolean {
  if (item.children && item.children.length > 0) {
    return item.children.some((c) => isRouteActive(pathname, c.to));
  }
  return isRouteActive(pathname, item.to);
}

function findActiveGroupId(pathname: string): string {
  for (const g of NAV_GROUPS) {
    if (g.items.some((item) => isItemOrChildActive(pathname, item))) {
      return g.id;
    }
  }
  return "overview";
}

function AlphaOpsMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <img
        src="/media/brand/aus-logo.webp"
        alt={compact ? "Alpha Operations" : ""}
        aria-hidden={compact ? undefined : true}
        width={560}
        height={406}
        decoding="async"
        className="aus-logo-img h-7 w-auto shrink-0"
      />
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
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [bellCategory, setBellCategory] = useState<"all" | NotificationCategory>("all");
  const bellRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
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

  const [expandedSubgroups, setExpandedSubgroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const g of NAV_GROUPS) {
      for (const item of g.items) {
        if (item.children?.some((c) => isRouteActive(location.pathname, c.to))) {
          init[item.label] = true;
        }
      }
    }
    return init;
  });

  useEffect(() => {
    setExpandedGroups((prev) =>
      prev[activeGroupId] ? prev : { ...prev, [activeGroupId]: true }
    );
    setExpandedSubgroups((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const g of NAV_GROUPS) {
        for (const item of g.items) {
          if (item.children?.some((c) => isRouteActive(location.pathname, c.to)) && !next[item.label]) {
            next[item.label] = true;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [activeGroupId, location.pathname]);

  // Escape closes mobile drawer, account menu, and notification bell popover
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setBellOpen(false);
        setAccountMenuOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items
          .filter(
            (item) =>
              item.roles.includes(role) ||
              (item.allowWithPiiGrant &&
                role === "admin_manager" &&
                Boolean(piiGrant?.active))
          )
          .map((item) => {
            if (!item.children) return item;
            const visibleChildren = item.children.filter((c) => c.roles.includes(role));
            // Single-child parent (e.g. Admin Manager on "Staffs & Admins") links directly with no empty dropdown.
            if (visibleChildren.length <= 1) {
              const only = visibleChildren[0];
              return { ...item, to: only?.to ?? item.to, children: undefined };
            }
            return { ...item, children: visibleChildren };
          }),
      })).filter((g) => g.items.length > 0),
    [role, piiGrant?.active]
  );

  const badgeCounts = useMemo(
    () => ({
      orders: orders.filter((o) => o.status === "paid").length,
      returns: returns.filter((r) => r.status === "pending_review").length,
      chats: chatThreads.reduce((s, t) => s + t.unreadCount, 0),
      products: products.filter((p) => !p.deletedAt).length,
    }),
    [orders, returns, chatThreads, products]
  );

  const allowedBellCategories = useMemo<NotificationCategory[]>(() => {
    if (role === "developer") return ["reports", "pii_vault"];
    if (role === "ordinary_admin") {
      return NOTIFICATION_CATEGORIES.filter((c) => c !== "reports" && c !== "pii_vault");
    }
    return NOTIFICATION_CATEGORIES.filter((c) => c !== "pii_vault");
  }, [role]);

  const bellCountsByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const n of visibleNotifications) {
      if (n.unread) counts[n.category] = (counts[n.category] ?? 0) + 1;
    }
    return counts;
  }, [visibleNotifications]);

  const filteredBellNotifications = useMemo(
    () =>
      bellCategory === "all"
        ? visibleNotifications
        : visibleNotifications.filter((n) => n.category === bellCategory),
    [visibleNotifications, bellCategory]
  );

  const roleLabel = formatStaffRoleLabel(role);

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
                    const Icon = item.icon;
                    if (item.children && item.children.length > 1) {
                      const subKey = item.label;
                      const subExpanded =
                        collapsed && !isMobile ? true : Boolean(expandedSubgroups[subKey]);
                      const childActive = item.children.some((c) =>
                        isRouteActive(location.pathname, c.to)
                      );
                      const subPanelId = `ops-nav-sub-${isMobile ? "mob-" : ""}${subKey
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")}`;
                      return (
                        <div key={subKey} className="space-y-0.5">
                          <button
                            type="button"
                            aria-expanded={subExpanded}
                            aria-controls={subPanelId}
                            data-testid={`nav-subgroup-${subKey
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, "-")}`}
                            title={`${subExpanded ? "Collapse" : "Expand"} ${item.label}`}
                            onClick={() =>
                              setExpandedSubgroups((prev) => ({
                                ...prev,
                                [subKey]: !prev[subKey],
                              }))
                            }
                            className={`w-full h-9 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2.5 text-[13px] transition-colors cursor-pointer ${
                              collapsed && !isMobile ? "justify-center px-0" : ""
                            } ${
                              childActive
                                ? "bg-[var(--bg-peach-soft)]/70 text-[var(--brand-link-aa)] font-semibold"
                                : "text-[var(--text-secondary)] font-medium hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                childActive
                                  ? "text-[var(--brand-link-aa)]"
                                  : "text-[var(--text-muted)]"
                              }`}
                              aria-hidden="true"
                            />
                            {(!collapsed || isMobile) && (
                              <>
                                <span className="truncate flex-1 text-left">{item.label}</span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                                    subExpanded ? "rotate-0" : "-rotate-90"
                                  }`}
                                  aria-hidden="true"
                                />
                              </>
                            )}
                          </button>
                          {subExpanded && (
                            <div
                              id={subPanelId}
                              className={`${
                                collapsed && !isMobile
                                  ? "space-y-0.5"
                                  : "pl-4 ml-3 border-l border-[var(--border-subtle)] space-y-0.5"
                              }`}
                            >
                              {item.children.map((child) => {
                                const cActive = isRouteActive(location.pathname, child.to);
                                const ChildIcon = child.icon;
                                return (
                                  <Link
                                    key={child.to}
                                    to={child.to}
                                    onClick={() => setMobileOpen(false)}
                                    title={`Open ${child.label}`}
                                    className={`h-8 px-2.5 rounded-[var(--radius-md)] flex items-center gap-2 text-[12.5px] transition-colors ${
                                      collapsed && !isMobile ? "justify-center px-0" : ""
                                    } ${
                                      cActive
                                        ? "bg-[var(--brand-primary-aa)] text-[#FFFDF9] font-semibold"
                                        : "text-[var(--text-secondary)] font-medium hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                                    }`}
                                  >
                                    <ChildIcon
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        cActive ? "text-[#FFFDF9]" : "text-[var(--text-muted)]"
                                      }`}
                                      aria-hidden="true"
                                    />
                                    {(!collapsed || isMobile) && (
                                      <span className="truncate flex-1">{child.label}</span>
                                    )}
                                  </Link>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    }

                    const active = isRouteActive(location.pathname, item.to);
                    const count = item.badgeKey ? badgeCounts[item.badgeKey] : 0;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        title={`Open ${item.label}`}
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
          href={getStorefrontOrigin()}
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
                title="Open navigation menu"
                className="lg:hidden w-9 h-9 shrink-0 rounded-[var(--radius-md)] border border-[var(--border-subtle)] flex items-center justify-center cursor-pointer"
              >
                <Menu className="w-4 h-4" aria-hidden="true" />
              </button>

              {isDevRoute ? (
                <span className="hidden sm:inline-flex shrink-0">
                  <StatusBadge tone="brand">DEV GOVERNANCE</StatusBadge>
                </span>
              ) : (
                <span className="hidden sm:inline text-[12.5px] font-medium text-[var(--text-muted)]">
                  Alpha Operations Console
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* R1: Strictly read-only authenticated role pill (NO dropdown/switcher) */}
              <span
                data-testid="role-badge-readonly"
                title={`Signed in as ${roleLabel} (read-only session badge)`}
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

              <div ref={bellRef} className="relative hidden sm:block">
                <button
                  type="button"
                  data-testid="ops-notification-bell"
                  title="Open categorized notifications"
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
                    data-testid="ops-notifications-panel"
                    className="absolute right-0 mt-2 w-[380px] max-w-[92vw] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 space-y-2.5 z-50"
                    style={{ boxShadow: "var(--shadow-float)" }}
                  >
                    <div className="flex items-center justify-between px-1">
                      <div>
                        <span className="text-[13.5px] font-bold">Notifications</span>
                        <span className="ml-2 text-[11px] font-mono text-[var(--text-muted)]">
                          {unreadNotificationsCount} unread
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    </div>
                    <div
                      role="tablist"
                      aria-label="Notification categories"
                      className="flex flex-wrap gap-1 px-1"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={bellCategory === "all"}
                        onClick={() => setBellCategory("all")}
                        className={`h-6 px-2 rounded-full text-[10.5px] font-semibold cursor-pointer ${
                          bellCategory === "all"
                            ? "bg-[var(--brand-primary-aa)] text-[#FFFDF9]"
                            : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                        }`}
                      >
                        All ({unreadNotificationsCount})
                      </button>
                      {allowedBellCategories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          role="tab"
                          aria-selected={bellCategory === cat}
                          onClick={() => setBellCategory(cat)}
                          className={`h-6 px-2 rounded-full text-[10.5px] font-semibold cursor-pointer ${
                            bellCategory === cat
                              ? "bg-[var(--brand-primary-aa)] text-[#FFFDF9]"
                              : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                          }`}
                        >
                          {NOTIFICATION_CATEGORY_LABELS[cat]}
                          {(bellCountsByCategory[cat] ?? 0) > 0
                            ? ` (${bellCountsByCategory[cat]})`
                            : ""}
                        </button>
                      ))}
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)] max-h-[300px] overflow-y-auto">
                      {filteredBellNotifications.length === 0 ? (
                        <p className="py-5 text-center text-[12px] text-[var(--text-muted)]">
                          No notifications in this category.
                        </p>
                      ) : (
                        filteredBellNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              markNotificationRead(n.id);
                              setBellOpen(false);
                              navigate(n.href);
                            }}
                            className={`w-full text-left py-2.5 px-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] cursor-pointer ${
                              n.unread ? "bg-[var(--brand-soft)]/35" : ""
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                              <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-muted)] text-[var(--text-secondary)]">
                                {NOTIFICATION_CATEGORY_LABELS[n.category]}
                              </span>
                              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                                {formatDateWib(n.at, true)}
                              </span>
                            </div>
                            <p className="text-[12px] font-semibold text-[var(--text-primary)]">
                              {n.title}
                            </p>
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              {n.body}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <ThemeToggle compact />

              <div ref={accountRef} className="relative pl-2 border-l border-[var(--border-subtle)]">
                <button
                  type="button"
                  data-testid="ops-account-menu-btn"
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  title="Account menu"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-1.5 hover:bg-[var(--bg-muted)] cursor-pointer"
                >
                  <span
                    data-testid="ops-user-initials"
                    className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0"
                  >
                    {initials}
                  </span>
                  <span className="leading-tight hidden xl:block text-left">
                    <span className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {staffUser?.fullName ?? "Staff"}
                    </span>
                    <span className="block text-[11px] text-[var(--text-muted)]">{roleLabel}</span>
                  </span>
                  <span className="sr-only">Account menu</span>
                </button>
                {accountMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Staff account actions"
                    className="absolute right-0 mt-2 w-56 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 space-y-0.5 z-50"
                    style={{ boxShadow: "var(--shadow-float)" }}
                  >
                    <div className="px-3 py-2 border-b border-[var(--border-subtle)] mb-1">
                      <p className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate">
                        {staffUser?.fullName ?? "Staff"}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        @{staffUser?.username ?? staffUser?.email?.split("@")[0] ?? "staff"}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="ops-open-change-password-btn"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setChangePasswordOpen(true);
                      }}
                      className="w-full px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12.5px] font-medium flex items-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                      Change Password
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        signOut("manual");
                        navigate("/admin/login");
                      }}
                      className="w-full px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-bg)] text-[12.5px] font-medium text-[var(--status-danger-ink)] flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
            {children}
          </main>
        </div>
      </div>

      <ChangePasswordModal
        open={changePasswordOpen}
        onClose={() => setChangePasswordOpen(false)}
      />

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
