import {
  Bell,
  Heart,
  LogOut,
  Menu,
  Search,
  ShoppingBag,
  User,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@common/components/BrandMark";
import { PaymentCourierBadges } from "@common/components/Badges";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { buildProductPath, formatDateWib, formatIdr } from "@common/format";
import { getQuickSearchSuggestions } from "../data/catalogHelpers";
import { SEED_PRODUCTS } from "../data/mockData";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";
import { ChatDrawer } from "./ChatDrawer";

interface CustomerShellProps {
  children: ReactNode;
  chatOpen: boolean;
  onChatOpenChange: (open: boolean) => void;
  chatContextProduct?: string | null;
}

const NAV_LINKS = [
  { label: "Home", to: "/" },
  { label: "Catalog", to: "/catalog" },
  { label: "Men", to: "/catalog?gender=men" },
  { label: "Women", to: "/catalog?gender=women" },
  { label: "Unisex", to: "/catalog?gender=unisex" },
  { label: "Kids", to: "/catalog?gender=kids" },
];

export function CustomerShell({
  children,
  chatOpen,
  onChatOpenChange,
  chatContextProduct,
}: CustomerShellProps) {
  const {
    liveMode,
    authStatus,
    user,
    signOut,
    cartCount,
    wishlist,
    notifications,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
  } = useCustomer();
  const wishlistCount = wishlist.length;
  const location = useLocation();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const [bellOpen, setBellOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);

  const isHome = location.pathname === "/";
  const isSolidNav = !isHome || scrolled;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
    setBellOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (!searchRef.current?.contains(e.target as Node)) setSearchOpen(false);
      if (!bellRef.current?.contains(e.target as Node)) setBellOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
        setBellOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const [liveSuggestions, setLiveSuggestions] = useState<{
    products: Array<{
      id: string;
      name: string;
      brand: string;
      brandOrigin: "local" | "imported";
      gender: "men" | "women" | "unisex" | "kids";
      minPriceIdr: number;
      image: string | null;
      path: string;
    }>;
    brands: string[];
    shortcuts: Array<{ label: string; href: string }>;
  }>({ products: [], brands: [], shortcuts: [] });

  useEffect(() => {
    if (!liveMode) return;
    if (debouncedQuery.trim().length < 2) {
      setLiveSuggestions({ products: [], brands: [], shortcuts: [] });
      return;
    }
    let active = true;
    customerLiveApi
      .searchSuggest(debouncedQuery.trim())
      .then((res) => {
        if (!active) return;
        setLiveSuggestions({
          products: res.products,
          brands: res.brands,
          shortcuts: res.shortcuts.map((s) => ({
            label: `${s.origin === "local" ? "Local" : "Imported"} ${s.gender}`,
            href: s.href,
          })),
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, debouncedQuery]);

  const suggestionBundle = useMemo(() => {
    if (liveMode) {
      return liveSuggestions;
    }
    const mock = getQuickSearchSuggestions(SEED_PRODUCTS, debouncedQuery);
    return {
      products: mock.products.map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        brandOrigin: p.brandOrigin,
        gender: p.gender,
        minPriceIdr: p.variants[0]?.salePriceIdr ?? p.variants[0]?.priceIdr ?? 0,
        image: p.images[0] ?? null,
        path: buildProductPath(p.brandOrigin, p.seoSlug, p.publicIds.idA, p.publicIds.idB),
      })),
      brands: mock.brands,
      shortcuts: mock.shortcuts,
    };
  }, [liveMode, liveSuggestions, debouncedQuery]);
  const suggestions = suggestionBundle.products;
  const unreadCount = authStatus === "authenticated" ? unreadNotificationCount : 0;

  const submitSearch = (q: string) => {
    const trimmed = q.trim();
    navigate(trimmed ? `/catalog?q=${encodeURIComponent(trimmed)}` : "/catalog");
    setSearchOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Adaptive Frosted-to-Solid Floating Pill Navbar (DESIGN.md 7A) */}
      <header className="no-print fixed top-0 inset-x-0 z-40 px-4 pt-3 sm:pt-4 pointer-events-none">
        <div
          className={`pointer-events-auto mx-auto max-w-[1240px] h-[52px] sm:h-[60px] rounded-full px-3 sm:px-5 flex items-center justify-between gap-2 transition-colors duration-200 ${
            isSolidNav
              ? "bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
              : "bg-[var(--bg-canvas)]/82 backdrop-blur-md border border-[var(--border-strong)]/60"
          }`}
          style={{ boxShadow: isSolidNav ? "var(--shadow-float)" : "none" }}
        >
          <Link to="/" className="shrink-0 focus-visible:rounded-full">
            <span className="hidden sm:inline-flex">
              <BrandMark />
            </span>
            <span className="inline-flex sm:hidden">
              <BrandMark compact />
            </span>
          </Link>

          <nav
            aria-label="Primary categories"
            className="hidden lg:flex items-center gap-1"
          >
            {NAV_LINKS.map((link) => {
              const active =
                link.to === "/"
                  ? location.pathname === "/"
                  : location.pathname + location.search === link.to;
              return (
                <Link
                  key={link.label}
                  to={link.to}
                  className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[var(--bg-muted)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1 sm:gap-1.5">
            <div ref={searchRef} className="relative">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                data-testid="navbar-search-trigger"
                className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors cursor-pointer"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span className="sr-only xl:not-sr-only text-[12px] text-[var(--text-muted)]">
                  Search
                </span>
                <kbd
                  aria-hidden="true"
                  className="hidden xl:inline font-mono text-[10px] px-1 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]"
                >
                  ⌘K
                </kbd>
              </button>

              <AnimatePresence>
                {searchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-[310px] sm:w-[380px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 z-50"
                    style={{ boxShadow: "var(--shadow-modal)" }}
                  >
                    <input
                      autoFocus
                      type="search"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setActiveIdx(-1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setActiveIdx((i) => Math.min(i + 1, suggestions.length - 1));
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setActiveIdx((i) => Math.max(i - 1, -1));
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          const picked = suggestions[activeIdx];
                          if (picked) {
                            navigate(picked.path);
                            setSearchOpen(false);
                          } else {
                            submitSearch(searchQuery);
                          }
                        }
                      }}
                      placeholder="Search Compass, Nike, Ventela..."
                      className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    <div className="mt-2 max-h-[340px] overflow-y-auto space-y-2">
                      {(suggestionBundle.brands.length > 0 ||
                        suggestionBundle.shortcuts.length > 0) && (
                        <div className="flex flex-wrap gap-1.5 px-1 pb-1 border-b border-[var(--border-subtle)]">
                          {suggestionBundle.brands.map((brand) => (
                            <Link
                              key={brand}
                              to={`/catalog?brand=${encodeURIComponent(brand)}`}
                              className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                            >
                              Brand: {brand}
                            </Link>
                          ))}
                          {suggestionBundle.shortcuts.map((sc) => (
                            <Link
                              key={sc.href}
                              to={sc.href}
                              className="px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[11px] font-medium text-[var(--brand-link-aa)] hover:underline"
                            >
                              {sc.label}
                            </Link>
                          ))}
                        </div>
                      )}
                      <div className="divide-y divide-[var(--border-subtle)]">
                        {suggestions.length === 0 ? (
                          <p className="p-3 text-[13px] text-[var(--text-muted)]">
                            No shoes match &ldquo;{debouncedQuery}&rdquo;.
                          </p>
                        ) : (
                          suggestions.map((p, idx) => (
                            <Link
                              key={p.id}
                              to={p.path}
                              className={`flex items-center gap-3 p-2 rounded-[var(--radius-md)] transition-colors ${
                                idx === activeIdx
                                  ? "bg-[var(--bg-muted)]"
                                  : "hover:bg-[var(--bg-surface)]"
                              }`}
                            >
                              <img
                                src={p.image ?? "/images/shoes/compass-gazelle-low.svg"}
                                alt=""
                                className="w-10 h-10 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] object-contain p-1 shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                                  {p.name}
                                </p>
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  {p.brand} · {p.brandOrigin === "local" ? "Local" : "Imported"} · {p.gender}
                                </p>
                              </div>
                              <span className="font-mono-num text-[12px] font-semibold text-[var(--text-primary)] shrink-0">
                                {formatIdr(p.minPriceIdr)}
                              </span>
                            </Link>
                          ))
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Link
              to="/wishlist"
              className="hidden sm:inline-flex relative items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              <Heart className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">Wishlist</span>
              {wishlistCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10px] font-mono-num flex items-center justify-center">
                  {wishlistCount}
                </span>
              )}
            </Link>

            <div ref={bellRef} className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => setBellOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span
                    className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-[var(--brand-primary)]"
                    aria-hidden="true"
                  />
                )}
              </button>
              <AnimatePresence>
                {bellOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-[320px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 z-50"
                    style={{ boxShadow: "var(--shadow-modal)" }}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Notifications
                      </p>
                      {authStatus === "authenticated" && unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllNotificationsRead}
                          className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    {authStatus !== "authenticated" ? (
                      <div className="py-4 text-center space-y-2">
                        <p className="text-[12px] text-[var(--text-muted)]">
                          Sign in to view order, chat, and restock notifications.
                        </p>
                        <Link
                          to="/login"
                          className="inline-flex items-center h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold"
                        >
                          Sign In
                        </Link>
                      </div>
                    ) : (
                      <div className="divide-y divide-[var(--border-subtle)] max-h-[300px] overflow-y-auto">
                        {notifications.map((n) => (
                          <Link
                            key={n.id}
                            to={n.href}
                            onClick={() => markNotificationRead(n.id)}
                            className="block py-2.5 hover:bg-[var(--bg-surface)] -mx-1.5 px-1.5 rounded-[var(--radius-md)]"
                          >
                            <p className="text-[13px] font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                              {n.unread && (
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-primary)] shrink-0" />
                              )}
                              {n.title}
                            </p>
                            <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                              {n.body}
                            </p>
                            <p className="text-[11px] font-mono text-[var(--text-muted)] mt-1">
                              {formatDateWib(n.at, true)}
                            </p>
                          </Link>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Link
              to="/cart"
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              <ShoppingBag className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">Shopping bag</span>
              {cartCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10px] font-mono-num flex items-center justify-center">
                  {cartCount}
                </span>
              )}
            </Link>

            <span className="hidden sm:inline-flex">
              <ThemeToggle compact />
            </span>

            {authStatus === "authenticated" && user ? (
              <div className="hidden sm:inline-flex items-center gap-1">
                <Link
                  to="/settings/profile"
                  aria-label={`Account settings for ${user.fullName}`}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
                >
                  <User className="w-3.5 h-3.5 text-[var(--brand-primary)]" aria-hidden="true" />
                  <span className="max-w-[90px] truncate">{user.fullName.split(" ")[0]}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    signOut();
                    navigate("/");
                  }}
                  aria-label="Sign out"
                  data-testid="navbar-sign-out"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--status-danger-ink)] hover:bg-[var(--bg-muted)] transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                aria-label="Account & Sign In"
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
              >
                <User className="w-4 h-4" aria-hidden="true" />
                Sign In
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex lg:hidden items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer (390px) */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              key="mob-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45 lg:hidden"
            />
            <motion.aside
              key="mob-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile Navigation"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
              className="fixed inset-y-0 right-0 z-50 w-[85vw] max-w-[340px] bg-[var(--bg-elevated)] border-l border-[var(--border-strong)] p-5 flex flex-col gap-5 lg:hidden overflow-y-auto"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <BrandMark />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex flex-col gap-1">
                {NAV_LINKS.map((l) => (
                  <Link
                    key={l.label}
                    to={l.to}
                    className="h-11 px-3 rounded-[var(--radius-md)] flex items-center text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                  >
                    {l.label}
                  </Link>
                ))}
              </nav>
              <div className="border-t border-[var(--border-subtle)] pt-4 flex flex-col gap-1">
                <Link to="/wishlist" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Wishlist ({wishlistCount})
                </Link>
                <Link to="/orders" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  My Orders
                </Link>
                <Link to="/chat" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Live Chat Staff
                </Link>
                <Link to="/help" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Help & Support
                </Link>
                <Link to="/settings/profile" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Settings
                </Link>
                {authStatus === "authenticated" ? (
                  <button
                    type="button"
                    onClick={() => {
                      signOut();
                      setMobileMenuOpen(false);
                      navigate("/");
                    }}
                    className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--bg-surface)] cursor-pointer text-left"
                  >
                    Sign Out ({user?.fullName.split(" ")[0]})
                  </button>
                ) : (
                  <Link to="/login" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] font-semibold brand-link hover:bg-[var(--bg-surface)]">
                    Sign In / Register
                  </Link>
                )}
              </div>
              <div className="mt-auto border-t border-[var(--border-subtle)] pt-4 flex items-center justify-between">
                <span className="text-[13px] text-[var(--text-muted)]">Appearance</span>
                <ThemeToggle />
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1 pt-[76px] sm:pt-[92px] pb-16 sm:pb-0">{children}</main>

      {/* 4-Column Storefront Footer (DESIGN.md 10A) */}
      <footer className="no-print mt-16 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-3">
            <BrandMark />
            <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
              Single-merchant Indonesian D2C sneaker store offering local craft and imported classics. Dispatched nationwide from Jakarta in integer Rupiah.
            </p>
            <p className="text-[12px] font-mono text-[var(--text-muted)]">
              Support: 09:00–21:00 WIB daily
            </p>
          </div>

          <div>
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)] mb-3">
              Shop Categories
            </h2>
            <ul className="space-y-2 text-[13px] text-[var(--text-secondary)]">
              <li><Link to="/catalog?origin=local" className="hover:text-[var(--text-primary)]">Local Indonesian Brands</Link></li>
              <li><Link to="/catalog?origin=imported" className="hover:text-[var(--text-primary)]">Imported Global Brands</Link></li>
              <li><Link to="/catalog?gender=men" className="hover:text-[var(--text-primary)]">Men</Link></li>
              <li><Link to="/catalog?gender=women" className="hover:text-[var(--text-primary)]">Women</Link></li>
              <li><Link to="/catalog?gender=unisex" className="hover:text-[var(--text-primary)]">Unisex</Link></li>
              <li><Link to="/catalog?gender=kids" className="hover:text-[var(--text-primary)]">Kids</Link></li>
              <li><Link to="/catalog?onSaleOnly=true" className="brand-link font-medium">Flash Sales</Link></li>
            </ul>
          </div>

          <div>
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)] mb-3">
              Customer Care & Legal
            </h2>
            <ul className="space-y-2 text-[13px] text-[var(--text-secondary)]">
              <li><Link to="/help" className="hover:text-[var(--text-primary)]">Help & Support (/help)</Link></li>
              <li><Link to="/help?category=sizing" className="hover:text-[var(--text-primary)]">Size Guide (EU/US/UK/CM)</Link></li>
              <li><Link to="/help?category=returns_exchanges" className="hover:text-[var(--text-primary)]">7-Day Returns & Exchanges</Link></li>
              <li><Link to="/orders" className="hover:text-[var(--text-primary)]">Track My Order</Link></li>
              <li><Link to="/settings/privacy" className="hover:text-[var(--text-primary)]">Privacy Policy & Data Export</Link></li>
              <li><Link to="/register" className="hover:text-[var(--text-primary)]">Terms & Conditions (v1.0)</Link></li>
            </ul>
          </div>

          <div>
            <PaymentCourierBadges compact />
          </div>
        </div>
        <div className="border-t border-[var(--border-subtle)] py-4 px-4 sm:px-6">
          <div className="mx-auto max-w-[1320px] flex flex-col sm:flex-row items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span>© 2026 Alpha Universal Sneakers · Indonesia</span>
            <span className="font-mono">Sandbox Mode · Dates in Asia/Jakarta (DD Mon YYYY)</span>
          </div>
        </div>
      </footer>

      <ChatDrawer
        open={chatOpen}
        onOpenChange={onChatOpenChange}
        contextProductName={chatContextProduct}
      />
    </div>
  );
}
