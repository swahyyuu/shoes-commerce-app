import { ChevronDown, Download, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  StatusBadge,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { ThemeToggle } from "@common/components/ThemeToggle";
import { formatDateWib } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  CUSTOMER_CHAT_MESSAGES,
  CUSTOMER_PERSONAS_SAFE,
  HELP_FAQS,
  SEED_PRODUCTS,
} from "../data/mockData";
import { ProductCard } from "../components/ProductCard";

export function WishlistPage({
  wishlist,
  onToggleWishlist,
}: {
  wishlist: string[];
  onToggleWishlist: (id: string) => void;
}) {
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const saved = SEED_PRODUCTS.filter((p) => wishlist.includes(p.id));

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] sm:text-[32px] font-bold">Wishlist</h1>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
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
        <section aria-labelledby="wishlist-grid-heading">
          <h2 id="wishlist-grid-heading" className="sr-only">Saved Sneakers</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {saved.map((p) => (
            <ProductCard
              key={p.id}
              product={p}
              wishlisted
              onToggleWishlist={onToggleWishlist}
            />
          ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function HelpPage() {
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [openFaq, setOpenFaq] = useState<string | null>(HELP_FAQS[0]!.id);
  const [ticketSent, setTicketSent] = useState(false);

  const visibleFaqs = HELP_FAQS.filter((f) => {
    if (category !== "all" && f.category !== category) return false;
    if (q.trim() && !f.question.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 space-y-8 pb-12">
      <div>
        <h1 className="text-[28px] sm:text-[32px] font-bold">Help &amp; Support</h1>
        <p className="text-[14px] text-[var(--text-secondary)] mt-1">
          Answers on sizing, Indonesian couriers, sandbox payments, 7-day exchanges, and security.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Search FAQ"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search FAQ..."
          className="flex-1 min-w-[200px] h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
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
        {ticketSent ? (
          <StatusBadge tone="success">
            Ticket TKT-9M4K2P submitted · {formatDateWib(new Date(), true)}
          </StatusBadge>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTicketSent(true);
            }}
            className="space-y-3"
          >
            <input
              required
              aria-label="Support ticket subject"
              placeholder="Subject (e.g., Question about size exchange AUS-8K4P2M)"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
            <textarea
              required
              aria-label="Support ticket description"
              rows={3}
              placeholder="Describe how our team can help..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
            <button
              type="submit"
              className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
            >
              Submit Support Ticket
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

export function ChatPage() {
  return (
    <div className="mx-auto max-w-[900px] px-4 sm:px-6 space-y-5 pb-12">
      <div>
        <h1 className="text-[28px] font-bold">My Support Conversations</h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Every staff reply displays the responder&apos;s real display name &amp; role.
        </p>
      </div>
      <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between">
          <div>
            <p className="text-[14px] font-semibold">Sizing: Compass Gazelle Low Black White</p>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Active Staff: Budi Santoso (Staff), Rina Putri (Manager)
            </p>
          </div>
          <StatusBadge tone="success">Open</StatusBadge>
        </div>
        <div className="p-5 space-y-3">
          {CUSTOMER_CHAT_MESSAGES.map((m) => {
            const isMe = m.senderRole === "customer";
            return (
              <div key={m.id} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                <span className="text-[11px] text-[var(--text-muted)] mb-1">
                  {isMe ? `You · ${formatDateWib(m.at, true)}` : `${m.senderName} · ${m.roleLabel} · ${formatDateWib(m.at, true)}`}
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
      </div>
    </div>
  );
}

const SETTINGS_TABS = [
  { to: "/settings/profile", label: "Profile" },
  { to: "/settings/addresses", label: "Addresses" },
  { to: "/settings/appearance", label: "Appearance" },
  { to: "/settings/security", label: "Devices & Security" },
  { to: "/settings/privacy", label: "Export & Delete" },
];

export function SettingsPage() {
  const location = useLocation();
  const activeTab = location.pathname;
  const user = CUSTOMER_PERSONAS_SAFE;

  return (
    <div className="mx-auto max-w-[1000px] px-4 sm:px-6 space-y-6 pb-12">
      <h1 className="text-[28px] font-bold">Account Settings</h1>
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] pb-3">
        {SETTINGS_TABS.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium ${
              activeTab === t.to
                ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-4">
        {activeTab.includes("appearance") ? (
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[18px] font-bold">Theme Appearance</h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Switch between Warm Cream Light, Warm Obsidian Dark, or OS System.
              </p>
            </div>
            <ThemeToggle />
          </div>
        ) : activeTab.includes("privacy") ? (
          <div className="space-y-4">
            <h2 className="text-[18px] font-bold">Data Export &amp; Account Deletion</h2>
            <button
              type="button"
              className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Export My Data (JSON / CSV · 1 per 24h)
            </button>
            <ValidationSummary
              errors={[
                "Deletion blocked (HTTP 409): active order AUS-8K4P2M is currently Shipped. Complete delivery or close returns first.",
              ]}
            />
            <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <ShieldAlert className="w-4 h-4 text-[var(--status-warning-ink)]" />
              Completed financial rows are anonymized, never hard-deleted.
            </div>
          </div>
        ) : activeTab.includes("security") ? (
          <div className="space-y-3">
            <h2 className="text-[18px] font-bold">Active Devices &amp; Sessions</h2>
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] text-[13px]">
              <div className="p-3.5 flex items-center justify-between">
                <div>
                  <p className="font-semibold">Chrome on Windows 11 · Jakarta</p>
                  <p className="font-mono text-[12px] text-[var(--text-muted)]">
                    Last active {formatDateWib("2026-12-20T11:30:00.000Z", true)}
                  </p>
                </div>
                <StatusBadge tone="success">Current</StatusBadge>
              </div>
              <div className="p-3.5 flex items-center justify-between">
                <div>
                  <p className="font-semibold">Safari on iPhone · Bandung</p>
                  <p className="font-mono text-[12px] text-[var(--text-muted)]">
                    Last active {formatDateWib("2026-12-18T14:20:00.000Z", true)}
                  </p>
                </div>
                <button type="button" className="text-[12px] font-semibold text-[var(--status-danger-ink)] hover:underline cursor-pointer">
                  Revoke Device
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-[14px]">
            <h2 className="text-[18px] font-bold">Profile Summary</h2>
            <p><strong>Name:</strong> {user.fullName}</p>
            <p><strong>Email:</strong> {user.emailMasked}</p>
            <p><strong>Phone:</strong> {user.phoneMasked}</p>
            <p><strong>Terms Accepted:</strong> {user.termsVersion} on {formatDateWib(user.termsAcceptedAt)}</p>
          </div>
        )}
      </section>
    </div>
  );
}
