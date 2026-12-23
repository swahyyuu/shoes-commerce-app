import { ChevronDown, Download, MapPin, Send, ShieldAlert, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { PaymentChannel } from "@aus/shared/contracts/common";
import {
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  INDONESIAN_PROVINCES,
  validateIndonesiaAddress,
} from "../data/catalogHelpers";
import { HELP_FAQS, SEED_PRODUCTS } from "../data/mockData";
import { ProductCard } from "../components/ProductCard";
import { ProfileDashboardLayout, type ProfileTabKey } from "../components/ProfileDashboardLayout";
import { STOREFRONT_FAQS, SupportFaqAccordion } from "../components/SupportFaqAccordion";
import { useCustomer } from "../context/CustomerContext";
import {
  DATA_EXPORT_COOLDOWN_MS,
  checkDeletionEligibility,
  createSupportTicketMock,
} from "../services/customerApi";
import { customerLiveApi } from "../services/liveClient";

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
  const [addedToast, setAddedToast] = useState<string | null>(null);
  const sourceProducts = liveMode ? products : SEED_PRODUCTS;
  const saved = sourceProducts.filter((p) => wishlist.includes(p.id));

  const alertItems = sourceProducts.flatMap((p) =>
    p.variants
      .filter((v) => stockAlerts.includes(v.id))
      .map((v) => ({ product: p, variant: v }))
  );

  return (
    <ProfileDashboardLayout activeTab="wishlist">
      {addedToast && (
        <div
          role="status"
          className="fixed bottom-20 right-5 z-50 rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] px-4 py-2 text-[12px] font-semibold"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          {addedToast}
        </div>
      )}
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
                        onClick={() => {
                          addToCart(p.id, firstInStock.id);
                          setAddedToast(`Added ${p.name} (EU ${firstInStock.sizeEu}) to cart.`);
                          window.setTimeout(() => setAddedToast(null), 2400);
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
  const { chatThreads, activeChatThreadId, selectChatThread, chatMessages, chatDraft, setChatDraft, sendChatMessage } = useCustomer();
  const activeThread = chatThreads.find((t) => t.id === activeChatThreadId) ?? null;

  return (
    <ProfileDashboardLayout activeTab="chat">
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold">Live Staff Chat</h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Product-linked Chat Admin threads only. Start a new thread from any sneaker page.
          </p>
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
          <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[14px] font-semibold">{activeThread?.productName ?? "Product Inquiry"}</p>
                {chatThreads.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {chatThreads.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => selectChatThread(t.id)}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] border cursor-pointer ${
                          t.id === activeChatThreadId
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {t.productName ?? "Thread"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <StatusBadge tone="success">Open</StatusBadge>
            </div>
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
                      className={`max-w-[80%] rounded-[var(--radius-lg)] px-4 py-2.5 text-[13px] ${
                        isMe
                          ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                          : "bg-[var(--bg-surface)]"
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center gap-2">
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") sendChatMessage(chatDraft);
                }}
                placeholder="Write a message (draft persists across refresh)..."
                aria-label="Conversation message draft"
                className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
              />
              <button
                type="button"
                onClick={() => sendChatMessage(chatDraft)}
                aria-label="Send message"
                className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] inline-flex items-center gap-1.5 text-[13px] font-semibold cursor-pointer"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                Send
              </button>
            </div>
          </div>
        )}
      </div>
    </ProfileDashboardLayout>
  );
}

export function SettingsPage() {
  const location = useLocation();
  const navigate = useNavigate();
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
    updateProfileName,
    addresses,
    addAddress,
    setDefaultAddress,
    removeAddress,
    attachedPayments,
    linkPaymentRef,
    unlinkPaymentRef,
    devices,
    revokeDevice,
    revokeOtherDevices,
    orders,
    returnRequests,
    lastExportAtMs,
    recordDataExport,
    anonymizeAndDeleteAccount,
  } = useCustomer();

  const [nameInput, setNameInput] = useState(user?.fullName ?? "");
  const [nameSaved, setNameSaved] = useState(false);
  const [newPayChannel, setNewPayChannel] = useState<PaymentChannel>("ovo");
  const [newPayDigits, setNewPayDigits] = useState("9942");

  const [addrLabel, setAddrLabel] = useState("");
  const [addrRecipient, setAddrRecipient] = useState(user?.fullName ?? "");
  const [addrPhone, setAddrPhone] = useState("+6281234564821");
  const [addrProvince, setAddrProvince] = useState<string>(INDONESIAN_PROVINCES[0]);
  const [addrCity, setAddrCity] = useState("Jakarta Selatan");
  const [addrDistrict, setAddrDistrict] = useState("Kebayoran Baru");
  const [addrPostal, setAddrPostal] = useState("12190");
  const [addrStreet, setAddrStreet] = useState("");
  const [addrLat, setAddrLat] = useState(-6.2297);
  const [addrLng, setAddrLng] = useState(106.8091);
  const [addrErrors, setAddrErrors] = useState<string[]>([]);

  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  if (!user) return null;

  const deletionCheck = checkDeletionEligibility(orders, returnRequests);
  const exportCooldownActive =
    lastExportAtMs !== null && Date.now() - lastExportAtMs < DATA_EXPORT_COOLDOWN_MS;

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
      latitude: addrLat,
      longitude: addrLng,
      isDefault: addresses.length === 0,
    });
    if (!res.success) {
      setAddrErrors(res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
      return;
    }
    addAddress(res.data);
    setAddrErrors([]);
    setAddrLabel("");
    setAddrStreet("");
  };

  const handleExport = async (fmt: "json" | "csv") => {
    if (liveMode) {
      try {
        const data = await customerLiveApi.exportData();
        const content =
          fmt === "json"
            ? JSON.stringify(data, null, 2)
            : Object.entries(data)
                .map(([k, v]) => `"${k}","${String(JSON.stringify(v)).replace(/"/g, '""')}"`)
                .join("\n");
        const blob = new Blob([content], {
          type: fmt === "json" ? "application/json" : "text/csv",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `aus-personal-data.${fmt}`;
        a.click();
        URL.revokeObjectURL(url);
        recordDataExport();
        setExportNotice(`Downloaded ${fmt.toUpperCase()} export for ${user.emailMasked}.`);
      } catch (err) {
        setExportNotice(err instanceof Error ? err.message : "Export failed.");
      }
      return;
    }
    if (exportCooldownActive) {
      setExportNotice("Rate limit active: 1 personal data export per 24 hours.");
      return;
    }
    recordDataExport();
    setExportNotice(
      `Prepared ${fmt.toUpperCase()} export for ${user.emailMasked} (${orders.length} orders, ${addresses.length} addresses).`
    );
  };

  const handleDelete = async () => {
    if (liveMode) {
      if (deleteConfirmText !== "DELETE-MY-ACCOUNT") {
        setDeleteError("Type DELETE-MY-ACCOUNT exactly to confirm anonymizing deletion.");
        return;
      }
      try {
        await customerLiveApi.deleteAccount();
        anonymizeAndDeleteAccount();
        navigate("/");
      } catch (err) {
        setDeleteError(err instanceof Error ? err.message : "Account deletion blocked.");
      }
      return;
    }
    if (!deletionCheck.eligible) {
      setDeleteError(
        `Deletion blocked (HTTP 409): active order/return ${deletionCheck.blockingCodes.join(", ")} must finish first.`
      );
      return;
    }
    if (deleteConfirmText !== "DELETE-MY-ACCOUNT") {
      setDeleteError("Type DELETE-MY-ACCOUNT exactly to confirm anonymizing deletion.");
      return;
    }
    anonymizeAndDeleteAccount();
    navigate("/");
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
            <h2 className="text-[18px] font-bold">Saved Delivery Addresses</h2>
            <div className="space-y-3">
              {addresses.length === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)]">No saved addresses yet.</p>
              ) : (
                addresses.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 text-[13px]">
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                        <strong>{a.label}</strong>
                        {a.isDefault && <StatusBadge tone="success">Default</StatusBadge>}
                      </div>
                      <p>{a.recipientName} · {a.recipientPhone}</p>
                      <p className="text-[var(--text-secondary)]">
                        {a.streetAddress}, {a.district}, {a.city}, {a.province} {a.postalCode}
                      </p>
                      <p className="font-mono-num text-[11px] text-[var(--text-muted)]">
                        {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!a.isDefault && (
                        <button
                          type="button"
                          onClick={() => setDefaultAddress(a.id)}
                          className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-medium cursor-pointer"
                        >
                          Set Default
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

            <form onSubmit={handleSaveAddress} className="border-t border-[var(--border-subtle)] pt-5 space-y-4">
              <h3 className="text-[15px] font-bold">Add New Pinpointed Address</h3>
              <ValidationSummary errors={addrErrors} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                <input value={addrLabel} onChange={(e) => setAddrLabel(e.target.value)} placeholder="Label (e.g., Home, Studio)" aria-label="Address label" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
                <input value={addrRecipient} onChange={(e) => setAddrRecipient(e.target.value)} placeholder="Recipient name" aria-label="Recipient name" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
                <input value={addrPhone} onChange={(e) => setAddrPhone(e.target.value)} placeholder="+6281234567890" aria-label="Recipient phone" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
                <select value={addrProvince} onChange={(e) => setAddrProvince(e.target.value)} aria-label="Province" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                  {INDONESIAN_PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <input value={addrCity} onChange={(e) => setAddrCity(e.target.value)} placeholder="City" aria-label="City" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
                <input value={addrDistrict} onChange={(e) => setAddrDistrict(e.target.value)} placeholder="District" aria-label="District" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
                <input value={addrPostal} onChange={(e) => setAddrPostal(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="Postal Code (5 digits)" aria-label="Postal code" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num" />
                <input value={addrStreet} onChange={(e) => setAddrStreet(e.target.value)} placeholder="Street address" aria-label="Street address" className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
              </div>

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

              <button type="submit" className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer">
                Save Address
              </button>
            </form>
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
                {devices.map((d) => (
                  <div key={d.id} className="p-3.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold">{d.deviceLabel} · {d.city}</p>
                      <p className="font-mono text-[12px] text-[var(--text-muted)]">
                        Last active {formatDateWib(d.lastActiveAt, true)}
                      </p>
                    </div>
                    {d.isCurrent ? (
                      <StatusBadge tone="success">Current</StatusBadge>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void revokeDevice(d.id)}
                        className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                      >
                        Revoke Device
                      </button>
                    )}
                  </div>
                ))}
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

            {/* Data Export */}
            <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
              <h2 className="text-[16px] font-bold">Data Export &amp; Account Deletion</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleExport("json")}
                  className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Export JSON (1 per 24h)
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("csv")}
                  className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Export CSV
                </button>
              </div>
              {exportNotice && <StatusBadge tone="info">{exportNotice}</StatusBadge>}
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
              <h3 className="text-[15px] font-bold text-[var(--status-danger-ink)]">
                Anonymizing Account Deletion
              </h3>
              {!deletionCheck.eligible && (
                <ValidationSummary
                  errors={[
                    `Deletion blocked (HTTP 409): active order/return ${deletionCheck.blockingCodes.join(", ")} must complete first.`,
                  ]}
                />
              )}
              {deleteError && <ValidationSummary errors={[deleteError]} />}
              <div className="flex flex-wrap gap-2">
                <input
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="Type DELETE-MY-ACCOUNT"
                  aria-label="Confirm account deletion phrase"
                  className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px] flex-1 min-w-[220px]"
                />
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[13px] font-semibold cursor-pointer"
                >
                  Delete Account
                </button>
              </div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <ShieldAlert className="w-4 h-4 text-[var(--status-warning-ink)]" />
                Completed financial rows are anonymized, never hard-deleted.
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-3 text-[14px]">
              <h2 className="text-[18px] font-bold">Profile Summary</h2>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-[13px] flex-1 min-w-[200px]">
                  <span className="block font-medium mb-1">Full Name</span>
                  <input
                    value={nameInput}
                    onChange={(e) => {
                      setNameInput(e.target.value);
                      setNameSaved(false);
                    }}
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    updateProfileName(nameInput);
                    setNameSaved(true);
                  }}
                  className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  {nameSaved ? "Saved ✓" : "Save Name"}
                </button>
              </div>
              <p><strong>Email:</strong> {user.emailMasked}</p>
              <p><strong>Phone:</strong> {user.phoneMasked}</p>
              <p><strong>Terms Accepted:</strong> {user.termsVersion} on {formatDateWib(user.termsAcceptedAt)}</p>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
              <h3 className="text-[15px] font-bold">Attached Masked Payment Methods</h3>
              {attachedPayments.length === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)]">No linked payment references.</p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
                  {attachedPayments.map((p) => (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono font-semibold">{p.maskedRef}</p>
                        <p className="text-[11px] font-mono text-[var(--text-muted)]">
                          Linked {formatDateWib(p.linkedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => unlinkPaymentRef(p.id)}
                        className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer"
                      >
                        Unlink
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <select
                  aria-label="Payment channel to link"
                  value={newPayChannel}
                  onChange={(e) => setNewPayChannel(e.target.value as PaymentChannel)}
                  className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
                >
                  <option value="gopay">GoPay</option>
                  <option value="ovo">OVO</option>
                  <option value="dana">DANA</option>
                  <option value="va_bca">BCA VA Alias</option>
                </select>
                <input
                  aria-label="Last 4 digits alias"
                  value={newPayDigits}
                  onChange={(e) => setNewPayDigits(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="Last 4 digits"
                  className="w-[110px] h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px]"
                />
                <button
                  type="button"
                  onClick={() => linkPaymentRef(newPayChannel, newPayDigits)}
                  className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                >
                  Link Masked Ref
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </ProfileDashboardLayout>
  );
}
