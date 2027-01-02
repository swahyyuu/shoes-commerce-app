import { z } from "zod";

export const NonSequentialIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,36}$/, "Expected non-sequential CSPRNG identifier");

export const PublicProductIdPairSchema = z.object({
  idA: z.string().regex(/^\d{18,20}$/),
  idB: z.string().regex(/^\d{18,20}$/),
});

export const IdrIntSchema = z.number().int().nonnegative();
export const GenderSchema = z.enum(["men", "women", "unisex", "kids"]);
export const ActivityCategorySchema = z.enum([
  "running",
  "hiking_trail",
  "casual_lifestyle",
  "court_tennis",
  "basketball_hightop",
  "skate_street",
  "boots",
  "slipon_clogs_sandals",
]);
export const ACTIVITY_CATEGORIES = [
  { value: "running", label: "Running" },
  { value: "hiking_trail", label: "Hiking & Trail" },
  { value: "casual_lifestyle", label: "Casual & Lifestyle" },
  { value: "court_tennis", label: "Court & Tennis" },
  { value: "basketball_hightop", label: "Basketball & High-Top" },
  { value: "skate_street", label: "Skate & Street" },
  { value: "boots", label: "Boots" },
  { value: "slipon_clogs_sandals", label: "Slip-On, Clogs & Sandals" },
] as const;
export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  running: "Running",
  hiking_trail: "Hiking & Trail",
  casual_lifestyle: "Casual & Lifestyle",
  court_tennis: "Court & Tennis",
  basketball_hightop: "Basketball & High-Top",
  skate_street: "Skate & Street",
  boots: "Boots",
  slipon_clogs_sandals: "Slip-On, Clogs & Sandals",
};
export const ReviewTopicSchema = z.enum([
  "comfort",
  "sizing_fit",
  "quality",
  "design",
  "delivery",
]);
export const REVIEW_TOPICS = [
  { value: "comfort", label: "Comfort" },
  { value: "sizing_fit", label: "Sizing & Fit" },
  { value: "quality", label: "Quality" },
  { value: "design", label: "Design" },
  { value: "delivery", label: "Delivery" },
] as const;
export const REVIEW_TOPIC_LABELS: Record<ReviewTopic, string> = {
  comfort: "Comfort",
  sizing_fit: "Sizing & Fit",
  quality: "Quality",
  design: "Design",
  delivery: "Delivery",
};
export const CART_ITEM_NOTE_MAX_LENGTH = 300;
export const BrandOriginSchema = z.enum(["local", "imported"]);
export const OtpChannelSchema = z.literal("email");
export const PaymentMethodSchema = z.enum([
  "bank_transfer",
  "qris",
  "ewallet",
  "card",
]);
export const PAYMENT_METHODS = [
  {
    value: "bank_transfer",
    label: "Bank Transfer / Virtual Account",
    description: "Pay via BCA, BNI, BRI, Mandiri, or Permata Virtual Account.",
  },
  {
    value: "qris",
    label: "QRIS",
    description: "Scan one instant QR code from any supported banking or e-wallet app.",
  },
  {
    value: "ewallet",
    label: "E-Wallet",
    description: "Approve quickly with GoPay, OVO, or DANA.",
  },
  {
    value: "card",
    label: "Credit / Debit Card",
    description: "Pay securely with Visa, Mastercard, or JCB (tokenized).",
  },
] as const;
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: "Bank Transfer / Virtual Account",
  qris: "QRIS",
  ewallet: "E-Wallet",
  card: "Credit / Debit Card",
};
export const PAYMENT_METHOD_INSTRUCTIONS: Record<PaymentMethod, string[]> = {
  bank_transfer: [
    "Open your mobile banking app and choose Transfer to Virtual Account.",
    "Enter your order reference code and verify the exact integer IDR total.",
    "Complete payment within 30 minutes before the reserved stock expires.",
  ],
  qris: [
    "Open any QRIS-supported banking or e-wallet app on your phone.",
    "Scan or enter the order QRIS reference and verify Alpha Universal Sneakers.",
    "Confirm the exact integer IDR total within 30 minutes.",
  ],
  ewallet: [
    "Open your selected e-wallet app (GoPay, OVO, or DANA).",
    "Confirm the payment request matching your order reference and IDR total.",
    "Complete payment within 30 minutes before the reserved stock expires.",
  ],
  card: [
    "You will receive a tokenized payment link in your order details.",
    "No card numbers are stored on Alpha Universal Sneakers servers.",
    "Complete authorization within 30 minutes to keep your stock hold active.",
  ],
};
export const PaymentChannelSchema = z.enum([
  "gopay",
  "ovo",
  "dana",
  "va_bca",
  "va_bni",
  "va_bri",
  "va_mandiri",
  "va_permata",
  "qris",
  "alfamart",
  "indomaret",
  "card",
]);
export function derivePaymentMethodFromChannel(
  channel: PaymentChannel
): PaymentMethod | null {
  if (channel.startsWith("va_")) return "bank_transfer";
  if (channel === "qris") return "qris";
  if (channel === "gopay" || channel === "ovo" || channel === "dana") return "ewallet";
  if (channel === "card") return "card";
  return null;
}
export function defaultChannelForPaymentMethod(method: PaymentMethod): PaymentChannel {
  switch (method) {
    case "bank_transfer":
      return "va_bca";
    case "qris":
      return "qris";
    case "ewallet":
      return "gopay";
    case "card":
      return "card";
  }
}
export function isChannelValidForPaymentMethod(
  method: PaymentMethod,
  channel: PaymentChannel
): boolean {
  return derivePaymentMethodFromChannel(channel) === method;
}
export const StaffRoleSchema = /* @__PURE__ */ z.enum([
  "ordinary_admin",
  "admin_manager",
  "developer",
]);
export const ThemePreferenceSchema = z.enum(["light", "dark", "system"]);
export const OrderStatusSchema = z.enum([
  "pending_payment",
  "paid",
  "packing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
]);
export const DiscountTypeSchema = z.enum(["percentage", "fixed_idr"]);
export const PiiAccessScopeSchema = /* @__PURE__ */ z.enum(["single_customer", "full_directory"]);

export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["paid", "cancelled"],
  paid: ["packing", "cancelled"],
  packing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};

export const ORDER_STATUS_RANK: Record<OrderStatus, number> = {
  pending_payment: 0,
  paid: 1,
  packing: 2,
  shipped: 3,
  delivered: 4,
  refunded: 5,
  cancelled: 6,
};

export function formatOrderStatusLabel(status: string): string {
  switch (status) {
    case "pending_payment":
      return "Pending Payment";
    case "paid":
      return "Awaiting Packing";
    case "packing":
      return "Packing";
    case "shipped":
      return "Shipping";
    case "delivered":
    case "exchanged":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    case "refunded":
      return "Refunded";
    default:
      return status.replace(/_/g, " ");
  }
}

export function isBackwardOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_RANK[to] < ORDER_STATUS_RANK[from];
}

export function isValidForwardOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return !isBackwardOrderTransition(from, to) && VALID_ORDER_TRANSITIONS[from].includes(to);
}

export const NOTIFICATION_CATEGORIES = [
  "orders",
  "chats",
  "returns",
  "tickets",
  "coupons",
  "products",
  "flash_sales",
  "reports",
  "pii_vault",
] as const;

export const NotificationCategorySchema = /* @__PURE__ */ z.enum(NOTIFICATION_CATEGORIES);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  orders: "Orders",
  chats: "Chats",
  returns: "Returns",
  tickets: "Support Tickets",
  coupons: "Coupons",
  products: "Products",
  flash_sales: "Flash Sales",
  reports: "Reports",
  pii_vault: "PII Vault",
};

export const MarkNotificationReadSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("single"),
    notificationId: z.string().min(4).max(64),
  }),
  z.object({
    mode: z.literal("all"),
  }),
]);

// v1.13.0 Wave 1 (FR-add-C12): Customer Notification Center contracts
export const CUSTOMER_NOTIFICATION_CATEGORIES = [
  "orders_shipping",
  "returns_refunds",
  "support_chat",
  "account_security",
] as const;

export const CustomerNotificationCategorySchema = /* @__PURE__ */ z.enum(
  CUSTOMER_NOTIFICATION_CATEGORIES
);
export type CustomerNotificationCategory = z.infer<typeof CustomerNotificationCategorySchema>;

export const CUSTOMER_NOTIFICATION_CATEGORY_LABELS: Record<
  CustomerNotificationCategory,
  string
> = {
  orders_shipping: "Orders & Shipping",
  returns_refunds: "Returns & Refunds",
  support_chat: "Support & Chat",
  account_security: "Account & Security",
};

const SAFE_CUSTOMER_DEEP_LINK_PREFIXES = [
  "/account",
  "/orders",
  "/chat",
  "/settings",
  "/wishlist",
  "/catalog",
  "/search",
  "/support",
  "/help",
  "/promo",
  "/local/",
  "/imported/",
  "/cart",
  "/checkout",
] as const;

/** Strict relative same-origin allowlist preventing open redirects and cross-app admin paths. */
export function isSafeInternalDeepLink(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return false;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return false;
  }
  if (/[\r\n\t\0\\]/.test(trimmed)) return false;
  const pathname = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (pathname === "/") return true;
  return SAFE_CUSTOMER_DEEP_LINK_PREFIXES.some(
    (prefix) =>
      pathname === prefix ||
      (prefix.endsWith("/") ? pathname.startsWith(prefix) : pathname.startsWith(`${prefix}/`))
  );
}

export function sanitizeInternalDeepLink(raw: string | null | undefined): string | null {
  if (!isSafeInternalDeepLink(raw)) return null;
  return raw!.trim();
}

export function formatUnreadBadgeCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const normalized = Math.floor(count);
  if (normalized <= 0) return null;
  return normalized > 99 ? "99+" : String(normalized);
}

const BooleanQuerySchema = z.preprocess((val) => {
  if (val === undefined || val === null || val === "") return undefined;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const low = val.trim().toLowerCase();
    if (low === "true" || low === "1") return true;
    if (low === "false" || low === "0") return false;
  }
  return val;
}, z.boolean().optional());

const IntPageSchema = z.preprocess((val) => {
  if (val === undefined || val === null || val === "") return 1;
  if (typeof val === "number") return val;
  if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
    return Number(val.trim());
  }
  return val;
}, z.number().int().min(1).default(1));

const ClampedLimitSchema = z.preprocess((val) => {
  if (val === undefined || val === null || val === "") return 20;
  if (typeof val === "number" && Number.isInteger(val)) {
    return Math.min(50, Math.max(1, val));
  }
  if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    return Math.min(50, Math.max(1, n));
  }
  return val;
}, z.number().int().min(1).max(50).default(20));

function parseRawCategoryInput(raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === "") return [];
  const parts = Array.isArray(raw)
    ? raw.flatMap((v) => (typeof v === "string" ? v.split(",") : [v]))
    : typeof raw === "string"
      ? raw.split(",")
      : [raw];
  const cleaned = parts
    .map((p) => (typeof p === "string" ? p.trim() : p))
    .filter((p) => p !== "" && p !== "all");
  return Array.from(new Set(cleaned));
}

export const CustomerNotificationListQuerySchema = z
  .object({
    category: z.preprocess(
      parseRawCategoryInput,
      z.array(CustomerNotificationCategorySchema).default([])
    ),
    page: IntPageSchema,
    limit: ClampedLimitSchema,
    unreadOnly: BooleanQuerySchema,
  })
  .transform(({ category, page, limit, unreadOnly }) => ({
    categories: category,
    page,
    limit,
    unreadOnly: unreadOnly ?? false,
  }));

export const CustomerNotificationReadPatchSchema = z.object({
  isRead: z.boolean().default(true),
});

export const CustomerNotificationReadAllSchema = z
  .object({
    category: CustomerNotificationCategorySchema.optional(),
  })
  .optional();

export type Gender = z.infer<typeof GenderSchema>;
export type ActivityCategory = z.infer<typeof ActivityCategorySchema>;
export type ReviewTopic = z.infer<typeof ReviewTopicSchema>;
export type BrandOrigin = z.infer<typeof BrandOriginSchema>;
export type OtpChannel = z.infer<typeof OtpChannelSchema>;
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
export type PaymentChannel = z.infer<typeof PaymentChannelSchema>;
export type StaffRole = z.infer<typeof StaffRoleSchema>;
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type DiscountType = z.infer<typeof DiscountTypeSchema>;
export type PiiAccessScope = z.infer<typeof PiiAccessScopeSchema>;

// v1.8.0 Wave 2 (5A+): Ticket-Driven Returns & Size Product Exchange lifecycle
// 'on_going' -> 'reviewing'; Size Exchanges terminate at 'delivered' (removing 'exchanged').
export const RETURN_LIFECYCLE_STATUSES = [
  "pending_review",
  "reviewing",
  "done_review",
  "packing",
  "shipping",
  "refunded",
  "delivered",
  "rejected",
] as const;

export const ReturnLifecycleStatusSchema = /* @__PURE__ */ z.enum(RETURN_LIFECYCLE_STATUSES);
export type ReturnLifecycleStatus = z.infer<typeof ReturnLifecycleStatusSchema>;

export const RETURN_STATUS_LABELS: Record<string, string> = {
  requested: "Pending Review",
  pending_review: "Pending Review",
  on_going: "Reviewing",
  reviewing: "Reviewing",
  approved: "Done Review",
  done_review: "Done Review",
  packing: "Packing",
  return_shipped: "Shipping",
  return_received: "Reviewing",
  replacement_shipped: "Shipping",
  in_transit: "Shipping",
  shipping: "Shipping",
  completed: "Refunded",
  refunded: "Refunded",
  exchanged: "Delivered",
  delivered: "Delivered",
  rejected: "Rejected",
};

export function formatReturnStatusLabel(status: string): string {
  return RETURN_STATUS_LABELS[status] ?? status.replace(/_/g, " ");
}

export function normalizeReturnStatus(status: string): ReturnLifecycleStatus {
  switch (status) {
    case "requested":
    case "pending_review":
      return "pending_review";
    case "on_going":
    case "reviewing":
    case "return_received":
      return "reviewing";
    case "approved":
    case "done_review":
      return "done_review";
    case "packing":
      return "packing";
    case "in_transit":
    case "return_shipped":
    case "replacement_shipped":
    case "shipping":
      return "shipping";
    case "exchanged":
    case "delivered":
      return "delivered";
    case "rejected":
      return "rejected";
    case "completed":
    case "refunded":
    default:
      return status === "refunded" || status === "completed" ? "refunded" : "pending_review";
  }
}

export function isValidForwardReturnTransition(
  fromRaw: string,
  to: ReturnLifecycleStatus,
  requestType: "refund" | "size_exchange"
): boolean {
  const from = normalizeReturnStatus(fromRaw);
  if (from === "refunded" || from === "delivered" || from === "rejected") return false;
  switch (from) {
    case "pending_review":
      return to === "reviewing" || to === "rejected";
    case "reviewing":
      return to === "done_review" || to === "rejected";
    case "done_review":
      return to === "packing";
    case "packing":
      return to === "shipping";
    case "shipping":
      return requestType === "size_exchange" ? to === "delivered" : to === "refunded";
    default:
      return false;
  }
}

export type TicketSourceType = "return" | "size_exchange" | null;

export function formatTicketSourceBadge(source: TicketSourceType | undefined): string | null {
  if (source === "size_exchange") return "Via Ticket · Size Exchange";
  if (source === "return") return "Via Ticket · Return";
  return null;
}

export const ACTIVE_RETURN_REVIEW_STATUSES = [
  "requested",
  "approved",
  "return_shipped",
  "return_received",
  "replacement_shipped",
  "pending_review",
  "on_going",
  "reviewing",
  "done_review",
  "packing",
  "shipping",
] as const;

export const REFUND_APPROVED_RETURN_STATUSES = [
  "approved",
  "done_review",
  "packing",
  "return_shipped",
  "replacement_shipped",
  "shipping",
  "completed",
  "refunded",
] as const;

export const RETURN_EVIDENCE_CHECKLIST_ITEMS = [
  { id: "box_intact", label: "Original shoebox intact & undamaged" },
  { id: "tags_attached", label: "Original tags & authenticity seal attached" },
  { id: "unworn_condition", label: "Shoes unworn with clean outsole" },
  { id: "photos_verified", label: "Evidence photos match claimed issue" },
  { id: "sku_size_matched", label: "SKU & EU size verified against order" },
] as const;

export const ESCALATABLE_TICKET_CATEGORIES = [
  "product_quality",
  "product_defect",
  "size_exchange",
  "sizing",
  "returns_exchanges",
] as const;

export function isTicketCategoryEscalatable(category: string): boolean {
  return (ESCALATABLE_TICKET_CATEGORIES as readonly string[]).includes(category.toLowerCase());
}

export const TICKET_PRIORITIES = ["none", "low", "normal", "high", "urgent"] as const;
export const TicketPrioritySchema = /* @__PURE__ */ z.enum(TICKET_PRIORITIES);
export type TicketPriority = z.infer<typeof TicketPrioritySchema>;

export const TICKET_PRIORITY_LABELS: Record<TicketPriority, string> = {
  none: "None",
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const TicketStatusSchema = /* @__PURE__ */ z.enum([
  "open",
  "in_progress",
  "resolved",
  "closed",
]);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const TicketSortSchema = /* @__PURE__ */ z.enum(["newest", "oldest"]);
export type TicketSort = z.infer<typeof TicketSortSchema>;

export const OpsTicketListQuerySchema = /* @__PURE__ */ z.object({
  status: /* @__PURE__ */ z.enum(["all", "open", "in_progress", "resolved", "closed"]).default("all"),
  priority: /* @__PURE__ */ z.enum(["all", "none", "low", "normal", "high", "urgent"]).default("all"),
  assigneeStaffId: /* @__PURE__ */ z.string().trim().max(64).optional(),
  category: /* @__PURE__ */ z.string().trim().max(64).optional(),
  sort: TicketSortSchema.default("newest"),
  q: /* @__PURE__ */ z.string().trim().max(80).optional(),
});


