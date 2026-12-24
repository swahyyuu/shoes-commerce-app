import {
  Download,
  Info,
  Package,
  Paperclip,
  Plus,
  Search,
  Send,
  Settings,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { SEED_CUSTOMER_PERSONAS } from "../data/mockData";
import { opsLiveApi } from "../services/liveClient";
import { buildCsv, downloadCsvFile as downloadCsv } from "../utils/csv";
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

interface TicketSettingsState {
  defaultPriority: TicketPriority;
  slaFirstResponseMinutes: number;
  slaResolutionHours: number;
  allowCustomerAttachments: boolean;
}

const DEFAULT_TICKET_SETTINGS: TicketSettingsState = {
  defaultPriority: "normal",
  slaFirstResponseMinutes: 30,
  slaResolutionHours: 24,
  allowCustomerAttachments: true,
};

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

const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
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
    priority: "high",
    assigneeStaffId: null,
    assigneeName: null,
    subject: "Minor scuff mark on left shoe heel box",
    message:
      "Just received my Air Force 1 Triple White pair. The box corner arrived slightly dented and there is a small mark on the left heel. Please advise next steps.",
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
    priority: "normal",
    assigneeStaffId: "stf_1",
    assigneeName: "Budi Santoso",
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
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [mockDetails, setMockDetails] = useState<Record<string, OpsTicketDetail>>(MOCK_OPS_DETAILS);
  const [liveTickets, setLiveTickets] = useState<OpsTicketSummary[]>([]);
  const [avgResponseMinutes, setAvgResponseMinutes] = useState<number | null>(null);
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string; role: string }>>([]);
  const [selectedCode, setSelectedCode] = useState<string>(liveMode ? "" : "TKT-7P2M9K");
  const [liveDetail, setLiveDetail] = useState<OpsTicketDetail | null>(null);
  const [loading, setLoading] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<TicketSettingsState>(DEFAULT_TICKET_SETTINGS);
  const [settingsDraft, setSettingsDraft] = useState<TicketSettingsState>(DEFAULT_TICKET_SETTINGS);
  const [settingsConfirmOpen, setSettingsConfirmOpen] = useState(false);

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

  const [replyDraft, setReplyDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 200);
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

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    Promise.all([opsLiveApi.getChatStaffOptions(), opsLiveApi.getTicketSettings()])
      .then(([sRes, cfgRes]) => {
        if (!active) return;
        setStaffOptions(sRes.staff);
        setSettings(cfgRes.settings);
        setSettingsDraft(cfgRes.settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    setLoading(true);
    opsLiveApi
      .listTickets({
        status: statusFilter,
        priority: priorityFilter,
        category: categoryFilter,
        assigneeStaffId: assigneeFilter,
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
          prev && mapped.some((t) => t.ticketCode === prev) ? prev : (mapped[0]?.ticketCode ?? "")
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
  }, [liveMode, statusFilter, priorityFilter, categoryFilter, assigneeFilter, debouncedSearch]);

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
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "Failed to load ticket detail.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, selectedCode]);

  const allUnfiltered = useMemo(
    () => (liveMode ? liveTickets : Object.values(mockDetails).map(toSummary)),
    [liveMode, liveTickets, mockDetails]
  );

  const counts = useMemo(
    () => ({
      all: allUnfiltered.length,
      open: allUnfiltered.filter((t) => t.status === "open").length,
      in_progress: allUnfiltered.filter((t) => t.status === "in_progress").length,
      resolved: allUnfiltered.filter((t) => t.status === "resolved").length,
      closed: allUnfiltered.filter((t) => t.status === "closed").length,
    }),
    [allUnfiltered]
  );

  const computedAvgResponse = useMemo(() => {
    if (liveMode) return avgResponseMinutes !== null ? `${avgResponseMinutes} min` : "—";
    const deltas = Object.values(mockDetails)
      .map((d) => {
        const firstStaff = d.messages.find((m) => m.senderRole === "staff");
        if (!firstStaff) return null;
        return Math.max(1, Math.round((Date.parse(firstStaff.createdAt) - Date.parse(d.createdAt)) / 60_000));
      })
      .filter((v): v is number => v !== null);
    if (deltas.length === 0) return "—";
    return `${Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length)} min`;
  }, [liveMode, avgResponseMinutes, mockDetails]);

  const tickets = useMemo(() => {
    if (liveMode) return liveTickets;
    const all = Object.values(mockDetails).map(toSummary);
    const needle = debouncedSearch.toLowerCase();
    return all.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (categoryFilter !== "all" && t.category !== categoryFilter) return false;
      if (priorityFilter !== "all" && t.priority !== priorityFilter) return false;
      if (assigneeFilter === "unassigned" && t.assigneeStaffId) return false;
      if (assigneeFilter !== "all" && assigneeFilter !== "unassigned" && t.assigneeStaffId !== assigneeFilter) {
        return false;
      }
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
  }, [liveMode, liveTickets, mockDetails, statusFilter, categoryFilter, priorityFilter, assigneeFilter, debouncedSearch]);

  const activeDetail: OpsTicketDetail | null = liveMode
    ? liveDetail
    : (selectedCode && mockDetails[selectedCode]) || null;

  const canMutate = role !== "developer";

  const handleExport = async () => {
    setErrorMsg(null);
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportTicketsCsv();
        downloadCsv("aus-support-tickets.csv", csv);
      } else {
        downloadCsv(
          "aus-support-tickets.csv",
          buildCsv(
            ["ticket_code", "status", "priority", "category", "assignee", "customer", "order_code", "subject", "opened_wib"],
            tickets.map((t) => [
              t.ticketCode,
              t.status,
              t.priority,
              t.category,
              t.assigneeName ?? "Unassigned",
              t.customerName,
              t.orderLookupCode ?? "",
              t.subject,
              formatDateWib(t.createdAt, true),
            ])
          )
        );
      }
      setToast("Support tickets exported (formula-safe CSV).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to export tickets.");
    }
  };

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
            ? { ...prev, status: res.status, updatedAt: res.updatedAt, resolvedAt: res.resolvedAt }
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

  const handleMetaUpdate = async (patch: { priority?: TicketPriority; assigneeStaffId?: string | null }) => {
    if (!activeDetail || !canMutate) return;
    try {
      if (liveMode) {
        await opsLiveApi.updateTicketMeta(activeDetail.ticketCode, patch);
        const assigneeName =
          patch.assigneeStaffId === undefined
            ? activeDetail.assigneeName
            : (staffOptions.find((s) => s.id === patch.assigneeStaffId)?.fullName ?? null);
        setLiveDetail((prev) =>
          prev
            ? {
                ...prev,
                priority: patch.priority ?? prev.priority,
                assigneeStaffId: patch.assigneeStaffId !== undefined ? patch.assigneeStaffId : prev.assigneeStaffId,
                assigneeName,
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
                  assigneeName,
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
            assigneeName: patch.assigneeStaffId === null ? null : (activeDetail.assigneeName ?? "Staff"),
          },
        }));
      }
      setToast("Ticket updated.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update ticket.");
    }
  };

  const handleCommitSettings = async (token: string) => {
    setSettingsConfirmOpen(false);
    try {
      if (liveMode) {
        await opsLiveApi.updateTicketSettings(settingsDraft, token);
      }
      setSettings(settingsDraft);
      setSettingsOpen(false);
      setToast("Ticket settings saved (TICKET-SETTINGS audited).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save settings.");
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
        const list = await opsLiveApi.listTickets({ status: statusFilter });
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
            assigneeStaffId: null,
            assigneeName: null,
            subject: newDraft.subject.trim() || "Staff-initiated support ticket",
            message: newDraft.message.trim() || "Opened by operations team.",
            status: "open",
            customer: {
              fullName: cust.fullName,
              emailMasked: cust.emailMasked,
              phoneMasked: cust.phoneMasked,
            },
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
      setNewDraft({
        customerId: SEED_CUSTOMER_PERSONAS[0]!.id,
        category: "order_problem",
        priority: "normal",
        orderLookupCode: "",
        subject: "",
        message: "",
      });
      setToast("New support ticket created.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create ticket.");
    }
  };

  return (
    <div className="space-y-5" data-testid="ops-tickets-console">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Support Tickets
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Review customer inquiries, inspect linked delivered orders and private WebP evidence, reply, and manage status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          {!canMutate && <StatusBadge tone="info">Developer Read-Only View</StatusBadge>}
          <button
            type="button"
            data-testid="tickets-export-btn"
            onClick={() => void handleExport()}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export Tickets
          </button>
          <button
            type="button"
            data-testid="tickets-settings-btn"
            onClick={() => {
              setSettingsDraft(settings);
              setSettingsOpen(true);
            }}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
            Settings
          </button>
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
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Open Tickets</span>
            <StatusBadge tone={counts.open > 0 ? "warning" : "success"}>
              {counts.open > 0 ? "Awaiting" : "Clear"}
            </StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.open}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Awaiting triage</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">In Progress</span>
            <StatusBadge tone="info">In Progress</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.in_progress}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Assigned to agents</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Resolved</span>
            <StatusBadge tone="success">Resolved</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{counts.resolved}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Completed inquiries</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Avg. Response</span>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{computedAvgResponse}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            Target: &lt; {settings.slaFirstResponseMinutes} min
          </p>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      {/* 5 Live-Counted Status Tabs */}
      <div className="flex flex-wrap gap-5 border-b border-[var(--border-subtle)]" role="group" aria-label="Filter ops tickets by status">
        {(["all", "open", "in_progress", "resolved", "closed"] as const).map((st) => {
          const active = statusFilter === st;
          return (
            <button
              key={st}
              type="button"
              aria-pressed={active}
              data-testid={`ops-ticket-filter-${st}`}
              onClick={() => setStatusFilter(st)}
              className={`pb-2 text-[13px] font-semibold border-b-2 cursor-pointer transition-colors ${
                active
                  ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {st === "all" ? "All" : STATUS_LABELS[st]} ({counts[st]})
            </button>
          );
        })}
      </div>

      {/* Search & Dropdown Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[210px]">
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
            placeholder="Search tickets, subjects, orders, customers..."
            className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
          />
        </div>
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
        >
          <option value="all">Category: All Categories</option>
          {Object.entries(CATEGORY_LABELS).slice(0, 5).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <select
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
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
          className="h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
        >
          <option value="all">Assignee: All</option>
          <option value="unassigned">Unassigned</option>
          {staffOptions.map((s) => (
            <option key={s.id} value={s.id}>{s.fullName}</option>
          ))}
        </select>
      </div>

      {/* Main split queue + detail pane */}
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
                    selected ? "bg-[var(--brand-soft)]/70" : "hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-[12.5px] font-bold text-[var(--text-primary)]">
                        {t.ticketCode}
                      </span>
                      <StatusBadge tone={STATUS_BADGE_TONE[t.status]}>
                        {STATUS_LABELS[t.status]}
                      </StatusBadge>
                    </div>
                    {(t.priority === "high" || t.priority === "urgent") && (
                      <span className="text-[11px] font-bold text-[var(--brand-link-aa)]">
                        Priority: {PRIORITY_LABELS[t.priority]}
                      </span>
                    )}
                  </div>
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)] line-clamp-1">
                    {t.subject}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                    <span>{t.customerName}</span>
                    <span>&bull;</span>
                    <span>{CATEGORY_LABELS[t.category] ?? t.category}</span>
                    {t.orderLookupCode && (
                      <span className="font-mono-num font-semibold text-[var(--text-secondary)]">
                        · {t.orderLookupCode}
                      </span>
                    )}
                    {t.attachmentCount > 0 && (
                      <span className="inline-flex items-center gap-0.5">
                        <Paperclip className="w-3 h-3" aria-hidden="true" />
                        {t.attachmentCount}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    {formatDateWib(t.createdAt, true)}
                  </p>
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
                    <StatusBadge tone={activeDetail.priority === "urgent" || activeDetail.priority === "high" ? "danger" : "neutral"}>
                      {PRIORITY_LABELS[activeDetail.priority]}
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

                {canMutate && (
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Update ticket status">
                    <select
                      aria-label="Ticket priority"
                      value={activeDetail.priority}
                      onChange={(e) => void handleMetaUpdate({ priority: e.target.value as TicketPriority })}
                      className="h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px]"
                    >
                      <option value="low">Low</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                    {liveMode && staffOptions.length > 0 && (
                      <select
                        aria-label="Assign ticket"
                        value={activeDetail.assigneeStaffId ?? ""}
                        onChange={(e) =>
                          void handleMetaUpdate({ assigneeStaffId: e.target.value || null })
                        }
                        className="h-8 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px]"
                      >
                        <option value="">Unassigned</option>
                        {staffOptions.map((s) => (
                          <option key={s.id} value={s.id}>{s.fullName}</option>
                        ))}
                      </select>
                    )}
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

              {/* Masked Customer Contact + Linked Delivered Order */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-peach-soft)]/50 p-3.5 flex items-start gap-3">
                  <span className="w-9 h-9 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11.5px] font-bold flex items-center justify-center shrink-0">
                    {getStaffInitials(activeDetail.customer.fullName)}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Customer
                    </p>
                    <p className="font-semibold text-[var(--text-primary)]">{activeDetail.customer.fullName}</p>
                    <p className="font-mono text-[11.5px] text-[var(--text-secondary)]">
                      {activeDetail.customer.emailMasked} &bull; {activeDetail.customer.phoneMasked}
                    </p>
                  </div>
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

              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-[13px] leading-relaxed text-[var(--text-primary)]">
                {activeDetail.message}
              </div>

              {/* Private WebP Evidence Gallery */}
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

              {/* Conversation Thread */}
              <div className="space-y-2.5">
                <p className="text-[11.5px] font-bold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Conversation ({activeDetail.messages.length})
                </p>
                {activeDetail.messages.length === 0 ? (
                  <p className="text-[12.5px] text-[var(--text-muted)]">No replies yet. Ticket is in triage queue.</p>
                ) : (
                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {activeDetail.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-[var(--radius-md)] p-3 text-[13px] border ${
                          m.senderRole === "staff"
                            ? "bg-[var(--bg-peach-soft)] border-[var(--border-strong)] ml-6"
                            : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] mr-6"
                        }`}
                      >
                        <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                          {m.senderDisplayName} &bull; {m.senderRole === "staff" ? "Staff" : "Customer"} &bull;{" "}
                          {formatDateWib(m.createdAt, true)}
                        </p>
                        <p className="text-[var(--text-primary)]">{m.body}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* RBAC-protected Reply Composer (BUG-160-04) */}
              {!canMutate ? (
                <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                    <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <span>
                      Developer Audit Mode: Read-only view of support tickets. Replies require Admin or Manager role.
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <div
                      aria-disabled="true"
                      className="flex-1 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-muted)] flex items-center"
                    >
                      Reply disabled in Developer view
                    </div>
                    <button
                      type="button"
                      disabled
                      aria-label="Send disabled"
                      className="h-10 w-10 rounded-[var(--radius-md)] bg-[var(--bg-muted)] text-[var(--text-muted)] flex items-center justify-center cursor-not-allowed"
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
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

      {/* Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ticket Settings"
            className="w-full max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">Support Ticket Settings</h2>
              <button
                type="button"
                aria-label="Close ticket settings"
                onClick={() => setSettingsOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Default priority</span>
                <select
                  disabled={!canMutate}
                  value={settingsDraft.defaultPriority}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, defaultPriority: e.target.value as TicketPriority }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">First response SLA (minutes)</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  disabled={!canMutate}
                  value={settingsDraft.slaFirstResponseMinutes}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, slaFirstResponseMinutes: Number(e.target.value) || 30 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Resolution SLA (hours)</span>
                <input
                  type="number"
                  min={1}
                  max={720}
                  disabled={!canMutate}
                  value={settingsDraft.slaResolutionHours}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, slaResolutionHours: Number(e.target.value) || 24 }))
                  }
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canMutate}
                  checked={settingsDraft.allowCustomerAttachments}
                  onChange={(e) =>
                    setSettingsDraft((d) => ({ ...d, allowCustomerAttachments: e.target.checked }))
                  }
                />
                <span>Allow customer WebP evidence uploads</span>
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

      {/* New Ticket Modal */}
      {newOpen && canMutate && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#15110F]/45">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New Support Ticket"
            className="w-full max-w-[460px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-bold">New Support Ticket</h2>
              <button
                type="button"
                aria-label="Close new ticket modal"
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
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-medium text-[var(--text-secondary)]">Category</span>
                  <select
                    value={newDraft.category}
                    onChange={(e) => setNewDraft((d) => ({ ...d, category: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  >
                    <option value="order_problem">Order Problem</option>
                    <option value="shipping_delivery">Shipping &amp; Delivery</option>
                    <option value="product_quality">Product Quality</option>
                    <option value="account">Account</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-[var(--text-secondary)]">Priority</span>
                  <select
                    value={newDraft.priority}
                    onChange={(e) => setNewDraft((d) => ({ ...d, priority: e.target.value as TicketPriority }))}
                    className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Subject</span>
                <input
                  type="text"
                  value={newDraft.subject}
                  onChange={(e) => setNewDraft((d) => ({ ...d, subject: e.target.value }))}
                  placeholder="Brief ticket subject..."
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Details</span>
                <textarea
                  rows={3}
                  value={newDraft.message}
                  onChange={(e) => setNewDraft((d) => ({ ...d, message: e.target.value }))}
                  placeholder="Describe the customer issue..."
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
                Create Ticket
              </button>
            </div>
          </div>
        </div>
      )}

      <TypedConfirmCrudModal
        open={settingsConfirmOpen}
        onClose={() => setSettingsConfirmOpen(false)}
        title="Confirm Ticket Settings Update"
        description="Updates support ticket SLA and attachment policy in ops.platform_settings."
        expectedToken="TICKET-SETTINGS"
        diffs={[
          { field: "Default Priority", before: settings.defaultPriority, after: settingsDraft.defaultPriority },
          { field: "First Response SLA (m)", before: String(settings.slaFirstResponseMinutes), after: String(settingsDraft.slaFirstResponseMinutes) },
        ]}
        onConfirm={(token) => void handleCommitSettings(token)}
      />

      <TypedConfirmCrudModal
        open={newConfirmOpen}
        onClose={() => setNewConfirmOpen(false)}
        title="Confirm New Support Ticket"
        description="Creates a staff-initiated support ticket logged in ops.audit_logs."
        expectedToken="NEW-TICKET"
        diffs={[
          { field: "Priority", before: "—", after: PRIORITY_LABELS[newDraft.priority] },
          { field: "Subject", before: "—", after: newDraft.subject || "(required)" },
        ]}
        onConfirm={(token) => void handleCommitNewTicket(token)}
      />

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
