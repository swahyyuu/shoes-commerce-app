import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Eye,
  History,
  Lock,
  Package,
  Paperclip,
  RotateCcw,
  Send,
  ShieldAlert,
  Star,
  UserCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  isTicketCategoryEscalatable,
  TICKET_PRIORITY_LABELS,
  type StaffRole,
  type TicketPriority,
  type TicketSort,
  type TicketStatus,
} from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi, type LiveTicketStatusHistoryItem } from "../services/liveClient";
import { getStaffInitials } from "../utils/opsHelpers";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

type StatusFilter = "all" | TicketStatus;
type OpsTicketStatusHistoryItem = LiveTicketStatusHistoryItem;

interface OpsTicketSummary {
  id: string;
  ticketCode: string;
  category: string;
  priority: TicketPriority;
  priorityLocked?: boolean;
  reopenedFromReturnId?: string | null;
  reopenedFromReturnCode?: string | null;
  assigneeStaffId: string | null;
  assigneeName: string | null;
  orderId: string | null;
  orderLookupCode: string | null;
  linkedReturnId?: string | null;
  linkedReturnCode?: string | null;
  linkedReturnStatus?: string | null;
  linkedReturnListed?: boolean | null;
  subject: string;
  message: string;
  status: TicketStatus;
  ratingScore?: number | null;
  ratedAt?: string | null;
  customerName: string;
  customerEmailMasked: string;
  attachmentCount: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  inProgressAt?: string | null;
  resolvedAt: string | null;
  closedAt?: string | null;
}

interface OpsTicketDetail {
  id: string;
  ticketCode: string;
  category: string;
  priority: TicketPriority;
  priorityLocked?: boolean;
  reopenedFromReturnId?: string | null;
  reopenedFromReturnCode?: string | null;
  assigneeStaffId: string | null;
  assigneeName: string | null;
  linkedReturnId?: string | null;
  linkedReturnCode?: string | null;
  linkedReturnStatus?: string | null;
  linkedReturnListed?: boolean | null;
  canEscalateToReturn?: boolean;
  subject: string;
  message: string;
  status: TicketStatus;
  ratingScore?: number | null;
  ratedAt?: string | null;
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
    attachments?: Array<{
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
  statusHistory: OpsTicketStatusHistoryItem[];
  createdAt: string;
  updatedAt: string;
  inProgressAt?: string | null;
  resolvedAt: string | null;
  closedAt?: string | null;
}

const STATUS_BADGE_TONE: Record<TicketStatus, "info" | "warning" | "success" | "neutral"> = {
  open: "warning",
  in_progress: "info",
  resolved: "success",
  closed: "neutral",
};

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In-Progress",
  resolved: "Resolved",
  closed: "Closed",
};

const STEP_ORDER: TicketStatus[] = ["open", "in_progress", "resolved", "closed"];

const NEXT_STEP_CTA: Record<TicketStatus, { next: TicketStatus; label: string } | null> = {
  open: { next: "in_progress", label: "Mark In-Progress" },
  in_progress: { next: "resolved", label: "Mark Resolved" },
  resolved: null,
  closed: null,
};

const PRIORITY_LABELS: Record<TicketPriority, string> = TICKET_PRIORITY_LABELS;

function priorityBadgeTone(
  priority: TicketPriority
): "danger" | "warning" | "info" | "neutral" {
  switch (priority) {
    case "urgent":
      return "danger";
    case "high":
      return "warning";
    case "normal":
      return "info";
    case "low":
    case "none":
      return "neutral";
  }
}

function formatActorRoleLabel(role: StaffRole | string): string {
  switch (role) {
    case "ordinary_admin":
      return "Basic Admin";
    case "admin_manager":
      return "Admin Manager";
    case "developer":
      return "Developer";
    case "customer":
      return "Customer";
    default:
      return role;
  }
}

function actorRoleBadgeTone(
  roleLabel: string
): "brand" | "info" | "neutral" | "success" {
  if (roleLabel === "Admin Manager") return "brand";
  if (roleLabel === "Basic Admin") return "info";
  if (roleLabel === "Developer") return "success";
  return "neutral";
}

function formatHistoryStatusLabel(status: string): string {
  if (status in STATUS_LABELS) return STATUS_LABELS[status as TicketStatus];
  return status.replace(/_/g, " ");
}

const OWNER_PRIORITY_OPTIONS: Array<{ value: TicketPriority; label: string }> = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

const CATEGORY_LABELS: Record<string, string> = {
  order_problem: "Order Problem",
  shipping_delivery: "Shipping & Delivery",
  product_quality: "Product Defect",
  product_defect: "Product Defect",
  product_problem: "Product Problem",
  size_exchange: "Size Exchange",
  sizing: "Size Exchange",
  returns_exchanges: "Returns & Exchanges",
  account: "Account",
  other: "Other",
  orders_shipping: "Orders & Shipping",
  payments_coupons: "Payments & Coupons",
  account_security: "Account Security",
};

const INITIAL_MOCK_OPS_DETAILS: Record<string, OpsTicketDetail> = {
  "TKT-7P2M9K": {
    id: "tkt_mock_open_1",
    ticketCode: "TKT-7P2M9K",
    category: "size_exchange",
    priority: "none",
    priorityLocked: false,
    reopenedFromReturnId: null,
    reopenedFromReturnCode: null,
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
    statusHistory: [
      {
        id: "sth_mock_open_1",
        fromStatus: null,
        toStatus: "open",
        actorDisplayName: "Budi Hartono",
        actorRole: "Customer",
        note: "Support ticket submitted",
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
    assigneeStaffId: "stf_adm_H7cV5jNsT2mL9qKp",
    assigneeName: "Budi Santoso",
    canEscalateToReturn: false,
    subject: "Delivery ETA confirmation for Jakarta Selatan",
    message: "Checking whether JNE REG delivers on Saturday afternoon in Kebayoran Baru.",
    status: "closed",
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
    statusHistory: [
      {
        id: "sth_mock_res_1",
        fromStatus: null,
        toStatus: "open",
        actorDisplayName: "Sari Kusuma",
        actorRole: "Customer",
        note: "Support ticket submitted",
        createdAt: "2026-12-19T05:12:00.000Z",
      },
      {
        id: "sth_mock_res_2",
        fromStatus: "open",
        toStatus: "in_progress",
        actorDisplayName: "Budi Santoso",
        actorRole: "Basic Admin",
        note: "Claimed support ticket",
        createdAt: "2026-12-19T05:18:00.000Z",
      },
      {
        id: "sth_mock_res_3",
        fromStatus: "in_progress",
        toStatus: "resolved",
        actorDisplayName: "Rina Putri",
        actorRole: "Admin Manager",
        note: "Marked resolved by staff",
        createdAt: "2026-12-19T06:00:00.000Z",
      },
      {
        id: "sth_mock_res_4",
        fromStatus: "resolved",
        toStatus: "closed",
        actorDisplayName: "Rina Putri",
        actorRole: "Admin Manager",
        note: "Auto-closed upon resolution",
        createdAt: "2026-12-19T06:00:01.000Z",
      },
    ],
    createdAt: "2026-12-19T05:12:00.000Z",
    updatedAt: "2026-12-19T06:00:01.000Z",
    inProgressAt: "2026-12-19T05:18:00.000Z",
    resolvedAt: "2026-12-19T06:00:00.000Z",
    closedAt: "2026-12-19T06:00:01.000Z",
  },
  "TKT-2L8N5Q": {
    id: "tkt_mock_low_3",
    ticketCode: "TKT-2L8N5Q",
    category: "account",
    priority: "low",
    assigneeStaffId: "stf_adm_H7cV5jNsT2mL9qKp",
    assigneeName: "Budi Santoso",
    canEscalateToReturn: false,
    subject: "Newsletter preference & receipt email formatting",
    message: "Quick question: can I keep order receipts enabled while unsubscribing from promo newsletters?",
    status: "closed",
    customer: {
      fullName: "Raka Mahendra",
      emailMasked: "r***@aus.local",
      phoneMasked: "+628****2201",
    },
    linkedOrder: null,
    messages: [
      {
        id: "tkm_mock_3_pub",
        senderRole: "staff",
        senderDisplayName: "Budi Santoso",
        body: "Yes! Transactional order receipts always stay active regardless of newsletter preferences.",
        createdAt: "2026-12-15T04:10:00.000Z",
      },
      {
        id: "tkm_mock_3_int",
        senderRole: "staff",
        senderDisplayName: "Budi Santoso",
        body: "Verified transactional receipt preference flag in customer profile; no escalation needed.",
        isInternal: true,
        createdAt: "2026-12-15T04:12:00.000Z",
      },
    ],
    attachments: [],
    statusHistory: [
      {
        id: "sth_mock_low_1",
        fromStatus: null,
        toStatus: "open",
        actorDisplayName: "Raka Mahendra",
        actorRole: "Customer",
        note: "Support ticket submitted",
        createdAt: "2026-12-15T03:20:00.000Z",
      },
      {
        id: "sth_mock_low_2",
        fromStatus: "open",
        toStatus: "in_progress",
        actorDisplayName: "Budi Santoso",
        actorRole: "Basic Admin",
        note: "Claimed support ticket",
        createdAt: "2026-12-15T03:45:00.000Z",
      },
      {
        id: "sth_mock_low_3",
        fromStatus: "in_progress",
        toStatus: "resolved",
        actorDisplayName: "Rina Putri",
        actorRole: "Admin Manager",
        note: "Marked resolved by staff",
        createdAt: "2026-12-15T04:20:00.000Z",
      },
      {
        id: "sth_mock_low_4",
        fromStatus: "resolved",
        toStatus: "closed",
        actorDisplayName: "Rina Putri",
        actorRole: "Admin Manager",
        note: "Auto-closed upon resolution",
        createdAt: "2026-12-15T04:20:01.000Z",
      },
    ],
    createdAt: "2026-12-15T03:20:00.000Z",
    updatedAt: "2026-12-15T04:20:01.000Z",
    inProgressAt: "2026-12-15T03:45:00.000Z",
    resolvedAt: "2026-12-15T04:20:00.000Z",
    closedAt: "2026-12-15T04:20:01.000Z",
  },
};

// Lightweight module-level mock store so claiming & Return Option 3A re-open persist across /admin/tickets & /admin/returns
let mockTicketsStore: Record<string, OpsTicketDetail> = { ...INITIAL_MOCK_OPS_DETAILS };

export function getMockTicketSummary(ticketCode: string): {
  status: TicketStatus;
  priority: TicketPriority;
  priorityLocked: boolean;
  assigneeName: string | null;
} | null {
  const found = mockTicketsStore[ticketCode.trim().toUpperCase()];
  if (!found) return null;
  return {
    status: found.status,
    priority: found.priority,
    priorityLocked: Boolean(found.priorityLocked),
    assigneeName: found.assigneeName,
  };
}

export function reopenMockTicketFromReturn(
  ticketCode: string,
  returnCode: string,
  notes: string,
  actorName: string,
  actorRole: string
): {
  ticketCode: string;
  status: TicketStatus;
  priority: TicketPriority;
  priorityLocked: boolean;
} | null {
  const key = ticketCode.trim().toUpperCase();
  const existing = mockTicketsStore[key];
  if (!existing) return null;
  const nowIso = new Date().toISOString();
  const reopenedStatus: TicketStatus = existing.assigneeStaffId ? "in_progress" : "open";
  const customerMsg =
    `Your return evidence for request ${returnCode} requires valid re-submission. ` +
    `We have re-opened ticket ${existing.ticketCode} with Urgent priority so our team can assist you. ` +
    `Details: ${notes}`;
  const updated: OpsTicketDetail = {
    ...existing,
    status: reopenedStatus,
    priority: "urgent",
    priorityLocked: true,
    reopenedFromReturnCode: returnCode,
    linkedReturnCode: returnCode,
    linkedReturnStatus: "reviewing",
    linkedReturnListed: false,
    canEscalateToReturn: true,
    resolvedAt: null,
    closedAt: null,
    updatedAt: nowIso,
    messages: [
      ...existing.messages,
      {
        id: `tkm_sys_${Date.now()}`,
        senderRole: "staff",
        senderDisplayName: "Alpha Support System",
        body: customerMsg,
        isInternal: false,
        createdAt: nowIso,
      },
    ],
    statusHistory: [
      ...existing.statusHistory,
      {
        id: `sth_reopen_${Date.now()}`,
        fromStatus: existing.status,
        toStatus: reopenedStatus,
        actorDisplayName: actorName,
        actorRole: formatActorRoleLabel(actorRole),
        note: `Re-opened (Urgent — Invalid Return Evidence): ${notes.slice(0, 140)}`,
        createdAt: nowIso,
      },
    ],
  };
  mockTicketsStore = { ...mockTicketsStore, [key]: updated };
  return {
    ticketCode: existing.ticketCode,
    status: reopenedStatus,
    priority: "urgent",
    priorityLocked: true,
  };
}

function toSummary(d: OpsTicketDetail): OpsTicketSummary {
  return {
    id: d.id,
    ticketCode: d.ticketCode,
    category: d.category,
    priority: d.priority,
    priorityLocked: Boolean(d.priorityLocked),
    reopenedFromReturnId: d.reopenedFromReturnId ?? null,
    reopenedFromReturnCode: d.reopenedFromReturnCode ?? null,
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

// =====================================================================
// 1. SUPPORT TICKETS OVERVIEW (/admin/tickets)
// =====================================================================
export function AdminTicketsPage() {
  const { liveMode, role, staffUser, staffList } = useOps();
  const canMutate = role !== "developer";

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [statusChecklist, setStatusChecklist] = useState<string[]>([]);
  const [categoryFilters, setCategoryFilters] = useState<string[]>([]);
  const [priorityFilters, setPriorityFilters] = useState<string[]>([]);
  const [assigneeFilters, setAssigneeFilters] = useState<string[]>([]);
  const [assigneeSearchDraft, setAssigneeSearchDraft] = useState("");
  const [sortOrder, setSortOrder] = useState<TicketSort>("newest");
  const [draftFilters, setDraftFilters] = useState<{
    statuses: string[];
    categories: string[];
    priorities: string[];
    assignees: string[];
    sort: TicketSort;
  }>({
    statuses: [],
    categories: [],
    priorities: [],
    assignees: [],
    sort: "newest",
  });
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [mockDetails, setMockDetails] = useState<Record<string, OpsTicketDetail>>(() => ({
    ...mockTicketsStore,
  }));
  const [liveTickets, setLiveTickets] = useState<OpsTicketSummary[]>([]);
  const [knownLiveTickets, setKnownLiveTickets] = useState<OpsTicketSummary[]>([]);
  const [avgResponseMinutes, setAvgResponseMinutes] = useState<number | null>(null);
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string; role: string }>>([]);
  const [takeTarget, setTakeTarget] = useState<OpsTicketSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
        status:
          statusChecklist.length > 0
            ? serializeMultiParam(statusChecklist)
            : statusFilter,
        priority: priorityFilters.length > 0 ? serializeMultiParam(priorityFilters) : "all",
        category: categoryFilters.length > 0 ? serializeMultiParam(categoryFilters) : "all",
        assigneeStaffId: assigneeFilters.length > 0 ? serializeMultiParam(assigneeFilters) : "all",
        sort: sortOrder,
        q: debouncedSearch || undefined,
      })
      .then((res) => {
        if (!active) return;
        setAvgResponseMinutes(res.avgResponseMinutes ?? null);
        const mapped: OpsTicketSummary[] = res.tickets.map((t) => ({
          ...t,
          priority: t.priority ?? "none",
          priorityLocked: Boolean(t.priorityLocked),
          reopenedFromReturnId: t.reopenedFromReturnId ?? null,
          reopenedFromReturnCode: t.reopenedFromReturnCode ?? null,
          assigneeStaffId: t.assigneeStaffId ?? null,
          assigneeName: t.assigneeName ?? null,
        }));
        setLiveTickets(mapped);
        setKnownLiveTickets((prev) => {
          const byCode = new Map(prev.map((item) => [item.ticketCode, item]));
          for (const item of mapped) byCode.set(item.ticketCode, item);
          return [...byCode.values()];
        });
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load tickets.");
      });
    return () => {
      active = false;
    };
  }, [liveMode, statusFilter, statusChecklist, priorityFilters, categoryFilters, assigneeFilters, sortOrder, debouncedSearch]);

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
    if (liveMode) return liveTickets;
    const filtered = allTickets.filter((t) => {
      if (statusChecklist.length > 0) {
        if (!statusChecklist.includes(t.status)) return false;
      } else if (statusFilter !== "all" && t.status !== statusFilter) {
        return false;
      }
      if (categoryFilters.length > 0 && !categoryFilters.includes(t.category)) return false;
      if (priorityFilters.length > 0 && !priorityFilters.includes(t.priority)) return false;
      if (assigneeFilters.length > 0) {
        const wantsUnassigned = assigneeFilters.includes("unassigned");
        const matchesAssignee =
          (wantsUnassigned && !t.assigneeStaffId) ||
          (Boolean(t.assigneeStaffId) && assigneeFilters.includes(t.assigneeStaffId!));
        if (!matchesAssignee) return false;
      }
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
    return [...filtered].sort((a, b) =>
      sortOrder === "oldest"
        ? Date.parse(a.createdAt) - Date.parse(b.createdAt)
        : Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }, [liveMode, liveTickets, allTickets, statusFilter, statusChecklist, categoryFilters, priorityFilters, assigneeFilters, debouncedSearch, sortOrder]);

  const autocompleteTickets = useMemo(
    () => (liveMode ? (knownLiveTickets.length > 0 ? knownLiveTickets : liveTickets) : allTickets),
    [liveMode, knownLiveTickets, liveTickets, allTickets]
  );

  const activeFilterCount =
    statusChecklist.length +
    categoryFilters.length +
    priorityFilters.length +
    assigneeFilters.length +
    (sortOrder !== "newest" ? 1 : 0);

  const handleConfirmTake = async (token: string) => {
    if (!takeTarget || !canMutate) return;
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.takeTicket(takeTarget.ticketCode, token);
        setLiveTickets((prev) =>
          prev.map((t) =>
            t.ticketCode === takeTarget.ticketCode
              ? {
                  ...t,
                  status: res.status,
                  assigneeStaffId: res.assigneeStaffId,
                  assigneeName: res.assigneeName,
                }
              : t
          )
        );
      } else {
        const existing = mockTicketsStore[takeTarget.ticketCode];
        if (existing) {
          const nowIso = new Date().toISOString();
          const nextStatus: TicketStatus = existing.status === "open" ? "in_progress" : existing.status;
          const nextHistory =
            existing.status !== nextStatus
              ? [
                  ...existing.statusHistory,
                  {
                    id: `sth_mock_${Date.now()}`,
                    fromStatus: existing.status,
                    toStatus: nextStatus,
                    actorDisplayName: staffUser?.fullName ?? "Staff",
                    actorRole: formatActorRoleLabel(role),
                    note: "Claimed support ticket",
                    createdAt: nowIso,
                  },
                ]
              : existing.statusHistory;
          const updated: OpsTicketDetail = {
            ...existing,
            status: nextStatus,
            assigneeStaffId: staffUser?.id ?? "stf_me",
            assigneeName: staffUser?.fullName ?? "Staff",
            inProgressAt: existing.inProgressAt ?? nowIso,
            statusHistory: nextHistory,
            updatedAt: nowIso,
          };
          mockTicketsStore = { ...mockTicketsStore, [takeTarget.ticketCode]: updated };
          setMockDetails({ ...mockTicketsStore });
        }
      }
      setToast(`You claimed ${takeTarget.ticketCode}. Status updated to In-Progress on both admin and customer views.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to take support ticket.");
    }
  };

  return (
    <div className="space-y-4" data-testid="ops-tickets-console">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Support Tickets
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Claim open tickets with Take Support Ticket to move them to In-Progress. Open any ticket to view evidence, replies, and internal notes.
          </p>
        </div>
        {!canMutate && <StatusBadge tone="info">Developer Read-Only View</StatusBadge>}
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
          <p className="text-[11.5px] text-[var(--text-muted)]">Awaiting ownership</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">In-Progress</span>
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

      {/* Status Tabs + Search + Single Kebab Apply-Gated Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-2.5">
        <div role="tablist" aria-label="Ticket status filter" className="flex items-center gap-4 overflow-x-auto flex-nowrap whitespace-nowrap">
          {(
            [
              { id: "all", label: `All (${counts.all})` },
              { id: "open", label: `Open (${counts.open})` },
              { id: "in_progress", label: `In-Progress (${counts.in_progress})` },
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

        <div className="flex items-center gap-2">
          <AdminSearchAutocomplete
            compact
            ariaLabel="Search tickets"
            value={search}
            onChange={setSearch}
            suggestions={autocompleteTickets.map(
              (t): AutocompleteSuggestion => ({
                id: `tkt-${t.id}`,
                value: t.ticketCode,
                label: t.ticketCode,
                meta: `${t.subject}${t.orderLookupCode ? ` · ${t.orderLookupCode}` : ""} · ${t.customerName}`,
                keywords: [t.subject, t.orderLookupCode ?? "", t.customerName, t.category],
              })
            )}
            placeholder="Search TKT- code, order, or customer..."
            testId="tickets-search-input"
            className="relative min-w-[200px] flex-1 sm:flex-none sm:w-[260px]"
          />
          <FilterPopover
            variant="kebab"
            label="Filter tickets"
            title="Support Tickets Filters"
            testId="tickets-filter-kebab"
            activeCount={activeFilterCount}
            hasDraftChanges={
              serializeMultiParam(draftFilters.statuses) !== serializeMultiParam(statusChecklist) ||
              serializeMultiParam(draftFilters.categories) !== serializeMultiParam(categoryFilters) ||
              serializeMultiParam(draftFilters.priorities) !== serializeMultiParam(priorityFilters) ||
              serializeMultiParam(draftFilters.assignees) !== serializeMultiParam(assigneeFilters) ||
              draftFilters.sort !== sortOrder
            }
            onOpen={() => {
              setAssigneeSearchDraft("");
              setDraftFilters({
                statuses: statusChecklist,
                categories: categoryFilters,
                priorities: priorityFilters,
                assignees: assigneeFilters,
                sort: sortOrder,
              });
            }}
            onApply={() => {
              setStatusChecklist(draftFilters.statuses);
              setCategoryFilters(draftFilters.categories);
              setPriorityFilters(draftFilters.priorities);
              setAssigneeFilters(draftFilters.assignees);
              setSortOrder(draftFilters.sort);
            }}
            onReset={() => {
              setAssigneeSearchDraft("");
              setDraftFilters({
                statuses: [],
                categories: [],
                priorities: [],
                assignees: [],
                sort: "newest",
              });
              setStatusChecklist([]);
              setCategoryFilters([]);
              setPriorityFilters([]);
              setAssigneeFilters([]);
              setSortOrder("newest");
            }}
          >
            <label className="block">
              <span className="font-medium block mb-1">Oldest or Newest</span>
              <select
                aria-label="Sort tickets oldest or newest"
                data-testid="tickets-filter-sort"
                value={draftFilters.sort}
                onChange={(e) =>
                  setDraftFilters((d) => ({ ...d, sort: e.target.value as TicketSort }))
                }
                className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
              </select>
            </label>
            <FilterChecklistGroup
              label="Status"
              testIdPrefix="tickets-filter-status"
              selected={draftFilters.statuses}
              onChange={(statuses) => setDraftFilters((d) => ({ ...d, statuses }))}
              options={[
                { value: "open", label: "Open" },
                { value: "in_progress", label: "In Progress" },
                { value: "resolved", label: "Resolved" },
                { value: "closed", label: "Closed" },
              ]}
            />
            <FilterChecklistGroup
              label="Category"
              testIdPrefix="tickets-filter-category"
              selected={draftFilters.categories}
              onChange={(categories) => setDraftFilters((d) => ({ ...d, categories }))}
              options={[
                { value: "product_defect", label: "Product Defect" },
                { value: "product_problem", label: "Product Problem" },
                { value: "size_exchange", label: "Size Exchange" },
                { value: "order_problem", label: "Order Problem" },
                { value: "shipping_delivery", label: "Shipping & Delivery" },
                { value: "account", label: "Account" },
              ]}
            />
            <FilterChecklistGroup
              label="Priority Level"
              testIdPrefix="tickets-filter-priority"
              selected={draftFilters.priorities}
              onChange={(priorities) => setDraftFilters((d) => ({ ...d, priorities }))}
              options={[
                { value: "none", label: "None" },
                { value: "urgent", label: "Urgent" },
                { value: "high", label: "High" },
                { value: "normal", label: "Normal" },
                { value: "low", label: "Low" },
              ]}
            />
            <div data-filter-section="Assignee" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[12.5px] text-[var(--text-primary)]">
                  Assignee
                </span>
                {draftFilters.assignees.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftFilters((d) => ({ ...d, assignees: [] }));
                      setAssigneeSearchDraft("");
                    }}
                    className="text-[11px] font-semibold text-[var(--brand-link-aa)] hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <AdminSearchAutocomplete
                compact
                ariaLabel="Filter by assignee"
                value={assigneeSearchDraft}
                onChange={setAssigneeSearchDraft}
                placeholder="Search admin display name or role..."
                testId="tickets-filter-assignee-search"
                suggestions={[
                  {
                    id: "assignee-unassigned",
                    value: "Unassigned",
                    label: "Unassigned",
                    meta: "Open queue",
                    keywords: ["unassigned", "open", "none"],
                  },
                  ...staffOptions.map((s) => ({
                    id: `assignee-${s.id}`,
                    value: s.fullName,
                    label: s.fullName,
                    meta: formatActorRoleLabel(s.role),
                    keywords: [formatActorRoleLabel(s.role), s.role, s.id],
                  })),
                ]}
                onSelect={(item) => {
                  const nextId =
                    item.id === "assignee-unassigned"
                      ? "unassigned"
                      : item.id.replace(/^assignee-/, "");
                  setDraftFilters((d) => ({
                    ...d,
                    assignees: d.assignees.includes(nextId)
                      ? d.assignees
                      : [...d.assignees, nextId],
                  }));
                  setAssigneeSearchDraft("");
                }}
              />
              {draftFilters.assignees.length > 0 && (
                <div
                  className="flex flex-wrap gap-1.5"
                  data-testid="tickets-filter-assignee-chips"
                >
                  {draftFilters.assignees.map((id) => {
                    const st = staffOptions.find((s) => s.id === id);
                    const chipLabel =
                      id === "unassigned"
                        ? "Unassigned"
                        : st
                          ? `${st.fullName} · ${formatActorRoleLabel(st.role)}`
                          : id;
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-peach-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--brand-link-aa)]"
                      >
                        <span>{chipLabel}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${chipLabel} filter`}
                          onClick={() =>
                            setDraftFilters((d) => ({
                              ...d,
                              assignees: d.assignees.filter((x) => x !== id),
                            }))
                          }
                          className="rounded-full hover:bg-[var(--bg-muted)] p-0.5 cursor-pointer"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </FilterPopover>
        </div>
      </div>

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

      {/* Clean Dedicated-Page Ticket List (NO Internal Note composer on overview) */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Support ticket queue"
        className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto"
      >
        {tickets.length === 0 ? (
          <p className="p-10 text-center text-[13px] text-[var(--text-muted)]">
            No support tickets match the selected filters.
          </p>
        ) : (
          <table className="w-full text-[13px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-4 font-semibold">Ticket</th>
                <th className="py-3 px-4 font-semibold">Category</th>
                <th className="py-3 px-4 font-semibold">Priority</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold">Owner</th>
                <th className="py-3 px-4 font-semibold">Opened</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {tickets.map((t) => {
                const isUnassignedOpen = !t.assigneeStaffId && t.status === "open";
                return (
                  <tr
                    key={t.id}
                    data-testid={`ticket-row-${t.ticketCode}`}
                    className="hover:bg-[var(--bg-surface)]/50 transition-colors"
                  >
                    <td className="py-3.5 px-4 max-w-[320px]">
                      <Link
                        to={`/admin/tickets/${encodeURIComponent(t.ticketCode)}`}
                        data-testid={`ticket-open-link-${t.ticketCode}`}
                        className="group block space-y-0.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11.5px] font-bold text-[var(--brand-link-aa)] group-hover:underline">
                            {t.ticketCode}
                          </span>
                          {t.orderLookupCode && (
                            <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--bg-muted)] text-[var(--text-primary)]">
                              {t.orderLookupCode}
                            </span>
                          )}
                        </div>
                        <p className="font-semibold text-[var(--text-primary)] truncate group-hover:underline">
                          {t.subject}
                        </p>
                        <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                          {t.customerName}
                        </p>
                      </Link>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-[var(--text-secondary)]">
                      {CATEGORY_LABELS[t.category] ?? t.category}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusBadge tone={priorityBadgeTone(t.priority)}>
                        {PRIORITY_LABELS[t.priority]}
                        {t.priorityLocked ? " · Locked" : ""}
                      </StatusBadge>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusBadge tone={STATUS_BADGE_TONE[t.status]}>
                        {STATUS_LABELS[t.status]}
                      </StatusBadge>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-[12.5px] text-[var(--text-secondary)]">
                      {t.assigneeName ?? "Unassigned"}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[11.5px] text-[var(--text-muted)]">
                      {formatDateWib(t.createdAt, false)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {canMutate && isUnassignedOpen && (
                          <button
                            type="button"
                            data-testid={`ticket-take-btn-${t.ticketCode}`}
                            onClick={() => setTakeTarget(t)}
                            className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Take Support Ticket
                          </button>
                        )}
                        <Link
                          to={`/admin/tickets/${encodeURIComponent(t.ticketCode)}`}
                          className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1"
                        >
                          Open
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
          Showing {tickets.length} of {allTickets.length} tickets
        </div>
      </div>

      {takeTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setTakeTarget(null)}
          title={`Take Support Ticket · ${takeTarget.ticketCode}`}
          description="Type the ticket code to claim ownership and immediately update status to In-Progress on both admin and customer views."
          expectedToken={takeTarget.ticketCode}
          diffs={[
            { field: "assignee", before: "Unassigned", after: staffUser?.fullName ?? "You" },
            { field: "status", before: STATUS_LABELS[takeTarget.status], after: "In-Progress" },
          ]}
          onConfirm={handleConfirmTake}
        />
      )}
    </div>
  );
}

// =====================================================================
// 2. DEDICATED SUPPORT TICKET DETAIL PAGE (/admin/tickets/:ticketCode)
// =====================================================================
export function AdminTicketDetailPage() {
  const { ticketCode = "" } = useParams<{ ticketCode: string }>();
  const normalizedCode = ticketCode.trim().toUpperCase();
  const { liveMode, role, staffUser, returns: mockReturns, updateReturn } = useOps();
  const canMutate = role !== "developer";

  const [detail, setDetail] = useState<OpsTicketDetail | null>(() =>
    liveMode ? null : (mockTicketsStore[normalizedCode] ?? null)
  );
  const [loading, setLoading] = useState(liveMode);
  const [replyDraft, setReplyDraft] = useState("");
  const [internalNoteDraft, setInternalNoteDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  const [takeConfirmOpen, setTakeConfirmOpen] = useState(false);
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealedContact, setRevealedContact] = useState<{ email: string; phone: string } | null>(null);
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escalateType, setEscalateType] = useState<"size_exchange" | "refund">("size_exchange");
  const [escalateReason, setEscalateReason] = useState("");

  useEffect(() => {
    if (!liveMode) {
      setDetail(mockTicketsStore[normalizedCode] ?? null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    opsLiveApi
      .getTicketDetail(normalizedCode)
      .then((res) => {
        if (!active) return;
        setDetail({
          ...res.ticket,
          priority: res.ticket.priority ?? "none",
          priorityLocked: Boolean(res.ticket.priorityLocked),
          reopenedFromReturnId: res.ticket.reopenedFromReturnId ?? null,
          reopenedFromReturnCode: res.ticket.reopenedFromReturnCode ?? null,
          assigneeStaffId: res.ticket.assigneeStaffId ?? null,
          assigneeName: res.ticket.assigneeName ?? null,
          statusHistory: res.ticket.statusHistory ?? [],
        });
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load ticket.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, normalizedCode]);

  const syncMock = (next: OpsTicketDetail) => {
    mockTicketsStore = { ...mockTicketsStore, [next.ticketCode]: next };
    setDetail(next);
  };

  if (loading) {
    return <p className="p-8 text-[13px] text-[var(--text-muted)]">Loading support ticket...</p>;
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <Link to="/admin/tickets" className="inline-flex items-center gap-1.5 text-[13px] font-semibold brand-link hover:underline">
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Support Tickets
        </Link>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-8 text-center">
          <p className="text-[14px] font-semibold">Support ticket {normalizedCode} not found.</p>
        </div>
      </div>
    );
  }

  const isUnassigned = !detail.assigneeStaffId;
  const isClosedOrInactive = detail.status === "closed" || detail.status === "resolved";
  const isPriorityLocked = Boolean(detail.priorityLocked);
  const isOwner = Boolean(canMutate && detail.assigneeStaffId && staffUser?.id && detail.assigneeStaffId === staffUser.id);
  const isOwnedByOther = Boolean(canMutate && detail.assigneeStaffId && staffUser?.id && detail.assigneeStaffId !== staffUser.id);
  const publicMessages = detail.messages.filter((m) => !m.isInternal);
  const internalNotes = detail.messages.filter((m) => Boolean(m.isInternal));
  const statusHistory: OpsTicketStatusHistoryItem[] =
    detail.statusHistory.length > 0
      ? detail.statusHistory
      : [
          {
            id: `sth_init_${detail.id}`,
            fromStatus: null,
            toStatus: "open",
            actorDisplayName: detail.customer.fullName || "Customer",
            actorRole: "Customer",
            note: "Support ticket submitted",
            createdAt: detail.createdAt,
          },
        ];
  const activeStepIdx = STEP_ORDER.indexOf(detail.status);
  const nextStep = NEXT_STEP_CTA[detail.status];
  const canEscalate = Boolean(
    isOwner &&
      !isClosedOrInactive &&
      (detail.canEscalateToReturn ??
        (isTicketCategoryEscalatable(detail.category) &&
          (!detail.linkedReturnId || detail.linkedReturnListed === false) &&
          detail.linkedOrder?.status === "delivered"))
  );

  const handleConfirmTake = async (token: string) => {
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.takeTicket(detail.ticketCode, token);
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                assigneeStaffId: res.assigneeStaffId,
                assigneeName: res.assigneeName,
                inProgressAt: res.inProgressAt ?? prev.inProgressAt,
                statusHistory:
                  res.historyEntries && res.historyEntries.length > 0
                    ? [...prev.statusHistory, ...res.historyEntries]
                    : prev.statusHistory,
              }
            : prev
        );
      } else {
        const nowIso = new Date().toISOString();
        const nextStatus: TicketStatus = detail.status === "open" ? "in_progress" : detail.status;
        const nextHistory =
          detail.status !== nextStatus
            ? [
                ...detail.statusHistory,
                {
                  id: `sth_mock_${Date.now()}`,
                  fromStatus: detail.status,
                  toStatus: nextStatus,
                  actorDisplayName: staffUser?.fullName ?? "Staff",
                  actorRole: formatActorRoleLabel(role),
                  note: "Claimed support ticket",
                  createdAt: nowIso,
                },
              ]
            : detail.statusHistory;
        syncMock({
          ...detail,
          status: nextStatus,
          assigneeStaffId: staffUser?.id ?? "stf_me",
          assigneeName: staffUser?.fullName ?? "Staff",
          inProgressAt: detail.inProgressAt ?? nowIso,
          statusHistory: nextHistory,
          updatedAt: nowIso,
        });
      }
      setToast(`Ticket ${detail.ticketCode} claimed and marked In-Progress on both admin and customer views.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to take ticket.");
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyDraft.trim() || !isOwner || isClosedOrInactive || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.replyTicket(detail.ticketCode, replyDraft.trim(), false);
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                messages: [...prev.messages, res.message],
                statusHistory:
                  res.historyEntries && res.historyEntries.length > 0
                    ? [...prev.statusHistory, ...res.historyEntries]
                    : prev.statusHistory,
              }
            : prev
        );
      } else {
        const msg = {
          id: `tkm_mock_${Date.now()}`,
          senderRole: "staff" as const,
          senderDisplayName: staffUser?.fullName ?? "Support Staff",
          body: replyDraft.trim(),
          isInternal: false,
          createdAt: new Date().toISOString(),
        };
        syncMock({
          ...detail,
          messages: [...detail.messages, msg],
          updatedAt: msg.createdAt,
        });
      }
      setReplyDraft("");
      setToast("Reply sent to customer.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send reply.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInternalNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!internalNoteDraft.trim() || !isOwner || isClosedOrInactive || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.replyTicket(detail.ticketCode, internalNoteDraft.trim(), true);
        setDetail((prev) =>
          prev ? { ...prev, status: res.status, messages: [...prev.messages, res.message] } : prev
        );
      } else {
        const msg = {
          id: `tkm_note_${Date.now()}`,
          senderRole: "staff" as const,
          senderDisplayName: staffUser?.fullName ?? "Support Staff",
          body: internalNoteDraft.trim(),
          isInternal: true,
          createdAt: new Date().toISOString(),
        };
        syncMock({
          ...detail,
          messages: [...detail.messages, msg],
          updatedAt: msg.createdAt,
        });
      }
      setInternalNoteDraft("");
      setToast("Internal note saved (admin-only).");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save internal note.");
    } finally {
      setBusy(false);
    }
  };

  const handlePriorityChange = async (nextPriority: TicketPriority) => {
    if (!isOwner || isClosedOrInactive || isPriorityLocked || busy || nextPriority === detail.priority) return;
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.updateTicketPriority(detail.ticketCode, nextPriority);
        setDetail((prev) => (prev ? { ...prev, priority: res.priority, updatedAt: res.updatedAt } : prev));
      } else {
        syncMock({ ...detail, priority: nextPriority, updatedAt: new Date().toISOString() });
      }
      setToast(`Priority updated to ${PRIORITY_LABELS[nextPriority]}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update priority.");
    }
  };

  const handleStatusChange = async (nextStatus: TicketStatus) => {
    if (!isOwner || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.updateTicketStatus(detail.ticketCode, nextStatus);
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.status,
                updatedAt: res.updatedAt,
                inProgressAt: res.inProgressAt ?? prev.inProgressAt,
                resolvedAt: res.resolvedAt,
                closedAt: res.closedAt ?? prev.closedAt,
                statusHistory:
                  res.historyEntries && res.historyEntries.length > 0
                    ? [...prev.statusHistory, ...res.historyEntries]
                    : prev.statusHistory,
              }
            : prev
        );
        setToast(
          res.autoClosed
            ? `${detail.ticketCode} marked Resolved and automatically Closed (locked).`
            : `${detail.ticketCode} marked ${STATUS_LABELS[res.status]}.`
        );
      } else {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const closedIso = new Date(nowMs + 1000).toISOString();
        const autoClose = nextStatus === "resolved" || nextStatus === "closed";
        const persisted: TicketStatus = autoClose ? "closed" : nextStatus;
        const actorDisplayName = staffUser?.fullName ?? "Staff";
        const actorRole = formatActorRoleLabel(role);
        const appended: OpsTicketStatusHistoryItem[] =
          nextStatus === "resolved" && detail.status !== "resolved"
            ? [
                {
                  id: `sth_mock_res_${nowMs}`,
                  fromStatus: detail.status,
                  toStatus: "resolved",
                  actorDisplayName,
                  actorRole,
                  note: "Marked resolved by staff",
                  createdAt: nowIso,
                },
                {
                  id: `sth_mock_cls_${nowMs}`,
                  fromStatus: "resolved",
                  toStatus: "closed",
                  actorDisplayName,
                  actorRole,
                  note: "Auto-closed upon resolution",
                  createdAt: closedIso,
                },
              ]
            : [
                {
                  id: `sth_mock_st_${nowMs}`,
                  fromStatus: detail.status,
                  toStatus: persisted,
                  actorDisplayName,
                  actorRole,
                  note: persisted === "closed" ? "Closed by staff" : "Moved to In-Progress by staff",
                  createdAt: nowIso,
                },
              ];
        syncMock({
          ...detail,
          status: persisted,
          updatedAt: closedIso,
          inProgressAt:
            persisted === "in_progress" || persisted === "closed"
              ? detail.inProgressAt ?? nowIso
              : detail.inProgressAt,
          resolvedAt: autoClose ? detail.resolvedAt ?? nowIso : detail.resolvedAt,
          closedAt: autoClose ? detail.closedAt ?? closedIso : detail.closedAt,
          statusHistory: [...detail.statusHistory, ...appended],
        });
        setToast(
          nextStatus === "resolved"
            ? `${detail.ticketCode} marked Resolved and automatically Closed (locked).`
            : `${detail.ticketCode} marked ${STATUS_LABELS[persisted]}.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleEscalateSubmit = async () => {
    if (!canEscalate) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.escalateTicketToReturn(detail.ticketCode, {
          requestType: escalateType,
          reason: escalateReason.trim() || undefined,
        });
        const r = res.returnRequest;
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                status: res.ticketStatus ?? prev.status,
                linkedReturnId: r.id,
                linkedReturnCode: r.returnCode,
                linkedReturnStatus: r.status,
                linkedReturnListed: true,
                canEscalateToReturn: false,
                statusHistory:
                  res.historyEntries && res.historyEntries.length > 0
                    ? [...prev.statusHistory, ...res.historyEntries]
                    : prev.statusHistory,
              }
            : prev
        );
        setToast(
          res.relisted
            ? `Re-listed ${r.returnCode} in Returns & Size Product Exchange (Ticket auto-closed).`
            : `Escalated to ${r.returnCode} in Returns & Size Product Exchange.`
        );
      } else {
        const nowIso = new Date().toISOString();
        const existingUnlisted =
          detail.linkedReturnCode && detail.linkedReturnListed === false
            ? mockReturns.find((r) => r.code === detail.linkedReturnCode)
            : undefined;
        if (existingUnlisted) {
          const prevTimeline = existingUnlisted.historyTimeline ?? [];
          updateReturn(
            {
              ...existingUnlisted,
              type: escalateType,
              listedInReturnsQueue: true,
              status: "pending_review",
              reviewStartedAt: null,
              reviewStartedByName: null,
              evidenceChecklist: {},
              evidenceVerdict: null,
              evidenceVerdictNotes: null,
              evidenceVerifiedAt: null,
              evidenceVerifiedByName: null,
              evidenceVerifiedByRole: null,
              historyTimeline: [
                ...prevTimeline,
                {
                  id: `rsh_mock_relist_${Date.now()}`,
                  source: "return",
                  eventType: "relisted_from_ticket",
                  fromStatus: existingUnlisted.status,
                  toStatus: "pending_review",
                  actorName: staffUser?.fullName ?? "Staff",
                  actorRole: formatActorRoleLabel(role),
                  note: `Re-listed from Support Ticket ${detail.ticketCode} with refreshed evidence.`,
                  at: nowIso,
                  atWib: formatDateWib(nowIso, true),
                },
              ],
            },
            {
              id: `aud_mock_relist_${Date.now()}`,
              scope: "returns",
              action: "RETURN_RELISTED_FROM_TICKET",
              actor: `${staffUser?.fullName ?? "Staff"} (${role})`,
              target: existingUnlisted.code,
              before: "unlisted",
              after: "pending_review",
              at: nowIso,
            }
          );
          syncMock({
            ...detail,
            status: "closed",
            resolvedAt: nowIso,
            closedAt: nowIso,
            linkedReturnId: existingUnlisted.id,
            linkedReturnCode: existingUnlisted.code,
            linkedReturnStatus: "pending_review",
            linkedReturnListed: true,
            canEscalateToReturn: false,
            statusHistory: [
              ...detail.statusHistory,
              {
                id: `sth_mock_res_${Date.now()}`,
                fromStatus: detail.status,
                toStatus: "resolved",
                actorDisplayName: staffUser?.fullName ?? "Staff",
                actorRole: formatActorRoleLabel(role),
                note: `Re-escalated to ${existingUnlisted.code}`,
                createdAt: nowIso,
              },
              {
                id: `sth_mock_cls_${Date.now() + 1}`,
                fromStatus: "resolved",
                toStatus: "closed",
                actorDisplayName: staffUser?.fullName ?? "Staff",
                actorRole: formatActorRoleLabel(role),
                note: `Auto-closed upon re-listing ${existingUnlisted.code}`,
                createdAt: new Date(Date.now() + 1).toISOString(),
              },
            ],
          });
          setToast(`Re-listed ${existingUnlisted.code} (Pending Review) — Ticket auto-closed.`);
        } else {
          const code = `RET-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
          const escalatedStatus: TicketStatus = detail.status === "open" ? "in_progress" : detail.status;
          syncMock({
            ...detail,
            status: escalatedStatus,
            linkedReturnId: `ret_${Date.now()}`,
            linkedReturnCode: code,
            linkedReturnStatus: "pending_review",
            linkedReturnListed: true,
            canEscalateToReturn: false,
            statusHistory:
              detail.status === "open"
                ? [
                    ...detail.statusHistory,
                    {
                      id: `sth_mock_esc_${Date.now()}`,
                      fromStatus: "open",
                      toStatus: "in_progress",
                      actorDisplayName: staffUser?.fullName ?? "Staff",
                      actorRole: formatActorRoleLabel(role),
                      note: `Escalated to ${code}`,
                      createdAt: nowIso,
                    },
                  ]
                : detail.statusHistory,
          });
          setToast(`Escalated to ${code} (Pending Review).`);
        }
      }
      setEscalateOpen(false);
      setEscalateReason("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Escalation failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="ops-ticket-detail-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/admin/tickets"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold brand-link hover:underline"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Support Tickets
        </Link>
        <span className="font-mono text-[11.5px] text-[var(--text-muted)]">
          Opened {formatDateWib(detail.createdAt, true)}
        </span>
      </div>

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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Customer Chat Window + Separated Admin-Only Internal Notes Below */}
        <div className="lg:col-span-8 space-y-4">
          <section
            data-testid="ticket-chat-window"
            aria-label="Customer conversation"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col overflow-hidden"
          >
            <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[12px] font-bold text-[var(--text-secondary)]">
                  {detail.ticketCode}
                </span>
                <StatusBadge tone={STATUS_BADGE_TONE[detail.status]}>
                  {STATUS_LABELS[detail.status]}
                </StatusBadge>
                <StatusBadge tone={priorityBadgeTone(detail.priority)}>
                  {PRIORITY_LABELS[detail.priority]}
                </StatusBadge>
                <StatusBadge tone="neutral">
                  {CATEGORY_LABELS[detail.category] ?? detail.category}
                </StatusBadge>
              </div>

              <h1 className="font-display text-[20px] sm:text-[22px] font-bold text-[var(--text-primary)]">
                {detail.subject}
              </h1>

              {/* 4-Step Horizontal Progress Stepper */}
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
                {isOwner && nextStep && (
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
            </div>

            {/* Public Customer Conversation Thread */}
            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[11px] font-bold flex items-center justify-center">
                      {getStaffInitials(detail.customer.fullName)}
                    </span>
                    <span className="text-[12.5px] font-bold">{detail.customer.fullName}</span>
                    <StatusBadge tone="neutral">Customer</StatusBadge>
                  </div>
                  <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                    {formatDateWib(detail.createdAt, true)}
                  </span>
                </div>
                <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">{detail.message}</p>
                {detail.attachments.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex flex-wrap gap-2">
                      {detail.attachments.map((att) => (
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
                      {detail.attachments.length} private WebP attachment(s)
                    </p>
                  </div>
                )}
              </div>

              {publicMessages.length === 0 ? (
                <p className="text-center text-[12px] text-[var(--text-muted)] py-3">
                  No customer replies yet.
                </p>
              ) : (
                publicMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-[var(--radius-lg)] border p-3.5 space-y-1 ${
                      m.senderRole === "staff"
                        ? "border-[var(--border-strong)] bg-[var(--bg-peach-soft)] ml-6"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] mr-6"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                        {m.senderDisplayName}
                        <StatusBadge tone={m.senderRole === "staff" ? "info" : "neutral"}>
                          {m.senderRole === "staff" ? "Staff" : "Customer"}
                        </StatusBadge>
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">
                        {formatDateWib(m.createdAt, true)}
                      </span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">{m.body}</p>
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1.5">
                        {m.attachments.map((att) => (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                            className="w-14 h-14 rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-elevated)] cursor-pointer hover:opacity-90"
                            title={`Inspect ${att.originalName}`}
                          >
                            <img src={att.url} alt={att.originalName} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Ownership-Gated Public Customer Reply Composer */}
            <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 space-y-2.5">
              {!canMutate ? (
                <p
                  data-testid="tickets-developer-readonly-notice"
                  className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
                >
                  Developer Audit Mode: Support Tickets are strictly read-only.
                </p>
              ) : isUnassigned ? (
                <div
                  data-testid="ticket-unassigned-lock-banner"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-4 py-3 text-[13px]"
                >
                  <span className="text-[var(--text-secondary)] inline-flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Take this support ticket to reply, save internal notes, or change priority.
                  </span>
                  <button
                    type="button"
                    data-testid="ticket-detail-take-btn"
                    onClick={() => setTakeConfirmOpen(true)}
                    className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                    Take Support Ticket
                  </button>
                </div>
              ) : isClosedOrInactive ? (
                <div
                  role="status"
                  data-testid="ticket-closed-lock-banner"
                  className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] inline-flex items-center gap-2"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  This ticket is resolved and auto-closed — further replies are locked.
                </div>
              ) : isOwnedByOther ? (
                <div
                  role="status"
                  data-testid="ticket-ownership-lock-banner"
                  className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/40 bg-[var(--status-warning-bg)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--status-warning-ink)] inline-flex items-center gap-2"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Owned by <strong>{detail.assigneeName ?? "another admin"}</strong> — read-only mode.
                </div>
              ) : (
                <form onSubmit={handleReply} className="space-y-2">
                  <label htmlFor="ticket-public-reply" className="block text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Customer Reply
                  </label>
                  <textarea
                    id="ticket-public-reply"
                    rows={3}
                    data-testid="ticket-reply-input"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={`Write a reply to ${detail.customer.fullName}...`}
                    className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] disabled:opacity-60"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Visible to customer · customer notified on send
                    </span>
                    <button
                      type="submit"
                      disabled={busy || !replyDraft.trim()}
                      data-testid="ticket-reply-send"
                      className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Send Reply
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>

          {/* Separated Admin-Only Internal Note Panel BELOW Customer Chat Window */}
          <section
            data-testid="ticket-internal-note-panel"
            aria-label="Internal Notes"
            className="rounded-[var(--radius-lg)] border border-[var(--status-warning-ink)]/35 bg-[var(--status-warning-bg)]/30 p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-[var(--radius-md)] bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] inline-flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                </span>
                <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                  Internal Notes
                </h2>
              </div>
              <StatusBadge tone="warning">
                Admin Only — Never Visible to Customer
              </StatusBadge>
            </div>

            {internalNotes.length === 0 ? (
              <p className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 text-[12.5px] text-[var(--text-muted)]">
                No internal notes yet. Notes saved here stay private to operations staff.
              </p>
            ) : (
              <div className="space-y-2.5" data-testid="ticket-internal-notes-list">
                {internalNotes.map((note) => (
                  <div
                    key={note.id}
                    data-testid="ticket-internal-note-item"
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                        {note.senderDisplayName}
                        <StatusBadge tone="warning">Internal Note</StatusBadge>
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">
                        {formatDateWib(note.createdAt, true)}
                      </span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">
                      {note.body}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {isOwner && !isClosedOrInactive ? (
              <form onSubmit={handleSaveInternalNote} className="space-y-2 pt-1">
                <label
                  htmlFor="ticket-internal-note-textarea"
                  className="block text-[12px] font-semibold text-[var(--text-primary)]"
                >
                  Add Internal Note
                </label>
                <textarea
                  id="ticket-internal-note-textarea"
                  rows={2}
                  data-testid="ticket-internal-note-input"
                  value={internalNoteDraft}
                  onChange={(e) => setInternalNoteDraft(e.target.value)}
                  placeholder="Record staff-only context, warehouse checks, or handoff notes..."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    Staff-only · audit logged · never sent to customer
                  </span>
                  <button
                    type="submit"
                    disabled={busy || !internalNoteDraft.trim()}
                    data-testid="ticket-internal-note-submit"
                    className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    Save Internal Note
                  </button>
                </div>
              </form>
            ) : (
              <p
                data-testid="ticket-internal-note-readonly"
                className="text-[12px] text-[var(--text-secondary)] inline-flex items-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {isClosedOrInactive
                  ? "Internal notes are read-only because this ticket is closed."
                  : !canMutate
                    ? "Developer Audit Mode: Internal notes are read-only."
                    : isUnassigned
                      ? "Take this support ticket to add internal notes."
                      : `Owned by ${detail.assigneeName ?? "another admin"} — internal notes are read-only.`}
              </p>
            )}
          </section>
        </div>

        {/* Right Context Panel: Ticket Details, Status Change History, Customer & Linked Order */}
        <aside className="lg:col-span-4 space-y-3.5">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
            <h2 className="text-[14px] font-bold">Ticket Details</h2>
            <div className="space-y-3 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Status</span>
                <StatusBadge tone={STATUS_BADGE_TONE[detail.status]}>
                  {STATUS_LABELS[detail.status]}
                </StatusBadge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Category</span>
                <span className="font-medium text-right">{CATEGORY_LABELS[detail.category] ?? detail.category}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">SLA Status</span>
                <span className="font-semibold text-[var(--status-warning-ink)]">
                  {detail.messages.some((m) => m.senderRole === "staff" && !m.isInternal)
                    ? "Responded"
                    : "Waiting first reply"}
                </span>
              </div>
              {detail.inProgressAt && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">In-Progress</span>
                  <span className="font-mono text-[11.5px]">{formatDateWib(detail.inProgressAt, true)}</span>
                </div>
              )}
              {detail.resolvedAt && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Resolved</span>
                  <span className="font-mono text-[11.5px]">{formatDateWib(detail.resolvedAt, true)}</span>
                </div>
              )}
              {detail.closedAt && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Auto-Closed</span>
                  <span className="font-mono text-[11.5px]">{formatDateWib(detail.closedAt, true)}</span>
                </div>
              )}
              {detail.ratingScore != null && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Customer Rating</span>
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-[var(--text-primary)]">
                    <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                    {detail.ratingScore} / 5
                  </span>
                </div>
              )}

              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)] block font-medium">Priority</span>
                  {detail.assigneeName && (
                    <span
                      data-testid="ticket-owner-locked-badge"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]"
                    >
                      <Lock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      Assigned to {detail.assigneeName} · Locked
                    </span>
                  )}
                </div>
                {isOwner && !isClosedOrInactive && !isPriorityLocked ? (
                  <div
                    role="radiogroup"
                    aria-label="Ticket priority level"
                    data-testid="ticket-priority-radiogroup"
                    className="space-y-1.5"
                  >
                    {OWNER_PRIORITY_OPTIONS.map((opt) => {
                      const checked = detail.priority === opt.value;
                      return (
                        <label
                          key={opt.value}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-[var(--radius-md)] border cursor-pointer transition-colors ${
                            checked
                              ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)]/60 text-[var(--text-primary)] font-semibold"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                          }`}
                        >
                          <input
                            type="radio"
                            name="ticket-priority"
                            value={opt.value}
                            checked={checked}
                            data-testid={`ticket-priority-radio-${opt.value}`}
                            onChange={() => void handlePriorityChange(opt.value)}
                            className="accent-[var(--brand-primary-aa)]"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div data-testid="ticket-priority-readonly" className="space-y-1.5">
                    <StatusBadge tone={priorityBadgeTone(detail.priority)}>
                      {PRIORITY_LABELS[detail.priority]}
                      {isPriorityLocked ? " · Locked" : ""}
                    </StatusBadge>
                    {isPriorityLocked ? (
                      <p
                        data-testid="ticket-priority-locked-notice"
                        className="text-[11.5px] text-[var(--status-danger-ink)] flex items-start gap-1.5"
                      >
                        <Lock className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Priority permanently locked to Urgent — re-opened from Return evidence review
                          {detail.reopenedFromReturnCode ? (
                            <>
                              {" ("}
                              <Link
                                to={`/admin/returns/${encodeURIComponent(detail.reopenedFromReturnCode)}`}
                                className="font-mono underline"
                              >
                                {detail.reopenedFromReturnCode}
                              </Link>
                              {")"}
                            </>
                          ) : null}
                        </span>
                      </p>
                    ) : isClosedOrInactive ? (
                      <p
                        data-testid="ticket-priority-locked-notice"
                        className="text-[11.5px] text-[var(--text-muted)] flex items-center gap-1.5"
                      >
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Priority locked — ticket is closed
                      </p>
                    ) : isUnassigned ? (
                      <p
                        data-testid="ticket-priority-unassigned-notice"
                        className="text-[11.5px] text-[var(--text-muted)] flex items-center gap-1.5"
                      >
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Claim ticket to set priority
                      </p>
                    ) : isOwnedByOther ? (
                      <p
                        data-testid="ticket-priority-owner-notice"
                        className="text-[11.5px] text-[var(--text-muted)] flex items-center gap-1.5"
                      >
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Priority controlled by {detail.assigneeName ?? "assigned admin"}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Status Change History Timeline (Visible to Basic Admin, Admin Manager & Developer) */}
          <div
            data-testid="ticket-status-history-card"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden flex flex-col"
          >
            <div
              data-testid="ticket-status-history-header"
              className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
                <h2 className="text-[14px] font-bold truncate">Status Change History</h2>
              </div>
              <span
                data-testid="ticket-status-history-count"
                className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[var(--text-secondary)] shrink-0"
              >
                {statusHistory.length} {statusHistory.length === 1 ? "event" : "events"}
              </span>
            </div>
            <div
              data-testid="ticket-status-history-scroll"
              tabIndex={0}
              role="region"
              aria-label="Status change history timeline"
              className="max-h-[320px] sm:max-h-[380px] overflow-y-auto overscroll-contain px-4 py-3 pr-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand-primary-aa)]"
            >
              <ol
                aria-label="Status change history"
                className="relative space-y-3.5 pl-5 before:content-[''] before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-[2px] before:bg-[var(--border-subtle)]"
              >
                {statusHistory.map((entry, idx) => {
                  const isLatest = idx === statusHistory.length - 1;
                  const roleLabel = formatActorRoleLabel(entry.actorRole);
                  return (
                    <li
                      key={entry.id}
                      data-testid="status-history-item"
                      className="relative space-y-1 text-[12px]"
                    >
                      <span
                        aria-hidden="true"
                        className={`absolute -left-5 top-1 w-3.5 h-3.5 rounded-full border-2 ${
                          isLatest
                            ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-elevated)]"
                        }`}
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {entry.fromStatus
                            ? `${formatHistoryStatusLabel(entry.fromStatus)} → ${formatHistoryStatusLabel(entry.toStatus)}`
                            : `Opened (${formatHistoryStatusLabel(entry.toStatus)})`}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[var(--text-secondary)] font-medium">
                          {entry.actorDisplayName}
                        </span>
                        <StatusBadge tone={actorRoleBadgeTone(roleLabel)}>
                          {roleLabel}
                        </StatusBadge>
                      </div>
                      {entry.note && (
                        <p className="text-[11.5px] text-[var(--text-muted)] leading-snug">
                          {entry.note}
                        </p>
                      )}
                      <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        {formatDateWib(entry.createdAt, true)}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
            <h2 className="text-[14px] font-bold">Customer</h2>
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-full bg-[var(--bg-peach)] text-[var(--brand-link-aa)] text-[12px] font-bold flex items-center justify-center shrink-0">
                {getStaffInitials(detail.customer.fullName)}
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-bold truncate">{detail.customer.fullName}</p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">● Verified</p>
              </div>
            </div>
            <div className="space-y-1 text-[12px] font-mono text-[var(--text-secondary)]">
              <p className="truncate">
                {revealedContact ? revealedContact.email : detail.customer.emailMasked}
              </p>
              <p>
                {revealedContact ? revealedContact.phone : detail.customer.phoneMasked}
              </p>
            </div>
            {!revealedContact && (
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
              <h2 className="text-[14px] font-bold">Linked Order</h2>
              {detail.linkedOrder?.orderToken && (
                <Link
                  to={`/admin/orders/${detail.linkedOrder.orderToken}`}
                  className="text-[11.5px] font-semibold brand-link inline-flex items-center gap-0.5 hover:underline"
                >
                  Open
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
            {!detail.linkedOrder ? (
              <p className="text-[12px] text-[var(--text-muted)]">No order linked to this ticket.</p>
            ) : (
              <div className="space-y-2.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold">{detail.linkedOrder.lookupCode}</span>
                  <StatusBadge tone="success">
                    {(detail.linkedOrder.status ?? "delivered").replace(/_/g, " ")}
                  </StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Package className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate font-medium">
                      {detail.linkedOrder.primaryProductName ?? "Sneaker Order"}
                    </span>
                  </div>
                  {detail.linkedOrder.totalPaymentIdr !== null && (
                    <span className="font-mono-num font-bold shrink-0">
                      {formatIdr(detail.linkedOrder.totalPaymentIdr)}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {detail.linkedOrder.courierName ?? "Courier"}
                  {detail.linkedOrder.deliveredAt
                    ? ` · Delivered ${formatDateWib(detail.linkedOrder.deliveredAt, false)}`
                    : ""}
                </p>

                {detail.linkedReturnCode && detail.linkedReturnListed !== false ? (
                  <Link
                    to={`/admin/returns/${detail.linkedReturnCode}`}
                    data-testid="ticket-linked-return-link"
                    className="w-full h-9 rounded-[var(--radius-md)] border border-[var(--status-info-ink)]/30 bg-[var(--status-info-bg)] text-[var(--status-info-ink)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Open {detail.linkedReturnCode} ({(detail.linkedReturnStatus ?? "pending").replace(/_/g, " ")})
                  </Link>
                ) : (
                  <div className="space-y-2">
                    {detail.linkedReturnCode && detail.linkedReturnListed === false && (
                      <Link
                        to={`/admin/returns/${detail.linkedReturnCode}`}
                        data-testid="ticket-linked-return-link"
                        className="w-full h-9 rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Paused {detail.linkedReturnCode} (unlisted)
                      </Link>
                    )}
                    {canEscalate && (
                      <button
                        type="button"
                        data-testid="ticket-escalate-return-btn"
                        onClick={() => {
                          setEscalateType(detail.category === "product_quality" || detail.category === "product_defect" ? "refund" : "size_exchange");
                          setEscalateOpen(true);
                        }}
                        className="w-full h-9 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        {detail.linkedReturnCode && detail.linkedReturnListed === false
                          ? `Re-escalate to ${detail.linkedReturnCode}`
                          : "Approve & Escalate to Return"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Take Support Ticket Confirm */}
      <TypedConfirmCrudModal
        open={takeConfirmOpen}
        onClose={() => setTakeConfirmOpen(false)}
        title={`Take Support Ticket · ${detail.ticketCode}`}
        description="Type the ticket code to claim ownership and immediately update status to In-Progress on both admin and customer views."
        expectedToken={detail.ticketCode}
        diffs={[
          { field: "assignee", before: "Unassigned", after: staffUser?.fullName ?? "You" },
          { field: "status", before: STATUS_LABELS[detail.status], after: "In-Progress" },
        ]}
        onConfirm={handleConfirmTake}
      />

      {/* Reveal Contact Confirm */}
      <TypedConfirmCrudModal
        open={revealOpen}
        onClose={() => setRevealOpen(false)}
        title="Reveal Customer Contact"
        description="Type CONFIRM to unmask customer email and phone on this ticket (logged to ops.audit_logs)."
        expectedToken="CONFIRM"
        diffs={[
          { field: "ticketCode", before: detail.ticketCode, after: detail.ticketCode },
          { field: "email", before: detail.customer.emailMasked, after: "Unmasked (audit logged)" },
        ]}
        onConfirm={async (token) => {
          setRevealOpen(false);
          if (liveMode) {
            try {
              const res = await opsLiveApi.revealTicketContact(detail.ticketCode, token);
              setRevealedContact(res);
              setToast("Customer contact revealed & audited.");
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Failed to reveal contact.");
            }
          } else {
            setRevealedContact({ email: "budi@aus.local", phone: "+6281234564821" });
            setToast("Customer contact revealed & audited.");
          }
        }}
      />

      {/* Escalate to Return / Size Exchange Modal */}
      {escalateOpen && (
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
              <span className="font-mono font-semibold">{detail.linkedOrder?.lookupCode}</span>.
            </p>
            <div className="space-y-3 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium">Resolution Type</span>
                <select
                  value={escalateType}
                  onChange={(e) => setEscalateType(e.target.value as "size_exchange" | "refund")}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="size_exchange">Size Product Exchange (terminates at Delivered)</option>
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
                {detail.linkedReturnCode && detail.linkedReturnListed === false
                  ? `Re-list ${detail.linkedReturnCode}`
                  : "Create Return Request"}
              </button>
            </div>
          </div>
        </div>
      )}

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
