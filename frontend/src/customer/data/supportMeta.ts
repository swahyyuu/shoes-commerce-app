import type { LiveEligibleOrder, LiveSupportTicket } from "../services/liveClient";
import type { CustomerOrder } from "../data/mockData";

export const MAX_EVIDENCE_FILES = 3;
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const SUPPORT_TICKETS_PAGE_SIZE = 10;
export const ALLOWED_EVIDENCE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
export const ALLOWED_EVIDENCE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MOCK_TICKETS_STORAGE_KEY = "aus:customer:mock-tickets";

export function clampPageNumber(
  rawPage: string | number | null | undefined,
  totalPages: number
): number {
  const maxPage = Math.max(1, Math.floor(totalPages));
  if (rawPage === null || rawPage === undefined) return 1;
  const trimmed = String(rawPage).trim();
  if (!/^\d+$/.test(trimmed)) return 1;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, maxPage);
}

export function filterAndPaginateTickets(
  tickets: ReadonlyArray<LiveSupportTicket>,
  opts: {
    categories?: readonly string[];
    statuses?: readonly string[];
    page?: string | number | null;
    pageSize?: number;
  } = {}
): {
  items: LiveSupportTicket[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  counts: { all: number; byStatus: Record<string, number>; byCategory: Record<string, number> };
} {
  const pageSize = Math.max(1, opts.pageSize ?? SUPPORT_TICKETS_PAGE_SIZE);
  const categories = opts.categories ?? [];
  const statuses = opts.statuses ?? [];

  const byStatus: Record<string, number> = { open: 0, in_progress: 0, resolved: 0 };
  const byCategory: Record<string, number> = {};

  for (const t of tickets) {
    const meta = getCustomerTicketStatusMeta(t);
    byStatus[meta.customerStatus] = (byStatus[meta.customerStatus] ?? 0) + 1;
    byCategory[t.category] = (byCategory[t.category] ?? 0) + 1;
  }

  const filtered = tickets.filter((t) => {
    if (statuses.length > 0) {
      const meta = getCustomerTicketStatusMeta(t);
      if (!statuses.includes(meta.customerStatus) && !statuses.includes(t.status)) {
        return false;
      }
    }
    if (categories.length > 0 && !categories.includes(t.category)) {
      return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = clampPageNumber(opts.page, totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    pagination: { page: safePage, pageSize, total, totalPages },
    counts: { all: tickets.length, byStatus, byCategory },
  };
}

export const TICKET_CATEGORY_OPTIONS = [
  { value: "size_exchange", label: "Order Problem / Size Exchange" },
  { value: "product_defect", label: "Product Defect" },
  { value: "order_problem", label: "Order Problem" },
  { value: "shipping_delivery", label: "Shipping & Delivery" },
  { value: "sizing", label: "Sizing" },
  { value: "payments_coupons", label: "Payments & Coupons" },
  { value: "account_security", label: "Account Security" },
  { value: "other", label: "Other" },
] as const;

const CATEGORY_LABELS: Record<string, string> = {
  size_exchange: "Order Problem / Size Exchange",
  product_defect: "Product Defect",
  product_problem: "Product Problem",
  product_quality: "Product Quality",
  order_problem: "Order Problem",
  shipping_delivery: "Shipping & Delivery",
  orders_shipping: "Orders & Shipping",
  sizing: "Sizing",
  returns_exchanges: "Returns & Exchanges",
  payments_coupons: "Payments & Coupons",
  account: "Account",
  account_security: "Account Security",
  other: "Other",
};

export function formatTicketCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category.replace(/_/g, " ");
}

export function formatBytesHuman(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatOrderStatusPill(status: string | null | undefined): {
  label: string;
  tone: "success" | "warning" | "info" | "danger" | "neutral";
} {
  switch (status) {
    case "delivered":
    case "completed":
      return { label: "Delivered", tone: "success" };
    case "shipped":
      return { label: "In Transit", tone: "info" };
    case "paid":
      return { label: "Awaiting Packing", tone: "info" };
    case "packing":
      return { label: "Packing", tone: "warning" };
    case "pending_payment":
      return { label: "Pending Payment", tone: "warning" };
    case "refunded":
      return { label: "Refunded", tone: "neutral" };
    case "cancelled":
      return { label: "Cancelled", tone: "danger" };
    default:
      return { label: status ? status.replace(/_/g, " ") : "Unknown", tone: "neutral" };
  }
}

export function formatStepTimeCompact(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month")}, ${get("hour")}:${get("minute")}`;
}

export function getCustomerTicketStatusMeta(ticket: Pick<LiveSupportTicket, "status" | "customerStatus" | "isFinalized">): {
  customerStatus: "open" | "in_progress" | "resolved";
  isFinalized: boolean;
  label: string;
  tone: "info" | "warning" | "neutral";
} {
  const isFinalized =
    ticket.isFinalized ?? (ticket.status === "resolved" || ticket.status === "closed");
  const customerStatus =
    ticket.customerStatus ??
    (isFinalized ? "resolved" : ticket.status === "in_progress" ? "in_progress" : "open");
  if (customerStatus === "resolved") {
    return { customerStatus, isFinalized: true, label: "Resolved", tone: "neutral" };
  }
  if (customerStatus === "in_progress") {
    return { customerStatus, isFinalized: false, label: "In Progress", tone: "warning" };
  }
  return { customerStatus, isFinalized: false, label: "Open", tone: "info" };
}

export function computeExchangeEligibility(
  status: string | null | undefined,
  deliveredAt: string | null | undefined
): { exchangeEligible: boolean; exchangeEligibilityReason: string } {
  if (status === "delivered" || status === "completed") {
    if (!deliveredAt) {
      return {
        exchangeEligible: true,
        exchangeEligibilityReason: "Eligible for size exchange (keep shoes unworn with tags)",
      };
    }
    const elapsed = Date.now() - Date.parse(deliveredAt);
    if (Number.isFinite(elapsed) && elapsed <= RETURN_WINDOW_MS) {
      const daysLeft = Math.max(1, Math.ceil((RETURN_WINDOW_MS - elapsed) / (24 * 60 * 60 * 1000)));
      return {
        exchangeEligible: true,
        exchangeEligibilityReason: `Eligible for size exchange · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left in window`,
      };
    }
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "7-day exchange window has passed — you can still ask our team for help",
    };
  }
  if (status === "shipped") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Order is in transit — size exchange unlocks after delivery",
    };
  }
  if (status === "paid" || status === "packing") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Order is being prepared — contact us before dispatch if you need changes",
    };
  }
  if (status === "pending_payment") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Awaiting payment — complete or cancel before requesting an exchange",
    };
  }
  return {
    exchangeEligible: false,
    exchangeEligibilityReason: "This order is closed for size exchange",
  };
}

export function mapMockOrdersToEligible(orders: CustomerOrder[]): LiveEligibleOrder[] {
  return orders.map((o) => {
    const first = o.items[0];
    const elig = computeExchangeEligibility(o.status, o.deliveredAt ?? null);
    return {
      id: o.orderToken,
      orderToken: o.orderToken,
      lookupCode: o.lookupCode,
      status: o.status,
      totalPaymentIdr: o.totalIdr,
      deliveredAt: o.deliveredAt ?? null,
      createdAt: o.createdAt,
      courierName: [o.courierName, o.courierTier].filter(Boolean).join(" "),
      courierTier: o.courierTier,
      itemCount: o.items.reduce((sum, it) => sum + it.qty, 0),
      primaryProductName: first?.name ?? "Sneaker Order",
      primaryProductImage: first?.image ?? null,
      primarySizeEu: first?.sizeEu ?? null,
      primaryQty: first?.qty ?? 1,
      ...elig,
    };
  });
}

export const INITIAL_MOCK_SUPPORT_TICKETS: LiveSupportTicket[] = [
  {
    id: "tkt_mock_open_1",
    ticketCode: "TKT-7P2M9K",
    category: "product_defect",
    orderId: "ord_tkn_B4nQ8yWrM3kP6vCx",
    orderLookupCode: "AUS-3R9W5T",
    subject: "Minor scuff mark on left shoe heel box",
    message:
      "Just received my Air Force 1 Low pair. The box corner arrived slightly dented and there is a small mark on the left heel. Please advise next steps.",
    status: "in_progress",
    customerStatus: "in_progress",
    isFinalized: false,
    repliesAllowed: true,
    handledByName: "Rina Putri",
    ratingScore: null,
    ratedAt: null,
    attachmentCount: 1,
    messageCount: 1,
    initialAttachments: [
      {
        id: "tka_mock_1",
        originalName: "shoe_top_view.webp",
        mimeType: "image/webp",
        sizeBytes: 38420,
        width: 1200,
        height: 900,
        url: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        createdAt: "2026-12-20T05:12:00.000Z",
      },
    ],
    attachments: [
      {
        id: "tka_mock_1",
        originalName: "shoe_top_view.webp",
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
        body: "Hi Budi, thank you for attaching the photo. We have logged this with our quality team and can offer a free 7-day size or pair exchange.",
        attachments: [],
        createdAt: "2026-12-20T06:40:00.000Z",
      },
    ],
    linkedOrder: {
      id: "ord_tkn_B4nQ8yWrM3kP6vCx",
      orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
      lookupCode: "AUS-3R9W5T",
      status: "delivered",
      totalPaymentIdr: 1583390,
      deliveredAt: "2026-12-24T08:45:00.000Z",
      createdAt: "2026-12-21T06:20:00.000Z",
      courierName: "SiCepat BEST",
      courierTier: "BEST",
      primaryProductName: "Air Force 1 Low Style",
      primaryProductImage: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      primarySizeEu: 42,
      primaryQty: 1,
      exchangeEligible: true,
      exchangeEligibilityReason: "Eligible for size exchange · 4 days left in window",
    },
    createdAt: "2026-12-20T05:12:00.000Z",
    inProgressAt: "2026-12-20T05:40:00.000Z",
    updatedAt: "2026-12-20T06:40:00.000Z",
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "tkt_mock_res_2",
    ticketCode: "TKT-4M9K2P",
    category: "sizing",
    orderId: "ord_tkn_B4nQ8yWrM3kP6vCx",
    orderLookupCode: "AUS-3R9W5T",
    subject: "Size chart confirmation for Air Force 1 Low",
    message:
      "Hi Alpha team, I ordered Air Force 1 Low in EU 42 (AUS-3R9W5T). My foot length is 26.5 cm — should I keep EU 42 or request an exchange before wearing them outside?",
    status: "closed",
    customerStatus: "resolved",
    isFinalized: true,
    repliesAllowed: false,
    handledByName: "Agent Fajar",
    ratingScore: null,
    ratedAt: null,
    attachmentCount: 0,
    messageCount: 1,
    initialAttachments: [],
    attachments: [],
    messages: [
      {
        id: "tkm_mock_2",
        senderRole: "staff",
        senderDisplayName: "Agent Fajar",
        body: "Hi Budi! For a 26.5 cm foot length, Air Force 1 Low in EU 42 (27.0 cm insole) gives a comfortable regular fit with slight toe room. You are all set with EU 42 — enjoy your pair!",
        attachments: [],
        createdAt: "2026-12-21T08:28:00.000Z",
      },
    ],
    linkedOrder: {
      id: "ord_tkn_B4nQ8yWrM3kP6vCx",
      orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
      lookupCode: "AUS-3R9W5T",
      status: "delivered",
      totalPaymentIdr: 1583390,
      deliveredAt: "2026-12-24T08:45:00.000Z",
      createdAt: "2026-12-21T06:20:00.000Z",
      courierName: "SiCepat BEST",
      courierTier: "BEST",
      primaryProductName: "Air Force 1 Low Style",
      primaryProductImage: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      primarySizeEu: 42,
      primaryQty: 1,
      exchangeEligible: true,
      exchangeEligibilityReason: "Eligible for size exchange · 4 days left in window",
    },
    createdAt: "2026-12-21T08:14:00.000Z",
    inProgressAt: "2026-12-21T08:28:00.000Z",
    updatedAt: "2026-12-22T03:15:00.000Z",
    resolvedAt: "2026-12-21T09:05:00.000Z",
    closedAt: "2026-12-22T03:15:00.000Z",
  },
];

export function readMockTicketsStore(): LiveSupportTicket[] {
  try {
    const raw = window.localStorage.getItem(MOCK_TICKETS_STORAGE_KEY);
    if (!raw) return INITIAL_MOCK_SUPPORT_TICKETS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return INITIAL_MOCK_SUPPORT_TICKETS;
    return parsed as LiveSupportTicket[];
  } catch {
    return INITIAL_MOCK_SUPPORT_TICKETS;
  }
}

export function writeMockTicketsStore(tickets: LiveSupportTicket[]): void {
  try {
    window.localStorage.setItem(MOCK_TICKETS_STORAGE_KEY, JSON.stringify(tickets));
  } catch {
    // Ignore storage quota errors in mock mode
  }
}

export function validateEvidenceFiles(
  incoming: File[],
  currentCount: number
): { ok: true; files: File[] } | { ok: false; error: string } {
  if (currentCount + incoming.length > MAX_EVIDENCE_FILES) {
    return {
      ok: false,
      error: `You can attach up to ${MAX_EVIDENCE_FILES} JPG, PNG, or WebP photos per ticket.`,
    };
  }
  for (const file of incoming) {
    const validMime =
      ALLOWED_EVIDENCE_MIME_TYPES.has(file.type) ||
      (!file.type && ALLOWED_EVIDENCE_EXTENSIONS.test(file.name));
    if (!validMime || !ALLOWED_EVIDENCE_EXTENSIONS.test(file.name)) {
      return {
        ok: false,
        error: `"${file.name}" rejected — JPG, PNG, or WebP photos only.`,
      };
    }
    if (file.size <= 0) {
      return { ok: false, error: `"${file.name}" is empty.` };
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      return {
        ok: false,
        error: `"${file.name}" exceeds the 5 MB limit per photo.`,
      };
    }
  }
  return { ok: true, files: incoming };
}
