import {
  ArrowRight,
  ArrowUp,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShoppingBag,
  Truck,
  User,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrandMark } from "@common/components/BrandMark";
import { buildProductPath, formatIdr } from "@common/format";
import { getQuickSearchSuggestions } from "../data/catalogHelpers";
import { SEED_PRODUCTS } from "../data/mockData";
import { useCustomer, type ChatProductContext } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";
import { ChatDrawer } from "./ChatDrawer";
import {
  STOREFRONT_FAQS,
  SupportFaqAccordion,
} from "./SupportFaqAccordion";

interface CustomerShellProps {
  children: ReactNode;
  chatOpen: boolean;
  onChatOpenChange: (open: boolean) => void;
  chatContextProduct?: ChatProductContext | null;
}

const NAV_LINKS = [
  { label: "Home", to: "/" },
  { label: "Catalog", to: "/catalog" },
  { label: "Men", to: "/catalog?gender=men" },
  { label: "Women", to: "/catalog?gender=women" },
  { label: "Unisex", to: "/catalog?gender=unisex" },
  { label: "Kids", to: "/catalog?gender=kids" },
];

const FOOTER_FAQS = STOREFRONT_FAQS.slice(0, 4);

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
  } = useCustomer();
  const wishlistCount = wishlist.length;
  const location = useLocation();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 16);
      setShowBackToTop(y > 400);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (!searchRef.current?.contains(e.target as Node)) setSearchOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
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

  const submitSearch = (q: string) => {
    const trimmed = q.trim();
    navigate(trimmed ? `/catalog?q=${encodeURIComponent(trimmed)}` : "/catalog");
    setSearchOpen(false);
  };

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip">
      {/* Sticky Centered Header Bar */}
      <header
        data-testid="sticky-navbar"
        className={`no-print sticky top-0 z-40 border-b transition-colors duration-200 ${
          scrolled
            ? "bg-[var(--bg-elevated)]/95 backdrop-blur-md border-[var(--border-strong)]"
            : "bg-[var(--bg-canvas)]/92 backdrop-blur-sm border-[var(--border-subtle)]"
        }`}
        style={{ boxShadow: scrolled ? "var(--shadow-float)" : "none" }}
      >
        <div className="mx-auto max-w-[1320px] h-[64px] sm:h-[72px] px-4 sm:px-6 flex items-center justify-between lg:grid lg:grid-cols-[1fr_auto_1fr] gap-3">
          <Link to="/" className="shrink-0 justify-self-start focus-visible:rounded-md">
            <span className="hidden sm:inline-flex">
              <BrandMark />
            </span>
            <span className="inline-flex sm:hidden">
              <BrandMark compact />
            </span>
          </Link>

          <nav
            aria-label="Primary categories"
            className="hidden lg:flex items-center justify-center gap-1"
          >
            {NAV_LINKS.map((link) => {
              const active =
                link.to === "/"
                  ? location.pathname === "/"
                  : location.pathname + location.search === link.to ||
                    (link.to === "/catalog" && location.pathname === "/catalog" && !location.search);
              return (
                <Link
                  key={link.label}
                  to={link.to}
                  className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[var(--bg-peach)] text-[var(--text-primary)] font-semibold"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center justify-end gap-1.5 sm:gap-2 justify-self-end">
            <div ref={searchRef} className="relative">
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                data-testid="navbar-search-trigger"
                className="inline-flex items-center justify-center sm:justify-start gap-2 h-9 w-9 sm:w-auto xl:w-[180px] sm:px-3.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <Search className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <span className="sr-only xl:not-sr-only text-[12.5px] text-[var(--text-muted)] truncate flex-1 text-left">
                  Search sneakers
                </span>
              </button>

              <AnimatePresence>
                {searchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-[300px] sm:w-[380px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 z-50"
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
                      placeholder="Search Air Force, Superstar, Vans..."
                      className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    <div className="mt-2 max-h-[340px] overflow-y-auto space-y-2">
                      {(suggestionBundle.brands.length > 0 ||
                        suggestionBundle.shortcuts.length > 0) && (
                        <div className="flex flex-wrap gap-1.5 px-1 pb-2 border-b border-[var(--border-subtle)]">
                          {suggestionBundle.brands.map((brand) => (
                            <Link
                              key={brand}
                              to={`/catalog?brand=${encodeURIComponent(brand)}`}
                              className="px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                            >
                              Brand: {brand}
                            </Link>
                          ))}
                          {suggestionBundle.shortcuts.map((sc) => (
                            <Link
                              key={sc.href}
                              to={sc.href}
                              className="px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[11px] font-medium text-[var(--brand-link-aa)] hover:underline"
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
                                src={p.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                                alt=""
                                className="w-10 h-10 rounded-[var(--radius-sm)] shoe-mat object-contain shoe-cutout-img p-1 shrink-0"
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
              to="/cart"
              data-testid="navbar-cart-link"
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-full text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
            >
              <ShoppingBag className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="sr-only">Shopping cart</span>
              {cartCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[10px] font-mono-num flex items-center justify-center">
                  {cartCount}
                </span>
              )}
            </Link>

            {authStatus === "authenticated" && user ? (
              <div className="hidden sm:inline-flex items-center gap-1">
                <Link
                  to="/settings/profile"
                  aria-label={`Account settings for ${user.fullName}`}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
                >
                  <User className="w-3.5 h-3.5 text-[var(--brand-primary)]" aria-hidden="true" />
                  <span className="max-w-[88px] truncate">{user.fullName.split(" ")[0]}</span>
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
                data-testid="navbar-account-link"
                className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
              >
                <User className="w-4 h-4" aria-hidden="true" />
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
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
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
                  My Orders &amp; Tracking
                </Link>
                <Link to="/chat" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Chat Admin
                </Link>
                <Link to="/support" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                  Support &amp; FAQ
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
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Crimson Trust Strip (#17 — 7-Day Easy Exchange) */}
      <section
        data-testid="footer-trust-strip"
        className="no-print mt-12 px-4 sm:px-6"
      >
        <div
          className="mx-auto max-w-[1320px] rounded-[var(--radius-lg)] px-5 sm:px-7 py-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[11px] sm:text-[12px] font-bold tracking-[0.06em] uppercase"
          style={{
            backgroundColor: "var(--trust-strip-bg)",
            color: "var(--trust-strip-ink)",
          }}
        >
          <span className="inline-flex items-center gap-2">
            <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
            Free Shipping Across Indonesia
          </span>
          <span className="hidden sm:inline opacity-60" aria-hidden="true">|</span>
          <span className="inline-flex items-center gap-2">
            <Zap className="w-4 h-4 shrink-0" aria-hidden="true" />
            Same-Day Delivery Jakarta
          </span>
          <span className="hidden sm:inline opacity-60" aria-hidden="true">|</span>
          <span className="inline-flex items-center gap-2">
            <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
            7-Day Easy Exchange
          </span>
        </div>
      </section>

      {/* 3-Column Storefront Footer */}
      <footer className="no-print mt-6 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)]">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-4 space-y-3">
            <BrandMark />
            <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed max-w-xs">
              Curated Indonesian craft and authentic imported sneakers, shipped nationwide from Jakarta in integer Rupiah.
            </p>
          </div>

          <div className="lg:col-span-3">
            <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)] mb-3.5">
              Shop
            </h2>
            <ul className="space-y-2 text-[13px] text-[var(--text-secondary)]">
              <li><Link to="/catalog?onSaleOnly=true" className="brand-link font-medium hover:underline">New Drops &amp; Flash Sale</Link></li>
              <li><Link to="/catalog?gender=men" className="hover:text-[var(--text-primary)]">Men</Link></li>
              <li><Link to="/catalog?gender=women" className="hover:text-[var(--text-primary)]">Women</Link></li>
              <li><Link to="/catalog?gender=unisex" className="hover:text-[var(--text-primary)]">Unisex</Link></li>
              <li><Link to="/catalog?gender=kids" className="hover:text-[var(--text-primary)]">Kids</Link></li>
              <li><Link to="/catalog?origin=local" className="hover:text-[var(--text-primary)]">Local Brands</Link></li>
            </ul>
          </div>

          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                Support
              </h2>
              <Link
                to="/support"
                className="inline-flex items-center gap-1 text-[12px] font-semibold brand-link hover:underline"
              >
                All FAQs
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </Link>
            </div>
            <SupportFaqAccordion items={FOOTER_FAQS} compact />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[12px] text-[var(--text-secondary)]">
              <Link to="/orders" className="hover:text-[var(--text-primary)] hover:underline">Order Tracking</Link>
              <Link to="/help" className="hover:text-[var(--text-primary)] hover:underline">Submit Inquiry</Link>
              <Link to="/settings/privacy" className="hover:text-[var(--text-primary)] hover:underline">Privacy &amp; Data Export</Link>
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] py-4 px-4 sm:px-6">
          <p className="mx-auto max-w-[1320px] text-[12px] text-[var(--text-muted)] text-center">
            © 2026 Alpha Universal Sneakers
          </p>
        </div>
      </footer>

      {/* Back to Top Button (fades in after ~400px, positioned cleanly above Chat launcher) */}
      <button
        type="button"
        onClick={scrollToTop}
        aria-label="Back to top"
        data-testid="back-to-top-button"
        tabIndex={showBackToTop ? 0 : -1}
        className={`no-print fixed bottom-[72px] right-5 z-40 inline-flex items-center justify-center w-10 h-10 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-[opacity,transform] duration-200 cursor-pointer ${
          showBackToTop
            ? "opacity-100 translate-y-0 pointer-events-auto"
            : "opacity-0 translate-y-2 pointer-events-none"
        }`}
        style={{ boxShadow: "var(--shadow-float)" }}
      >
        <ArrowUp className="w-4 h-4" aria-hidden="true" />
      </button>

      <ChatDrawer
        open={chatOpen}
        onOpenChange={onChatOpenChange}
        contextProduct={chatContextProduct}
      />
    </div>
  );
}
