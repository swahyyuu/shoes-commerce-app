import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Eye,
  Lock,
  Package,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  UserCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isTicketCategoryEscalatable } from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { SEED_CUSTOMER_PERSONAS } from "../data/mockData";
import { opsLiveApi } from "../services/liveClient";
import { getStaffInitials } from "../utils/opsHelpers";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
type TicketPriority = "low" | "normal" | "high" | "urgent";
type StatusFilter = "all" | TicketStatus;

interface OpsTicketSummary {
  id: string;
  ticketCode: string;
  category: string;
  priority: TicketPriority;
  assigneeStaffId: string | null;
  assigneeName: string | null;
  orderId: string | null;
  orderLookupCode: string | null;
  linkedReturnId?: string | null;
  linkedReturnCode?: string | null;
  linkedReturnStatus?: string | null;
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
  priority: TicketPriority;
  assigneeStaffId: string | null;
  assigneeName: string | null;
  linkedReturnId?: string | null;
  linkedReturnCode?: string | null;
  linkedReturnStatus?: string | null;
  canEscalateToReturn?: boolean;
  subject: string;
  message: string;
  status: TicketStatus;
  customer: { fullName: string; emailMasked: string; phoneMasked: string };
  linkedOrder: {
    id: string | null;
    orderToken?: string | null;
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
    isInternal?: boolean;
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
  open: "warning",
  in_progress: "info",
  resolved: "success",
  closed: "neutral",
};

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
  closed: "Closed",
};

const STEP_ORDER: TicketStatus[] = ["open", "in_progress", "resolved", "closed"];

const NEXT_STEP_CTA: Record<TicketStatus, { next: TicketStatus; label: string } | null> = {
  open: { next: "in_progress", label: "Mark In Progress" },
  in_progress: { next: "resolved", label: "Mark Resolved" },
  resolved: { next: "closed", label: "Close Ticket" },
  closed: null,
};

const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

const CATEGORY_LABELS: Record<string, string> = {
  order_problem: "Order Problem",
  shipping_delivery: "Shipping & Delivery",
  product_quality: "Product Defect",
  product_defect: "Product Defect",
  size_exchange: "Size Exchange",
  sizing: "Size Exchange",
  returns_exchanges: "Returns & Exchanges",
  account: "Account",
  other: "Other",
  orders_shipping: "Orders & Shipping",
  payments_coupons: "Payments & Coupons",
  account_security: "Account Security",
};

const MOCK_OPS_DETAILS: Record<string, OpsTicketDetail> = {
  "TKT-7P2M9K": {
    id: "tkt_mock_open_1",
    ticketCode: "TKT-7P2M9K",
    category: "sizing",
    priority: "normal",
    assigneeStaffId: null,
    assigneeName: null,
    linkedReturnId: null,
    linkedReturnCode: null,
    linkedReturnStatus: null,
    canEscalateToReturn: true,
    subject: "Size exchange - EU 42 to EU 43",
    message:
      "Hi team, my sneaker order AUS-3R9W5T arrived in EU 42 and fits a bit tight. Can I exchange it for EU 43? The box and tags are untouched.",
    status: "open",
    customer: {
      fullName: "Budi Hartono",
      emailMasked: "b***@aus.local",
      phoneMasked: "+628****4821",
    },
    linkedOrder: {
      id: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
      orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
      lookupCode: "AUS-3R9W5T",
      status: "delivered",
      totalPaymentIdr: 1850000,
      deliveredAt: "2026-12-21T08:45:00.000Z",
      courierName: "AnterAja REG",
      awb: "SCP9910283746",
      primaryProductName: "Air Force 1 Low — Triple White",
    },
    messages: [],
    attachments: [
      {
        id: "tka_mock_1",
        originalName: "shoe-top.webp",
        mimeType: "image/webp",
        sizeBytes: 38420,
        width: 1200,
        height: 900,
        url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        createdAt: "2026-12-23T12:51:00.000Z",
      },
    ],
    createdAt: "2026-12-23T12:51:00.000Z",
    updatedAt: "2026-12-23T12:51:00.000Z",
    resolvedAt: null,
  },
  "TKT-4M9K2P": {
    id: "tkt_mock_res_2",
    ticketCode: "TKT-4M9K2P",
    category: "shipping_delivery",
    priority: "normal",
    assigneeStaffId: "stf_adm_1",
    assigneeName: "Budi Santoso",
    canEscalateToReturn: false,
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
        createdAt: "2026-12-19T05:26:00.000Z",
      },
    ],
    attachments: [],
    createdAt: "2026-12-19T05:12:00.000Z",
    updatedAt: "2026-12-19T05:26:00.000Z",
    resolvedAt: "2026-12-19T06:00:00.000Z",
  },
};

function toSummary(d: OpsTicketDetail): OpsTicketSummary {
  return {
    id: d.id,
    ticketCode: d.ticketCode,
    category: d.category,
    priority: d.priority,
    assigneeStaffId: d.assigneeStaffId,
    assigneeName: d.assigneeName,
    orderId: d.linkedOrder?.id ?? null,
    orderLookupCode: d.linkedOrder?.lookupCode ?? null,
    linkedReturnId: d.linkedReturnId ?? null,
    linkedReturnCode: d.linkedReturnCode ?? null,
    linkedReturnStatus: d.linkedReturnStatus ?? null,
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
  const { liveMode, role, staffUser, staffList } = useOps();
  const [searchParams] = useSearchParams();
  const deepTicket = searchParams.get("ticket");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [sortOrder, setSortOrder] = useState<"oldest" | "newest">("oldest");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [mockDetails, setMockDetails] = useState<Record<string, OpsTicketDetail>>(MOCK_OPS_DETAILS);
  const [liveTickets, setLiveTickets] = useState<OpsTicketSummary[]>([]);
  const [avgResponseMinutes, setAvgResponseMinutes] = useState<number | null>(null);
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string; role: string }>>([]);
  const [selectedCode, setSelectedCode] = useState<string>(deepTicket || (liveMode ? "" : "TKT-7P2M9K"));
  const [liveDetail, setLiveDetail] = useState<OpsTicketDetail | null>(null);

  const [composerMode, setComposerMode] = useState<"public" | "internal">("public");
  const [replyDraft, setReplyDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  const [revealOpen, setRevealOpen] = useState(false);
  const [revealedContact, setRevealedContact] = useState<{ ticketCode: string; email: string; phone: string } | null>(null);

  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escalateType, setEscalateType] = useState<"size_exchange" | "refund">("size_exchange");
  const [escalateReason, setEscalateReason] = useState("");

  const [newOpen, setNewOpen] = useState(false);
  const [newDraft, setNewDraft] = useState({
    customerId: SEED_CUSTOMER_PERSONAS[0]!.id,
    category: "order_problem",
    priority: "normal" as TicketPriority,
    orderLookupCode: "",
    subject: "",
    message: "",
  });
  const [newConfirmOpen, setNewConfirmOpen] = useState(false);

  const canMutate = role !== "developer";

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => window.clearTimeout(t);
  }, [search]);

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
    opsLiveApi
      .listTickets({
        status: statusFilter,
        priority: priorityFilter,
        category: categoryFilter,
        assigneeStaffId: assigneeFilter,
        sort: sortOrder,
        q: debouncedSearch || undefined,
      })
      .then((res) => {
        if (!active) return;
        setAvgResponseMinutes(res.avgResponseMinutes ?? null);
        const mapped: OpsTicketSummary[] = res.tickets.map((t) => ({
          ...t,
          priority: t.priority ?? "normal",
          assigneeStaffId: t.assigneeStaffId ?? null,
          assigneeName: t.assigneeName ?? null,
        }));
        setLiveTickets(mapped);
        setSelectedCode((prev) =>
          deepTicket && mapped.some((t) => t.ticketCode === deepTicket)
            ? deepTicket
            : prev && mapped.some((t) => t.ticketCode === prev)
              ? prev
              : (mapped[0]?.ticketCode ?? "")
        );
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load tickets.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, statusFilter, priorityFilter, categoryFilter, assigneeFilter, sortOrder, debouncedSearch, deepTicket]);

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
        setLiveDetail({
          ...res.ticket,
          priority: res.ticket.priority ?? "normal",
          assigneeStaffId: res.ticket.assigneeStaffId ?? null,
          assigneeName: res.ticket.assigneeName ?? null,
        });
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load ticket detail.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, selectedCode]);

  const allTickets = useMemo(
    () => (liveMode ? liveTickets : Object.values(mockDetails).map(toSummary)),
    [liveMode, liveTickets, mockDetails]
  );

  const counts = useMemo(
    () => ({
      all: allTickets.length,
      open: allTickets.filter((t) => t.status === "open").length,
      in_progress: allTickets.filter((t) => t.status === "in_progress").length,
      resolved: allTickets.filter((t) => t.status === "resolved").length,
      closed: allTickets.filter((t) => t.status === "closed").length,
    }),
    [allTickets]
  );

  const computedAvgResponse = useMemo(() => {
    if (liveMode) return avgResponseMinutes !== null ? `${avgResponseMinutes} min` : "—";
    const deltas = Object.values(mockDetails)
      .map((d) => {
        const firstStaff = d.messages.find((m) => m.senderRole === "staff" && !m.isInternal);
        if (!firstStaff) return null;
        return Math.max(1, Math.round((Date.parse(firstStaff.createdAt) - Date.parse(d.createdAt)) / 60_000));
      })
      .filter((v): v is number => v !== null);
    if (deltas.length === 0) return "—";
    return `${Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length)} min`;
  }, [liveMode, avgResponseMinutes, mockDetails]);

  const tickets = useMemo(() => {
    const base = liveMode
      ? liveTickets
      : allTickets.filter((t) => {
          if (statusFilter !== "all" && t.status !== statusFilter) return false;
          if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
          if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
          if (assigneeFilter === "unassigned" && t.assigneeStaffId) return false;
          if (assigneeFilter !== "all" && assigneeFilter !== "unassigned" && t.assigneeStaffId !== assigneeFilter) return false;
          const needle = debouncedSearch.toLowerCase();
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
    if (liveMode) return base;
    return [...base].sort((a, b) =>
      sortOrder === "oldest"
        ? Date.parse(a.createdAt) - Date.parse(b.createdAt)
        : Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }, [liveMode, liveTickets, allTickets, statusFilter, categoryFilter, priorityFilter, assigneeFilter, debouncedSearch, sortOrder]);

  const activeDetail: OpsTicketDetail | null = liveMode
    ? liveDetail
    : (selectedCode && mockDetails[selectedCode]) || null;

  const isOwnedByOther = Boolean(
    canMutate &&
      activeDetail?.assigneeStaffId &&
      staffUser?.id &&
      activeDetail.assigneeStaffId !== staffUser.id
  );

  const canInteractWithActive = canMutate && !isOwnedByOther;
  const activeStepIdx = activeDetail ? STEP_ORDER.indexOf(activeDetail.status) : 0;
  const nextStep = activeDetail ? NEXT_STEP_CTA[activeDetail.status] : null;
  const isContactRevealed = Boolean(activeDetail && revealedContact?.ticketCode === activeDetail.ticketCode);
  const canEscalate = Boolean(
    activeDetail &&
      canInteractWithActive &&
      (activeDetail.canEscalateToReturn ??
        (isTicketCategoryEscalatable(activeDetail.category) &&
          !activeDetail.linkedReturnId &&
          activeDetail.linkedOrder?.status === "delivered"))
  );

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDetail || !replyDraft.trim() || busy || !canInteractWithActive) return;
    setBusy(true);
    setErrorMsg(null);
    setToast(null);
    const isInternal = composerMode === "internal";
    try {
      if (liveMode) {
        const res = await opsLiveApi.replyTicket(activeDetail.ticketCode, replyDraft.trim(), isInternal);
        const ownerName = res.assigneeStaffId === staffUser?.id ? (staffUser?.fullName ?? activeDetail.assigneeName) : activeDetail.assigneeName;
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                assigneeStaffId: res.assigneeStaffId ?? prev.assigneeStaffId,
                assigneeName: ownerName,
                messages: [...prev.messages, res.message],
              }
            : prev
        );
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === activeDetail.ticketCode
              ? {
                  ...t,
                  status: res.status,
                  assigneeStaffId: res.assigneeStaffId ?? t.assigneeStaffId,
                  assigneeName: ownerName,
                  messageCount: t.messageCount + 1,
                }
              : t
          )
        );
      } else {
        const msg = {
          id: `tkm_mock_${Date.now()}`,
          senderRole: "staff" as const,
          senderDisplayName: staffUser?.fullName ?? "Support Staff",
          body: replyDraft.trim(),
          isInternal,
          createdAt: new Date().toISOString(),
        };
        const nextStatus: TicketStatus =
          !isInternal && activeDetail.status === "open" ? "in_progress" : activeDetail.status;
        setMockDetails((prev) => ({
          ...prev,
          [activeDetail.ticketCode]: {
            ...activeDetail,
            status: nextStatus,
            assigneeStaffId: activeDetail.assigneeStaffId ?? staffUser?.id ?? null,
            assigneeName: activeDetail.assigneeName ?? staffUser?.fullName ?? null,
            messages: [...activeDetail.messages, msg],
            updatedAt: msg.createdAt,
          },
        }));
      }
      setReplyDraft("");
      setToast(isInternal ? "Internal note saved (staff-only)." : `Reply posted on ${activeDetail.ticketCode}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: TicketStatus) => {
    if (!activeDetail || busy || !canInteractWithActive) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.updateTicketStatus(activeDetail.ticketCode, nextStatus);
        setLiveDetail((prev) =>
          prev ? { ...prev, status: res.status, updatedAt: res.updatedAt, resolvedAt: res.resolvedAt } : prev
        );
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === activeDetail.ticketCode ? { ...t, status: res.status } : t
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
            resolvedAt: nextStatus === "resolved" || nextStatus === "closed" ? nowIso : activeDetail.resolvedAt,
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

  const handleMetaUpdate = async (patch: { priority?: TicketPriority; assigneeStaffId?: string | null }) => {
    if (!activeDetail || !canMutate) return;
    setErrorMsg(null);
    try {
      const nextAssigneeName =
        patch.assigneeStaffId === undefined
          ? activeDetail.assigneeName
          : patch.assigneeStaffId === null
            ? null
            : (staffOptions.find((s) => s.id === patch.assigneeStaffId)?.fullName ??
              (patch.assigneeStaffId === staffUser?.id ? staffUser?.fullName ?? "Me" : "Assigned Staff"));
      if (liveMode) {
        await opsLiveApi.updateTicketMeta(activeDetail.ticketCode, patch);
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                priority: patch.priority ?? prev.priority,
                assigneeStaffId: patch.assigneeStaffId !== undefined ? patch.assigneeStaffId : prev.assigneeStaffId,
                assigneeName: nextAssigneeName,
              }
            : prev
        );
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === activeDetail.ticketCode
              ? {
                  ...t,
                  priority: patch.priority ?? t.priority,
                  assigneeStaffId: patch.assigneeStaffId !== undefined ? patch.assigneeStaffId : t.assigneeStaffId,
                  assigneeName: nextAssigneeName,
                }
              : t
          )
        );
      } else {
        setMockDetails((prev) => ({
          ...prev,
          [activeDetail.ticketCode]: {
            ...activeDetail,
            priority: patch.priority ?? activeDetail.priority,
            assigneeStaffId: patch.assigneeStaffId !== undefined ? patch.assigneeStaffId : activeDetail.assigneeStaffId,
            assigneeName: nextAssigneeName,
          },
        }));
      }
      setToast(patch.assigneeStaffId !== undefined ? "Ticket ownership updated & audited." : "Ticket priority updated.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update ticket.");
    }
  };

  const handleEscalateSubmit = async () => {
    if (!activeDetail || !canEscalate) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.escalateTicketToReturn(activeDetail.ticketCode, {
          requestType: escalateType,
          reason: escalateReason.trim() || undefined,
        });
        const r = res.returnRequest;
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                linkedReturnId: r.id,
                linkedReturnCode: r.returnCode,
                linkedReturnStatus: r.status,
                canEscalateToReturn: false,
                status: prev.status === "open" ? "in_progress" : prev.status,
              }
            : prev
        );
        setToast(`Escalated to ${r.returnCode} in Returns & Size Product Exchange.`);
      } else {
        const code = `RET-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        setMockDetails((prev) => ({
          ...prev,
          [activeDetail.ticketCode]: {
            ...activeDetail,
            linkedReturnId: `ret_${Date.now()}`,
            linkedReturnCode: code,
            linkedReturnStatus: "pending_review",
            canEscalateToReturn: false,
            status: "in_progress",
          },
        }));
        setToast(`Escalated to ${code} (Pending Review).`);
      }
      setEscalateOpen(false);
      setEscalateReason("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Escalation failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCommitNewTicket = async (token: string) => {
    setNewConfirmOpen(false);
    try {
      if (liveMode) {
        await opsLiveApi.createTicket(
          {
            customerId: newDraft.customerId,
            category: newDraft.category,
            priority: newDraft.priority,
            orderLookupCode: newDraft.orderLookupCode.trim() || null,
            subject: newDraft.subject.trim(),
            message: newDraft.message.trim(),
          },
          token
        );
        const list = await opsLiveApi.listTickets({ status: statusFilter, sort: sortOrder });
        setLiveTickets(
          list.tickets.map((t) => ({
            ...t,
            priority: t.priority ?? "normal",
            assigneeStaffId: t.assigneeStaffId ?? null,
            assigneeName: t.assigneeName ?? null,
          }))
        );
      } else {
        const cust = SEED_CUSTOMER_PERSONAS.find((c) => c.id === newDraft.customerId) ?? SEED_CUSTOMER_PERSONAS[0]!;
        const code = `TKT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
        const nowIso = new Date().toISOString();
        setMockDetails((prev) => ({
          [code]: {
            id: `tkt_${Date.now()}`,
            ticketCode: code,
            category: newDraft.category,
            priority: newDraft.priority,
            assigneeStaffId: staffUser?.id ?? null,
            assigneeName: staffUser?.fullName ?? null,
            subject: newDraft.subject.trim() || "Staff-initiated support ticket",
            message: newDraft.message.trim() || "Opened by operations team.",
            status: "open",
            customer: { fullName: cust.fullName, emailMasked: cust.emailMasked, phoneMasked: cust.phoneMasked },
            linkedOrder: null,
            messages: [],
            attachments: [],
            createdAt: nowIso,
            updatedAt: nowIso,
            resolvedAt: null,
          },
          ...prev,
        }));
        setSelectedCode(code);
      }
      setNewOpen(false);
      setToast("New support ticket created.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create ticket.");
    }
  };

  return (
    <div className="space-y-4" data-testid="ops-tickets-console">
      {/* Header — Settings & Export removed per v1.7.0 FR-add-05 & FR-add-10 */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Support Tickets
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Single-admin owned inquiry queue. Review linked delivered orders and evidence photos, or escalate defects &amp; size exchanges to Returns.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!canMutate && <StatusBadge tone="info">Developer Read-Only View</StatusBadge>}
          {canMutate && (
            <button
              type="button"
              data-testid="tickets-new-btn"
              onClick={() => setNewOpen(true)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              New Ticket
            </button>
          )}
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Open Tickets</span>
            <StatusBadge tone={counts.open > 0 ? "warning" : "success"}>
              {counts.open > 0 ? "Needs Triage" : "Clear"}
            </StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.open}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Awaiting triage</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">In Progress</span>
            <StatusBadge tone="info">Active</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.in_progress}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Owned by assigned admin</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Resolved</span>
            <StatusBadge tone="success">Completed</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.resolved}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Completed inquiries</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Avg. First Response</span>
            <StatusBadge tone="neutral">SLA</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{computedAvgResponse}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Target: &lt; 30 min</p>
        </div>
      </div>

      {/* Status Tabs + Search + Filters */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-2.5">
        <div role="tablist" aria-label="Ticket status filter" className="flex items-center gap-4 overflow-x-auto flex-nowrap whitespace-nowrap">
          {(
            [
              { id: "all", label: `All (${counts.all})` },
              { id: "open", label: `Open (${counts.open})` },
              { id: "in_progress", label: `In Progress (${counts.in_progress})` },
              { id: "resolved", label: `Resolved (${counts.resolved})` },
              { id: "closed", label: `Closed (${counts.closed})` },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`tickets-tab-${tab.id}`}
                onClick={() => setStatusFilter(tab.id)}
                className={`pb-1.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer shrink-0 ${
                  active
                    ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:flex-none">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search tickets"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tickets, orders, or customers..."
              className="w-full h-8 pl-8 pr-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]"
            />
          </div>
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]"
          >
            <option value="all">Category: All</option>
            <option value="product_quality">Product Defect</option>
            <option value="sizing">Size Exchange</option>
            <option value="order_problem">Order Problem</option>
            <option value="shipping_delivery">Shipping &amp; Delivery</option>
            <option value="account">Account</option>
          </select>
          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]"
          >
            <option value="all">Priority: All</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px]"
          >
            <option value="all">Assignee: All</option>
            <option value="unassigned">Unassigned</option>
            {staffOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      {/* 3-Column Redesign Workspace (matching redesign_support_ticket_page_1.jpeg) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Queue */}
        <aside className="lg:col-span-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col overflow-hidden min-h-[540px]">
          <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-bold">Queue ({tickets.length})</span>
            <select
              aria-label="Sort ticket queue"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as "oldest" | "newest")}
              className="text-[11.5px] bg-transparent font-medium text-[var(--text-secondary)] cursor-pointer"
            >
              <option value="oldest">Sort: Oldest</option>
              <option value="newest">Sort: Newest</option>
            </select>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] overflow-y-auto max-h-[600px] flex-1">
            {tickets.length === 0 ? (
              <p className="p-6 text-center text-[12.5px] text-[var(--text-muted)]">No tickets match filters.</p>
            ) : (
              tickets.map((t) => {
                const active = selectedCode === t.ticketCode;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`ticket-row-${t.ticketCode}`}
                    onClick={() => setSelectedCode(t.ticketCode)}
                    className={`w-full text-left p-3.5 space-y-1.5 cursor-pointer transition-colors ${
                      active ? "bg-[var(--brand-soft)]/70" : "hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                        {t.ticketCode}
                      </span>
                      <StatusBadge tone={STATUS_BADGE_TONE[t.status]}>
                        {STATUS_LABELS[t.status]}
                      </StatusBadge>
                    </div>
                    <p className="text-[13px] font-bold text-[var(--text-primary)] line-clamp-2 leading-snug">
                      {t.subject}
                    </p>
                    <p className="text-[11.5px] text-[var(--text-secondary)] truncate">
                      {t.customerName} · {CATEGORY_LABELS[t.category] ?? t.category}
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      {t.orderLookupCode ? (
                        <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--bg-muted)] text-[var(--text-primary)]">
                          {t.orderLookupCode}
                        </span>
                      ) : (
                        <span />
                      )}
                      <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        {formatDateWib(t.createdAt, false)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <p className="px-3.5 py-2 border-t border-[var(--border-subtle)] text-[11px] text-center text-[var(--text-muted)]">
            Showing {tickets.length} of {allTickets.length} tickets
          </p>
        </aside>

        {/* Center Thread Workspace */}
        <section className="lg:col-span-6 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col overflow-hidden min-h-[540px]">
          {!activeDetail ? (
            <div className="flex-1 flex items-center justify-center p-10 text-[13px] text-[var(--text-muted)]">
              Select a ticket from the queue to inspect the thread.
            </div>
          ) : (
            <>
              <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[12px] font-bold text-[var(--text-secondary)]">
                      {activeDetail.ticketCode}
                    </span>
                    <StatusBadge tone={STATUS_BADGE_TONE[activeDetail.status]}>
                      {STATUS_LABELS[activeDetail.status]}
                    </StatusBadge>
                    <StatusBadge tone={activeDetail.priority === "urgent" ? "danger" : activeDetail.priority === "high" ? "warning" : "info"}>
                      {PRIORITY_LABELS[activeDetail.priority]}
                    </StatusBadge>
                    <StatusBadge tone="neutral">
                      {CATEGORY_LABELS[activeDetail.category] ?? activeDetail.category}
                    </StatusBadge>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    Opened {formatDateWib(activeDetail.createdAt, true)}
                  </span>
                </div>

                <h2 className="font-display text-[19px] font-bold text-[var(--text-primary)]">
                  {activeDetail.subject}
                </h2>

                {/* 4-Step Horizontal Progress Stepper + Forward CTA */}
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <ol aria-label="Ticket progress" className="flex items-center gap-2 sm:gap-4 flex-1 min-w-[220px]">
                    {STEP_ORDER.map((st, idx) => {
                      const done = idx < activeStepIdx;
                      const current = idx === activeStepIdx;
                      return (
                        <li key={st} className="flex items-center gap-1.5 flex-1 last:flex-none">
                          <span
                            className={`w-5 h-5 rounded-full border-2 flex items-center justify-center text-[10px] shrink-0 ${
                              done
                                ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[#FFFDF9]"
                                : current
                                  ? "border-[var(--brand-primary-aa)] bg-[var(--bg-elevated)]"
                                  : "border-[var(--border-strong)] bg-[var(--bg-elevated)]"
                            }`}
                          >
                            {done ? (
                              <Check className="w-3 h-3" aria-hidden="true" />
                            ) : current ? (
                              <span className="w-2 h-2 rounded-full bg-[var(--brand-primary-aa)]" />
                            ) : null}
                          </span>
                          <span
                            className={`text-[11px] font-semibold hidden sm:inline whitespace-nowrap ${
                              current || done ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
                            }`}
                          >
                            {STATUS_LABELS[st]}
                          </span>
                          {idx < STEP_ORDER.length - 1 && (
                            <span
                              className={`h-[2px] min-w-[20px] flex-1 rounded ${
                                done ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-subtle)]"
                              }`}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  {canInteractWithActive && nextStep && (
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="ticket-advance-status-btn"
                      onClick={() => void handleStatusChange(nextStep.next)}
                      className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {nextStep.label}
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {isOwnedByOther && (
                  <div
                    role="status"
                    data-testid="ticket-ownership-lock-banner"
                    className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/40 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] font-medium text-[var(--status-warning-ink)] flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      Owned by <strong>{activeDetail.assigneeName ?? "another admin"}</strong>. Reassign in Ticket Details to reply.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleMetaUpdate({ assigneeStaffId: staffUser?.id ?? null })}
                      className="text-[11.5px] font-bold underline cursor-pointer shrink-0"
                    >
                      Take Ownership
                    </button>
                  </div>
                )}
              </div>

              {/* Conversation Thread */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 max-h-[380px]">
                {/* Initial Customer Message + Private WebP Evidence */}
                <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11px] font-bold flex items-center justify-center">
                        {getStaffInitials(activeDetail.customer.fullName)}
                      </span>
                      <span className="text-[12.5px] font-bold">{activeDetail.customer.fullName}</span>
                      <StatusBadge tone="neutral">Customer</StatusBadge>
                    </div>
                    <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                      {formatDateWib(activeDetail.createdAt, true)}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">{activeDetail.message}</p>
                  {activeDetail.attachments.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex flex-wrap gap-2">
                        {activeDetail.attachments.map((att) => (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                            className="w-16 h-16 rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-elevated)] cursor-pointer hover:opacity-90"
                            title={`Inspect ${att.originalName}`}
                          >
                            <img src={att.url} alt={att.originalName} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                      <p className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                        <Paperclip className="w-3 h-3" aria-hidden="true" />
                        {activeDetail.attachments.length} private WebP attachment(s)
                      </p>
                    </div>
                  )}
                </div>

                {activeDetail.messages.length === 0 ? (
                  <p className="text-center text-[12px] text-[var(--text-muted)] py-3">
                    No replies yet. Ticket is waiting in triage queue.
                  </p>
                ) : (
                  activeDetail.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-[var(--radius-lg)] border p-3.5 space-y-1 ${
                        m.isInternal
                          ? "border-amber-500/40 bg-amber-500/10"
                          : m.senderRole === "staff"
                            ? "border-[var(--border-strong)] bg-[var(--bg-peach-soft)] ml-6"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] mr-6"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                          {m.senderDisplayName}
                          {m.isInternal ? (
                            <StatusBadge tone="warning">Internal Note</StatusBadge>
                          ) : (
                            <StatusBadge tone={m.senderRole === "staff" ? "info" : "neutral"}>
                              {m.senderRole === "staff" ? "Staff" : "Customer"}
                            </StatusBadge>
                          )}
                        </span>
                        <span className="font-mono text-[var(--text-muted)]">
                          {formatDateWib(m.createdAt, true)}
                        </span>
                      </div>
                      <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">{m.body}</p>
                    </div>
                  ))
                )}
              </div>

              {/* Public Reply / Internal Note Composer */}
              <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 space-y-2.5">
                {!canMutate ? (
                  <p
                    data-testid="tickets-developer-readonly-notice"
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
                  >
                    Developer Audit Mode: Support Tickets are strictly read-only (403 on replies, notes, assignment, and escalation).
                  </p>
                ) : (
                  <form onSubmit={handleReply} className="space-y-2">
                    <div className="flex items-center gap-4 border-b border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setComposerMode("public")}
                        className={`pb-1.5 text-[12.5px] font-semibold border-b-2 cursor-pointer ${
                          composerMode === "public"
                            ? "border-[var(--brand-primary-aa)] text-[var(--text-primary)]"
                            : "border-transparent text-[var(--text-muted)]"
                        }`}
                      >
                        Public Reply
                      </button>
                      <button
                        type="button"
                        data-testid="ticket-internal-note-tab"
                        onClick={() => setComposerMode("internal")}
                        className={`pb-1.5 text-[12.5px] font-semibold border-b-2 inline-flex items-center gap-1 cursor-pointer ${
                          composerMode === "internal"
                            ? "border-amber-600 text-[var(--text-primary)]"
                            : "border-transparent text-[var(--text-muted)]"
                        }`}
                      >
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Internal Note
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      disabled={!canInteractWithActive || activeDetail.status === "closed"}
                      data-testid="ticket-reply-input"
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      placeholder={
                        composerMode === "internal"
                          ? "Write a staff-only internal note (never visible to customer)..."
                          : `Write a reply to ${activeDetail.customer.fullName}...`
                      }
                      className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] disabled:opacity-60"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {composerMode === "internal" ? "Staff-only · audit logged" : "Customer notified on send"}
                      </span>
                      <button
                        type="submit"
                        disabled={busy || !replyDraft.trim() || !canInteractWithActive || activeDetail.status === "closed"}
                        data-testid="ticket-reply-send"
                        className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {composerMode === "internal" ? "Save Note" : "Send Reply"}
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </section>

        {/* Right Context Panel: Ticket Details, Customer, Linked Order & Escalation */}
        <aside className="lg:col-span-3 space-y-3.5">
          {activeDetail && (
            <>
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-bold">Ticket Details</h3>
                  {canMutate && !activeDetail.assigneeStaffId && (
                    <button
                      type="button"
                      data-testid="ticket-claim-btn"
                      onClick={() => void handleMetaUpdate({ assigneeStaffId: staffUser?.id ?? null })}
                      className="text-[11.5px] font-semibold brand-link inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Claim
                    </button>
                  )}
                </div>
                <div className="space-y-2.5 text-[12.5px]">
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Priority</span>
                    <select
                      aria-label="Ticket priority"
                      disabled={!canMutate}
                      value={activeDetail.priority}
                      onChange={(e) => void handleMetaUpdate({ priority: e.target.value as TicketPriority })}
                      className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium"
                    >
                      <option value="low">Low</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Assignee</span>
                    <select
                      aria-label="Ticket assignee"
                      data-testid="ticket-assignee-select"
                      disabled={!canMutate}
                      value={activeDetail.assigneeStaffId ?? ""}
                      onChange={(e) => void handleMetaUpdate({ assigneeStaffId: e.target.value || null })}
                      className="h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] font-medium max-w-[160px]"
                    >
                      <option value="">Unassigned</option>
                      {staffOptions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">Category</span>
                    <span className="font-medium text-right">{CATEGORY_LABELS[activeDetail.category] ?? activeDetail.category}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">SLA Status</span>
                    <span className="font-semibold text-[var(--status-warning-ink)]">
                      {activeDetail.messages.some((m) => m.senderRole === "staff" && !m.isInternal)
                        ? "Responded"
                        : "Waiting first reply"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
                <h3 className="text-[13.5px] font-bold">Customer</h3>
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0">
                    {getStaffInitials(activeDetail.customer.fullName)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold truncate">{activeDetail.customer.fullName}</p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">● Verified</p>
                  </div>
                </div>
                <div className="space-y-1 text-[12px] font-mono text-[var(--text-secondary)]">
                  <p className="truncate">
                    {isContactRevealed ? revealedContact?.email : activeDetail.customer.emailMasked}
                  </p>
                  <p>
                    {isContactRevealed ? revealedContact?.phone : activeDetail.customer.phoneMasked}
                  </p>
                </div>
                {!isContactRevealed && (
                  <button
                    type="button"
                    data-testid="ticket-reveal-contact-btn"
                    onClick={() => setRevealOpen(true)}
                    className="w-full h-8 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Reveal Contact
                  </button>
                )}
                <p className="text-[10.5px] text-[var(--text-muted)]">Audit logged.</p>
              </div>

              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-bold">Linked Order</h3>
                  {activeDetail.linkedOrder?.orderToken && (
                    <Link
                      to={`/admin/orders/${activeDetail.linkedOrder.orderToken}`}
                      className="text-[11.5px] font-semibold brand-link inline-flex items-center gap-0.5 hover:underline"
                    >
                      Open
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
                {!activeDetail.linkedOrder ? (
                  <p className="text-[12px] text-[var(--text-muted)]">No order linked to this ticket.</p>
                ) : (
                  <div className="space-y-2.5 text-[12px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold">{activeDetail.linkedOrder.lookupCode}</span>
                      <StatusBadge tone="success">
                        {(activeDetail.linkedOrder.status ?? "delivered").replace(/_/g, " ")}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Package className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                        <span className="truncate font-medium">
                          {activeDetail.linkedOrder.primaryProductName ?? "Sneaker Order"}
                        </span>
                      </div>
                      {activeDetail.linkedOrder.totalPaymentIdr !== null && (
                        <span className="font-mono-num font-bold shrink-0">
                          {formatIdr(activeDetail.linkedOrder.totalPaymentIdr)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {activeDetail.linkedOrder.courierName ?? "Courier"}
                      {activeDetail.linkedOrder.deliveredAt
                        ? ` · Delivered ${formatDateWib(activeDetail.linkedOrder.deliveredAt, false)}`
                        : ""}
                    </p>

                    {activeDetail.linkedReturnCode ? (
                      <Link
                        to={`/admin/returns/${activeDetail.linkedReturnCode}`}
                        data-testid="ticket-linked-return-link"
                        className="w-full h-9 rounded-[var(--radius-md)] border border-[var(--status-info-ink)]/30 bg-[var(--status-info-bg)] text-[var(--status-info-ink)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Open {activeDetail.linkedReturnCode} ({(activeDetail.linkedReturnStatus ?? "pending").replace(/_/g, " ")})
                      </Link>
                    ) : canEscalate ? (
                      <button
                        type="button"
                        data-testid="ticket-escalate-return-btn"
                        onClick={() => {
                          setEscalateType(activeDetail.category === "product_quality" ? "refund" : "size_exchange");
                          setEscalateOpen(true);
                        }}
                        className="w-full h-9 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Approve &amp; Escalate to Return
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Reveal Contact Typed Confirm Modal */}
      {activeDetail && (
        <TypedConfirmCrudModal
          open={revealOpen}
          onClose={() => setRevealOpen(false)}
          title="Reveal Customer Contact"
          description="Type CONFIRM to unmask customer email and phone on this ticket (logged to ops.audit_logs)."
          expectedToken="CONFIRM"
          diffs={[
            { field: "ticketCode", before: activeDetail.ticketCode, after: activeDetail.ticketCode },
            { field: "email", before: activeDetail.customer.emailMasked, after: "Unmasked (audit logged)" },
          ]}
          onConfirm={async (token) => {
            setRevealOpen(false);
            if (liveMode) {
              try {
                const res = await opsLiveApi.revealTicketContact(activeDetail.ticketCode, token);
                setRevealedContact({ ticketCode: activeDetail.ticketCode, ...res });
                setToast("Customer contact revealed & audited.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Failed to reveal contact.");
              }
            } else {
              setRevealedContact({
                ticketCode: activeDetail.ticketCode,
                email: "budi@aus.local",
                phone: "+6281234564821",
              });
              setToast("Customer contact revealed & audited.");
            }
          }}
        />
      )}

      {/* Escalate to Return / Size Exchange Modal */}
      {escalateOpen && activeDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Approve and Escalate to Return"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[17px] font-bold">Approve &amp; Escalate Ticket</h2>
              <button
                type="button"
                aria-label="Close escalation modal"
                onClick={() => setEscalateOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Create a ticket-driven record in <strong>Returns &amp; Size Product Exchange</strong> linked to order{" "}
              <span className="font-mono font-semibold">{activeDetail.linkedOrder?.lookupCode}</span>.
            </p>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium">Resolution Type</span>
                <select
                  value={escalateType}
                  onChange={(e) => setEscalateType(e.target.value as "size_exchange" | "refund")}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="size_exchange">Size Product Exchange (terminates at Exchanged)</option>
                  <option value="refund">Return &amp; Refund (terminates at Refunded)</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Approval Note (optional)</span>
                <textarea
                  rows={3}
                  value={escalateReason}
                  onChange={(e) => setEscalateReason(e.target.value)}
                  placeholder="Initial defect or size-exchange verification note..."
                  className="w-full p-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEscalateOpen(false)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="ticket-escalate-confirm-btn"
                onClick={() => void handleEscalateSubmit()}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
              >
                Create Return Request
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Ticket Modal */}
      {newOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#15110F]/55">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New Support Ticket"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[17px] font-bold">New Support Ticket</h2>
              <button type="button" aria-label="Close new ticket modal" onClick={() => setNewOpen(false)} className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium">Customer</span>
                <select
                  value={newDraft.customerId}
                  onChange={(e) => setNewDraft((d) => ({ ...d, customerId: e.target.value }))}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  {SEED_CUSTOMER_PERSONAS.map((c) => (
                    <option key={c.id} value={c.id}>{c.fullName}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Category</span>
                <select
                  value={newDraft.category}
                  onChange={(e) => setNewDraft((d) => ({ ...d, category: e.target.value }))}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="order_problem">Order Problem</option>
                  <option value="product_quality">Product Defect</option>
                  <option value="sizing">Size Exchange</option>
                  <option value="shipping_delivery">Shipping &amp; Delivery</option>
                  <option value="account">Account</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Subject</span>
                <input
                  type="text"
                  value={newDraft.subject}
                  onChange={(e) => setNewDraft((d) => ({ ...d, subject: e.target.value }))}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Message</span>
                <textarea
                  rows={3}
                  value={newDraft.message}
                  onChange={(e) => setNewDraft((d) => ({ ...d, message: e.target.value }))}
                  className="w-full p-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewOpen(false)} className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[13px] font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewOpen(false);
                  setNewConfirmOpen(true);
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      <TypedConfirmCrudModal
        open={newConfirmOpen}
        onClose={() => setNewConfirmOpen(false)}
        title="Confirm New Ticket"
        description="Type NEW-TICKET to open a staff-initiated support ticket."
        expectedToken="NEW-TICKET"
        diffs={[
          { field: "category", before: "—", after: newDraft.category },
          { field: "subject", before: "—", after: newDraft.subject.trim() || "Staff-initiated ticket" },
        ]}
        onConfirm={handleCommitNewTicket}
      />

      {/* Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
          >
            <div onClick={(e) => e.stopPropagation()} className="max-w-2xl w-full space-y-2 text-center">
              <img src={lightbox.url} alt={lightbox.name} className="max-h-[75vh] mx-auto rounded-[var(--radius-lg)]" />
              <p className="text-[12px] text-white/80 font-mono">{lightbox.name}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
