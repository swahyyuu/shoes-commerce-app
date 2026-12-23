import { ArrowRight, LifeBuoy, MessageCircle } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  STOREFRONT_FAQS,
  SUPPORT_FAQ_CATEGORIES,
  SupportFaqAccordion,
  type SupportFaqItem,
} from "../components/SupportFaqAccordion";

export function SupportPage() {
  const [activeCategory, setActiveCategory] = useState<SupportFaqItem["category"] | "all">("all");

  const visibleCategories =
    activeCategory === "all"
      ? SUPPORT_FAQ_CATEGORIES
      : SUPPORT_FAQ_CATEGORIES.filter((c) => c.id === activeCategory);

  return (
    <div className="mx-auto max-w-[980px] px-4 sm:px-6 py-8 sm:py-12 space-y-8 route-fade-in">
      <header className="space-y-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-peach)] border border-[var(--border-strong)] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-primary)]">
          <LifeBuoy className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
          Customer Support
        </span>
        <h1 className="font-display text-[32px] sm:text-[40px] font-bold tracking-[-0.02em] leading-tight text-[var(--text-primary)]">
          Support &amp; FAQ
        </h1>
        <p className="text-[14px] sm:text-[15px] text-[var(--text-secondary)] max-w-2xl leading-relaxed">
          Clear answers on ordering, nationwide shipping, 7-day easy exchanges, payment rails, and account security.
        </p>
      </header>

      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Filter support FAQ categories"
      >
        <button
          type="button"
          onClick={() => setActiveCategory("all")}
          aria-pressed={activeCategory === "all"}
          className={`h-9 px-4 rounded-full text-[12.5px] font-semibold transition-colors cursor-pointer ${
            activeCategory === "all"
              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
              : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          }`}
        >
          All Topics
        </button>
        {SUPPORT_FAQ_CATEGORIES.map((cat) => {
          const active = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              aria-pressed={active}
              className={`h-9 px-4 rounded-full text-[12.5px] font-semibold transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      <div className="space-y-8">
        {visibleCategories.map((cat) => {
          const items = STOREFRONT_FAQS.filter((f) => f.category === cat.id);
          return (
            <section key={cat.id} aria-labelledby={`faq-cat-${cat.id}`} className="space-y-3">
              <h2
                id={`faq-cat-${cat.id}`}
                className="font-display text-[20px] font-bold text-[var(--text-primary)]"
              >
                {cat.label}
              </h2>
              <SupportFaqAccordion items={items} defaultOpenFirst={cat.id === visibleCategories[0]?.id} />
            </section>
          );
        })}
      </div>

      <section className="rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-[18px] font-bold text-[var(--text-primary)]">
            Need help with a specific order?
          </h2>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Submit a support inquiry or chat live with our team about sizing, stock, or 7-day exchanges.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to="/chat"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors"
          >
            <MessageCircle className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
            Live Chat
          </Link>
          <Link
            to="/help"
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold transition-colors"
          >
            Submit Inquiry
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}
