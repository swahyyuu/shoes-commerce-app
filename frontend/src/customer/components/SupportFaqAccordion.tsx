import { ChevronDown } from "lucide-react";

export interface SupportFaqItem {
  id: string;
  category: "ordering" | "shipping" | "exchanges" | "payments" | "account";
  question: string;
  answer: string;
}

export const SUPPORT_FAQ_CATEGORIES: Array<{
  id: SupportFaqItem["category"];
  label: string;
}> = [
  { id: "ordering", label: "Ordering" },
  { id: "shipping", label: "Shipping" },
  { id: "exchanges", label: "7-Day Exchanges" },
  { id: "payments", label: "Payments" },
  { id: "account", label: "Account & Security" },
];

export const STOREFRONT_FAQS: SupportFaqItem[] = [
  {
    id: "faq-ordering-size",
    category: "ordering",
    question: "How do I pick the right EU size?",
    answer:
      "Measure heel-to-toe length in centimeters and add 0.5 cm for everyday socks. Every product page includes EU, US, UK, and CM conversions.",
  },
  {
    id: "faq-ordering-stock",
    category: "ordering",
    question: "How long are items reserved during checkout?",
    answer:
      "Sizes are reserved for 30 minutes once you place an order. Unpaid orders expire automatically and return stock and coupons to the catalog.",
  },
  {
    id: "faq-shipping-couriers",
    category: "shipping",
    question: "Which couriers deliver nationwide?",
    answer:
      "We dispatch from Jakarta via JNE (REG/YES), SiCepat (REG/BEST), J&T Express (EZ), and AnterAja. Same-day Jakarta options appear at checkout when eligible.",
  },
  {
    id: "faq-shipping-free",
    category: "shipping",
    question: "Do orders include free shipping?",
    answer:
      "Promotional free shipping runs across Indonesia on qualifying drops. Any courier fee is shown transparently in integer Rupiah before you confirm.",
  },
  {
    id: "faq-exchanges-7day",
    category: "exchanges",
    question: "What is the 7-day exchange policy?",
    answer:
      "You can request a size exchange or return within 7 days of delivery from your Order Detail page. Pairs must be unworn in their original box with photos attached.",
  },
  {
    id: "faq-payments-methods",
    category: "payments",
    question: "Which payment rails are supported?",
    answer:
      "We support Bank Transfer Virtual Accounts, QRIS, GoPay, OVO, and DANA. Active promo codes like ALPHA10 apply once per order (min. Rp 500.000).",
  },
  {
    id: "faq-account-security",
    category: "account",
    question: "How is my account protected?",
    answer:
      "Accounts use 6-digit PIN login with 5-attempt lockout protection, dormant-account Email OTP verification, active device revocation, and privacy export controls.",
  },
];

interface SupportFaqAccordionProps {
  items: SupportFaqItem[];
  compact?: boolean;
  defaultOpenFirst?: boolean;
}

export function SupportFaqAccordion({
  items,
  compact = false,
  defaultOpenFirst = false,
}: SupportFaqAccordionProps) {
  return (
    <div
      className={
        compact
          ? "space-y-1.5"
          : "rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)]"
      }
    >
      {items.map((item, idx) => (
        <details
          key={item.id}
          open={defaultOpenFirst && idx === 0}
          className={
            compact
              ? "group rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-3 py-2"
              : "group px-5 py-4"
          }
        >
          <summary
            className={`list-none flex items-center justify-between gap-3 cursor-pointer font-semibold text-[var(--text-primary)] ${
              compact ? "text-[12.5px] leading-snug" : "text-[14px]"
            }`}
          >
            <span>{item.question}</span>
            <ChevronDown
              className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180 ${
                compact ? "w-3.5 h-3.5" : "w-4 h-4"
              }`}
              aria-hidden="true"
            />
          </summary>
          <p
            className={`text-[var(--text-secondary)] leading-relaxed ${
              compact ? "mt-1.5 text-[12px]" : "mt-2.5 text-[13.5px]"
            }`}
          >
            {item.answer}
          </p>
        </details>
      ))}
    </div>
  );
}
