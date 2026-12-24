import {
  Download,
  Info,
  MessageSquare,
  Plus,
  Search,
  Send,
  Settings,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { useOps } from "../context/OpsContext";
import {
  SEED_CUSTOMER_PERSONAS,
  type OpsChatThread,
} from "../data/mockData";
import { opsLiveApi, type LiveOpsChatMessage, type LiveOpsChatThreadSummary } from "../services/liveClient";
import { buildCsv, downloadCsvFile as downloadCsv } from "../utils/csv";
import { getStaffInitials } from "../utils/opsHelpers";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

type ChatFilterTab = "all" | "open" | "unassigned" | "resolved";

interface ChatSettingsState {
  autoCloseInactiveDays: number;
  defaultAssignmentMode: "manual" | "round_robin";
  requireProductContext: boolean;
  greetingMessage: string;
}

const DEFAULT_CHAT_SETTINGS: ChatSettingsState = {
  autoCloseInactiveDays: 30,
  defaultAssignmentMode: "manual",
  requireProductContext: true,
  greetingMessage: "Hi! An Alpha Operations specialist will reply shortly.",
};

interface DisplayThread {
  id: string;
  customerName: string;
  topic: string;
  productContext?: string | null;
  orderLookupCode?: string | null;
  assignedStaffId?: string | null;
  assignedStaffName?: string | null;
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
  if (status === "waiting_customer") return "Assigned";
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
  } = useOps();

  const canMutate = role !== "developer";
  const roleDisplay =
    role === "admin_manager" ? "Admin Manager" : role === "developer" ? "Developer" : "Staff";

  const [filterTab, setFilterTab] = useState<ChatFilterTab>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(liveMode ? "" : (chatThreads[0]?.id ?? ""));
  const [mockExtraThreads, setMockExtraThreads] = useState<OpsChatThread[]>([]);
  const [mockAssignMap, setMockAssignMap] = useState<Record<string, string | null>>({});

  // Live state
  const [liveThreads, setLiveThreads] = useState<
    Array<LiveOpsChatThreadSummary & { productName?: string | null; assignedStaffName?: string | null; unreadCount?: number }>
  >([]);
  const [liveMessages, setLiveMessages] = useState<LiveOpsChatMessage[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string; role: string }>>([]);

  // Settings & New Conversation modals
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<ChatSettingsState>(DEFAULT_CHAT_SETTINGS);
  const [settingsDraft, setSettingsDraft] = useState<ChatSettingsState>(DEFAULT_CHAT_SETTINGS);
  const [settingsConfirmOpen, setSettingsConfirmOpen] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [newDraft, setNewDraft] = useState({
    customerId: SEED_CUSTOMER_PERSONAS[0]!.id,
    topic: "product_inquiry" as "product_inquiry" | "order_support" | "general_help",
    orderLookupCode: "",
    initialMessage: "",
  });
  const [newConfirmOpen, setNewConfirmOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLiveLoading(true);
    Promise.all([opsLiveApi.listChats(), opsLiveApi.getChatStaffOptions(), opsLiveApi.getChatSettings()])
      .then(([cRes, sRes, cfgRes]) => {
        if (!active) return;
        setLiveThreads(cRes.threads);
        setStaffOptions(sRes.staff);
        setSettings(cfgRes.settings);
        setSettingsDraft(cfgRes.settings);
        setSelectedId((prev) =>
          prev && cRes.threads.some((t) => t.id === prev) ? prev : (cRes.threads[0]?.id ?? "")
        );
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load chat inbox.");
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
      if (liveMode) setLiveMessages([]);
      return;
    }
    let active = true;
    opsLiveApi
      .getChatThread(selectedId)
      .then((res) => {
        if (active) setLiveMessages(res.messages);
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
      return liveThreads.map((t) => ({
        id: t.id,
        customerName: t.customerName,
        topic: t.topic,
        productContext: t.productName,
        orderLookupCode: t.orderLookupCode,
        assignedStaffId: t.assignedStaffId,
        assignedStaffName: t.assignedStaffName,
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
      }));
    }
    return [...mockExtraThreads, ...chatThreads].map((t) => {
      const assignedId = mockAssignMap[t.id] ?? (t.status === "waiting_customer" ? "assigned_mock" : null);
      const last = t.messages.at(-1);
      return {
        id: t.id,
        customerName: t.customerName,
        topic: t.topic,
        productContext: t.productContext,
        orderLookupCode: t.orderLookupCode,
        assignedStaffId: assignedId,
        assignedStaffName: assignedId ? "Assigned Staff" : null,
        status: t.status,
        unreadCount: t.unreadCount,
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
  }, [liveMode, liveThreads, liveMessages, selectedId, mockExtraThreads, chatThreads, mockAssignMap]);

  const counts = useMemo(
    () => ({
      all: allThreads.length,
      open: allThreads.filter((t) => t.status === "open").length,
      unassigned: allThreads.filter((t) => !t.assignedStaffId && t.status !== "resolved" && t.status !== "closed").length,
      resolved: allThreads.filter((t) => t.status === "resolved" || t.status === "closed").length,
    }),
    [allThreads]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allThreads.filter((t) => {
      if (filterTab === "open" && t.status !== "open") return false;
      if (filterTab === "unassigned" && (t.assignedStaffId || t.status === "resolved" || t.status === "closed")) {
        return false;
      }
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
  }, [allThreads, filterTab, search]);

  const activeThread =
    filteredThreads.find((t) => t.id === selectedId) ?? filteredThreads[0] ?? null;

  const handleExport = async () => {
    setErrorMsg(null);
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportChatsCsv();
        downloadCsv("aus-chat-transcripts.csv", csv);
      } else {
        const rows = allThreads.flatMap((t) =>
          t.messages.map((m) => [
            t.id,
            t.customerName,
            t.topic,
            t.orderLookupCode ?? "",
            t.status,
            m.senderRole,
            m.senderName,
            m.roleLabel ?? "",
            m.text,
            formatDateWib(m.at, true),
          ])
        );
        downloadCsv(
          "aus-chat-transcripts.csv",
          buildCsv(
            ["thread_id", "customer", "topic", "order_code", "status", "sender_type", "sender_name", "role", "message", "sent_wib"],
            rows
          )
        );
      }
      setToast("Transcripts exported (formula-safe CSV).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to export transcripts.");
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
              ? { ...t, status: "waiting_customer", unreadCount: 0, lastMessage: res.message.body, lastMessageAt: res.message.createdAt }
              : t
          )
        );
        setChatReplyDraft("");
      } else {
        sendNamedStaffReply(activeThread.id, chatReplyDraft);
        setMockAssignMap((prev) => ({ ...prev, [activeThread.id]: staffUser?.id ?? "staff" }));
      }
      setToast(`Reply sent as ${staffUser?.fullName ?? "Staff"}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send reply.");
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (assigneeId: string) => {
    if (!activeThread || !canMutate) return;
    if (liveMode) {
      try {
        await opsLiveApi.patchChat(activeThread.id, {
          assignedStaffId: assigneeId || null,
        });
        const match = staffOptions.find((s) => s.id === assigneeId);
        setLiveThreads((prev) =>
          prev.map((t) =>
            t.id === activeThread.id
              ? { ...t, assignedStaffId: assigneeId || null, assignedStaffName: match?.fullName ?? null }
              : t
          )
        );
        setToast("Conversation assignment updated.");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to assign conversation.");
      }
    } else {
      setMockAssignMap((prev) => ({ ...prev, [activeThread.id]: assigneeId || null }));
      setToast("Conversation assignment updated.");
    }
  };

  const handleCommitSettings = async (token: string) => {
    setSettingsConfirmOpen(false);
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        await opsLiveApi.updateChatSettings(settingsDraft, token);
      }
      setSettings(settingsDraft);
      setSettingsOpen(false);
      setToast("Chat settings saved (CHAT-SETTINGS audited).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save chat settings.");
    } finally {
      setBusy(false);
    }
  };

  const handleCommitNewChat = async (token: string) => {
    setNewConfirmOpen(false);
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.createChat(
          {
            customerId: newDraft.customerId,
            topic: newDraft.topic,
            orderLookupCode: newDraft.orderLookupCode.trim() || null,
            initialMessage: newDraft.initialMessage.trim() || undefined,
          },
          token
        );
        const listRes = await opsLiveApi.listChats();
        setLiveThreads(listRes.threads);
        const createdId = String((res.thread as { id?: string }).id ?? "");
        if (createdId) setSelectedId(createdId);
      } else {
        const cust = SEED_CUSTOMER_PERSONAS.find((c) => c.id === newDraft.customerId) ?? SEED_CUSTOMER_PERSONAS[0]!;
        const id = `cht_new_${Date.now()}`;
        const nowIso = new Date().toISOString();
        setMockExtraThreads((prev) => [
          {
            id,
            customerName: cust.fullName,
            topic: newDraft.topic,
            subject: newDraft.orderLookupCode || formatTopicLabel(newDraft.topic),
            status: "waiting_customer",
            unreadCount: 0,
            orderLookupCode: newDraft.orderLookupCode || undefined,
            messages: newDraft.initialMessage.trim()
              ? [
                  {
                    id: `cmsg_${Date.now()}`,
                    senderRole: "staff",
                    senderName: staffUser?.fullName ?? "Staff",
                    roleLabel: role === "admin_manager" ? "Manager" : "Staff",
                    at: nowIso,
                    text: newDraft.initialMessage.trim(),
                  },
                ]
              : [],
          },
          ...prev,
        ]);
        setSelectedId(id);
      }
      setNewOpen(false);
      setNewDraft({
        customerId: SEED_CUSTOMER_PERSONAS[0]!.id,
        topic: "product_inquiry",
        orderLookupCode: "",
        initialMessage: "",
      });
      setToast("New customer conversation created.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create conversation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="ops-chats-inbox">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Customer Chat Inbox
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Manage customer support conversations with named staff attribution and interaction history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <button
            type="button"
            data-testid="chats-export-btn"
            onClick={() => void handleExport()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export Transcripts
          </button>
          <button
            type="button"
            data-testid="chats-settings-btn"
            onClick={() => {
              setSettingsDraft(settings);
              setSettingsOpen(true);
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
            Chat Settings
          </button>
          {canMutate && (
            <button
              type="button"
              data-testid="chats-new-btn"
              onClick={() => setNewOpen(true)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              New Conversation
            </button>
          )}
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[540px]">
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
                placeholder="Search conversations or customers..."
                className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
              />
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter conversations by status">
              {(
                [
                  { id: "all", label: "All", count: counts.all },
                  { id: "open", label: "Open", count: counts.open },
                  { id: "unassigned", label: "Unassigned", count: counts.unassigned },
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
                    className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold cursor-pointer transition-colors ${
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
              <p className="p-6 text-center text-[13px] text-[var(--text-muted)]">No conversations match filters.</p>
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
                      {th.unreadCount > 0 && (
                        <span
                          aria-label="Unread message"
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-600 border-2 border-[var(--bg-elevated)]"
                        />
                      )}
                    </span>
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                          {th.customerName}
                        </span>
                        <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                          {formatDateWib(th.lastMessageAt, false)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] text-[var(--text-secondary)] truncate">
                          {formatTopicLabel(th.topic)}
                          {th.productContext ? ` · ${th.productContext}` : th.orderLookupCode ? ` · ${th.orderLookupCode}` : ""}
                        </span>
                        <StatusBadge tone={formatStatusTone(th.status)}>
                          {formatStatusLabel(th.status)}
                        </StatusBadge>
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
              <p className="text-[13px]">Select a conversation to view customer messages and history.</p>
            </div>
          ) : (
            <>
              <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0">
                    {getStaffInitials(activeThread.customerName)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-bold text-[var(--text-primary)] truncate">
                        {activeThread.customerName}
                      </h2>
                      <StatusBadge tone={formatStatusTone(activeThread.status)}>
                        {formatStatusLabel(activeThread.status)}
                      </StatusBadge>
                    </div>
                    <p className="text-[12px] text-[var(--text-muted)] truncate">
                      {formatTopicLabel(activeThread.topic)}
                      {activeThread.orderLookupCode ? ` · Order ${activeThread.orderLookupCode}` : ""}
                      {activeThread.productContext ? ` · ${activeThread.productContext}` : ""}
                    </p>
                  </div>
                </div>

                {/* BUG-160-04: STRICT role-aware badge — NEVER show "Replying as ... (Developer)" */}
                <div className="flex flex-wrap items-center gap-2">
                  {canMutate ? (
                    <>
                      {liveMode && staffOptions.length > 0 && (
                        <select
                          aria-label="Assign conversation"
                          value={activeThread.assignedStaffId ?? ""}
                          onChange={(e) => void handleAssign(e.target.value)}
                          className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12px]"
                        >
                          <option value="">Unassigned</option>
                          {staffOptions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.fullName}
                            </option>
                          ))}
                        </select>
                      )}
                      <StatusBadge tone="info">
                        Replying as {staffUser?.fullName ?? "Staff"} ({roleDisplay})
                      </StatusBadge>
                    </>
                  ) : (
                    <StatusBadge tone="info">Developer Read-Only Audit</StatusBadge>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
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

              {/* Role-gated composer (BUG-160-04) */}
              <div className="p-4 border-t border-[var(--border-subtle)] space-y-2.5 bg-[var(--bg-surface)]/40">
                {!canMutate ? (
                  <>
                    <div
                      data-testid="chats-developer-readonly-notice"
                      className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
                    >
                      <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>
                        Developer Audit Mode: Read-only view of customer chat threads. Replies require Admin or Manager role.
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

      {/* Chat Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chat Settings"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">Chat Settings</h2>
              <button
                type="button"
                aria-label="Close chat settings"
                onClick={() => setSettingsOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Auto-close inactive threads (days)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!canMutate}
                  value={settingsDraft.autoCloseInactiveDays}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, autoCloseInactiveDays: Number(e.target.value) || 30 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Assignment mode</span>
                <select
                  disabled={!canMutate}
                  value={settingsDraft.defaultAssignmentMode}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({
                      ...d,
                      defaultAssignmentMode: e.target.value as "manual" | "round_robin",
                    }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="manual">Manual Assignment</option>
                  <option value="round_robin">Round Robin</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canMutate}
                  checked={settingsDraft.requireProductContext}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, requireProductContext: e.target.checked }))
                  }
                />
                <span>Require product context on storefront chats</span>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Default greeting</span>
                <textarea
                  rows={2}
                  disabled={!canMutate}
                  value={settingsDraft.greetingMessage}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, greetingMessage: e.target.value }))
                  }
                  className="w-full p-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                {canMutate ? "Cancel" : "Close"}
              </button>
              {canMutate && (
                <button
                  type="button"
                  onClick={() => setSettingsConfirmOpen(true)}
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
                >
                  Save Settings
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Conversation Modal (Admin/Manager only) */}
      {newOpen && canMutate && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New Conversation"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">New Conversation</h2>
              <button
                type="button"
                aria-label="Close new conversation modal"
                onClick={() => setNewOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Customer</span>
                <select
                  value={newDraft.customerId}
                  onChange={(e) => setNewDraft((d) => ({ ...d, customerId: e.target.value }))}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  {SEED_CUSTOMER_PERSONAS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.emailMasked})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Topic</span>
                <select
                  value={newDraft.topic}
                  onChange={(e) =>
                    setNewDraft((d) => ({
                      ...d,
                      topic: e.target.value as "product_inquiry" | "order_support" | "general_help",
                    }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="product_inquiry">Product Inquiry</option>
                  <option value="order_support">Order Support</option>
                  <option value="general_help">General Help</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Order Code (optional)</span>
                <input
                  type="text"
                  value={newDraft.orderLookupCode}
                  onChange={(e) => setNewDraft((d) => ({ ...d, orderLookupCode: e.target.value }))}
                  placeholder="AUS-9L2M7Q"
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Initial message</span>
                <textarea
                  rows={3}
                  value={newDraft.initialMessage}
                  onChange={(e) => setNewDraft((d) => ({ ...d, initialMessage: e.target.value }))}
                  placeholder="Write your opening message..."
                  className="w-full p-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setNewConfirmOpen(true)}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Create Conversation
              </button>
            </div>
          </div>
        </div>
      )}

      <TypedConfirmCrudModal
        open={settingsConfirmOpen}
        onClose={() => setSettingsConfirmOpen(false)}
        title="Confirm Chat Settings Update"
        description="Saving chat settings updates auto-close and assignment policies across Operations."
        expectedToken="CHAT-SETTINGS"
        diffs={[
          {
            field: "Auto-close (days)",
            before: String(settings.autoCloseInactiveDays),
            after: String(settingsDraft.autoCloseInactiveDays),
          },
          {
            field: "Assignment",
            before: settings.defaultAssignmentMode,
            after: settingsDraft.defaultAssignmentMode,
          },
        ]}
        onConfirm={(token) => void handleCommitSettings(token)}
      />

      <TypedConfirmCrudModal
        open={newConfirmOpen}
        onClose={() => setNewConfirmOpen(false)}
        title="Confirm New Conversation"
        description="Creates a new staff-initiated customer chat thread recorded in ops.audit_logs."
        expectedToken="NEW-CHAT"
        diffs={[
          { field: "Topic", before: "—", after: formatTopicLabel(newDraft.topic) },
          { field: "Order Context", before: "—", after: newDraft.orderLookupCode || "None" },
        ]}
        onConfirm={(token) => void handleCommitNewChat(token)}
      />
    </div>
  );
}
