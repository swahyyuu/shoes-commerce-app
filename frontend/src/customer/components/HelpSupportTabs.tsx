import { HelpCircle, MessageSquareWarning } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";

type SupportTabId = "ticket" | "faq";

const TABS: Array<{ id: SupportTabId; label: string; icon: typeof HelpCircle }> = [
  { id: "ticket", label: "Support Ticket", icon: MessageSquareWarning },
  { id: "faq", label: "FAQ", icon: HelpCircle },
];

export function HelpSupportTabs({
  idPrefix,
  defaultTab = "ticket",
  ticketPanel,
  faqPanel,
}: {
  idPrefix: string;
  defaultTab?: SupportTabId;
  ticketPanel: ReactNode;
  faqPanel: ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<SupportTabId>(defaultTab);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % TABS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TABS.length - 1;
    else return;
    e.preventDefault();
    const next = TABS[nextIdx]!;
    setActiveTab(next.id);
    document.getElementById(`${idPrefix}-tab-${next.id}`)?.focus();
  };

  return (
    <div className="space-y-5" data-testid="help-support-tabs">
      <div
        role="tablist"
        aria-label="Help and Support sections"
        className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-3"
      >
        {TABS.map((tab, idx) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`${idPrefix}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              data-testid={`support-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`inline-flex items-center gap-2 h-10 px-4 rounded-full text-[13px] font-semibold transition-colors cursor-pointer ${
                selected
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        id={`${idPrefix}-panel-ticket`}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-ticket`}
        hidden={activeTab !== "ticket"}
        tabIndex={0}
      >
        {activeTab === "ticket" && ticketPanel}
      </div>

      <div
        id={`${idPrefix}-panel-faq`}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-faq`}
        hidden={activeTab !== "faq"}
        tabIndex={0}
      >
        {activeTab === "faq" && faqPanel}
      </div>
    </div>
  );
}
