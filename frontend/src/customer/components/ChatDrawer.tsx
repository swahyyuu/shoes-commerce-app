import { MessageCircle, Send, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLocation, useNavigate } from "react-router-dom";
import { formatDateWib } from "@common/format";
import { useCustomer } from "../context/CustomerContext";

interface ChatDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contextProductName?: string | null;
}

export function ChatDrawer({
  open,
  onOpenChange,
  contextProductName,
}: ChatDrawerProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    liveMode,
    authStatus,
    activeResponders,
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
  } = useCustomer();

  const isHiddenRoute =
    location.pathname.startsWith("/checkout") ||
    location.pathname.startsWith("/pay/");

  const handleOpen = () => {
    if (authStatus !== "authenticated") {
      navigate("/login?next=%2Fchat");
      return;
    }
    onOpenChange(true);
  };

  const handleSend = () => {
    const trimmed = chatDraft.trim();
    if (!trimmed) return;
    sendChatMessage(trimmed, contextProductName ?? undefined);
  };

  const visibleMessages = authStatus === "authenticated" ? chatMessages : [];

  return (
    <>
      {!isHiddenRoute && !open && (
        <button
          type="button"
          onClick={handleOpen}
          data-testid="chat-staff-pill"
          className="no-print fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 h-11 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[13px] font-semibold hover:bg-[var(--bg-muted)] transition-colors cursor-pointer"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          <MessageCircle
            className="w-4 h-4 text-[var(--brand-primary)]"
            aria-hidden="true"
          />
          Chat Staff
          {authStatus === "authenticated" && (
            <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[11px] font-mono-num">
              {visibleMessages.filter((m) => m.senderRole === "staff").length}
            </span>
          )}
        </button>
      )}

      <AnimatePresence>
        {open && authStatus === "authenticated" && (
          <>
            <motion.div
              key="chat-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => onOpenChange(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45"
            />
            <motion.aside
              key="chat-panel"
              role="dialog"
              aria-modal="true"
              aria-label="Live Staff Chat"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
              className="fixed top-0 right-0 bottom-0 z-50 w-full sm:w-[400px] bg-[var(--bg-elevated)] border-l border-[var(--border-strong)] flex flex-col"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="h-16 px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-surface)]">
                <div>
                  <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Live Support Chat
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full bg-[#16A34A]"
                      aria-hidden="true"
                    />
                    Active:{" "}
                    {liveMode
                      ? activeResponders.length > 0
                        ? activeResponders.map((r) => `${r.displayName} (${r.roleLabel})`).join(", ")
                        : "Support team online"
                      : "Budi Santoso, Rina Putri"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Close chat drawer"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {contextProductName && (
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-secondary)]">
                  Asking about:{" "}
                  <strong className="text-[var(--text-primary)]">
                    {contextProductName}
                  </strong>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {visibleMessages.map((m) => {
                  const isMe = m.senderRole === "customer";
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                    >
                      <span className="text-[11px] text-[var(--text-muted)] mb-1">
                        {isMe
                          ? `You · ${formatDateWib(m.at, true)}`
                          : `${m.senderName} · ${m.roleLabel ?? "Staff"} · ${formatDateWib(m.at, true)}`}
                      </span>
                      <div
                        className={`max-w-[85%] rounded-[var(--radius-lg)] px-3.5 py-2.5 text-[13px] leading-relaxed ${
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

              <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center gap-2">
                <input
                  type="text"
                  value={chatDraft}
                  onChange={(e) => setChatDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSend();
                  }}
                  placeholder="Ask about sizing, stock, or shipping..."
                  aria-label="Chat message draft"
                  className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  aria-label="Send chat message"
                  className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
