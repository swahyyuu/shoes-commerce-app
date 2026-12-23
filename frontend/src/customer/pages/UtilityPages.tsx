import { ChevronDown, Laptop, MapPin, Monitor, Pencil, Plus, Search, Send, Smartphone, Tablet, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  INDONESIA_CITY_PRESETS,
  INDONESIAN_PROVINCES,
  validateIndonesiaAddress,
} from "../data/catalogHelpers";
import { HELP_FAQS, SEED_PRODUCTS } from "../data/mockData";
import { ProductCard } from "../components/ProductCard";
import { AddToCartPopup, type AddToCartPopupItem } from "../components/AddToCartPopup";
import { ProfileDashboardLayout, type ProfileTabKey } from "../components/ProfileDashboardLayout";
import { STOREFRONT_FAQS, SupportFaqAccordion } from "../components/SupportFaqAccordion";
import { useCustomer } from "../context/CustomerContext";
import { createSupportTicketMock } from "../services/customerApi";
import { customerLiveApi } from "../services/liveClient";

function resolveDeviceMeta(deviceLabel: string): {
  kind: "mobile" | "tablet" | "desktop" | "generic";
  label: string;
} {
  const lower = deviceLabel.toLowerCase();
  if (/ipad|tablet|tab\b|kindle|playbook/.test(lower)) {
    return { kind: "tablet", label: "Tablet" };
  }
  if (/iphone|android|mobile|pixel|samsung|phone|ios\b/.test(lower)) {
    return { kind: "mobile", label: "Mobile" };
  }
  if (/windows|macintosh|macos|mac os|linux|chromeos|cros|desktop|laptop|safari on mac|chrome on|firefox on|edge on/.test(lower)) {
    return { kind: "desktop", label: "Desktop" };
  }
  return { kind: "generic", label: "Device" };
}

function DeviceKindIcon({ kind }: { kind: "mobile" | "tablet" | "desktop" | "generic" }) {
  const cls = "w-4 h-4 shrink-0 text-[var(--brand-link-aa)]";
  if (kind === "mobile") return <Smartphone className={cls} aria-hidden="true" />;
  if (kind === "tablet") return <Tablet className={cls} aria-hidden="true" />;
  if (kind === "desktop") return <Laptop className={cls} aria-hidden="true" />;
  return <Monitor className={cls} aria-hidden="true" />;
}

const LeafletAddressMap = lazy(() =>
  import("../components/LeafletAddressMap").then((m) => ({
    default: m.LeafletAddressMap,
  }))
);

export function WishlistPage({
  wishlist,
  onToggleWishlist,
}: {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}) {
  const { liveMode, products, stockAlerts, toggleStockAlert, addToCart } = useCustomer();
  const [stateMode] = useUiStateMode("populated");
  const [cartPopup, setCartPopup] = useState<AddToCartPopupItem | null>(null);
  const lastAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sourceProducts = liveMode ? products : SEED_PRODUCTS;
  const saved = sourceProducts.filter((p) => wishlist.includes(p.id));

  const alertItems = sourceProducts.flatMap((p) =>
    p.variants
      .filter((v) => stockAlerts.includes(v.id))
      .map((v) => ({ product: p, variant: v }))
  );

  return (
    <ProfileDashboardLayout activeTab="wishlist">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold">My Wish List</h1>
        </div>
        {stateMode === "empty" || saved.length === 0 ? (
          <SneakerEmptyState
            title="No saved shoes yet"
            description="Tap the heart icon on any sneaker to save it here or set back-in-stock alerts."
            action={
              <Link
                to="/catalog"
                className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
              >
                Browse Catalog
              </Link>
            }
          />
        ) : (
          <section aria-labelledby="wishlist-grid-heading" className="space-y-4">
            <h2 id="wishlist-grid-heading" className="sr-only">Saved Sneakers</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 sm:gap-5">
              {saved.map((p) => {
                const firstInStock = p.variants.find((v) => v.stockAvailable > 0);
                return (
                  <div key={p.id} className="space-y-2">
                    <ProductCard
                      product={p}
                      wishlisted
                      onToggleWishlist={onToggleWishlist}
                    />
                    {firstInStock && (
                      <button
                        type="button"
                        onClick={(e) => {
                          lastAddTriggerRef.current = e.currentTarget;
                          addToCart(p.id, firstInStock.id);
                          setCartPopup({
                            title: p.name,
                            image: p.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
                            sizeEu: firstInStock.sizeEu,
                            priceIdr: firstInStock.salePriceIdr ?? firstInStock.priceIdr,
                            qty: 1,
                          });
                        }}
                        aria-label={`Add to cart: ${p.name} EU ${firstInStock.sizeEu}`}
                        className="w-full h-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold cursor-pointer"
                      >
                        Add to cart
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <AddToCartPopup
          item={cartPopup}
          onClose={() => setCartPopup(null)}
          returnFocusTo={lastAddTriggerRef.current}
        />

        {alertItems.length > 0 && (
          <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[18px] font-bold">Back-in-Stock Size Alerts</h2>
            <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
              {alertItems.map(({ product, variant }) => (
                <div key={variant.id} className="py-2.5 flex items-center justify-between gap-2">
                  <span>
                    <strong>{product.name}</strong> · EU {variant.sizeEu} ({variant.colorway})
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleStockAlert(variant.id)}
                    className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                  >
                    Remove Alert
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </ProfileDashboardLayout>
  );
}

export function HelpPage() {
  const { liveMode, authStatus, supportTickets, addSupportTicket } = useCustomer();
  const [params, setParams] = useSearchParams();
  const category = params.get("category") ?? "all";
  const q = params.get("q") ?? "";
  const [liveFaqs, setLiveFaqs] = useState<Array<{ id: string; category: string; question: string; answer: string }>>([]);
  const [openFaq, setOpenFaq] = useState<string | null>(liveMode ? null : HELP_FAQS[0]!.id);
  const [ticketCategory, setTicketCategory] = useState("orders_shipping");
  const [ticketOrderCode, setTicketOrderCode] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [ticketSuccess, setTicketSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .getFaqs({ category, q })
      .then((res) => {
        if (!active) return;
        setLiveFaqs(res.faqs);
        setOpenFaq((prev) => prev ?? res.faqs[0]?.id ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, category, q]);

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(params);
    if (!val || (key === "category" && val === "all")) next.delete(key);
    else next.set(key, val);
    setParams(next, { replace: true });
  };

  const visibleFaqs = liveMode
    ? liveFaqs
    : HELP_FAQS.filter((f) => {
        if (category !== "all" && f.category !== category) return false;
        if (
          q.trim() &&
          !f.question.toLowerCase().includes(q.toLowerCase()) &&
          !f.answer.toLowerCase().includes(q.toLowerCase())
        ) {
          return false;
        }
        return true;
      });

  const onSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode) {
      try {
        const res = await customerLiveApi.createTicket({
          category: ticketCategory,
          orderLookupCode: ticketOrderCode.trim() || undefined,
          subject: ticketSubject.trim(),
          message: ticketMessage.trim(),
        });
        addSupportTicket({
          id: res.id,
          lookupCode: res.ticketCode,
          category: res.category,
          orderLookupCode: res.orderLookupCode ?? undefined,
          subject: res.subject,
          message: res.message,
          status: "open",
          createdAt: res.createdAt,
        });
        setTicketError(null);
        setTicketSuccess(res.ticketCode);
        setTicketSubject("");
        setTicketMessage("");
        setTicketOrderCode("");
      } catch (err) {
        setTicketError(err instanceof Error ? err.message : "Failed to submit ticket.");
      }
      return;
    }
    const res = createSupportTicketMock({
      category: ticketCategory,
      orderLookupCode: ticketOrderCode,
      subject: ticketSubject,
      message: ticketMessage,
    });
    if (!res.ok) {
      setTicketError(res.error);
      return;
    }
    addSupportTicket(res.ticket);
    setTicketError(null);
    setTicketSuccess(res.ticket.lookupCode);
    setTicketSubject("");
    setTicketMessage("");
    setTicketOrderCode("");
  };

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      <div>
        <h1 className="text-[28px] sm:text-[32px] font-bold">Help &amp; Support</h1>
        <p className="text-[14px] text-[var(--text-secondary)] mt-1">
          Answers on sizing, Indonesian couriers, online payments, 7-day exchanges, and security.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Search FAQ"
          value={q}
          onChange={(e) => updateParam("q", e.target.value)}
          placeholder="Search FAQ..."
          className="flex-1 min-w-[200px] h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        />
        <select
          value={category}
          onChange={(e) => updateParam("category", e.target.value)}
          aria-label="Filter FAQ category"
          className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        >
          <option value="all">All Categories</option>
          <option value="sizing">Sizing</option>
          <option value="orders_shipping">Orders &amp; Shipping</option>
          <option value="payments_coupons">Payments &amp; Coupons</option>
          <option value="returns_exchanges">Returns &amp; Exchanges</option>
          <option value="account_security">Account Security</option>
        </select>
      </div>

      <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)]">
        {visibleFaqs.length === 0 ? (
          <div className="p-6 text-center text-[14px] text-[var(--text-muted)]">
            No FAQ articles match your search.
          </div>
        ) : (
          visibleFaqs.map((faq) => {
            const expanded = openFaq === faq.id;
            return (
              <div key={faq.id}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(expanded ? null : faq.id)}
                  aria-expanded={expanded}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left font-semibold text-[14px] hover:bg-[var(--bg-surface)] cursor-pointer"
                >
                  <span>{faq.question}</span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                {expanded && (
                  <p className="px-5 pb-4 text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {faq.answer}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>

      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-4">
        <h2 className="text-[18px] font-bold">Submit a Support Inquiry</h2>
        {authStatus !== "authenticated" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--text-secondary)]">
            <p>Sign in with your Customer account to submit and track support tickets.</p>
            <Link
              to="/login?next=%2Fhelp"
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center"
            >
              Sign In to Submit
            </Link>
          </div>
        ) : (
          <>
            {ticketSuccess && (
              <StatusBadge tone="success">
                Ticket {ticketSuccess} submitted · {formatDateWib(new Date(), true)}
              </StatusBadge>
            )}
            {ticketError && <ValidationSummary errors={[ticketError]} />}
            <form onSubmit={onSubmitTicket} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  aria-label="Ticket category"
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value)}
                  className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                >
                  <option value="orders_shipping">Orders &amp; Shipping</option>
                  <option value="sizing">Sizing</option>
                  <option value="returns_exchanges">Returns &amp; Exchanges</option>
                  <option value="payments_coupons">Payments &amp; Coupons</option>
                  <option value="account_security">Account Security</option>
                </select>
                <input
                  aria-label="Optional order lookup code"
                  value={ticketOrderCode}
                  onChange={(e) => setTicketOrderCode(e.target.value.toUpperCase())}
                  placeholder="Optional Order Code (e.g., AUS-8K4P2M)"
                  className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                />
              </div>
              <input
                aria-label="Support ticket subject"
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Subject (e.g., Question about size exchange AUS-8K4P2M)"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
              />
              <textarea
                aria-label="Support ticket description"
                rows={3}
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                placeholder="Describe how our team can help (min 15 chars)..."
                className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
              />
              <button
                type="submit"
                className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Submit Support Ticket
              </button>
            </form>

            {supportTickets.length > 0 && (
              <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2">
                <h3 className="text-[14px] font-semibold">Recent Support Tickets</h3>
                <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
                  {supportTickets.map((t) => (
                    <div key={t.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold">
                          <span className="font-mono-num">{t.lookupCode}</span> · {t.subject}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--text-muted)]">
                          {formatDateWib(t.createdAt)}
                        </p>
                      </div>
                      <StatusBadge tone={t.status === "answered" ? "success" : "info"}>
                        {t.status}
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function ChatPage() {
  const {
    activeAdminCount,
    chatThreads,
    activeChatThreadId,
    selectChatThread,
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
  } = useCustomer();
  const [productQuery, setProductQuery] = useState("");

  const needle = productQuery.trim().toLowerCase();
  const filteredThreads = needle
    ? chatThreads.filter((t) => (t.productName ?? "").toLowerCase().includes(needle))
    : chatThreads;

  const activeThread =
    filteredThreads.find((t) => t.id === activeChatThreadId) ??
    filteredThreads[0] ??
    null;

  useEffect(() => {
    if (activeThread && activeThread.id !== activeChatThreadId) {
      selectChatThread(activeThread.id);
    }
  }, [activeThread, activeChatThreadId, selectChatThread]);

  const isClosed = Boolean(activeThread?.isClosed || activeThread?.status === "closed");
  const presenceLabel =
    activeAdminCount > 0
      ? `${activeAdminCount} ${activeAdminCount === 1 ? "admin" : "admins"} active`
      : "No admins online";

  return (
    <ProfileDashboardLayout activeTab="chat">
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold">Product Live Chat</h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Ask about any sneaker directly from its product page. Threads close permanently after 30 days of inactivity.
            </p>
          </div>
          <span
            data-testid="chat-page-admin-count"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[12px] font-semibold text-[var(--text-primary)]"
          >
            <span
              className={`w-2 h-2 rounded-full ${activeAdminCount > 0 ? "bg-[#16A34A]" : "bg-[var(--text-muted)]"}`}
              aria-hidden="true"
            />
            {presenceLabel}
          </span>
        </div>

        {/* Product-name search/filter (#7) */}
        <div className="relative">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={productQuery}
            onChange={(e) => setProductQuery(e.target.value)}
            placeholder="Filter conversations by product name..."
            aria-label="Filter product chats by product name"
            data-testid="chat-product-filter"
            className="w-full h-10 pl-10 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>

        {chatThreads.length === 0 ? (
          <SneakerEmptyState
            title="No product chat threads yet"
            description="Open any sneaker page and click Chat Admin to ask about sizing, stock, or fit."
            action={
              <Link
                to="/catalog"
                className="inline-flex items-center h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
              >
                Browse Catalog
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Thread list */}
            <div className="md:col-span-4 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 space-y-1.5" role="list" aria-label="Product chat threads">
              {filteredThreads.length === 0 ? (
                <p className="p-4 text-[13px] text-[var(--text-muted)] text-center">
                  No chats match &ldquo;{productQuery}&rdquo;.
                </p>
              ) : (
                filteredThreads.map((t) => {
                  const selected = activeThread?.id === t.id;
                  const threadClosed = Boolean(t.isClosed || t.status === "closed");
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectChatThread(t.id)}
                      data-testid={`chat-thread-${t.id}`}
                      aria-pressed={selected}
                      className={`w-full text-left p-2.5 rounded-[var(--radius-lg)] border flex items-center gap-2.5 cursor-pointer transition-colors ${
                        selected
                          ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach)]/60"
                          : "border-transparent hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      {t.productImage && (
                        <img
                          src={t.productImage}
                          alt=""
                          className="w-10 h-10 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate">
                          {t.productName ?? "Product Inquiry"}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={threadClosed ? "warning" : "info"}>
                            {threadClosed ? "Closed" : "Open Question"}
                          </StatusBadge>
                          <span className="text-[10.5px] font-mono text-[var(--text-muted)] truncate">
                            {t.lastMessageAtWib}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Active thread detail */}
            <div className="md:col-span-8 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              {activeThread ? (
                <>
                  <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-3">
                    {activeThread.productPath ? (
                      <Link
                        to={activeThread.productPath}
                        data-testid="chat-active-product-link"
                        className="flex items-center gap-3 min-w-0 group"
                      >
                        {activeThread.productImage && (
                          <img
                            src={activeThread.productImage}
                            alt={activeThread.productName ?? "Product image"}
                            className="w-11 h-11 rounded-[var(--radius-md)] shoe-mat object-contain p-0.5 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-[14px] font-bold text-[var(--text-primary)] group-hover:underline truncate">
                            {activeThread.productName ?? "Product Inquiry"}
                          </p>
                          <p className="text-[11.5px] brand-link">View Product Page →</p>
                        </div>
                      </Link>
                    ) : (
                      <div className="min-w-0">
                        <p className="text-[14px] font-bold text-[var(--text-primary)] truncate">
                          {activeThread.productName ?? "Product Inquiry"}
                        </p>
                      </div>
                    )}
                    <StatusBadge tone={isClosed ? "warning" : "info"}>
                      {isClosed ? "Closed" : "Open Question"}
                    </StatusBadge>
                  </div>

                  {isClosed && (
                    <div
                      role="status"
                      data-testid="chat-closed-banner"
                      className="px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] text-[12.5px] flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        <strong>Permanently closed after 30 days of inactivity.</strong> Past replies remain readable below.
                      </span>
                      {activeThread.productPath && (
                        <Link
                          to={activeThread.productPath}
                          className="font-semibold underline shrink-0"
                        >
                          Ask again on product page
                        </Link>
                      )}
                    </div>
                  )}

                  <div className="p-5 space-y-3">
                    {chatMessages.map((m) => {
                      const isMe = m.senderRole === "customer";
                      return (
                        <div key={m.id} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                          <span className="text-[11px] text-[var(--text-muted)] mb-1">
                            {isMe
                              ? `You · ${formatDateWib(m.at, true)}`
                              : `${m.senderName} · ${m.roleLabel ?? "Staff"} · ${formatDateWib(m.at, true)}`}
                          </span>
                          <div
                            className={`max-w-[85%] rounded-[var(--radius-lg)] px-4 py-2.5 text-[13px] ${
                              isMe
                                ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                                : "bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                            }`}
                          >
                            {m.text}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {!isClosed ? (
                    <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center gap-2">
                      <input
                        type="text"
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") sendChatMessage(chatDraft);
                        }}
                        placeholder="Write a reply..."
                        aria-label="Conversation message draft"
                        data-testid="chat-reply-input"
                        className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
                      />
                      <button
                        type="button"
                        onClick={() => sendChatMessage(chatDraft)}
                        aria-label="Send message"
                        data-testid="chat-reply-send"
                        className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] inline-flex items-center gap-1.5 text-[13px] font-semibold cursor-pointer"
                      >
                        <Send className="w-4 h-4" aria-hidden="true" />
                        Send
                      </button>
                    </div>
                  ) : (
                    <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-muted)] text-center">
                      Replies are disabled for closed threads.
                    </div>
                  )}
                </>
              ) : (
                <div className="p-8 text-center text-[13px] text-[var(--text-muted)]">
                  Select a product thread to view its conversation.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </ProfileDashboardLayout>
  );
}

const MOCK_EMAIL_CHANGE_OTP = "482917";

export function SettingsPage() {
  const location = useLocation();
  const path = location.pathname;
  const activeTab: ProfileTabKey = path.includes("addresses")
    ? "addresses"
    : path.includes("support")
      ? "support"
      : path.includes("privacy") || path.includes("appearance") || path.includes("security")
        ? "privacy"
        : "profile";
  const {
    liveMode,
    user,
    hydrateLiveUser,
    updateProfile,
    applyVerifiedEmailMock,
    addresses,
    addAddress,
    setDefaultAddress,
    removeAddress,
    devices,
    revokeDevice,
    revokeOtherDevices,
  } = useCustomer();

  // #16 (2A): Edit Profile state
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState(user?.fullName ?? "");
  const [phoneInput, setPhoneInput] = useState("");
  const [profileMsg, setProfileMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [newEmailInput, setNewEmailInput] = useState("");
  const [emailChallengeId, setEmailChallengeId] = useState<string | null>(null);
  const [emailOtpInput, setEmailOtpInput] = useState("");
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailStatus, setEmailStatus] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);

  // #18 (4A): Saved-first Delivery Address + 3-step wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [addrStep, setAddrStep] = useState<1 | 2 | 3>(1);
  const [locQuery, setLocQuery] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState(INDONESIA_CITY_PRESETS[0]!.id);
  const [addrLabel, setAddrLabel] = useState("");
  const [addrRecipient, setAddrRecipient] = useState(user?.fullName ?? "");
  const [addrPhone, setAddrPhone] = useState("+6281234564821");
  const [addrProvince, setAddrProvince] = useState<string>(INDONESIAN_PROVINCES[0]);
  const [addrCity, setAddrCity] = useState("Jakarta Selatan");
  const [addrDistrict, setAddrDistrict] = useState("Kebayoran Baru");
  const [addrPostal, setAddrPostal] = useState("12190");
  const [addrStreet, setAddrStreet] = useState("");
  const [addrNotes, setAddrNotes] = useState("");
  const [addrLat, setAddrLat] = useState(-6.2297);
  const [addrLng, setAddrLng] = useState(106.8091);
  const [addrSetDefault, setAddrSetDefault] = useState(false);
  const [addrErrors, setAddrErrors] = useState<string[]>([]);

  useEffect(() => {
    if (user?.fullName && !editingProfile) {
      setNameInput(user.fullName);
    }
  }, [user?.fullName, editingProfile]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = window.setInterval(() => setEmailCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [emailCooldown]);

  if (!user) return null;

  const accountCreatedAt = user.createdAt ?? user.termsAcceptedAt;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    const res = await updateProfile({
      fullName: nameInput,
      phone: phoneInput.trim() || undefined,
    });
    setSavingProfile(false);
    if (!res.ok) {
      setProfileMsg({ tone: "error", text: res.error });
      return;
    }
    setPhoneInput("");
    setProfileMsg({ tone: "success", text: "Profile details saved." });
  };

  const handleRequestEmailOtp = async () => {
    const cleanEmail = newEmailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailStatus({ tone: "error", text: "Enter a valid new email address." });
      return;
    }
    setEmailBusy(true);
    setEmailStatus(null);
    if (liveMode) {
      try {
        const res = await customerLiveApi.requestEmailChangeOtp(cleanEmail);
        setEmailChallengeId(res.challengeId);
        setEmailCooldown(res.cooldownSeconds);
        setEmailOtpInput("");
        setEmailStatus({
          tone: "info",
          text: `We sent a 6-digit verification code to ${res.newEmailMasked}.`,
        });
      } catch (err) {
        setEmailStatus({
          tone: "error",
          text: err instanceof Error ? err.message : "Could not send verification code.",
        });
      } finally {
        setEmailBusy(false);
      }
      return;
    }
    // @mock mode flow only — never rendered or used when VITE_USE_MOCKS=false
    setEmailChallengeId("ech_mock_email_change_1");
    setEmailCooldown(60);
    setEmailOtpInput("");
    setEmailStatus({
      tone: "info",
      text: `Verification code sent to ${cleanEmail} (mock test code: ${MOCK_EMAIL_CHANGE_OTP}).`,
    });
    setEmailBusy(false);
  };

  const handleVerifyEmailOtp = async () => {
    if (!emailChallengeId || !/^\d{6}$/.test(emailOtpInput.trim())) {
      setEmailStatus({ tone: "error", text: "Enter the 6-digit verification code." });
      return;
    }
    setEmailBusy(true);
    setEmailStatus(null);
    if (liveMode) {
      try {
        const updated = await customerLiveApi.verifyEmailChangeOtp(
          emailChallengeId,
          emailOtpInput.trim()
        );
        hydrateLiveUser(updated);
        setEmailChallengeId(null);
        setEmailOtpInput("");
        setNewEmailInput("");
        setEmailStatus({ tone: "success", text: "Login email updated and verified." });
      } catch (err) {
        setEmailStatus({
          tone: "error",
          text: err instanceof Error ? err.message : "Verification code failed.",
        });
      } finally {
        setEmailBusy(false);
      }
      return;
    }
    if (emailOtpInput.trim() !== MOCK_EMAIL_CHANGE_OTP) {
      setEmailStatus({ tone: "error", text: "Invalid verification code." });
      setEmailBusy(false);
      return;
    }
    applyVerifiedEmailMock(newEmailInput);
    setEmailChallengeId(null);
    setEmailOtpInput("");
    setNewEmailInput("");
    setEmailStatus({ tone: "success", text: "Login email updated and verified." });
    setEmailBusy(false);
  };

  const openNewAddressWizard = () => {
    const preset = INDONESIA_CITY_PRESETS[0]!;
    setAddrStep(1);
    setLocQuery("");
    setSelectedPresetId(preset.id);
    setAddrLabel("");
    setAddrRecipient(user.fullName);
    setAddrPhone("+6281234564821");
    setAddrProvince(preset.province);
    setAddrCity(preset.city);
    setAddrDistrict(preset.district);
    setAddrPostal(preset.postalCode);
    setAddrStreet("");
    setAddrNotes("");
    setAddrLat(preset.latitude);
    setAddrLng(preset.longitude);
    setAddrSetDefault(addresses.length === 0);
    setAddrErrors([]);
    setWizardOpen(true);
  };

  const selectPreset = (presetId: string) => {
    const p = INDONESIA_CITY_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    setSelectedPresetId(p.id);
    setAddrProvince(p.province);
    setAddrCity(p.city);
    setAddrDistrict(p.district);
    setAddrPostal(p.postalCode);
    setAddrLat(p.latitude);
    setAddrLng(p.longitude);
  };

  const matchingPresets = locQuery.trim()
    ? INDONESIA_CITY_PRESETS.filter(
        (p) =>
          p.label.toLowerCase().includes(locQuery.trim().toLowerCase()) ||
          p.province.toLowerCase().includes(locQuery.trim().toLowerCase())
      )
    : INDONESIA_CITY_PRESETS;

  const handleSaveAddress = (e: React.FormEvent) => {
    e.preventDefault();
    const res = validateIndonesiaAddress({
      label: addrLabel,
      recipientName: addrRecipient,
      recipientPhone: addrPhone,
      province: addrProvince,
      city: addrCity,
      district: addrDistrict,
      postalCode: addrPostal,
      streetAddress: addrStreet,
      courierNotes: addrNotes.trim() || undefined,
      latitude: addrLat,
      longitude: addrLng,
      isDefault: addrSetDefault || addresses.length === 0,
    });
    if (!res.success) {
      setAddrErrors(res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
      return;
    }
    addAddress(res.data);
    setAddrErrors([]);
    setWizardOpen(false);
    setAddrStep(1);
  };

  const headingLabel =
    activeTab === "addresses"
      ? "Delivery Address"
      : activeTab === "support"
        ? "Help & Support"
        : activeTab === "privacy"
          ? "Settings & Privacy"
          : "Profile Information";

  return (
    <ProfileDashboardLayout activeTab={activeTab}>
      <h1 className="font-display text-[26px] sm:text-[30px] font-bold">{headingLabel}</h1>

      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-6">
        {activeTab === "support" ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                Quick answers on sizing, couriers, payments, 7-day exchanges, and account protection.
              </p>
              <Link
                to="/help"
                className="text-[12.5px] font-semibold brand-link hover:underline"
              >
                Submit Support Ticket →
              </Link>
            </div>
            <SupportFaqAccordion items={STOREFRONT_FAQS} defaultOpenFirst />
          </div>
        ) : activeTab === "addresses" ? (
          <div className="space-y-6">
            {!wizardOpen ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-[18px] font-bold">Saved Delivery Addresses</h2>
                  <button
                    type="button"
                    data-testid="add-new-address-btn"
                    onClick={openNewAddressWizard}
                    className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    Add New Address
                  </button>
                </div>

                <div className="space-y-3" data-testid="saved-addresses-list">
                  {addresses.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-muted)]">
                      No saved addresses yet. Click &ldquo;Add New Address&rdquo; to pinpoint your first delivery location.
                    </p>
                  ) : (
                    addresses.map((a) => (
                      <div
                        key={a.id}
                        data-testid={`saved-address-card-${a.id}`}
                        className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 text-[13px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <MapPin className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                            <strong>{a.label}</strong>
                            {a.isDefault && <StatusBadge tone="success">Default Address</StatusBadge>}
                          </div>
                          <p>{a.recipientName} · {a.recipientPhone}</p>
                          <p className="text-[var(--text-secondary)]">
                            {a.streetAddress}, {a.district}, {a.city}, {a.province} {a.postalCode}
                          </p>
                          {a.courierNotes && (
                            <p className="text-[12px] italic text-[var(--text-muted)]">
                              Courier note: {a.courierNotes}
                            </p>
                          )}
                          <p className="font-mono-num text-[11px] text-[var(--text-muted)]">
                            {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!a.isDefault && (
                            <button
                              type="button"
                              onClick={() => setDefaultAddress(a.id)}
                              data-testid={`set-default-address-${a.id}`}
                              className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                            >
                              Set as Default
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeAddress(a.id)}
                            aria-label={`Remove ${a.label} address`}
                            className="h-8 px-2.5 rounded-[var(--radius-md)] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-5" data-testid="address-wizard">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-4">
                  <h2 className="text-[18px] font-bold">Add New Delivery Address</h2>
                  <button
                    type="button"
                    onClick={() => setWizardOpen(false)}
                    className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                {/* Accessible 3-Step Progress Bar */}
                <ol aria-label="Address creation steps" className="grid grid-cols-3 gap-2 text-[12px]">
                  {[
                    { step: 1 as const, label: "Delivery Location" },
                    { step: 2 as const, label: "Map Pinpoint" },
                    { step: 3 as const, label: "Address Details" },
                  ].map((s) => {
                    const active = addrStep === s.step;
                    const done = addrStep > s.step;
                    return (
                      <li
                        key={s.step}
                        aria-current={active ? "step" : undefined}
                        className={`rounded-[var(--radius-md)] border px-3 py-2 font-semibold flex items-center gap-2 ${
                          active
                            ? "border-[var(--brand-primary-aa)] bg-[var(--bg-peach)] text-[var(--text-primary)]"
                            : done
                              ? "border-[var(--status-success-ink)] bg-[var(--status-success-bg)]/40 text-[var(--status-success-ink)]"
                              : "border-[var(--border-subtle)] text-[var(--text-muted)]"
                        }`}
                      >
                        <span className="font-mono-num">{s.step}.</span>
                        <span className="truncate">{s.label}</span>
                      </li>
                    );
                  })}
                </ol>

                {addrStep === 1 && (
                  <div className="space-y-4">
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      Search and pick an Indonesia city/district to center the map quickly.
                    </p>
                    <input
                      type="search"
                      value={locQuery}
                      onChange={(e) => setLocQuery(e.target.value)}
                      placeholder="Search city or province (e.g., Bandung, Surabaya, Jakarta)..."
                      aria-label="Search Indonesia city or district"
                      data-testid="address-city-search"
                      className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[260px] overflow-y-auto pr-1">
                      {matchingPresets.map((p) => {
                        const selected = p.id === selectedPresetId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => selectPreset(p.id)}
                            aria-pressed={selected}
                            data-testid={`city-preset-${p.id}`}
                            className={`text-left px-3 py-2.5 rounded-[var(--radius-md)] border text-[12.5px] cursor-pointer ${
                              selected
                                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] font-semibold text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                            }`}
                          >
                            <span className="block">{p.label}</span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {p.province} · {p.postalCode}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        data-testid="address-step1-next"
                        onClick={() => setAddrStep(2)}
                        className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                      >
                        Next: Map Pinpoint
                      </button>
                    </div>
                  </div>
                )}

                {addrStep === 2 && (
                  <div className="space-y-4">
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      Pinpoint your exact drop-off spot around <strong>{addrCity}, {addrProvince}</strong>.
                    </p>
                    <Suspense fallback={<div className="h-[260px] md:h-[320px] rounded-[var(--radius-lg)] skeleton-pulse" />}>
                      <LeafletAddressMap
                        latitude={addrLat}
                        longitude={addrLng}
                        onChange={(lat, lng) => {
                          setAddrLat(lat);
                          setAddrLng(lng);
                        }}
                      />
                    </Suspense>
                    <div className="flex justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setAddrStep(1)}
                        className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        data-testid="address-step2-next"
                        onClick={() => setAddrStep(3)}
                        className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                      >
                        Next: Address Details
                      </button>
                    </div>
                  </div>
                )}

                {addrStep === 3 && (
                  <form onSubmit={handleSaveAddress} className="space-y-4">
                    <ValidationSummary errors={addrErrors} />
                    <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-3.5 py-2 text-[12px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Selected location: <strong>{addrDistrict}, {addrCity}, {addrProvince}</strong>
                      </span>
                      <span className="font-mono-num">{addrLat.toFixed(4)}, {addrLng.toFixed(4)}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                      <label className="space-y-1">
                        <span className="font-medium block">Address Label *</span>
                        <input
                          required
                          value={addrLabel}
                          onChange={(e) => setAddrLabel(e.target.value)}
                          placeholder="e.g., Home, Office, Studio"
                          aria-label="Address Label"
                          data-testid="addr-input-label"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium block">Recipient Name *</span>
                        <input
                          required
                          value={addrRecipient}
                          onChange={(e) => setAddrRecipient(e.target.value)}
                          placeholder="Recipient full name"
                          aria-label="Recipient Name"
                          data-testid="addr-input-recipient"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium block">Phone Number *</span>
                        <input
                          required
                          value={addrPhone}
                          onChange={(e) => setAddrPhone(e.target.value)}
                          placeholder="+6281234567890"
                          aria-label="Phone Number"
                          data-testid="addr-input-phone"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium block">Postal Code *</span>
                        <input
                          required
                          value={addrPostal}
                          onChange={(e) => setAddrPostal(e.target.value.replace(/\D/g, "").slice(0, 5))}
                          placeholder="5 digits"
                          aria-label="Postal Code"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                        />
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="font-medium block">Full Address *</span>
                        <input
                          required
                          value={addrStreet}
                          onChange={(e) => setAddrStreet(e.target.value)}
                          placeholder="Street name, house/building number, RT/RW"
                          aria-label="Full Address"
                          data-testid="addr-input-street"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        />
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="font-medium block">Notes for Courier</span>
                        <input
                          value={addrNotes}
                          onChange={(e) => setAddrNotes(e.target.value.slice(0, 240))}
                          placeholder="Landmark, gate color, or lobby drop-off instructions"
                          aria-label="Notes for Courier"
                          data-testid="addr-input-notes"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        />
                      </label>
                    </div>

                    <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addrSetDefault}
                        onChange={(e) => setAddrSetDefault(e.target.checked)}
                      />
                      Set as my default delivery address
                    </label>

                    <div className="flex justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setAddrStep(2)}
                        className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        data-testid="addr-save-submit"
                        className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                      >
                        Save Address
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        ) : activeTab === "privacy" ? (
          <div className="space-y-6">
            {/* Relocated Light/Dark Theme Switch (8A) */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              <div>
                <h2 className="text-[16px] font-bold text-[var(--text-primary)]">Theme Appearance</h2>
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                  Switch between Warm Cream Light, Warm Obsidian Dark, or OS System. Preference persists across reloads.
                </p>
              </div>
              <ThemeToggle />
            </div>

            {/* Active Devices & Sessions */}
            <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
              <div>
                <h2 className="text-[16px] font-bold">Active Devices &amp; Sessions</h2>
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                  Review signed-in browsers and revoke active sessions remotely.
                </p>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] text-[13px]">
                {devices.map((d) => {
                  const deviceMeta = resolveDeviceMeta(d.deviceLabel);
                  return (
                    <div
                      key={d.id}
                      data-testid="tracked-device-row"
                      data-device-kind={deviceMeta.kind}
                      className="p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-9 h-9 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-center shrink-0"
                          aria-hidden="true"
                        >
                          <DeviceKindIcon kind={deviceMeta.kind} />
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--text-primary)] truncate">
                            {d.deviceLabel} · {d.city}
                          </p>
                          <p className="text-[12px] text-[var(--text-secondary)]">
                            <span className="font-medium">{deviceMeta.label}</span>
                            {" · "}
                            <span className="font-mono text-[var(--text-muted)]">
                              Last active {formatDateWib(d.lastActiveAt, true)}
                            </span>
                          </p>
                        </div>
                      </div>
                      {d.isCurrent ? (
                        <StatusBadge tone="success">Current</StatusBadge>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void revokeDevice(d.id)}
                          className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer shrink-0"
                        >
                          Revoke Device
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {devices.length > 1 && (
                <button
                  type="button"
                  onClick={revokeOtherDevices}
                  className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold text-[var(--status-danger-ink)] cursor-pointer"
                >
                  Sign Out All Other Devices
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[18px] font-bold">Profile Summary</h2>
              <button
                type="button"
                data-testid="edit-profile-toggle"
                onClick={() => {
                  setEditingProfile((v) => !v);
                  setNameInput(user.fullName);
                  setProfileMsg(null);
                  setEmailStatus(null);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                {editingProfile ? "Close Edit Profile" : "Edit Profile"}
              </button>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[14px]">
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <dt className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Full Name
                </dt>
                <dd className="mt-1 font-semibold text-[var(--text-primary)]" data-testid="profile-full-name">
                  {user.fullName}
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <dt className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Email
                </dt>
                <dd className="mt-1 font-mono text-[13.5px] text-[var(--text-primary)]" data-testid="profile-email">
                  {user.emailMasked}
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <dt className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Phone Number
                </dt>
                <dd className="mt-1 font-mono text-[13.5px] text-[var(--text-primary)]" data-testid="profile-phone">
                  {user.phoneMasked || "Not added yet"}
                </dd>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <dt className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Date of Account Created
                </dt>
                <dd className="mt-1 text-[13.5px] text-[var(--text-primary)]" data-testid="profile-created-at">
                  {formatDateWib(accountCreatedAt)}
                </dd>
              </div>
            </dl>

            {editingProfile && (
              <div
                data-testid="edit-profile-panel"
                className="border-t border-[var(--border-subtle)] pt-5 space-y-6"
              >
                {/* Full Name & Phone Number save immediately */}
                <form onSubmit={handleSaveProfile} className="space-y-3">
                  <h3 className="text-[15px] font-bold">Update Name &amp; Phone Number</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                    <label className="space-y-1">
                      <span className="font-medium block">Full Name</span>
                      <input
                        required
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        aria-label="Edit Full Name"
                        data-testid="edit-profile-name"
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium block">Phone Number (optional)</span>
                      <input
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="+6281234567890"
                        aria-label="Edit Phone Number"
                        data-testid="edit-profile-phone"
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                      />
                    </label>
                  </div>
                  {profileMsg && (
                    <p
                      role="status"
                      className={`text-[12.5px] font-medium ${
                        profileMsg.tone === "success"
                          ? "text-[var(--status-success-ink)]"
                          : "text-[var(--status-danger-ink)]"
                      }`}
                    >
                      {profileMsg.text}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={savingProfile}
                    data-testid="edit-profile-save"
                    className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {savingProfile ? "Saving..." : "Save Details"}
                  </button>
                </form>

                {/* Email change requires 6-digit Email OTP verification to the new email */}
                <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
                  <div>
                    <h3 className="text-[15px] font-bold">Change Email Address</h3>
                    <p className="text-[12.5px] text-[var(--text-secondary)]">
                      Your login email only updates after you verify a 6-digit OTP sent to the new address.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2 text-[13px]">
                    <label className="flex-1 min-w-[220px] space-y-1">
                      <span className="font-medium block">New Email Address</span>
                      <input
                        type="email"
                        value={newEmailInput}
                        onChange={(e) => {
                          setNewEmailInput(e.target.value);
                          setEmailChallengeId(null);
                          setEmailStatus(null);
                        }}
                        placeholder="new-email@example.com"
                        aria-label="New Email Address"
                        data-testid="edit-email-input"
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={emailBusy || emailCooldown > 0}
                      onClick={handleRequestEmailOtp}
                      data-testid="edit-email-send-otp"
                      className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {emailCooldown > 0 ? `Resend in ${emailCooldown}s` : "Send Verification Code"}
                    </button>
                  </div>

                  {emailChallengeId && (
                    <div className="flex flex-wrap items-end gap-2 text-[13px]">
                      <label className="w-[180px] space-y-1">
                        <span className="font-medium block">6-Digit Email OTP</span>
                        <input
                          inputMode="numeric"
                          maxLength={6}
                          value={emailOtpInput}
                          onChange={(e) => setEmailOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                          placeholder="000000"
                          aria-label="Email change OTP code"
                          data-testid="edit-email-otp-input"
                          className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num tracking-[0.2em]"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={emailBusy}
                        onClick={handleVerifyEmailOtp}
                        data-testid="edit-email-verify-otp"
                        className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer disabled:opacity-60"
                      >
                        Verify &amp; Update Email
                      </button>
                    </div>
                  )}

                  {emailStatus && (
                    <p
                      role="status"
                      data-testid="edit-email-status"
                      className={`text-[12.5px] font-medium ${
                        emailStatus.tone === "success"
                          ? "text-[var(--status-success-ink)]"
                          : emailStatus.tone === "error"
                            ? "text-[var(--status-danger-ink)]"
                            : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {emailStatus.text}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </ProfileDashboardLayout>
  );
}
