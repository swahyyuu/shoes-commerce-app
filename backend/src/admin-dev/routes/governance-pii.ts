import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { StaffPasswordSchema } from "@aus/shared/contracts/auth";
import { StaffRoleSchema, type StaffRole } from "@aus/shared/contracts/common";
import { FeeConfigSchema } from "@aus/shared/contracts/checkout";
import {
  PiiBreakGlassGrantSchema,
  PiiBreakGlassRequestSchema,
} from "@aus/shared/contracts/governance";
import { formatDateWib } from "@aus/shared/utils/format";
import { ALPHA_NAME_REGEX } from "@aus/shared/utils/inputGuards";
import {
  AppError,
  decryptPii,
  escapeLike,
  generateNonSequentialId,
  hashSecret,
  multiQueryEnumSchema,
  parseOrThrow,
  sha256Hex,
  summarizeIp,
  type AppEnv,
  type INotificationDeliveryAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import {
  consumeStaffVerificationCode,
  issueStaffVerificationCode,
} from "../staff-otp.js";
import type { StaffAccountRow, StaffAuthRealm } from "../auth-realm.js";
import { buildCsv, type CsvCellValue } from "../csv.js";
import { buildPrintableHtmlReport } from "../report-export.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";
import { verifyAndConsumeStaffTotp } from "./auth.js";

const ExportFormatSchema = z.enum(["csv", "html", "pdf"]).default("csv");

const ChatSettingsSchema = z.object({
  autoCloseInactiveDays: z.number().int().min(1).max(365),
  defaultAssignmentMode: z.enum(["manual", "round_robin"]),
  requireProductContext: z.boolean(),
  greetingMessage: z.string().trim().min(1).max(300),
});

const TicketSettingsSchema = z.object({
  defaultPriority: z.enum(["low", "normal", "high", "urgent"]),
  slaFirstResponseMinutes: z.number().int().min(5).max(1440),
  slaResolutionHours: z.number().int().min(1).max(720),
  allowCustomerAttachments: z.boolean(),
});

const ReturnPolicySchema = z.object({
  windowDays: z.number().int().min(1).max(90),
  eligibleConditions: z.array(z.string().trim().min(2).max(80)).min(1).max(12),
  allowSizeExchange: z.boolean(),
  allowRefund: z.boolean(),
  restockingFeeIdr: z.number().int().min(0).max(500_000),
});

const CouponSettingsSchema = z.object({
  allowStacking: z.literal(false).default(false),
  defaultPerUserLimit: z.number().int().min(1).max(20),
  expiringSoonDays: z.number().int().min(1).max(180),
  defaultMinOrderIdr: z.number().int().min(0).max(50_000_000),
});

const PromoRulesSchema = z.object({
  maxDiscountPercent: z.number().int().min(1).max(80),
  maxConcurrentActive: z.number().int().min(1).max(20),
  requireBannerPreview: z.boolean(),
  allowCouponOverlap: z.boolean(),
});

const ShippingRulesSchema = z.object({
  defaultRegion: z.enum(["nationwide", "java_bali", "jabodetabek"]),
  autoAwbEnabled: z.boolean(),
  freeShippingThresholdIdr: z.number().int().min(0).max(100_000_000),
  insuranceRequiredAboveIdr: z.number().int().min(0).max(100_000_000),
});

const DefaultShoeBoxSchema = z.object({
  lengthCm: z.number().int().min(1).max(200),
  widthCm: z.number().int().min(1).max(200),
  heightCm: z.number().int().min(1).max(200),
  weightGrams: z.number().int().min(1).max(50_000),
});

const BreakGlassRequestCreateSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  durationMinutes: z.coerce.number().int().min(5).max(60),
  scope: z.enum(["single_customer", "full_directory"]).default("full_directory"),
  targetCustomerId: z.string().min(8).max(64).optional(),
});

const BreakGlassApproveSchema = z.object({
  reviewNote: z.string().trim().max(300).optional(),
  scope: z.enum(["single_customer", "full_directory"]).optional(),
  targetCustomerId: z.string().min(8).max(64).nullable().optional(),
  totpCode: z.string().regex(/^\d{6}$/).optional(),
});

const BreakGlassDenySchema = z.object({
  reviewNote: z.string().trim().min(3).max(300),
});

async function renderSimplePdfBuffer(
  title: string,
  subtitle: string,
  headers: string[],
  rows: CsvCellValue[][]
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, layout: "landscape" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(15).font("Helvetica-Bold").text(title);
    doc.fontSize(9).font("Helvetica").text(`${subtitle} | Generated ${formatDateWib(new Date(), true)}`);
    doc.moveDown(0.75);

    doc.fontSize(8).font("Helvetica-Bold").text(headers.join(" | "));
    doc.moveDown(0.3);
    doc.font("Helvetica");
    const limit = Math.min(rows.length, 300);
    for (let i = 0; i < limit; i++) {
      const line = rows[i]!.map((c) => (c === null || c === undefined ? "" : String(c))).join(" | ");
      doc.text(line.slice(0, 260));
      if (doc.y > 540) doc.addPage();
    }
    if (rows.length > limit) {
      doc.moveDown(0.4).text(`Showing first ${limit} of ${rows.length} entries. Use CSV for full export.`);
    }
    doc.end();
  });
}

const StaffAccessRulesSchema = z.object({
  requireTotpForNewStaff: z.boolean(),
  inviteExpiryHours: z.number().int().min(1).max(168),
  idleTimeoutMinutes: z.number().int().min(5).max(120),
  allowManagerSuspendOrdinary: z.boolean(),
  allowManagerResetTotp: z.boolean(),
});

const AdminAccessPoliciesSchema = z.object({
  developerIdleTimeoutMinutes: z.number().int().min(5).max(60),
  requireTypedConfirmForRoleChange: z.boolean(),
  blockSelfSuspension: z.boolean(),
  blockSelfRoleStrip: z.boolean(),
  sessionRevokeOnTotpReset: z.boolean(),
});

const VaultPoliciesSchema = z.object({
  dormancyThresholdDays: z.number().int().min(7).max(365),
  breakGlassTtlMinutes: z.number().int().min(5).max(240),
  maxBreakGlassDurationMinutes: z.number().int().min(15).max(240),
  requireTripleConfirm: z.boolean(),
  exportIncludesRawPii: z.literal(false),
  httpMutationPolicy: z.literal("405 Method Not Allowed"),
});

const DEFAULT_STAFF_ACCESS_RULES = {
  requireTotpForNewStaff: false,
  inviteExpiryHours: 24,
  idleTimeoutMinutes: 30,
  allowManagerSuspendOrdinary: true,
  allowManagerResetTotp: true,
};

const DEFAULT_ADMIN_ACCESS_POLICIES = {
  developerIdleTimeoutMinutes: 15,
  requireTypedConfirmForRoleChange: true,
  blockSelfSuspension: true,
  blockSelfRoleStrip: true,
  sessionRevokeOnTotpReset: true,
};

const DEFAULT_TAX_RULES_REFERENCE = {
  statutoryPpnPercent: 11,
  referenceLaw: "UU HPP (Indonesia VAT)",
  exclusiveFormula: "tax = round(taxableBase * rate / 100)",
  inclusiveFormula: "tax = round(taxableBase - taxableBase / (1 + rate / 100))",
  appliesTo: "New checkouts only; historical orders keep snapshotted amounts.",
};

const DEFAULT_VAULT_POLICIES = {
  dormancyThresholdDays: 30,
  breakGlassTtlMinutes: 15,
  maxBreakGlassDurationMinutes: 240,
  requireTripleConfirm: true,
  exportIncludesRawPii: false as const,
  httpMutationPolicy: "405 Method Not Allowed" as const,
};

const PiiSelfBreakGlassSchema = z.object({
  selfSession: z.literal(true),
  scope: z.enum(["single_customer", "full_directory"]).default("full_directory"),
  targetCustomerId: z.string().min(8).max(64).optional(),
  durationMinutes: z.number().int().min(5).max(240).default(15),
  reason: z.string().trim().min(5).max(300).default("Developer read-only audit review"),
  totpCode: z.string().regex(/^\d{6}$/),
});

export interface GovernancePiiDeps {
  env: AppEnv;
  pool: Pool;
  redis: Redis;
  realm: StaffAuthRealm;
  notifications: INotificationDeliveryAdapter;
}

const StaffListQuerySchema = z.object({
  role: multiQueryEnumSchema(StaffRoleSchema),
  status: multiQueryEnumSchema(z.enum(["pending_verification", "active", "suspended"])),
  presenceStatus: multiQueryEnumSchema(z.enum(["online", "idle", "offline"])),
  totpEnabled: multiQueryEnumSchema(z.enum(["enabled", "pending"])),
  q: z.string().trim().max(80).optional(),
});

const StaffVerificationCodeRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  fullName: z
    .string()
    .trim()
    .max(80)
    .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods")
    .optional(),
});

const StaffUsernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters")
  .max(32, "Username must be at most 32 characters")
  .regex(/^[a-z0-9._-]+$/i, "Username may only contain letters, numbers, dot, underscore, or hyphen");

const CreateStaffSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods"),
  username: StaffUsernameSchema.optional(),
  email: z.string().trim().toLowerCase().email(),
  role: StaffRoleSchema.optional(),
  password: StaffPasswordSchema.optional(),
  verificationCode: z.string().regex(/^\d{6}$/).optional(),
});

const PiiCustomerSearchQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["all", "active", "dormant", "suspended"]).default("all"),
  orderActivity: z.enum(["all", "with_orders", "no_orders"]).default("all"),
  sort: z.enum(["name", "newest", "last_active", "orders"]).default("name"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const UpdateStaffSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(ALPHA_NAME_REGEX, "Full name may only contain letters, spaces, apostrophes, hyphens, and periods")
      .optional(),
    role: StaffRoleSchema.optional(),
    status: z.enum(["active", "suspended"]).optional(),
    resetTotp: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.fullName !== undefined ||
      d.role !== undefined ||
      d.status !== undefined ||
      d.resetTotp !== undefined,
    { message: "At least one field to update is required" }
  );

const AuditListQuerySchema = z.object({
  eventType: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  targetType: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  actorId: z.string().trim().max(64).optional(),
  actorRole: multiQueryEnumSchema(
    z.enum(["ordinary_admin", "admin_manager", "developer", "system"])
  ),
  auditScope: multiQueryEnumSchema(
    z.enum([
      "orders",
      "order",
      "products",
      "product",
      "flash_sales",
      "flash_sale",
      "coupons",
      "coupon",
      "support_tickets",
      "support_ticket",
      "tickets",
      "ticket",
      "returns",
      "return",
      "couriers",
      "courier",
      "chats",
      "chat",
      "staffs_admins_history",
      "accounts",
      "staff_history",
      "admins_history",
      "pii_vault",
      "governance",
      "tax_fee",
    ])
  ),
  category: z.enum(["all", "admin_accounts"]).default("all"),
  q: z.string().trim().max(80).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).default(1),
});

const PiiVaultListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: multiQueryEnumSchema(z.enum(["active", "dormant", "suspended", "anonymized"])),
  verification: multiQueryEnumSchema(
    z.enum(["email_verified", "email_unverified", "phone_verified", "phone_unverified"])
  ),
  province: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  orderActivity: multiQueryEnumSchema(z.enum(["with_orders", "no_orders"])),
  targetCustomerId: multiQueryEnumSchema(z.string().trim().min(1).max(64)),
});

const PiiVaultAuditQuerySchema = z.object({
  category: multiQueryEnumSchema(
    z.enum(["access_opened", "policy_changes", "record_views", "blocked_405"])
  ),
  eventType: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  actorRole: multiQueryEnumSchema(
    z.enum(["ordinary_admin", "admin_manager", "developer", "system"])
  ),
  outcome: multiQueryEnumSchema(z.enum(["allowed", "blocked", "denied"])),
  targetId: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

const AUDIT_SCOPE_SQL: Record<string, string> = {
  orders: "a.target_type IN ('order','return_exchange') AND a.event_type <> 'ORDER_PII_VIEWED'",
  order: "a.target_type IN ('order','return_exchange') AND a.event_type <> 'ORDER_PII_VIEWED'",
  products: "(a.target_type IN ('product','variant','csv_import','product_csv_import','product_csv','product_image','catalog_attribute') OR a.event_type LIKE 'PRODUCT_%' OR a.event_type LIKE 'CSV_IMPORT_%' OR a.event_type LIKE 'CATALOG_ATTRIBUTE_%')",
  product: "(a.target_type IN ('product','variant','csv_import','product_csv_import','product_csv','product_image','catalog_attribute') OR a.event_type LIKE 'PRODUCT_%' OR a.event_type LIKE 'CSV_IMPORT_%' OR a.event_type LIKE 'CATALOG_ATTRIBUTE_%')",
  flash_sales: "(a.target_type IN ('flash_sale','flash_sale_banner') OR a.event_type LIKE 'PROMO_%' OR a.event_type LIKE 'FLASH_SALE_%')",
  flash_sale: "(a.target_type IN ('flash_sale','flash_sale_banner') OR a.event_type LIKE 'PROMO_%' OR a.event_type LIKE 'FLASH_SALE_%')",
  coupons: "(a.target_type IN ('coupon','coupon_report') OR a.event_type LIKE 'COUPON_%')",
  coupon: "(a.target_type IN ('coupon','coupon_report') OR a.event_type LIKE 'COUPON_%')",
  support_tickets: "(a.target_type IN ('support_ticket','support_tickets_export') OR a.event_type LIKE 'SUPPORT_TICKET_%' OR a.event_type LIKE 'TICKET_%')",
  support_ticket: "(a.target_type IN ('support_ticket','support_tickets_export') OR a.event_type LIKE 'SUPPORT_TICKET_%' OR a.event_type LIKE 'TICKET_%')",
  tickets: "(a.target_type IN ('support_ticket','support_tickets_export') OR a.event_type LIKE 'SUPPORT_TICKET_%' OR a.event_type LIKE 'TICKET_%')",
  ticket: "(a.target_type IN ('support_ticket','support_tickets_export') OR a.event_type LIKE 'SUPPORT_TICKET_%' OR a.event_type LIKE 'TICKET_%')",
  returns: "(a.target_type IN ('return_exchange','return_exchange_csv') OR a.event_type LIKE 'RETURN_%' OR a.event_type IN ('ORDER_RETURN_UPDATED','ORDER_RETURN_ESCALATED'))",
  return: "(a.target_type IN ('return_exchange','return_exchange_csv') OR a.event_type LIKE 'RETURN_%' OR a.event_type IN ('ORDER_RETURN_UPDATED','ORDER_RETURN_ESCALATED'))",
  couriers: "(a.target_type IN ('courier','courier_service_tiers') OR a.event_type LIKE 'COURIER_%' OR a.event_type = 'SHIPPING_RULES_UPDATED')",
  courier: "(a.target_type IN ('courier','courier_service_tiers') OR a.event_type LIKE 'COURIER_%' OR a.event_type = 'SHIPPING_RULES_UPDATED')",
  chats: "(a.target_type IN ('chat','chat_thread') OR a.event_type LIKE 'CHAT_%')",
  chat: "(a.target_type IN ('chat','chat_thread') OR a.event_type LIKE 'CHAT_%')",
  staffs_admins_history: "a.target_type = 'staff_account'",
  accounts: "a.target_type = 'staff_account'",
  staff_history: "a.target_type = 'staff_account'",
  admins_history: "a.target_type = 'staff_account'",
  pii_vault: "(a.target_type IN ('customer_pii','pii_grant') OR (a.target_type = 'platform_settings' AND a.target_id = 'vault_policies') OR a.event_type LIKE 'PII_%')",
  tax_fee: "(a.target_type = 'fee_config' OR a.event_type LIKE 'FEE_%')",
  governance: "(a.target_type IN ('fee_config','platform_settings','customer_pii','pii_grant','audit_export') OR a.event_type LIKE 'PII_%' OR a.event_type LIKE 'FEE_%')",
  full: "TRUE",
};

type CanonicalAuditScope =
  | "order"
  | "product"
  | "flash_sale"
  | "coupon"
  | "support_ticket"
  | "return"
  | "courier"
  | "chat"
  | "staff_history"
  | "admins_history"
  | "pii_vault"
  | "tax_fee"
  | "full";

function normalizeAuditScope(raw: string): CanonicalAuditScope | null {
  const s = raw.toLowerCase();
  if (s === "order" || s === "orders") return "order";
  if (s === "product" || s === "products") return "product";
  if (s === "flash_sale" || s === "flash_sales" || s === "flash-sales" || s === "flash-sale") return "flash_sale";
  if (s === "coupon" || s === "coupons") return "coupon";
  if (s === "support_ticket" || s === "support_tickets" || s === "tickets" || s === "ticket" || s === "support-tickets") return "support_ticket";
  if (s === "return" || s === "returns") return "return";
  if (s === "courier" || s === "couriers") return "courier";
  if (s === "chat" || s === "chats") return "chat";
  if (s === "staff_history" || s === "staff-history") return "staff_history";
  if (s === "admins_history" || s === "admins-history") return "admins_history";
  if (s === "pii_vault" || s === "pii-vault" || s === "pii") return "pii_vault";
  if (s === "tax_fee" || s === "tax-fee" || s === "fees") return "tax_fee";
  if (s === "full" || s === "all") return "full";
  return null;
}

const AUDIT_SCOPE_META: Record<
  CanonicalAuditScope,
  {
    sql: string;
    baseFilename: string;
    title: string;
    subtitle: string;
    eventType: string;
    prefix: string;
    linkPath: string;
  }
> = {
  order: {
    sql: AUDIT_SCOPE_SQL.orders!,
    baseFilename: "aus-order-audit",
    title: "Alpha Operations — Order Audit Log",
    subtitle: "Filtered order & return lifecycle audit trail (secrets & raw PII excluded)",
    eventType: "ORDER_AUDIT_EXPORTED",
    prefix: "ord_exp",
    linkPath: "/admin/audit/orders",
  },
  product: {
    sql: AUDIT_SCOPE_SQL.products!,
    baseFilename: "aus-product-audit",
    title: "Alpha Operations — Product Audit Log",
    subtitle: "Filtered catalog, variant & import audit trail (secrets & raw PII excluded)",
    eventType: "PRODUCT_AUDIT_EXPORTED",
    prefix: "prd_exp",
    linkPath: "/admin/audit/products",
  },
  flash_sale: {
    sql: AUDIT_SCOPE_SQL.flash_sales!,
    baseFilename: "aus-flash-sale-audit",
    title: "Alpha Operations — Flash Sale Audit Log",
    subtitle: "Filtered flash sale, banner & schedule audit trail (secrets & raw PII excluded)",
    eventType: "FLASH_SALE_AUDIT_EXPORTED",
    prefix: "fls_exp",
    linkPath: "/dev/audit/flash-sales",
  },
  coupon: {
    sql: AUDIT_SCOPE_SQL.coupons!,
    baseFilename: "aus-coupon-audit",
    title: "Alpha Operations — Coupon Audit Log",
    subtitle: "Filtered coupon lifecycle & settings audit trail (secrets & raw PII excluded)",
    eventType: "COUPON_AUDIT_EXPORTED",
    prefix: "cpn_exp",
    linkPath: "/dev/audit/coupons",
  },
  support_ticket: {
    sql: AUDIT_SCOPE_SQL.support_tickets!,
    baseFilename: "aus-ticket-audit",
    title: "Alpha Operations — Support Ticket Audit Log",
    subtitle: "Filtered support ticket claims, priority, notes & status audit trail (secrets & raw PII excluded)",
    eventType: "SUPPORT_TICKET_AUDIT_EXPORTED",
    prefix: "tkt_exp",
    linkPath: "/dev/audit/tickets",
  },
  return: {
    sql: AUDIT_SCOPE_SQL.returns!,
    baseFilename: "aus-return-audit",
    title: "Alpha Operations — Return Audit Log",
    subtitle: "Filtered return, exchange & escalation audit trail (secrets & raw PII excluded)",
    eventType: "RETURN_AUDIT_EXPORTED",
    prefix: "rtn_exp",
    linkPath: "/dev/audit/returns",
  },
  courier: {
    sql: AUDIT_SCOPE_SQL.couriers!,
    baseFilename: "aus-courier-audit",
    title: "Alpha Operations — Courier Audit Log",
    subtitle: "Filtered courier rate, tier & shipping rule audit trail (secrets & raw PII excluded)",
    eventType: "COURIER_AUDIT_EXPORTED",
    prefix: "cur_exp",
    linkPath: "/dev/audit/couriers",
  },
  chat: {
    sql: AUDIT_SCOPE_SQL.chats!,
    baseFilename: "aus-chat-audit",
    title: "Alpha Operations — Chat Audit Log",
    subtitle: "Full customer chat history: claims, focus locks, blocks, replies & status changes",
    eventType: "CHAT_AUDIT_EXPORTED",
    prefix: "cht_exp",
    linkPath: "/admin/audit/chats",
  },
  staff_history: {
    sql: AUDIT_SCOPE_SQL.staff_history!,
    baseFilename: "aus-staff-audit",
    title: "Alpha Operations — Staff Account Change History",
    subtitle: "Internal staff account creation, role updates, suspensions & TOTP resets",
    eventType: "STAFF_AUDIT_EXPORTED",
    prefix: "stf_exp",
    linkPath: "/admin/staff",
  },
  admins_history: {
    sql: AUDIT_SCOPE_SQL.admins_history!,
    baseFilename: "aus-admin-audit",
    title: "Alpha Operations — Admins Account Change History",
    subtitle: "Privileged staff lifecycle, role tier changes, suspensions & TOTP resets",
    eventType: "ADMIN_AUDIT_EXPORTED",
    prefix: "adm_exp",
    linkPath: "/dev/admins",
  },
  pii_vault: {
    sql: AUDIT_SCOPE_SQL.pii_vault!,
    baseFilename: "aus-pii-vault-audit",
    title: "Alpha Operations — PII Vault Audit Log",
    subtitle: "PII break-glass, policy & blocked mutation audit metadata (zero raw PII)",
    eventType: "PII_AUDIT_EXPORTED",
    prefix: "pii_exp",
    linkPath: "/dev/customers",
  },
  tax_fee: {
    sql: AUDIT_SCOPE_SQL.tax_fee!,
    baseFilename: "aus-tax-fee-audit",
    title: "Alpha Operations — Tax & Fees Audit Log",
    subtitle: "Developer tax (PPN) & service charge audit trail",
    eventType: "FEE_AUDIT_EXPORTED",
    prefix: "fee_exp",
    linkPath: "/dev/fees",
  },
  full: {
    sql: "TRUE",
    baseFilename: "aus-full-audit",
    title: "Alpha Operations — Full Immutable Audit Trail",
    subtitle: "Developer-only filtered audit trail (secrets, hashes, tokens & raw PII excluded)",
    eventType: "FULL_AUDIT_EXPORTED",
    prefix: "ful_exp",
    linkPath: "/dev/audit",
  },
};

const SENSITIVE_AUDIT_KEY_RE =
  /(password|passcode|hash|secret|token|cookie|session|totp|recovery|otp|private_key|authorization|bearer|api_key|credential|signature|email|phone|street|address)/i;

function maskEmailSimple(email: string | null | undefined): string {
  if (!email) return "";
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  const prefix = (local ?? "").slice(0, 2);
  return `${prefix}***@${domain}`;
}

function redactAuditString(v: string): string {
  return v
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/(?:\+62|62|0)8\d{7,11}/g, "[REDACTED_PHONE]")
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]");
}

function redactAuditPayload(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (depth > 8) return "[TRUNCATED]";
  if (typeof val === "string") return redactAuditString(val);
  if (typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((item) => redactAuditPayload(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = SENSITIVE_AUDIT_KEY_RE.test(k) ? "[REDACTED]" : redactAuditPayload(v, depth + 1);
  }
  return out;
}

function deriveAuditOutcome(eventType: string, afterJson: unknown): "success" | "blocked" | "failure" {
  const upper = eventType.toUpperCase();
  if (upper.includes("BLOCKED") || upper.includes("DENIED") || upper.includes("FORBIDDEN")) {
    return "blocked";
  }
  if (upper.includes("FAILED") || upper.includes("ERROR")) {
    return "failure";
  }
  if (afterJson && typeof afterJson === "object") {
    const rec = afterJson as Record<string, unknown>;
    const outcomeStr = String(rec.outcome ?? "").toLowerCase();
    if (outcomeStr.includes("405") || outcomeStr.includes("403") || outcomeStr.includes("denied") || outcomeStr.includes("blocked")) {
      return "blocked";
    }
  }
  return "success";
}

function buildRelatedRoute(targetType: string, targetId: string, scope: string): string | null {
  if (!targetId || targetId.includes("*")) return null;
  if (targetType === "order") return `/admin/orders?q=${encodeURIComponent(targetId)}`;
  if (targetType === "return_exchange") return `/admin/returns?q=${encodeURIComponent(targetId)}`;
  if (targetType === "product" || targetType === "variant") return `/admin/products?q=${encodeURIComponent(targetId)}`;
  if (targetType === "flash_sale") return `/admin/flash-sales/${encodeURIComponent(targetId)}`;
  if (targetType === "coupon") return `/admin/coupons?q=${encodeURIComponent(targetId)}`;
  if (targetType === "support_ticket") return `/admin/tickets/${encodeURIComponent(targetId)}`;
  if (targetType === "courier") return `/admin/couriers?q=${encodeURIComponent(targetId)}`;
  if (targetType === "chat" || targetType === "chat_thread") return "/admin/chats/general";
  if (targetType === "staff_account") return scope === "admins_history" ? "/dev/admins" : "/admin/staff";
  if (targetType === "fee_config") return "/dev/fees";
  if (targetType === "customer_pii" || targetType === "pii_grant") return "/dev/customers";
  return null;
}

const FeeUpdateBodySchema = FeeConfigSchema.extend({
  changeReason: z.string().trim().min(5).max(300),
});

const PiiRevokeBodySchema = z.object({
  action: z.literal("revoke"),
  grantId: z.string().min(8).max(64),
});

interface AuditLogRow {
  id: string;
  occurred_at: Date;
  actor_id: string;
  actor_role: string;
  actor_name?: string | null;
  event_type: string;
  target_type: string;
  target_id: string;
  before_json: unknown;
  after_json: unknown;
  ip_summary: string;
  reason: string | null;
}

interface FeeConfigRow {
  id: string;
  tax_enabled: boolean;
  tax_rate_percent: string;
  tax_mode: "exclusive" | "inclusive";
  service_charge_enabled: boolean;
  service_charge_type: "flat_idr" | "percentage";
  service_charge_value: number;
  service_charge_label: string;
  service_charge_taxable: boolean;
  updated_by_staff_id: string | null;
  updated_at: Date;
}

interface PiiGrantRow {
  id: string;
  requested_by_manager_id: string;
  approved_by_developer_id: string | null;
  scope: "single_customer" | "full_directory";
  target_customer_id: string | null;
  reason: string;
  status: "pending" | "active" | "revoked" | "expired" | "rejected";
  granted_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

interface CustomerVaultRow {
  id: string;
  full_name: string;
  email_enc: string;
  email_masked: string;
  phone_enc: string | null;
  phone_masked: string | null;
  email_verified: boolean;
  phone_verified: boolean;
  terms_version: string;
  terms_accepted_at: Date;
  theme_preference: string;
  status: string;
  last_active_at: Date;
  created_at: Date;
}

function formatSafeStaff(row: Pick<
  StaffAccountRow,
  | "id"
  | "full_name"
  | "username"
  | "email"
  | "role"
  | "status"
  | "email_verified"
  | "totp_enabled"
  | "presence_status"
  | "last_seen_at"
  | "created_at"
  | "updated_at"
>) {
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username ?? row.email.split("@")[0] ?? "",
    email: row.email,
    role: row.role,
    status: row.status,
    emailVerified: row.email_verified,
    totpEnabled: row.totp_enabled,
    presenceStatus: row.presence_status,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    lastSeenWib: row.last_seen_at ? formatDateWib(row.last_seen_at, true) : "Never",
    createdAt: new Date(row.created_at).toISOString(),
    createdAtWib: formatDateWib(row.created_at, true),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function formatAuditEntry(r: AuditLogRow) {
  return {
    id: r.id,
    occurredAt: new Date(r.occurred_at).toISOString(),
    occurredAtWib: formatDateWib(r.occurred_at, true),
    actorId: r.actor_id,
    actorName: r.actor_name ?? null,
    actorRole: r.actor_role,
    eventType: r.event_type,
    targetType: r.target_type,
    targetId: r.target_id,
    before: r.before_json,
    after: r.after_json,
    ipSummary: r.ip_summary,
    reason: r.reason,
  };
}

function formatFeeConfig(row: FeeConfigRow) {
  return {
    id: row.id,
    taxEnabled: row.tax_enabled,
    taxRatePercent: Number(row.tax_rate_percent),
    taxMode: row.tax_mode,
    serviceChargeEnabled: row.service_charge_enabled,
    serviceChargeType: row.service_charge_type,
    serviceChargeValue: row.service_charge_value,
    serviceChargeLabel: row.service_charge_label,
    serviceChargeTaxable: row.service_charge_taxable,
    updatedByStaffId: row.updated_by_staff_id,
    updatedAt: new Date(row.updated_at).toISOString(),
    updatedAtWib: formatDateWib(row.updated_at, true),
  };
}

function formatGrant(g: PiiGrantRow) {
  return {
    id: g.id,
    requestedByManagerId: g.requested_by_manager_id,
    approvedByDeveloperId: g.approved_by_developer_id,
    scope: g.scope,
    targetCustomerId: g.target_customer_id,
    reason: g.reason,
    status: g.status,
    grantedAt: g.granted_at ? new Date(g.granted_at).toISOString() : null,
    grantedAtWib: g.granted_at ? formatDateWib(g.granted_at, true) : null,
    expiresAt: g.expires_at ? new Date(g.expires_at).toISOString() : null,
    expiresAtWib: g.expires_at ? formatDateWib(g.expires_at, true) : null,
    revokedAt: g.revoked_at ? new Date(g.revoked_at).toISOString() : null,
    createdAt: new Date(g.created_at).toISOString(),
    createdAtWib: formatDateWib(g.created_at, true),
  };
}

function safeDecrypt(enc: string, keyHex: string): string {
  try {
    return decryptPii(enc, keyHex);
  } catch {
    return "[decryption-unavailable]";
  }
}

export async function registerGovernanceAndPiiRoutes(
  app: FastifyInstance,
  deps: GovernancePiiDeps
): Promise<void> {
  const requireManagerOrDev = (req: FastifyRequest, reply: FastifyReply) =>
    deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

  const requireDevOnly = (req: FastifyRequest, reply: FastifyReply) =>
    deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["developer"],
    });

  // =========================================================
  // Shared Staff Lifecycle Helpers (/api/ops/staff & /api/ops/dev/admins)
  // =========================================================
  async function handleListStaff(req: FastifyRequest, actor: StaffAccountRow) {
    const query = parseOrThrow(StaffListQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.role && query.role.length > 0) {
      params.push(query.role);
      where.push(`role = ANY($${params.length}::text[])`);
    }
    if (query.status && query.status.length > 0) {
      params.push(query.status);
      where.push(`status = ANY($${params.length}::text[])`);
    }
    if (query.presenceStatus && query.presenceStatus.length > 0) {
      params.push(query.presenceStatus);
      where.push(`presence_status = ANY($${params.length}::text[])`);
    }
    if (query.totpEnabled && query.totpEnabled.length > 0) {
      const wantsEnabled = query.totpEnabled.includes("enabled");
      const wantsPending = query.totpEnabled.includes("pending");
      if (wantsEnabled && !wantsPending) where.push("totp_enabled = TRUE");
      else if (wantsPending && !wantsEnabled) where.push("totp_enabled = FALSE");
    }
    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(full_name ILIKE $${params.length} ESCAPE '\\' OR email ILIKE $${params.length} ESCAPE '\\' OR COALESCE(username, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const [res, allStatsRes, modCountRes] = await Promise.all([
      deps.pool.query<StaffAccountRow>(
        `SELECT id, full_name, username, email, role, status, email_verified, totp_enabled,
                presence_status, last_seen_at, created_at, updated_at
         FROM auth_staff.staff_accounts
         ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY last_seen_at DESC NULLS LAST, id ASC`,
        params
      ),
      deps.pool.query<{
        total: number;
        pending_onboarding: number;
        totp_enabled: number;
        online_count: number;
        offline_count: number;
        managers: number;
        developers: number;
        basic_admins: number;
      }>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status = 'pending_verification' OR (status = 'active' AND totp_enabled = FALSE))::int AS pending_onboarding,
           COUNT(*) FILTER (WHERE totp_enabled = TRUE)::int AS totp_enabled,
           COUNT(*) FILTER (WHERE status = 'active' AND presence_status = 'online')::int AS online_count,
           COUNT(*) FILTER (WHERE status = 'active' AND presence_status <> 'online')::int AS offline_count,
           COUNT(*) FILTER (WHERE role = 'admin_manager')::int AS managers,
           COUNT(*) FILTER (WHERE role = 'developer')::int AS developers,
           COUNT(*) FILTER (WHERE role = 'ordinary_admin')::int AS basic_admins
         FROM auth_staff.staff_accounts`
      ),
      actor.role === "developer"
        ? deps.pool.query<{ count: number }>(
            "SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE target_type = 'staff_account'"
          )
        : Promise.resolve({ rows: [{ count: 0 }] }),
    ]);

    const s = allStatsRes.rows[0];
    return {
      staff: res.rows.map(formatSafeStaff),
      summary: {
        total: s?.total ?? res.rows.length,
        pendingOnboarding: s?.pending_onboarding ?? 0,
        totpEnabled: s?.totp_enabled ?? 0,
        online: s?.online_count ?? 0,
        offline: s?.offline_count ?? 0,
        managers: s?.managers ?? 0,
        developers: s?.developers ?? 0,
        basicAdmins: s?.basic_admins ?? 0,
        accountModifications: modCountRes.rows[0]?.count ?? 0,
      },
    };
  }

  async function handleCreateStaff(
    req: FastifyRequest,
    actor: StaffAccountRow,
    restrictToOrdinaryAdmin: boolean
  ) {
    const body = parseOrThrow(CreateStaffSchema, req.body);

    // Role-scope check BEFORE typed confirmation or DB write so privilege escalation always fails 403.
    if (restrictToOrdinaryAdmin && actor.role === "admin_manager" && body.role !== undefined && body.role !== "ordinary_admin") {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager may only create ordinary_admin accounts"
      );
    }
    if (actor.role === "developer" && !body.role) {
      throw new AppError(
        422,
        "ROLE_REQUIRED",
        "Developer must explicitly select a role tier (ordinary_admin, admin_manager, or developer)."
      );
    }
    const targetRole: StaffRole = body.role ?? "ordinary_admin";

    assertTypedConfirmation(extractTypedConfirmationToken(req), body.email);

    const existing = await deps.pool.query(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [body.email]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "A staff account with this email already exists");
    }

    const prefix =
      targetRole === "developer" ? "dev" : targetRole === "admin_manager" ? "mgr" : "adm";
    const staffId = `stf_${prefix}_${generateNonSequentialId(16)}`;
    const normalizedUsername = body.username
      ? body.username.trim().toLowerCase()
      : `${body.email.split("@")[0]?.replace(/[^a-z0-9]/gi, "").toLowerCase() || "staff"}${staffId.slice(-4).toLowerCase()}`;

    const dupUsername = await deps.pool.query(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(username) = $1 LIMIT 1",
      [normalizedUsername]
    );
    if (dupUsername.rowCount && dupUsername.rowCount > 0) {
      throw new AppError(409, "USERNAME_TAKEN", "That username is already in use");
    }

    // Security invariant: setting an initial password or supplying a verificationCode MUST verify & consume email OTP.
    const usesDirectOtpOnboarding = Boolean(body.password || body.verificationCode);
    if (usesDirectOtpOnboarding && !body.verificationCode) {
      throw new AppError(
        422,
        "INVALID_OR_EXPIRED_VERIFICATION_CODE",
        "Email verification code is required when creating a staff account with an initial password"
      );
    }

    const passwordHash = body.password ? await hashSecret(body.password) : null;
    const rawOnboardToken = usesDirectOtpOnboarding ? null : generateNonSequentialId(32);

    const client = await deps.pool.connect();
    let created: StaffAccountRow;
    try {
      await client.query("BEGIN");
      if (usesDirectOtpOnboarding) {
        await consumeStaffVerificationCode({
          db: client,
          env: deps.env,
          email: body.email,
          purpose: "staff_create",
          code: body.verificationCode!,
        });
      }

      const initialStatus = passwordHash ? "active" : "pending_verification";
      const ins = await client.query<StaffAccountRow>(
        `INSERT INTO auth_staff.staff_accounts (
           id, full_name, username, email, password_hash, role, status, email_verified, totp_enabled,
           presence_status, created_by_staff_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,'offline',$9)
         RETURNING id, full_name, username, email, role, status, email_verified, totp_enabled,
                   presence_status, last_seen_at, created_at, updated_at`,
        [
          staffId,
          body.fullName,
          normalizedUsername,
          body.email,
          passwordHash,
          targetRole,
          initialStatus,
          usesDirectOtpOnboarding,
          actor.id,
        ]
      );
      created = ins.rows[0]!;

      if (rawOnboardToken) {
        await client.query(
          `INSERT INTO auth_staff.onboarding_tokens (id, staff_id, token_hash, expires_at)
           VALUES ($1,$2,$3,NOW() + INTERVAL '24 hours')`,
          [`onb_${generateNonSequentialId(16)}`, staffId, sha256Hex(rawOnboardToken)]
        );
      }

      await appendAuditLog(client, {
        actorId: actor.id,
        actorRole: actor.role,
        eventType: "ACCOUNT_CREATED",
        targetType: "staff_account",
        targetId: staffId,
        beforeJson: null,
        afterJson: {
          email: created.email,
          username: created.username,
          fullName: created.full_name,
          role: created.role,
          status: created.status,
          onboardingMode: usesDirectOtpOnboarding ? "email_otp" : "invite_link",
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    if (rawOnboardToken) {
      const baseOpsOrigin = deps.env.CORS_ORIGIN_OPS.split(",")[0]?.trim() || "http://ops.localhost:8080";
      await deps.notifications.sendEmail({
        to: created.email,
        subject: "Verify your Alpha Universal Sneakers staff account",
        text: `Hello ${created.full_name},\n\nYour ${created.role} account has been created. Verify within 24 hours:\n${baseOpsOrigin}/admin/verify?token=${rawOnboardToken}\n`,
      });
    }

    return formatSafeStaff(created);
  }

  async function handleUpdateStaff(
    req: FastifyRequest,
    actor: StaffAccountRow,
    staffId: string,
    restrictToOrdinaryAdmin: boolean
  ) {
    const targetRes = await deps.pool.query<StaffAccountRow>(
      `SELECT id, full_name, username, email, role, status, email_verified, totp_enabled,
              presence_status, last_seen_at, created_at, updated_at
       FROM auth_staff.staff_accounts
       WHERE id = $1 LIMIT 1`,
      [staffId]
    );
    const target = targetRes.rows[0];
    if (!target) {
      throw new AppError(404, "STAFF_NOT_FOUND", "Staff account not found");
    }

    // Strict peer/developer protection for Admin Manager: 403 BEFORE typed token check or any write.
    if (restrictToOrdinaryAdmin && actor.role === "admin_manager" && target.role !== "ordinary_admin") {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager may only modify ordinary_admin accounts"
      );
    }

    const body = parseOrThrow(UpdateStaffSchema, req.body);

    // Server-side self-action guard (FR-add-12 / FR-add-13): actors cannot suspend self, change own role, or reset own TOTP.
    if (
      actor.id === target.id &&
      (body.status === "suspended" ||
        (body.role !== undefined && body.role !== target.role) ||
        body.resetTotp === true)
    ) {
      await appendAuditLog(deps.pool, {
        actorId: actor.id,
        actorRole: actor.role,
        eventType: "SELF_ACTION_BLOCKED",
        targetType: "staff_account",
        targetId: target.id,
        beforeJson: { role: target.role, status: target.status, totpEnabled: target.totp_enabled },
        afterJson: {
          attemptedRole: body.role ?? target.role,
          attemptedStatus: body.status ?? target.status,
          attemptedResetTotp: Boolean(body.resetTotp),
          outcome: "403 Forbidden",
        },
        ipSummary: summarizeIp(req.ip),
        reason: "Self-action guard prevented lockout or privilege change",
      });
      throw new AppError(
        403,
        "SELF_ACTION_FORBIDDEN",
        "You cannot suspend yourself, modify your own role tier, or reset your own TOTP."
      );
    }

    if (
      restrictToOrdinaryAdmin &&
      actor.role === "admin_manager" &&
      body.role !== undefined &&
      body.role !== "ordinary_admin"
    ) {
      throw new AppError(
        403,
        "ROLE_SCOPE_DENIED",
        "Admin Manager cannot elevate accounts beyond ordinary_admin"
      );
    }

    assertTypedConfirmation(extractTypedConfirmationToken(req), target.email);

    const nextFullName = body.fullName ?? target.full_name;
    const nextRole: StaffRole = body.role ?? target.role;
    const nextStatus = body.status ?? target.status;

    const client = await deps.pool.connect();
    let updated: StaffAccountRow;
    try {
      await client.query("BEGIN");
      if (
        target.role === "developer" &&
        target.status === "active" &&
        (nextRole !== "developer" || nextStatus === "suspended")
      ) {
        const otherDevs = await client.query<{ count: number }>(
          `SELECT COUNT(*)::int AS count
           FROM auth_staff.staff_accounts
           WHERE role = 'developer' AND status = 'active' AND id <> $1`,
          [target.id]
        );
        if ((otherDevs.rows[0]?.count ?? 0) === 0) {
          throw new AppError(
            409,
            "LAST_ACTIVE_DEVELOPER",
            "Cannot suspend or demote the last remaining active Developer account."
          );
        }
      }
      const upd = await client.query<StaffAccountRow>(
        `UPDATE auth_staff.staff_accounts
         SET full_name = $2,
             role = $3,
             status = $4,
             presence_status = CASE WHEN $4 = 'suspended' THEN 'offline' ELSE presence_status END,
             totp_enabled = CASE WHEN $5::boolean THEN FALSE ELSE totp_enabled END,
             totp_secret_enc = CASE WHEN $5::boolean THEN NULL ELSE totp_secret_enc END,
             last_totp_step = CASE WHEN $5::boolean THEN NULL ELSE last_totp_step END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, full_name, username, email, role, status, email_verified, totp_enabled,
                   presence_status, last_seen_at, created_at, updated_at`,
        [target.id, nextFullName, nextRole, nextStatus, Boolean(body.resetTotp)]
      );
      updated = upd.rows[0]!;

      if (body.status === "suspended" || body.resetTotp) {
        await client.query(
          `UPDATE auth_staff.staff_sessions
           SET revoked_at = NOW(), revoked_reason = $2
           WHERE staff_id = $1 AND revoked_at IS NULL`,
          [target.id, body.status === "suspended" ? "account_suspended" : "totp_reset"]
        );
      }
      if (body.resetTotp) {
        await client.query(
          "UPDATE auth_staff.totp_backup_codes SET used_at = NOW() WHERE staff_id = $1 AND used_at IS NULL",
          [target.id]
        );
      }

      const eventType =
        body.status === "suspended"
          ? "ACCOUNT_SUSPENDED"
          : body.status === "active" && target.status === "suspended"
            ? "ACCOUNT_REACTIVATED"
            : body.resetTotp
              ? "ACCOUNT_TOTP_RESET"
              : "ACCOUNT_UPDATED";

      await appendAuditLog(client, {
        actorId: actor.id,
        actorRole: actor.role,
        eventType,
        targetType: "staff_account",
        targetId: target.id,
        beforeJson: {
          fullName: target.full_name,
          role: target.role,
          status: target.status,
          totpEnabled: target.totp_enabled,
        },
        afterJson: {
          fullName: updated.full_name,
          role: updated.role,
          status: updated.status,
          totpEnabled: updated.totp_enabled,
          resetTotp: Boolean(body.resetTotp),
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return formatSafeStaff(updated);
  }

  // =========================================================
  // Platform Settings & Resend Invite Helpers (Wave 4)
  // =========================================================
  async function readSetting<T>(key: string, schema: z.ZodType<T>, fallback: T): Promise<{ value: T; updatedAt: string | null }> {
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = $1 LIMIT 1",
      [key]
    );
    const row = res.rows[0];
    const parsed = schema.safeParse(row?.value_json);
    return {
      value: parsed.success ? parsed.data : fallback,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  }

  async function upsertSetting<T>(
    key: string,
    value: T,
    actor: StaffAccountRow,
    eventType: string,
    ip: string
  ): Promise<string> {
    const beforeRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = $1 LIMIT 1",
      [key]
    );
    const updRes = await deps.pool.query<{ updated_at: Date }>(
      `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (key) DO UPDATE
         SET value_json = EXCLUDED.value_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING updated_at`,
      [key, JSON.stringify(value), actor.id]
    );
    await appendAuditLog(deps.pool, {
      actorId: actor.id,
      actorRole: actor.role,
      eventType,
      targetType: "platform_settings",
      targetId: key,
      beforeJson: beforeRes.rows[0]?.value_json ?? null,
      afterJson: value,
      ipSummary: summarizeIp(ip),
    });
    return new Date(updRes.rows[0]!.updated_at).toISOString();
  }

  async function handleResendInvite(
    req: FastifyRequest,
    actor: StaffAccountRow,
    staffId: string,
    restrictToOrdinaryAdmin: boolean
  ) {
    const targetRes = await deps.pool.query<StaffAccountRow>(
      `SELECT id, full_name, username, email, role, status, email_verified, totp_enabled,
              presence_status, last_seen_at, created_at, updated_at
       FROM auth_staff.staff_accounts
       WHERE id = $1 LIMIT 1`,
      [staffId]
    );
    const target = targetRes.rows[0];
    if (!target) throw new AppError(404, "STAFF_NOT_FOUND", "Staff account not found");
    if (restrictToOrdinaryAdmin && actor.role === "admin_manager" && target.role !== "ordinary_admin") {
      throw new AppError(403, "ROLE_SCOPE_DENIED", "Admin Manager may only resend invites for ordinary_admin accounts");
    }
    assertTypedConfirmation(extractTypedConfirmationToken(req), target.email);

    const rawOnboardToken = generateNonSequentialId(32);
    await deps.pool.query(
      `INSERT INTO auth_staff.onboarding_tokens (id, staff_id, token_hash, expires_at)
       VALUES ($1,$2,$3,NOW() + INTERVAL '24 hours')`,
      [`onb_${generateNonSequentialId(16)}`, target.id, sha256Hex(rawOnboardToken)]
    );

    const baseOpsOrigin = deps.env.CORS_ORIGIN_OPS.split(",")[0]?.trim() || "http://ops.localhost:8080";
    await deps.notifications.sendEmail({
      to: target.email,
      subject: "Reminder: Verify your Alpha Universal Sneakers staff account",
      text: `Hello ${target.full_name},\n\nA fresh 24-hour onboarding link was issued:\n${baseOpsOrigin}/admin/verify?token=${rawOnboardToken}\n`,
    });

    await appendAuditLog(deps.pool, {
      actorId: actor.id,
      actorRole: actor.role,
      eventType: "ACCOUNT_INVITE_RESENT",
      targetType: "staff_account",
      targetId: target.id,
      afterJson: { email: target.email, role: target.role, resentBy: actor.full_name },
      ipSummary: summarizeIp(req.ip),
    });

    return { resent: true, email: target.email };
  }

  async function queryScopedAccountAudit(
    categoryRaw: string | undefined,
    qRaw: string | undefined,
    page: number,
    limit: number
  ) {
    const params: unknown[] = [];
    const conditions: string[] = ["target_type = 'staff_account'"];

    if (categoryRaw === "role_updates" || categoryRaw === "role_changes") {
      conditions.push("event_type = 'ACCOUNT_UPDATED'");
    } else if (categoryRaw === "totp_resets") {
      conditions.push("event_type IN ('ACCOUNT_TOTP_RESET','ACCOUNT_TOTP_ENABLED')");
    } else if (categoryRaw === "suspensions" || categoryRaw === "suspended") {
      conditions.push("event_type IN ('ACCOUNT_SUSPENDED','ACCOUNT_REACTIVATED','SELF_ACTION_BLOCKED')");
    } else if (categoryRaw === "created") {
      conditions.push("event_type = 'ACCOUNT_CREATED'");
    }

    if (qRaw && qRaw.trim().length > 0) {
      params.push(`%${escapeLike(qRaw.trim())}%`);
      conditions.push(
        `(event_type ILIKE $${params.length} ESCAPE '\\' OR target_id ILIKE $${params.length} ESCAPE '\\' OR actor_id ILIKE $${params.length} ESCAPE '\\' OR COALESCE(reason, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const whereSql = conditions.join(" AND ");
    const countRes = await deps.pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.count ?? 0;

    const offset = (page - 1) * limit;
    const rowsRes = await deps.pool.query<AuditLogRow>(
      `SELECT id, occurred_at, actor_id, actor_role, event_type, target_type, target_id,
              before_json, after_json, ip_summary, reason
       FROM ops.audit_logs
       WHERE ${whereSql}
       ORDER BY occurred_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    return { total, page, limit, entries: rowsRes.rows.map(formatAuditEntry) };
  }

  // =========================================================
  // Manager Staff Governance & Scoped Audits (403 for ordinary_admin)
  // =========================================================
  app.get("/api/ops/staff", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    return handleListStaff(req, staff);
  });

  app.post("/api/ops/staff/verification-code", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const body = parseOrThrow(StaffVerificationCodeRequestSchema, req.body);

    const dup = await deps.pool.query(
      "SELECT id FROM auth_staff.staff_accounts WHERE LOWER(email) = $1 LIMIT 1",
      [body.email]
    );
    if (dup.rowCount && dup.rowCount > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "A staff account with this email already exists");
    }

    const issued = await issueStaffVerificationCode({
      pool: deps.pool,
      env: deps.env,
      notifications: deps.notifications,
      email: body.email,
      purpose: "staff_create",
      recipientName: body.fullName,
    });

    return { sent: true, email: body.email, expiresInMinutes: issued.expiresInMinutes };
  });

  app.post("/api/ops/staff", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const created = await handleCreateStaff(req, staff, true);
    return reply.status(201).send({ staff: created });
  });

  app.patch<{ Params: { staffId: string } }>("/api/ops/staff/:staffId", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const updated = await handleUpdateStaff(req, staff, req.params.staffId, true);
    return { staff: updated };
  });

  app.post<{ Params: { staffId: string } }>("/api/ops/staff/:staffId/resend-invite", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    return handleResendInvite(req, staff, req.params.staffId, true);
  });

  app.get("/api/ops/staff/access-rules", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const res = await readSetting("staff_access_rules", StaffAccessRulesSchema, DEFAULT_STAFF_ACCESS_RULES);
    return { rules: res.value, updatedAt: res.updatedAt };
  });

  app.patch("/api/ops/staff/access-rules", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "STAFF-ACCESS-RULES");
    const next = parseOrThrow(StaffAccessRulesSchema, req.body);
    const updatedAt = await upsertSetting("staff_access_rules", next, staff, "STAFF_ACCESS_RULES_UPDATED", req.ip);
    return { rules: next, updatedAt };
  });

  app.get("/api/ops/staff/audit", async (req, reply) => {
    await requireDevOnly(req, reply);
    const q = (req.query ?? {}) as { category?: string; q?: string; page?: string; limit?: string };
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 20));
    return queryScopedAccountAudit(q.category, q.q, page, limit);
  });

  async function sendFormattedAuditExport(
    reply: FastifyReply,
    opts: {
      format: "csv" | "html" | "pdf";
      baseFilename: string;
      title: string;
      subtitle: string;
      headers: string[];
      rows: CsvCellValue[][];
      actor: StaffAccountRow;
      auditEventType: string;
      auditTargetType: string;
      auditTargetPrefix: string;
      ip: string;
      linkPath: string;
      footerNote?: string;
      notificationScope?: "role:staff_managers_devs" | "role:developer";
    }
  ) {
    const ext = opts.format;
    const filename = `${opts.baseFilename}.${ext}`;
    await appendAuditLog(deps.pool, {
      actorId: opts.actor.id,
      actorRole: opts.actor.role,
      eventType: opts.auditEventType,
      targetType: opts.auditTargetType,
      targetId: `${opts.auditTargetPrefix}_${generateNonSequentialId(16)}`,
      afterJson: { format: ext, rows: opts.rows.length, rawPiiIncluded: false, secretsIncluded: false },
      ipSummary: summarizeIp(opts.ip),
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: opts.notificationScope ?? "role:staff_managers_devs",
      category: "reports",
      eventType: "REPORT_GENERATED",
      title: `Audit Export Downloaded (${ext.toUpperCase()})`,
      body: `${opts.actor.full_name} downloaded ${filename} (${opts.rows.length} rows).`,
      linkPath: opts.linkPath,
      metadata: { filename, format: ext, rowCount: opts.rows.length },
    }).catch(() => undefined);

    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", `attachment; filename="${filename}"`);

    if (ext === "html") {
      const html = buildPrintableHtmlReport({
        title: opts.title,
        subtitle: opts.subtitle,
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Records", value: opts.rows.length },
          { label: "Format", value: "HTML (Escaped)" },
          { label: "Secrets / Raw PII", value: "Excluded" },
        ],
        headers: opts.headers,
        rows: opts.rows,
        footerNote: opts.footerNote ?? "Sanitized audit metadata export. Zero credentials, hashes, or raw PII.",
      });
      return reply.header("Content-Type", "text/html; charset=utf-8").send(html);
    }
    if (ext === "pdf") {
      const pdfBuf = await renderSimplePdfBuffer(opts.title, opts.subtitle, opts.headers, opts.rows);
      return reply.header("Content-Type", "application/pdf").send(pdfBuf);
    }
    const csv = buildCsv(opts.headers, opts.rows);
    return reply.header("Content-Type", "text/csv; charset=utf-8").send(csv);
  }

  app.get("/api/ops/staff/audit/export", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const format = parseOrThrow(ExportFormatSchema, (req.query as { format?: string } | undefined)?.format);
    const data = await queryScopedAccountAudit(undefined, undefined, 1, 200);
    return sendFormattedAuditExport(reply, {
      format,
      baseFilename: "aus-staff-audit",
      title: "Alpha Operations — Staff Audit Log",
      subtitle: "Internal staff account changes, onboarding, suspensions & TOTP resets",
      headers: ["occurred_at_wib", "actor_id", "actor_role", "event_type", "target_id", "reason"],
      rows: data.entries.map((e) => [
        e.occurredAtWib,
        e.actorId,
        e.actorRole,
        e.eventType,
        e.targetId,
        e.reason ?? "",
      ]),
      actor: staff,
      auditEventType: "STAFF_AUDIT_EXPORTED",
      auditTargetType: "audit_export",
      auditTargetPrefix: "stf_exp",
      ip: req.ip,
      linkPath: "/admin/staff",
      notificationScope: "role:developer",
    });
  });

  async function queryAuditLogs(
    baseCondition: string,
    query: z.infer<typeof AuditListQuerySchema>
  ) {
    const params: unknown[] = [];
    const conditions: string[] = [baseCondition];

    if (query.eventType && query.eventType.length > 0) {
      params.push(query.eventType);
      conditions.push(`a.event_type = ANY($${params.length}::text[])`);
    }
    if (query.targetType && query.targetType.length > 0) {
      params.push(query.targetType);
      conditions.push(`a.target_type = ANY($${params.length}::text[])`);
    }
    if (query.actorId) {
      params.push(query.actorId);
      conditions.push(`a.actor_id = $${params.length}`);
    }
    if (query.actorRole && query.actorRole.length > 0) {
      params.push(query.actorRole);
      conditions.push(`a.actor_role = ANY($${params.length}::text[])`);
    }
    if (query.category === "admin_accounts") {
      conditions.push("a.target_type = 'staff_account'");
    }
    if (query.auditScope && query.auditScope.length > 0) {
      const scopeParts = query.auditScope
        .map((s) => AUDIT_SCOPE_SQL[s])
        .filter((sql): sql is string => Boolean(sql));
      if (scopeParts.length > 0) {
        conditions.push(`(${scopeParts.join(" OR ")})`);
      }
    }
    if (query.startDate) {
      params.push(`${query.startDate}T00:00:00+07:00`);
      conditions.push(`a.occurred_at >= $${params.length}::timestamptz`);
    }
    if (query.endDate) {
      params.push(`${query.endDate}T23:59:59.999+07:00`);
      conditions.push(`a.occurred_at <= $${params.length}::timestamptz`);
    }
    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      conditions.push(
        `(a.event_type ILIKE $${params.length} ESCAPE '\\' OR a.target_id ILIKE $${params.length} ESCAPE '\\' OR a.actor_id ILIKE $${params.length} ESCAPE '\\' OR COALESCE(sa.full_name, '') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(a.reason, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const whereSql = conditions.join(" AND ");
    const countRes = await deps.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM ops.audit_logs a
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = a.actor_id
       WHERE ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;

    const offset = (query.page - 1) * query.limit;
    params.push(query.limit, offset);

    const res = await deps.pool.query<AuditLogRow>(
      `SELECT a.id, a.occurred_at, a.actor_id, a.actor_role, sa.full_name AS actor_name,
              a.event_type, a.target_type, a.target_id,
              a.before_json, a.after_json, a.ip_summary, a.reason
       FROM ops.audit_logs a
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = a.actor_id
       WHERE ${whereSql}
       ORDER BY a.occurred_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const entries = res.rows.map(formatAuditEntry);
    return {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      entries,
      logs: entries,
    };
  }

  // v1.10.0 Wave 8 (FR-1100-29 & FR-1100-30): ALL Audit list, export & detail routes strictly Developer ONLY.
  app.get<{ Params: { scope: string } }>("/api/ops/audit/:scope", async (req, reply) => {
    await requireDevOnly(req, reply);
    const normalizedScope = normalizeAuditScope(req.params.scope);
    if (!normalizedScope) {
      throw new AppError(404, "AUDIT_SCOPE_NOT_FOUND", "Invalid audit scope");
    }
    const query = parseOrThrow(AuditListQuerySchema, req.query ?? {});
    return queryAuditLogs(AUDIT_SCOPE_META[normalizedScope].sql, query);
  });

  // v1.10.0 Wave 3 (#14), Wave 6 (FR-1100-16) & Wave 8 (FR-1100-29/30): Multi-format audit exports (.html, .pdf, .csv)
  // Strictly Developer ONLY across ALL scopes.
  function sanitizeAuditValue(val: unknown): string {
    if (val === null || val === undefined) return "";
    if (typeof val === "object") {
      try {
        return JSON.stringify(redactAuditPayload(val)).slice(0, 320);
      } catch {
        return "[OBJECT]";
      }
    }
    return redactAuditString(String(val)).slice(0, 320);
  }

  app.get<{ Params: { scope: string } }>("/api/ops/audit/:scope/export", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const normalizedScope = normalizeAuditScope(req.params.scope);
    if (!normalizedScope) {
      throw new AppError(404, "AUDIT_SCOPE_NOT_FOUND", "Invalid audit export scope");
    }
    const cfg = AUDIT_SCOPE_META[normalizedScope];
    const rawQuery = (req.query ?? {}) as Record<string, unknown>;
    const format = parseOrThrow(ExportFormatSchema, rawQuery.format);
    const filterQuery = parseOrThrow(AuditListQuerySchema, { ...rawQuery, page: 1, limit: 200 });
    const data = await queryAuditLogs(cfg.sql, filterQuery);

    return sendFormattedAuditExport(reply, {
      format,
      baseFilename: cfg.baseFilename,
      title: cfg.title,
      subtitle: cfg.subtitle,
      headers: [
        "occurred_at_wib",
        "event_type",
        "actor",
        "actor_role",
        "target",
        "before",
        "after",
        "reason",
      ],
      rows: data.entries.map((e) => [
        e.occurredAtWib,
        e.eventType,
        e.actorName ? `${e.actorName} (${e.actorId})` : e.actorId,
        e.actorRole,
        `${e.targetType}:${e.targetId}`,
        sanitizeAuditValue(e.before),
        sanitizeAuditValue(e.after),
        sanitizeAuditValue(e.reason),
      ]),
      actor: staff,
      auditEventType: cfg.eventType,
      auditTargetType: "audit_export",
      auditTargetPrefix: cfg.prefix,
      ip: req.ip,
      linkPath: cfg.linkPath,
      notificationScope: "role:developer",
    });
  });

  // v1.10.0 Wave 6 (FR-1100-20) & Wave 8 (FR-1100-29/30): Dedicated redacted Action Detail endpoint for ALL Audit scopes
  app.get<{ Params: { scope: string; eventId: string } }>(
    "/api/ops/audit/:scope/:eventId",
    async (req, reply) => {
      await requireDevOnly(req, reply);
      const normalizedScope = normalizeAuditScope(req.params.scope);
      if (!normalizedScope) {
        throw new AppError(404, "AUDIT_SCOPE_NOT_FOUND", "Invalid audit detail scope");
      }
      const cfg = AUDIT_SCOPE_META[normalizedScope];

      const res = await deps.pool.query<
        AuditLogRow & { actor_email?: string | null }
      >(
        `SELECT a.id, a.occurred_at, a.actor_id, a.actor_role,
                sa.full_name AS actor_name, sa.email AS actor_email,
                a.event_type, a.target_type, a.target_id,
                a.before_json, a.after_json, a.ip_summary, a.reason
         FROM ops.audit_logs a
         LEFT JOIN auth_staff.staff_accounts sa ON sa.id = a.actor_id
         WHERE a.id = $1 AND (${cfg.sql})
         LIMIT 1`,
        [req.params.eventId]
      );
      const row = res.rows[0];
      if (!row) {
        throw new AppError(404, "AUDIT_EVENT_NOT_FOUND", "Audit event not found in this scope");
      }

      const redactedBefore = redactAuditPayload(row.before_json);
      const redactedAfter = redactAuditPayload(row.after_json);
      const outcome = deriveAuditOutcome(row.event_type, row.after_json);

      return {
        event: {
          id: row.id,
          scope: normalizedScope,
          occurredAt: new Date(row.occurred_at).toISOString(),
          occurredAtWib: formatDateWib(row.occurred_at, true),
          eventType: row.event_type,
          outcome,
          targetType: row.target_type,
          targetId: row.target_id,
          actorId: row.actor_id,
          actorName: row.actor_name ?? null,
          actorRole: row.actor_role,
          actorEmailMasked: maskEmailSimple(row.actor_email),
          before: redactedBefore,
          after: redactedAfter,
          reason: row.reason ? redactAuditString(row.reason) : null,
          ipSummary: row.ip_summary,
          userAgentSummary: "Alpha Operations Staff Console",
          requestId: `req_${row.id.replace(/^aud_/, "").slice(0, 14)}`,
          relatedRoute: buildRelatedRoute(row.target_type, row.target_id, normalizedScope),
        },
      };
    }
  );

  app.get("/api/ops/settings", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const res = await deps.pool.query<{
      key: string;
      value_json: Record<string, unknown>;
      updated_at: Date;
    }>(
      `SELECT key, value_json, updated_at
       FROM ops.platform_settings
       ORDER BY key ASC`
    );
    return {
      settings: res.rows.map((r) => ({
        key: r.key,
        value: r.value_json,
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    };
  });

  const SETTING_REGISTRY: Record<
    string,
    {
      schema: z.ZodTypeAny;
      token: string;
      eventType: string;
      devOnly?: boolean;
    }
  > = {
    chat_settings: { schema: ChatSettingsSchema, token: "CHAT-SETTINGS", eventType: "CHAT_SETTINGS_UPDATED" },
    ticket_settings: { schema: TicketSettingsSchema, token: "TICKET-SETTINGS", eventType: "TICKET_SETTINGS_UPDATED" },
    return_policy: { schema: ReturnPolicySchema, token: "RETURN-POLICY", eventType: "RETURN_POLICY_UPDATED" },
    coupon_settings: { schema: CouponSettingsSchema, token: "COUPON-SETTINGS", eventType: "COUPON_SETTINGS_UPDATED" },
    promo_rules: { schema: PromoRulesSchema, token: "PROMO-RULES", eventType: "PROMO_RULES_UPDATED" },
    shipping_rules: { schema: ShippingRulesSchema, token: "SHIPPING-RULES", eventType: "SHIPPING_RULES_UPDATED" },
    default_shoe_box: { schema: DefaultShoeBoxSchema, token: "DEFAULT-SHOE-BOX", eventType: "DEFAULT_SHOE_BOX_UPDATED" },
    staff_access_rules: { schema: StaffAccessRulesSchema, token: "STAFF-ACCESS-RULES", eventType: "STAFF_ACCESS_RULES_UPDATED" },
    admin_access_policies: { schema: AdminAccessPoliciesSchema, token: "ADMIN-ACCESS-POLICIES", eventType: "ADMIN_ACCESS_POLICIES_UPDATED", devOnly: true },
    vault_policies: { schema: VaultPoliciesSchema, token: "VAULT-POLICIES", eventType: "PII_POLICY_UPDATED", devOnly: true },
  };

  // Centralized Settings mutation endpoint (Basic Admin 403; Developer-only keys 403 for Manager)
  app.patch<{ Params: { key: string } }>("/api/ops/settings/:key", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const key = req.params.key;
    const entry = SETTING_REGISTRY[key];
    if (!entry) {
      throw new AppError(404, "SETTING_NOT_FOUND", `Unknown setting key: ${key}`);
    }
    if (entry.devOnly && staff.role !== "developer") {
      throw new AppError(403, "DEVELOPER_ONLY", `Setting "${key}" can only be updated by Developer`);
    }
    assertTypedConfirmation(extractTypedConfirmationToken(req), entry.token);
    const nextValue = parseOrThrow(entry.schema, req.body);
    const updatedAt = await upsertSetting(key, nextValue, staff, entry.eventType, req.ip);
    return { key, value: nextValue, updatedAt };
  });

  // =========================================================
  // Developer-Only Routes (403 for ordinary_admin & admin_manager)
  // =========================================================
  app.get("/api/ops/dev/admins", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    return handleListStaff(req, staff);
  });

  app.post("/api/ops/dev/admins", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const created = await handleCreateStaff(req, staff, false);
    return reply.status(201).send({ staff: created });
  });

  app.patch<{ Params: { staffId: string } }>("/api/ops/dev/admins/:staffId", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const updated = await handleUpdateStaff(req, staff, req.params.staffId, false);
    return { staff: updated };
  });

  app.post<{ Params: { staffId: string } }>("/api/ops/dev/admins/:staffId/resend-invite", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    return handleResendInvite(req, staff, req.params.staffId, false);
  });

  app.get("/api/ops/dev/admins/access-policies", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await readSetting("admin_access_policies", AdminAccessPoliciesSchema, DEFAULT_ADMIN_ACCESS_POLICIES);
    return { policies: res.value, updatedAt: res.updatedAt };
  });

  app.patch("/api/ops/dev/admins/access-policies", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "ADMIN-ACCESS-POLICIES");
    const next = parseOrThrow(AdminAccessPoliciesSchema, req.body);
    const updatedAt = await upsertSetting("admin_access_policies", next, staff, "ADMIN_ACCESS_POLICIES_UPDATED", req.ip);
    return { policies: next, updatedAt };
  });

  app.get("/api/ops/dev/admins/audit", async (req, reply) => {
    await requireDevOnly(req, reply);
    const q = (req.query ?? {}) as { category?: string; q?: string; page?: string; limit?: string };
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(q.limit) || 20));
    return queryScopedAccountAudit(q.category, q.q, page, limit);
  });

  app.get("/api/ops/dev/admins/audit/export", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const format = parseOrThrow(ExportFormatSchema, (req.query as { format?: string } | undefined)?.format);
    const data = await queryScopedAccountAudit(undefined, undefined, 1, 200);
    return sendFormattedAuditExport(reply, {
      format,
      baseFilename: "aus-admin-audit",
      title: "Alpha Operations — Admin & Developer Audit Log",
      subtitle: "Privileged staff lifecycle, role tier changes, suspensions & TOTP resets",
      headers: ["occurred_at_wib", "actor_id", "actor_role", "event_type", "target_id", "reason"],
      rows: data.entries.map((e) => [
        e.occurredAtWib,
        e.actorId,
        e.actorRole,
        e.eventType,
        e.targetId,
        e.reason ?? "",
      ]),
      actor: staff,
      auditEventType: "ADMIN_AUDIT_EXPORTED",
      auditTargetType: "audit_export",
      auditTargetPrefix: "adm_exp",
      ip: req.ip,
      linkPath: "/dev/admins",
      notificationScope: "role:developer",
    });
  });

  app.get("/api/ops/dev/fees", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await deps.pool.query<FeeConfigRow>(
      "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config' LIMIT 1"
    );
    if (!res.rows[0]) {
      throw new AppError(404, "FEE_CONFIG_NOT_FOUND", "Active fee configuration not found");
    }
    return { feeConfig: formatFeeConfig(res.rows[0]) };
  });

  app.get("/api/ops/dev/fees/rules", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'tax_rules_reference' LIMIT 1"
    );
    return {
      rules: res.rows[0]?.value_json ?? DEFAULT_TAX_RULES_REFERENCE,
      updatedAt: res.rows[0]?.updated_at ? new Date(res.rows[0].updated_at).toISOString() : null,
    };
  });

  async function queryFeeHistory(category: string | undefined, q: string | undefined, page: number, limit: number) {
    const params: unknown[] = [];
    const conditions = ["target_type = 'fee_config'"];
    if (q && q.trim().length > 0) {
      params.push(`%${escapeLike(q.trim())}%`);
      conditions.push(`(actor_id ILIKE $${params.length} ESCAPE '\\' OR COALESCE(reason,'') ILIKE $${params.length} ESCAPE '\\')`);
    }
    const res = await deps.pool.query<AuditLogRow>(
      `SELECT id, occurred_at, actor_id, actor_role, event_type, target_type, target_id,
              before_json, after_json, ip_summary, reason
       FROM ops.audit_logs
       WHERE ${conditions.join(" AND ")}
       ORDER BY occurred_at DESC
       LIMIT 200`,
      params
    );
    const mapped = res.rows.map((r) => {
      const b = (r.before_json ?? {}) as Record<string, unknown>;
      const a = (r.after_json ?? {}) as Record<string, unknown>;
      const taxChanged = b.taxRatePercent !== a.taxRatePercent || b.taxMode !== a.taxMode;
      const svcChanged = b.serviceChargeValue !== a.serviceChargeValue || b.serviceChargeTaxable !== a.serviceChargeTaxable;
      const statusChanged = b.taxEnabled !== a.taxEnabled || b.serviceChargeEnabled !== a.serviceChargeEnabled;
      const settingChanged =
        taxChanged && svcChanged
          ? "Tax (PPN) & Service Charge"
          : taxChanged
            ? "Tax (PPN) Rate / Mode"
            : svcChanged
              ? "Service Charge Value"
              : statusChanged
                ? "Tax / Fee Enabled"
                : "Fee Config";
      const bucket =
        statusChanged && !taxChanged && !svcChanged
          ? "status_toggles"
          : svcChanged && !taxChanged
            ? "service_charges"
            : "tax_updates";
      return {
        id: r.id,
        occurredAt: new Date(r.occurred_at).toISOString(),
        occurredAtWib: formatDateWib(r.occurred_at, true),
        changedBy: r.actor_id,
        actorRole: r.actor_role,
        settingChanged,
        previousValue: `Tax ${b.taxRatePercent ?? "—"}% (${b.taxMode ?? "—"}) · Fee Rp ${b.serviceChargeValue ?? "—"}`,
        newValue: `Tax ${a.taxRatePercent ?? "—"}% (${a.taxMode ?? "—"}) · Fee Rp ${a.serviceChargeValue ?? "—"}`,
        changeReason: r.reason ?? "—",
        authTokenTag: String(a.authTokenTag ?? "CONFIRM-FEES"),
        bucket,
      };
    });
    const filtered =
      category && category !== "all" ? mapped.filter((e) => e.bucket === category) : mapped;
    const total = filtered.length;
    const offset = (page - 1) * limit;
    return { total, page, limit, entries: filtered.slice(offset, offset + limit) };
  }

  app.get("/api/ops/dev/fees/history", async (req, reply) => {
    await requireDevOnly(req, reply);
    const q = (req.query ?? {}) as { category?: string; q?: string; page?: string; limit?: string };
    return queryFeeHistory(
      q.category,
      q.q,
      Math.max(1, Number(q.page) || 1),
      Math.min(200, Math.max(1, Number(q.limit) || 20))
    );
  });

  app.get("/api/ops/dev/fees/export", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const data = await queryFeeHistory("all", undefined, 1, 200);
    const csv = buildCsv(
      ["changed_by", "actor_role", "occurred_at_wib", "setting_changed", "previous_value", "new_value", "change_reason", "auth_token"],
      data.entries.map((e) => [
        e.changedBy,
        e.actorRole,
        e.occurredAtWib,
        e.settingChanged,
        e.previousValue,
        e.newValue,
        e.changeReason,
        e.authTokenTag,
      ])
    );
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "FEE_AUDIT_EXPORTED",
      targetType: "audit_export",
      targetId: `fee_exp_${generateNonSequentialId(16)}`,
      afterJson: { rows: data.entries.length },
      ipSummary: summarizeIp(req.ip),
    });
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-tax-fee-audit.csv"')
      .send(csv);
  });

  app.patch("/api/ops/dev/fees", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "CONFIRM-FEES");
    const body = parseOrThrow(FeeUpdateBodySchema, req.body);

    const client = await deps.pool.connect();
    let before: FeeConfigRow | undefined;
    let updated: FeeConfigRow;
    try {
      await client.query("BEGIN");
      const beforeRes = await client.query<FeeConfigRow>(
        "SELECT * FROM ops.fee_configurations WHERE id = 'active_fee_config' FOR UPDATE"
      );
      before = beforeRes.rows[0];
      if (!before) {
        throw new AppError(404, "FEE_CONFIG_NOT_FOUND", "Active fee configuration not found");
      }

      const updRes = await client.query<FeeConfigRow>(
        `UPDATE ops.fee_configurations
         SET tax_enabled = $1,
             tax_rate_percent = $2,
             tax_mode = $3,
             service_charge_enabled = $4,
             service_charge_type = $5,
             service_charge_value = $6,
             service_charge_label = $7,
             service_charge_taxable = $8,
             updated_by_staff_id = $9,
             updated_at = NOW()
         WHERE id = 'active_fee_config'
         RETURNING *`,
        [
          body.taxEnabled,
          body.taxRatePercent,
          body.taxMode,
          body.serviceChargeEnabled,
          body.serviceChargeType,
          body.serviceChargeValue,
          body.serviceChargeLabel,
          body.serviceChargeTaxable,
          staff.id,
        ]
      );
      updated = updRes.rows[0]!;

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "FEE_CONFIG_UPDATED",
        targetType: "fee_config",
        targetId: "active_fee_config",
        beforeJson: formatFeeConfig(before),
        afterJson: { ...formatFeeConfig(updated), authTokenTag: "CONFIRM-FEES" },
        ipSummary: summarizeIp(req.ip),
        reason: body.changeReason,
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await deps.notifications.sendEmail({
      to: staff.email,
      subject: "Security Alert: Platform Fee Configuration Updated",
      text: `Tax/Service Charge updated by ${staff.full_name} at ${formatDateWib(new Date(), true)}. Reason: ${body.changeReason}`,
    });

    return { feeConfig: formatFeeConfig(updated) };
  });

  app.get("/api/ops/dev/audit", async (req, reply) => {
    await requireDevOnly(req, reply);
    const query = parseOrThrow(AuditListQuerySchema, req.query ?? {});
    return queryAuditLogs("TRUE", query);
  });

  const denyAuditMutation = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireDevOnly(req, reply);
    reply.header("Allow", "GET");
    throw new AppError(405, "METHOD_NOT_ALLOWED", "Audit logs are strictly append-only");
  };
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/audit",
    handler: denyAuditMutation,
  });
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/audit/*",
    handler: denyAuditMutation,
  });

  // =========================================================
  // Read-Only Customer PII Vault & 3-Step Triple Confirmation (FR-24)
  // =========================================================
  async function findActiveManagerGrant(managerId: string): Promise<PiiGrantRow | null> {
    const res = await deps.pool.query<PiiGrantRow>(
      `SELECT * FROM ops.pii_breakglass_grants
       WHERE requested_by_manager_id = $1
         AND status = 'active'
         AND revoked_at IS NULL
         AND expires_at > NOW()
       ORDER BY granted_at DESC
       LIMIT 1`,
      [managerId]
    );
    return res.rows[0] ?? null;
  }

  async function findActiveBreakGlassGrant(staff: StaffAccountRow): Promise<PiiGrantRow | null> {
    if (staff.role === "admin_manager") {
      return findActiveManagerGrant(staff.id);
    }
    const res = await deps.pool.query<PiiGrantRow>(
      `SELECT * FROM ops.pii_breakglass_grants
       WHERE approved_by_developer_id = $1
         AND status = 'active'
         AND revoked_at IS NULL
         AND expires_at > NOW()
       ORDER BY granted_at DESC
       LIMIT 1`,
      [staff.id]
    );
    return res.rows[0] ?? null;
  }

  function formatCustomerSummary(c: CustomerVaultRow, keyHex: string, masked: boolean) {
    return {
      id: c.id,
      fullName: c.full_name,
      email: masked ? c.email_masked : safeDecrypt(c.email_enc, keyHex),
      emailMasked: c.email_masked,
      phone: masked ? (c.phone_masked ?? "") : c.phone_enc ? safeDecrypt(c.phone_enc, keyHex) : null,
      phoneMasked: c.phone_masked ?? "",
      masked,
      emailVerified: c.email_verified,
      phoneVerified: c.phone_verified,
      termsVersion: c.terms_version,
      termsAcceptedAtWib: formatDateWib(c.terms_accepted_at, true),
      themePreference: c.theme_preference,
      status: c.status,
      isDormant30Days: Date.now() - new Date(c.last_active_at).getTime() >= 30 * 86_400_000,
      lastActiveAt: new Date(c.last_active_at).toISOString(),
      lastActiveAtWib: formatDateWib(c.last_active_at, true),
      createdAtWib: formatDateWib(c.created_at, true),
    };
  }

  const denyCustomerPiiMutation = async (req: FastifyRequest, reply: FastifyReply) => {
    // Unauthorized role (ordinary_admin) receives 403 prior to method check; dev/manager receive 405.
    const { staff } = await requireManagerOrDev(req, reply);
    const params = req.params as { "*"?: string };
    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_MUTATION_BLOCKED",
      targetType: "customer_pii",
      targetId: params?.["*"] || "directory",
      afterJson: { method: req.method, status: 405, outcome: "HTTP 405 Denied" },
      ipSummary: summarizeIp(req.ip),
      reason: "Attempted mutation rejected by immutable read-only guard",
    });
    reply.header("Allow", "GET");
    throw new AppError(
      405,
      "METHOD_NOT_ALLOWED",
      "Customer PII Vault is strictly read-only; mutations are forbidden"
    );
  };
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/customers",
    handler: denyCustomerPiiMutation,
  });
  app.route({
    method: ["POST", "PUT", "PATCH", "DELETE"],
    url: "/api/ops/dev/customers/*",
    handler: denyCustomerPiiMutation,
  });

  app.get("/api/ops/dev/customers", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const query = parseOrThrow(PiiVaultListQuerySchema, req.query ?? {});
    const activeGrant = await findActiveBreakGlassGrant(staff);
    let scopedCustomerId: string | null = null;
    const grantId: string | null = activeGrant?.id ?? null;

    if (staff.role === "admin_manager") {
      if (!activeGrant) {
        throw new AppError(
          403,
          "PII_ACCESS_REQUIRED",
          "Active Developer break-glass grant is required to view Customer PII"
        );
      }
      if (activeGrant.scope === "single_customer") {
        scopedCustomerId = activeGrant.target_customer_id;
        if (!scopedCustomerId) {
          throw new AppError(403, "PII_SCOPE_DENIED", "Invalid single-customer grant scope");
        }
      }
    }

    const params: unknown[] = [];
    const where: string[] = [];

    if (scopedCustomerId) {
      params.push(scopedCustomerId);
      where.push(`u.id = $${params.length}`);
    }
    if (query.targetCustomerId && query.targetCustomerId.length > 0) {
      params.push(query.targetCustomerId);
      where.push(`u.id = ANY($${params.length}::text[])`);
    }
    if (query.status && query.status.length > 0) {
      const statusClauses: string[] = [];
      if (query.status.includes("active")) {
        statusClauses.push("(u.status = 'active' AND u.last_active_at > NOW() - INTERVAL '30 days')");
      }
      if (query.status.includes("dormant")) {
        statusClauses.push("(u.last_active_at <= NOW() - INTERVAL '30 days')");
      }
      if (query.status.includes("suspended")) {
        statusClauses.push("(u.status = 'suspended')");
      }
      if (query.status.includes("anonymized")) {
        statusClauses.push("(u.status = 'anonymized')");
      }
      if (statusClauses.length > 0) {
        where.push(`(${statusClauses.join(" OR ")})`);
      }
    }
    if (query.verification && query.verification.length > 0) {
      const verClauses: string[] = [];
      if (query.verification.includes("email_verified")) verClauses.push("u.email_verified = TRUE");
      if (query.verification.includes("email_unverified")) verClauses.push("u.email_verified = FALSE");
      if (query.verification.includes("phone_verified")) verClauses.push("u.phone_verified = TRUE");
      if (query.verification.includes("phone_unverified")) verClauses.push("u.phone_verified = FALSE");
      if (verClauses.length > 0) {
        where.push(`(${verClauses.join(" OR ")})`);
      }
    }
    if (query.province && query.province.length > 0) {
      params.push(query.province);
      where.push(
        `EXISTS (SELECT 1 FROM commerce.customer_addresses ca WHERE ca.user_id = u.id AND ca.province = ANY($${params.length}::text[]))`
      );
    }
    if (query.orderActivity && query.orderActivity.length > 0) {
      const wantsWith = query.orderActivity.includes("with_orders");
      const wantsWithout = query.orderActivity.includes("no_orders");
      if (wantsWith && !wantsWithout) {
        where.push("EXISTS (SELECT 1 FROM commerce.orders co WHERE co.user_id = u.id)");
      } else if (wantsWithout && !wantsWith) {
        where.push("NOT EXISTS (SELECT 1 FROM commerce.orders co WHERE co.user_id = u.id)");
      }
    }
    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(u.id ILIKE $${params.length} ESCAPE '\\' OR u.full_name ILIKE $${params.length} ESCAPE '\\' OR u.email_masked ILIKE $${params.length} ESCAPE '\\' OR COALESCE(u.phone_masked, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const [res, provRes] = await Promise.all([
      deps.pool.query<
        CustomerVaultRow & {
          order_count: number;
          provinces: string[] | null;
        }
      >(
        `SELECT u.id, u.full_name, u.email_enc, u.email_masked, u.phone_enc, u.phone_masked,
                u.email_verified, u.phone_verified, u.terms_version, u.terms_accepted_at,
                u.theme_preference, u.status, u.last_active_at, u.created_at,
                (SELECT COUNT(*)::int FROM commerce.orders co WHERE co.user_id = u.id) AS order_count,
                (SELECT ARRAY_AGG(DISTINCT ca.province) FROM commerce.customer_addresses ca WHERE ca.user_id = u.id) AS provinces
         FROM auth_customer.users u
         ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY u.created_at DESC
         LIMIT 100`,
        params
      ),
      deps.pool.query<{ province: string }>(
        "SELECT DISTINCT province FROM commerce.customer_addresses WHERE province IS NOT NULL AND province <> '' ORDER BY province ASC LIMIT 50"
      ),
    ]);

    const masked = !activeGrant;
    if (res.rows.length > 0 && (staff.role === "admin_manager" || staff.role === "developer")) {
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_RECORD_VIEWED",
        targetType: "customer_pii",
        targetId: scopedCustomerId ?? grantId ?? "directory",
        afterJson: { view: "list", grantId, masked, count: res.rows.length },
        ipSummary: summarizeIp(req.ip),
      });
    }

    return {
      readOnly: true,
      breakGlassActive: Boolean(activeGrant),
      activeGrant: activeGrant ? formatGrant(activeGrant) : null,
      scopedGrantId: grantId,
      availableProvinces: provRes.rows.map((p) => p.province),
      customers: res.rows.map((c) => ({
        ...formatCustomerSummary(c, deps.env.PII_ENCRYPTION_KEY_HEX, masked),
        orderCount: c.order_count ?? 0,
        provinces: (c.provinces ?? []).filter(Boolean),
      })),
    };
  });

  app.get<{ Params: { customerId: string } }>(
    "/api/ops/dev/customers/:customerId",
    async (req, reply) => {
      const { staff } = await requireManagerOrDev(req, reply);
      const { customerId } = req.params;
      const activeGrant = await findActiveBreakGlassGrant(staff);
      const grantId: string | null = activeGrant?.id ?? null;

      if (staff.role === "admin_manager") {
        if (!activeGrant) {
          throw new AppError(
            403,
            "PII_ACCESS_REQUIRED",
            "Active Developer break-glass grant is required to view Customer PII"
          );
        }
        if (activeGrant.scope === "single_customer" && activeGrant.target_customer_id !== customerId) {
          throw new AppError(
            403,
            "PII_SCOPE_DENIED",
            "Active single_customer grant does not permit viewing this customer"
          );
        }
      }

      const [custRes, addrRes, sessRes, ordersRes] = await Promise.all([
        deps.pool.query<CustomerVaultRow>(
          `SELECT id, full_name, email_enc, email_masked, phone_enc, phone_masked,
                  email_verified, phone_verified, terms_version, terms_accepted_at,
                  theme_preference, status, last_active_at, created_at
           FROM auth_customer.users
           WHERE id = $1 LIMIT 1`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          label: string;
          recipient_name_enc: string;
          recipient_phone_enc: string;
          province: string;
          city: string;
          district: string;
          postal_code: string;
          street_address_enc: string;
          latitude_enc: string;
          longitude_enc: string;
          is_default: boolean;
        }>(
          `SELECT id, label, recipient_name_enc, recipient_phone_enc, province, city, district,
                  postal_code, street_address_enc, latitude_enc, longitude_enc, is_default
           FROM commerce.customer_addresses
           WHERE user_id = $1
           ORDER BY is_default DESC, created_at DESC`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          device_label: string;
          ip_summary: string;
          last_active_at: Date;
          revoked_at: Date | null;
          created_at: Date;
        }>(
          `SELECT id, device_label, ip_summary, last_active_at, revoked_at, created_at
           FROM auth_customer.sessions
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [customerId]
        ),
        deps.pool.query<{
          id: string;
          order_token: string;
          lookup_code: string;
          status: string;
          total_payment_idr: string;
          created_at: Date;
        }>(
          `SELECT id, order_token, lookup_code, status, total_payment_idr::text, created_at
           FROM commerce.orders
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [customerId]
        ),
      ]);

      const cust = custRes.rows[0];
      if (!cust) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer record not found");
      }

      const masked = !activeGrant;
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_RECORD_VIEWED",
        targetType: "customer_pii",
        targetId: cust.id,
        afterJson: { view: "detail", grantId, masked },
        ipSummary: summarizeIp(req.ip),
      });

      const keyHex = deps.env.PII_ENCRYPTION_KEY_HEX;
      return {
        readOnly: true,
        breakGlassActive: Boolean(activeGrant),
        customer: {
          ...formatCustomerSummary(cust, keyHex, masked),
          addresses: addrRes.rows.map((a) => ({
            id: a.id,
            label: a.label,
            recipientName: masked ? "***" : safeDecrypt(a.recipient_name_enc, keyHex),
            recipientPhone: masked ? "***" : safeDecrypt(a.recipient_phone_enc, keyHex),
            province: a.province,
            city: a.city,
            district: a.district,
            postalCode: a.postal_code,
            streetAddress: masked ? "[Masked — Break-Glass required]" : safeDecrypt(a.street_address_enc, keyHex),
            latitude: masked ? null : Number(safeDecrypt(a.latitude_enc, keyHex)),
            longitude: masked ? null : Number(safeDecrypt(a.longitude_enc, keyHex)),
            isDefault: a.is_default,
          })),
          recentSessions: sessRes.rows.map((s) => ({
            id: s.id,
            deviceLabel: s.device_label,
            ipSummary: s.ip_summary,
            lastActiveAtWib: formatDateWib(s.last_active_at, true),
            revoked: Boolean(s.revoked_at),
            createdAtWib: formatDateWib(s.created_at, true),
          })),
          recentOrders: ordersRes.rows.map((o) => ({
            id: o.id,
            orderToken: o.order_token,
            lookupCode: o.lookup_code,
            status: o.status,
            totalPaymentIdr: Number(o.total_payment_idr),
            createdAtWib: formatDateWib(o.created_at, true),
          })),
        },
      };
    }
  );

  // Break-glass request & grant lifecycle
  app.post("/api/ops/pii/request", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager"],
    });
    const body = parseOrThrow(PiiBreakGlassRequestSchema, req.body);

    if (body.scope === "single_customer" && body.targetCustomerId) {
      const exists = await deps.pool.query(
        "SELECT id FROM auth_customer.users WHERE id = $1 LIMIT 1",
        [body.targetCustomerId]
      );
      if (!exists.rowCount) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Target customer not found");
      }
    }

    const grantId = `pii_${generateNonSequentialId(18)}`;
    const ins = await deps.pool.query<PiiGrantRow>(
      `INSERT INTO ops.pii_breakglass_grants (
         id, requested_by_manager_id, scope, target_customer_id, reason, status
       ) VALUES ($1,$2,$3,$4,$5,'pending')
       RETURNING *`,
      [
        grantId,
        staff.id,
        body.scope,
        body.scope === "single_customer" ? body.targetCustomerId! : null,
        body.reason,
      ]
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_REQUESTED",
      targetType: "pii_grant",
      targetId: grantId,
      afterJson: {
        scope: body.scope,
        targetCustomerId: body.targetCustomerId ?? null,
        durationMinutes: body.durationMinutes,
      },
      ipSummary: summarizeIp(req.ip),
      reason: body.reason,
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "role:developer",
      category: "pii_vault",
      eventType: "PII_ACCESS_REQUESTED",
      title: "PII Break-Glass Access Requested",
      body: `${staff.full_name} requested ${body.scope} read-only PII access (${body.durationMinutes}m).`,
      linkPath: "/dev/customers",
      metadata: { grantId, scope: body.scope, requesterId: staff.id },
    });

    await deps.pool.query(
      `INSERT INTO commerce.notifications (id, recipient_type, recipient_id, event_type, title, body, link_path)
       VALUES ($1,'staff','role:developer','PII_ACCESS_REQUESTED',$2,$3,'/dev/customers')`,
      [
        `ntf_${generateNonSequentialId(18)}`,
        "PII Break-Glass Access Requested",
        `${staff.full_name} requested ${body.scope} read-only PII access (${body.durationMinutes}m).`,
      ]
    );

    return reply.status(201).send({ grant: formatGrant(ins.rows[0]!) });
  });

  app.get("/api/ops/pii/grants", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const res =
      staff.role === "developer"
        ? await deps.pool.query<PiiGrantRow>(
            "SELECT * FROM ops.pii_breakglass_grants ORDER BY created_at DESC LIMIT 50"
          )
        : await deps.pool.query<PiiGrantRow>(
            `SELECT * FROM ops.pii_breakglass_grants
             WHERE requested_by_manager_id = $1
             ORDER BY created_at DESC LIMIT 50`,
            [staff.id]
          );
    return { grants: res.rows.map(formatGrant) };
  });

  app.get("/api/ops/dev/pii/grants", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await deps.pool.query<PiiGrantRow>(
      "SELECT * FROM ops.pii_breakglass_grants ORDER BY created_at DESC LIMIT 100"
    );
    return { grants: res.rows.map(formatGrant) };
  });

  async function revokePiiGrant(req: FastifyRequest, actor: StaffAccountRow, grantId: string) {
    const res = await deps.pool.query<PiiGrantRow>(
      `UPDATE ops.pii_breakglass_grants
       SET status = 'revoked', revoked_at = NOW()
       WHERE id = $1 AND status IN ('pending','active')
       RETURNING *`,
      [grantId]
    );
    const revoked = res.rows[0];
    if (!revoked) {
      throw new AppError(404, "GRANT_NOT_FOUND", "Active or pending PII grant not found");
    }

    await appendAuditLog(deps.pool, {
      actorId: actor.id,
      actorRole: actor.role,
      eventType: "PII_ACCESS_REVOKED",
      targetType: "pii_grant",
      targetId: revoked.id,
      afterJson: { status: "revoked", scope: revoked.scope },
      ipSummary: summarizeIp(req.ip),
    });

    await deps.notifications.sendEmail({
      to: actor.email,
      subject: "Security Alert: PII Break-Glass Grant Revoked",
      text: `PII grant ${revoked.id} (${revoked.scope}) was revoked by ${actor.full_name} at ${formatDateWib(new Date(), true)}.`,
    });

    return { grant: formatGrant(revoked) };
  }

  app.post("/api/ops/dev/pii/toggle", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const rawBody = req.body as Record<string, unknown> | undefined;

    if (rawBody?.action === "revoke") {
      const parsedRevoke = parseOrThrow(PiiRevokeBodySchema, rawBody);
      return revokePiiGrant(req, staff, parsedRevoke.grantId);
    }

    // Step 2 gate BEFORE TOTP consumption so a wrong/missing token returns 422 without burning a TOTP step.
    assertTypedConfirmation(extractTypedConfirmationToken(req), "GRANT-PII-ACCESS");

    // Developer self-session 3-step Break-Glass (no pending manager request required)
    if (rawBody?.selfSession === true) {
      const parsedSelf = parseOrThrow(PiiSelfBreakGlassSchema, rawBody);
      if (parsedSelf.scope === "single_customer" && !parsedSelf.targetCustomerId) {
        throw new AppError(422, "TARGET_CUSTOMER_REQUIRED", "single_customer grant requires targetCustomerId");
      }
      await verifyAndConsumeStaffTotp(deps, staff, parsedSelf.totpCode);
      const grantId = `pii_${generateNonSequentialId(18)}`;
      const ins = await deps.pool.query<PiiGrantRow>(
        `INSERT INTO ops.pii_breakglass_grants (
           id, requested_by_manager_id, approved_by_developer_id, scope, target_customer_id,
           reason, status, granted_at, expires_at
         ) VALUES ($1,$2,$2,$3,$4,$5,'active',NOW(),NOW() + make_interval(mins => $6::int))
         RETURNING *`,
        [
          grantId,
          staff.id,
          parsedSelf.scope,
          parsedSelf.scope === "single_customer" ? parsedSelf.targetCustomerId! : null,
          parsedSelf.reason,
          parsedSelf.durationMinutes,
        ]
      );
      const active = ins.rows[0]!;
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_ACCESS_GRANTED",
        targetType: "pii_grant",
        targetId: active.id,
        afterJson: {
          mode: "self_session",
          status: "active",
          scope: active.scope,
          durationMinutes: parsedSelf.durationMinutes,
          expiresAt: active.expires_at ? new Date(active.expires_at).toISOString() : null,
        },
        ipSummary: summarizeIp(req.ip),
        reason: parsedSelf.reason,
      });
      return { grant: formatGrant(active) };
    }

    const parsed = parseOrThrow(PiiBreakGlassGrantSchema, rawBody);
    const grantRes = await deps.pool.query<PiiGrantRow>(
      "SELECT * FROM ops.pii_breakglass_grants WHERE id = $1 LIMIT 1",
      [parsed.grantId]
    );
    const existing = grantRes.rows[0];
    if (!existing) {
      throw new AppError(404, "GRANT_NOT_FOUND", "PII access request not found");
    }
    if (existing.status !== "pending") {
      throw new AppError(409, "GRANT_NOT_PENDING", `Grant cannot be activated from status ${existing.status}`);
    }
    if (existing.scope !== parsed.scope) {
      throw new AppError(422, "SCOPE_MISMATCH", "Grant scope does not match requested scope");
    }
    if (existing.scope === "single_customer" && !existing.target_customer_id) {
      throw new AppError(422, "TARGET_CUSTOMER_REQUIRED", "single_customer grant requires targetCustomerId");
    }

    // Step 3 gate: fresh unused live 6-digit TOTP with Redis 30s replay block (409 REPLAYED_TOTP).
    await verifyAndConsumeStaffTotp(deps, staff, parsed.totpCode);

    const upd = await deps.pool.query<PiiGrantRow>(
      `UPDATE ops.pii_breakglass_grants
       SET status = 'active',
           approved_by_developer_id = $2,
           granted_at = NOW(),
           expires_at = NOW() + make_interval(mins => $3::int)
       WHERE id = $1
       RETURNING *`,
      [existing.id, staff.id, parsed.durationMinutes]
    );
    const active = upd.rows[0]!;

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_GRANTED",
      targetType: "pii_grant",
      targetId: active.id,
      afterJson: {
        status: "active",
        scope: active.scope,
        targetCustomerId: active.target_customer_id,
        durationMinutes: parsed.durationMinutes,
        expiresAt: active.expires_at ? new Date(active.expires_at).toISOString() : null,
      },
      ipSummary: summarizeIp(req.ip),
    });

    await deps.notifications.sendEmail({
      to: staff.email,
      subject: "Security Alert: PII Break-Glass Grant Activated",
      text: `PII grant ${active.id} (${active.scope}, ${parsed.durationMinutes}m) activated by ${staff.full_name} at ${formatDateWib(new Date(), true)}.`,
    });

    return { grant: formatGrant(active) };
  });

  app.post<{ Params: { grantId: string } }>(
    "/api/ops/dev/pii/grants/:grantId/revoke",
    async (req, reply) => {
      const { staff } = await requireDevOnly(req, reply);
      return revokePiiGrant(req, staff, req.params.grantId);
    }
  );

  // Vault Policies & PII-Free Immutable Access History (FR-add-15, BUG-160-06)
  app.get("/api/ops/dev/pii/policies", async (req, reply) => {
    await requireDevOnly(req, reply);
    const res = await readSetting("vault_policies", VaultPoliciesSchema, DEFAULT_VAULT_POLICIES);
    return { policies: res.value, updatedAt: res.updatedAt };
  });

  app.patch("/api/ops/dev/pii/policies", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "VAULT-POLICIES");
    const next = parseOrThrow(VaultPoliciesSchema, req.body);
    const updatedAt = await upsertSetting("vault_policies", next, staff, "PII_POLICY_UPDATED", req.ip);
    return { policies: next, updatedAt };
  });

  async function queryPiiVaultAudit(query: z.infer<typeof PiiVaultAuditQuerySchema>) {
    const params: unknown[] = [];
    const conditions = [
      "(target_type IN ('customer_pii','pii_grant') OR (target_type = 'platform_settings' AND target_id = 'vault_policies') OR event_type LIKE 'PII_%')",
    ];
    if (query.category && query.category.length > 0) {
      const catClauses: string[] = [];
      if (query.category.includes("access_opened")) {
        catClauses.push("event_type IN ('PII_ACCESS_GRANTED','PII_ACCESS_REQUESTED')");
      }
      if (query.category.includes("policy_changes")) {
        catClauses.push("event_type IN ('PII_POLICY_UPDATED','PII_ACCESS_REVOKED')");
      }
      if (query.category.includes("record_views")) {
        catClauses.push("event_type = 'PII_RECORD_VIEWED'");
      }
      if (query.category.includes("blocked_405")) {
        catClauses.push("event_type = 'PII_MUTATION_BLOCKED'");
      }
      if (catClauses.length > 0) {
        conditions.push(`(${catClauses.join(" OR ")})`);
      }
    }
    if (query.eventType && query.eventType.length > 0) {
      params.push(query.eventType);
      conditions.push(`event_type = ANY($${params.length}::text[])`);
    }
    if (query.actorRole && query.actorRole.length > 0) {
      params.push(query.actorRole);
      conditions.push(`actor_role = ANY($${params.length}::text[])`);
    }
    if (query.outcome && query.outcome.length > 0) {
      const outClauses: string[] = [];
      if (query.outcome.includes("blocked")) {
        outClauses.push("event_type = 'PII_MUTATION_BLOCKED'");
      }
      if (query.outcome.includes("denied")) {
        outClauses.push("event_type = 'PII_ACCESS_DENIED'");
      }
      if (query.outcome.includes("allowed")) {
        outClauses.push("event_type NOT IN ('PII_MUTATION_BLOCKED','PII_ACCESS_DENIED')");
      }
      if (outClauses.length > 0) {
        conditions.push(`(${outClauses.join(" OR ")})`);
      }
    }
    if (query.targetId && query.targetId.length > 0) {
      params.push(query.targetId);
      conditions.push(`target_id = ANY($${params.length}::text[])`);
    }
    if (query.startDate) {
      params.push(`${query.startDate}T00:00:00+07:00`);
      conditions.push(`occurred_at >= $${params.length}::timestamptz`);
    }
    if (query.endDate) {
      params.push(`${query.endDate}T23:59:59.999+07:00`);
      conditions.push(`occurred_at <= $${params.length}::timestamptz`);
    }
    if (query.q && query.q.trim().length > 0) {
      params.push(`%${escapeLike(query.q.trim())}%`);
      conditions.push(
        `(event_type ILIKE $${params.length} ESCAPE '\\' OR actor_id ILIKE $${params.length} ESCAPE '\\' OR target_id ILIKE $${params.length} ESCAPE '\\' OR COALESCE(reason,'') ILIKE $${params.length} ESCAPE '\\')`
      );
    }
    const whereSql = conditions.join(" AND ");
    const countRes = await deps.pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.audit_logs WHERE ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.count ?? 0;
    const offset = (query.page - 1) * query.limit;
    const rowsRes = await deps.pool.query<AuditLogRow>(
      `SELECT id, occurred_at, actor_id, actor_role, event_type, target_type, target_id,
              before_json, after_json, ip_summary, reason
       FROM ops.audit_logs
       WHERE ${whereSql}
       ORDER BY occurred_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.limit, offset]
    );
    return { total, page: query.page, limit: query.limit, entries: rowsRes.rows.map(formatAuditEntry) };
  }

  app.get("/api/ops/dev/pii/audit", async (req, reply) => {
    await requireDevOnly(req, reply);
    const query = parseOrThrow(PiiVaultAuditQuerySchema, req.query ?? {});
    return queryPiiVaultAudit(query);
  });

  // Strictly PII-free audit metadata export (csv/html/pdf, zero raw unmasked emails or phones)
  app.get("/api/ops/dev/pii/audit/export", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const rawQuery = (req.query ?? {}) as Record<string, unknown>;
    const format = parseOrThrow(ExportFormatSchema, rawQuery.format);
    const query = parseOrThrow(PiiVaultAuditQuerySchema, { ...rawQuery, page: 1, limit: 200 });
    const data = await queryPiiVaultAudit(query);
    return sendFormattedAuditExport(reply, {
      format,
      baseFilename: "aus-pii-vault-access-log",
      title: "Alpha Operations — PII Vault Access Audit Log",
      subtitle: "Audit metadata only (zero raw unmasked emails, phones, or credentials)",
      headers: ["occurred_at_wib", "actor_id", "actor_role", "event_type", "target_type", "target_id", "reason"],
      rows: data.entries.map((e) => [
        e.occurredAtWib,
        e.actorId,
        e.actorRole,
        e.eventType,
        e.targetType,
        e.targetId,
        e.reason ?? "",
      ]),
      actor: staff,
      auditEventType: "PII_AUDIT_EXPORTED",
      auditTargetType: "customer_pii",
      auditTargetPrefix: "pii_exp",
      ip: req.ip,
      linkPath: "/dev/customers",
      footerNote: "Strict PII-free export: contains audit metadata only, zero unmasked emails, phones, or tokens.",
      notificationScope: "role:developer",
    });
  });

  // =========================================================
  // v1.8.0 FR-180-15: Masked Customer Search for PII Break-Glass Request Selection
  // Strictly Admin Manager & Developer (Basic Admin -> 403). NEVER decrypts PII.
  // =========================================================
  app.get("/api/ops/pii/customers/search", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const query = parseOrThrow(PiiCustomerSearchQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.q && query.q.length > 0) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(u.id ILIKE $${params.length} ESCAPE '\\' OR u.full_name ILIKE $${params.length} ESCAPE '\\' OR u.email_masked ILIKE $${params.length} ESCAPE '\\' OR COALESCE(u.phone_masked, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }
    if (query.status === "dormant") {
      where.push("u.last_active_at <= NOW() - INTERVAL '30 days'");
    } else if (query.status === "active") {
      where.push("u.status = 'active' AND u.last_active_at > NOW() - INTERVAL '30 days'");
    } else if (query.status === "suspended") {
      where.push("u.status = 'suspended'");
    }

    const havingSql =
      query.orderActivity === "with_orders"
        ? "HAVING COUNT(o.id) > 0"
        : query.orderActivity === "no_orders"
          ? "HAVING COUNT(o.id) = 0"
          : "";

    const orderBy =
      query.sort === "newest"
        ? "u.created_at DESC"
        : query.sort === "last_active"
          ? "u.last_active_at DESC"
          : query.sort === "orders"
            ? "order_count DESC, u.full_name ASC"
            : "u.full_name ASC";

    params.push(query.limit);
    const res = await deps.pool.query<{
      id: string;
      full_name: string;
      email_masked: string;
      phone_masked: string | null;
      status: string;
      last_active_at: Date;
      created_at: Date;
      order_count: number;
    }>(
      `SELECT u.id, u.full_name, u.email_masked, u.phone_masked, u.status,
              u.last_active_at, u.created_at, COUNT(o.id)::int AS order_count
       FROM auth_customer.users u
       LEFT JOIN commerce.orders o ON o.user_id = u.id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       GROUP BY u.id
       ${havingSql}
       ORDER BY ${orderBy}
       LIMIT $${params.length}`,
      params
    );

    return {
      masked: true,
      customers: res.rows.map((c) => ({
        id: c.id,
        fullName: c.full_name,
        emailMasked: c.email_masked,
        phoneMasked: c.phone_masked ?? "",
        status: c.status,
        orderCount: c.order_count,
        isDormant30Days: Date.now() - new Date(c.last_active_at).getTime() >= 30 * 86_400_000,
        lastActiveAt: new Date(c.last_active_at).toISOString(),
        lastActiveAtWib: formatDateWib(c.last_active_at, true),
      })),
    };
  });

  // =========================================================
  // v1.7.0 Wave 5 (3A / FR-add-17): ops.pii_access_requests queue
  // Admin Manager requests timed access -> Developer bell -> Approve/Deny/Revoke
  // =========================================================
  interface PiiAccessRequestRow {
    id: string;
    requester_staff_id: string;
    requester_name?: string | null;
    requester_email?: string | null;
    scope: "single_customer" | "full_directory";
    target_customer_id: string | null;
    target_customer_name?: string | null;
    target_customer_email_masked?: string | null;
    reason: string;
    duration_minutes: number;
    status: "pending" | "approved" | "denied" | "revoked" | "expired";
    reviewed_by_staff_id: string | null;
    reviewer_name?: string | null;
    review_note: string | null;
    expires_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }

  function formatAccessRequest(r: PiiAccessRequestRow) {
    const expired =
      r.status === "approved" && r.expires_at !== null && new Date(r.expires_at).getTime() <= Date.now();
    return {
      id: r.id,
      requesterStaffId: r.requester_staff_id,
      requesterName: r.requester_name ?? r.requester_staff_id,
      requesterEmail: r.requester_email ?? null,
      scope: r.scope ?? "full_directory",
      targetCustomerId: r.target_customer_id ?? null,
      targetCustomerName: r.target_customer_name ?? null,
      targetCustomerEmailMasked: r.target_customer_email_masked ?? null,
      reason: r.reason,
      durationMinutes: r.duration_minutes,
      status: expired ? "expired" : r.status,
      reviewedByStaffId: r.reviewed_by_staff_id,
      reviewerName: r.reviewer_name ?? null,
      reviewNote: r.review_note,
      expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
      expiresAtWib: r.expires_at ? formatDateWib(r.expires_at, true) : null,
      createdAt: new Date(r.created_at).toISOString(),
      createdAtWib: formatDateWib(r.created_at, true),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  app.get("/api/ops/pii/requests", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const reqQuerySchema = z.object({
      status: multiQueryEnumSchema(z.enum(["pending", "approved", "rejected", "expired", "revoked"])),
      scope: multiQueryEnumSchema(z.enum(["single_customer", "all_customers"])),
      targetCustomerId: multiQueryEnumSchema(z.string().trim().min(1).max(64)),
    });
    const query = parseOrThrow(reqQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const conditions: string[] = [];
    if (staff.role !== "developer") {
      params.push(staff.id);
      conditions.push(`r.requester_staff_id = $${params.length}`);
    }
    if (query.status && query.status.length > 0) {
      params.push(query.status);
      conditions.push(`r.status = ANY($${params.length}::text[])`);
    }
    if (query.scope && query.scope.length > 0) {
      params.push(query.scope);
      conditions.push(`r.scope = ANY($${params.length}::text[])`);
    }
    if (query.targetCustomerId && query.targetCustomerId.length > 0) {
      params.push(query.targetCustomerId);
      conditions.push(`r.target_customer_id = ANY($${params.length}::text[])`);
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const res = await deps.pool.query<PiiAccessRequestRow>(
      `SELECT r.*, req_s.full_name AS requester_name, req_s.email AS requester_email,
              rev_s.full_name AS reviewer_name,
              cu.full_name AS target_customer_name, cu.email_masked AS target_customer_email_masked
       FROM ops.pii_access_requests r
       LEFT JOIN auth_staff.staff_accounts req_s ON req_s.id = r.requester_staff_id
       LEFT JOIN auth_staff.staff_accounts rev_s ON rev_s.id = r.reviewed_by_staff_id
       LEFT JOIN auth_customer.users cu ON cu.id = r.target_customer_id
       ${whereSql}
       ORDER BY r.created_at DESC
       LIMIT 100`,
      params
    );
    return { requests: res.rows.map(formatAccessRequest) };
  });

  app.post("/api/ops/pii/requests", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "REQUEST-PII-ACCESS");
    const body = parseOrThrow(BreakGlassRequestCreateSchema, req.body);

    let targetCustomerName: string | null = null;
    let targetCustomerEmailMasked: string | null = null;
    if (body.scope === "single_customer") {
      if (!body.targetCustomerId) {
        throw new AppError(
          422,
          "TARGET_CUSTOMER_REQUIRED",
          "Select a target customer when requesting single_customer PII access"
        );
      }
      const exists = await deps.pool.query<{ id: string; full_name: string; email_masked: string }>(
        "SELECT id, full_name, email_masked FROM auth_customer.users WHERE id = $1 LIMIT 1",
        [body.targetCustomerId]
      );
      if (!exists.rows[0]) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Target customer not found");
      }
      targetCustomerName = exists.rows[0].full_name;
      targetCustomerEmailMasked = exists.rows[0].email_masked;
    }

    const reqId = `preq_${generateNonSequentialId(16)}`;
    const persistedTargetId = body.scope === "single_customer" ? body.targetCustomerId! : null;
    const ins = await deps.pool.query<PiiAccessRequestRow>(
      `INSERT INTO ops.pii_access_requests (
         id, requester_staff_id, scope, target_customer_id, reason, duration_minutes, status
       ) VALUES ($1,$2,$3,$4,$5,$6,'pending')
       RETURNING *`,
      [reqId, staff.id, body.scope, persistedTargetId, body.reason, body.durationMinutes]
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_REQUESTED",
      targetType: "pii_grant",
      targetId: reqId,
      afterJson: {
        durationMinutes: body.durationMinutes,
        scope: body.scope,
        targetCustomerId: persistedTargetId,
        status: "pending",
      },
      ipSummary: summarizeIp(req.ip),
      reason: body.reason,
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "role:developer",
      category: "pii_vault",
      eventType: "PII_ACCESS_REQUESTED",
      title: "PII Break-Glass Access Requested",
      body: `${staff.full_name} requested ${body.scope} (${body.durationMinutes}m) read-only PII access.`,
      linkPath: "/dev/customers",
      metadata: {
        requestId: reqId,
        requesterStaffId: staff.id,
        durationMinutes: body.durationMinutes,
        scope: body.scope,
        targetCustomerId: persistedTargetId,
      },
    });

    return reply.status(201).send({
      request: formatAccessRequest({
        ...ins.rows[0]!,
        requester_name: staff.full_name,
        requester_email: staff.email,
        target_customer_name: targetCustomerName,
        target_customer_email_masked: targetCustomerEmailMasked,
      }),
    });
  });

  app.post<{ Params: { id: string } }>("/api/ops/pii/requests/:id/approve", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "GRANT-PII-ACCESS");
    const body = parseOrThrow(BreakGlassApproveSchema, req.body ?? {});

    // /ponytail-review #1: Enrolled TOTP is REQUIRED unconditionally before approving Break-Glass access.
    if (staff.totp_enabled) {
      if (!body.totpCode) {
        throw new AppError(
          422,
          "TOTP_REQUIRED",
          "A valid 6-digit Google Authenticator TOTP code is required to approve PII access"
        );
      }
      await verifyAndConsumeStaffTotp(deps, staff, body.totpCode);
    }

    const client = await deps.pool.connect();
    let updated: PiiAccessRequestRow;
    try {
      await client.query("BEGIN");
      const existingRes = await client.query<PiiAccessRequestRow>(
        "SELECT * FROM ops.pii_access_requests WHERE id = $1 FOR UPDATE",
        [req.params.id]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new AppError(404, "REQUEST_NOT_FOUND", "PII access request not found");
      }
      if (existing.status !== "pending") {
        throw new AppError(409, "REQUEST_NOT_PENDING", `Cannot approve request in status "${existing.status}"`);
      }

      // /ponytail-review #2: Bind grant strictly to the request's persisted scope & target_customer_id.
      const effectiveScope = existing.scope;
      const effectiveTargetId =
        effectiveScope === "single_customer" ? existing.target_customer_id : null;
      if (effectiveScope === "single_customer" && !effectiveTargetId) {
        throw new AppError(
          422,
          "TARGET_CUSTOMER_REQUIRED",
          "single_customer PII request is missing targetCustomerId"
        );
      }

      const upd = await client.query<PiiAccessRequestRow>(
        `UPDATE ops.pii_access_requests
         SET status = 'approved',
             reviewed_by_staff_id = $2,
             review_note = $3,
             expires_at = NOW() + make_interval(mins => $4::int),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [existing.id, staff.id, body.reviewNote ?? "Approved by Developer", existing.duration_minutes]
      );
      updated = upd.rows[0]!;

      await client.query(
        `INSERT INTO ops.pii_breakglass_grants (
           id, requested_by_manager_id, approved_by_developer_id, scope, target_customer_id,
           reason, status, granted_at, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'active',NOW(),$7)
         ON CONFLICT (id) DO UPDATE SET
           status = 'active',
           approved_by_developer_id = EXCLUDED.approved_by_developer_id,
           scope = EXCLUDED.scope,
           target_customer_id = EXCLUDED.target_customer_id,
           granted_at = NOW(),
           expires_at = EXCLUDED.expires_at,
           revoked_at = NULL`,
        [
          existing.id,
          existing.requester_staff_id,
          staff.id,
          effectiveScope,
          effectiveTargetId,
          existing.reason,
          updated.expires_at,
        ]
      );

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_ACCESS_GRANTED",
        targetType: "pii_grant",
        targetId: existing.id,
        beforeJson: { status: "pending" },
        afterJson: {
          status: "approved",
          requesterStaffId: existing.requester_staff_id,
          durationMinutes: existing.duration_minutes,
          scope: effectiveScope,
          targetCustomerId: effectiveTargetId,
          expiresAt: updated.expires_at ? new Date(updated.expires_at).toISOString() : null,
        },
        ipSummary: summarizeIp(req.ip),
        reason: body.reviewNote ?? existing.reason,
      });

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await emitOpsNotification(deps.pool, {
      recipientScope: "staff",
      recipientStaffId: updated.requester_staff_id,
      category: "pii_vault",
      eventType: "PII_ACCESS_GRANTED",
      title: "PII Break-Glass Request Approved",
      body: `Developer approved ${updated.duration_minutes}m timed read-only access (${updated.scope}).`,
      linkPath: "/admin/pii-requests",
      metadata: {
        requestId: updated.id,
        scope: updated.scope,
        targetCustomerId: updated.target_customer_id,
        expiresAt: updated.expires_at,
      },
    }).catch(() => undefined);

    return { request: formatAccessRequest({ ...updated, reviewer_name: staff.full_name }) };
  });

  app.post<{ Params: { id: string } }>("/api/ops/pii/requests/:id/deny", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);
    const body = parseOrThrow(BreakGlassDenySchema, req.body);

    const res = await deps.pool.query<PiiAccessRequestRow>(
      `UPDATE ops.pii_access_requests
       SET status = 'denied',
           reviewed_by_staff_id = $2,
           review_note = $3,
           updated_at = NOW()
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [req.params.id, staff.id, body.reviewNote]
    );
    const updated = res.rows[0];
    if (!updated) {
      throw new AppError(404, "REQUEST_NOT_FOUND", "Pending PII access request not found");
    }

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "PII_ACCESS_DENIED",
      targetType: "pii_grant",
      targetId: updated.id,
      beforeJson: { status: "pending" },
      afterJson: { status: "denied", reviewNote: body.reviewNote },
      ipSummary: summarizeIp(req.ip),
      reason: body.reviewNote,
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "staff",
      recipientStaffId: updated.requester_staff_id,
      category: "pii_vault",
      eventType: "PII_ACCESS_DENIED",
      title: "PII Break-Glass Request Denied",
      body: `Developer denied request: ${body.reviewNote}`,
      linkPath: "/admin/pii-requests",
      metadata: { requestId: updated.id },
    }).catch(() => undefined);

    return { request: formatAccessRequest({ ...updated, reviewer_name: staff.full_name }) };
  });

  app.post<{ Params: { id: string } }>("/api/ops/pii/requests/:id/revoke", async (req, reply) => {
    const { staff } = await requireDevOnly(req, reply);

    const client = await deps.pool.connect();
    let updated: PiiAccessRequestRow;
    try {
      await client.query("BEGIN");
      const res = await client.query<PiiAccessRequestRow>(
        `UPDATE ops.pii_access_requests
         SET status = 'revoked',
             reviewed_by_staff_id = $2,
             updated_at = NOW()
         WHERE id = $1 AND status IN ('pending', 'approved')
         RETURNING *`,
        [req.params.id, staff.id]
      );
      const row = res.rows[0];
      if (!row) {
        throw new AppError(404, "REQUEST_NOT_FOUND", "Pending or approved PII access request not found");
      }
      updated = row;

      await client.query(
        `UPDATE ops.pii_breakglass_grants
         SET status = 'revoked', revoked_at = NOW()
         WHERE id = $1 AND status IN ('pending', 'active')`,
        [updated.id]
      );

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PII_ACCESS_REVOKED",
        targetType: "pii_grant",
        targetId: updated.id,
        afterJson: { status: "revoked" },
        ipSummary: summarizeIp(req.ip),
      });

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return { request: formatAccessRequest({ ...updated, reviewer_name: staff.full_name }) };
  });
}
