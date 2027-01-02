import { ArrowLeft, ArrowRight, Bot, MessageCircle, Send, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { StatusBadge } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { resolveProductByRouteParams } from "../data/catalogHelpers";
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const {
    authStatus,
    activeAdminCount,
    products,
    chatThreads,
    activeChatThreadId,
    selectChatThread,
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
  } = useCustomer();

  const [openedThreadId, setOpenedThreadId] = useState<string | null>(null);
  const [composerProduct, setComposerProduct] = useState<ChatProductContext | null>(null);

  const isHiddenRoute =
    location.pathname.startsWith("/checkout") ||
    location.pathname.startsWith("/pay/") ||
    location.pathname.startsWith("/chat");

  const currentPdpProduct = useMemo<ChatProductContext | null>(() => {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts.length !== 2) return null;
    const matched = resolveProductByRouteParams(parts[0], parts[1], products);
    if (!matched) return null;
    const qpColorway = new URLSearchParams(location.search).get("colorway")?.trim() || null;
    return {
      id: matched.id,
      name: matched.name,
      image: matched.images[0] ?? null,
      colorway: qpColorway ?? matched.variants[0]?.colorway ?? null,
    };
  }, [location.pathname, location.search, products]);

  // Only show opened / on-going questions inside the floating bubble (keep 30-day archive on /chat).
  const openThreads = useMemo(
    () =>
      chatThreads.filter(
        (t) => !t.isClosed && t.status !== "closed" && t.closedReason !== "inactivity_30d"
      ),
    [chatThreads]
  );

  useEffect(() => {
    if (!open) {
      setOpenedThreadId(null);
      setComposerProduct(null);
    }
  }, [open]);

  useEffect(() => {
    setOpenedThreadId(null);
    setComposerProduct(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onOpenChange(false);
        window.setTimeout(() => triggerRef.current?.focus(), 0);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const effectiveProduct = contextProduct ?? composerProduct;

  const handleOpen = () => {
    if (authStatus !== "authenticated") {
      navigate("/login?next=%2Fchat");
      return;
    }
    setOpenedThreadId(null);
    setComposerProduct(null);
    onOpenChange(true);
  };

  const handleSelectThread = (threadId: string) => {
    setOpenedThreadId(threadId);
    selectChatThread(threadId);
  };

  const handleStartCurrentProduct = () => {
    if (!currentPdpProduct) return;
    const existing = openThreads.find((t) => t.productId === currentPdpProduct.id);
    if (existing) {
      setComposerProduct(null);
      handleSelectThread(existing.id);
      return;
    }
    setOpenedThreadId(null);
    setComposerProduct(currentPdpProduct);
  };

  const activeThread = !effectiveProduct && openedThreadId
    ? (openThreads.find((t) => t.id === openedThreadId) ?? null)
    : null;

  const matchingOpenForComposer = effectiveProduct
    ? (openThreads.find((t) => t.productId === effectiveProduct.id) ?? null)
    : null;

  useEffect(() => {
    if (!open || authStatus !== "authenticated") return;
    if (matchingOpenForComposer && activeChatThreadId !== matchingOpenForComposer.id) {
      selectChatThread(matchingOpenForComposer.id);
    }
  }, [open, authStatus, matchingOpenForComposer, activeChatThreadId, selectChatThread]);

  // Product-only initiation: composer shown only for product context or selected open product thread.
  const canSendMessage =
    Boolean(effectiveProduct?.id) || Boolean(activeThread?.productId);

  const presenceLabel =
    activeAdminCount > 0
      ? `${activeAdminCount} ${activeAdminCount === 1 ? "admin" : "admins"} active`
      : "No admins online";

  const handleSend = () => {
    const trimmed = chatDraft.trim();
    if (!trimmed || !canSendMessage) return;
    sendChatMessage(trimmed, effectiveProduct ?? null);
  };

  const visibleMessages =
    authStatus === "authenticated" &&
    (activeThread || matchingOpenForComposer)
      ? chatMessages
      : [];

  return (
    <>
      {!isHiddenRoute && !open && (
        <button
          ref={triggerRef}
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
              {openThreads.length}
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
                  onClick={() => {
                    onOpenChange(false);
                    window.setTimeout(() => triggerRef.current?.focus(), 0);
                  }}
                  aria-label="Close chat drawer"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {activeThread && !effectiveProduct && (
                <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <button
                    type="button"
                    onClick={() => setOpenedThreadId(null)}
                    data-testid="chat-drawer-back"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold brand-link hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Back to questions
                  </button>
                </div>
              )}

              {effectiveProduct ? (
                <div
                  data-testid="chat-drawer-context-product"
                  className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-secondary)] flex items-center gap-2.5"
                >
                  {effectiveProduct.image && (
                    <img
                      src={effectiveProduct.image}
                      alt=""
                      className="w-8 h-8 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <span className="block text-[11px] text-[var(--text-muted)]">Asking about product</span>
                    <strong className="text-[var(--text-primary)] truncate block">
                      {effectiveProduct.name}
                    </strong>
                    {effectiveProduct.colorway && (
                      <span
                        data-testid="chat-drawer-context-colorway"
                        className="block text-[11px] text-[var(--text-secondary)] truncate"
                      >
                        Color: {effectiveProduct.colorway}
                      </span>
                    )}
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
              ) : activeThread ? (
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] flex items-center gap-2.5">
                  {activeThread.productImage && (
                    <img
                      src={activeThread.productImage}
                      alt=""
                      className="w-9 h-9 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 shrink-0"
                    />
                  )}
                  <strong className="text-[var(--text-primary)] truncate block">
                    {activeThread.productName ?? "Product Inquiry"}
                  </strong>
                </div>
              ) : null}

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {!effectiveProduct && !activeThread ? (
                  openThreads.length === 0 ? (
                    <div
                      data-testid="chat-drawer-empty"
                      className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3"
                    >
                      <MessageCircle
                        className="w-9 h-9 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                          No open questions
                        </p>
                        <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">
                          {currentPdpProduct
                            ? "Ask our team about EU sizing, stock, or fit for this sneaker."
                            : "View past conversations or check archived replies in Product Live Chat."}
                        </p>
                      </div>
                      {currentPdpProduct ? (
                        <button
                          type="button"
                          onClick={handleStartCurrentProduct}
                          data-testid="chat-drawer-ask-current-product"
                          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer max-w-full"
                        >
                          <span className="truncate">Ask about {currentPdpProduct.name}</span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      ) : (
                        <Link
                          to="/chat"
                          onClick={() => onOpenChange(false)}
                          data-testid="chat-drawer-live-chat-link"
                          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold"
                        >
                          Product Live Chat
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5" data-testid="chat-drawer-open-list">
                      <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Open Questions ({openThreads.length})
                      </p>
                      <div className="space-y-2" role="list" aria-label="Open product chat questions">
                        {openThreads.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => handleSelectThread(t.id)}
                            data-testid={`chat-drawer-thread-${t.id}`}
                            className="w-full text-left p-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] flex items-center gap-3 cursor-pointer transition-colors"
                          >
                            {t.productImage && (
                              <img
                                src={t.productImage}
                                alt=""
                                width={44}
                                height={44}
                                className="w-11 h-11 rounded-[var(--radius-sm)] shoe-mat object-contain shoe-cutout-img p-0.5 shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                                  {t.productName ?? "Product Inquiry"}
                                </p>
                                <StatusBadge tone="info">Open</StatusBadge>
                              </div>
                              <p className="text-[11px] font-mono text-[var(--text-muted)]">
                                {t.lastMessageAtWib}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                ) : visibleMessages.length === 0 ? (
                  <p className="text-[12.5px] text-[var(--text-muted)] text-center py-8">
                    Start the conversation below — ask about sizing, stock, or shipping.
                  </p>
                ) : (
                  visibleMessages.map((m) => {
                    const isMe = m.senderRole === "customer";
                    const isAuto = m.senderRole === "auto_reply" || Boolean(m.isAutoReply);
                    return (
                      <div
                        key={m.id}
                        data-testid={isAuto ? "shop-chat-auto-reply-bubble" : undefined}
                        className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                      >
                        {isAuto ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[10.5px] font-semibold text-[var(--text-primary)]">
                              <Bot className="w-3 h-3" aria-hidden="true" />
                              Auto-Reply
                            </span>
                            <span>Automated · {formatDateWib(m.at, true)}</span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)] mb-1">
                            {isMe
                              ? `You · ${formatDateWib(m.at, true)}`
                              : `${m.senderName} · ${m.roleLabel ?? "Staff"} · ${formatDateWib(m.at, true)}`}
                          </span>
                        )}
                        <div
                          className={`max-w-[85%] rounded-[var(--radius-lg)] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                            isMe
                              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                              : isAuto
                                ? "bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-primary)]"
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
              ) : openThreads.length > 0 ? (
                <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-center">
                  <Link
                    to="/chat"
                    onClick={() => onOpenChange(false)}
                    className="text-[12px] font-semibold brand-link hover:underline"
                  >
                    Open Product Live Chat
                  </Link>
                </div>
              ) : null}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
