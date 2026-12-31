import {
  Bot,
  Crosshair,
  ExternalLink,
  Info,
  Lock,
  MessageSquare,
  Send,
  UserCheck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { createAuditEntry } from "../services/opsApi";
import { opsLiveApi, type LiveOpsChatMessage, type LiveOpsChatThreadSummary } from "../services/liveClient";
import { formatStaffRoleLabel, getStaffInitials, getStorefrontOrigin } from "../utils/opsHelpers";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";

type GeneralStatusTab = "all" | "open" | "unanswered" | "resolved";
type FocusFilterTab = "my_focus" | "assigned_focus";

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
  focusStaffRole?: string | null;
  isUnanswered: boolean;
  status: string;
  unreadCount: number;
  lastMessage: string;
  lastMessageAt: string;
  messages: Array<{
    id: string;
    senderRole: "customer" | "staff" | "auto_reply";
    senderName: string;
    roleLabel?: string | null;
    isAutoReply?: boolean;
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

export function AdminChatsPage({ section = "general" }: { section?: "general" | "focus" }) {
  const {
    liveMode,
    role,
    staffUser,
    staffList,
    chatThreads,
    chatReplyDraft,
    setChatReplyDraft,
    sendNamedStaffReply,
    appendAudit,
  } = useOps();

  const canMutate = role !== "developer";
  const isManager = role === "admin_manager";
  const storefrontOrigin = getStorefrontOrigin();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialGeneralTab = ((): GeneralStatusTab => {
    const raw = searchParams.get("tab");
    if (raw === "open" || raw === "unanswered" || raw === "resolved" || raw === "all") return raw;
    return "all";
  })();
  const [generalStatus, setGeneralStatus] = useState<GeneralStatusTab>(initialGeneralTab);
  const [focusTab, setFocusTab] = useState<FocusFilterTab>("assigned_focus");

  useEffect(() => {
    if (section !== "general") return;
    const raw = searchParams.get("tab");
    if (raw === "open" || raw === "unanswered" || raw === "resolved" || raw === "all") {
      setGeneralStatus(raw);
    }
  }, [section, searchParams]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(liveMode ? "" : (chatThreads[0]?.id ?? ""));
  const [mockFocusMap, setMockFocusMap] = useState<
    Record<string, { id: string; name: string; role: string } | null>
  >({});
  const [mockRepliedIds, setMockRepliedIds] = useState<Record<string, boolean>>({});
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string; role: string }>>([]);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignTargetId, setReassignTargetId] = useState<string>("");
  const [reassignConfirmOpen, setReassignConfirmOpen] = useState(false);
  const [focusConfirmOpen, setFocusConfirmOpen] = useState(false);

  // Live state
  const [liveThreads, setLiveThreads] = useState<LiveOpsChatThreadSummary[]>([]);
  const [liveMessages, setLiveMessages] = useState<LiveOpsChatMessage[]>([]);
  const [liveActiveMeta, setLiveActiveMeta] = useState<LiveOpsChatThreadSummary | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!liveMode) {
      setStaffOptions(
        staffList
          .filter((s) => s.role !== "developer")
          .map((s) => ({ id: s.id, fullName: s.fullName, role: s.role }))
      );
      return;
    }
    let active = true;
    opsLiveApi
      .getChatStaffOptions()
      .then((res) => {
        if (active) setStaffOptions(res.staff);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, staffList]);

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
  }, [liveMode, section]);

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
          focusStaffRole: meta.focusStaffRole ?? t.focusStaffRole ?? null,
          isUnanswered: Boolean(t.isUnanswered ?? (t.unreadCount ?? 0) > 0),
          status: t.status,
          unreadCount: t.unreadCount ?? 0,
          lastMessage: t.lastMessage ?? "No messages yet.",
          lastMessageAt: t.lastMessageAt,
          messages:
            t.id === selectedId
              ? liveMessages.map((m) => ({
                  id: m.id,
                  senderRole: m.isAutoReply ? "auto_reply" : m.senderType,
                  senderName: m.isAutoReply || m.senderType === "auto_reply" ? "Auto-Reply" : m.senderDisplayName,
                  roleLabel: m.isAutoReply || m.senderType === "auto_reply" ? "Automated" : m.senderRoleLabel,
                  isAutoReply: Boolean(m.isAutoReply || m.senderType === "auto_reply"),
                  text: m.body,
                  at: m.createdAt,
                }))
              : [],
        };
      });
    }
    return chatThreads.map((t) => {
      const last = t.messages.at(-1);
      const overrideFocus = Object.prototype.hasOwnProperty.call(mockFocusMap, t.id)
        ? mockFocusMap[t.id]
        : undefined;
      const focusStaffId =
        overrideFocus !== undefined
          ? (overrideFocus?.id ?? null)
          : (t.focusStaffId ?? null);
      const focusStaffName =
        overrideFocus !== undefined
          ? (overrideFocus?.name ?? null)
          : (t.focusStaffName ?? null);
      const focusStaffRole =
        overrideFocus !== undefined
          ? (overrideFocus?.role ?? null)
          : (t.focusStaffRole ??
            (focusStaffId
              ? (staffList.find((s) => s.id === focusStaffId)?.role ?? "ordinary_admin")
              : null));
      const isResolved = (t.status as string) === "resolved" || (t.status as string) === "closed";
      const isUnanswered =
        !isResolved &&
        !mockRepliedIds[t.id] &&
        (last
          ? last.senderRole === "customer" || last.senderRole === "auto_reply" || Boolean(last.isAutoReply)
          : t.unreadCount > 0 || t.status === "open");
      return {
        id: t.id,
        customerName: t.customerName,
        topic: t.topic,
        productContext: t.productContext ?? null,
        productBrand: t.productBrand ?? null,
        productImage: t.productImage ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        productPriceIdr: t.productPriceIdr ?? null,
        productPath: t.productPath ?? null,
        orderLookupCode: t.orderLookupCode,
        focusStaffId,
        focusStaffName,
        focusStaffRole,
        isUnanswered,
        status: t.status,
        unreadCount: isUnanswered ? 1 : 0,
        lastMessage: last?.text ?? t.subject,
        lastMessageAt: last?.at ?? "2026-12-20T11:19:00.000Z",
        messages: t.messages.map((m) => ({
          id: m.id,
          senderRole: m.isAutoReply ? "auto_reply" : m.senderRole,
          senderName: m.isAutoReply || m.senderRole === "auto_reply" ? "Auto-Reply" : m.senderName,
          roleLabel: m.isAutoReply || m.senderRole === "auto_reply" ? "Automated" : m.roleLabel,
          isAutoReply: Boolean(m.isAutoReply || m.senderRole === "auto_reply"),
          text: m.text,
          at: m.at,
        })),
      };
    });
  }, [liveMode, liveThreads, liveMessages, liveActiveMeta, selectedId, chatThreads, mockFocusMap, mockRepliedIds]);

  const generalThreads = useMemo(
    () => allThreads.filter((t) => !t.focusStaffId),
    [allThreads]
  );
  const focusThreads = useMemo(
    () => allThreads.filter((t) => Boolean(t.focusStaffId)),
    [allThreads]
  );

  const counts = useMemo(
    () => ({
      generalTotal: generalThreads.length,
      focusTotal: focusThreads.length,
      all: generalThreads.length,
      open: generalThreads.filter((t) => t.status === "open").length,
      unanswered: generalThreads.filter((t) => t.isUnanswered).length,
      resolved: generalThreads.filter((t) => t.status === "resolved" || t.status === "closed").length,
      assigned_focus: focusThreads.length,
      my_focus: focusThreads.filter((t) => t.focusStaffId === staffUser?.id).length,
    }),
    [generalThreads, focusThreads, staffUser?.id]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = section === "focus" ? focusThreads : generalThreads;
    return base.filter((t) => {
      if (section === "general") {
        if (generalStatus === "open" && t.status !== "open") return false;
        if (generalStatus === "unanswered" && !t.isUnanswered) return false;
        if (generalStatus === "resolved" && t.status !== "resolved" && t.status !== "closed") return false;
      } else {
        if (focusTab === "my_focus" && t.focusStaffId !== staffUser?.id) return false;
      }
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
  }, [section, generalThreads, focusThreads, generalStatus, focusTab, search, staffUser?.id]);

  const activeThread = filteredThreads.find((t) => t.id === selectedId) ?? filteredThreads[0] ?? null;
  const isActiveFocusedByMe = Boolean(activeThread?.focusStaffId && activeThread.focusStaffId === staffUser?.id);
  const isActiveFocusedByOther = Boolean(
    activeThread?.focusStaffId &&
      staffUser?.id &&
      activeThread.focusStaffId !== staffUser.id
  );

  const executeToggleFocus = async (nextFocus: boolean) => {
    if (!activeThread || !canMutate || isActiveFocusedByOther || busy) return;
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
                  focusStaffRole: nextFocus ? (role ?? null) : null,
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
                focusStaffRole: nextFocus ? (role ?? null) : null,
              }
            : prev
        );
      } else {
        setMockFocusMap((prev) => ({
          ...prev,
          [activeThread.id]: nextFocus && staffUser
            ? { id: staffUser.id, name: staffUser.fullName, role }
            : null,
        }));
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
      setToast(nextFocus ? "Focus Chat lock enabled — other admins are read-only." : "Released from Focus Mode.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update Focus Mode.");
    } finally {
      setBusy(false);
    }
  };

  const handleFocusButtonClick = () => {
    if (!activeThread || !canMutate || isActiveFocusedByOther || busy) return;
    if (isActiveFocusedByMe) {
      void executeToggleFocus(false);
    } else {
      setFocusConfirmOpen(true);
    }
  };

  const handleReassignFocusConfirm = async (token: string) => {
    if (!activeThread || !isManager) return;
    const targetId = reassignTargetId || null;
    const targetStaff = targetId
      ? staffOptions.find((s) => s.id === targetId)
      : undefined;
    const targetName = targetStaff?.fullName ?? (targetId ? "Staff" : null);
    const targetRole = targetStaff?.role ?? null;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        await opsLiveApi.patchChat(activeThread.id, { reassignFocusStaffId: targetId }, token);
        setLiveThreads((prev) =>
          prev.map((t) =>
            t.id === activeThread.id
              ? { ...t, focusStaffId: targetId, focusStaffName: targetName, focusStaffRole: targetRole }
              : t
          )
        );
        setLiveActiveMeta((prev) =>
          prev ? { ...prev, focusStaffId: targetId, focusStaffName: targetName, focusStaffRole: targetRole } : prev
        );
      } else {
        setMockFocusMap((prev) => ({
          ...prev,
          [activeThread.id]:
            targetId && targetName
              ? { id: targetId, name: targetName, role: targetRole ?? "ordinary_admin" }
              : null,
        }));
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "chats",
              "CHAT_FOCUS_REASSIGNED",
              staffUser,
              activeThread.id,
              `focus: ${activeThread.focusStaffName ?? "none"}`,
              `focus: ${targetName ?? "released"}`
            )
          );
        }
      }
      setReassignConfirmOpen(false);
      setReassignOpen(false);
      setToast(targetName ? `Focus reassigned to ${targetName} (logged in Chat Audit).` : "Focus lock released (logged in Chat Audit).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to reassign focus.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !chatReplyDraft.trim() || !canMutate || isActiveFocusedByOther || busy) return;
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
      {/* Header — Separated General Chats & Focus Mode Tab Pages (FR-1100-19) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            {section === "focus" ? "Focus Mode Chats" : "General Chats"}
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {section === "focus"
              ? "Claimed Focus Mode conversations separated into My Focus and Assigned Focus across all admins."
              : "Unfocused customer conversations organized by All, Open, Unanswered, and Resolved."}
          </p>
        </div>
        {!canMutate && <StatusBadge tone="info">Developer Read-Only Audit</StatusBadge>}
      </div>

      {/* Top-Level Routable Tab Navigation */}
      <nav
        aria-label="Chat workspace sections"
        className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-2.5"
      >
        <Link
          to="/admin/chats/general"
          data-testid="chats-page-tab-general"
          aria-current={section === "general" ? "page" : undefined}
          className={`h-9 px-4 rounded-[var(--radius-md)] text-[13px] font-semibold inline-flex items-center gap-2 transition-colors ${
            section === "general"
              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
              : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span>General Chats</span>
          <span
            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono-num inline-flex items-center justify-center ${
              section === "general"
                ? "bg-[#15110F]/35 text-[#FFFDF9]"
                : "bg-[var(--bg-muted)] text-[var(--text-secondary)]"
            }`}
          >
            {counts.generalTotal}
          </span>
        </Link>
        <Link
          to="/admin/chats/focus"
          data-testid="chats-page-tab-focus"
          aria-current={section === "focus" ? "page" : undefined}
          className={`h-9 px-4 rounded-[var(--radius-md)] text-[13px] font-semibold inline-flex items-center gap-2 transition-colors ${
            section === "focus"
              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
              : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span>Focus Mode</span>
          <span
            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-mono-num inline-flex items-center justify-center ${
              section === "focus"
                ? "bg-[#15110F]/35 text-[#FFFDF9]"
                : "bg-[var(--bg-muted)] text-[var(--text-secondary)]"
            }`}
          >
            {counts.focusTotal}
          </span>
        </Link>
      </nav>

      {toast && (
        <p
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
        >
          {toast}
        </p>
      )}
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
            <AdminSearchAutocomplete
              ariaLabel="Search conversations or customers"
              value={search}
              onChange={setSearch}
              suggestions={allThreads.map(
                (t): AutocompleteSuggestion => ({
                  id: `chat-${t.id}`,
                  value: t.customerName,
                  label: t.customerName,
                  meta: [t.productContext, t.orderLookupCode, t.topic].filter(Boolean).join(" · "),
                  keywords: [t.productContext ?? "", t.orderLookupCode ?? "", t.topic, t.productBrand ?? ""],
                })
              )}
              placeholder="Search customer, product, or order..."
              testId="chats-search-input"
              className="relative w-full"
              inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />

            <div className="flex flex-wrap gap-1.5" role="group" aria-label={section === "focus" ? "Filter focused conversations" : "Filter general conversations"}>
              {section === "general"
                ? (
                    [
                      { id: "all", label: "All", count: counts.all },
                      { id: "open", label: "Open", count: counts.open },
                      { id: "unanswered", label: "Unanswered", count: counts.unanswered },
                      { id: "resolved", label: "Resolved", count: counts.resolved },
                    ] as const
                  ).map((t) => {
                    const active = generalStatus === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`chats-filter-${t.id}`}
                        onClick={() => {
                          setGeneralStatus(t.id);
                          const next = new URLSearchParams(searchParams);
                          if (t.id === "all") next.delete("tab");
                          else next.set("tab", t.id);
                          setSearchParams(next, { replace: true });
                        }}
                        className={`h-7 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--brand-soft)] text-[var(--brand-link-aa)] border border-[var(--brand-primary-aa)]/40"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {t.label} ({t.count})
                      </button>
                    );
                  })
                : (
                    [
                      { id: "my_focus", label: "My Focus", count: counts.my_focus },
                      { id: "assigned_focus", label: "Assigned Focus", count: counts.assigned_focus },
                    ] as const
                  ).map((t) => {
                    const active = focusTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`chats-filter-${t.id.replaceAll("_", "-")}`}
                        onClick={() => setFocusTab(t.id)}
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
                {section === "focus" && focusTab === "my_focus"
                  ? "You have not focused any chats yet."
                  : section === "focus"
                    ? "No chats are currently assigned to Focus Mode."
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
                          <StatusBadge tone="info">
                            Focused by {th.focusStaffName ?? "Admin"} ·{" "}
                            {formatStaffRoleLabel(
                              (th.focusStaffRole ?? "ordinary_admin") as
                                | "ordinary_admin"
                                | "admin_manager"
                                | "developer"
                            )}
                          </StatusBadge>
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

                  {canMutate && !isActiveFocusedByOther && (
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="chats-focus-toggle-btn"
                      onClick={handleFocusButtonClick}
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
                  {isManager && isActiveFocusedByOther && (
                    <button
                      type="button"
                      data-testid="chats-reassign-focus-btn"
                      onClick={() => {
                        setReassignTargetId(staffUser?.id ?? "");
                        setReassignOpen(true);
                      }}
                      className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Reassign Focus
                    </button>
                  )}
                </div>

                {/* Clickable Attached Product Card with Canonical Storefront URL */}
                {activeThread.productContext && (
                  <a
                    href={activeThread.productPath ? `${storefrontOrigin}${activeThread.productPath}` : `${storefrontOrigin}/catalog`}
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
                  activeThread.messages.map((m) => {
                    const isAuto = m.senderRole === "auto_reply" || Boolean(m.isAutoReply);
                    const isStaff = m.senderRole === "staff" && !isAuto;
                    return (
                      <div
                        key={m.id}
                        data-testid={isAuto ? "ops-chat-auto-reply-bubble" : undefined}
                        className={`max-w-[85%] ${isStaff ? "ml-auto" : "mr-auto"}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] mb-1 px-1">
                          {isAuto ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[10.5px] font-semibold text-[var(--text-primary)]">
                                <Bot className="w-3 h-3" aria-hidden="true" />
                                Auto-Reply
                              </span>
                              <span className="text-[var(--text-muted)]">Automated</span>
                            </span>
                          ) : (
                            <span className="font-semibold text-[var(--text-secondary)]">
                              {m.senderName} · {isStaff ? (m.roleLabel || "Staff") : "Customer"}
                            </span>
                          )}
                          <span className="font-mono">{formatDateWib(m.at, true)}</span>
                        </div>
                        <div
                          className={`rounded-[var(--radius-lg)] px-4 py-3 text-[13px] leading-relaxed border whitespace-pre-wrap break-words ${
                            isStaff
                              ? "bg-[var(--bg-peach-soft)] border-[var(--border-strong)] text-[var(--text-primary)]"
                              : isAuto
                                ? "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-primary)]"
                                : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                          }`}
                        >
                          {m.text}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Role & Exclusive Focus Chat (2B) gated composer */}
              <div className="p-4 border-t border-[var(--border-subtle)] space-y-2.5 bg-[var(--bg-surface)]/40">
                {!canMutate ? (
                  <>
                    <div
                      data-testid="chats-developer-readonly-notice"
                      className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
                    >
                      <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>
                        Developer Audit Mode: Read-only view of customer chat threads
                        {activeThread.focusStaffId
                          ? ` — currently focused by ${activeThread.focusStaffName ?? "Staff"} (${formatStaffRoleLabel((activeThread.focusStaffRole ?? "ordinary_admin") as "ordinary_admin" | "admin_manager" | "developer")}).`
                          : ". Replies require Basic Admin or Admin Manager role."}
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
                ) : isActiveFocusedByOther ? (
                  <>
                    <div
                      role="status"
                      data-testid="chats-focus-lock-banner"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/40 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] font-medium text-[var(--status-warning-ink)]"
                    >
                      <span className="flex items-start gap-1.5 min-w-0">
                        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Read-only — currently focused by{" "}
                          <strong>{activeThread.focusStaffName ?? "another admin"}</strong>{" "}
                          ({formatStaffRoleLabel((activeThread.focusStaffRole ?? "ordinary_admin") as "ordinary_admin" | "admin_manager" | "developer")})
                        </span>
                      </span>
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => {
                            setReassignTargetId(staffUser?.id ?? "");
                            setReassignOpen(true);
                          }}
                          className="text-[11.5px] font-bold underline cursor-pointer shrink-0"
                        >
                          Reassign Focus
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled
                        data-testid="chats-reply-input"
                        aria-label="Reply locked while focused by another admin"
                        placeholder={`Locked while focused by ${activeThread.focusStaffName ?? "another admin"}`}
                        className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[13px] opacity-60 cursor-not-allowed"
                      />
                      <button
                        type="button"
                        disabled
                        data-testid="chats-reply-send"
                        aria-label="Send locked"
                        className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--bg-muted)] text-[var(--text-muted)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-not-allowed"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        Send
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

      {/* Admin Manager-only Reassign Focus Modal */}
      {reassignOpen && activeThread && isManager && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Reassign Focus Chat"
            className="w-full max-w-[420px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold">Reassign Focus Chat</h2>
              <button
                type="button"
                aria-label="Close reassign focus modal"
                onClick={() => setReassignOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Transfer focus lock from <strong>{activeThread.focusStaffName ?? "current owner"}</strong> to another admin, or release focus completely. Logged in Chat Audit.
            </p>
            <label className="block space-y-1 text-[13px]">
              <span className="font-medium">New Focus Owner</span>
              <select
                value={reassignTargetId}
                onChange={(e) => setReassignTargetId(e.target.value)}
                data-testid="chats-reassign-select"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="">Release focus (unfocused)</option>
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignOpen(false)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="chats-reassign-continue-btn"
                onClick={() => {
                  setReassignOpen(false);
                  setReassignConfirmOpen(true);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {focusConfirmOpen && activeThread && (
        <TypedConfirmCrudModal
          open
          onClose={() => setFocusConfirmOpen(false)}
          title="Confirm Focus Chat"
          description="Type FOCUS CHAT (auto-UPPERCASE) to claim exclusive ownership of this conversation. Other admins will see it in read-only mode until you release it."
          expectedToken="FOCUS CHAT"
          diffs={[
            {
              field: "Customer",
              before: activeThread.customerName,
              after: activeThread.customerName,
            },
            {
              field: "Focus Owner",
              before: activeThread.focusStaffName ?? "Unfocused",
              after: `${staffUser?.fullName ?? "You"} · ${formatStaffRoleLabel(role)}`,
            },
          ]}
          onConfirm={() => {
            void executeToggleFocus(true);
          }}
        />
      )}

      {reassignConfirmOpen && activeThread && (
        <TypedConfirmCrudModal
          open
          onClose={() => setReassignConfirmOpen(false)}
          title="Confirm Focus Chat Reassignment"
          description="Type REASSIGN-FOCUS to override the active exclusive Focus Chat lock and log it in Chat Audit."
          expectedToken="REASSIGN-FOCUS"
          diffs={[
            {
              field: "focusOwner",
              before: activeThread.focusStaffName ?? "Unfocused",
              after: reassignTargetId
                ? (staffOptions.find((s) => s.id === reassignTargetId)?.fullName ?? "Staff")
                : "Released",
            },
          ]}
          onConfirm={handleReassignFocusConfirm}
        />
      )}
    </div>
  );
}
