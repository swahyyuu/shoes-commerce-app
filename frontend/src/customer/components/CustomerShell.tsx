import {
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Clock,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShoppingBag,
  TrendingUp,
  Truck,
  User,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ACTIVITY_CATEGORIES } from "@aus/shared/contracts/common";
import { buildProductPath, formatIdr } from "@common/format";
import { getQuickSearchSuggestions } from "../data/catalogHelpers";
import { SEED_PRODUCTS } from "../data/mockData";
import {
  addRecentSearch,
  clearRecentSearches,
  readRecentSearches,
  removeRecentSearch,
} from "../data/recentSearches";
import { useCustomer, type ChatProductContext } from "../context/CustomerContext";
import { customerLiveApi } from "../services/liveClient";
import { AusLogo } from "./AusLogo";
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

const FIT_GROUPS = [
  { key: "men", label: "Men" },
  { key: "women", label: "Women" },
  { key: "unisex", label: "Unisex" },
  { key: "kids", label: "Kids" },
] as const;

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
    products: ctxProducts,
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
  const [mobileCatalogOpen, setMobileCatalogOpen] = useState(true);
  const [mobileFitOpen, setMobileFitOpen] = useState<string | null>("men");

  const [megaOpen, setMegaOpen] = useState(false);
  const megaRef = useRef<HTMLDivElement>(null);
  const megaTriggerRef = useRef<HTMLButtonElement>(null);
  const megaCloseTimerRef = useRef<number | null>(null);
  const megaHoverOpenedAtRef = useRef<number>(0);

  const [searchSurface, setSearchSurface] = useState<"desktop" | "mobile" | null>(null);
  const searchOpen = searchSurface !== null;
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(-1);
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    readRecentSearches()
  );
  const searchRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);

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
    setSearchSurface(null);
    setMegaOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !searchRef.current?.contains(target) &&
        !mobileSearchRef.current?.contains(target)
      ) {
        setSearchSurface(null);
      }
      if (!megaRef.current?.contains(target)) {
        setMegaOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchSurface(null);
        setMobileMenuOpen(false);
        if (megaOpen) {
          setMegaOpen(false);
          megaTriggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [megaOpen]);

  useEffect(() => {
    return () => {
      if (megaCloseTimerRef.current !== null) {
        window.clearTimeout(megaCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setDebouncedQuery(searchQuery);
      return;
    }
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

  const catalogPool = liveMode
    ? ctxProducts
    : ctxProducts.length > 0
      ? ctxProducts
      : SEED_PRODUCTS;

  const trendingTerms = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ label: string; query: string }> = [];
    const active = catalogPool.filter((p) => !p.archivedAt);
    const ranked = [...active].sort((a, b) => b.ratingAvg - a.ratingAvg);
    for (const p of ranked) {
      const key = p.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ label: p.name, query: p.name });
      }
      if (out.length >= 4) break;
    }
    for (const cat of ACTIVITY_CATEGORIES.slice(0, 3)) {
      const key = cat.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ label: cat.label, query: cat.label.split("&")[0]!.trim() });
      }
    }
    return out;
  }, [catalogPool]);

  const isQueryEmpty = searchQuery.trim().length < 2;

  const suggestionBundle = useMemo(() => {
    if (liveMode) {
      return liveSuggestions;
    }
    const mock = getQuickSearchSuggestions(catalogPool, debouncedQuery);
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
  }, [liveMode, liveSuggestions, catalogPool, debouncedQuery]);

  const suggestions = suggestionBundle.products;

  const zeroInputItems = useMemo(
    () => [
      ...recentSearches.map((term) => ({ kind: "recent" as const, label: term, query: term })),
      ...trendingTerms.map((t) => ({ kind: "trending" as const, label: t.label, query: t.query })),
    ],
    [recentSearches, trendingTerms]
  );

  const submitSearch = (q: string) => {
    const trimmed = q.trim();
    if (trimmed) {
      setRecentSearches(addRecentSearch(trimmed));
    }
    setSearchQuery(trimmed);
    setActiveIdx(-1);
    setSearchSurface(null);
    navigate(trimmed ? `/catalog?q=${encodeURIComponent(trimmed)}` : "/catalog");
  };

  const handleRemoveRecent = (term: string) => {
    setRecentSearches(removeRecentSearch(term));
  };

  const handleClearRecent = () => {
    setRecentSearches(clearRecentSearches());
  };

  const openMegaWithHover = () => {
    if (megaCloseTimerRef.current !== null) {
      window.clearTimeout(megaCloseTimerRef.current);
      megaCloseTimerRef.current = null;
    }
    if (!megaOpen) {
      megaHoverOpenedAtRef.current = Date.now();
    }
    setMegaOpen(true);
    setSearchSurface(null);
  };

  const scheduleMegaClose = () => {
    if (megaCloseTimerRef.current !== null) {
      window.clearTimeout(megaCloseTimerRef.current);
    }
    megaCloseTimerRef.current = window.setTimeout(() => {
      setMegaOpen(false);
    }, 120);
  };

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  const renderSearchDropdown = () => (
    <motion.div
      role="region"
      aria-label="Search suggestions"
      data-testid="search-dropdown"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6 }}
      transition={{ duration: 0.14 }}
      className="absolute left-0 right-0 mt-2 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 z-50 max-h-[420px] overflow-y-auto"
      style={{ boxShadow: "var(--shadow-modal)" }}
    >
      {isQueryEmpty ? (
        <div className="space-y-4">
          {recentSearches.length > 0 && (
            <div data-testid="recent-searches-section" className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  Recent Searches
                </span>
                <button
                  type="button"
                  onClick={handleClearRecent}
                  data-testid="clear-recent-searches"
                  className="text-[11px] font-semibold brand-link hover:underline cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <ul className="space-y-1">
                {recentSearches.map((term, idx) => (
                  <li
                    key={term}
                    className={`flex items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 transition-colors ${
                      idx === activeIdx
                        ? "bg-[var(--bg-muted)]"
                        : "hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => submitSearch(term)}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left text-[13px] text-[var(--text-primary)] cursor-pointer truncate"
                    >
                      <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                      <span className="truncate">{term}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveRecent(term)}
                      aria-label={`Remove ${term} from recent searches`}
                      data-testid={`remove-recent-${idx}`}
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-canvas)] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div data-testid="trending-searches-section" className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
              Trending Searches
            </span>
            <div className="flex flex-wrap gap-1.5 px-1">
              {trendingTerms.map((item, tIdx) => {
                const combinedIdx = recentSearches.length + tIdx;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => submitSearch(item.query)}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[12px] font-medium transition-colors cursor-pointer ${
                      combinedIdx === activeIdx
                        ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-peach)]"
                    }`}
                  >
                    <TrendingUp className="w-3 h-3 text-[var(--brand-primary)]" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {(suggestionBundle.brands.length > 0 ||
            suggestionBundle.shortcuts.length > 0) && (
            <div className="flex flex-wrap gap-1.5 px-1 pb-2 border-b border-[var(--border-subtle)]">
              {suggestionBundle.brands.map((brand) => (
                <Link
                  key={brand}
                  to={`/catalog?brand=${encodeURIComponent(brand)}`}
                  onClick={() => setRecentSearches(addRecentSearch(brand))}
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
                  onClick={() => setRecentSearches(addRecentSearch(searchQuery.trim() || p.name))}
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
      )}
    </motion.div>
  );

  const handleSearchKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    surface: "desktop" | "mobile"
  ) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSearchSurface(surface);
      const max = isQueryEmpty ? zeroInputItems.length - 1 : suggestions.length - 1;
      setActiveIdx((i) => Math.min(i + 1, max));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (isQueryEmpty) {
        const picked = zeroInputItems[activeIdx];
        submitSearch(picked ? picked.query : searchQuery);
      } else {
        const picked = suggestions[activeIdx];
        if (picked) {
          if (searchQuery.trim()) setRecentSearches(addRecentSearch(searchQuery.trim()));
          navigate(picked.path);
          setSearchSurface(null);
        } else {
          submitSearch(searchQuery);
        }
      }
    } else if (e.key === "Escape") {
      setSearchSurface(null);
      (e.currentTarget as HTMLInputElement).blur();
    }
  };

  const isCatalogActive =
    location.pathname === "/catalog" || location.pathname === "/search";

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip">
      {/* Sticky Header Bar with AUS Logo, Catalog Mega Menu, Wide Search & Auth-Gated Cart */}
      <header
        data-testid="sticky-navbar"
        className={`no-print sticky top-0 z-40 border-b transition-colors duration-200 ${
          scrolled
            ? "bg-[var(--bg-elevated)]/96 backdrop-blur-md border-[var(--border-strong)]"
            : "bg-[var(--bg-canvas)]/94 backdrop-blur-sm border-[var(--border-subtle)]"
        }`}
        style={{ boxShadow: scrolled ? "var(--shadow-float)" : "none" }}
      >
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
          {/* Primary Row */}
          <div className="h-[62px] sm:h-[72px] flex items-center gap-3 lg:gap-5">
            <Link
              to="/"
              aria-label="Alpha Universal Sneakers home"
              className="shrink-0 inline-flex items-center focus-visible:rounded-md"
            >
              <AusLogo size="header" />
            </Link>

            {/* Desktop Catalog Mega-Menu Trigger (No standalone Home link) */}
            <div
              ref={megaRef}
              className="hidden lg:flex items-center shrink-0 relative"
              onMouseEnter={openMegaWithHover}
              onMouseLeave={scheduleMegaClose}
            >
              <button
                ref={megaTriggerRef}
                type="button"
                aria-expanded={megaOpen}
                aria-controls="catalog-mega-menu-panel"
                aria-haspopup="menu"
                data-testid="navbar-catalog-trigger"
                onClick={() => {
                  // Avoid immediate hover->click double-toggle closing the menu the user just clicked
                  if (megaOpen && Date.now() - megaHoverOpenedAtRef.current < 350) {
                    megaHoverOpenedAtRef.current = 0;
                    return;
                  }
                  setMegaOpen((prev) => !prev);
                  setSearchSurface(null);
                }}
                className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-full text-[13.5px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  megaOpen || isCatalogActive
                    ? "bg-[var(--bg-peach)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                }`}
              >
                <span>Catalog</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ${megaOpen ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence>
                {megaOpen && (
                  <motion.div
                    id="catalog-mega-menu-panel"
                    role="region"
                    aria-label="Catalog mega menu"
                    data-testid="catalog-mega-menu"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute left-0 top-full pt-2 w-[780px] max-w-[calc(100vw-48px)] z-50"
                  >
                    <div
                      className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-5"
                      style={{ boxShadow: "var(--shadow-modal)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2">
                          <Link
                            to="/catalog"
                            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold transition-colors"
                          >
                            Browse All Sneakers
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </Link>
                          <Link
                            to="/catalog?onSaleOnly=true"
                            className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[12px] font-semibold text-[var(--text-primary)]"
                          >
                            Flash Sale
                          </Link>
                          <Link
                            to="/catalog?origin=local"
                            className="inline-flex items-center h-8 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-[12px] font-semibold text-[var(--text-primary)]"
                          >
                            Local Brands
                          </Link>
                        </div>
                        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          Shop by Fit &amp; Activity
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-5">
                        {FIT_GROUPS.map((fit) => (
                          <div key={fit.key} className="space-y-2.5 min-w-0">
                            <Link
                              to={`/catalog?fit=${fit.key}`}
                              className="inline-flex items-center gap-1 font-display text-[14px] font-bold text-[var(--text-primary)] hover:text-[var(--brand-link-aa)] transition-colors"
                            >
                              {fit.label}
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                            </Link>
                            <ul className="space-y-1.5">
                              {ACTIVITY_CATEGORIES.map((cat) => (
                                <li key={`${fit.key}-${cat.value}`}>
                                  <Link
                                    to={`/catalog?fit=${fit.key}&category=${cat.value}`}
                                    className="block text-[12.5px] leading-snug text-[var(--text-secondary)] hover:text-[var(--brand-link-aa)] transition-colors"
                                  >
                                    {cat.label}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Desktop Persistent Wide Search Bar (Zero K shortcut badge) */}
            <div ref={searchRef} className="hidden md:block flex-1 min-w-0 relative">
              <form
                role="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitSearch(searchQuery);
                }}
                className="relative flex items-center"
              >
                <Search
                  className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => {
                    setSearchSurface("desktop");
                    setMegaOpen(false);
                    setRecentSearches(readRecentSearches());
                  }}
                  onClick={() => {
                    setSearchSurface("desktop");
                    setMegaOpen(false);
                  }}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchSurface("desktop");
                    setActiveIdx(-1);
                  }}
                  onKeyDown={(e) => handleSearchKeyDown(e, "desktop")}
                  data-testid="navbar-search-trigger"
                  aria-label="Search sneakers"
                  placeholder="Search sneakers, brands, or styles..."
                  className="w-full h-10 pl-10 pr-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand-primary-aa)] transition-colors"
                />
              </form>
              <AnimatePresence>{searchSurface === "desktop" && searchOpen && renderSearchDropdown()}</AnimatePresence>
            </div>

            {/* Right Controls */}
            <div className="flex items-center justify-end gap-1.5 sm:gap-2 ml-auto md:ml-0 shrink-0">
              {/* Visitor Cart Gate (#4, 4A): render ONLY when authenticated */}
              {authStatus === "authenticated" && (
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
              )}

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

          {/* Mobile Full-Width Persistent Search Row (0px horizontal overflow on 390px) */}
          <div ref={mobileSearchRef} className="md:hidden pb-2.5 relative">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                submitSearch(searchQuery);
              }}
              className="relative flex items-center"
            >
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => {
                  setSearchSurface("mobile");
                  setRecentSearches(readRecentSearches());
                }}
                onClick={() => setSearchSurface("mobile")}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchSurface("mobile");
                  setActiveIdx(-1);
                }}
                onKeyDown={(e) => handleSearchKeyDown(e, "mobile")}
                aria-label="Search sneakers mobile"
                placeholder="Search sneakers, brands, or styles..."
                className="w-full h-9 pl-10 pr-3 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </form>
            <AnimatePresence>{searchSurface === "mobile" && searchOpen && renderSearchDropdown()}</AnimatePresence>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer with Nested Collapsible Catalog (390px) */}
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
              className="fixed inset-y-0 right-0 z-50 w-[86vw] max-w-[340px] bg-[var(--bg-elevated)] border-l border-[var(--border-strong)] p-5 flex flex-col gap-4 lg:hidden overflow-y-auto"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <Link to="/" aria-label="Alpha Universal Sneakers home" onClick={() => setMobileMenuOpen(false)}>
                  <AusLogo size="header" />
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="w-9 h-9 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav aria-label="Mobile categories" className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => setMobileCatalogOpen((v) => !v)}
                  aria-expanded={mobileCatalogOpen}
                  data-testid="mobile-catalog-accordion"
                  className="h-11 px-3 rounded-[var(--radius-md)] flex items-center justify-between text-[15px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <span>Catalog</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${mobileCatalogOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>

                {mobileCatalogOpen && (
                  <div className="pl-3 space-y-1 border-l border-[var(--border-subtle)] ml-3">
                    <Link
                      to="/catalog"
                      className="h-9 px-3 rounded-[var(--radius-md)] flex items-center text-[13.5px] font-semibold brand-link hover:bg-[var(--bg-surface)]"
                    >
                      All Sneakers
                    </Link>
                    {FIT_GROUPS.map((fit) => {
                      const isExpanded = mobileFitOpen === fit.key;
                      return (
                        <div key={fit.key} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => setMobileFitOpen(isExpanded ? null : fit.key)}
                            aria-expanded={isExpanded}
                            className="w-full h-9 px-3 rounded-[var(--radius-md)] flex items-center justify-between text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                          >
                            <span>{fit.label}</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform ${isExpanded ? "rotate-180" : ""}`}
                              aria-hidden="true"
                            />
                          </button>
                          {isExpanded && (
                            <ul className="pl-3 space-y-0.5 pb-1">
                              <li>
                                <Link
                                  to={`/catalog?fit=${fit.key}`}
                                  className="block py-1.5 px-2.5 rounded-[var(--radius-sm)] text-[12.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                                >
                                  All {fit.label}
                                </Link>
                              </li>
                              {ACTIVITY_CATEGORIES.map((cat) => (
                                <li key={`${fit.key}-mob-${cat.value}`}>
                                  <Link
                                    to={`/catalog?fit=${fit.key}&category=${cat.value}`}
                                    className="block py-1.5 px-2.5 rounded-[var(--radius-sm)] text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                                  >
                                    {cat.label}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </nav>

              <div className="border-t border-[var(--border-subtle)] pt-4 flex flex-col gap-1">
                {authStatus === "authenticated" && (
                  <Link to="/cart" className="h-10 px-3 rounded-[var(--radius-md)] flex items-center justify-between text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]">
                    <span>Shopping Cart</span>
                    <span className="font-mono-num text-[12px] font-semibold">{cartCount}</span>
                  </Link>
                )}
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
            <Link to="/" aria-label="Alpha Universal Sneakers home" className="inline-flex">
              <AusLogo size="footer" />
            </Link>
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
              <li><Link to="/catalog?fit=men" className="hover:text-[var(--text-primary)]">Men</Link></li>
              <li><Link to="/catalog?fit=women" className="hover:text-[var(--text-primary)]">Women</Link></li>
              <li><Link to="/catalog?fit=unisex" className="hover:text-[var(--text-primary)]">Unisex</Link></li>
              <li><Link to="/catalog?fit=kids" className="hover:text-[var(--text-primary)]">Kids</Link></li>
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
              <Link to="/settings/privacy" className="hover:text-[var(--text-primary)] hover:underline">Settings &amp; Privacy</Link>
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
