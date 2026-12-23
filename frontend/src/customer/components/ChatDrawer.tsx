import { ArrowRight, MessageCircle, Send, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { formatDateWib } from "@common/format";
import { useCustomer, type ChatProductContext } from "../context/CustomerContext";

interface ChatDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contextProduct?: ChatProductContext | null;
}

export function ChatDrawer({
  open,
  onOpenChange,
  contextProduct,
}: ChatDrawerProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    authStatus,
    activeAdminCount,
    chatThreads,
    activeChatThreadId,
    selectChatThread,
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
  } = useCustomer();

  const isHiddenRoute =
    location.pathname.startsWith("/checkout") ||
    location.pathname.startsWith("/pay/") ||
    location.pathname.startsWith("/chat");

  const handleOpen = () => {
    if (authStatus !== "authenticated") {
      navigate("/login?next=%2Fchat");
      return;
    }
    onOpenChange(true);
  };

  const activeThread =
    chatThreads.find((t) => t.id === activeChatThreadId) ?? null;
  const isActiveClosed =
    !contextProduct && Boolean(activeThread?.isClosed || activeThread?.status === "closed");

  // Product-only initiation: composer shown only for product context or active (non-closed) product thread.
  const canSendMessage =
    Boolean(contextProduct?.id) ||
    (Boolean(activeThread?.productId) && !isActiveClosed);

  const presenceLabel =
    activeAdminCount > 0
      ? `${activeAdminCount} ${activeAdminCount === 1 ? "admin" : "admins"} active`
      : "No admins online";

  const handleSend = () => {
    const trimmed = chatDraft.trim();
    if (!trimmed || !canSendMessage) return;
    sendChatMessage(trimmed, contextProduct ?? null);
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
          Chat Admin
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
              aria-label="Chat Admin"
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
                    Chat Admin
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)] flex items-center gap-1.5" data-testid="chat-drawer-presence">
                    <span
                      className={`w-2 h-2 rounded-full ${activeAdminCount > 0 ? "bg-[#16A34A]" : "bg-[var(--text-muted)]"}`}
                      aria-hidden="true"
                    />
                    {presenceLabel}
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

              {contextProduct ? (
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-secondary)] flex items-center gap-2.5">
                  {contextProduct.image && (
                    <img
                      src={contextProduct.image}
                      alt=""
                      className="w-8 h-8 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <span className="block text-[11px] text-[var(--text-muted)]">Asking about product</span>
                    <strong className="text-[var(--text-primary)] truncate block">
                      {contextProduct.name}
                    </strong>
                  </div>
                </div>
              ) : activeThread?.productPath ? (
                <Link
                  to={activeThread.productPath}
                  onClick={() => onOpenChange(false)}
                  data-testid="chat-drawer-product-link"
                  className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] flex items-center gap-2.5 transition-colors"
                >
                  {activeThread.productImage && (
                    <img
                      src={activeThread.productImage}
                      alt=""
                      className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] text-[var(--text-muted)]">View product page</span>
                    <strong className="text-[var(--text-primary)] truncate block hover:underline">
                      {activeThread.productName ?? "Product Inquiry"}
                    </strong>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                </Link>
              ) : null}

              {!contextProduct && chatThreads.length > 0 && (
                <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Your Product Threads
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {chatThreads.slice(0, 4).map((t) => {
                      const active = t.id === activeChatThreadId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => selectChatThread(t.id)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer truncate max-w-[180px] ${
                            active
                              ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                              : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {t.productName ?? "Product Inquiry"}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {!contextProduct && chatThreads.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3">
                    <MessageCircle
                      className="w-9 h-9 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Product-only Chat Admin
                      </p>
                      <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">
                        Open any sneaker page and click <strong>Chat Admin</strong> to ask about EU sizing, stock, or fit.
                      </p>
                    </div>
                    <Link
                      to="/catalog"
                      onClick={() => onOpenChange(false)}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold"
                    >
                      Browse Catalog
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                ) : (
                  visibleMessages.map((m) => {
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
                  })
                )}
              </div>

              {canSendMessage ? (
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
              ) : isActiveClosed ? (
                <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-center space-y-1">
                  <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Permanently closed after 30 days of inactivity.
                  </p>
                  <Link
                    to={activeThread?.productPath ?? "/catalog"}
                    onClick={() => onOpenChange(false)}
                    className="text-[12px] font-semibold brand-link hover:underline"
                  >
                    {activeThread?.productPath ? "Open product page to ask again" : "Browse Catalog"}
                  </Link>
                </div>
              ) : (
                <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-center">
                  <Link
                    to="/catalog"
                    onClick={() => onOpenChange(false)}
                    className="text-[12px] font-semibold brand-link hover:underline"
                  >
                    Select a product from Catalog to start a new Chat Admin thread
                  </Link>
                </div>
              )}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
