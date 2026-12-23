import { LifeBuoy, Package, Paperclip, Search, Send, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";

type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
type StatusFilter = "all" | TicketStatus;

interface OpsTicketSummary {
  id: string;
  ticketCode: string;
  category: string;
  orderId: string | null;
  orderLookupCode: string | null;
  subject: string;
  message: string;
  status: TicketStatus;
  customerName: string;
  customerEmailMasked: string;
  attachmentCount: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

interface OpsTicketDetail {
  id: string;
  ticketCode: string;
  category: string;
  subject: string;
  message: string;
  status: TicketStatus;
  customer: { fullName: string; emailMasked: string; phoneMasked: string };
  linkedOrder: {
    id: string | null;
    lookupCode: string;
    status: string | null;
    totalPaymentIdr: number | null;
    deliveredAt: string | null;
    courierName: string | null;
    awb: string | null;
    primaryProductName: string | null;
  } | null;
  messages: Array<{
    id: string;
    senderRole: "customer" | "staff";
    senderDisplayName: string;
    body: string;
    createdAt: string;
  }>;
  attachments: Array<{
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    width: number;
    height: number;
    url: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

const STATUS_BADGE_TONE: Record<TicketStatus, "info" | "warning" | "success" | "neutral"> = {
  open: "info",
  in_progress: "warning",
  resolved: "success",
  closed: "neutral",
};

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
  closed: "Closed",
};

const ALLOWED_NEXT_STATUSES: Record<TicketStatus, TicketStatus[]> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["closed"],
  closed: [],
};

const CATEGORY_LABELS: Record<string, string> = {
  order_problem: "Order Problem",
  shipping_delivery: "Shipping & Delivery",
  product_quality: "Product Quality",
  account: "Account",
  other: "Other",
  orders_shipping: "Orders & Shipping",
  sizing: "Sizing",
  returns_exchanges: "Returns & Exchanges",
  payments_coupons: "Payments & Coupons",
  account_security: "Account Security",
};

const MOCK_OPS_DETAILS: Record<string, OpsTicketDetail> = {
  "TKT-7P2M9K": {
    id: "tkt_mock_open_1",
    ticketCode: "TKT-7P2M9K",
    category: "product_quality",
    subject: "Minor scuff mark on left shoe heel box",
    message: "Just received my Air Force 1 Triple White pair. The box corner arrived slightly dented and there is a small mark on the left heel. Please advise next steps.",
    status: "open",
    customer: {
      fullName: "Budi Hartono",
      emailMasked: "b***@aus.local",
      phoneMasked: "+628****4821",
    },
    linkedOrder: {
      id: "ord_tkn_B4nQ8yWrM3kP6vCx",
      lookupCode: "AUS-3R9W5T",
      status: "delivered",
      totalPaymentIdr: 1583390,
      deliveredAt: "2026-12-16T08:45:00.000Z",
      courierName: "SiCepat BEST",
      awb: "SCP9910283746",
      primaryProductName: "Air Force 1 Low Style — Triple White",
    },
    messages: [
      {
        id: "tkm_mock_1",
        senderRole: "customer",
        senderDisplayName: "Budi Hartono",
        body: "Attaching the photo showing the corner scuff. Shoes are unworn.",
        createdAt: "2026-12-20T05:15:00.000Z",
      },
    ],
    attachments: [
      {
        id: "tka_mock_1",
        originalName: "heel-detail.webp",
        mimeType: "image/webp",
        sizeBytes: 38420,
        width: 1200,
        height: 900,
        url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        createdAt: "2026-12-20T05:12:00.000Z",
      },
    ],
    createdAt: "2026-12-20T05:12:00.000Z",
    updatedAt: "2026-12-20T05:15:00.000Z",
    resolvedAt: null,
  },
  "TKT-4M9K2P": {
    id: "tkt_mock_res_2",
    ticketCode: "TKT-4M9K2P",
    category: "shipping_delivery",
    subject: "Delivery ETA confirmation for Jakarta Selatan",
    message: "Checking whether JNE REG delivers on Saturday afternoon in Kebayoran Baru.",
    status: "resolved",
    customer: {
      fullName: "Sari Kusuma",
      emailMasked: "s***@aus.local",
      phoneMasked: "+628****7732",
    },
    linkedOrder: null,
    messages: [
      {
        id: "tkm_mock_2",
        senderRole: "staff",
        senderDisplayName: "Budi Santoso",
        body: "Yes, JNE REG operates Monday–Saturday in Kebayoran Baru until 17:00 WIB.",
        createdAt: "2026-12-19T06:00:00.000Z",
      },
    ],
    attachments: [],
    createdAt: "2026-12-19T05:12:00.000Z",
    updatedAt: "2026-12-19T06:00:00.000Z",
    resolvedAt: "2026-12-19T06:00:00.000Z",
  },
};

function toSummary(d: OpsTicketDetail): OpsTicketSummary {
  return {
    id: d.id,
    ticketCode: d.ticketCode,
    category: d.category,
    orderId: d.linkedOrder?.id ?? null,
    orderLookupCode: d.linkedOrder?.lookupCode ?? null,
    subject: d.subject,
    message: d.message,
    status: d.status,
    customerName: d.customer.fullName,
    customerEmailMasked: d.customer.emailMasked,
    attachmentCount: d.attachments.length,
    messageCount: d.messages.length,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    resolvedAt: d.resolvedAt,
  };
}

export function AdminTicketsPage() {
  const { liveMode, role, staffUser } = useOps();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [mockDetails, setMockDetails] = useState<Record<string, OpsTicketDetail>>(MOCK_OPS_DETAILS);
  const [liveTickets, setLiveTickets] = useState<OpsTicketSummary[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>(liveMode ? "" : "TKT-7P2M9K");
  const [liveDetail, setLiveDetail] = useState<OpsTicketDetail | null>(null);
  const [loading, setLoading] = useState(false);

  const [replyDraft, setReplyDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  // Fetch tickets in live mode
  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLoading(true);
    opsLiveApi
      .listTickets({ status: statusFilter, q: debouncedSearch || undefined })
      .then((res) => {
        if (!active) return;
        setLiveTickets(res.tickets);
        setSelectedCode((prev) =>
          prev && res.tickets.some((t) => t.ticketCode === prev)
            ? prev
            : (res.tickets[0]?.ticketCode ?? "")
        );
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load tickets.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, statusFilter, debouncedSearch]);

  // Fetch detail in live mode
  useEffect(() => {
    if (!liveMode || !selectedCode) {
      if (liveMode) setLiveDetail(null);
      return;
    }
    let active = true;
    opsLiveApi
      .getTicketDetail(selectedCode)
      .then((res) => {
        if (!active) return;
        setLiveDetail(res.ticket);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load ticket detail.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, selectedCode]);

  const tickets = useMemo(() => {
    if (liveMode) return liveTickets;
    const all = Object.values(mockDetails).map(toSummary);
    const needle = debouncedSearch.toLowerCase();
    return all.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (
        needle &&
        !t.ticketCode.toLowerCase().includes(needle) &&
        !t.subject.toLowerCase().includes(needle) &&
        !(t.orderLookupCode ?? "").toLowerCase().includes(needle) &&
        !t.customerName.toLowerCase().includes(needle)
      ) {
        return false;
      }
      return true;
    });
  }, [liveMode, liveTickets, mockDetails, statusFilter, debouncedSearch]);

  const activeDetail: OpsTicketDetail | null = liveMode
    ? liveDetail
    : (selectedCode && mockDetails[selectedCode]) || null;

  const canMutate = role !== "developer";

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDetail || !replyDraft.trim() || busy || !canMutate) return;
    setBusy(true);
    setErrorMsg(null);
    setToast(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.replyTicket(activeDetail.ticketCode, replyDraft.trim());
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                messages: [...prev.messages, res.message],
              }
            : prev
        );
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === activeDetail.ticketCode
              ? { ...t, status: res.status, messageCount: t.messageCount + 1 }
              : t
          )
        );
      } else {
        const msg = {
          id: `tkm_mock_${Date.now()}`,
          senderRole: "staff" as const,
          senderDisplayName: staffUser?.fullName ?? "Support Staff",
          body: replyDraft.trim(),
          createdAt: new Date().toISOString(),
        };
        const nextStatus: TicketStatus =
          activeDetail.status === "open" ? "in_progress" : activeDetail.status;
        setMockDetails((prev) => ({
          ...prev,
          [activeDetail.ticketCode]: {
            ...activeDetail,
            status: nextStatus,
            messages: [...activeDetail.messages, msg],
            updatedAt: msg.createdAt,
          },
        }));
      }
      setReplyDraft("");
      setToast(`Reply posted on ${activeDetail.ticketCode}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send reply.");
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: TicketStatus) => {
    if (!activeDetail || busy || !canMutate) return;
    setBusy(true);
    setErrorMsg(null);
    setToast(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.updateTicketStatus(activeDetail.ticketCode, nextStatus);
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                updatedAt: res.updatedAt,
                resolvedAt: res.resolvedAt,
              }
            : prev
        );
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === activeDetail.ticketCode
              ? { ...t, status: res.status, updatedAt: res.updatedAt, resolvedAt: res.resolvedAt }
              : t
          )
        );
      } else {
        const nowIso = new Date().toISOString();
        setMockDetails((prev) => ({
          ...prev,
          [activeDetail.ticketCode]: {
            ...activeDetail,
            status: nextStatus,
            updatedAt: nowIso,
            resolvedAt:
              nextStatus === "resolved" || nextStatus === "closed"
                ? (activeDetail.resolvedAt ?? nowIso)
                : activeDetail.resolvedAt,
          },
        }));
      }
      setToast(`${activeDetail.ticketCode} marked ${STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="ops-tickets-console">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold flex items-center gap-2">
            <LifeBuoy className="w-6 h-6 text-[var(--brand-primary-aa)]" aria-hidden="true" />
            Support Tickets
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Review customer inquiries, inspect linked delivered orders and private WebP evidence, reply, and manage status.
          </p>
        </div>
        {!canMutate && <StatusBadge tone="info">Developer Read-Only View</StatusBadge>}
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter ops tickets by status">
          {(["all", "open", "in_progress", "resolved", "closed"] as const).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                aria-pressed={active}
                data-testid={`ops-ticket-filter-${st}`}
                onClick={() => setStatusFilter(st)}
                className={`h-8 px-3 rounded-full text-[12px] font-semibold cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {st === "all" ? "All" : STATUS_LABELS[st]}
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[220px] flex-1 sm:max-w-[300px]">
          <Search
            className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search support tickets"
            data-testid="ops-ticket-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Code, subject, order, customer..."
            className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px]"
          />
        </div>
      </div>

      {/* Main split table + detail pane */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <aside
          aria-label="Support ticket list"
          className="lg:col-span-5 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden divide-y divide-[var(--border-subtle)]"
        >
          {loading ? (
            <p className="p-6 text-center text-[13px] text-[var(--text-muted)]">Loading tickets...</p>
          ) : tickets.length === 0 ? (
            <p className="p-6 text-center text-[13px] text-[var(--text-muted)]">No support tickets found.</p>
          ) : (
            tickets.map((t) => {
              const selected = activeDetail?.ticketCode === t.ticketCode;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selected}
                  data-testid={`ops-ticket-row-${t.ticketCode}`}
                  onClick={() => setSelectedCode(t.ticketCode)}
                  className={`w-full text-left p-4 space-y-1.5 cursor-pointer transition-colors ${
                    selected ? "bg-[var(--bg-peach)]/70" : "hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-[12.5px] font-bold text-[var(--text-primary)]">
                      {t.ticketCode}
                    </span>
                    <StatusBadge tone={STATUS_BADGE_TONE[t.status]}>
                      {STATUS_LABELS[t.status]}
                    </StatusBadge>
                  </div>
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)] line-clamp-1">
                    {t.subject}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                    <span>{t.customerName}</span>
                    <span>&bull;</span>
                    <span>{CATEGORY_LABELS[t.category] ?? t.category}</span>
                    {t.orderLookupCode && (
                      <span className="font-mono-num font-semibold text-[var(--text-secondary)]">
                        {t.orderLookupCode}
                      </span>
                    )}
                    {t.attachmentCount > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <Paperclip className="w-3 h-3" aria-hidden="true" />
                        {t.attachmentCount}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </aside>

        <section
          aria-label="Support ticket detail"
          className="lg:col-span-7 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-5"
        >
          {!activeDetail ? (
            <p className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              Select a support ticket from the list to review details, linked order, and evidence.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-[14px] font-bold">{activeDetail.ticketCode}</span>
                    <StatusBadge tone={STATUS_BADGE_TONE[activeDetail.status]}>
                      {STATUS_LABELS[activeDetail.status]}
                    </StatusBadge>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {CATEGORY_LABELS[activeDetail.category] ?? activeDetail.category}
                    </span>
                  </div>
                  <h2 className="text-[18px] font-bold text-[var(--text-primary)]">{activeDetail.subject}</h2>
                  <p className="text-[11.5px] font-mono text-[var(--text-muted)]">
                    Opened {formatDateWib(activeDetail.createdAt, true)}
                    {activeDetail.resolvedAt ? ` · Resolved ${formatDateWib(activeDetail.resolvedAt, true)}` : ""}
                  </p>
                </div>

                {canMutate && ALLOWED_NEXT_STATUSES[activeDetail.status].length > 0 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Update ticket status">
                    {ALLOWED_NEXT_STATUSES[activeDetail.status].map((nextSt) => (
                      <button
                        key={nextSt}
                        type="button"
                        disabled={busy}
                        data-testid={`ops-ticket-set-status-${nextSt}`}
                        onClick={() => void handleStatusChange(nextSt)}
                        className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-peach)] text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Mark {STATUS_LABELS[nextSt]}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Customer Safe Summary (masked contact only) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-0.5">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Customer
                  </p>
                  <p className="font-semibold text-[var(--text-primary)]">{activeDetail.customer.fullName}</p>
                  <p className="font-mono text-[var(--text-secondary)]">
                    {activeDetail.customer.emailMasked} &bull; {activeDetail.customer.phoneMasked}
                  </p>
                </div>

                {activeDetail.linkedOrder && (
                  <div
                    data-testid="ops-ticket-linked-order"
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-0.5"
                  >
                    <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)] flex items-center gap-1">
                      <Package className="w-3 h-3 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                      Linked Order
                    </p>
                    <p className="font-mono-num font-bold text-[var(--text-primary)]">
                      {activeDetail.linkedOrder.lookupCode}{" "}
                      {activeDetail.linkedOrder.status && (
                        <span className="font-sans font-semibold text-[11px] uppercase text-[var(--status-success-ink)]">
                          ({activeDetail.linkedOrder.status})
                        </span>
                      )}
                    </p>
                    <p className="text-[var(--text-secondary)] truncate">
                      {activeDetail.linkedOrder.primaryProductName ?? "Order"}
                    </p>
                    <p className="font-mono-num text-[var(--text-muted)] tabular-nums">
                      {activeDetail.linkedOrder.totalPaymentIdr !== null
                        ? formatIdr(activeDetail.linkedOrder.totalPaymentIdr)
                        : ""}
                      {activeDetail.linkedOrder.courierName
                        ? ` · ${activeDetail.linkedOrder.courierName}`
                        : ""}
                    </p>
                  </div>
                )}
              </div>

              {/* Original message */}
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-[13px] leading-relaxed text-[var(--text-primary)]">
                {activeDetail.message}
              </div>

              {/* Authenticated WebP Evidence Gallery */}
              {activeDetail.attachments.length > 0 && (
                <div className="space-y-2" data-testid="ops-ticket-evidence-gallery">
                  <p className="text-[11.5px] font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    WebP Evidence Attachments ({activeDetail.attachments.length})
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {activeDetail.attachments.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                        className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 flex items-center gap-2.5 hover:border-[var(--border-strong)] cursor-pointer text-left"
                      >
                        <img
                          src={att.url}
                          alt={att.originalName}
                          className="w-16 h-16 rounded-[var(--radius-sm)] object-cover border border-[var(--border-subtle)]"
                        />
                        <div className="pr-2 space-y-0.5 text-[11px]">
                          <p className="font-semibold text-[var(--text-primary)] max-w-[150px] truncate">
                            {att.originalName}
                          </p>
                          <p className="font-mono-num text-[var(--text-muted)]">
                            {att.width}&times;{att.height} &bull; {Math.max(1, Math.round(att.sizeBytes / 1024))} KB
                          </p>
                          <p className="font-mono text-[var(--brand-link-aa)]">{att.mimeType}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Thread */}
              <div className="space-y-2.5">
                <p className="text-[11.5px] font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Conversation ({activeDetail.messages.length})
                </p>
                {activeDetail.messages.length === 0 ? (
                  <p className="text-[12.5px] text-[var(--text-muted)]">No replies yet.</p>
                ) : (
                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {activeDetail.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-[var(--radius-md)] p-3 text-[13px] border ${
                          m.senderRole === "staff"
                            ? "bg-[var(--bg-surface)] border-[var(--border-strong)] ml-6"
                            : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] mr-6"
                        }`}
                      >
                        <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                          {m.senderDisplayName} &bull;{" "}
                          {m.senderRole === "staff" ? "Staff" : "Customer"} &bull;{" "}
                          {formatDateWib(m.createdAt, true)}
                        </p>
                        <p className="text-[var(--text-primary)]">{m.body}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* RBAC-protected Reply Composer */}
              {!canMutate ? (
                <p className="text-[12px] text-[var(--text-muted)] border-t border-[var(--border-subtle)] pt-3">
                  Developer has read-only audit view of support tickets.
                </p>
              ) : activeDetail.status === "closed" ? (
                <p className="text-[12px] text-[var(--text-muted)] border-t border-[var(--border-subtle)] pt-3">
                  Ticket is closed; replies are locked.
                </p>
              ) : (
                <form onSubmit={handleReply} className="flex gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <input
                    type="text"
                    aria-label="Support ticket staff reply"
                    data-testid="ops-ticket-reply-input"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={`Reply as ${staffUser?.fullName ?? "Staff"}...`}
                    className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                  />
                  <button
                    type="submit"
                    disabled={busy || !replyDraft.trim()}
                    data-testid="ops-ticket-reply-send"
                    className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    Send
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      </div>

      {/* Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <>
            <motion.div
              key="ops-ev-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLightbox(null)}
              className="fixed inset-0 z-50 bg-[#15110F]/75"
            />
            <motion.div
              key="ops-ev-dlg"
              role="dialog"
              aria-modal="true"
              aria-label={`Evidence: ${lightbox.name}`}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 max-w-[90vw] max-h-[88vh] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] font-semibold truncate">{lightbox.name}</p>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="Close evidence preview"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <img
                src={lightbox.url}
                alt={lightbox.name}
                className="max-w-full max-h-[72vh] object-contain rounded-[var(--radius-md)]"
              />
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
