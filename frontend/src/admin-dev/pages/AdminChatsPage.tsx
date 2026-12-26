import {
  Crosshair,
  ExternalLink,
  Info,
  MessageSquare,
  Search,
  Send,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { createAuditEntry } from "../services/opsApi";
import { opsLiveApi, type LiveOpsChatMessage, type LiveOpsChatThreadSummary } from "../services/liveClient";
import { getStaffInitials } from "../utils/opsHelpers";

type ChatFilterTab = "all" | "open" | "unanswered" | "focus" | "resolved";

interface DisplayThread {
  id: string;
  customerName: string;
  topic: string;
  productContext?: string | null;
  productBrand?: string | null;
  productImage?: string | null;
  productPriceIdr?: number | null;
  productPath?: string | null;
  orderLookupCode?: string | null;
  focusStaffId?: string | null;
  focusStaffName?: string | null;
  isUnanswered: boolean;
  status: string;
  unreadCount: number;
  lastMessage: string;
  lastMessageAt: string;
  messages: Array<{
    id: string;
    senderRole: "customer" | "staff";
    senderName: string;
    roleLabel?: string | null;
    text: string;
    at: string;
  }>;
}

function formatTopicLabel(topic: string): string {
  if (topic === "product_inquiry") return "Product inquiry";
  if (topic === "order_support") return "Order support";
  return "General help";
}

function formatStatusTone(status: string): "success" | "info" | "neutral" | "warning" {
  if (status === "open") return "success";
  if (status === "waiting_customer") return "info";
  if (status === "resolved" || status === "closed") return "neutral";
  return "warning";
}

function formatStatusLabel(status: string): string {
  if (status === "waiting_customer") return "Replied";
  if (status === "open") return "Open";
  if (status === "resolved") return "Resolved";
  if (status === "closed") return "Closed";
  return status.replace("_", " ");
}

export function AdminChatsPage() {
  const {
    liveMode,
    role,
    staffUser,
    chatThreads,
    chatReplyDraft,
    setChatReplyDraft,
    sendNamedStaffReply,
    appendAudit,
  } = useOps();

  const canMutate = role !== "developer";

  const [filterTab, setFilterTab] = useState<ChatFilterTab>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(liveMode ? "" : (chatThreads[0]?.id ?? ""));
  const [mockFocusIds, setMockFocusIds] = useState<Record<string, boolean>>({});
  const [mockRepliedIds, setMockRepliedIds] = useState<Record<string, boolean>>({});

  // Live state
  const [liveThreads, setLiveThreads] = useState<LiveOpsChatThreadSummary[]>([]);
  const [liveMessages, setLiveMessages] = useState<LiveOpsChatMessage[]>([]);
  const [liveActiveMeta, setLiveActiveMeta] = useState<LiveOpsChatThreadSummary | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveLoading(true);
    opsLiveApi
      .listChats()
      .then((cRes) => {
        if (!active) return;
        setLiveThreads(cRes.threads);
        setSelectedId((prev) =>
          prev && cRes.threads.some((t) => t.id === prev) ? prev : (cRes.threads[0]?.id ?? "")
        );
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load chat inbox.");
      })
      .finally(() => {
        if (active) setLiveLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode]);

  useEffect(() => {
    if (!liveMode || !selectedId) {
      if (liveMode) {
        setLiveMessages([]);
        setLiveActiveMeta(null);
      }
      return;
    }
    let active = true;
    opsLiveApi
      .getChatThread(selectedId)
      .then((res) => {
        if (!active) return;
        setLiveActiveMeta(res.thread);
        setLiveMessages(res.messages);
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load thread messages.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, selectedId]);

  const allThreads: DisplayThread[] = useMemo(() => {
    if (liveMode) {
      return liveThreads.map((t) => {
        const meta = t.id === selectedId && liveActiveMeta ? liveActiveMeta : t;
        return {
          id: t.id,
          customerName: t.customerName,
          topic: t.topic,
          productContext: meta.productName ?? t.productName ?? null,
          productBrand: meta.productBrand ?? t.productBrand ?? null,
          productImage: meta.productImage ?? t.productImage ?? null,
          productPriceIdr: meta.productPriceIdr ?? t.productPriceIdr ?? null,
          productPath: meta.productPath ?? t.productPath ?? null,
          orderLookupCode: t.orderLookupCode,
          focusStaffId: meta.focusStaffId ?? t.focusStaffId ?? null,
          focusStaffName: meta.focusStaffName ?? t.focusStaffName ?? null,
          isUnanswered: Boolean(t.isUnanswered ?? (t.unreadCount ?? 0) > 0),
          status: t.status,
          unreadCount: t.unreadCount ?? 0,
          lastMessage: t.lastMessage ?? "No messages yet.",
          lastMessageAt: t.lastMessageAt,
          messages:
            t.id === selectedId
              ? liveMessages.map((m) => ({
                  id: m.id,
                  senderRole: m.senderType,
                  senderName: m.senderDisplayName,
                  roleLabel: m.senderRoleLabel,
                  text: m.body,
                  at: m.createdAt,
                }))
              : [],
        };
      });
    }
    return chatThreads.map((t) => {
      const last = t.messages.at(-1);
      const isFocused = Boolean(mockFocusIds[t.id]);
      const isUnanswered = !mockRepliedIds[t.id] && (last ? last.senderRole === "customer" : t.unreadCount > 0);
      const prodName = t.productContext ?? "Air Force 1 Low — Triple White";
      return {
        id: t.id,
        customerName: t.customerName,
        topic: t.topic,
        productContext: prodName,
        productBrand: prodName.split(" ")[0] ?? "AUS",
        productImage: prodName.toLowerCase().includes("compass")
          ? "/shoes-catalog/vans-old-skool/01-hero.webp"
          : "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        productPriceIdr: 1599000,
        productPath: "/imported/nike-air-force-1-low",
        orderLookupCode: t.orderLookupCode,
        focusStaffId: isFocused ? (staffUser?.id ?? "me") : null,
        focusStaffName: isFocused ? (staffUser?.fullName ?? "Me") : null,
        isUnanswered,
        status: t.status,
        unreadCount: isUnanswered ? 1 : 0,
        lastMessage: last?.text ?? t.subject,
        lastMessageAt: last?.at ?? "2026-12-20T11:19:00.000Z",
        messages: t.messages.map((m) => ({
          id: m.id,
          senderRole: m.senderRole,
          senderName: m.senderName,
          roleLabel: m.roleLabel,
          text: m.text,
          at: m.at,
        })),
      };
    });
  }, [liveMode, liveThreads, liveMessages, liveActiveMeta, selectedId, chatThreads, mockFocusIds, mockRepliedIds, staffUser]);

  const counts = useMemo(
    () => ({
      all: allThreads.length,
      open: allThreads.filter((t) => t.status === "open").length,
      unanswered: allThreads.filter((t) => t.isUnanswered).length,
      focus: allThreads.filter((t) => t.focusStaffId && t.focusStaffId === staffUser?.id).length,
      resolved: allThreads.filter((t) => t.status === "resolved" || t.status === "closed").length,
    }),
    [allThreads, staffUser?.id]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allThreads.filter((t) => {
      if (filterTab === "open" && t.status !== "open") return false;
      if (filterTab === "unanswered" && !t.isUnanswered) return false;
      if (filterTab === "focus" && (!t.focusStaffId || t.focusStaffId !== staffUser?.id)) return false;
      if (filterTab === "resolved" && t.status !== "resolved" && t.status !== "closed") return false;
      if (
        q &&
        !t.customerName.toLowerCase().includes(q) &&
        !t.lastMessage.toLowerCase().includes(q) &&
        !(t.productContext ?? "").toLowerCase().includes(q) &&
        !(t.orderLookupCode ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allThreads, filterTab, search, staffUser?.id]);

  const activeThread = filteredThreads.find((t) => t.id === selectedId) ?? filteredThreads[0] ?? null;
  const isActiveFocusedByMe = Boolean(activeThread?.focusStaffId && activeThread.focusStaffId === staffUser?.id);

  const handleToggleFocus = async () => {
    if (!activeThread || !canMutate || busy) return;
    const nextFocus = !isActiveFocusedByMe;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        await opsLiveApi.patchChat(activeThread.id, { focusMode: nextFocus });
        setLiveThreads((prev) =>
          prev.map((t) =>
            t.id === activeThread.id
              ? {
                  ...t,
                  focusStaffId: nextFocus ? (staffUser?.id ?? null) : null,
                  focusStaffName: nextFocus ? (staffUser?.fullName ?? null) : null,
                }
              : t
          )
        );
        setLiveActiveMeta((prev) =>
          prev
            ? {
                ...prev,
                focusStaffId: nextFocus ? (staffUser?.id ?? null) : null,
                focusStaffName: nextFocus ? (staffUser?.fullName ?? null) : null,
              }
            : prev
        );
      } else {
        setMockFocusIds((prev) => ({ ...prev, [activeThread.id]: nextFocus }));
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              nextFocus ? "CHAT_FOCUSED" : "CHAT_UNFOCUSED",
              staffUser,
              activeThread.id,
              `focus: ${!nextFocus}`,
              `focus: ${nextFocus}`
            )
          );
        }
      }
      setToast(nextFocus ? "Added to your Focus Chat tab (logged in Chat Audit)." : "Released from Focus Mode.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update Focus Mode.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !chatReplyDraft.trim() || !canMutate || busy) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      if (liveMode) {
        const res = await opsLiveApi.replyToChat(activeThread.id, chatReplyDraft.trim());
        setLiveMessages((prev) => [...prev, res.message]);
        setLiveThreads((prev) =>
          prev.map((t) =>
            t.id === activeThread.id
              ? {
                  ...t,
                  status: "waiting_customer",
                  isUnanswered: false,
                  unreadCount: 0,
                  lastMessage: res.message.body,
                  lastMessageAt: res.message.createdAt,
                }
              : t
          )
        );
        setChatReplyDraft("");
      } else {
        sendNamedStaffReply(activeThread.id, chatReplyDraft);
        setMockRepliedIds((prev) => ({ ...prev, [activeThread.id]: true }));
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              "CHAT_REPLIED",
              staffUser,
              activeThread.id,
              "unanswered",
              "waiting_customer"
            )
          );
        }
      }
      setToast(`Reply sent as ${staffUser?.fullName ?? "Staff"} (logged in Chat Audit).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send reply.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="ops-chats-inbox">
      {/* Header — Export Transcripts, Chat Settings & top-right admin dropdown REMOVED per v1.7.0 FR-add-12 */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Customer Chat Inbox
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Respond to live product inquiries, claim conversations in Focus Mode, and track every action in Chat Audit.
          </p>
        </div>
        {!canMutate && <StatusBadge tone="info">Developer Read-Only Audit</StatusBadge>}
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      {/* Taller Chat Viewport (min-h-[640px] / calc(100vh-220px)) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch h-[calc(100vh-220px)] min-h-[640px]">
        {/* Left Conversation Queue */}
        <aside
          aria-label="Conversation queue"
          className="lg:col-span-5 xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col overflow-hidden"
        >
          <div className="p-3.5 border-b border-[var(--border-subtle)] space-y-3">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search conversations or customers"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, product, or order..."
                className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
              />
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter conversations">
              {(
                [
                  { id: "all", label: "All", count: counts.all },
                  { id: "open", label: "Open", count: counts.open },
                  { id: "unanswered", label: "Unanswered", count: counts.unanswered },
                  { id: "focus", label: "Focus Mode", count: counts.focus },
                  { id: "resolved", label: "Resolved", count: counts.resolved },
                ] as const
              ).map((t) => {
                const active = filterTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`chats-filter-${t.id}`}
                    onClick={() => setFilterTab(t.id)}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--brand-soft)] text-[var(--brand-link-aa)] border border-[var(--brand-primary-aa)]/40"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {t.label} ({t.count})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {liveLoading ? (
              <p className="p-6 text-center text-[13px] text-[var(--text-muted)]">Loading conversations...</p>
            ) : filteredThreads.length === 0 ? (
              <p className="p-6 text-center text-[13px] text-[var(--text-muted)]">
                {filterTab === "focus"
                  ? "No chats claimed in Focus Mode yet."
                  : "No conversations match filters."}
              </p>
            ) : (
              filteredThreads.map((th) => {
                const active = activeThread?.id === th.id;
                return (
                  <button
                    key={th.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`chat-thread-${th.id}`}
                    onClick={() => setSelectedId(th.id)}
                    className={`w-full text-left p-3.5 flex items-start gap-3 cursor-pointer transition-colors ${
                      active ? "bg-[var(--brand-soft)]/70" : "hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <span className="relative w-9 h-9 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11.5px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      {getStaffInitials(th.customerName)}
                      {th.isUnanswered && (
                        <span
                          aria-label="Unanswered message"
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[var(--brand-primary-aa)] border-2 border-[var(--bg-elevated)]"
                        />
                      )}
                    </span>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                          {th.customerName}
                        </span>
                        <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                          {formatDateWib(th.lastMessageAt, false)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {th.isUnanswered ? (
                          <StatusBadge tone="danger">Unanswered</StatusBadge>
                        ) : (
                          <StatusBadge tone={formatStatusTone(th.status)}>
                            {formatStatusLabel(th.status)}
                          </StatusBadge>
                        )}
                        {th.focusStaffId && (
                          <StatusBadge tone="info">Focus</StatusBadge>
                        )}
                      </div>
                      <p className="text-[11.5px] text-[var(--text-muted)] truncate">{th.lastMessage}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Thread Detail Pane */}
        <section
          aria-label="Active conversation detail"
          className="lg:col-span-7 xl:col-span-8 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col overflow-hidden"
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[var(--text-muted)] gap-2">
              <MessageSquare className="w-8 h-8 opacity-40" aria-hidden="true" />
              <p className="text-[13px]">Select a conversation to view messages and product context.</p>
            </div>
          ) : (
            <>
              <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0">
                      {getStaffInitials(activeThread.customerName)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[16px] font-bold text-[var(--text-primary)] truncate">
                          {activeThread.customerName}
                        </h2>
                        {activeThread.isUnanswered ? (
                          <StatusBadge tone="danger">Unanswered</StatusBadge>
                        ) : (
                          <StatusBadge tone={formatStatusTone(activeThread.status)}>
                            {formatStatusLabel(activeThread.status)}
                          </StatusBadge>
                        )}
                      </div>
                      <p className="text-[12px] text-[var(--text-muted)] truncate">
                        {formatTopicLabel(activeThread.topic)}
                        {activeThread.orderLookupCode ? ` · Order ${activeThread.orderLookupCode}` : ""}
                      </p>
                    </div>
                  </div>

                  {canMutate && (
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="chats-focus-toggle-btn"
                      onClick={() => void handleToggleFocus()}
                      className={`h-8 px-3 rounded-[var(--radius-md)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border ${
                        isActiveFocusedByMe
                          ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                          : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                      {isActiveFocusedByMe ? "Release Focus" : "Focus Chat"}
                    </button>
                  )}
                </div>

                {/* Clickable Attached Product Card with WebP Thumbnail */}
                {activeThread.productContext && (
                  <a
                    href={activeThread.productPath ? `http://127.0.0.1:5173${activeThread.productPath}` : "http://127.0.0.1:5173/catalog"}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="chat-attached-product-card"
                    className="flex items-center gap-3 p-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--brand-primary-aa)]/50 transition-colors"
                  >
                    <img
                      src={activeThread.productImage ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                      alt={activeThread.productContext}
                      width={48}
                      height={48}
                      className="w-12 h-12 rounded-[var(--radius-sm)] shoe-mat object-contain border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        {activeThread.productBrand ?? "Attached Product"}
                      </p>
                      <p className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                        {activeThread.productContext}
                      </p>
                      {activeThread.productPriceIdr !== null && activeThread.productPriceIdr !== undefined && (
                        <p className="text-[12px] font-mono-num font-semibold text-[var(--brand-link-aa)]">
                          {formatIdr(activeThread.productPriceIdr)}
                        </p>
                      )}
                    </div>
                    <ExternalLink className="w-4 h-4 text-[var(--text-muted)] shrink-0 mr-1" aria-hidden="true" />
                  </a>
                )}
              </div>

              <div
                tabIndex={0}
                role="log"
                aria-label="Conversation messages"
                className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4"
              >
                {activeThread.messages.length === 0 ? (
                  <p className="text-[13px] text-[var(--text-muted)] text-center py-8">
                    No messages in this thread yet.
                  </p>
                ) : (
                  activeThread.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`max-w-[85%] ${m.senderRole === "staff" ? "ml-auto" : "mr-auto"}`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px] text-[var(--text-muted)] mb-1 px-1">
                        <span className="font-semibold text-[var(--text-secondary)]">
                          {m.senderName} · {m.senderRole === "staff" ? (m.roleLabel || "Staff") : "Customer"}
                        </span>
                        <span className="font-mono">{formatDateWib(m.at, true)}</span>
                      </div>
                      <div
                        className={`rounded-[var(--radius-lg)] px-4 py-3 text-[13px] leading-relaxed border ${
                          m.senderRole === "staff"
                            ? "bg-[var(--bg-peach-soft)] border-[var(--border-strong)] text-[var(--text-primary)]"
                            : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Role-gated composer */}
              <div className="p-4 border-t border-[var(--border-subtle)] space-y-2.5 bg-[var(--bg-surface)]/40">
                {!canMutate ? (
                  <>
                    <div
                      data-testid="chats-developer-readonly-notice"
                      className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
                    >
                      <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>
                        Developer Audit Mode: Read-only view of customer chat threads. Replies require Basic Admin or Admin Manager role.
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled
                        aria-label="Reply disabled in Developer view"
                        placeholder="Reply disabled in Developer view"
                        className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[13px] opacity-60 cursor-not-allowed"
                      />
                      <button
                        type="button"
                        disabled
                        aria-label="Send disabled"
                        className="h-10 w-10 rounded-[var(--radius-md)] bg-[var(--bg-muted)] text-[var(--text-muted)] flex items-center justify-center cursor-not-allowed"
                      >
                        <Send className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : (
                  <form onSubmit={handleSendReply} className="flex gap-2">
                    <input
                      type="text"
                      aria-label="Staff reply message"
                      data-testid="chats-reply-input"
                      value={chatReplyDraft}
                      onChange={(e) => setChatReplyDraft(e.target.value)}
                      placeholder={`Reply as ${staffUser?.fullName ?? "Staff"}...`}
                      className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                    />
                    <button
                      type="submit"
                      disabled={busy || !chatReplyDraft.trim()}
                      data-testid="chats-reply-send"
                      className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      Send
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
