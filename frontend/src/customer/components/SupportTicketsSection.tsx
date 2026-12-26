import {
  Check,
  ImagePlus,
  Package,
  Paperclip,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useCustomer } from "../context/CustomerContext";
import {
  customerLiveApi,
  type LiveEligibleOrder,
  type LiveSupportTicket,
} from "../services/liveClient";

type TicketStatusFilter = "all" | "open" | "in_progress" | "resolved" | "closed";

const MAX_EVIDENCE_FILES = 3;
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png"]);
const ALLOWED_EXTENSIONS = /\.(jpe?g|png)$/i;

export const TICKET_CATEGORY_OPTIONS = [
  { value: "order_problem", label: "Order Problem", orderRelated: true },
  { value: "shipping_delivery", label: "Shipping & Delivery", orderRelated: true },
  { value: "product_quality", label: "Product Quality", orderRelated: true },
  { value: "account", label: "Account", orderRelated: false },
  { value: "other", label: "Other", orderRelated: false },
] as const;

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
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

const ORDER_RELATED_VALUES = new Set(
  TICKET_CATEGORY_OPTIONS.filter((c) => c.orderRelated).map((c) => c.value as string)
);

const STATUS_BADGE_TONE: Record<
  LiveSupportTicket["status"],
  "info" | "warning" | "success" | "neutral"
> = {
  open: "info",
  in_progress: "warning",
  resolved: "success",
  closed: "neutral",
};

const STATUS_LABELS: Record<LiveSupportTicket["status"], string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
  closed: "Closed",
};

const MOCK_INITIAL_TICKETS: LiveSupportTicket[] = [
  {
    id: "tkt_mock_open_1",
    ticketCode: "TKT-7P2M9K",
    category: "product_quality",
    orderId: "ord_tkn_B4nQ8yWrM3kP6vCx",
    orderLookupCode: "AUS-3R9W5T",
    subject: "Minor scuff mark on left shoe heel box",
    message: "Just received my Air Force 1 Triple White pair. The box corner arrived slightly dented and there is a small mark on the left heel. Please advise next steps.",
    status: "in_progress",
    attachmentCount: 1,
    messageCount: 1,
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
    messages: [
      {
        id: "tkm_mock_1",
        senderRole: "staff",
        senderDisplayName: "Rina Putri",
        body: "Hi Budi, thank you for attaching the photo. We have logged this with our quality team and can offer a free 7-day size/pair exchange.",
        createdAt: "2026-12-20T06:40:00.000Z",
      },
    ],
    linkedOrder: {
      id: "ord_tkn_B4nQ8yWrM3kP6vCx",
      lookupCode: "AUS-3R9W5T",
      status: "delivered",
      totalPaymentIdr: 1583390,
      deliveredAt: "2026-12-16T08:45:00.000Z",
    },
    createdAt: "2026-12-20T05:12:00.000Z",
    updatedAt: "2026-12-20T06:40:00.000Z",
    resolvedAt: null,
  },
  {
    id: "tkt_mock_res_2",
    ticketCode: "TKT-4M9K2P",
    category: "shipping_delivery",
    orderId: null,
    orderLookupCode: "AUS-8K4P2M",
    subject: "Delivery ETA confirmation for Jakarta Selatan",
    message: "Checking whether JNE REG delivers on Saturday afternoon in Kebayoran Baru.",
    status: "resolved",
    attachmentCount: 0,
    messageCount: 1,
    attachments: [],
    messages: [
      {
        id: "tkm_mock_2",
        senderRole: "staff",
        senderDisplayName: "Budi Santoso",
        body: "Yes, JNE REG operates Monday–Saturday in Kebayoran Baru until 17:00 WIB.",
        createdAt: "2026-12-19T06:00:00.000Z",
      },
    ],
    linkedOrder: null,
    createdAt: "2026-12-19T05:12:00.000Z",
    updatedAt: "2026-12-19T06:00:00.000Z",
    resolvedAt: "2026-12-19T06:00:00.000Z",
  },
];

interface SelectedEvidenceFile {
  id: string;
  file: File;
  previewUrl: string;
}

export function SupportTicketsSection({ nextPath = "/settings/support" }: { nextPath?: string }) {
  const { liveMode, authStatus, user, orders } = useCustomer();
  const [searchParams] = useSearchParams();
  const deepTicketCode = searchParams.get("ticket");

  const [statusFilter, setStatusFilter] = useState<TicketStatusFilter>("all");
  const [tickets, setTickets] = useState<LiveSupportTicket[]>(() =>
    liveMode ? [] : MOCK_INITIAL_TICKETS
  );
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [expandedCode, setExpandedCode] = useState<string | null>(deepTicketCode);
  const [detailByCode, setDetailByCode] = useState<Record<string, LiveSupportTicket>>({});
  const [replyDraft, setReplyDraft] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; name: string } | null>(null);

  // New ticket form state
  const [eligibleOrders, setEligibleOrders] = useState<LiveEligibleOrder[]>([]);
  const [category, setCategory] = useState<string>("order_problem");
  const [selectedOrder, setSelectedOrder] = useState<LiveEligibleOrder | null>(null);
  const [manualOrderCode, setManualOrderCode] = useState("");
  const [orderComboOpen, setOrderComboOpen] = useState(false);
  const [orderComboIdx, setOrderComboIdx] = useState(-1);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [evidenceFiles, setEvidenceFiles] = useState<SelectedEvidenceFile[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [reconfirmOpen, setReconfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const submitTriggerRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const orderComboRef = useRef<HTMLDivElement>(null);
  const prevPreviewUrlsRef = useRef<string[]>([]);

  // Cleanup object URLs on unmount to avoid memory leaks
  useEffect(() => {
    prevPreviewUrlsRef.current = evidenceFiles.map((e) => e.previewUrl);
  }, [evidenceFiles]);

  useEffect(() => {
    return () => {
      for (const url of prevPreviewUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // Load tickets from API in live mode
  useEffect(() => {
    if (!liveMode || authStatus !== "authenticated") return;
    let active = true;
    setLoadingTickets(true);
    customerLiveApi
      .listSupportTickets(statusFilter)
      .then((res) => {
        if (!active) return;
        setTickets(res.tickets);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingTickets(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, authStatus, statusFilter]);

  // Load delivered/completed order suggestions (#10)
  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (!liveMode) {
      const mockEligible: LiveEligibleOrder[] = orders
        .filter((o) => o.status === "delivered" || (o.status as string) === "completed")
        .map((o) => ({
          id: o.orderToken,
          orderToken: o.orderToken,
          lookupCode: o.lookupCode,
          status: o.status,
          totalPaymentIdr: o.totalIdr,
          deliveredAt: o.deliveredAt ?? o.createdAt,
          createdAt: o.createdAt,
          itemCount: o.items.reduce((s, it) => s + it.qty, 0),
          primaryProductName: o.items[0]?.name ?? "Sneaker Order",
          primaryProductImage: o.items[0]?.image ?? null,
        }));
      setEligibleOrders(mockEligible);
      return;
    }
    let active = true;
    customerLiveApi
      .getEligibleTicketOrders()
      .then((res) => {
        if (!active) return;
        setEligibleOrders(res.orders);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, authStatus, orders]);

  // Load ticket detail when expanding in live mode
  useEffect(() => {
    if (!expandedCode || !liveMode || authStatus !== "authenticated") return;
    let active = true;
    customerLiveApi
      .getSupportTicketDetail(expandedCode)
      .then((res) => {
        if (!active) return;
        setDetailByCode((prev) => ({ ...prev, [expandedCode]: res.ticket }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [expandedCode, liveMode, authStatus]);

  // Escape handling & focus management for Re-Confirmation modal (#11) and lightbox
  useEffect(() => {
    if (!reconfirmOpen && !lightboxUrl) return;
    if (reconfirmOpen) {
      window.setTimeout(() => confirmBtnRef.current?.focus(), 20);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxUrl) setLightboxUrl(null);
        else if (reconfirmOpen && !submitting) {
          setReconfirmOpen(false);
          submitTriggerRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reconfirmOpen, lightboxUrl, submitting]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (!orderComboRef.current?.contains(e.target as Node)) {
        setOrderComboOpen(false);
        setOrderComboIdx(-1);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const handlePrefillResubmit = (t: LiveSupportTicket) => {
    setCategory(t.category || "order_problem");
    setSubject(`Re-submission: ${t.subject}`.slice(0, 120));
    setMessage(
      `Re-submitting request for order ${t.orderLookupCode ?? ""}. Previous ticket ${t.ticketCode} return was rejected. Updated details: `
    );
    if (t.orderLookupCode) {
      const matched = eligibleOrders.find((o) => o.lookupCode === t.orderLookupCode) ?? null;
      setSelectedOrder(matched);
      setManualOrderCode(matched ? "" : t.orderLookupCode);
    }
    setSubmitSuccess(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const statusCounts = useMemo(() => {
    const counts: Record<TicketStatusFilter, number> = {
      all: tickets.length,
      open: 0,
      in_progress: 0,
      resolved: 0,
      closed: 0,
    };
    for (const t of tickets) {
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }, [tickets]);

  const visibleTickets = useMemo(() => {
    if (liveMode) return tickets;
    if (statusFilter === "all") return tickets;
    return tickets.filter((t) => t.status === statusFilter);
  }, [liveMode, tickets, statusFilter]);

  const isOrderRelated = ORDER_RELATED_VALUES.has(category);
  const categoryLabel =
    TICKET_CATEGORY_OPTIONS.find((c) => c.value === category)?.label ?? category;

  const filteredEligibleOrders = useMemo(() => {
    const query = (selectedOrder ? "" : manualOrderCode).trim().toLowerCase();
    if (!query) return eligibleOrders;
    return eligibleOrders.filter(
      (ord) =>
        ord.lookupCode.toLowerCase().includes(query) ||
        ord.primaryProductName.toLowerCase().includes(query)
    );
  }, [eligibleOrders, manualOrderCode, selectedOrder]);

  const handleSelectEligibleOrder = (ord: LiveEligibleOrder) => {
    setSelectedOrder(ord);
    setManualOrderCode("");
    setOrderComboOpen(false);
    setOrderComboIdx(-1);
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    const incoming = Array.from(fileList);
    if (evidenceFiles.length + incoming.length > MAX_EVIDENCE_FILES) {
      setUploadError(`You can attach up to ${MAX_EVIDENCE_FILES} JPG or PNG images per ticket.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const accepted: SelectedEvidenceFile[] = [];
    for (const file of incoming) {
      const validType = ALLOWED_MIME_TYPES.has(file.type) || (!file.type && ALLOWED_EXTENSIONS.test(file.name));
      if (!validType || !ALLOWED_EXTENSIONS.test(file.name)) {
        setUploadError(`"${file.name}" rejected — JPG or PNG images only.`);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      if (file.size <= 0) {
        setUploadError(`"${file.name}" is empty.`);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      if (file.size > MAX_EVIDENCE_BYTES) {
        setUploadError(`"${file.name}" exceeds the 5 MB limit per file.`);
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      accepted.push({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    setEvidenceFiles((prev) => [...prev, ...accepted]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeEvidence = (id: string) => {
    setEvidenceFiles((prev) => {
      const found = prev.find((item) => item.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
    setUploadError(null);
  };

  const validateBeforeReconfirm = (): boolean => {
    const errs: string[] = [];
    const subj = subject.trim();
    const msg = message.trim();
    if (subj.length < 5 || subj.length > 120) {
      errs.push("Subject must be between 5 and 120 characters.");
    }
    if (msg.length < 15 || msg.length > 2000) {
      errs.push("Description must be between 15 and 2,000 characters.");
    }
    const manual = manualOrderCode.trim().toUpperCase();
    if (isOrderRelated && !selectedOrder && manual && !/^[A-Z]{3}-[A-Z0-9]{6}$/.test(manual)) {
      errs.push("Order code must follow format AUS-XXXXXX.");
    }
    setFormErrors(errs);
    return errs.length === 0;
  };

  const handleOpenReconfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitSuccess(null);
    if (!validateBeforeReconfirm()) return;
    setReconfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFormErrors([]);

    const linkedOrderId = isOrderRelated ? selectedOrder?.id : undefined;
    const linkedCode = isOrderRelated
      ? selectedOrder?.lookupCode || manualOrderCode.trim().toUpperCase() || undefined
      : undefined;

    try {
      if (liveMode) {
        const created = await customerLiveApi.createSupportTicketMultipart({
          category,
          orderId: linkedOrderId,
          orderLookupCode: linkedOrderId ? undefined : linkedCode,
          subject: subject.trim(),
          message: message.trim(),
          files: evidenceFiles.map((e) => e.file),
        });
        setTickets((prev) =>
          statusFilter === "all" || statusFilter === "open" ? [created, ...prev] : prev
        );
        setDetailByCode((prev) => ({
          ...prev,
          [created.ticketCode]: { ...created, messages: [] },
        }));
        setExpandedCode(created.ticketCode);
        setSubmitSuccess(created.ticketCode);
      } else {
        const code = `TKT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        const nowIso = new Date().toISOString();
        const mockCreated: LiveSupportTicket = {
          id: `tkt_mock_${Date.now()}`,
          ticketCode: code,
          category,
          orderId: linkedOrderId ?? null,
          orderLookupCode: linkedCode ?? null,
          subject: subject.trim(),
          message: message.trim(),
          status: "open",
          attachmentCount: evidenceFiles.length,
          messageCount: 0,
          attachments: evidenceFiles.map((ev, idx) => ({
            id: `tka_mock_${Date.now()}_${idx}`,
            originalName: ev.file.name.replace(/\.(jpe?g|png)$/i, ".webp"),
            mimeType: "image/webp",
            sizeBytes: Math.max(1024, Math.round(ev.file.size * 0.65)),
            width: 1200,
            height: 900,
            url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
            createdAt: nowIso,
          })),
          messages: [],
          linkedOrder: selectedOrder
            ? {
                id: selectedOrder.id,
                lookupCode: selectedOrder.lookupCode,
                status: selectedOrder.status,
                totalPaymentIdr: selectedOrder.totalPaymentIdr,
                deliveredAt: selectedOrder.deliveredAt,
              }
            : null,
          createdAt: nowIso,
          updatedAt: nowIso,
          resolvedAt: null,
        };
        setTickets((prev) => [mockCreated, ...prev]);
        setExpandedCode(code);
        setSubmitSuccess(code);
      }

      // Clean form & revoke previews
      for (const ev of evidenceFiles) URL.revokeObjectURL(ev.previewUrl);
      setEvidenceFiles([]);
      setSubject("");
      setMessage("");
      setSelectedOrder(null);
      setManualOrderCode("");
      setUploadError(null);
      setReconfirmOpen(false);
    } catch (err) {
      setReconfirmOpen(false);
      setFormErrors([err instanceof Error ? err.message : "Failed to submit support ticket."]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCustomerReply = async (ticketCode: string) => {
    const trimmed = replyDraft.trim();
    if (!trimmed || replyBusy) return;
    setReplyBusy(true);
    setReplyError(null);
    try {
      if (liveMode) {
        const res = await customerLiveApi.replySupportTicket(ticketCode, trimmed);
        setDetailByCode((prev) => {
          const cur = prev[ticketCode];
          if (!cur) return prev;
          return {
            ...prev,
            [ticketCode]: {
              ...cur,
              messages: [...(cur.messages ?? []), res.message],
            },
          };
        });
      } else {
        const newMsg = {
          id: `tkm_mock_${Date.now()}`,
          senderRole: "customer" as const,
          senderDisplayName: user?.fullName ?? "Customer",
          body: trimmed,
          createdAt: new Date().toISOString(),
        };
        setTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === ticketCode
              ? {
                  ...t,
                  messages: [...(t.messages ?? []), newMsg],
                  messageCount: (t.messageCount ?? 0) + 1,
                }
              : t
          )
        );
      }
      setReplyDraft("");
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : "Could not send reply.");
    } finally {
      setReplyBusy(false);
    }
  };

  if (authStatus !== "authenticated") {
    return (
      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[18px] font-bold">Support Tickets</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Sign in with your Customer account to submit tickets, attach evidence photos, and track replies.
          </p>
        </div>
        <Link
          to={`/login?next=${encodeURIComponent(nextPath)}`}
          className="h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center"
        >
          Sign In to Submit
        </Link>
      </section>
    );
  }

  return (
    <div className="space-y-6" data-testid="support-tickets-section">
      {/* 1. New Support Ticket Form (#9, #10, #11) */}
      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-bold text-[var(--text-primary)]">
              Submit a Support Ticket
            </h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Attach optional JPG/PNG photos — images are automatically stripped of metadata and converted to private WebP.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
            Private Evidence
          </span>
        </div>

        {submitSuccess && (
          <div
            role="status"
            data-testid="ticket-submit-success"
            className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 text-[13px] font-semibold text-[var(--status-success-ink)] flex items-center gap-2"
          >
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Ticket <span className="font-mono-num">{submitSuccess}</span> submitted successfully.</span>
          </div>
        )}

        <ValidationSummary errors={formErrors} />

        <form onSubmit={handleOpenReconfirm} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
            <label className="space-y-1">
              <span className="font-medium block">Category</span>
              <select
                aria-label="Ticket category"
                data-testid="ticket-category-select"
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCategory(nextCat);
                  if (!ORDER_RELATED_VALUES.has(nextCat)) {
                    setSelectedOrder(null);
                    setManualOrderCode("");
                  }
                }}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
              >
                {TICKET_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {isOrderRelated && (
              <div ref={orderComboRef} className="space-y-1 relative">
                <label htmlFor="ticket-order-code-input" className="font-medium block">
                  Order Code (optional)
                </label>
                <div className="relative flex items-center">
                  <input
                    id="ticket-order-code-input"
                    type="text"
                    role="combobox"
                    aria-label="Order Code"
                    aria-expanded={orderComboOpen}
                    aria-controls="eligible-order-listbox"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      orderComboOpen && orderComboIdx >= 0 && filteredEligibleOrders[orderComboIdx]
                        ? `eligible-order-opt-${filteredEligibleOrders[orderComboIdx]!.lookupCode}`
                        : undefined
                    }
                    autoComplete="off"
                    data-testid="ticket-order-code-combobox"
                    value={selectedOrder ? selectedOrder.lookupCode : manualOrderCode}
                    onFocus={() => {
                      setOrderComboOpen(true);
                      setOrderComboIdx(-1);
                    }}
                    onClick={() => setOrderComboOpen(true)}
                    onChange={(e) => {
                      setSelectedOrder(null);
                      setManualOrderCode(e.target.value.toUpperCase());
                      setOrderComboOpen(true);
                      setOrderComboIdx(-1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setOrderComboOpen(true);
                        setOrderComboIdx((prev) =>
                          Math.min(prev + 1, Math.max(0, filteredEligibleOrders.length - 1))
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setOrderComboIdx((prev) => Math.max(prev - 1, -1));
                      } else if (e.key === "Enter" && orderComboOpen && orderComboIdx >= 0) {
                        const chosen = filteredEligibleOrders[orderComboIdx];
                        if (chosen) {
                          e.preventDefault();
                          handleSelectEligibleOrder(chosen);
                        }
                      } else if (e.key === "Escape" && orderComboOpen) {
                        e.preventDefault();
                        e.stopPropagation();
                        setOrderComboOpen(false);
                        setOrderComboIdx(-1);
                      }
                    }}
                    placeholder="Search delivered order code (e.g. AUS-3R9W5T)"
                    className="w-full h-10 pl-3 pr-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
                  />
                  {(selectedOrder || manualOrderCode) && (
                    <button
                      type="button"
                      aria-label="Clear selected order code"
                      data-testid="ticket-order-code-clear"
                      onClick={() => {
                        setSelectedOrder(null);
                        setManualOrderCode("");
                        setOrderComboIdx(-1);
                      }}
                      className="absolute right-2 w-6 h-6 rounded-full hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {selectedOrder && (
                  <p
                    data-testid="ticket-order-code-selected"
                    className="text-[11.5px] font-mono-num text-[var(--text-secondary)] tabular-nums"
                  >
                    Linked: <strong className="text-[var(--text-primary)]">{selectedOrder.lookupCode}</strong>
                    {" · "}
                    {formatIdr(selectedOrder.totalPaymentIdr)}
                    {" · "}
                    Completed {formatDateWib(selectedOrder.deliveredAt ?? selectedOrder.createdAt)}
                  </p>
                )}

                {orderComboOpen && (
                  <ul
                    id="eligible-order-listbox"
                    role="listbox"
                    aria-label="Delivered orders"
                    data-testid="eligible-order-listbox"
                    className="absolute left-0 right-0 top-full mt-1.5 z-30 max-h-[260px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 space-y-1"
                    style={{ boxShadow: "var(--shadow-modal)" }}
                  >
                    {filteredEligibleOrders.length === 0 ? (
                      <li className="px-3 py-2.5 text-[12px] text-[var(--text-muted)]">
                        {eligibleOrders.length === 0
                          ? "No delivered orders found yet. You can still submit without an order code."
                          : "No delivered orders match your search."}
                      </li>
                    ) : (
                      filteredEligibleOrders.map((ord, idx) => {
                        const isActive = idx === orderComboIdx;
                        const isSelected = selectedOrder?.id === ord.id;
                        const completedLabel = formatDateWib(ord.deliveredAt ?? ord.createdAt);
                        return (
                          <li
                            key={ord.id}
                            id={`eligible-order-opt-${ord.lookupCode}`}
                            role="option"
                            aria-selected={isSelected || isActive}
                            data-testid={`eligible-order-option-${ord.lookupCode}`}
                            onMouseDown={(e) => {
                              // Keep focus stable so click selects before blur
                              e.preventDefault();
                              handleSelectEligibleOrder(ord);
                            }}
                            onMouseEnter={() => setOrderComboIdx(idx)}
                            className={`px-3 py-2.5 rounded-[var(--radius-sm)] cursor-pointer transition-colors ${
                              isActive || isSelected
                                ? "bg-[var(--bg-peach)] text-[var(--text-primary)]"
                                : "hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-num text-[12.5px] font-bold">
                                {ord.lookupCode}
                              </span>
                              <span className="sr-only"> · </span>
                              <span className="font-mono-num text-[12px] font-semibold tabular-nums">
                                {formatIdr(ord.totalPaymentIdr)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 flex items-center justify-between gap-2">
                              <span className="truncate">{ord.primaryProductName}</span>
                              <span className="sr-only"> · </span>
                              <span className="font-mono-num shrink-0">{completedLabel}</span>
                            </p>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
              </div>
            )}
          </div>

          <label className="space-y-1 block text-[13px]">
            <span className="flex items-center justify-between">
              <span className="font-medium">Subject</span>
              <span className="text-[11px] font-mono-num text-[var(--text-muted)]">{subject.length}/120</span>
            </span>
            <input
              aria-label="Support ticket subject"
              data-testid="ticket-subject-input"
              maxLength={120}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Scuff on left heel box for order AUS-3R9W5T"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
          </label>

          <label className="space-y-1 block text-[13px]">
            <span className="flex items-center justify-between">
              <span className="font-medium">Description</span>
              <span className="text-[11px] font-mono-num text-[var(--text-muted)]">{message.length}/2000</span>
            </span>
            <textarea
              aria-label="Support ticket description"
              data-testid="ticket-message-input"
              rows={3}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe the issue clearly (minimum 15 characters)..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
          </label>

          {/* Evidence Uploader (JPG/PNG only -> private WebP) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Evidence Photos ({evidenceFiles.length}/{MAX_EVIDENCE_FILES})
              </span>
              <span className="text-[11.5px] text-[var(--text-muted)]">
                JPG or PNG only &bull; Max 3 files, 5 MB each &bull; Auto-converted to WebP
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label
                className={`inline-flex items-center gap-2 h-10 px-4 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold text-[var(--text-primary)] transition-colors ${
                  evidenceFiles.length >= MAX_EVIDENCE_FILES
                    ? "opacity-50 cursor-not-allowed"
                    : "cursor-pointer"
                }`}
              >
                <ImagePlus className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                Attach JPG / PNG
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                  disabled={evidenceFiles.length >= MAX_EVIDENCE_FILES}
                  data-testid="ticket-evidence-input"
                  onChange={(e) => handleFilesSelected(e.target.files)}
                  className="sr-only"
                />
              </label>
            </div>

            {uploadError && (
              <p
                role="alert"
                data-testid="ticket-upload-error"
                className="text-[12.5px] font-medium text-[var(--status-danger-ink)]"
              >
                {uploadError}
              </p>
            )}

            {evidenceFiles.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {evidenceFiles.map((ev) => (
                  <div
                    key={ev.id}
                    data-testid="ticket-evidence-preview"
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 flex items-center gap-2.5"
                  >
                    <img
                      src={ev.previewUrl}
                      alt={`Preview of ${ev.file.name}`}
                      className="w-12 h-12 rounded-[var(--radius-sm)] object-cover border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11.5px] font-semibold truncate text-[var(--text-primary)]">
                        {ev.file.name}
                      </p>
                      <p className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                        {Math.max(1, Math.round(ev.file.size / 1024))} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeEvidence(ev.id)}
                      aria-label={`Remove ${ev.file.name}`}
                      className="w-8 h-8 rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-1">
            <button
              ref={submitTriggerRef}
              type="submit"
              data-testid="ticket-submit-btn"
              className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
            >
              Submit Ticket
            </button>
          </div>
        </form>
      </section>

      {/* 2. Submitted Tickets List + Status Filter (#9) */}
      <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[18px] font-bold text-[var(--text-primary)]">
            My Support Tickets
          </h2>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Filter tickets by status"
          >
            {(["all", "open", "in_progress", "resolved", "closed"] as const).map((st) => {
              const active = statusFilter === st;
              const label = st === "all" ? "All" : STATUS_LABELS[st];
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  data-testid={`ticket-filter-${st}`}
                  onClick={() => setStatusFilter(st)}
                  className={`h-8 px-3 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label} ({statusCounts[st]})
                </button>
              );
            })}
          </div>
        </div>

        {loadingTickets ? (
          <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">
            Loading support tickets...
          </p>
        ) : visibleTickets.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">
            No support tickets match the selected status filter.
          </p>
        ) : (
          <div className="space-y-3" data-testid="customer-tickets-list">
            {visibleTickets.map((t) => {
              const expanded = expandedCode === t.ticketCode;
              const detailed = detailByCode[t.ticketCode] ?? t;
              const threadMessages = detailed.messages ?? [];
              const threadAttachments = detailed.attachments ?? t.attachments ?? [];
              return (
                <article
                  key={t.id}
                  data-testid={`customer-ticket-card-${t.ticketCode}`}
                  className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden"
                >
                  <div className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-[12.5px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                          {t.ticketCode}
                        </span>
                        <StatusBadge tone={STATUS_BADGE_TONE[t.status]}>
                          {STATUS_LABELS[t.status]}
                        </StatusBadge>
                        <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
                          {LEGACY_CATEGORY_LABELS[t.category] ?? t.category}
                        </span>
                        {t.orderLookupCode && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-mono-num text-[var(--text-primary)] whitespace-nowrap shrink-0">
                            <Package className="w-3 h-3 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
                            Order {t.orderLookupCode}
                          </span>
                        )}
                      </div>
                      <p className="text-[14px] font-bold text-[var(--text-primary)]">
                        {t.subject}
                      </p>
                      <p className="text-[11.5px] text-[var(--text-muted)] flex flex-wrap items-center gap-2.5">
                        <span className="font-mono">{formatDateWib(t.createdAt, true)}</span>
                        {(t.attachmentCount > 0 || threadAttachments.length > 0) && (
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="w-3 h-3" aria-hidden="true" />
                            {t.attachmentCount || threadAttachments.length} WebP evidence
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      data-testid={`toggle-ticket-${t.ticketCode}`}
                      onClick={() => setExpandedCode(expanded ? null : t.ticketCode)}
                      className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer shrink-0"
                    >
                      {expanded ? "Hide Details" : "View Thread"}
                    </button>
                  </div>

                  {expanded && (
                    <div
                      data-testid={`ticket-thread-panel-${t.ticketCode}`}
                      className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-4"
                    >
                      {/* Linked Order Summary Strip */}
                      {detailed.linkedOrder && (
                        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-peach-soft)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <Package className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
                            <span className="font-mono-num font-bold text-[var(--text-primary)]">
                              {detailed.linkedOrder.lookupCode}
                            </span>
                            {detailed.linkedOrder.status && (
                              <StatusBadge tone="neutral">
                                {detailed.linkedOrder.status.replace(/_/g, " ")}
                              </StatusBadge>
                            )}
                            {detailed.linkedOrder.totalPaymentIdr != null && (
                              <span className="font-mono-num text-[var(--text-secondary)] tabular-nums">
                                {formatIdr(detailed.linkedOrder.totalPaymentIdr)}
                              </span>
                            )}
                          </div>
                          {detailed.linkedOrder.deliveredAt && (
                            <span className="font-mono text-[11px] text-[var(--text-muted)]">
                              Delivered {formatDateWib(detailed.linkedOrder.deliveredAt)}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Rejected Return Re-submit Callout */}
                      {detailed.linkedReturnStatus === "rejected" && (
                        <div
                          data-testid={`ticket-resubmit-banner-${t.ticketCode}`}
                          className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px]"
                        >
                          <span className="font-medium text-[var(--status-warning-ink)]">
                            The linked return/exchange request was rejected. You can submit an updated support ticket with new evidence.
                          </span>
                          <button
                            type="button"
                            data-testid={`ticket-resubmit-btn-${t.ticketCode}`}
                            onClick={() => handlePrefillResubmit(detailed)}
                            className="h-8 px-3 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer shrink-0"
                          >
                            Re-submit Support Ticket
                          </button>
                        </div>
                      )}

                      {/* Conversation Thread Bubbles */}
                      <div className="space-y-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Conversation Thread
                        </p>
                        <div className="space-y-2.5">
                          <div className="rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3.5 text-[13px] leading-relaxed">
                            <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                              You ({user?.fullName ?? "Customer"}) &bull;{" "}
                              <span className="font-mono">{formatDateWib(t.createdAt, true)}</span>
                            </p>
                            <p className="text-[var(--text-primary)]">{t.message}</p>
                            {threadAttachments.length > 0 && (
                              <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                                <Paperclip className="w-3 h-3" aria-hidden="true" />
                                {threadAttachments.length} private WebP attachment{threadAttachments.length === 1 ? "" : "s"}
                              </p>
                            )}
                          </div>

                          {threadMessages.map((m) => (
                            <div
                              key={m.id}
                              className={`rounded-[var(--radius-md)] p-3.5 text-[13px] border leading-relaxed ${
                                m.senderRole === "staff"
                                  ? "bg-[var(--bg-elevated)] border-[var(--brand-primary-aa)]/30 sm:mr-8"
                                  : "bg-[var(--bg-surface)] border-[var(--border-subtle)] sm:ml-8"
                              }`}
                            >
                              <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                                {m.senderRole === "staff"
                                  ? `${m.senderDisplayName} · Support Team`
                                  : `You (${m.senderDisplayName})`} &bull;{" "}
                                <span className="font-mono">{formatDateWib(m.createdAt, true)}</span>
                              </p>
                              <p className="text-[var(--text-primary)]">{m.body}</p>
                            </div>
                          ))}
                        </div>
                      </div>

                      {threadAttachments.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                            Evidence Attachments (EXIF-stripped WebP)
                          </p>
                          <div className="flex flex-wrap gap-2.5">
                            {threadAttachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => setLightboxUrl({ url: att.url, name: att.originalName })}
                                className="group rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5 flex items-center gap-2 hover:border-[var(--border-strong)] cursor-pointer text-left"
                              >
                                <img
                                  src={att.url}
                                  alt={att.originalName}
                                  className="w-14 h-14 rounded-[var(--radius-sm)] object-cover border border-[var(--border-subtle)]"
                                />
                                <div className="pr-2 space-y-0.5">
                                  <p className="text-[11.5px] font-semibold text-[var(--text-primary)] truncate max-w-[140px]">
                                    {att.originalName}
                                  </p>
                                  <p className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                                    WEBP &bull; {Math.max(1, Math.round(att.sizeBytes / 1024))} KB
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {t.status === "open" && threadMessages.length === 0 && (
                        <p className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12px] text-[var(--text-secondary)]">
                          Your ticket is in our triage queue. Support agents respond during 09:00–21:00 WIB (average reply under 30 min).
                        </p>
                      )}

                      {t.status !== "closed" ? (
                        <div className="space-y-2 pt-1">
                          {replyError && (
                            <p role="alert" className="text-[12px] font-medium text-[var(--status-danger-ink)]">
                              {replyError}
                            </p>
                          )}
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={replyDraft}
                              onChange={(e) => setReplyDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void handleCustomerReply(t.ticketCode);
                              }}
                              placeholder="Write a follow-up reply..."
                              aria-label={`Reply to ticket ${t.ticketCode}`}
                              className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                            />
                            <button
                              type="button"
                              disabled={replyBusy || !replyDraft.trim()}
                              onClick={() => void handleCustomerReply(t.ticketCode)}
                              className="h-10 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" aria-hidden="true" />
                              Send Reply
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[12px] text-[var(--text-muted)]">
                          This ticket is closed. Submit a new ticket if you need further assistance.
                        </p>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* #11 Pre-Submit Re-Confirmation Modal */}
      <AnimatePresence>
        {reconfirmOpen && (
          <>
            <motion.div
              key="tkt-reconfirm-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!submitting) {
                  setReconfirmOpen(false);
                  submitTriggerRef.current?.focus();
                }
              }}
              className="fixed inset-0 z-50 bg-[#15110F]/50"
            />
            <motion.div
              key="tkt-reconfirm-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Confirm Support Ticket Submission"
              data-testid="ticket-reconfirm-modal"
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-[18px] font-bold text-[var(--text-primary)]">
                    Confirm &amp; Submit Ticket?
                  </h3>
                  <p className="text-[12.5px] text-[var(--text-secondary)]">
                    Please review your ticket details before sending to our support team.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setReconfirmOpen(false);
                    submitTriggerRef.current?.focus();
                  }}
                  aria-label="Close confirmation dialog"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <dl className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5 text-[13px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-[var(--text-muted)] shrink-0">Category</dt>
                  <dd className="font-semibold text-right text-[var(--text-primary)]">{categoryLabel}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[var(--text-muted)] shrink-0">Subject</dt>
                  <dd className="font-semibold text-right text-[var(--text-primary)]">{subject.trim()}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[var(--text-muted)] shrink-0">Linked Order</dt>
                  <dd className="font-mono-num font-semibold text-right text-[var(--text-primary)]">
                    {isOrderRelated
                      ? selectedOrder
                        ? `${selectedOrder.lookupCode} (${selectedOrder.primaryProductName})`
                        : manualOrderCode.trim().toUpperCase() || "None"
                      : "None"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[var(--text-muted)] shrink-0">Evidence Files</dt>
                  <dd className="font-semibold text-right text-[var(--text-primary)]">
                    {evidenceFiles.length === 0
                      ? "None"
                      : `${evidenceFiles.length} image(s) → converted to WebP`}
                  </dd>
                </div>
                <div className="pt-2 border-t border-[var(--border-subtle)]">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)] mb-1">
                    Message Preview
                  </dt>
                  <dd className="text-[12.5px] text-[var(--text-secondary)] line-clamp-4">
                    {message.trim()}
                  </dd>
                </div>
              </dl>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setReconfirmOpen(false);
                    submitTriggerRef.current?.focus();
                  }}
                  data-testid="ticket-reconfirm-back"
                  className="h-10 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold cursor-pointer"
                >
                  Go Back &amp; Edit
                </button>
                <button
                  ref={confirmBtnRef}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirmedSubmit()}
                  data-testid="ticket-reconfirm-confirm"
                  className="h-10 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? "Submitting..." : "Confirm & Submit"}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Lightbox for converted WebP evidence preview */}
      <AnimatePresence>
        {lightboxUrl && (
          <>
            <motion.div
              key="ev-lb-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLightboxUrl(null)}
              className="fixed inset-0 z-50 bg-[#15110F]/75"
            />
            <motion.div
              key="ev-lb-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={`Evidence preview: ${lightboxUrl.name}`}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 max-w-[90vw] max-h-[88vh] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] font-semibold truncate">{lightboxUrl.name}</p>
                <button
                  type="button"
                  onClick={() => setLightboxUrl(null)}
                  aria-label="Close evidence preview"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <img
                src={lightboxUrl.url}
                alt={lightboxUrl.name}
                className="max-w-full max-h-[72vh] object-contain rounded-[var(--radius-md)]"
              />
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
