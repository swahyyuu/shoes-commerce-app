import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  MoreVertical,
  Plus,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { PiiAccessScope, StaffRole } from "@aus/shared/contracts/common";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { CourierLogo } from "@common/components/CourierLogo";
import { CourierExternalApiSection } from "../components/CourierExternalApiSection";
import { ChatAutoReplySection } from "../components/ChatAutoReplySection";
import { formatDateWib, formatIdr } from "@common/format";
import {
  alphaInputProps,
  decimalInputProps,
  numericInputProps,
  sanitizeAlphaInput,
  sanitizeDecimalInput,
  sanitizeNumericInput,
} from "@common/utils/inputGuards";
import {
  DEFAULT_COUPON_SETTINGS,
  DEFAULT_PROMO_RULES,
  DEFAULT_RETURN_POLICY,
  DEFAULT_SHIPPING_RULES,
  DEFAULT_SHOE_BOX,
  OPS_CUSTOMER_PII_DETAILS,
  type ActivePiiGrant,
  type DefaultShoeBox,
  type OpsCourier,
  type OpsCustomerPiiDetail,
  type OpsStaffMember,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import {
  canManageStaffTarget,
  createAuditEntry,
  mutateStaffAccountMock,
  updateFeeConfigMock,
} from "../services/opsApi";
import { opsLiveApi, type LiveAuditEntry } from "../services/liveClient";
import { ExportFormatMenu, type ExportFormat } from "../components/ExportFormatMenu";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  parseMultiParam,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { PiiBreakGlassModal } from "../components/PiiBreakGlassModal";
import { PasswordGuidanceInput, evaluateStaffPassword } from "../components/PasswordGuidanceInput";
import { useDialogFocusTrap } from "../components/useDialogFocusTrap";
import { buildCsv, downloadCsvFile } from "../utils/csv";
import {
  buildPrintableHtmlReport,
  buildSimplePdfBlob,
  downloadBlobFile,
} from "../utils/reportExport";
import {
  countLiveCheckoutCouriers,
  formatMinutesSeconds,
  formatStaffRoleLabel,
  getCourierLifecycleMeta,
  getCourierLifecycleStatus,
  getStaffInitials,
  hasUnpublishedCourierChanges,
  maskEmailForVault,
  maskPhoneForVault,
  validateBulkRateUpdates,
} from "../utils/opsHelpers";

const DEFAULT_STAFF_RULES = {
  requireTotpForNewStaff: false,
  inviteExpiryHours: 24,
  idleTimeoutMinutes: 30,
  allowManagerSuspendOrdinary: true,
  allowManagerResetTotp: true,
};

const DEFAULT_ADMIN_POLICIES = {
  developerIdleTimeoutMinutes: 15,
  requireTypedConfirmForRoleChange: true,
  blockSelfSuspension: true,
  blockSelfRoleStrip: true,
  sessionRevokeOnTotpReset: true,
};

const DEFAULT_TAX_RULES = {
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

const DEFAULT_CHAT_SETTINGS = {
  autoCloseInactiveDays: 30,
  defaultAssignmentMode: "manual" as "manual" | "round_robin",
  requireProductContext: true,
  greetingMessage: "Hi! An Alpha Operations specialist will reply shortly.",
};

const DEFAULT_TICKET_SETTINGS = {
  defaultPriority: "normal" as "low" | "normal" | "high" | "urgent",
  slaFirstResponseMinutes: 30,
  slaResolutionHours: 24,
  allowCustomerAttachments: true,
};

interface FeeHistoryItem {
  id: string;
  occurredAt: string;
  occurredAtWib: string;
  changedBy: string;
  actorRole: string;
  settingChanged: string;
  previousValue: string;
  newValue: string;
  changeReason: string;
  authTokenTag: string;
  bucket: "tax_updates" | "service_charges" | "status_toggles";
}

interface BreakGlassRequestItem {
  id: string;
  requesterStaffId: string;
  requesterName: string;
  reason: string;
  durationMinutes: number;
  status: "pending" | "approved" | "denied" | "revoked" | "expired";
  reviewerName: string | null;
  reviewNote: string | null;
  expiresAt: string | null;
  createdAt: string;
  scope?: PiiAccessScope;
  targetCustomerId?: string | null;
  targetCustomerName?: string | null;
  targetCustomerEmailMasked?: string | null;
}

const STATIC_AUDIT_EVENT_OPTIONS: Record<
  | "orders"
  | "products"
  | "flash_sales"
  | "coupons"
  | "tickets"
  | "returns"
  | "couriers"
  | "chats"
  | "all",
  Array<{ value: string; label: string }>
> = {
  orders: [
    { value: "ORDER_STATUS_UPDATED", label: "Order Status Updated" },
    { value: "ORDER_SHIPPED", label: "Order Shipped" },
    { value: "ORDER_CANCELLED", label: "Order Cancelled" },
    { value: "ORDER_REFUNDED", label: "Order Refunded" },
    { value: "ORDER_RETURN_UPDATED", label: "Order Return Updated" },
    { value: "ORDER_RETURN_ESCALATED", label: "Order Return Escalated" },
    { value: "RETURN_UPDATED", label: "Return Updated" },
    { value: "RETURN_REJECTED", label: "Return Rejected" },
    { value: "RETURN_NOTES_UPDATED", label: "Return Notes Updated" },
    { value: "RETURN_ESCALATED_FROM_TICKET", label: "Return Escalated from Ticket" },
  ],
  products: [
    { value: "PRODUCT_CREATED", label: "Product Created" },
    { value: "PRODUCT_UPDATED", label: "Product Updated" },
    { value: "PRODUCT_STATUS_CHANGED", label: "Product Status Changed" },
    { value: "PRODUCT_STOCK_UPDATED", label: "Product Stock Updated" },
    { value: "PRODUCT_ARCHIVED", label: "Product Archived" },
    { value: "PRODUCT_DELETED", label: "Product Deleted" },
    { value: "PRODUCT_IMAGE_UPLOADED", label: "Product Image Uploaded" },
    { value: "CATALOG_ATTRIBUTE_CREATED", label: "Taxonomy Attribute Created" },
    { value: "CATALOG_ATTRIBUTE_UPDATED", label: "Taxonomy Attribute Updated" },
    { value: "CATALOG_ATTRIBUTE_DEACTIVATED", label: "Taxonomy Attribute Deactivated" },
    { value: "CSV_IMPORT_COMMITTED", label: "CSV Import Committed" },
  ],
  flash_sales: [
    { value: "PROMO_CREATED", label: "Flash Sale Created" },
    { value: "PROMO_DRAFT_SAVED", label: "Flash Sale Draft Saved" },
    { value: "PROMO_UPDATED", label: "Flash Sale Updated" },
    { value: "PROMO_PAUSED", label: "Flash Sale Paused" },
    { value: "PROMO_RESUMED", label: "Flash Sale Resumed" },
    { value: "PROMO_ENDED_EARLY", label: "Flash Sale Ended Early" },
    { value: "PROMO_CANCELLED", label: "Flash Sale Cancelled" },
    { value: "PROMO_BANNER_UPLOADED", label: "Promo Banner Uploaded" },
    { value: "PROMO_RULES_UPDATED", label: "Promo Rules Updated" },
  ],
  coupons: [
    { value: "COUPON_CREATED", label: "Coupon Created" },
    { value: "COUPON_UPDATED", label: "Coupon Updated" },
    { value: "COUPON_DEACTIVATED", label: "Coupon Deactivated" },
    { value: "COUPON_SETTINGS_UPDATED", label: "Coupon Settings Updated" },
    { value: "COUPONS_REPORT_EXPORTED", label: "Coupons Report Exported" },
  ],
  tickets: [
    { value: "SUPPORT_TICKET_CREATED_BY_STAFF", label: "Ticket Created by Staff" },
    { value: "SUPPORT_TICKET_CLAIMED", label: "Ticket Claimed" },
    { value: "SUPPORT_TICKET_PRIORITY_UPDATED", label: "Priority Updated" },
    { value: "SUPPORT_TICKET_INTERNAL_NOTE", label: "Internal Note Added" },
    { value: "SUPPORT_TICKET_REASSIGNED", label: "Ticket Reassigned" },
    { value: "SUPPORT_TICKET_UPDATED", label: "Ticket Updated" },
    { value: "SUPPORT_TICKET_STATUS_UPDATED", label: "Status Updated" },
    { value: "TICKET_CONTACT_REVEALED", label: "Contact Revealed" },
    { value: "TICKET_SETTINGS_UPDATED", label: "Ticket Settings Updated" },
  ],
  returns: [
    { value: "RETURN_UPDATED", label: "Return Updated" },
    { value: "RETURN_REJECTED", label: "Return Rejected" },
    { value: "RETURN_NOTES_UPDATED", label: "Return Notes Updated" },
    { value: "RETURN_ESCALATED_FROM_TICKET", label: "Escalated from Ticket" },
    { value: "ORDER_RETURN_UPDATED", label: "Order Return Updated" },
    { value: "ORDER_RETURN_ESCALATED", label: "Order Return Escalated" },
    { value: "RETURN_POLICY_UPDATED", label: "Return Policy Updated" },
  ],
  couriers: [
    { value: "COURIER_CREATED", label: "Courier Created" },
    { value: "COURIER_UPDATED", label: "Courier Updated" },
    { value: "COURIER_CHANGES_STAGED", label: "Courier Changes Staged" },
    { value: "COURIER_CHANGES_APPLIED", label: "Courier Changes Applied" },
    { value: "COURIER_APPLIED_TO_CHECKOUT", label: "Courier Applied to Checkout" },
    { value: "COURIER_PAUSED", label: "Courier Paused" },
    { value: "COURIER_SOFT_DELETED", label: "Courier Soft-Deleted" },
    { value: "COURIER_RESTORED", label: "Courier Restored" },
    { value: "COURIER_DEACTIVATED", label: "Courier Deactivated" },
    { value: "COURIER_RATES_BULK_UPDATED", label: "Rates Bulk Updated" },
    { value: "COURIER_RATES_STAGED", label: "Rates Staged (E1)" },
    { value: "SHIPPING_RULES_UPDATED", label: "Shipping Rules Updated" },
  ],
  chats: [
    { value: "CHAT_CREATED_BY_STAFF", label: "Chat Opened / Created" },
    { value: "CHAT_CLAIMED", label: "Chat Claimed" },
    { value: "CHAT_FOCUSED", label: "Chat Focused (Locked)" },
    { value: "CHAT_UNFOCUSED", label: "Chat Unfocused (Released)" },
    { value: "CHAT_FOCUS_REASSIGNED", label: "Chat Focus Reassigned" },
    { value: "CHAT_FOCUS_BLOCKED", label: "Non-Owner Block (409)" },
    { value: "CHAT_REPLIED", label: "Chat Replied" },
    { value: "CHAT_STATUS_UPDATED", label: "Chat Status / Resolve" },
    { value: "CHAT_SETTINGS_UPDATED", label: "Chat Settings Updated" },
  ],
  all: [
    { value: "ORDER_STATUS_UPDATED", label: "Order Status Updated" },
    { value: "PRODUCT_CREATED", label: "Product Created" },
    { value: "PRODUCT_UPDATED", label: "Product Updated" },
    { value: "PROMO_CREATED", label: "Flash Sale Created" },
    { value: "COUPON_UPDATED", label: "Coupon Updated" },
    { value: "SUPPORT_TICKET_STATUS_UPDATED", label: "Ticket Status Updated" },
    { value: "RETURN_UPDATED", label: "Return Updated" },
    { value: "COURIER_RATES_BULK_UPDATED", label: "Courier Rates Updated" },
    { value: "CHAT_FOCUSED", label: "Chat Focused" },
    { value: "CHAT_FOCUS_BLOCKED", label: "Chat Non-Owner Blocked" },
    { value: "CHAT_REPLIED", label: "Chat Replied" },
    { value: "ACCOUNT_CREATED", label: "Staff Account Created" },
    { value: "ACCOUNT_UPDATED", label: "Staff Account Updated" },
    { value: "PII_ACCESS_GRANTED", label: "PII Access Granted" },
    { value: "PII_MUTATION_BLOCKED", label: "PII Mutation Blocked (405)" },
    { value: "FEE_CONFIG_UPDATED", label: "Fee Config Updated" },
  ],
};

function KpiCard({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  sub: string;
  tone?: "neutral" | "warning" | "success";
}) {
  const valColor =
    tone === "warning"
      ? "text-[var(--status-warning-ink)]"
      : tone === "success"
        ? "text-[var(--status-success-ink)]"
        : "text-[var(--text-primary)]";
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5">
      <p className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</p>
      <div
        className={`font-display text-[22px] sm:text-[24px] font-bold mt-1 font-mono-num flex flex-wrap items-center gap-2 ${valColor}`}
      >
        {value}
      </div>
      <p className="text-[11.5px] text-[var(--text-muted)] mt-1">{sub}</p>
    </div>
  );
}

function PaginationBar({
  total,
  page,
  pageSize,
  label,
  onPage,
}: {
  total: number;
  page: number;
  pageSize: number;
  label: string;
  onPage: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  return (
    <div className="px-4 py-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
      <span>
        Showing <strong className="text-[var(--text-primary)]">{start}–{end}</strong> of {total} {label}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous page"
          disabled={safePage <= 1}
          onClick={() => onPage(safePage - 1)}
          className="w-7 h-7 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <span className="px-2 font-mono-num font-semibold text-[var(--text-primary)]">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          aria-label="Next page"
          disabled={safePage >= totalPages}
          onClick={() => onPage(safePage + 1)}
          className="w-7 h-7 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
        >
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function ModalShell({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[75] bg-[#15110F]/55 transition-none" />
      <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="pointer-events-auto w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer transition-none"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <div className="p-5 space-y-4 text-[13px]">{children}</div>
        </div>
      </div>
    </>,
    document.body
  );
}

function formatRoleLabel(role: string): string {
  if (role === "developer" || role === "admin_manager" || role === "ordinary_admin") {
    return formatStaffRoleLabel(role);
  }
  return role.replace(/_/g, " ");
}

function formatActorDisplay(raw: string): string {
  return raw
    .replace(/\(ordinary_admin\)/g, "(Basic Admin)")
    .replace(/\(admin_manager\)/g, "(Admin Manager)")
    .replace(/\(developer\)/g, "(Developer)");
}

function rolePermissions(role: StaffRole): Array<{ label: string; allowed: boolean }> {
  if (role === "developer") {
    return [
      { label: "Full governance across Staff, Admins & Audit Trails", allowed: true },
      { label: "Tax (PPN) & Service Charge configuration (CONFIRM-FEES)", allowed: true },
      { label: "PII Vault Break-Glass approvals, deny & revoke", allowed: true },
      { label: "Customer Chats & Support Tickets remain read-only", allowed: false },
    ];
  }
  if (role === "admin_manager") {
    return [
      { label: "Manage Basic Admin staff accounts", allowed: true },
      { label: "Access Insights (Analytics & multi-format Reports)", allowed: true },
      { label: "Configure operational Settings & submit PII requests", allowed: true },
      { label: "No Audit Trails, Tax & Fees edits, or PII approval", allowed: false },
    ];
  }
  return [
    { label: "Process Product Orders, Returns & Exchanges", allowed: true },
    { label: "Reply to Customer Chats & Support Tickets", allowed: true },
    { label: "Manage Products & Coupons catalog", allowed: true },
    { label: "No Insights, Settings, Staff, or PII Vault access", allowed: false },
  ];
}

function matchesAccountCategory(entry: { eventType: string }, cat: string): boolean {
  if (cat === "all") return true;
  if (cat === "role_updates" || cat === "role_changes") return entry.eventType === "ACCOUNT_UPDATED";
  if (cat === "totp_resets") return entry.eventType.includes("TOTP");
  if (cat === "suspensions" || cat === "suspended") {
    return (
      entry.eventType === "ACCOUNT_SUSPENDED" ||
      entry.eventType === "ACCOUNT_REACTIVATED" ||
      entry.eventType === "SELF_ACTION_BLOCKED"
    );
  }
  if (cat === "created") return entry.eventType === "ACCOUNT_CREATED";
  return true;
}

function triggerMockFormattedExport(
  format: ExportFormat,
  opts: {
    baseFilename: string;
    title: string;
    subtitle: string;
    headers: string[];
    rows: Array<Array<string | number | boolean | null | undefined>>;
    footerNote: string;
  }
) {
  const filename = `${opts.baseFilename}.${format}`;
  if (format === "csv") {
    downloadCsvFile(filename, buildCsv(opts.headers, opts.rows));
    return;
  }
  if (format === "html") {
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
      footerNote: opts.footerNote,
    });
    downloadBlobFile(filename, new Blob([html], { type: "text/html;charset=utf-8" }));
    return;
  }
  const pdfLines = [
    `${opts.subtitle} · Generated ${formatDateWib(new Date(), true)}`,
    opts.headers.join(" | "),
    ...opts.rows.slice(0, 35).map((r) => r.map((c) => String(c ?? "")).join(" | ").slice(0, 120)),
  ];
  downloadBlobFile(filename, buildSimplePdfBlob(opts.title, pdfLines));
}

// =====================================================================
// 1. STAFF REDESIGN (/admin/staff & /dev/admins) — Separate Add Staff screen
// =====================================================================
export function AdminStaffPage({ devMode = false }: { devMode?: boolean }) {
  const {
    liveMode,
    role,
    staffUser,
    staffList,
    auditLogs,
    appendAudit,
    applyStaffMutation,
    refreshStaffList,
  } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") || "";
  const [roleFilters, setRoleFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [totpFilters, setTotpFilters] = useState<string[]>([]);
  const [draftStaffFilters, setDraftStaffFilters] = useState<{
    roles: string[];
    statuses: string[];
    totps: string[];
  }>({ roles: [], statuses: [], totps: [] });
  const [openMenu, setOpenMenu] = useState<{ staff: OpsStaffMember; anchorRect: DOMRect } | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [roleUpdateTarget, setRoleUpdateTarget] = useState<{ staff: OpsStaffMember; nextRole: StaffRole } | null>(null);

  const computeStaffMenuPos = (anchorRect: DOMRect, menuEl: HTMLDivElement | null) => {
    const menuW = menuEl?.offsetWidth || 204;
    const menuH = menuEl?.offsetHeight || (devMode ? 172 : 132);
    const pad = 8;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(pad, Math.min(anchorRect.right - menuW, vw - menuW - pad));
    const spaceBelow = vh - anchorRect.bottom - pad;
    const openUpward = spaceBelow < menuH + gap && anchorRect.top > menuH + gap + pad;
    const top = openUpward
      ? Math.max(pad, anchorRect.top - menuH - gap)
      : Math.max(pad, Math.min(anchorRect.bottom + gap, vh - menuH - pad));
    return { top, left };
  };

  useLayoutEffect(() => {
    if (!openMenu) {
      setMenuPos(null);
      return;
    }
    setMenuPos(computeStaffMenuPos(openMenu.anchorRect, menuRef.current));
  }, [openMenu, devMode]);

  useEffect(() => {
    if (!openMenu) return;
    const activeStaffId = openMenu.staff.id;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpenMenu(null);
        triggerRefs.current[activeStaffId]?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current?.contains(target) ||
        triggerRefs.current[activeStaffId]?.contains(target)
      ) {
        return;
      }
      setOpenMenu(null);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpenMenu(null);
    };
    const onResize = () => setOpenMenu(null);

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [openMenu]);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [staffRules, setStaffRules] = useState(DEFAULT_STAFF_RULES);
  const [adminPolicies, setAdminPolicies] = useState(DEFAULT_ADMIN_POLICIES);
  const [rulesConfirmOpen, setRulesConfirmOpen] = useState(false);

  const [histQuery, setHistQuery] = useState("");
  const [histCategories, setHistCategories] = useState<string[]>([]);
  const [histRoles, setHistRoles] = useState<string[]>([]);
  const [histStartDate, setHistStartDate] = useState("");
  const [histEndDate, setHistEndDate] = useState("");
  const [draftHistFilters, setDraftHistFilters] = useState<{
    categories: string[];
    roles: string[];
    startDate: string;
    endDate: string;
  }>({
    categories: [],
    roles: [],
    startDate: "",
    endDate: "",
  });
  const [histPage, setHistPage] = useState(1);
  const [liveAudit, setLiveAudit] = useState<LiveAuditEntry[]>([]);
  const [liveSummary, setLiveSummary] = useState<{
    total: number;
    pendingOnboarding: number;
    totpEnabled: number;
    online: number;
    offline: number;
    managers: number;
    developers: number;
    basicAdmins: number;
    accountModifications: number;
  } | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<{
    action: "suspend" | "reactivate" | "reset_totp" | "resend_invite" | "role_change";
    staffId: string;
    targetEmail: string;
    targetRole: StaffRole;
    fullName?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allowed = devMode ? role === "developer" : role !== "ordinary_admin";

  useEffect(() => {
    if (!liveMode || !allowed) return;
    let active = true;
    opsLiveApi
      .listStaff(devMode)
      .then((res) => {
        if (active && res.summary) setLiveSummary(res.summary);
      })
      .catch(() => undefined);
    if (role === "developer") {
      const req = devMode
        ? opsLiveApi.getAdminAudit({
            category: histCategories.length === 1 ? histCategories[0] : "all",
            q: histQuery,
            page: histPage,
            limit: 50,
          })
        : opsLiveApi.getStaffAudit({
            category: histCategories.length === 1 ? histCategories[0] : "all",
            q: histQuery,
            page: histPage,
            limit: 50,
          });
      req
        .then((res) => {
          if (active) setLiveAudit(res.entries);
        })
        .catch(() => undefined);
    }
    if (devMode) {
      opsLiveApi.getAdminAccessPolicies().then((r) => active && setAdminPolicies(r.policies)).catch(() => undefined);
    } else {
      opsLiveApi.getStaffAccessRules().then((r) => active && setStaffRules(r.rules)).catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [liveMode, allowed, devMode, role, histCategories, histQuery, histPage]);

  const scopedAll = devMode ? staffList : staffList.filter((s) => s.role === "ordinary_admin");
  const rows = scopedAll.filter((s) => {
    if (roleFilters.length > 0 && !roleFilters.includes(s.role)) return false;
    if (statusFilters.length > 0) {
      const derivedSt = s.suspended ? "suspended" : s.totpEnabled ? "active" : "pending";
      if (!statusFilters.includes(derivedSt)) return false;
    }
    if (totpFilters.length > 0) {
      const matchesTotp =
        (totpFilters.includes("enabled") && s.totpEnabled) ||
        (totpFilters.includes("pending") && !s.totpEnabled) ||
        (totpFilters.includes("locked") && Boolean(s.suspended));
      if (!matchesTotp) return false;
    }
    if (
      q.trim() &&
      !s.fullName.toLowerCase().includes(q.toLowerCase()) &&
      !s.email.toLowerCase().includes(q.toLowerCase()) &&
      !formatRoleLabel(s.role).toLowerCase().includes(q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const onlineCount = liveSummary?.online ?? scopedAll.filter((s) => !s.suspended && s.totpEnabled && s.presenceStatus === "online").length;
  const offlineCount = liveSummary?.offline ?? scopedAll.filter((s) => !s.suspended && s.totpEnabled && s.presenceStatus !== "online").length;
  const pendingCount = liveSummary?.pendingOnboarding ?? scopedAll.filter((s) => !s.suspended && !s.totpEnabled).length;
  const totpEnabledCount = liveSummary?.totpEnabled ?? scopedAll.filter((s) => s.totpEnabled).length;
  const totalCount = liveSummary?.total ?? scopedAll.length;
  const mgrCount = liveSummary?.managers ?? staffList.filter((s) => s.role === "admin_manager").length;
  const devCount = liveSummary?.developers ?? staffList.filter((s) => s.role === "developer").length;
  const ordCount = liveSummary?.basicAdmins ?? staffList.filter((s) => s.role === "ordinary_admin").length;

  const accountHistory = useMemo(() => {
    const base = liveMode
      ? liveAudit.map((e) => ({
          id: e.id,
          actor: `${e.actorId} (${formatRoleLabel(e.actorRole)})`,
          actorRole: e.actorRole,
          target: e.targetId,
          eventType: e.eventType,
          details: e.reason ?? (e.afterJson ? JSON.stringify(e.afterJson) : "Verified update"),
          at: e.occurredAt ?? e.createdAt ?? "",
        }))
      : auditLogs
          .filter((a) => a.scope === "accounts")
          .map((a) => ({
            id: a.id,
            actor: formatActorDisplay(a.actor),
            actorRole: a.actor.toLowerCase().includes("developer")
              ? "developer"
              : a.actor.toLowerCase().includes("manager")
                ? "admin_manager"
                : "ordinary_admin",
            target: a.target,
            eventType: a.action,
            details: `${a.before} → ${a.after}`,
            at: a.at,
          }));
    return base.filter((e) => {
      if (
        histCategories.length > 0 &&
        !histCategories.some((cat) => matchesAccountCategory(e, cat))
      ) {
        return false;
      }
      if (histRoles.length > 0 && !histRoles.includes(e.actorRole)) return false;
      if (histStartDate && Date.parse(e.at) < Date.parse(histStartDate)) return false;
      if (histEndDate && Date.parse(e.at) > Date.parse(`${histEndDate}T23:59:59+07:00`)) return false;
      if (!histQuery.trim()) return true;
      const needle = histQuery.toLowerCase();
      return (
        e.actor.toLowerCase().includes(needle) ||
        e.target.toLowerCase().includes(needle) ||
        e.eventType.toLowerCase().includes(needle) ||
        e.details.toLowerCase().includes(needle)
      );
    });
  }, [liveMode, liveAudit, auditLogs, histCategories, histRoles, histStartDate, histEndDate, histQuery]);

  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title={devMode ? "Developer Only (/dev/admins)" : "Staff Management Restricted"}
        message="You do not have permission to govern staff accounts at this tier."
      />
    );
  }

  const pageSize = 5;
  const pagedHistory = accountHistory.slice((histPage - 1) * pageSize, histPage * pageSize);
  const totpRate = totalCount > 0 ? Math.round((totpEnabledCount / totalCount) * 100) : 0;
  const histFilterCount =
    histCategories.length +
    histRoles.length +
    (histStartDate ? 1 : 0) +
    (histEndDate ? 1 : 0);

  const handleExportAudit = async (format: ExportFormat) => {
    try {
      if (liveMode) {
        const { blob, filename } = await opsLiveApi.exportStaffAuditBinary(format, devMode);
        downloadBlobFile(filename, blob);
      } else {
        triggerMockFormattedExport(format, {
          baseFilename: devMode ? "aus-admin-audit" : "aus-staff-audit",
          title: devMode ? "Alpha Operations — Admin Audit Log" : "Alpha Operations — Staff Audit Log",
          subtitle: "Sanitized internal account modification history",
          headers: ["changed_by_actor", "target_account", "action", "details", "date_time_wib"],
          rows: accountHistory.map((e) => [e.actor, e.target, e.eventType, e.details, formatDateWib(e.at, true)]),
          footerNote: "Zero credentials, password hashes, or TOTP secrets included.",
        });
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "accounts",
              devMode ? "ADMIN_AUDIT_EXPORTED" : "STAFF_AUDIT_EXPORTED",
              staffUser,
              `Audit Log (${format.toUpperCase()})`,
              "—",
              `Exported ${accountHistory.length} sanitized rows`
            )
          );
        }
      }
      setToast(`Generated sanitized audit log (.${format.toUpperCase()}, zero secrets/hashes).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Audit export failed.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
            {devMode ? "All Staff & Admin Tier Lifecycle" : "Admin Staff Management"}
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            {devMode
              ? "Admin staff directory, role tiers, TOTP compliance, and immutable account modification history."
              : role === "developer"
                ? "Manage Basic Admin staff accounts, TOTP/MFA enrollment, and account modification logs."
                : "Manage Basic Admin staff accounts and TOTP/MFA enrollment."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          {role === "developer" && (
            <ExportFormatMenu
              label="Generate Audit Log"
              testId={devMode ? "admins-export-audit-btn" : "staff-export-audit-btn"}
              onSelect={(fmt) => void handleExportAudit(fmt)}
            />
          )}
          <button
            type="button"
            data-testid={devMode ? "admins-policies-btn" : "staff-rules-btn"}
            title={devMode ? "Configure Developer access policies" : "Configure Basic Admin access rules"}
            onClick={() => setRulesOpen(true)}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            {devMode ? "Access Policies" : "Access Rules"}
          </button>
          <Link
            to={devMode ? "/dev/admins/new" : "/admin/staff/new"}
            data-testid={devMode ? "admins-add-link" : "staff-add-link"}
            title="Open separate staff provisioning screen"
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Staff
          </Link>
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
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* 4 KPI Cards wired to real DB aggregates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {devMode ? (
          <>
            <KpiCard label="Total Staff Accounts" value={totalCount} sub={`${onlineCount} Online · ${offlineCount} Offline · ${pendingCount} Pending`} />
            <KpiCard label="Admin Managers" value={mgrCount} sub="Scoped staff & audit access" />
            <KpiCard label="Developers" value={devCount} sub="Governance, Tax & PII Vault" />
            <KpiCard label="Basic Admins" value={ordCount} sub="Orders, Catalog & Support" />
          </>
        ) : (
          <>
            <KpiCard
              label="Total Staff Accounts"
              value={scopedAll.length}
              sub={`${onlineCount} Online · ${offlineCount} Offline · ${pendingCount} Pending`}
            />
            <KpiCard
              label="Pending Onboarding"
              value={pendingCount}
              sub="Invitation link active"
              tone={pendingCount > 0 ? "warning" : "neutral"}
            />
            <KpiCard
              label="TOTP / MFA Enabled"
              value={
                <>
                  <span>{totpEnabledCount}</span>
                  <StatusBadge tone="info">{totpRate}% Enrolled</StatusBadge>
                </>
              }
              sub="2FA active protection"
              tone="success"
            />
            {role === "developer" ? (
              <KpiCard
                label="Account Modifications"
                value={liveSummary?.accountModifications ?? accountHistory.length}
                sub="Audit logged modifications"
              />
            ) : (
              <KpiCard
                label="Active Accounts"
                value={onlineCount + offlineCount}
                sub="Verified operational accounts"
              />
            )}
          </>
        )}
      </div>

      {/* Main 2-column Staff Table + Security Compliance Card (inline provision moved to /admin/staff/new) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section className="xl:col-span-9 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="text-[14.5px] font-bold">
                {devMode ? `Staff & Admin Directory (${rows.length})` : `Staff Members (${rows.length})`}
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Active internal accounts and role tier assignments. Self-actions are blocked server-side.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AdminSearchAutocomplete
                compact
                ariaLabel="Search staff"
                value={q}
                onChange={(nextVal) => {
                  const next = new URLSearchParams(searchParams);
                  if (nextVal) next.set("q", nextVal);
                  else next.delete("q");
                  setSearchParams(next, { replace: true });
                }}
                suggestions={scopedAll.map(
                  (s): AutocompleteSuggestion => ({
                    id: `stf-${s.id}`,
                    value: s.fullName,
                    label: s.fullName,
                    meta: `@${s.username || s.email.split("@")[0]} · ${formatRoleLabel(s.role)}`,
                    keywords: [s.email, s.username ?? "", formatRoleLabel(s.role)],
                  })
                )}
                placeholder="Search name, email, or role..."
                testId="staff-search-input"
                className="relative w-[205px]"
                inputClassName="w-full h-8 pl-8 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <FilterPopover
                label="Filters"
                title={devMode ? "Admins Filters" : "Staff Filters"}
                testId="staff-table-filter-btn"
                activeCount={roleFilters.length + statusFilters.length + totpFilters.length}
                hasDraftChanges={
                  serializeMultiParam(draftStaffFilters.roles) !== serializeMultiParam(roleFilters) ||
                  serializeMultiParam(draftStaffFilters.statuses) !== serializeMultiParam(statusFilters) ||
                  serializeMultiParam(draftStaffFilters.totps) !== serializeMultiParam(totpFilters)
                }
                onOpen={() =>
                  setDraftStaffFilters({
                    roles: roleFilters,
                    statuses: statusFilters,
                    totps: totpFilters,
                  })
                }
                onApply={() => {
                  setRoleFilters(draftStaffFilters.roles);
                  setStatusFilters(draftStaffFilters.statuses);
                  setTotpFilters(draftStaffFilters.totps);
                }}
                onReset={() => {
                  setDraftStaffFilters({ roles: [], statuses: [], totps: [] });
                  setRoleFilters([]);
                  setStatusFilters([]);
                  setTotpFilters([]);
                }}
              >
                {devMode && (
                  <FilterChecklistGroup
                    label="Role Tier"
                    testIdPrefix="staff-filter-role"
                    selected={draftStaffFilters.roles}
                    onChange={(roles) => setDraftStaffFilters((d) => ({ ...d, roles }))}
                    options={[
                      { value: "ordinary_admin", label: "Basic Admin" },
                      { value: "admin_manager", label: "Admin Manager" },
                      { value: "developer", label: "Developer" },
                    ]}
                  />
                )}
                <FilterChecklistGroup
                  label="Account Status"
                  testIdPrefix="staff-filter-status"
                  selected={draftStaffFilters.statuses}
                  onChange={(statuses) => setDraftStaffFilters((d) => ({ ...d, statuses }))}
                  options={[
                    { value: "active", label: "Active (TOTP Enabled)" },
                    { value: "pending", label: "Pending Onboarding" },
                    { value: "suspended", label: "Suspended" },
                  ]}
                />
                <FilterChecklistGroup
                  label="2FA / Lock State"
                  testIdPrefix="staff-filter-totp"
                  selected={draftStaffFilters.totps}
                  onChange={(totps) => setDraftStaffFilters((d) => ({ ...d, totps }))}
                  options={[
                    { value: "enabled", label: "2FA Enabled" },
                    { value: "pending", label: "2FA Pending" },
                    { value: "locked", label: "Locked / Suspended" },
                  ]}
                />
              </FilterPopover>
            </div>
          </div>

          <div tabIndex={0} role="region" aria-label="Staff accounts table" className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Name</th>
                  <th className="py-2.5 px-4 font-medium">Role Tier</th>
                  <th className="py-2.5 px-4 font-medium">Authentication / Status</th>
                  <th className="py-2.5 px-4 font-medium">Last Seen (WIB)</th>
                  <th className="py-2.5 px-4 font-medium text-right">More Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                      No staff accounts match your filter.
                    </td>
                  </tr>
                ) : (
                  rows.map((s: OpsStaffMember) => {
                    const isSelf = Boolean(staffUser && s.id === staffUser.id);
                    const canAct = !isSelf && canManageStaffTarget(role, s.role);
                    return (
                      <tr key={s.id} className="h-[58px] hover:bg-[var(--bg-surface)]/50">
                        <td className="px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-full bg-[var(--brand-soft)] text-[var(--brand-link-aa)] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                              {getStaffInitials(s.fullName)}
                            </span>
                            <span className="leading-tight">
                              <span className="block font-semibold text-[var(--text-primary)]">{s.fullName}</span>
                              <span className="block font-mono text-[11.5px] text-[var(--text-muted)]">
                                @{s.username || s.email.split("@")[0]} · {s.email}
                              </span>
                            </span>
                          </span>
                        </td>
                        <td className="px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)]">
                            {formatRoleLabel(s.role)}
                          </span>
                        </td>
                        <td className="px-4 whitespace-nowrap">
                          <StatusBadge tone={s.suspended ? "danger" : s.totpEnabled ? "success" : "warning"}>
                            {s.suspended ? "Suspended" : s.totpEnabled ? `TOTP · ${s.presenceStatus}` : "Pending Onboarding"}
                          </StatusBadge>
                        </td>
                        <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                          {formatDateWib(s.lastSeenAt, true)}
                        </td>
                        <td className="px-4 text-right whitespace-nowrap">
                          {isSelf ? (
                            <span
                              data-testid={`self-action-guard-${s.id}`}
                              title="Self-action guard: cannot suspend, modify own role, or reset own TOTP"
                              className="text-[var(--text-muted)] font-mono px-2"
                            >
                              —
                            </span>
                          ) : canAct ? (
                            <button
                              ref={(el) => {
                                triggerRefs.current[s.id] = el;
                              }}
                              type="button"
                              data-testid={`staff-action-menu-${s.id}`}
                              aria-label={`More actions for ${s.fullName}`}
                              title="More Actions"
                              aria-expanded={openMenu?.staff.id === s.id}
                              aria-haspopup="menu"
                              onClick={(e) => {
                                const rect = e.currentTarget.getBoundingClientRect();
                                if (openMenu?.staff.id === s.id) {
                                  setOpenMenu(null);
                                  setMenuPos(null);
                                } else {
                                  setMenuPos(computeStaffMenuPos(rect, null));
                                  setOpenMenu({ staff: s, anchorRect: rect });
                                }
                              }}
                              className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
                            >
                              <MoreVertical className="w-4 h-4" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="text-[var(--text-muted)] font-mono px-2">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right rail: Security & MFA Compliance */}
        <aside className="xl:col-span-3 space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 text-[12.5px]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
              <h2 className="text-[14px] font-bold">Security &amp; MFA Compliance</h2>
            </div>
            <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-2 pt-1">
                <dt className="text-[var(--text-secondary)]">MFA Enforcement</dt>
                <dd>
                  <StatusBadge tone={staffRules.requireTotpForNewStaff ? "success" : "warning"}>
                    {staffRules.requireTotpForNewStaff ? "Required" : "Recommended"}
                  </StatusBadge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2.5">
                <dt className="text-[var(--text-secondary)]">Session Timeout</dt>
                <dd className="font-mono-num font-semibold">
                  {devMode ? `${adminPolicies.developerIdleTimeoutMinutes}m` : `${staffRules.idleTimeoutMinutes}m`} idle
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2.5">
                <dt className="text-[var(--text-secondary)]">Online Sessions</dt>
                <dd className="font-mono-num font-semibold">{onlineCount} active</dd>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2.5">
                <dt className="text-[var(--text-secondary)]">Self-Action Guard</dt>
                <dd className="font-mono text-[11px] font-semibold text-[var(--status-success-ink)]">HTTP 403</dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      {/* Account Change & Update History — Strictly Developer ONLY (FR-1100-30) */}
      {role === "developer" && (
      <section data-testid="staff-account-history-section" className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-bold">Account Change &amp; Update History</h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Comprehensive audit log of account creation, suspensions, role updates, and TOTP resets.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AdminSearchAutocomplete
              compact
              ariaLabel="Search account history"
              value={histQuery}
              onChange={(nextVal) => {
                setHistQuery(nextVal);
                setHistPage(1);
              }}
              suggestions={accountHistory.map(
                (e): AutocompleteSuggestion => ({
                  id: `stf-hist-${e.id}`,
                  value: e.target,
                  label: e.eventType,
                  meta: `${e.actor} · ${e.target}`,
                  keywords: [e.actor, e.target, e.details],
                })
              )}
              placeholder="Search actor or target..."
              testId="staff-history-search-input"
              className="relative w-[205px]"
              inputClassName="w-full h-9 pl-8 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <FilterPopover
              label="Filters"
              title="Account Change History Filters"
              testId="staff-history-filter-btn"
              activeCount={histFilterCount}
              hasDraftChanges={
                serializeMultiParam(draftHistFilters.categories) !== serializeMultiParam(histCategories) ||
                serializeMultiParam(draftHistFilters.roles) !== serializeMultiParam(histRoles) ||
                draftHistFilters.startDate !== histStartDate ||
                draftHistFilters.endDate !== histEndDate
              }
              onOpen={() =>
                setDraftHistFilters({
                  categories: histCategories,
                  roles: histRoles,
                  startDate: histStartDate,
                  endDate: histEndDate,
                })
              }
              onApply={() => {
                setHistCategories(draftHistFilters.categories);
                setHistRoles(draftHistFilters.roles);
                setHistStartDate(draftHistFilters.startDate);
                setHistEndDate(draftHistFilters.endDate);
                setHistPage(1);
              }}
              onReset={() => {
                setDraftHistFilters({ categories: [], roles: [], startDate: "", endDate: "" });
                setHistCategories([]);
                setHistRoles([]);
                setHistStartDate("");
                setHistEndDate("");
                setHistPage(1);
              }}
            >
              <FilterChecklistGroup
                label="Action Type"
                testIdPrefix="staff-history-action"
                selected={draftHistFilters.categories}
                onChange={(categories) => setDraftHistFilters((d) => ({ ...d, categories }))}
                options={[
                  { value: "created", label: "Account Created" },
                  { value: "role_updates", label: "Role Updates" },
                  { value: "totp_resets", label: "TOTP Resets" },
                  { value: "suspensions", label: "Suspensions & Guard Blocks" },
                ]}
              />
              <FilterChecklistGroup
                label="Actor Role Level"
                testIdPrefix="staff-history-role"
                selected={draftHistFilters.roles}
                onChange={(roles) => setDraftHistFilters((d) => ({ ...d, roles }))}
                options={[
                  { value: "ordinary_admin", label: "Basic Admin" },
                  { value: "admin_manager", label: "Admin Manager" },
                  { value: "developer", label: "Developer" },
                ]}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-medium text-[var(--text-secondary)]">From</span>
                  <input
                    type="date"
                    value={draftHistFilters.startDate}
                    onChange={(e) => setDraftHistFilters((d) => ({ ...d, startDate: e.target.value }))}
                    className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-[var(--text-secondary)]">To</span>
                  <input
                    type="date"
                    value={draftHistFilters.endDate}
                    onChange={(e) => setDraftHistFilters((d) => ({ ...d, endDate: e.target.value }))}
                    className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  />
                </label>
              </div>
            </FilterPopover>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Account modification history" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Actor</th>
                <th className="py-2.5 px-4 font-medium">Target Account</th>
                <th className="py-2.5 px-4 font-medium">Action / Event</th>
                <th className="py-2.5 px-4 font-medium">Details</th>
                <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
                <th className="py-2.5 px-4 font-medium text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pagedHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[var(--text-muted)]">
                    No audit entries match the active filter.
                  </td>
                </tr>
              ) : (
                pagedHistory.map((e) => {
                  const detailHref = devMode
                    ? `/dev/admins/history/${encodeURIComponent(e.id)}`
                    : `/admin/staff/history/${encodeURIComponent(e.id)}`;
                  return (
                    <tr
                      key={e.id}
                      onClick={() => navigate(detailHref)}
                      className="h-[46px] hover:bg-[var(--bg-surface)]/70 cursor-pointer"
                    >
                      <td className="px-4 font-medium whitespace-nowrap">{e.actor}</td>
                      <td className="px-4 font-mono text-[11.5px] whitespace-nowrap">{e.target}</td>
                      <td className="px-4 whitespace-nowrap font-semibold">{e.eventType}</td>
                      <td className="px-4 text-[var(--text-secondary)] max-w-[340px] truncate">{e.details}</td>
                      <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(e.at, true)}
                      </td>
                      <td className="px-4 text-right whitespace-nowrap">
                        <Link
                          to={detailHref}
                          onClick={(ev) => ev.stopPropagation()}
                          data-testid={`history-view-detail-${e.id}`}
                          className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline"
                        >
                          View Details
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          total={accountHistory.length}
          page={histPage}
          pageSize={pageSize}
          label="audit entries"
          onPage={setHistPage}
        />
      </section>
      )}

      {openMenu &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="staff-action-portal-menu"
            aria-label={`Actions for ${openMenu.staff.fullName}`}
            className="fixed z-[70] w-[204px] max-w-[calc(100vw-16px)] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 text-left space-y-0.5 transition-none"
            style={{
              top: menuPos.top,
              left: menuPos.left,
              boxShadow: "var(--shadow-float)",
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = openMenu.staff;
                setOpenMenu(null);
                setConfirmTarget({
                  action: target.suspended ? "reactivate" : "suspend",
                  staffId: target.id,
                  targetEmail: target.email,
                  targetRole: target.role,
                });
              }}
              className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--status-danger-bg)] text-[12.5px] font-semibold text-[var(--status-danger-ink)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {openMenu.staff.suspended ? "Reactivate Account" : "Suspend Account"}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = openMenu.staff;
                setOpenMenu(null);
                setConfirmTarget({
                  action: "reset_totp",
                  staffId: target.id,
                  targetEmail: target.email,
                  targetRole: target.role,
                });
              }}
              className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12.5px] font-medium text-[var(--text-primary)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Reset TOTP
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = openMenu.staff;
                setOpenMenu(null);
                setConfirmTarget({
                  action: "resend_invite",
                  staffId: target.id,
                  targetEmail: target.email,
                  targetRole: target.role,
                });
              }}
              className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12.5px] font-medium text-[var(--text-primary)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Resend Invite
            </button>
            {devMode && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = openMenu.staff;
                  setOpenMenu(null);
                  setRoleUpdateTarget({
                    staff: target,
                    nextRole:
                      target.role === "ordinary_admin" ? "admin_manager" : target.role === "developer" ? "admin_manager" : "ordinary_admin",
                  });
                }}
                className="w-full text-left px-3 py-2 rounded-[var(--radius-sm)] hover:bg-[var(--bg-surface)] text-[12.5px] font-medium text-[var(--text-primary)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Change Role Tier
              </button>
            )}
          </div>,
          document.body
        )}

      {/* Access Rules / Policies Modal */}
      <ModalShell
        open={rulesOpen}
        title={devMode ? "Admin Access Policies" : "Staff Access Rules"}
        onClose={() => setRulesOpen(false)}
      >
        {devMode ? (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-2">
              <span>Block self-suspension (server-enforced)</span>
              <input
                type="checkbox"
                checked={adminPolicies.blockSelfSuspension}
                onChange={(e) => setAdminPolicies({ ...adminPolicies, blockSelfSuspension: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Block self role-tier stripping</span>
              <input
                type="checkbox"
                checked={adminPolicies.blockSelfRoleStrip}
                onChange={(e) => setAdminPolicies({ ...adminPolicies, blockSelfRoleStrip: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Revoke active sessions on TOTP reset</span>
              <input
                type="checkbox"
                checked={adminPolicies.sessionRevokeOnTotpReset}
                onChange={(e) => setAdminPolicies({ ...adminPolicies, sessionRevokeOnTotpReset: e.target.checked })}
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium block mb-1">Developer Idle Timeout (minutes)</span>
              <input
                type="number"
                min={5}
                max={60}
                value={adminPolicies.developerIdleTimeoutMinutes}
                onChange={(e) =>
                  setAdminPolicies({ ...adminPolicies, developerIdleTimeoutMinutes: Number(e.target.value) })
                }
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-2">
              <span>Require TOTP prompt for new staff</span>
              <input
                type="checkbox"
                checked={staffRules.requireTotpForNewStaff}
                onChange={(e) => setStaffRules({ ...staffRules, requireTotpForNewStaff: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Allow Manager to suspend Basic Admin</span>
              <input
                type="checkbox"
                checked={staffRules.allowManagerSuspendOrdinary}
                onChange={(e) => setStaffRules({ ...staffRules, allowManagerSuspendOrdinary: e.target.checked })}
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium block mb-1">Invite Link Expiry (hours)</span>
              <input
                type="number"
                min={1}
                max={168}
                value={staffRules.inviteExpiryHours}
                onChange={(e) => setStaffRules({ ...staffRules, inviteExpiryHours: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setRulesOpen(false)}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setRulesOpen(false);
              setRulesConfirmOpen(true);
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
          >
            Save &amp; Confirm
          </button>
        </div>
      </ModalShell>

      <TypedConfirmCrudModal
        open={rulesConfirmOpen}
        onClose={() => setRulesConfirmOpen(false)}
        title={devMode ? "Confirm Admin Access Policies Update" : "Confirm Staff Access Rules Update"}
        description="Updates are logged immutably in ops.audit_logs."
        expectedToken={devMode ? "ADMIN-ACCESS-POLICIES" : "STAFF-ACCESS-RULES"}
        diffs={
          devMode
            ? [
                {
                  field: "developerIdleTimeoutMinutes",
                  before: "previous",
                  after: `${adminPolicies.developerIdleTimeoutMinutes}m`,
                },
              ]
            : [{ field: "inviteExpiryHours", before: "previous", after: `${staffRules.inviteExpiryHours}h` }]
        }
        onConfirm={async (tok) => {
          try {
            if (liveMode) {
              if (devMode) await opsLiveApi.updateAdminAccessPolicies(adminPolicies, tok);
              else await opsLiveApi.updateStaffAccessRules(staffRules, tok);
            } else if (staffUser) {
              appendAudit(
                createAuditEntry(
                  "accounts",
                  devMode ? "ADMIN_ACCESS_POLICIES_UPDATED" : "STAFF_ACCESS_RULES_UPDATED",
                  staffUser,
                  devMode ? "admin_access_policies" : "staff_access_rules",
                  "previous",
                  "updated policy"
                )
              );
            }
            setToast(devMode ? "Admin access policies updated." : "Staff access rules updated.");
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "Failed to save policy.");
          }
        }}
      />

      {/* Update Role Tier Modal (Dev only) */}
      <ModalShell
        open={Boolean(roleUpdateTarget)}
        title="Change Role Tier"
        onClose={() => setRoleUpdateTarget(null)}
      >
        {roleUpdateTarget && (
          <>
            <p className="text-[var(--text-secondary)]">
              Change role tier for <strong>{roleUpdateTarget.staff.fullName}</strong> (
              {roleUpdateTarget.staff.email}):
            </p>
            <select
              aria-label="Target role tier"
              value={roleUpdateTarget.nextRole}
              onChange={(e) =>
                setRoleUpdateTarget({ ...roleUpdateTarget, nextRole: e.target.value as StaffRole })
              }
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="ordinary_admin">Basic Admin</option>
              <option value="admin_manager">Admin Manager</option>
              <option value="developer">Developer</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRoleUpdateTarget(null)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = roleUpdateTarget;
                  setRoleUpdateTarget(null);
                  setConfirmTarget({
                    action: "role_change",
                    staffId: t.staff.id,
                    targetEmail: t.staff.email,
                    targetRole: t.nextRole,
                    fullName: t.staff.fullName,
                  });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
              >
                Continue to Confirm
              </button>
            </div>
          </>
        )}
      </ModalShell>

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`Confirm ${confirmTarget.action.replace("_", " ")} · ${confirmTarget.targetEmail}`}
          description="All staff lifecycle actions require auto-CAPSLOCK confirmation and write to immutable Account Modification History."
          expectedToken={confirmTarget.targetEmail}
          risk={confirmTarget.action === "suspend" ? "destructive" : "standard"}
          diffs={[
            { field: "targetEmail", before: confirmTarget.targetEmail, after: confirmTarget.targetEmail },
            {
              field: "action",
              before: "current",
              after:
                confirmTarget.action === "role_change"
                  ? `ROLE -> ${confirmTarget.targetRole}`
                  : confirmTarget.action.toUpperCase(),
            },
          ]}
          onConfirm={async (typedToken) => {
            if (liveMode) {
              try {
                if (confirmTarget.action === "resend_invite") {
                  await opsLiveApi.resendStaffInvite(confirmTarget.staffId, typedToken, devMode);
                } else {
                  const payload =
                    confirmTarget.action === "suspend"
                      ? { status: "suspended" }
                      : confirmTarget.action === "reactivate"
                        ? { status: "active" }
                        : confirmTarget.action === "role_change"
                          ? { role: confirmTarget.targetRole }
                          : { resetTotp: true };
                  await opsLiveApi.mutateStaff(confirmTarget.staffId, payload, typedToken, devMode);
                }
                await refreshStaffList(devMode);
                setErrorMsg(null);
                setToast(`Executed ${confirmTarget.action} for ${confirmTarget.targetEmail}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Staff mutation failed.");
              }
              return;
            }
            if (!staffUser) return;
            if (confirmTarget.action === "resend_invite") {
              appendAudit(
                createAuditEntry(
                  "accounts",
                  "ACCOUNT_INVITE_RESENT",
                  staffUser,
                  confirmTarget.targetEmail,
                  "pending",
                  "Onboarding invitation resent"
                )
              );
              setToast(`Invitation resent to ${confirmTarget.targetEmail}.`);
              return;
            }
            if (confirmTarget.action === "role_change") {
              applyStaffMutation({
                audit: createAuditEntry(
                  "accounts",
                  "ACCOUNT_UPDATED",
                  staffUser,
                  confirmTarget.targetEmail,
                  "previous tier",
                  `Updated role to ${formatRoleLabel(confirmTarget.targetRole)}`
                ),
                targetEmail: confirmTarget.targetEmail,
                patch: { role: confirmTarget.targetRole },
              });
              setToast(`Updated role tier for ${confirmTarget.targetEmail}.`);
              return;
            }
            const res = mutateStaffAccountMock({
              actor: staffUser,
              targetEmail: confirmTarget.targetEmail,
              targetRole: confirmTarget.targetRole,
              action: confirmTarget.action,
              typedConfirmationToken: typedToken,
              fullName: confirmTarget.fullName,
            });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            applyStaffMutation({
              audit: res.audit,
              targetEmail: confirmTarget.targetEmail,
              patch:
                confirmTarget.action === "suspend"
                  ? { suspended: true, presenceStatus: "offline" }
                  : confirmTarget.action === "reactivate"
                    ? { suspended: false }
                    : { totpEnabled: false },
            });
            setToast(`Executed ${res.audit.action} for ${confirmTarget.targetEmail}.`);
          }}
        />
      )}
    </div>
  );
}

// =====================================================================
// 2. SEPARATE ADD STAFF SCREEN (/admin/staff/new & /dev/admins/new)
// =====================================================================
export function AdminStaffNewPage({ devMode = false }: { devMode?: boolean }) {
  const navigate = useNavigate();
  const { liveMode, role, staffUser, applyStaffMutation, refreshStaffList } = useOps();
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMsg, setOtpMsg] = useState<string | null>(null);
  const [initialPassword, setInitialPassword] = useState("");
  const isDeveloper = role === "developer";
  const [targetRole, setTargetRole] = useState<StaffRole | "">(() => (isDeveloper ? "" : "ordinary_admin"));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allowed = devMode ? isDeveloper : role !== "ordinary_admin";
  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Staff Provisioning Restricted"
        message="You do not have permission to provision staff accounts at this tier."
      />
    );
  }

  const effectiveRole: StaffRole | "" = isDeveloper ? targetRole : "ordinary_admin";
  const backPath = devMode ? "/dev/admins" : "/admin/staff";
  const perms = effectiveRole ? rolePermissions(effectiveRole) : [];
  const roleTierSummary: Record<StaffRole, string> = {
    ordinary_admin: "Orders, catalog viewing, chats, returns & support tickets (no Management or Audit).",
    admin_manager: "Full operations, staff governance, analytics, reports & scoped audits (no /dev/* or PII Vault).",
    developer: "Full platform governance including Admins, Tax & Fees, Full Audit & PII Vault.",
  };

  const handleSendOtp = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setErrorMsg("Enter a valid internal staff email before sending a verification code.");
      return;
    }
    setErrorMsg(null);
    setOtpMsg(null);
    setOtpBusy(true);
    try {
      if (liveMode) {
        await opsLiveApi.requestStaffVerificationCode({
          email: normalizedEmail,
          fullName: fullName.trim() || undefined,
        });
      }
      setOtpSent(true);
      setOtpMsg(`6-digit verification code sent to ${normalizedEmail} (expires in 10 minutes).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send verification code.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = fullName.trim();
    const normalizedUsername = username.trim().toLowerCase();
    const normalizedEmail = email.trim().toLowerCase();
    if (trimmedName.length < 2) {
      setErrorMsg("Enter the staff member's full name (minimum 2 characters).");
      return;
    }
    if (!/^[a-z0-9._-]{3,32}$/.test(normalizedUsername)) {
      setErrorMsg("Username must be 3–32 characters (letters, numbers, dot, underscore, or hyphen).");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setErrorMsg("Enter a valid internal staff email address.");
      return;
    }
    if (!/^\d{6}$/.test(verificationCode.trim())) {
      setErrorMsg("Enter the 6-digit email verification code sent to the staff email.");
      return;
    }
    if (!evaluateStaffPassword(initialPassword).isValid) {
      setErrorMsg("Initial password must meet all live validation requirements.");
      return;
    }
    if (!effectiveRole) {
      setErrorMsg("Select a role tier before provisioning this staff account.");
      return;
    }
    if (!canManageStaffTarget(role, effectiveRole)) {
      setErrorMsg(`HTTP 403: ${formatRoleLabel(role)} cannot create ${formatRoleLabel(effectiveRole)}.`);
      return;
    }
    setErrorMsg(null);
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-5 max-w-[780px]" data-testid="admin-staff-new-page">
      <div className="space-y-2">
        <Link
          to={backPath}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to {devMode ? "Admins Directory" : "Staff Management"}
        </Link>
        <h1 className="font-display text-[24px] sm:text-[26px] font-bold tracking-tight">
          {devMode ? "Add Admin / Staff Account" : "Add Staff Account"}
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          {devMode
            ? "Provision a verified internal account with unique username, email OTP check, and strong initial password."
            : "Create a verified Basic Admin account with a unique username, email OTP verification, and strong password."}
        </p>
      </div>

      {otpMsg && (
        <p
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
        >
          {otpMsg}
        </p>
      )}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <form
        onSubmit={handleSubmit}
        className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">Full Name</span>
            <input
              data-testid="add-staff-name-input"
              {...alphaInputProps((next) => setFullName(next), 80)}
              value={fullName}
              onChange={(e) => setFullName(sanitizeAlphaInput(e.target.value).slice(0, 80))}
              placeholder="e.g., Eka Putra"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">Username</span>
            <input
              data-testid="add-staff-username-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g., eka.putra"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
            />
          </label>
          <label className="block space-y-1.5 min-w-0">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">Staff Email</span>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                data-testid="add-staff-email-input"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setOtpSent(false);
                }}
                placeholder="staff@aus.local"
                className="flex-1 min-w-0 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[13px]"
              />
              <button
                type="button"
                data-testid="add-staff-send-otp-btn"
                disabled={otpBusy}
                onClick={() => void handleSendOtp()}
                className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {otpSent ? "Resend Code" : "Send Code"}
              </button>
            </div>
          </label>
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">Email Verification Code</span>
            <input
              data-testid="add-staff-otp-input"
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={verificationCode}
              onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))}
              placeholder="6-digit code"
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num tracking-[0.25em] text-[13px]"
            />
          </label>
          <div className="sm:col-span-2">
            <PasswordGuidanceInput
              id="add-staff-password"
              label="General Initial Password"
              testId="add-staff-password-input"
              value={initialPassword}
              onChange={setInitialPassword}
            />
          </div>
          <label className="block space-y-1.5 sm:col-span-2">
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              Role Tier {isDeveloper && <span className="text-[var(--status-danger-ink)]">*</span>}
            </span>
            {isDeveloper ? (
              <>
                <select
                  required
                  data-testid="add-staff-role-select"
                  value={targetRole}
                  onChange={(e) => {
                    setTargetRole(e.target.value as StaffRole | "");
                    if (e.target.value && errorMsg === "Select a role tier before provisioning this staff account.") {
                      setErrorMsg(null);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                >
                  <option value="">Select a role tier…</option>
                  <option value="ordinary_admin">Basic Admin</option>
                  <option value="admin_manager">Admin Manager</option>
                  <option value="developer">Developer</option>
                </select>
                <p
                  data-testid="add-staff-role-summary"
                  className="text-[11.5px] text-[var(--text-muted)]"
                >
                  {targetRole
                    ? roleTierSummary[targetRole]
                    : "Choose Basic Admin, Admin Manager, or Developer before provisioning."}
                </p>
              </>
            ) : (
              <div className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[13px] font-medium flex items-center text-[var(--text-secondary)]">
                Basic Admin (Staff tier)
              </div>
            )}
          </label>
        </div>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
          <h2 className="text-[12.5px] font-bold text-[var(--text-primary)]">
            Permissions Preview · {effectiveRole ? formatRoleLabel(effectiveRole) : "Select a role tier"}
          </h2>
          {perms.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)]">
              Select a role tier above to preview granted permissions.
            </p>
          ) : (
            <ul className="space-y-1.5 text-[12.5px]">
              {perms.map((p) => (
                <li
                  key={p.label}
                  className={p.allowed ? "text-[var(--status-success-ink)]" : "text-[var(--text-muted)]"}
                >
                  {p.allowed ? "✓ " : "✕ "}
                  {p.label}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Link
            to={backPath}
            className="h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-semibold inline-flex items-center"
          >
            Cancel
          </Link>
          <button
            type="submit"
            data-testid="add-staff-submit-btn"
            className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
          >
            Provision Account →
          </button>
        </div>
      </form>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Confirm Provision · ${email.trim().toLowerCase()}`}
        description="Creates the verified staff account using Argon2id password hashing and records ACCOUNT_CREATED in immutable audit logs."
        expectedToken={email.trim().toLowerCase()}
        diffs={[
          { field: "fullName", before: "—", after: fullName.trim() },
          { field: "username", before: "—", after: username.trim().toLowerCase() },
          { field: "email", before: "—", after: email.trim().toLowerCase() },
          { field: "roleTier", before: "—", after: effectiveRole ? formatRoleLabel(effectiveRole) : "—" },
        ]}
        onConfirm={async (typedToken) => {
          if (!effectiveRole) {
            setErrorMsg("Select a role tier before provisioning this staff account.");
            return;
          }
          const normalizedEmail = email.trim().toLowerCase();
          if (liveMode) {
            try {
              await opsLiveApi.createStaff(
                {
                  fullName: fullName.trim(),
                  username: username.trim().toLowerCase(),
                  email: normalizedEmail,
                  role: effectiveRole,
                  password: initialPassword,
                  verificationCode: verificationCode.trim(),
                  typedConfirmationToken: typedToken,
                },
                devMode
              );
              await refreshStaffList(devMode);
              navigate(backPath);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Failed to provision staff account.");
            }
            return;
          }
          if (!staffUser) return;
          const res = mutateStaffAccountMock({
            actor: staffUser,
            targetEmail: normalizedEmail,
            targetRole: effectiveRole,
            action: "create",
            typedConfirmationToken: typedToken,
            fullName: fullName.trim(),
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          applyStaffMutation({
            audit: res.audit,
            createdStaff: res.staff
              ? {
                  ...res.staff,
                  username: username.trim().toLowerCase(),
                  emailVerified: true,
                }
              : undefined,
            targetEmail: normalizedEmail,
          });
          navigate(backPath);
        }}
      />
    </div>
  );
}

// =====================================================================
// 3. CENTRALIZED SETTINGS (/admin/settings) — Admin Manager + Developer Only
// =====================================================================
export function AdminSettingsPage() {
  const {
    liveMode,
    role,
    staffUser,
    couriers,
    saveCourier,
    shippingRules,
    saveShippingRules,
    defaultShoeBox,
    saveDefaultShoeBox,
    returnPolicy,
    saveReturnPolicy,
    couponSettings,
    saveCouponSettings,
    promoRules,
    savePromoRules,
    refreshCouriers,
    appendAudit,
  } = useOps();

  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<"chats" | "couriers" | "policies" | "vault">(
    initialTab === "couriers" || initialTab === "policies" || initialTab === "vault"
      ? initialTab
      : "chats"
  );
  const [chatCfg, setChatCfg] = useState(DEFAULT_CHAT_SETTINGS);
  const [ticketCfg, setTicketCfg] = useState(DEFAULT_TICKET_SETTINGS);
  const [retCfg, setRetCfg] = useState(returnPolicy ?? DEFAULT_RETURN_POLICY);
  const [cpnCfg, setCpnCfg] = useState(couponSettings ?? DEFAULT_COUPON_SETTINGS);
  const [prmCfg, setPrmCfg] = useState(promoRules ?? DEFAULT_PROMO_RULES);
  const [shipCfg, setShipCfg] = useState(shippingRules ?? DEFAULT_SHIPPING_RULES);
  const [boxCfg, setBoxCfg] = useState<DefaultShoeBox>(defaultShoeBox ?? DEFAULT_SHOE_BOX);
  const [vaultCfg, setVaultCfg] = useState(DEFAULT_VAULT_POLICIES);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingSave, setPendingSave] = useState<{
    key: string;
    title: string;
    token: string;
    value: Record<string, unknown>;
    diffs: Array<{ field: string; before: string; after: string }>;
  } | null>(null);

  const [connectCourierOpen, setConnectCourierOpen] = useState(false);
  const [newCourierCode, setNewCourierCode] = useState("");
  const [newCourierName, setNewCourierName] = useState("");
  const [newTierName, setNewTierName] = useState("REG");
  const [newTierRate, setNewTierRate] = useState("15000");
  const [newEtaMin, setNewEtaMin] = useState("2");
  const [newEtaMax, setNewEtaMax] = useState("4");
  const [courierListFilter, setCourierListFilter] = useState<"active" | "archived">("active");
  const [manageTarget, setManageTarget] = useState<OpsCourier | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRates, setBulkRates] = useState<Record<string, string>>({});
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [confirmCourier, setConfirmCourier] = useState<{
    mode: "create" | "toggle" | "manage" | "delete" | "restore";
    courier?: OpsCourier;
  } | null>(null);

  const isDev = role === "developer";
  const allowed = role === "admin_manager" || role === "developer";

  useEffect(() => {
    setBoxCfg(defaultShoeBox ?? DEFAULT_SHOE_BOX);
  }, [defaultShoeBox]);

  useEffect(() => {
    if (!liveMode || !allowed) return;
    let active = true;
    opsLiveApi
      .getPlatformSettings()
      .then(({ settings }) => {
        if (!active) return;
        const map = new Map(settings.map((s) => [s.key, s.value]));
        if (map.has("chat_settings")) setChatCfg({ ...DEFAULT_CHAT_SETTINGS, ...(map.get("chat_settings") as object) });
        if (map.has("ticket_settings")) setTicketCfg({ ...DEFAULT_TICKET_SETTINGS, ...(map.get("ticket_settings") as object) });
        if (map.has("return_policy")) setRetCfg({ ...DEFAULT_RETURN_POLICY, ...(map.get("return_policy") as object) });
        if (map.has("coupon_settings")) setCpnCfg({ ...DEFAULT_COUPON_SETTINGS, ...(map.get("coupon_settings") as object) });
        if (map.has("promo_rules")) setPrmCfg({ ...DEFAULT_PROMO_RULES, ...(map.get("promo_rules") as object) });
        if (map.has("shipping_rules")) setShipCfg({ ...DEFAULT_SHIPPING_RULES, ...(map.get("shipping_rules") as object) });
        if (map.has("default_shoe_box")) setBoxCfg({ ...DEFAULT_SHOE_BOX, ...(map.get("default_shoe_box") as object) });
        if (map.has("vault_policies")) setVaultCfg({ ...DEFAULT_VAULT_POLICIES, ...(map.get("vault_policies") as object) });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, allowed]);

  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Settings Restricted"
        message="Centralized operational Settings (/admin/settings) are restricted to Admin Manager and Developer."
      />
    );
  }

  const tabs: Array<{ id: typeof activeTab; label: string }> = [
    { id: "chats", label: "Customer Chats" },
    { id: "couriers", label: "Shipping Courier" },
    { id: "policies", label: "Store & Promo Policies" },
    { id: "vault", label: "Tax & Vault Policies" },
  ];

  return (
    <div className="space-y-5" data-testid="admin-settings-page">
      <div>
        <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
          Centralized Platform Settings
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
          All technical configurations live here for Admin Manager &amp; Developer roles. Every mutation requires auto-CAPSLOCK confirmation and records structured diffs in ops.audit_logs.
        </p>
      </div>

      {toast && (
        <p
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
        >
          {toast}
        </p>
      )}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            data-testid={`settings-tab-${t.id}`}
            aria-selected={activeTab === t.id}
            onClick={() => setActiveTab(t.id)}
            className={`h-9 px-3.5 rounded-[var(--radius-md)] text-[13px] font-semibold cursor-pointer ${
              activeTab === t.id
                ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === "chats" && (
        <div className="space-y-4">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4 max-w-[760px]">
          <div>
            <h2 className="text-[15px] font-bold">Customer Chats Configuration</h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Auto-close inactivity window, assignment mode, and automated greeting text.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
            <label className="block space-y-1">
              <span className="font-medium">Auto-Close Inactive Window (days)</span>
              <input
                type="number"
                min={1}
                max={365}
                data-testid="settings-chat-autoclose-input"
                value={chatCfg.autoCloseInactiveDays}
                onChange={(e) => setChatCfg({ ...chatCfg, autoCloseInactiveDays: Number(e.target.value) })}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Default Assignment Mode</span>
              <select
                value={chatCfg.defaultAssignmentMode}
                onChange={(e) =>
                  setChatCfg({ ...chatCfg, defaultAssignmentMode: e.target.value as "manual" | "round_robin" })
                }
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                <option value="manual">Manual Claim</option>
                <option value="round_robin">Round Robin</option>
              </select>
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="font-medium">Greeting Message</span>
              <input
                value={chatCfg.greetingMessage}
                onChange={(e) => setChatCfg({ ...chatCfg, greetingMessage: e.target.value })}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={chatCfg.requireProductContext}
                onChange={(e) => setChatCfg({ ...chatCfg, requireProductContext: e.target.checked })}
              />
              <span>Require attached product context on product inquiries</span>
            </label>
          </div>
          <button
            type="button"
            data-testid="settings-save-chats-btn"
            onClick={() =>
              setPendingSave({
                key: "chat_settings",
                title: "Save Customer Chat Settings",
                token: "CHAT-SETTINGS",
                value: chatCfg as unknown as Record<string, unknown>,
                diffs: [
                  { field: "autoCloseInactiveDays", before: "current", after: `${chatCfg.autoCloseInactiveDays}d` },
                  { field: "assignmentMode", before: "current", after: chatCfg.defaultAssignmentMode },
                ],
              })
            }
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
          >
            Save Chat Settings
          </button>
          </section>

          <ChatAutoReplySection onToast={(msg) => setToast(msg)} onError={setErrorMsg} />
        </div>
      )}

      {activeTab === "couriers" && (
        <div className="space-y-4">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <div>
              <h2 className="text-[15px] font-bold">Default Shoe Box</h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Standard single-pair parcel dimensions (cm) and gross weight (grams) shown on Couriers and used as the shipping baseline.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium">Length (cm)</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  data-testid="settings-box-length-input"
                  value={boxCfg.lengthCm}
                  onChange={(e) => setBoxCfg({ ...boxCfg, lengthCm: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Width (cm)</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  data-testid="settings-box-width-input"
                  value={boxCfg.widthCm}
                  onChange={(e) => setBoxCfg({ ...boxCfg, widthCm: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Height (cm)</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  data-testid="settings-box-height-input"
                  value={boxCfg.heightCm}
                  onChange={(e) => setBoxCfg({ ...boxCfg, heightCm: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Weight (g)</span>
                <input
                  type="number"
                  min={1}
                  max={50000}
                  step={10}
                  data-testid="settings-box-weight-input"
                  value={boxCfg.weightGrams}
                  onChange={(e) => setBoxCfg({ ...boxCfg, weightGrams: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
            </div>
            <button
              type="button"
              data-testid="settings-save-box-btn"
              onClick={() => {
                const vals = [boxCfg.lengthCm, boxCfg.widthCm, boxCfg.heightCm, boxCfg.weightGrams];
                if (vals.some((v) => !Number.isInteger(v) || v <= 0)) {
                  setErrorMsg("Default shoe box dimensions and weight must be positive whole numbers.");
                  return;
                }
                setErrorMsg(null);
                setPendingSave({
                  key: "default_shoe_box",
                  title: "Save Default Shoe Box",
                  token: "DEFAULT-SHOE-BOX",
                  value: boxCfg as unknown as Record<string, unknown>,
                  diffs: [
                    {
                      field: "dimensionsCm",
                      before: `${defaultShoeBox.lengthCm}×${defaultShoeBox.widthCm}×${defaultShoeBox.heightCm} cm`,
                      after: `${boxCfg.lengthCm}×${boxCfg.widthCm}×${boxCfg.heightCm} cm`,
                    },
                    {
                      field: "weightGrams",
                      before: `${defaultShoeBox.weightGrams} g`,
                      after: `${boxCfg.weightGrams} g`,
                    },
                  ],
                });
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
            >
              Save Default Shoe Box
            </button>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-bold">Shipping Rules</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Default coverage region, automatic AWB mode, and free-shipping/insurance thresholds.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="settings-update-rates-btn"
                  onClick={() => {
                    const map: Record<string, string> = {};
                    for (const c of couriers) {
                      for (const t of c.serviceTiers) map[t.id] = String(t.baseRateIdr);
                    }
                    setBulkRates(map);
                    setBulkOpen(true);
                  }}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Update Rates
                </button>
                <button
                  type="button"
                  data-testid="settings-connect-courier-btn"
                  onClick={() => setConnectCourierOpen(true)}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Connect Courier
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-[13px]">
              <label className="block space-y-1">
                <span className="font-medium">Default Region</span>
                <select
                  value={shipCfg.defaultRegion}
                  onChange={(e) =>
                    setShipCfg({
                      ...shipCfg,
                      defaultRegion: e.target.value as "nationwide" | "java_bali" | "jabodetabek",
                    })
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="nationwide">Nationwide</option>
                  <option value="java_bali">Java &amp; Bali</option>
                  <option value="jabodetabek">Jabodetabek</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Free Shipping Threshold (IDR)</span>
                <input
                  type="number"
                  min={0}
                  value={shipCfg.freeShippingThresholdIdr}
                  onChange={(e) => setShipCfg({ ...shipCfg, freeShippingThresholdIdr: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Insurance Above (IDR)</span>
                <input
                  type="number"
                  min={0}
                  value={shipCfg.insuranceRequiredAboveIdr}
                  onChange={(e) => setShipCfg({ ...shipCfg, insuranceRequiredAboveIdr: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </label>
            </div>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={shipCfg.autoAwbEnabled}
                onChange={(e) => setShipCfg({ ...shipCfg, autoAwbEnabled: e.target.checked })}
                className="w-4 h-4 accent-[var(--brand-primary-aa)]"
              />
              <span>Enable Auto-AWB generation</span>
            </label>
            <div>
              <button
                type="button"
                data-testid="settings-save-shipping-rules-btn"
                onClick={() =>
                  setPendingSave({
                    key: "shipping_rules",
                    title: "Save Shipping Rules",
                    token: "SHIPPING-RULES",
                    value: shipCfg as unknown as Record<string, unknown>,
                    diffs: [
                      { field: "defaultRegion", before: "current", after: shipCfg.defaultRegion },
                      { field: "freeShippingThresholdIdr", before: "current", after: formatIdr(shipCfg.freeShippingThresholdIdr) },
                    ],
                  })
                }
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                Save Shipping Rules
              </button>
            </div>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            {(() => {
              const liveCount = countLiveCheckoutCouriers(couriers);
              const nonDeleted = couriers.filter(
                (c) => getCourierLifecycleStatus(c) !== "archived"
              );
              const archived = couriers.filter(
                (c) => getCourierLifecycleStatus(c) === "archived"
              );
              const visibleCouriers = courierListFilter === "archived" ? archived : nonDeleted;
              return (
                <>
                  <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[14.5px] font-bold">
                      Connected Courier Service Tiers ({nonDeleted.length})
                    </h2>
                    <div
                      role="tablist"
                      aria-label="Courier list filter"
                      className="inline-flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12px]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={courierListFilter === "active"}
                        data-testid="settings-couriers-view-active"
                        onClick={() => setCourierListFilter("active")}
                        className={`h-7 px-2.5 rounded-[var(--radius-sm)] font-semibold cursor-pointer transition-none ${
                          courierListFilter === "active"
                            ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        All Active / Pending ({nonDeleted.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={courierListFilter === "archived"}
                        data-testid="settings-couriers-view-archived"
                        onClick={() => setCourierListFilter("archived")}
                        className={`h-7 px-2.5 rounded-[var(--radius-sm)] font-semibold cursor-pointer transition-none ${
                          courierListFilter === "archived"
                            ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]"
                        }`}
                      >
                        Archived / Deleted ({archived.length})
                      </button>
                    </div>
                  </div>
                  <div tabIndex={0} role="region" aria-label="Settings courier tiers" className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Courier</th>
                          <th className="py-2.5 px-4 font-medium">Code</th>
                          <th className="py-2.5 px-4 font-medium">Service Tiers</th>
                          <th className="py-2.5 px-4 font-medium">Status</th>
                          <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {visibleCouriers.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 px-4 text-center text-[12.5px] text-[var(--text-muted)]">
                              {courierListFilter === "archived"
                                ? "No soft-deleted couriers in the archive."
                                : "No couriers configured."}
                            </td>
                          </tr>
                        ) : (
                          visibleCouriers.map((c) => {
                            const lc = getCourierLifecycleStatus(c);
                            const meta = getCourierLifecycleMeta(lc);
                            const isLastLive = lc === "live" && liveCount <= 1;
                            const hasUnpublished = hasUnpublishedCourierChanges(c);
                            return (
                              <tr key={c.id} className="min-h-[56px]">
                                <td className="px-4 py-3 font-semibold whitespace-nowrap">
                                  <span className="inline-flex items-center gap-2.5">
                                    <CourierLogo code={c.courierCode} name={c.courierName} size="sm" />
                                    <span>{c.courierName}</span>
                                  </span>
                                </td>
                                <td className="px-4 py-3 font-mono text-[12px] whitespace-nowrap">{c.courierCode}</td>
                                <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                                  {c.serviceTiers.map((t) => `${t.tierName} (${formatIdr(t.baseRateIdr)})`).join(" · ")}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <div className="inline-flex flex-wrap items-center gap-1.5">
                                    <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                                    {hasUnpublished && (
                                      <StatusBadge tone="warning">Unpublished changes</StatusBadge>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  {lc === "archived" ? (
                                    <button
                                      type="button"
                                      data-testid={`settings-restore-courier-${c.courierCode}`}
                                      onClick={() => setConfirmCourier({ mode: "restore", courier: c })}
                                      className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer transition-none"
                                    >
                                      Restore
                                    </button>
                                  ) : (
                                    <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        data-testid={`settings-manage-tiers-${c.courierCode}`}
                                        onClick={() => setManageTarget({
                                          ...c,
                                          serviceTiers: c.serviceTiers.map((t) => ({ ...t })),
                                        })}
                                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer transition-none"
                                      >
                                        Edit / Tiers
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`settings-delete-courier-${c.courierCode}`}
                                        disabled={isLastLive}
                                        title={
                                          isLastLive
                                            ? "At least one live courier must remain active for Customer Checkout."
                                            : undefined
                                        }
                                        onClick={() => {
                                          if (isLastLive) return;
                                          setConfirmCourier({ mode: "delete", courier: c });
                                        }}
                                        className="h-8 px-2.5 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] text-[12px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-none"
                                      >
                                        Soft-Delete
                                      </button>
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={lc === "live"}
                                        aria-label={`Toggle ${c.courierName} checkout status`}
                                        data-testid={`settings-toggle-courier-${c.courierCode}`}
                                        disabled={isLastLive}
                                        title={
                                          isLastLive
                                            ? "At least one live courier must remain active for Customer Checkout."
                                            : undefined
                                        }
                                        onClick={() => {
                                          if (isLastLive) return;
                                          setConfirmCourier({ mode: "toggle", courier: c });
                                        }}
                                        className={`relative w-10 h-6 rounded-full transition-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                          lc === "live" ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-strong)]"
                                        }`}
                                      >
                                        <span
                                          className={`block w-4 h-4 rounded-full bg-white mx-1 transition-none ${
                                            lc === "live" ? "translate-x-4" : "translate-x-0"
                                          }`}
                                        />
                                      </button>
                                      {isLastLive && (
                                        <span
                                          data-testid={`settings-courier-min-one-hint-${c.courierCode}`}
                                          className="block w-full text-[11px] font-medium text-[var(--status-warning-ink)] text-right"
                                        >
                                          Min. 1 live courier required
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}
          </section>

          <CourierExternalApiSection
            couriers={couriers}
            onToast={(msg) => setToast(msg)}
            onError={(msg) => setErrorMsg(msg)}
          />
        </div>
      )}

      {activeTab === "policies" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Return Policy</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Return eligibility window and exchange toggles.</p>
            <label className="block space-y-1">
              <span className="font-medium">Return Window (days)</span>
              <input
                type="number"
                min={1}
                max={90}
                value={retCfg.windowDays}
                onChange={(e) => setRetCfg({ ...retCfg, windowDays: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={retCfg.allowSizeExchange}
                onChange={(e) => setRetCfg({ ...retCfg, allowSizeExchange: e.target.checked })}
              />
              <span>Allow Size Exchange</span>
            </label>
            <button
              type="button"
              onClick={() =>
                setPendingSave({
                  key: "return_policy",
                  title: "Save Return Policy",
                  token: "RETURN-POLICY",
                  value: retCfg as unknown as Record<string, unknown>,
                  diffs: [{ field: "windowDays", before: "current", after: `${retCfg.windowDays}d` }],
                })
              }
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
            >
              Save Return Policy
            </button>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Coupon Settings</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Non-stacking coupon defaults and expiry alerts.</p>
            <label className="block space-y-1">
              <span className="font-medium">Expiring Soon Notice (days)</span>
              <input
                type="number"
                min={1}
                max={180}
                value={cpnCfg.expiringSoonDays}
                onChange={(e) => setCpnCfg({ ...cpnCfg, expiringSoonDays: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Default Per-User Limit</span>
              <input
                type="number"
                min={1}
                max={20}
                value={cpnCfg.defaultPerUserLimit}
                onChange={(e) => setCpnCfg({ ...cpnCfg, defaultPerUserLimit: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                setPendingSave({
                  key: "coupon_settings",
                  title: "Save Coupon Settings",
                  token: "COUPON-SETTINGS",
                  value: cpnCfg as unknown as Record<string, unknown>,
                  diffs: [{ field: "expiringSoonDays", before: "current", after: `${cpnCfg.expiringSoonDays}d` }],
                })
              }
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
            >
              Save Coupon Settings
            </button>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Flash Sale Promo Rules</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Guardrails for scheduled flash sale discounts.</p>
            <label className="block space-y-1">
              <span className="font-medium">Max Discount Percent (%)</span>
              <input
                type="number"
                min={1}
                max={80}
                value={prmCfg.maxDiscountPercent}
                onChange={(e) => setPrmCfg({ ...prmCfg, maxDiscountPercent: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prmCfg.allowCouponOverlap}
                onChange={(e) => setPrmCfg({ ...prmCfg, allowCouponOverlap: e.target.checked })}
              />
              <span>Allow coupon overlap during active flash sales</span>
            </label>
            <button
              type="button"
              onClick={() =>
                setPendingSave({
                  key: "promo_rules",
                  title: "Save Promo Rules",
                  token: "PROMO-RULES",
                  value: prmCfg as unknown as Record<string, unknown>,
                  diffs: [{ field: "maxDiscountPercent", before: "current", after: `${prmCfg.maxDiscountPercent}%` }],
                })
              }
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
            >
              Save Promo Rules
            </button>
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Support Ticket Settings</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Response SLA targets and evidence attachment rules.</p>
            <label className="block space-y-1">
              <span className="font-medium">First Response SLA (minutes)</span>
              <input
                type="number"
                min={5}
                max={1440}
                value={ticketCfg.slaFirstResponseMinutes}
                onChange={(e) => setTicketCfg({ ...ticketCfg, slaFirstResponseMinutes: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={ticketCfg.allowCustomerAttachments}
                onChange={(e) => setTicketCfg({ ...ticketCfg, allowCustomerAttachments: e.target.checked })}
              />
              <span>Allow customer WebP evidence attachments</span>
            </label>
            <button
              type="button"
              onClick={() =>
                setPendingSave({
                  key: "ticket_settings",
                  title: "Save Ticket Settings",
                  token: "TICKET-SETTINGS",
                  value: ticketCfg as unknown as Record<string, unknown>,
                  diffs: [{ field: "slaFirstResponseMinutes", before: "current", after: `${ticketCfg.slaFirstResponseMinutes}m` }],
                })
              }
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
            >
              Save Ticket Settings
            </button>
          </section>
        </div>
      )}

      {activeTab === "vault" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Tax (PPN) &amp; Service Charge</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Statutory VAT/PPN and flat service fees require Developer clearance and <code className="font-mono">CONFIRM-FEES</code>.
            </p>
            {isDev ? (
              <Link
                to="/dev/fees"
                className="inline-flex h-9 px-4 items-center rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold"
              >
                Open Tax &amp; Fees Console →
              </Link>
            ) : (
              <StatusBadge tone="warning">Developer Only (HTTP 403 for Admin Manager)</StatusBadge>
            )}
          </section>

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">PII Vault Dormancy &amp; TTL Policy</h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              Developer-only mutation controls. Admin Manager has read-only visibility here.
            </p>
            <label className="block space-y-1">
              <span className="font-medium">Dormancy Threshold (days)</span>
              <input
                type="number"
                min={7}
                max={365}
                disabled={!isDev}
                value={vaultCfg.dormancyThresholdDays}
                onChange={(e) => setVaultCfg({ ...vaultCfg, dormancyThresholdDays: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num disabled:opacity-60"
              />
            </label>
            {isDev ? (
              <button
                type="button"
                onClick={() =>
                  setPendingSave({
                    key: "vault_policies",
                    title: "Save Vault Policy",
                    token: "VAULT-POLICIES",
                    value: vaultCfg as unknown as Record<string, unknown>,
                    diffs: [
                      { field: "dormancyThresholdDays", before: "current", after: `${vaultCfg.dormancyThresholdDays}d` },
                    ],
                  })
                }
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
              >
                Save Vault Policy
              </button>
            ) : (
              <StatusBadge tone="info">Read-only · Developer approval required</StatusBadge>
            )}
          </section>
        </div>
      )}

      {pendingSave && (
        <TypedConfirmCrudModal
          open
          onClose={() => setPendingSave(null)}
          title={pendingSave.title}
          description="Configuration updates apply immediately and write structured diffs to ops.audit_logs."
          expectedToken={pendingSave.token}
          diffs={pendingSave.diffs}
          onConfirm={async (tok) => {
            try {
              if (liveMode) {
                await opsLiveApi.updatePlatformSetting(pendingSave.key, pendingSave.value, tok);
              } else if (staffUser) {
                if (pendingSave.key === "shipping_rules") {
                  saveShippingRules(
                    shipCfg,
                    createAuditEntry("governance", "SHIPPING_RULES_UPDATED", staffUser, "shipping_rules", "previous", shipCfg.defaultRegion)
                  );
                } else if (pendingSave.key === "default_shoe_box") {
                  saveDefaultShoeBox(
                    boxCfg,
                    createAuditEntry(
                      "governance",
                      "DEFAULT_SHOE_BOX_UPDATED",
                      staffUser,
                      "default_shoe_box",
                      `${defaultShoeBox.lengthCm}x${defaultShoeBox.widthCm}x${defaultShoeBox.heightCm}cm ${defaultShoeBox.weightGrams}g`,
                      `${boxCfg.lengthCm}x${boxCfg.widthCm}x${boxCfg.heightCm}cm ${boxCfg.weightGrams}g`
                    )
                  );
                } else if (pendingSave.key === "return_policy") {
                  saveReturnPolicy(
                    retCfg,
                    createAuditEntry("governance", "RETURN_POLICY_UPDATED", staffUser, "return_policy", "previous", `${retCfg.windowDays}d`)
                  );
                } else if (pendingSave.key === "coupon_settings") {
                  saveCouponSettings(
                    cpnCfg,
                    createAuditEntry("governance", "COUPON_SETTINGS_UPDATED", staffUser, "coupon_settings", "previous", `${cpnCfg.expiringSoonDays}d`)
                  );
                } else if (pendingSave.key === "promo_rules") {
                  savePromoRules(
                    prmCfg,
                    createAuditEntry("governance", "PROMO_RULES_UPDATED", staffUser, "promo_rules", "previous", `${prmCfg.maxDiscountPercent}%`)
                  );
                } else {
                  appendAudit(
                    createAuditEntry("governance", `${pendingSave.key.toUpperCase()}_UPDATED`, staffUser, pendingSave.key, "previous", "updated")
                  );
                }
              }
              setErrorMsg(null);
              setToast(`${pendingSave.title} saved.`);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Failed to save setting.");
            }
          }}
        />
      )}

      <ModalShell
        open={connectCourierOpen}
        title="Add New Courier"
        onClose={() => setConnectCourierOpen(false)}
      >
        <div className="space-y-3">
          <p
            data-testid="settings-courier-pending-notice"
            className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] font-medium text-[var(--status-warning-ink)]"
          >
            Added as Pending Approval — apply to Customer Checkout from Couriers page.
          </p>
          <label className="block space-y-1">
            <span className="font-medium">Courier Code (alphanumeric)</span>
            <input
              data-testid="settings-courier-code-input"
              value={newCourierCode}
              onChange={(e) =>
                setNewCourierCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))
              }
              maxLength={16}
              placeholder="e.g., LION"
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono uppercase"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Display Name</span>
            <input
              data-testid="settings-courier-name-input"
              value={newCourierName}
              onChange={(e) => setNewCourierName(e.target.value)}
              maxLength={60}
              placeholder="e.g., Lion Parcel"
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium">Service Tier</span>
              <input
                data-testid="settings-courier-tier-input"
                value={newTierName}
                onChange={(e) => setNewTierName(e.target.value)}
                maxLength={40}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Base Rate (IDR)</span>
              <input
                data-testid="settings-courier-rate-input"
                {...numericInputProps}
                value={newTierRate}
                onChange={(e) => setNewTierRate(sanitizeNumericInput(e.target.value))}
                placeholder="15000"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium">Min ETA (days)</span>
              <input
                data-testid="settings-courier-eta-min-input"
                {...numericInputProps}
                value={newEtaMin}
                onChange={(e) => setNewEtaMin(sanitizeNumericInput(e.target.value))}
                placeholder="2"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Max ETA (days)</span>
              <input
                data-testid="settings-courier-eta-max-input"
                {...numericInputProps}
                value={newEtaMax}
                onChange={(e) => setNewEtaMax(sanitizeNumericInput(e.target.value))}
                placeholder="4"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConnectCourierOpen(false)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer transition-none"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="settings-courier-continue-btn"
              onClick={() => {
                const etaMin = Number(newEtaMin);
                const etaMax = Number(newEtaMax);
                const rate = Number(newTierRate);
                if (newCourierCode.trim().length < 2 || newCourierName.trim().length < 2) {
                  setErrorMsg("Enter a courier code (min 2 chars) and display name.");
                  return;
                }
                if (!/^\d+$/.test(newTierRate) || rate < 0) {
                  setErrorMsg("Base rate must be a non-negative whole number.");
                  return;
                }
                if (!Number.isInteger(etaMin) || etaMin < 1 || !Number.isInteger(etaMax) || etaMax < etaMin) {
                  setErrorMsg("ETA days must be whole numbers with Max ETA >= Min ETA >= 1.");
                  return;
                }
                setErrorMsg(null);
                setConnectCourierOpen(false);
                setConfirmCourier({ mode: "create" });
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer transition-none"
            >
              Continue to Confirm
            </button>
          </div>
        </div>
      </ModalShell>

      <ModalShell
        open={bulkOpen}
        title="Bulk Update Rates (Integer IDR)"
        onClose={() => setBulkOpen(false)}
      >
        <div className="space-y-3">
          {couriers.flatMap((c) =>
            c.serviceTiers.map((t) => (
              <label key={t.id} className="flex items-center justify-between gap-3">
                <span className="font-medium truncate">
                  {c.courierName} · {t.tierName}
                </span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={bulkRates[t.id] ?? String(t.baseRateIdr)}
                  onChange={(e) => setBulkRates((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  className="w-36 h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num text-right"
                />
              </label>
            ))
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const updates = Object.entries(bulkRates).map(([tierId, val]) => ({
                  tierId,
                  baseRateIdr: Number(val),
                }));
                const check = validateBulkRateUpdates(updates);
                if (!check.ok) {
                  setErrorMsg(check.error);
                  return;
                }
                setErrorMsg(null);
                setBulkOpen(false);
                setConfirmBulk(true);
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
            >
              Continue to Confirm
            </button>
          </div>
        </div>
      </ModalShell>

      <ModalShell
        open={Boolean(manageTarget)}
        title={`Edit Courier · ${manageTarget?.courierName ?? ""}`}
        onClose={() => setManageTarget(null)}
      >
        {manageTarget && (
          <div className="space-y-3">
            {getCourierLifecycleStatus(manageTarget) === "live" && (
              <p
                data-testid="settings-courier-e1-notice"
                className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] font-medium text-[var(--status-warning-ink)]"
              >
                Saved as Unpublished changes — Customer Checkout keeps the previous approved settings until re-confirmed on Couriers.
              </p>
            )}
            <label className="block space-y-1">
              <span className="font-medium">Display Name</span>
              <input
                data-testid="settings-edit-courier-name-input"
                value={manageTarget.courierName}
                onChange={(e) => setManageTarget({ ...manageTarget, courierName: e.target.value })}
                maxLength={60}
                className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            {manageTarget.serviceTiers.map((t, idx) => (
              <div
                key={t.id}
                className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
              >
                <input
                  aria-label="Tier name"
                  value={t.tierName}
                  onChange={(e) =>
                    setManageTarget({
                      ...manageTarget,
                      serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                        i === idx ? { ...row, tierName: e.target.value } : row
                      ),
                    })
                  }
                  className="col-span-5 h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)]"
                />
                <input
                  aria-label="Base rate IDR"
                  data-testid={`settings-edit-tier-rate-${idx}`}
                  {...numericInputProps}
                  value={String(t.baseRateIdr)}
                  onChange={(e) => {
                    const digits = sanitizeNumericInput(e.target.value);
                    setManageTarget({
                      ...manageTarget,
                      serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                        i === idx ? { ...row, baseRateIdr: digits ? Number(digits) : 0 } : row
                      ),
                    });
                  }}
                  className="col-span-4 h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono-num"
                />
                <label className="col-span-3 inline-flex items-center justify-end gap-1.5 text-[12px]">
                  <input
                    type="checkbox"
                    checked={t.isActive}
                    onChange={(e) =>
                      setManageTarget({
                        ...manageTarget,
                        serviceTiers: manageTarget.serviceTiers.map((row, i) =>
                          i === idx ? { ...row, isActive: e.target.checked } : row
                        ),
                      })
                    }
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  Active
                </label>
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManageTarget(null)}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer transition-none"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="settings-edit-courier-continue-btn"
                onClick={() => {
                  const target = manageTarget;
                  setManageTarget(null);
                  setConfirmCourier({ mode: "manage", courier: target });
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer transition-none"
              >
                Continue to Confirm
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {confirmBulk && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmBulk(false)}
          title="Confirm Bulk Rate Update"
          description="Type BULK-RATES to apply updated integer IDR base rates."
          expectedToken="BULK-RATES"
          diffs={[
            {
              field: "tiersUpdated",
              before: "—",
              after: `${Object.keys(bulkRates).length} service tier(s)`,
            },
          ]}
          onConfirm={async (typedToken) => {
            const updates = Object.entries(bulkRates).map(([tierId, val]) => ({
              tierId,
              baseRateIdr: Number(val),
            }));
            if (liveMode) {
              try {
                await opsLiveApi.bulkUpdateCourierRates(updates, typedToken);
                await refreshCouriers();
                setToast("Bulk courier rates updated.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Bulk rate update failed.");
              }
              return;
            }
            if (!staffUser) return;
            const rateMap = new Map(updates.map((u) => [u.tierId, u.baseRateIdr]));
            for (const c of couriers) {
              saveCourier(
                {
                  ...c,
                  serviceTiers: c.serviceTiers.map((t) =>
                    rateMap.has(t.id) ? { ...t, baseRateIdr: rateMap.get(t.id)! } : t
                  ),
                },
                createAuditEntry("governance", "COURIER_RATES_BULK_UPDATED", staffUser, c.courierCode, "previous rates", "bulk IDR rates saved")
              );
            }
            setToast("Bulk courier rates updated.");
          }}
        />
      )}

      {confirmCourier && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmCourier(null)}
          risk={confirmCourier.mode === "delete" ? "destructive" : "standard"}
          title={
            confirmCourier.mode === "create"
              ? `Add Courier (Pending Approval) · ${newCourierCode}`
              : confirmCourier.mode === "manage"
                ? getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                  ? `Stage Unpublished Changes · ${confirmCourier.courier?.courierCode}`
                  : `Update Courier · ${confirmCourier.courier?.courierCode}`
                : confirmCourier.mode === "delete"
                  ? `Soft-Delete Courier · ${confirmCourier.courier?.courierCode}`
                  : confirmCourier.mode === "restore"
                    ? `Restore Courier (Pending Approval) · ${confirmCourier.courier?.courierCode}`
                    : `${getCourierLifecycleStatus(confirmCourier.courier!) === "live" ? "Pause" : "Apply to Checkout"} · ${confirmCourier.courier?.courierCode}`
          }
          description={
            confirmCourier.mode === "create"
              ? "New couriers are saved as Pending Approval — apply to Customer Checkout from the Couriers page."
              : confirmCourier.mode === "manage" && getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                ? "Live edits are saved as Unpublished changes — Customer Checkout keeps the previous approved settings until re-confirmed on Couriers."
                : confirmCourier.mode === "delete"
                  ? "Archives this courier (soft-delete). Historical and in-flight orders keep their courier snapshot."
                  : confirmCourier.mode === "restore"
                    ? "Restores strictly to Pending Approval (NOT directly live on Customer Checkout)."
                    : "Courier configuration changes write structured diffs to ops.audit_logs."
          }
          expectedToken={
            confirmCourier.mode === "create"
              ? newCourierCode
              : confirmCourier.mode === "delete"
                ? `DELETE ${confirmCourier.courier!.courierCode}`
                : confirmCourier.mode === "restore"
                  ? `RESTORE ${confirmCourier.courier!.courierCode}`
                  : confirmCourier.mode === "toggle"
                    ? getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                      ? `PAUSE ${confirmCourier.courier!.courierCode}`
                      : `APPLY ${confirmCourier.courier!.courierCode}`
                    : confirmCourier.courier!.courierCode
          }
          diffs={
            confirmCourier.mode === "create"
              ? [
                  {
                    field: "courier",
                    before: "—",
                    after: `${newCourierName} (${newTierName} ${formatIdr(Number(newTierRate))}, ${newEtaMin}-${newEtaMax}d)`,
                  },
                  { field: "storefrontStatus", before: "—", after: "pending_approval" },
                ]
              : confirmCourier.mode === "manage"
                ? [
                    {
                      field: "delivery",
                      before:
                        getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                          ? "live snapshot"
                          : "draft/paused",
                      after:
                        getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                          ? "Unpublished changes (pending re-confirm)"
                          : `${confirmCourier.courier!.serviceTiers.length} tier(s) updated`,
                    },
                  ]
                : confirmCourier.mode === "delete"
                  ? [
                      {
                        field: "status",
                        before: getCourierLifecycleStatus(confirmCourier.courier!),
                        after: "archived (soft-deleted)",
                      },
                    ]
                  : confirmCourier.mode === "restore"
                    ? [{ field: "storefrontStatus", before: "archived", after: "pending_approval" }]
                    : [
                        {
                          field: "storefrontStatus",
                          before: getCourierLifecycleStatus(confirmCourier.courier!),
                          after:
                            getCourierLifecycleStatus(confirmCourier.courier!) === "live"
                              ? "paused"
                              : "live",
                        },
                      ]
          }
          onConfirm={async (tok) => {
            try {
              const mode = confirmCourier.mode;
              const target = confirmCourier.courier;
              if (liveMode) {
                if (mode === "create") {
                  await opsLiveApi.createCourier(
                    {
                      courierCode: newCourierCode,
                      courierName: newCourierName,
                      serviceTiers: [
                        {
                          tierName: newTierName || "REG",
                          pricingMode: "flat_idr",
                          baseRateIdr: Math.max(0, Number(newTierRate) || 15000),
                          etaMinDays: Math.max(1, Number(newEtaMin) || 2),
                          etaMaxDays: Math.max(Math.max(1, Number(newEtaMin) || 2), Number(newEtaMax) || 4),
                          isActive: true,
                        },
                      ],
                    },
                    tok
                  );
                } else if (mode === "manage" && target) {
                  await opsLiveApi.updateCourier(
                    target.id,
                    {
                      courierName: target.courierName,
                      serviceTiers: target.serviceTiers,
                    },
                    tok
                  );
                } else if (mode === "delete" && target) {
                  await opsLiveApi.deleteCourier(target.id, tok);
                } else if (mode === "restore" && target) {
                  await opsLiveApi.restoreCourier(target.id, tok);
                } else if (target) {
                  if (getCourierLifecycleStatus(target) === "live") {
                    await opsLiveApi.pauseCourier(target.id, tok);
                  } else {
                    await opsLiveApi.applyCourier(target.id, tok);
                  }
                }
                await refreshCouriers();
              } else if (staffUser) {
                if (mode === "create") {
                  const etaMin = Math.max(1, Number(newEtaMin) || 2);
                  const etaMax = Math.max(etaMin, Number(newEtaMax) || 4);
                  const created: OpsCourier = {
                    id: `crr_mock_${newCourierCode.toLowerCase()}_${Date.now()}`,
                    courierCode: newCourierCode,
                    courierName: newCourierName,
                    isActive: true,
                    storefrontStatus: "pending_approval",
                    deletedAt: null,
                    unpublishedChanges: null,
                    coverageRegion: "nationwide",
                    trackingMode: "auto_awb",
                    priority: couriers.length + 1,
                    serviceTiers: [
                      {
                        id: `ctr_mock_${newCourierCode.toLowerCase()}_${Date.now()}`,
                        tierName: newTierName || "REG",
                        pricingMode: "flat_idr",
                        baseRateIdr: Math.max(0, Number(newTierRate) || 15000),
                        etaMinDays: etaMin,
                        etaMaxDays: etaMax,
                        isActive: true,
                      },
                    ],
                  };
                  saveCourier(
                    created,
                    createAuditEntry("couriers", "COURIER_CREATED", staffUser, created.courierCode, "—", "pending_approval")
                  );
                } else if (mode === "manage" && target) {
                  if (getCourierLifecycleStatus(target) === "live") {
                    const liveOriginal = couriers.find((c) => c.id === target.id) ?? target;
                    saveCourier(
                      {
                        ...liveOriginal,
                        unpublishedChanges: {
                          ...(liveOriginal.unpublishedChanges ?? {}),
                          courierName: target.courierName,
                          serviceTiers: target.serviceTiers,
                        },
                      },
                      createAuditEntry(
                        "couriers",
                        "COURIER_CHANGES_STAGED",
                        staffUser,
                        target.courierCode,
                        "live snapshot",
                        "Unpublished changes staged"
                      )
                    );
                  } else {
                    saveCourier(
                      target,
                      createAuditEntry("couriers", "COURIER_UPDATED", staffUser, target.courierCode, "previous tiers", "tiers updated")
                    );
                  }
                } else if (mode === "delete" && target) {
                  if (
                    getCourierLifecycleStatus(target) === "live" &&
                    countLiveCheckoutCouriers(couriers) <= 1
                  ) {
                    setErrorMsg("At least one live courier must remain active for Customer Checkout (MIN_ONE_ACTIVE_COURIER).");
                    return;
                  }
                  saveCourier(
                    {
                      ...target,
                      isActive: false,
                      storefrontStatus: "paused",
                      deletedAt: new Date().toISOString(),
                    },
                    createAuditEntry("couriers", "COURIER_SOFT_DELETED", staffUser, target.courierCode, "active", "archived")
                  );
                } else if (mode === "restore" && target) {
                  saveCourier(
                    {
                      ...target,
                      isActive: true,
                      deletedAt: null,
                      storefrontStatus: "pending_approval",
                    },
                    createAuditEntry("couriers", "COURIER_RESTORED", staffUser, target.courierCode, "archived", "pending_approval")
                  );
                } else if (target) {
                  const isCurrentlyLive = getCourierLifecycleStatus(target) === "live";
                  if (isCurrentlyLive && countLiveCheckoutCouriers(couriers) <= 1) {
                    setErrorMsg("At least one live courier must remain active for Customer Checkout (MIN_ONE_ACTIVE_COURIER).");
                    return;
                  }
                  saveCourier(
                    {
                      ...target,
                      isActive: !isCurrentlyLive,
                      storefrontStatus: isCurrentlyLive ? "paused" : "live",
                    },
                    createAuditEntry(
                      "couriers",
                      isCurrentlyLive ? "COURIER_PAUSED" : "COURIER_APPLIED_TO_CHECKOUT",
                      staffUser,
                      target.courierCode,
                      isCurrentlyLive ? "live" : "paused",
                      isCurrentlyLive ? "paused" : "live"
                    )
                  );
                }
              }
              setErrorMsg(null);
              if (mode === "create") {
                setNewCourierCode("");
                setNewCourierName("");
                setNewTierName("REG");
                setNewTierRate("15000");
                setNewEtaMin("2");
                setNewEtaMax("4");
                setToast("Added as Pending Approval — apply to Customer Checkout from Couriers page.");
              } else if (mode === "manage" && target && getCourierLifecycleStatus(target) === "live") {
                setToast("Saved as Unpublished changes — Customer Checkout keeps the previous approved settings until re-confirmed on Couriers.");
              } else if (mode === "delete") {
                setToast(`${target?.courierName ?? "Courier"} moved to Archived / Deleted.`);
              } else if (mode === "restore") {
                setToast(`${target?.courierName ?? "Courier"} restored to Pending Approval.`);
              } else {
                setToast("Courier configuration updated.");
              }
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Courier update failed.");
            }
          }}
        />
      )}
    </div>
  );
}

// =====================================================================
// 4. STANDARDIZED PAGINATED AUDIT HISTORY (/admin/audit/* & /dev/audit/*)
//    Strictly Developer ONLY across ALL scopes (FR-1100-29 & FR-1100-30).
// =====================================================================
type AuditLogPageScope =
  | "orders"
  | "products"
  | "flash_sales"
  | "coupons"
  | "tickets"
  | "returns"
  | "couriers"
  | "chats"
  | "all";

const AUDIT_PAGE_META: Record<
  AuditLogPageScope,
  {
    title: string;
    subtitle: string;
    filterModalTitle: string;
    apiScope:
      | "order"
      | "product"
      | "flash_sale"
      | "coupon"
      | "support_ticket"
      | "return"
      | "courier"
      | "chat"
      | "full";
    exportTitle: string;
    detailBasePath: string;
  }
> = {
  orders: {
    title: "Orders Audit History",
    subtitle: "Append-only ledger · Zero UPDATE/DELETE privileges granted on ops.audit_logs.",
    filterModalTitle: "Order Audit Filters",
    apiScope: "order",
    exportTitle: "Order",
    detailBasePath: "/admin/audit/orders",
  },
  products: {
    title: "Products Audit History",
    subtitle: "Append-only ledger · Zero UPDATE/DELETE privileges granted on ops.audit_logs.",
    filterModalTitle: "Product Audit Filters",
    apiScope: "product",
    exportTitle: "Product",
    detailBasePath: "/admin/audit/products",
  },
  flash_sales: {
    title: "Flash Sale Audit History",
    subtitle: "Tracks flash sale schedules, drafts, pauses, early endings, cancellations, and promo banners.",
    filterModalTitle: "Flash Sale Audit Filters",
    apiScope: "flash_sale",
    exportTitle: "Flash Sale",
    detailBasePath: "/dev/audit/flash-sales",
  },
  coupons: {
    title: "Coupon Audit History",
    subtitle: "Tracks coupon creation, dynamic T&C rule edits, deactivations, and settings changes.",
    filterModalTitle: "Coupon Audit Filters",
    apiScope: "coupon",
    exportTitle: "Coupon",
    detailBasePath: "/dev/audit/coupons",
  },
  tickets: {
    title: "Support Ticket Audit History",
    subtitle: "Developer-only immutable audit of ticket claims, priority updates, internal notes, and status changes.",
    filterModalTitle: "Support Ticket Audit Filters",
    apiScope: "support_ticket",
    exportTitle: "Support Ticket",
    detailBasePath: "/dev/audit/tickets",
  },
  returns: {
    title: "Return Audit History",
    subtitle: "Tracks return reviews, rejections, notes, ticket escalations, and policy changes.",
    filterModalTitle: "Return Audit Filters",
    apiScope: "return",
    exportTitle: "Return",
    detailBasePath: "/dev/audit/returns",
  },
  couriers: {
    title: "Courier Audit History",
    subtitle: "Tracks courier additions, service tier edits, bulk rate updates, and shipping rules.",
    filterModalTitle: "Courier Audit Filters",
    apiScope: "courier",
    exportTitle: "Courier",
    detailBasePath: "/dev/audit/couriers",
  },
  chats: {
    title: "Chat Audit History",
    subtitle: "Full chats history: claims, focus locks, release/unfocus, non-owner blocks, replies, and resolves.",
    filterModalTitle: "Chat Audit Filters",
    apiScope: "chat",
    exportTitle: "Chat",
    detailBasePath: "/admin/audit/chats",
  },
  all: {
    title: "Full Immutable Audit Trail",
    subtitle: "Developer-only append-only ledger covering all audit sections · Zero UPDATE/DELETE privileges.",
    filterModalTitle: "Full Audit Filters",
    apiScope: "full",
    exportTitle: "Full Immutable",
    detailBasePath: "/dev/audit",
  },
};

function matchesMockFullAuditScope(
  entry: { scope: string; action: string },
  selectedScopes: string[]
): boolean {
  if (selectedScopes.length === 0) return true;
  return selectedScopes.some((s) => {
    if (s === "staffs_admins_history" || s === "accounts") return entry.scope === "accounts";
    if (s === "support_tickets") return entry.scope === "tickets";
    if (s === "pii_vault") return entry.scope === "governance" && (entry.action.includes("PII") || entry.action.includes("REPORT"));
    if (s === "tax_fee") return entry.scope === "governance" && entry.action.includes("FEE");
    return entry.scope === s;
  });
}

export function AuditLogPage({ scope }: { scope: AuditLogPageScope }) {
  const { liveMode, role, staffUser, auditLogs, appendAudit } = useOps();
  const meta = AUDIT_PAGE_META[scope];
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const q = searchParams.get("q") || "";
  const scopeParam = searchParams.get("scope") || "";
  const roleParam = searchParams.get("role") || "";
  const eventTypeParam = searchParams.get("eventType") || "";
  const scopeFilters = parseMultiParam(scopeParam);
  const roleFilters = parseMultiParam(roleParam);
  const eventTypeFilters = parseMultiParam(eventTypeParam);
  const startDate = searchParams.get("startDate") || "";
  const endDate = searchParams.get("endDate") || "";
  const [draftAuditFilters, setDraftAuditFilters] = useState<{
    roles: string[];
    eventTypes: string[];
    scopes: string[];
    startDate: string;
    endDate: string;
  }>({
    roles: roleFilters,
    eventTypes: eventTypeFilters,
    scopes: scopeFilters,
    startDate,
    endDate,
  });
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [liveRows, setLiveRows] = useState<LiveAuditEntry[]>([]);
  const [liveTotalPages, setLiveTotalPages] = useState(1);
  const [liveTotal, setLiveTotal] = useState(0);

  useEffect(() => {
    if (!liveMode || role !== "developer") return;
    let active = true;
    opsLiveApi
      .getAuditLogs(scope, {
        q: q || undefined,
        eventType: eventTypeParam || undefined,
        actorRole: roleParam || undefined,
        auditScope: scope === "all" ? scopeParam || undefined : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        page,
        limit: pageSize,
      })
      .then((res) => {
        if (!active) return;
        const list = res.entries ?? res.logs ?? [];
        setLiveRows(list);
        setLiveTotal(res.total ?? list.length);
        setLiveTotalPages(res.totalPages ?? 1);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, role, scope, q, eventTypeParam, roleParam, scopeParam, startDate, endDate, page]);

  if (role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Audit Trail Restricted"
        message="All immutable audit logs and change histories are strictly restricted to the Developer role."
      />
    );
  }

  const allRows = liveMode
    ? liveRows.map((a) => ({
        id: a.id,
        action: a.eventType,
        actor: a.actorName ? `${a.actorName} (${formatRoleLabel(a.actorRole)})` : `${a.actorId} (${formatRoleLabel(a.actorRole)})`,
        target: `${a.targetType}:${a.targetId}`,
        before: a.before ?? a.beforeJson ? JSON.stringify(a.before ?? a.beforeJson) : "—",
        after: a.after ?? a.afterJson ? JSON.stringify(a.after ?? a.afterJson) : (a.reason ?? "—"),
        at: a.occurredAt ?? a.createdAt ?? new Date().toISOString(),
      }))
    : auditLogs
        .filter((a) => {
          if (scope !== "all" && a.scope !== scope) return false;
          if (scope === "all" && !matchesMockFullAuditScope(a, scopeFilters)) return false;
          if (
            roleFilters.length > 0 &&
            !roleFilters.some(
              (rf) =>
                a.actor.toLowerCase().includes(formatRoleLabel(rf).toLowerCase()) ||
                a.actor.toLowerCase().includes(rf.toLowerCase())
            )
          ) {
            return false;
          }
          if (
            eventTypeFilters.length > 0 &&
            !eventTypeFilters.some((ev) => a.action.toLowerCase().includes(ev.toLowerCase()))
          ) {
            return false;
          }
          if (startDate && Date.parse(a.at) < Date.parse(startDate)) return false;
          if (endDate && Date.parse(a.at) > Date.parse(`${endDate}T23:59:59+07:00`)) return false;
          if (
            q.trim() &&
            !a.action.toLowerCase().includes(q.toLowerCase()) &&
            !a.actor.toLowerCase().includes(q.toLowerCase()) &&
            !a.target.toLowerCase().includes(q.toLowerCase())
          ) {
            return false;
          }
          return true;
        })
        .map((a) => ({ ...a, actor: formatActorDisplay(a.actor) }));

  const totalCount = liveMode ? liveTotal : allRows.length;
  const totalPages = liveMode ? liveTotalPages : Math.max(1, Math.ceil(allRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const rows = liveMode ? allRows : allRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const resetFilters = () => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const activeFilterCount =
    roleFilters.length +
    eventTypeFilters.length +
    (startDate ? 1 : 0) +
    (endDate ? 1 : 0) +
    (scope === "all" ? scopeFilters.length : 0);

  const handleExportScopedReport = async (format: ExportFormat) => {
    setExportError(null);
    const apiScope = meta.apiScope;
    const filename = `aus-${apiScope}-audit.${format}`;
    if (liveMode) {
      try {
        const { blob, filename: serverName } = await opsLiveApi.exportScopedAuditBinary(
          apiScope,
          format,
          {
            q: q || undefined,
            eventType: eventTypeParam || undefined,
            actorRole: roleParam || undefined,
            auditScope: scope === "all" ? scopeParam || undefined : undefined,
            startDate: startDate || undefined,
            endDate: endDate || undefined,
          }
        );
        downloadBlobFile(serverName, blob);
        setExportToast(`Generated ${serverName}.`);
      } catch (err) {
        setExportError(err instanceof Error ? err.message : "Audit report export failed.");
      }
      return;
    }
    const headers = ["occurred_at_wib", "event_type", "actor", "target", "before", "after"];
    const exportRows = allRows.map((a) => [
      formatDateWib(a.at, true),
      a.action,
      a.actor,
      a.target,
      a.before,
      a.after,
    ]);
    if (format === "csv") {
      downloadCsvFile(filename, buildCsv(headers, exportRows));
    } else if (format === "html") {
      const html = buildPrintableHtmlReport({
        title: `Alpha Operations — ${meta.exportTitle} Audit Log`,
        subtitle: "Filtered immutable audit ledger export (secrets & raw PII excluded)",
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Records", value: allRows.length },
          { label: "Scope", value: apiScope.toUpperCase() },
          { label: "Raw PII", value: "Excluded" },
        ],
        headers,
        rows: exportRows,
      });
      downloadBlobFile(filename, new Blob([html], { type: "text/html;charset=utf-8" }));
    } else {
      const lines = [
        `Scope: ${apiScope} · Generated ${formatDateWib(new Date(), true)}`,
        headers.join(" | "),
        ...exportRows.slice(0, 35).map((r) => r.map((v) => String(v ?? "")).join(" | ").slice(0, 120)),
      ];
      downloadBlobFile(filename, buildSimplePdfBlob(`Alpha Operations — ${meta.exportTitle} Audit Log`, lines));
    }
    if (staffUser) {
      appendAudit(
        createAuditEntry(
          scope === "all" ? "governance" : scope,
          `${apiScope.toUpperCase()}_AUDIT_EXPORTED`,
          staffUser,
          `REPORT:${format.toUpperCase()} (${allRows.length})`,
          "—",
          `Generated ${filename} (zero PII)`
        )
      );
    }
    setExportToast(`Generated ${filename} (${allRows.length} rows).`);
  };

  return (
    <div className="space-y-5" data-testid={`audit-page-${scope}`}>
      {exportToast && (
        <p role="status" className="text-[12.5px] font-medium text-[var(--status-success-ink)]">
          {exportToast}
        </p>
      )}
      {exportError && <ValidationSummary errors={[exportError]} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[24px] sm:text-[26px] font-bold tracking-tight">
            {meta.title}
          </h1>
          <p className="text-[12.5px] text-[var(--text-muted)]">{meta.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportFormatMenu
            label="Generate Report"
            testId={`audit-generate-report-btn-${scope}`}
            onSelect={(fmt) => void handleExportScopedReport(fmt)}
          />
          <AdminSearchAutocomplete
            ariaLabel="Search audit events"
            value={q}
            onChange={(nextVal) => setParam("q", nextVal)}
            suggestions={allRows.map(
              (a): AutocompleteSuggestion => ({
                id: `aud-${a.id}`,
                value: a.action,
                label: a.action,
                meta: `${a.actor} · ${a.target}`,
                keywords: [a.actor, a.target],
              })
            )}
            placeholder="Search action, actor, target..."
            testId={`audit-search-input-${scope}`}
            className="relative min-w-[220px]"
            inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <FilterPopover
            label="Filters"
            title={meta.filterModalTitle}
            testId={`audit-filter-btn-${scope}`}
            activeCount={activeFilterCount}
            hasDraftChanges={
              serializeMultiParam(draftAuditFilters.roles) !== roleParam ||
              serializeMultiParam(draftAuditFilters.eventTypes) !== eventTypeParam ||
              serializeMultiParam(draftAuditFilters.scopes) !== scopeParam ||
              draftAuditFilters.startDate !== startDate ||
              draftAuditFilters.endDate !== endDate
            }
            onOpen={() =>
              setDraftAuditFilters({
                roles: roleFilters,
                eventTypes: eventTypeFilters,
                scopes: scopeFilters,
                startDate,
                endDate,
              })
            }
            onApply={() => {
              const next = new URLSearchParams(searchParams);
              const entries: Array<[string, string]> = [
                ["role", serializeMultiParam(draftAuditFilters.roles)],
                ["eventType", serializeMultiParam(draftAuditFilters.eventTypes)],
                ["scope", serializeMultiParam(draftAuditFilters.scopes)],
                ["startDate", draftAuditFilters.startDate],
                ["endDate", draftAuditFilters.endDate],
              ];
              for (const [k, v] of entries) {
                if (v) next.set(k, v);
                else next.delete(k);
              }
              setSearchParams(next, { replace: true });
              setPage(1);
            }}
            onReset={() => {
              setDraftAuditFilters({ roles: [], eventTypes: [], scopes: [], startDate: "", endDate: "" });
              resetFilters();
            }}
          >
            {scope === "all" && (
              <FilterChecklistGroup
                label="Audit Section"
                testIdPrefix="audit-filter-scope"
                selected={draftAuditFilters.scopes}
                onChange={(scopes) => setDraftAuditFilters((d) => ({ ...d, scopes }))}
                options={[
                  { value: "orders", label: "Orders" },
                  { value: "products", label: "Products" },
                  { value: "flash_sales", label: "Flash Sales" },
                  { value: "coupons", label: "Coupons" },
                  { value: "support_tickets", label: "Support Tickets" },
                  { value: "returns", label: "Returns" },
                  { value: "couriers", label: "Couriers" },
                  { value: "chats", label: "Chats" },
                  { value: "staffs_admins_history", label: "Staffs & Admins History" },
                  { value: "pii_vault", label: "PII Vault" },
                  { value: "tax_fee", label: "Tax & Fees" },
                ]}
              />
            )}
            <FilterChecklistGroup
              label="Account Role Level"
              testIdPrefix={`audit-filter-role-${scope}`}
              selected={draftAuditFilters.roles}
              onChange={(roles) => setDraftAuditFilters((d) => ({ ...d, roles }))}
              options={[
                { value: "ordinary_admin", label: "Basic Admin" },
                { value: "admin_manager", label: "Admin Manager" },
                { value: "developer", label: "Developer" },
              ]}
            />
            <FilterChecklistGroup
              label="Action / Status Change"
              testIdPrefix={`audit-event-select-${scope}`}
              selected={draftAuditFilters.eventTypes}
              onChange={(eventTypes) => setDraftAuditFilters((d) => ({ ...d, eventTypes }))}
              options={STATIC_AUDIT_EVENT_OPTIONS[scope]}
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">From</span>
                <input
                  type="date"
                  aria-label="Audit start date"
                  value={draftAuditFilters.startDate}
                  onChange={(e) => setDraftAuditFilters((d) => ({ ...d, startDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">To</span>
                <input
                  type="date"
                  aria-label="Audit end date"
                  value={draftAuditFilters.endDate}
                  onChange={(e) => setDraftAuditFilters((d) => ({ ...d, endDate: e.target.value }))}
                  className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>
          </FilterPopover>
        </div>
      </div>

      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div tabIndex={0} role="region" aria-label="Audit logs table" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Action</th>
                <th className="py-2.5 px-3 font-medium">Actor</th>
                <th className="py-2.5 px-3 font-medium">Target</th>
                <th className="py-2.5 px-3 font-medium">Before → After</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Timestamp (WIB)</th>
                <th className="py-2.5 px-3 font-medium text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[var(--text-muted)]">
                    No audit entries match these filters.
                  </td>
                </tr>
              ) : (
                rows.map((a) => {
                  const detailHref = `${meta.detailBasePath}/${encodeURIComponent(a.id)}`;
                  return (
                    <tr
                      key={a.id}
                      onClick={() => navigate(detailHref)}
                      className="h-[48px] hover:bg-[var(--bg-surface)]/70 cursor-pointer"
                    >
                      <td className="px-3 font-mono text-[11.5px] font-semibold whitespace-nowrap">{a.action}</td>
                      <td className="px-3 whitespace-nowrap">{a.actor}</td>
                      <td className="px-3 font-mono text-[11.5px] max-w-[180px] truncate">{a.target}</td>
                      <td className="px-3 text-[12px] text-[var(--text-secondary)] max-w-[230px] truncate">
                        {a.before} → <strong>{a.after}</strong>
                      </td>
                      <td className="px-3 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(a.at, true)}
                      </td>
                      <td className="px-3 text-right whitespace-nowrap">
                        <Link
                          to={detailHref}
                          onClick={(ev) => ev.stopPropagation()}
                          data-testid={`audit-view-detail-${a.id}`}
                          className="text-[12px] font-semibold text-[var(--brand-link-aa)] hover:underline"
                        >
                          View Details
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          total={totalCount}
          page={safePage}
          pageSize={pageSize}
          label="event(s)"
          onPage={setPage}
        />
      </div>
    </div>
  );
}

// =====================================================================
// 5. DEVELOPER TAX & FEES (/dev/fees)
// =====================================================================
export function DevFeesPage() {
  const { liveMode, role, staffUser, feeConfig, auditLogs, appendAudit, setFeeConfigWithAudit, refreshFeeConfig } = useOps();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [taxRules, setTaxRules] = useState(DEFAULT_TAX_RULES);
  const [draft, setDraft] = useState(feeConfig);
  const [changeReason, setChangeReason] = useState("Annual statutory fee review");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [histQuery, setHistQuery] = useState("");
  const [histCat, setHistCat] = useState("all");
  const [draftHistCat, setDraftHistCat] = useState("all");
  const [histPage, setHistPage] = useState(1);
  const [liveHist, setLiveHist] = useState<FeeHistoryItem[]>([]);

  useEffect(() => {
    setDraft(feeConfig);
  }, [feeConfig]);

  useEffect(() => {
    if (!liveMode || role !== "developer") return;
    let active = true;
    opsLiveApi.getFeeRules().then((r) => active && setTaxRules(r.rules)).catch(() => undefined);
    opsLiveApi
      .getFeeHistory({ category: histCat, q: histQuery, page: histPage, limit: 50 })
      .then((res) => {
        if (active) setLiveHist(res.entries as FeeHistoryItem[]);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, role, histCat, histQuery, histPage, feeConfig.serviceChargeValue, feeConfig.taxRatePercent]);

  const feeHistory: FeeHistoryItem[] = useMemo(() => {
    const base: FeeHistoryItem[] = liveMode
      ? liveHist
      : auditLogs
          .filter((a) => a.action === "FEE_CONFIG_UPDATED")
          .map((a) => ({
            id: a.id,
            occurredAt: a.at,
            occurredAtWib: formatDateWib(a.at, true),
            changedBy: a.actor,
            actorRole: "developer",
            settingChanged: "Tax (PPN) & Service Charge",
            previousValue: a.before,
            newValue: a.after,
            changeReason: a.after.includes("·") ? a.after.split("·").slice(1).join("·").trim() : "Policy update",
            authTokenTag: "CONFIRM-FEES",
            bucket: a.after.toLowerCase().includes("svc") ? "service_charges" : "tax_updates",
          }));
    return base.filter((e) => {
      if (histCat !== "all" && e.bucket !== histCat) return false;
      if (!histQuery.trim()) return true;
      const n = histQuery.toLowerCase();
      return (
        e.changedBy.toLowerCase().includes(n) ||
        e.settingChanged.toLowerCase().includes(n) ||
        e.changeReason.toLowerCase().includes(n)
      );
    });
  }, [liveMode, liveHist, auditLogs, histCat, histQuery]);

  if (role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Developer Governance Only (/dev/fees)"
        message="Tax (PPN) and Service Charge configuration is strictly restricted to the Developer role."
      />
    );
  }

  const pageSize = 5;
  const pagedHist = feeHistory.slice((histPage - 1) * pageSize, histPage * pageSize);

  const handleExport = async () => {
    try {
      if (liveMode) {
        const csv = await opsLiveApi.exportFeeAuditCsv();
        downloadCsvFile("aus-tax-fee-audit.csv", csv);
      } else {
        const csv = buildCsv(
          ["changed_by", "date_wib", "setting_changed", "previous_value", "new_value", "reason", "auth_token"],
          feeHistory.map((e) => [e.changedBy, e.occurredAtWib, e.settingChanged, e.previousValue, e.newValue, e.changeReason, e.authTokenTag])
        );
        downloadCsvFile("aus-tax-fee-audit.csv", csv);
        if (staffUser) {
          appendAudit(createAuditEntry("governance", "FEE_AUDIT_EXPORTED", staffUser, "Tax & Fee Audit CSV", "—", `Exported ${feeHistory.length} rows`));
        }
      }
      setToast("Tax & fee audit log CSV exported.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const openConfirm = () => {
    if (!changeReason.trim() || changeReason.trim().length < 5) {
      setErrorMsg("Enter a Change Reason (minimum 5 characters) before saving fee config.");
      return;
    }
    setErrorMsg(null);
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
            Tax (PPN) &amp; Service Charge Config
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Configure platform tax rates, billing modes, and order service charges. All modifications are strictly logged.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <button
            type="button"
            data-testid="fees-export-audit-btn"
            onClick={() => void handleExport()}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Audit Log
          </button>
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
          >
            View Tax Rules
          </button>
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
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          label="Tax (PPN) Status"
          value={
            <>
              <span>{feeConfig.taxRatePercent}%</span>
              <StatusBadge tone={feeConfig.taxEnabled ? "success" : "warning"}>
                {feeConfig.taxEnabled ? feeConfig.taxMode : "Disabled"}
              </StatusBadge>
            </>
          }
          sub={feeConfig.taxEnabled ? "Active & Enabled" : "Tax collection paused"}
        />
        <KpiCard
          label="Service Charge"
          value={formatIdr(feeConfig.serviceChargeValue)}
          sub={`Flat fee per order, ${feeConfig.serviceChargeTaxable ? "taxable" : "non-taxable"}`}
        />
        <KpiCard
          label="Last Updated"
          value={<span className="text-[16px] sm:text-[18px]">{feeHistory[0]?.occurredAtWib ?? "—"}</span>}
          sub={feeHistory[0]?.changedBy ?? "Baseline seed"}
        />
        <KpiCard label="Total Updates" value={`${feeHistory.length} Changes`} sub="Immutable audit history" />
      </div>

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-4 text-[13px]">
        <div>
          <h2 className="text-[15px] font-bold">Tax &amp; Service Charge Settings</h2>
          <p className="text-[12px] text-[var(--text-muted)]">Manage active VAT/PPN and operational order fees.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input type="checkbox" checked={draft.taxEnabled} onChange={(e) => setDraft({ ...draft, taxEnabled: e.target.checked })} />
            <span>Tax (PPN) Enabled</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input type="checkbox" checked={draft.serviceChargeTaxable} onChange={(e) => setDraft({ ...draft, serviceChargeTaxable: e.target.checked })} />
            <span>Service Charge Taxable</span>
          </label>
          <div>
            <label htmlFor="dev-ppn-rate" className="block text-[12px] font-medium mb-1">Tax (PPN) Rate %</label>
            <input
              id="dev-ppn-rate"
              {...decimalInputProps(
                (next) => setDraft({ ...draft, taxRatePercent: Number(next) || 0 }),
                2
              )}
              value={draft.taxRatePercent}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  taxRatePercent: Number(sanitizeDecimalInput(e.target.value, 2)) || 0,
                })
              }
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="dev-tax-mode" className="block text-[12px] font-medium mb-1">Tax Mode</label>
            <select id="dev-tax-mode" value={draft.taxMode} onChange={(e) => setDraft({ ...draft, taxMode: e.target.value as "exclusive" | "inclusive" })} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
              <option value="exclusive">Exclusive</option>
              <option value="inclusive">Inclusive</option>
            </select>
          </div>
          <div>
            <label htmlFor="dev-service-fee" className="block text-[12px] font-medium mb-1">Service Charge Value</label>
            <input
              id="dev-service-fee"
              {...numericInputProps((next) =>
                setDraft({ ...draft, serviceChargeValue: Number(next) || 0 })
              )}
              value={draft.serviceChargeValue}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  serviceChargeValue: Number(sanitizeNumericInput(e.target.value)) || 0,
                })
              }
              className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </div>
          <div>
            <label htmlFor="dev-fee-reason" className="block text-[12px] font-medium mb-1">Change Reason</label>
            <input id="dev-fee-reason" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]" />
          </div>
        </div>
        <button
          type="button"
          onClick={openConfirm}
          className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
        >
          Save Fee Config (Token: CONFIRM-FEES)
        </button>
      </section>

      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-bold">Tax &amp; Service Charge Modification History</h2>
            <p className="text-[12px] text-[var(--text-muted)]">Immutable audit log of all changes made to tax rates, modes, and service charge fees.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AdminSearchAutocomplete
              compact
              ariaLabel="Search fee history"
              value={histQuery}
              onChange={(nextVal) => {
                setHistQuery(nextVal);
                setHistPage(1);
              }}
              suggestions={feeHistory.map(
                (f): AutocompleteSuggestion => ({
                  id: `fee-hist-${f.id}`,
                  value: f.changedBy,
                  label: f.settingChanged,
                  meta: `${f.changedBy} · ${f.changeReason}`,
                  keywords: [f.changedBy, f.changeReason, f.settingChanged],
                })
              )}
              placeholder="Search actor or reason..."
              testId="fee-history-search-input"
              className="relative w-[205px]"
              inputClassName="w-full h-8 pl-8 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <FilterPopover
              label="Filters"
              title="Tax & Service Charge History Filters"
              testId="fee-history-filter-btn"
              activeCount={histCat !== "all" ? 1 : 0}
              hasDraftChanges={draftHistCat !== histCat}
              onOpen={() => setDraftHistCat(histCat)}
              onApply={() => {
                setHistCat(draftHistCat);
                setHistPage(1);
              }}
              onReset={() => {
                setDraftHistCat("all");
                setHistCat("all");
                setHistPage(1);
              }}
            >
              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">Change Category</span>
                <select value={draftHistCat} onChange={(e) => setDraftHistCat(e.target.value)} className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                  <option value="all">All Changes</option>
                  <option value="tax_updates">Tax Updates</option>
                  <option value="service_charges">Service Charges</option>
                  <option value="status_toggles">Status Toggles</option>
                </select>
              </label>
            </FilterPopover>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Fee modification history" className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Changed By</th>
                <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
                <th className="py-2.5 px-4 font-medium">Setting</th>
                <th className="py-2.5 px-4 font-medium">Previous → New</th>
                <th className="py-2.5 px-4 font-medium">Reason</th>
                <th className="py-2.5 px-4 font-medium">Token</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pagedHist.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[var(--text-muted)]">No fee modification entries yet.</td>
                </tr>
              ) : (
                pagedHist.map((e) => (
                  <tr key={e.id} className="h-[48px]">
                    <td className="px-4 font-medium whitespace-nowrap">{e.changedBy}</td>
                    <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">{e.occurredAtWib}</td>
                    <td className="px-4 font-semibold whitespace-nowrap">{e.settingChanged}</td>
                    <td className="px-4 font-mono text-[11.5px]">
                      <span className="text-[var(--text-muted)]">{e.previousValue}</span> → <strong>{e.newValue}</strong>
                    </td>
                    <td className="px-4">{e.changeReason}</td>
                    <td className="px-4 font-mono text-[11px] whitespace-nowrap">{e.authTokenTag}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar total={feeHistory.length} page={histPage} pageSize={pageSize} label="changes logged" onPage={setHistPage} />
      </section>

      <ModalShell open={rulesOpen} title="Indonesian Tax (PPN) Rules Reference" onClose={() => setRulesOpen(false)}>
        <dl className="space-y-2.5">
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Reference Law</dt>
            <dd className="font-semibold">{taxRules.referenceLaw}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Statutory PPN Rate</dt>
            <dd className="font-mono-num">{taxRules.statutoryPpnPercent}%</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Exclusive Formula</dt>
            <dd className="font-mono text-[12px] bg-[var(--bg-surface)] px-2.5 py-1.5 rounded-[var(--radius-sm)]">{taxRules.exclusiveFormula}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase font-bold text-[var(--text-muted)]">Inclusive Formula</dt>
            <dd className="font-mono text-[12px] bg-[var(--bg-surface)] px-2.5 py-1.5 rounded-[var(--radius-sm)]">{taxRules.inclusiveFormula}</dd>
          </div>
          <p className="text-[12px] text-[var(--text-muted)] pt-1">{taxRules.appliesTo}</p>
        </dl>
      </ModalShell>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Update Tax & Service Charge"
        description="Applies to new checkouts only; historical orders keep snapshotted amounts."
        expectedToken="CONFIRM-FEES"
        risk="destructive"
        diffs={[
          { field: "taxRatePercent", before: `${feeConfig.taxRatePercent}%`, after: `${draft.taxRatePercent}%` },
          { field: "taxMode", before: feeConfig.taxMode, after: draft.taxMode },
          { field: "serviceChargeValue", before: formatIdr(feeConfig.serviceChargeValue), after: formatIdr(draft.serviceChargeValue) },
        ]}
        onConfirm={async (typedToken) => {
          if (liveMode) {
            try {
              await opsLiveApi.updateFeeConfig({
                ...draft,
                changeReason,
                typedConfirmationToken: typedToken as "CONFIRM-FEES",
              });
              await refreshFeeConfig();
              setErrorMsg(null);
              setToast("Fee config updated & FEE_CONFIG_UPDATED logged.");
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Fee config update failed.");
            }
            return;
          }
          if (!staffUser) return;
          const res = updateFeeConfigMock({
            actor: staffUser,
            nextConfig: draft,
            previousConfig: feeConfig,
            changeReason,
            typedConfirmationToken: typedToken,
          });
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setErrorMsg(null);
          setFeeConfigWithAudit(res.feeConfig, res.audit);
          setToast("Fee config updated & FEE_CONFIG_UPDATED logged.");
        }}
      />
    </div>
  );
}

// =====================================================================
// 6. MANAGER BREAK-GLASS REQUEST PAGE (/admin/pii-requests) — 3A Flow
// =====================================================================
export function PiiRequestsPage() {
  const { liveMode, role, piiRequests, piiGrant, piiRemainingLabel, submitPiiRequest } = useOps();
  const [scope, setScope] = useState<PiiAccessScope>("single_customer");
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [reason, setReason] = useState("");
  const [targetCustomerId, setTargetCustomerId] = useState<string>("");
  const [custSearchInput, setCustSearchInput] = useState("");
  const [custFilterStatus, setCustFilterStatus] = useState<"all" | "active" | "dormant" | "suspended">("all");
  const [custFilterOrders, setCustFilterOrders] = useState<"all" | "with_orders" | "no_orders">("all");
  const [custFilterSort, setCustFilterSort] = useState<"name" | "newest" | "last_active" | "orders">("name");
  const [draftCustFilters, setDraftCustFilters] = useState({
    status: "all" as "all" | "active" | "dormant" | "suspended",
    orderActivity: "all" as "all" | "with_orders" | "no_orders",
    sort: "name" as "name" | "newest" | "last_active" | "orders",
  });
  const [appliedCustQuery, setAppliedCustQuery] = useState({
    q: "",
    status: "all" as "all" | "active" | "dormant" | "suspended",
    orderActivity: "all" as "all" | "with_orders" | "no_orders",
    sort: "name" as "name" | "newest" | "last_active" | "orders",
  });
  const [directoryCustomers, setDirectoryCustomers] = useState<
    Array<{
      id: string;
      fullName: string;
      emailMasked: string;
      phoneMasked: string;
      status: string;
      orderCount: number;
      isDormant30Days: boolean;
    }>
  >([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [liveRequests, setLiveRequests] = useState<BreakGlassRequestItem[]>([]);
  const [reqStatusFilters, setReqStatusFilters] = useState<string[]>([]);
  const [reqScopeFilters, setReqScopeFilters] = useState<string[]>([]);
  const [reqCustomerFilters, setReqCustomerFilters] = useState<string[]>([]);
  const [draftReqFilters, setDraftReqFilters] = useState<{
    statuses: string[];
    scopes: string[];
    customers: string[];
  }>({ statuses: [], scopes: [], customers: [] });
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allowed = role === "admin_manager" || role === "developer";

  useEffect(() => {
    if (!liveMode || !allowed) return;
    let active = true;
    opsLiveApi
      .listBreakGlassRequests()
      .then((res) => active && setLiveRequests(res.requests))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, allowed]);

  useEffect(() => {
    if (!allowed) return;
    if (liveMode) {
      let active = true;
      opsLiveApi
        .searchCustomersMasked({
          q: appliedCustQuery.q || undefined,
          status: appliedCustQuery.status,
          orderActivity: appliedCustQuery.orderActivity,
          sort: appliedCustQuery.sort,
        })
        .then((res) => active && setDirectoryCustomers(res.customers))
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }
    const q = appliedCustQuery.q.trim().toLowerCase();
    const list = OPS_CUSTOMER_PII_DETAILS.map((c) => ({
      id: c.id,
      fullName: c.fullName,
      emailMasked: maskEmailForVault(c.email),
      phoneMasked: maskPhoneForVault(c.phone),
      status: "active",
      orderCount: c.ordersCount,
      isDormant30Days: c.isDormant30Days,
    })).filter((c) => {
      if (appliedCustQuery.status === "dormant" && !c.isDormant30Days) return false;
      if (appliedCustQuery.status === "active" && c.isDormant30Days) return false;
      if (appliedCustQuery.orderActivity === "with_orders" && c.orderCount === 0) return false;
      if (appliedCustQuery.orderActivity === "no_orders" && c.orderCount > 0) return false;
      if (
        q &&
        !c.id.toLowerCase().includes(q) &&
        !c.fullName.toLowerCase().includes(q) &&
        !c.emailMasked.toLowerCase().includes(q) &&
        !c.phoneMasked.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (appliedCustQuery.sort === "orders") list.sort((a, b) => b.orderCount - a.orderCount);
    else list.sort((a, b) => a.fullName.localeCompare(b.fullName));
    setDirectoryCustomers(list);
  }, [liveMode, allowed, appliedCustQuery]);

  if (!allowed) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="PII Requests Restricted"
        message="Break-Glass PII access requests are strictly restricted to Admin Manager and Developer."
      />
    );
  }

  const allRequests: BreakGlassRequestItem[] = liveMode
    ? liveRequests
    : piiRequests.map((r) => ({
        id: r.id,
        requesterStaffId: r.requestedByEmail,
        requesterName: r.requestedByName,
        reason: r.reason,
        durationMinutes: r.durationMinutes,
        status: r.status,
        reviewerName: r.reviewedByName ?? null,
        reviewNote: r.reviewNote ?? null,
        expiresAt: r.expiresAt ?? null,
        createdAt: r.createdAt,
        scope: r.scope,
        targetCustomerId: r.targetCustomerId ?? null,
      }));

  const displayedRequests = allRequests.filter((r) => {
    if (reqStatusFilters.length > 0 && !reqStatusFilters.includes(r.status)) return false;
    if (reqScopeFilters.length > 0 && !reqScopeFilters.includes(r.scope ?? "single_customer")) {
      return false;
    }
    if (
      reqCustomerFilters.length > 0 &&
      (!r.targetCustomerId || !reqCustomerFilters.includes(r.targetCustomerId))
    ) {
      return false;
    }
    return true;
  });

  const selectedCustomer = directoryCustomers.find((c) => c.id === targetCustomerId) ?? null;

  const submitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (scope === "single_customer" && !targetCustomerId) {
      setErrorMsg("Search and select a target customer below for single-customer PII access.");
      return;
    }
    if (reason.trim().length < 10) {
      setErrorMsg("Enter an operational justification (minimum 10 characters).");
      return;
    }
    if (durationMinutes < 5 || durationMinutes > 60) {
      setErrorMsg("Duration must be between 5 and 60 minutes.");
      return;
    }
    setErrorMsg(null);
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-5" data-testid="pii-requests-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight">
            PII Vault Break-Glass Requests
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Request time-limited read-only customer PII access. Submitting notifies Developer bells; Admin Managers cannot self-approve.
          </p>
        </div>
        {role === "developer" && (
          <Link
            to="/dev/customers"
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center"
          >
            Open Developer Review Queue →
          </Link>
        )}
      </div>

      {piiGrant?.active && (
        <div className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="font-semibold text-[var(--status-success-ink)]">
            Active Break-Glass Session · {piiRemainingLabel} remaining
          </span>
          <Link to="/dev/customers" className="text-[12.5px] font-semibold underline text-[var(--status-success-ink)]">
            View Granted Read-Only Records →
          </Link>
        </div>
      )}

      {toast && (
        <p
          role="status"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--status-success-ink)] break-words"
        >
          {toast}
        </p>
      )}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section className="xl:col-span-8 space-y-4">
          {role === "admin_manager" && (
            <form
              onSubmit={submitForm}
              className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4 text-[13px]"
            >
              <div>
                <h2 className="text-[15px] font-bold">Request Break-Glass PII Vault Access</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Submits a logged, timed request to Developer. Access stays masked until Developer approves.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block space-y-1">
                  <span className="font-medium">Access Scope</span>
                  <select
                    data-testid="pii-req-scope-select"
                    value={scope}
                    onChange={(e) => setScope(e.target.value as PiiAccessScope)}
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  >
                    <option value="single_customer">Single Customer (Read-Only)</option>
                    <option value="full_directory">Full Directory (Read-Only)</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium">Duration (5–60 Minutes)</span>
                  <input
                    data-testid="pii-req-duration-input"
                    type="number"
                    min={5}
                    max={60}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                  />
                </label>
              </div>
              {scope === "single_customer" && (
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                      Target Customer (Masked Directory Search)
                    </span>
                    <FilterPopover
                      label="Filters"
                      title="PII Customer Lookup Filters"
                      testId="pii-customer-search-filter-btn"
                      activeCount={
                        (custFilterStatus !== "all" ? 1 : 0) +
                        (custFilterOrders !== "all" ? 1 : 0) +
                        (custFilterSort !== "name" ? 1 : 0)
                      }
                      hasDraftChanges={
                        draftCustFilters.status !== custFilterStatus ||
                        draftCustFilters.orderActivity !== custFilterOrders ||
                        draftCustFilters.sort !== custFilterSort
                      }
                      onOpen={() =>
                        setDraftCustFilters({
                          status: custFilterStatus,
                          orderActivity: custFilterOrders,
                          sort: custFilterSort,
                        })
                      }
                      onApply={() => {
                        setCustFilterStatus(draftCustFilters.status);
                        setCustFilterOrders(draftCustFilters.orderActivity);
                        setCustFilterSort(draftCustFilters.sort);
                        setAppliedCustQuery({
                          q: custSearchInput.trim(),
                          status: draftCustFilters.status,
                          orderActivity: draftCustFilters.orderActivity,
                          sort: draftCustFilters.sort,
                        });
                      }}
                      onReset={() => {
                        setDraftCustFilters({ status: "all", orderActivity: "all", sort: "name" });
                        setCustFilterStatus("all");
                        setCustFilterOrders("all");
                        setCustFilterSort("name");
                        setCustSearchInput("");
                        setAppliedCustQuery({ q: "", status: "all", orderActivity: "all", sort: "name" });
                      }}
                    >
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--text-secondary)]">Account Status</span>
                        <select
                          aria-label="Filter customer account status"
                          value={draftCustFilters.status}
                          onChange={(e) =>
                            setDraftCustFilters((d) => ({
                              ...d,
                              status: e.target.value as typeof custFilterStatus,
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        >
                          <option value="all">All Statuses</option>
                          <option value="active">Active</option>
                          <option value="dormant">Dormant (30d+)</option>
                          <option value="suspended">Suspended</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--text-secondary)]">Order Activity</span>
                        <select
                          aria-label="Filter customer order activity"
                          value={draftCustFilters.orderActivity}
                          onChange={(e) =>
                            setDraftCustFilters((d) => ({
                              ...d,
                              orderActivity: e.target.value as typeof custFilterOrders,
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        >
                          <option value="all">Any Activity</option>
                          <option value="with_orders">Has Orders</option>
                          <option value="no_orders">No Orders Yet</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="font-medium text-[var(--text-secondary)]">Sort By</span>
                        <select
                          aria-label="Sort customers"
                          value={draftCustFilters.sort}
                          onChange={(e) =>
                            setDraftCustFilters((d) => ({
                              ...d,
                              sort: e.target.value as typeof custFilterSort,
                            }))
                          }
                          className="w-full h-9 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                        >
                          <option value="name">Name (A–Z)</option>
                          <option value="orders">Most Orders</option>
                          <option value="last_active">Last Active</option>
                          <option value="newest">Newest Account</option>
                        </select>
                      </label>
                    </FilterPopover>
                  </div>
                  <div className="flex gap-2">
                    <AdminSearchAutocomplete
                      ariaLabel="Search masked customers"
                      testId="pii-customer-search-input"
                      value={custSearchInput}
                      onChange={setCustSearchInput}
                      suggestions={directoryCustomers.map(
                        (c): AutocompleteSuggestion => ({
                          id: `pii-req-cust-${c.id}`,
                          value: c.fullName,
                          label: c.fullName,
                          meta: `${c.id} · ${c.emailMasked} · ${c.phoneMasked || "—"}`,
                          keywords: [c.id, c.emailMasked, c.phoneMasked || ""],
                        })
                      )}
                      placeholder="Search customer name, ID, or masked email/phone..."
                      className="relative flex-1 min-w-0"
                      inputClassName="w-full h-9 pl-9 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    <button
                      type="button"
                      data-testid="pii-customer-search-apply-btn"
                      onClick={() =>
                        setAppliedCustQuery({
                          q: custSearchInput.trim(),
                          status: custFilterStatus,
                          orderActivity: custFilterOrders,
                          sort: custFilterSort,
                        })
                      }
                      className="h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] text-[12px] font-semibold cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {directoryCustomers.length === 0 ? (
                      <p className="p-3 text-center text-[12px] text-[var(--text-muted)]">
                        No matching masked customer records.
                      </p>
                    ) : (
                      directoryCustomers.map((c) => {
                        const selected = targetCustomerId === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            data-testid={`pii-pick-customer-${c.id}`}
                            onClick={() => setTargetCustomerId(c.id)}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[12px] cursor-pointer ${
                              selected ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--bg-surface)]"
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block font-semibold text-[var(--text-primary)] truncate">
                                {c.fullName}
                              </span>
                              <span className="block font-mono text-[11px] text-[var(--text-muted)] truncate">
                                {c.emailMasked} · {c.phoneMasked || "—"}
                              </span>
                            </span>
                            <span className="text-[11px] font-mono-num text-[var(--text-secondary)] shrink-0">
                              {c.orderCount} orders{selected ? " · Selected" : ""}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  {selectedCustomer && (
                    <p className="text-[11.5px] text-[var(--status-success-ink)] font-medium">
                      Selected target: {selectedCustomer.fullName} ({selectedCustomer.emailMasked})
                    </p>
                  )}
                </div>
              )}
              <label className="block space-y-1">
                <span className="font-medium">Operational Justification (min 10 chars)</span>
                <textarea
                  data-testid="pii-req-reason-input"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Describe the dispute, order code, or compliance reason..."
                  className="w-full px-3 py-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[12px] text-[var(--text-secondary)]">
                <strong>Workflow:</strong> 1. Request Submitted (Admin Manager) → 2. Developer Approval (Bell Notification) → 3. Timed Read-Only Unlock (auto-expires &amp; re-masks)
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  data-testid="pii-req-submit-btn"
                  className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
                >
                  Submit Break-Glass Request →
                </button>
              </div>
            </form>
          )}

          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14.5px] font-bold">Your Request History ({displayedRequests.length})</h2>
              <FilterPopover
                label="Filters"
                title="PII Requests Filters"
                testId="pii-requests-filter-btn"
                activeCount={
                  reqStatusFilters.length + reqScopeFilters.length + reqCustomerFilters.length
                }
                hasDraftChanges={
                  serializeMultiParam(draftReqFilters.statuses) !== serializeMultiParam(reqStatusFilters) ||
                  serializeMultiParam(draftReqFilters.scopes) !== serializeMultiParam(reqScopeFilters) ||
                  serializeMultiParam(draftReqFilters.customers) !== serializeMultiParam(reqCustomerFilters)
                }
                onOpen={() =>
                  setDraftReqFilters({
                    statuses: reqStatusFilters,
                    scopes: reqScopeFilters,
                    customers: reqCustomerFilters,
                  })
                }
                onApply={() => {
                  setReqStatusFilters(draftReqFilters.statuses);
                  setReqScopeFilters(draftReqFilters.scopes);
                  setReqCustomerFilters(draftReqFilters.customers);
                }}
                onReset={() => {
                  setDraftReqFilters({ statuses: [], scopes: [], customers: [] });
                  setReqStatusFilters([]);
                  setReqScopeFilters([]);
                  setReqCustomerFilters([]);
                }}
              >
                <FilterChecklistGroup
                  label="Request Status"
                  testIdPrefix="pii-requests-filter-status"
                  selected={draftReqFilters.statuses}
                  onChange={(statuses) => setDraftReqFilters((d) => ({ ...d, statuses }))}
                  options={[
                    { value: "pending", label: "Pending" },
                    { value: "approved", label: "Approved" },
                    { value: "rejected", label: "Rejected" },
                    { value: "expired", label: "Expired" },
                    { value: "revoked", label: "Revoked" },
                  ]}
                />
                <FilterChecklistGroup
                  label="Scope"
                  testIdPrefix="pii-requests-filter-scope"
                  selected={draftReqFilters.scopes}
                  onChange={(scopes) => setDraftReqFilters((d) => ({ ...d, scopes }))}
                  options={[
                    { value: "single_customer", label: "Single Customer" },
                    { value: "all_customers", label: "All Customers" },
                  ]}
                />
                <FilterChecklistGroup
                  label="Target Customer (Masked)"
                  testIdPrefix="pii-requests-filter-customer"
                  selected={draftReqFilters.customers}
                  onChange={(customers) => setDraftReqFilters((d) => ({ ...d, customers }))}
                  options={directoryCustomers.map((c) => ({
                    value: c.id,
                    label: `${c.fullName} (${c.emailMasked})`,
                  }))}
                />
              </FilterPopover>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
              {displayedRequests.length === 0 ? (
                <p className="p-6 text-center text-[var(--text-muted)]">No break-glass requests submitted yet.</p>
              ) : (
                displayedRequests.map((r) => (
                  <div key={r.id} className="p-4 flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11.5px] text-[var(--text-muted)]">{r.id}</span>
                        <StatusBadge
                          tone={
                            r.status === "approved"
                              ? "success"
                              : r.status === "pending"
                                ? "warning"
                                : "danger"
                          }
                        >
                          {r.status}
                        </StatusBadge>
                        <span className="font-mono-num text-[12px] font-semibold">{r.durationMinutes}m</span>
                        <StatusBadge tone="info">
                          {r.scope === "single_customer"
                            ? `Single: ${r.targetCustomerName ?? r.targetCustomerEmailMasked ?? r.targetCustomerId ?? "customer"}`
                            : "Full Directory"}
                        </StatusBadge>
                      </div>
                      <p className="text-[var(--text-primary)]">{r.reason}</p>
                      {r.reviewNote && (
                        <p className="text-[12px] text-[var(--text-muted)]">
                          Review note: {r.reviewNote}
                        </p>
                      )}
                    </div>
                    <span className="text-[11.5px] font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {formatDateWib(r.createdAt, true)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </section>

        <aside className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[12.5px]">
          <h2 className="text-[14px] font-bold">Vault Security Rules</h2>
          <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
            <div className="flex justify-between pt-1">
              <dt className="text-[var(--text-secondary)]">Default State</dt>
              <dd className="font-semibold">Masked (RO)</dd>
            </div>
            <div className="flex justify-between pt-2.5">
              <dt className="text-[var(--text-secondary)]">Session Limit</dt>
              <dd className="font-mono-num font-semibold">5–60 min</dd>
            </div>
            <div className="flex justify-between pt-2.5">
              <dt className="text-[var(--text-secondary)]">Approval Gate</dt>
              <dd className="font-semibold">Developer Only</dd>
            </div>
            <div className="flex justify-between pt-2.5">
              <dt className="text-[var(--text-secondary)]">Mutation Guard</dt>
              <dd className="font-mono text-[var(--status-success-ink)] font-semibold">HTTP 405</dd>
            </div>
          </dl>
        </aside>
      </div>

      <TypedConfirmCrudModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Break-Glass PII Request"
        description="Emits a prioritized PII Vault bell notification to Developer reviewers."
        expectedToken="REQUEST-PII-ACCESS"
        diffs={[
          { field: "durationMinutes", before: "—", after: `${durationMinutes}m` },
          { field: "scope", before: "—", after: scope },
          ...(scope === "single_customer" && selectedCustomer
            ? [{ field: "targetCustomer", before: "—", after: `${selectedCustomer.fullName} (${selectedCustomer.emailMasked})` }]
            : []),
          { field: "reason", before: "—", after: reason.trim().slice(0, 60) },
        ]}
        onConfirm={async (tok) => {
          try {
            if (liveMode) {
              await opsLiveApi.submitBreakGlassRequest(
                {
                  reason: reason.trim(),
                  durationMinutes,
                  scope,
                  ...(scope === "single_customer" ? { targetCustomerId } : {}),
                },
                tok
              );
              const refreshed = await opsLiveApi.listBreakGlassRequests();
              setLiveRequests(refreshed.requests);
            } else {
              const res = submitPiiRequest({
                scope,
                ...(scope === "single_customer" ? { targetCustomerId } : {}),
                durationMinutes,
                reason: reason.trim(),
              });
              if (!res.ok) {
                setErrorMsg(res.error);
                return;
              }
            }
            setReason("");
            setErrorMsg(null);
            setToast("Break-Glass request submitted and Developer notified.");
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : "Failed to submit request.");
          }
        }}
      />
    </div>
  );
}

// =====================================================================
// 7. PII VAULT & ACCESS MANAGEMENT (/dev/customers) — Read-Only + 3A Queue
// =====================================================================
export function filterVisiblePiiCustomers(
  customers: OpsCustomerPiiDetail[],
  role: StaffRole,
  piiGrant: ActivePiiGrant | null
): OpsCustomerPiiDetail[] {
  if (
    role === "admin_manager" &&
    piiGrant?.scope === "single_customer" &&
    piiGrant.targetCustomerId
  ) {
    return customers.filter((c) => c.id === piiGrant.targetCustomerId);
  }
  return customers;
}

export function DevCustomersVaultPage() {
  const { customerId } = useParams();
  const {
    liveMode,
    role,
    staffUser,
    auditLogs,
    appendAudit,
    piiRequests,
    piiGrant,
    grantPiiAccess,
    revokePiiAccess,
    denyPiiRequest,
    revokePiiRequest,
    logPiiRecordViewed,
    refreshPiiGrants,
  } = useOps();

  const [activeTab, setActiveTab] = useState<"directory" | "approvals" | "audit">("directory");
  const [modalOpen, setModalOpen] = useState(false);
  const [policiesOpen, setPoliciesOpen] = useState(false);
  const [policiesConfirmOpen, setPoliciesConfirmOpen] = useState(false);
  const [vaultPolicies, setVaultPolicies] = useState(DEFAULT_VAULT_POLICIES);
  const [activeReqId, setActiveReqId] = useState<string | undefined>(undefined);
  const [denyTargetId, setDenyTargetId] = useState<string | null>(null);
  const [denyNote, setDenyNote] = useState("");
  const [approveQueueReq, setApproveQueueReq] = useState<BreakGlassRequestItem | null>(null);
  const [approveQueueTotp, setApproveQueueTotp] = useState("");
  const [approveQueueToken, setApproveQueueToken] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(customerId ?? null);
  const [recQuery, setRecQuery] = useState("");
  const [recStatuses, setRecStatuses] = useState<string[]>([]);
  const [recVerifications, setRecVerifications] = useState<string[]>([]);
  const [recProvinces, setRecProvinces] = useState<string[]>([]);
  const [recOrderActivities, setRecOrderActivities] = useState<string[]>([]);
  const [recCustomerIds, setRecCustomerIds] = useState<string[]>([]);
  const [draftRecFilters, setDraftRecFilters] = useState<{
    statuses: string[];
    verifications: string[];
    provinces: string[];
    orderActivities: string[];
    customerIds: string[];
    q: string;
  }>({
    statuses: [],
    verifications: [],
    provinces: [],
    orderActivities: [],
    customerIds: [],
    q: "",
  });
  const [availableProvinces, setAvailableProvinces] = useState<string[]>([]);
  const [histQuery, setHistQuery] = useState("");
  const [histCats, setHistCats] = useState<string[]>([]);
  const [histRoles, setHistRoles] = useState<string[]>([]);
  const [histOutcomes, setHistOutcomes] = useState<string[]>([]);
  const [histStartDate, setHistStartDate] = useState("");
  const [histEndDate, setHistEndDate] = useState("");
  const [draftPiiHistFilters, setDraftPiiHistFilters] = useState<{
    categories: string[];
    roles: string[];
    outcomes: string[];
    startDate: string;
    endDate: string;
  }>({
    categories: [],
    roles: [],
    outcomes: [],
    startDate: "",
    endDate: "",
  });
  const [histPage, setHistPage] = useState(1);

  const [liveCustomers, setLiveCustomers] = useState<OpsCustomerPiiDetail[]>([]);
  const [liveAudit, setLiveAudit] = useState<LiveAuditEntry[]>([]);
  const [liveQueue, setLiveQueue] = useState<BreakGlassRequestItem[]>([]);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loggedIdsRef = useRef<Set<string>>(new Set());

  const isDev = role === "developer";
  const isBreakGlassActive = Boolean(piiGrant?.active);

  useEffect(() => {
    if (!isBreakGlassActive) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isBreakGlassActive]);

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    opsLiveApi
      .listCustomersVault({
        q: recQuery || undefined,
        status: serializeMultiParam(recStatuses) || undefined,
        verification: serializeMultiParam(recVerifications) || undefined,
        province: serializeMultiParam(recProvinces) || undefined,
        orderActivity: serializeMultiParam(recOrderActivities) || undefined,
        targetCustomerId: serializeMultiParam(recCustomerIds) || undefined,
      })
      .then((res) => {
        if (!active) return;
        setVaultError(null);
        if (Array.isArray(res.availableProvinces)) {
          setAvailableProvinces(res.availableProvinces);
        }
        setLiveCustomers(
          res.customers.map((c) => ({
            id: c.id,
            fullName: c.fullName,
            email: c.email,
            phone: c.phone ?? "",
            termsVersion: c.termsVersion,
            termsAcceptedAt: c.termsAcceptedAtWib,
            themePreference: "system",
            isDormant30Days: c.isDormant30Days,
            lastActiveAt: c.lastActiveAt,
            createdAt: c.termsAcceptedAtWib,
            ordersCount: c.orderCount ?? 0,
            addresses: (c.provinces ?? []).map((prov) => ({
              label: "Saved",
              street: "",
              city: "",
              province: prov,
              postalCode: "",
              lat: 0,
              lng: 0,
            })),
            devices: [],
          }))
        );
      })
      .catch((err) => {
        if (!active) return;
        setLiveCustomers([]);
        setVaultError(err instanceof Error ? err.message : "Access restricted.");
      });
    if (isDev) {
      opsLiveApi.getVaultPolicies().then((r) => active && setVaultPolicies(r.policies)).catch(() => undefined);
      opsLiveApi
        .getPiiAudit({
          category: serializeMultiParam(histCats) || undefined,
          actorRole: serializeMultiParam(histRoles) || undefined,
          outcome: serializeMultiParam(histOutcomes) || undefined,
          startDate: histStartDate || undefined,
          endDate: histEndDate || undefined,
          q: histQuery || undefined,
          page: histPage,
          limit: 50,
        })
        .then((res) => active && setLiveAudit(res.entries))
        .catch(() => undefined);
      opsLiveApi
        .listBreakGlassRequests()
        .then((res) => active && setLiveQueue(res.requests))
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [
    liveMode,
    isDev,
    piiGrant?.grantId,
    piiGrant?.active,
    recQuery,
    recStatuses,
    recVerifications,
    recProvinces,
    recOrderActivities,
    recCustomerIds,
    histCats,
    histRoles,
    histOutcomes,
    histStartDate,
    histEndDate,
    histQuery,
    histPage,
  ]);

  const baseCustomers = liveMode
    ? liveCustomers
    : filterVisiblePiiCustomers(OPS_CUSTOMER_PII_DETAILS, role, piiGrant);

  const provinceOptions = useMemo(() => {
    const provs = new Set<string>(availableProvinces);
    for (const c of baseCustomers) {
      for (const a of c.addresses) {
        if (a.province) provs.add(a.province);
      }
    }
    return Array.from(provs)
      .sort()
      .map((p) => ({ value: p, label: p }));
  }, [availableProvinces, baseCustomers]);

  const customerOptions = useMemo(
    () =>
      baseCustomers.map((c) => {
        const safeEmail =
          isBreakGlassActive ? c.email : c.email.includes("*") ? c.email : maskEmailForVault(c.email);
        return {
          value: c.id,
          label: `${c.fullName} (${safeEmail})`,
        };
      }),
    [baseCustomers, isBreakGlassActive]
  );

  const visibleCustomers = baseCustomers.filter((c) => {
    if (recCustomerIds.length > 0 && !recCustomerIds.includes(c.id)) return false;
    if (recStatuses.length > 0) {
      const derivedSt = c.isDormant30Days ? "dormant" : "active";
      if (!recStatuses.includes(derivedSt)) return false;
    }
    if (recProvinces.length > 0) {
      const cProvs = c.addresses.map((a) => a.province);
      if (!recProvinces.some((p) => cProvs.includes(p))) return false;
    }
    if (recOrderActivities.length > 0) {
      const hasOrders = c.ordersCount > 0;
      const matches =
        (recOrderActivities.includes("with_orders") && hasOrders) ||
        (recOrderActivities.includes("no_orders") && !hasOrders);
      if (!matches) return false;
    }
    if (!recQuery.trim()) return true;
    const n = recQuery.toLowerCase();
    return c.fullName.toLowerCase().includes(n) || c.email.toLowerCase().includes(n) || c.phone.toLowerCase().includes(n);
  });

  const recFilterCount =
    recStatuses.length +
    recVerifications.length +
    recProvinces.length +
    recOrderActivities.length +
    recCustomerIds.length +
    (recQuery ? 1 : 0);

  const combinedQueue: BreakGlassRequestItem[] = liveMode
    ? liveQueue
    : piiRequests.map((r) => ({
        id: r.id,
        requesterStaffId: r.requestedByEmail,
        requesterName: r.requestedByName,
        reason: r.reason,
        durationMinutes: r.durationMinutes,
        status: r.status,
        reviewerName: r.reviewedByName ?? null,
        reviewNote: r.reviewNote ?? null,
        expiresAt: r.expiresAt ?? null,
        createdAt: r.createdAt,
        scope: r.scope,
        targetCustomerId: r.targetCustomerId,
      }));

  const pendingQueueCount = combinedQueue.filter((r) => r.status === "pending").length;
  const activeCount = baseCustomers.filter((c) => !c.isDormant30Days).length;
  const dormantCount = baseCustomers.filter((c) => c.isDormant30Days).length;
  const selected = selectedId ? baseCustomers.find((c) => c.id === selectedId) ?? null : null;
  const activeReq = activeReqId ? piiRequests.find((r) => r.id === activeReqId) : undefined;

  useEffect(() => {
    if (selected && !loggedIdsRef.current.has(selected.id)) {
      loggedIdsRef.current.add(selected.id);
      logPiiRecordViewed(selected.id, selected.fullName);
    }
  }, [selected, logPiiRecordViewed]);

  const vaultAuditRows = useMemo(() => {
    const base = liveMode
      ? liveAudit.map((e) => ({
          id: e.id,
          actor: `${e.actorId} (${formatRoleLabel(e.actorRole)})`,
          actorRole: e.actorRole,
          at: e.occurredAt ?? e.createdAt ?? "",
          eventType: e.eventType,
          target: e.targetId,
          details: e.reason ?? (e.afterJson ? JSON.stringify(e.afterJson) : "Verified vault event"),
          verification:
            e.eventType === "PII_MUTATION_BLOCKED"
              ? "HTTP 405 Denied"
              : e.eventType === "PII_ACCESS_GRANTED"
                ? "Verified Grant"
                : e.eventType === "PII_POLICY_UPDATED"
                  ? "Signed Policy"
                  : "Audit Verified",
        }))
      : auditLogs
          .filter((a) => a.action.startsWith("PII_") || a.target.toLowerCase().includes("pii"))
          .map((a) => ({
            id: a.id,
            actor: formatActorDisplay(a.actor),
            actorRole: a.actor.toLowerCase().includes("developer")
              ? "developer"
              : a.actor.toLowerCase().includes("manager")
                ? "admin_manager"
                : "ordinary_admin",
            at: a.at,
            eventType: a.action,
            target: a.target,
            details: `${a.before} → ${a.after}`,
            verification: a.action === "PII_MUTATION_BLOCKED" ? "HTTP 405 Denied" : "Audit Verified",
          }));
    return base.filter((e) => {
      if (histCats.length > 0) {
        const matchesCat =
          (histCats.includes("access_opened") &&
            (e.eventType.includes("GRANTED") || e.eventType.includes("REQUESTED"))) ||
          (histCats.includes("policy_changes") &&
            (e.eventType.includes("POLICY") || e.eventType.includes("REVOKED"))) ||
          (histCats.includes("record_views") && e.eventType.includes("VIEWED")) ||
          (histCats.includes("blocked_405") && e.eventType === "PII_MUTATION_BLOCKED");
        if (!matchesCat) return false;
      }
      if (histRoles.length > 0 && !histRoles.includes(e.actorRole)) return false;
      if (histOutcomes.length > 0) {
        const outcome =
          e.eventType === "PII_MUTATION_BLOCKED"
            ? "blocked"
            : e.eventType === "PII_ACCESS_DENIED"
              ? "denied"
              : "allowed";
        if (!histOutcomes.includes(outcome)) return false;
      }
      if (histStartDate && Date.parse(e.at) < Date.parse(histStartDate)) return false;
      if (histEndDate && Date.parse(e.at) > Date.parse(`${histEndDate}T23:59:59+07:00`)) return false;
      if (!histQuery.trim()) return true;
      const n = histQuery.toLowerCase();
      return e.actor.toLowerCase().includes(n) || e.target.toLowerCase().includes(n) || e.eventType.toLowerCase().includes(n);
    });
  }, [liveMode, liveAudit, auditLogs, histCats, histRoles, histOutcomes, histStartDate, histEndDate, histQuery]);

  const pageSize = 5;
  const pagedVaultAudit = vaultAuditRows.slice((histPage - 1) * pageSize, histPage * pageSize);
  const histFilterCount =
    histCats.length +
    histRoles.length +
    histOutcomes.length +
    (histStartDate ? 1 : 0) +
    (histEndDate ? 1 : 0);

  const handleExportAccessLog = async (format: ExportFormat) => {
    try {
      if (liveMode) {
        const { blob, filename } = await opsLiveApi.exportPiiAuditBinary(format);
        downloadBlobFile(filename, blob);
      } else {
        // Strictly audit metadata only — zero raw unmasked emails/phones!
        triggerMockFormattedExport(format, {
          baseFilename: "aus-pii-vault-access-log",
          title: "Alpha Operations — PII Vault Access Audit Log",
          subtitle: "Audit metadata only (zero raw emails, phones, or credentials)",
          headers: ["actor", "date_time_wib", "event_type", "target_scope", "verification"],
          rows: vaultAuditRows.map((e) => [e.actor, formatDateWib(e.at, true), e.eventType, e.target, e.verification]),
          footerNote: "Strict PII-free export: zero raw emails, phones, hashes, or secrets.",
        });
        if (staffUser) {
          appendAudit(
            createAuditEntry(
              "governance",
              "PII_AUDIT_EXPORTED",
              staffUser,
              `PII Access Log (${format.toUpperCase()})`,
              "—",
              `Exported ${vaultAuditRows.length} metadata rows (zero raw PII)`
            )
          );
        }
      }
      setToast(`Generated PII-free access log (.${format.toUpperCase()}, audit metadata only).`);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : "Access log export failed.");
    }
  };

  return (
    <div className="space-y-5" data-testid="pii-vault-page">
      <div className="flex flex-wrap xl:flex-nowrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[22px] sm:text-[26px] font-bold tracking-tight flex items-center gap-2">
            <Lock className="w-5 h-5 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
            <span>PII Vault &amp; Access Management</span>
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            Read-only Customer PII Vault (HTTP 405 on mutations). Masked by default until an approved Break-Glass session is active.
          </p>
        </div>
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 xl:shrink-0">
          {isDev && (
            <>
              <ExportFormatMenu
                label="Generate Access Log"
                testId="pii-export-log-btn"
                onSelect={(fmt) => void handleExportAccessLog(fmt)}
              />
              <button
                type="button"
                data-testid="pii-policies-btn"
                onClick={() => setPoliciesOpen(true)}
                className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
              >
                Vault Policies
              </button>
              {piiGrant?.active && (
                <button
                  type="button"
                  data-testid="revoke-pii-grant"
                  onClick={async () => {
                    if (liveMode && piiGrant.grantId) {
                      try {
                        await opsLiveApi.revokePiiGrant(piiGrant.grantId);
                        await refreshPiiGrants();
                      } catch (err) {
                        setVaultError(err instanceof Error ? err.message : "Failed to revoke grant.");
                      }
                      return;
                    }
                    revokePiiAccess();
                  }}
                  className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] font-semibold cursor-pointer"
                >
                  Revoke Active Grant
                </button>
              )}
              <button
                type="button"
                data-testid="open-pii-break-glass"
                onClick={() => {
                  setActiveReqId(undefined);
                  setModalOpen(true);
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                Toggle Break-Glass Access (3-Step)
              </button>
            </>
          )}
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
      {vaultError && <ValidationSummary errors={[vaultError]} />}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          label="Active Access Grants"
          value={
            <>
              <span>{isBreakGlassActive ? 1 : 0}</span>
              {isBreakGlassActive && <StatusBadge tone="success">1 Active</StatusBadge>}
            </>
          }
          sub={
            isBreakGlassActive && piiGrant
              ? `Expires in ${formatMinutesSeconds(piiGrant.expiresAtMs, nowMs)}`
              : "Masked / Locked"
          }
        />
        <KpiCard
          label="Pending Developer Confirm"
          value={
            <>
              <span>{pendingQueueCount}</span>
              {pendingQueueCount > 0 && <StatusBadge tone="warning">{pendingQueueCount} Pending</StatusBadge>}
            </>
          }
          sub="Awaiting approval queue"
          tone={pendingQueueCount > 0 ? "warning" : "neutral"}
        />
        <KpiCard
          label="Total Requests"
          value={combinedQueue.length}
          sub={`${baseCustomers.length} records · ${activeCount} active · ${dormantCount} dormant`}
        />
        <KpiCard
          label="Standard Session Limit"
          value={`${vaultPolicies.breakGlassTtlMinutes} min`}
          sub="Auto-expires & re-masks"
        />
      </div>

      {/* Pending Banner shortcut when Developer has requests awaiting review */}
      {isDev && pendingQueueCount > 0 && activeTab !== "approvals" && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <div>
            <h2 className="text-[14px] font-bold">
              {pendingQueueCount} Pending Manager Break-Glass Request{pendingQueueCount > 1 ? "s" : ""}
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Approve (timed unmasking), deny with note, or review full request history.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!liveMode && (
              <button
                type="button"
                onClick={() => {
                  const firstPending = piiRequests.find((r) => r.status === "pending");
                  if (firstPending) {
                    setActiveReqId(firstPending.id);
                    setModalOpen(true);
                  }
                }}
                className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
              >
                Review &amp; 3-Step Unlock
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab("approvals")}
              className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
            >
              Open Queue
            </button>
          </div>
        </section>
      )}

      {/* Tab Navigation */}
      <div role="tablist" aria-label="PII Vault sections" className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] pb-2">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "directory"}
          onClick={() => setActiveTab("directory")}
          className={`h-9 px-3.5 rounded-[var(--radius-md)] text-[13px] font-semibold cursor-pointer ${
            activeTab === "directory"
              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
          }`}
        >
          Directory (Read-Only)
        </button>
        {isDev && (
          <>
            <button
              type="button"
              role="tab"
              data-testid="pii-tab-approvals"
              aria-selected={activeTab === "approvals"}
              onClick={() => setActiveTab("approvals")}
              className={`h-9 px-3.5 rounded-[var(--radius-md)] text-[13px] font-semibold cursor-pointer ${
                activeTab === "approvals"
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
              }`}
            >
              Pending Approvals ({pendingQueueCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "audit"}
              onClick={() => setActiveTab("audit")}
              className={`h-9 px-3.5 rounded-[var(--radius-md)] text-[13px] font-semibold cursor-pointer ${
                activeTab === "audit"
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
              }`}
            >
              Audit Log ({vaultAuditRows.length})
            </button>
          </>
        )}
      </div>

      {/* Main 2-column Workspace + Vault Rules Right Rail */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-9 space-y-4 min-w-0">
          {activeTab === "directory" && (
            <>
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
                <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[14.5px] font-bold">Customer PII Records (Read-Only)</h2>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Protected directory. Zero edit/delete buttons exist; HTTP 405 enforced server-side.
                    </p>
                  </div>
                    <div className="flex flex-wrap items-center gap-2">
                    <AdminSearchAutocomplete
                      compact
                      ariaLabel="Search customer records"
                      value={recQuery}
                      onChange={setRecQuery}
                      suggestions={baseCustomers.map((c): AutocompleteSuggestion => {
                        const safeEmail = isBreakGlassActive
                          ? c.email
                          : c.email.includes("*")
                            ? c.email
                            : maskEmailForVault(c.email);
                        const safePhone = isBreakGlassActive
                          ? c.phone
                          : c.phone.includes("*")
                            ? c.phone
                            : maskPhoneForVault(c.phone);
                        return {
                          id: `pii-dir-${c.id}`,
                          value: c.fullName,
                          label: c.fullName,
                          meta: `${c.id} · ${safeEmail} · ${safePhone || "—"}`,
                          keywords: [c.id, safeEmail, safePhone],
                        };
                      })}
                      placeholder="Search customer, email, or phone..."
                      testId="pii-directory-search-input"
                      className="relative w-[220px]"
                      inputClassName="w-full h-8 pl-8 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    <FilterPopover
                      label="Filters"
                      title="PII Vault Directory Filters"
                      testId="pii-directory-filter-btn"
                      activeCount={recFilterCount}
                      hasDraftChanges={
                        serializeMultiParam(draftRecFilters.statuses) !== serializeMultiParam(recStatuses) ||
                        serializeMultiParam(draftRecFilters.verifications) !== serializeMultiParam(recVerifications) ||
                        serializeMultiParam(draftRecFilters.provinces) !== serializeMultiParam(recProvinces) ||
                        serializeMultiParam(draftRecFilters.orderActivities) !== serializeMultiParam(recOrderActivities) ||
                        serializeMultiParam(draftRecFilters.customerIds) !== serializeMultiParam(recCustomerIds) ||
                        draftRecFilters.q !== recQuery
                      }
                      onOpen={() =>
                        setDraftRecFilters({
                          statuses: recStatuses,
                          verifications: recVerifications,
                          provinces: recProvinces,
                          orderActivities: recOrderActivities,
                          customerIds: recCustomerIds,
                          q: recQuery,
                        })
                      }
                      onApply={() => {
                        setRecStatuses(draftRecFilters.statuses);
                        setRecVerifications(draftRecFilters.verifications);
                        setRecProvinces(draftRecFilters.provinces);
                        setRecOrderActivities(draftRecFilters.orderActivities);
                        setRecCustomerIds(draftRecFilters.customerIds);
                        setRecQuery(draftRecFilters.q);
                      }}
                      onReset={() => {
                        const empty = {
                          statuses: [],
                          verifications: [],
                          provinces: [],
                          orderActivities: [],
                          customerIds: [],
                          q: "",
                        };
                        setDraftRecFilters(empty);
                        setRecStatuses([]);
                        setRecVerifications([]);
                        setRecProvinces([]);
                        setRecOrderActivities([]);
                        setRecCustomerIds([]);
                        setRecQuery("");
                      }}
                    >
                      <FilterChecklistGroup
                        label="Record Status"
                        testIdPrefix="pii-dir-status"
                        selected={draftRecFilters.statuses}
                        onChange={(statuses) => setDraftRecFilters((d) => ({ ...d, statuses }))}
                        options={[
                          { value: "active", label: "Active" },
                          { value: "dormant", label: "Dormant (30d)" },
                          { value: "suspended", label: "Suspended" },
                        ]}
                      />
                      <FilterChecklistGroup
                        label="Verification State"
                        testIdPrefix="pii-dir-verification"
                        selected={draftRecFilters.verifications}
                        onChange={(verifications) => setDraftRecFilters((d) => ({ ...d, verifications }))}
                        options={[
                          { value: "email_verified", label: "Email Verified" },
                          { value: "email_unverified", label: "Email Unverified" },
                          { value: "phone_verified", label: "Phone Verified" },
                          { value: "phone_unverified", label: "Phone Unverified" },
                        ]}
                      />
                      <FilterChecklistGroup
                        label="Province / Region"
                        testIdPrefix="pii-dir-province"
                        selected={draftRecFilters.provinces}
                        onChange={(provinces) => setDraftRecFilters((d) => ({ ...d, provinces }))}
                        options={provinceOptions}
                      />
                      <FilterChecklistGroup
                        label="Order Activity"
                        testIdPrefix="pii-dir-orders"
                        selected={draftRecFilters.orderActivities}
                        onChange={(orderActivities) => setDraftRecFilters((d) => ({ ...d, orderActivities }))}
                        options={[
                          { value: "with_orders", label: "With Orders" },
                          { value: "no_orders", label: "No Orders Yet" },
                        ]}
                      />
                      <FilterChecklistGroup
                        label="Target Customer (Masked)"
                        testIdPrefix="pii-dir-customer"
                        selected={draftRecFilters.customerIds}
                        onChange={(customerIds) => setDraftRecFilters((d) => ({ ...d, customerIds }))}
                        options={customerOptions}
                      />
                    </FilterPopover>
                  </div>
                </div>
                <div tabIndex={0} role="region" aria-label="Customer PII vault table" className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Customer Name</th>
                        <th className="py-2.5 px-4 font-medium">
                          {isBreakGlassActive ? "Email (Unmasked RO)" : "Email (Masked RO)"}
                        </th>
                        <th className="py-2.5 px-4 font-medium">
                          {isBreakGlassActive ? "Phone (Unmasked RO)" : "Phone (Masked RO)"}
                        </th>
                        <th className="py-2.5 px-4 font-medium">Dormant</th>
                        <th className="py-2.5 px-4 font-medium">Last Active (WIB)</th>
                        <th className="py-2.5 px-4 font-medium">Access</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {visibleCustomers.map((c) => {
                        const emailShown = liveMode || isBreakGlassActive ? c.email : maskEmailForVault(c.email);
                        const phoneShown = liveMode || isBreakGlassActive ? c.phone : maskPhoneForVault(c.phone);
                        return (
                          <tr
                            key={c.id}
                            onClick={() => setSelectedId(c.id)}
                            className="h-[52px] hover:bg-[var(--bg-surface)] cursor-pointer"
                          >
                            <td className="px-4 font-semibold whitespace-nowrap">
                              <span className="inline-flex items-center gap-2.5">
                                <span className="w-7 h-7 rounded-full bg-[var(--bg-muted)] text-[var(--text-primary)] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                                  {getStaffInitials(c.fullName)}
                                </span>
                                <span>{c.fullName}</span>
                              </span>
                            </td>
                            <td className="px-4 font-mono text-[12px] whitespace-nowrap">{emailShown}</td>
                            <td className="px-4 font-mono-num text-[12px] whitespace-nowrap">{phoneShown}</td>
                            <td className="px-4 whitespace-nowrap">
                              <StatusBadge tone={c.isDormant30Days ? "warning" : "success"}>
                                {c.isDormant30Days ? "Dormant 30d" : "Active"}
                              </StatusBadge>
                            </td>
                            <td className="px-4 font-mono text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                              {formatDateWib(c.lastActiveAt, true)}
                            </td>
                            <td className="px-4 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-secondary)]">
                                <Lock className="w-3 h-3" aria-hidden="true" />
                                {isBreakGlassActive ? "RO · Verified" : "RO · Masked"}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="px-4 py-2.5 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
                  HTTP 405 enforced on PUT / PATCH / DELETE · Showing {visibleCustomers.length} of {baseCustomers.length} records
                </p>
              </section>

              {selected && (
                <section className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 text-[13px]">
                  <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-bold">Read-Only Record · {selected.fullName}</h2>
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      aria-label="Close customer detail"
                      className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    PII_RECORD_VIEWED logged · Terms {selected.termsVersion} · {selected.ordersCount} orders
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Saved Addresses</p>
                      {isBreakGlassActive ? (
                        selected.addresses.map((a, i) => (
                          <p key={i} className="mt-1">
                            <strong>{a.label}:</strong> {a.street}, {a.city}, {a.province} {a.postalCode}
                          </p>
                        ))
                      ) : (
                        <p className="mt-1 text-[var(--text-muted)]">Masked — Break-Glass session required.</p>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] uppercase font-semibold text-[var(--text-muted)]">Device History</p>
                      {selected.devices.map((d, i) => (
                        <p key={i} className="mt-1">{d.label} · {d.city} · {formatDateWib(d.lastActiveAt, true)}</p>
                      ))}
                    </div>
                  </div>
                </section>
              )}
            </>
          )}

          {isDev && activeTab === "approvals" && (
            <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-subtle)]">
                <h2 className="text-[14.5px] font-bold">Break-Glass Request Review Queue ({combinedQueue.length})</h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Approve to activate a timed read-only unmasking session, deny with a required note, or revoke instantly.
                </p>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] text-[13px]">
                {combinedQueue.length === 0 ? (
                  <p className="p-6 text-center text-[var(--text-muted)]">No break-glass requests in queue.</p>
                ) : (
                  combinedQueue.map((r) => (
                    <div key={r.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{r.requesterName}</span>
                          <StatusBadge
                            tone={
                              r.status === "approved"
                                ? "success"
                                : r.status === "pending"
                                  ? "warning"
                                  : "danger"
                            }
                          >
                            {r.status}
                          </StatusBadge>
                          <span className="font-mono-num text-[12px] text-[var(--text-muted)]">{r.durationMinutes}m</span>
                          <StatusBadge tone="info">
                            {r.scope === "single_customer"
                              ? `Single: ${r.targetCustomerName ?? r.targetCustomerEmailMasked ?? r.targetCustomerId ?? "customer"}`
                              : "Full Directory"}
                          </StatusBadge>
                        </div>
                        <p className="text-[var(--text-secondary)]">{r.reason}</p>
                        {r.reviewNote && (
                          <p className="text-[12px] text-[var(--text-muted)]">Note: {r.reviewNote}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {r.status === "pending" && (
                          <>
                            <button
                              type="button"
                              data-testid={`pii-approve-${r.id}`}
                              onClick={() => {
                                if (liveMode) {
                                  setApproveQueueReq(r);
                                } else {
                                  setActiveReqId(r.id);
                                  setModalOpen(true);
                                }
                              }}
                              className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              data-testid={`pii-deny-${r.id}`}
                              onClick={() => {
                                setDenyTargetId(r.id);
                                setDenyNote("");
                              }}
                              className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] text-[12px] font-semibold cursor-pointer"
                            >
                              Deny
                            </button>
                          </>
                        )}
                        {r.status === "approved" && (
                          <button
                            type="button"
                            data-testid={`pii-revoke-${r.id}`}
                            onClick={async () => {
                              try {
                                if (liveMode) {
                                  await opsLiveApi.revokeBreakGlassRequest(r.id);
                                  const res = await opsLiveApi.listBreakGlassRequests();
                                  setLiveQueue(res.requests);
                                  await refreshPiiGrants();
                                } else {
                                  revokePiiRequest(r.id);
                                }
                                setToast("Access revoked — records re-masked immediately.");
                              } catch (err) {
                                setVaultError(err instanceof Error ? err.message : "Failed to revoke request.");
                              }
                            }}
                            className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}
        </div>

        {/* Right rail: Vault Security Rules + Recent PII Access */}
        <aside className="xl:col-span-3 space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3 text-[12.5px]">
            <h2 className="text-[14px] font-bold">Vault Security Rules</h2>
            <dl className="space-y-2.5 divide-y divide-[var(--border-subtle)]">
              <div className="flex justify-between pt-1 gap-2">
                <dt className="text-[var(--text-secondary)]">Encryption</dt>
                <dd>
                  <StatusBadge tone="success">AES-256-GCM</StatusBadge>
                </dd>
              </div>
              <div className="flex justify-between pt-2.5 gap-2">
                <dt className="text-[var(--text-secondary)]">Auto-Timeout</dt>
                <dd className="font-mono-num font-semibold">{vaultPolicies.breakGlassTtlMinutes} min default</dd>
              </div>
              <div className="flex justify-between pt-2.5 gap-2">
                <dt className="text-[var(--text-secondary)]">Mutation Guard</dt>
                <dd className="font-mono text-[11px] font-semibold text-[var(--status-success-ink)]">HTTP 405</dd>
              </div>
              <div className="flex justify-between pt-2.5 gap-2">
                <dt className="text-[var(--text-secondary)]">Audit Export</dt>
                <dd className="font-semibold">Metadata only</dd>
              </div>
            </dl>
          </div>

          {isDev && (
            <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-2.5 text-[12px]">
              <h2 className="text-[13.5px] font-bold">Recent PII Access Log</h2>
              {vaultAuditRows.slice(0, 3).map((e) => (
                <div key={e.id} className="pt-2 border-t border-[var(--border-subtle)] first:border-t-0 first:pt-0">
                  <p className="font-semibold text-[var(--text-primary)]">{e.eventType}</p>
                  <p className="text-[var(--text-muted)] font-mono text-[11px]">{e.actor} · {formatDateWib(e.at, true)}</p>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setActiveTab("audit")}
                className="text-[12px] font-semibold brand-link hover:underline cursor-pointer pt-1"
              >
                View Full PII Audit History →
              </button>
            </div>
          )}
        </aside>
      </div>

      {/* Vault Access, Change & Policy History (always visible for Developer on audit or directory view) */}
      {isDev && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
          <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14.5px] font-bold">Vault Access, Change &amp; Policy History</h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                Immutable audit log of Break-Glass access, record views, policy updates, and blocked 405 mutations.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AdminSearchAutocomplete
                compact
                ariaLabel="Search vault history"
                value={histQuery}
                onChange={(nextVal) => {
                  setHistQuery(nextVal);
                  setHistPage(1);
                }}
                suggestions={vaultAuditRows.map(
                  (e): AutocompleteSuggestion => ({
                    id: `pii-hist-${e.id}`,
                    value: e.eventType,
                    label: e.eventType,
                    meta: `${e.actor} · ${e.target}`,
                    keywords: [e.actor, e.target],
                  })
                )}
                placeholder="Search actor, target, or event..."
                testId="pii-history-search-input"
                className="relative w-[205px]"
                inputClassName="w-full h-9 pl-8 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <FilterPopover
                label="Filters"
                title="PII Vault Audit Filters"
                testId="pii-history-filter-btn"
                activeCount={histFilterCount}
                hasDraftChanges={
                  serializeMultiParam(draftPiiHistFilters.categories) !== serializeMultiParam(histCats) ||
                  serializeMultiParam(draftPiiHistFilters.roles) !== serializeMultiParam(histRoles) ||
                  serializeMultiParam(draftPiiHistFilters.outcomes) !== serializeMultiParam(histOutcomes) ||
                  draftPiiHistFilters.startDate !== histStartDate ||
                  draftPiiHistFilters.endDate !== histEndDate
                }
                onOpen={() =>
                  setDraftPiiHistFilters({
                    categories: histCats,
                    roles: histRoles,
                    outcomes: histOutcomes,
                    startDate: histStartDate,
                    endDate: histEndDate,
                  })
                }
                onApply={() => {
                  setHistCats(draftPiiHistFilters.categories);
                  setHistRoles(draftPiiHistFilters.roles);
                  setHistOutcomes(draftPiiHistFilters.outcomes);
                  setHistStartDate(draftPiiHistFilters.startDate);
                  setHistEndDate(draftPiiHistFilters.endDate);
                  setHistPage(1);
                }}
                onReset={() => {
                  setDraftPiiHistFilters({
                    categories: [],
                    roles: [],
                    outcomes: [],
                    startDate: "",
                    endDate: "",
                  });
                  setHistCats([]);
                  setHistRoles([]);
                  setHistOutcomes([]);
                  setHistStartDate("");
                  setHistEndDate("");
                  setHistPage(1);
                }}
              >
                <FilterChecklistGroup
                  label="Event Type"
                  testIdPrefix="pii-hist-cat"
                  selected={draftPiiHistFilters.categories}
                  onChange={(categories) => setDraftPiiHistFilters((d) => ({ ...d, categories }))}
                  options={[
                    { value: "access_opened", label: "Access Opened / Requested" },
                    { value: "policy_changes", label: "Policy Changes / Revoked" },
                    { value: "record_views", label: "Record Views" },
                    { value: "blocked_405", label: "Blocked (HTTP 405)" },
                  ]}
                />
                <FilterChecklistGroup
                  label="Actor Role Level"
                  testIdPrefix="pii-hist-role"
                  selected={draftPiiHistFilters.roles}
                  onChange={(roles) => setDraftPiiHistFilters((d) => ({ ...d, roles }))}
                  options={[
                    { value: "ordinary_admin", label: "Basic Admin" },
                    { value: "admin_manager", label: "Admin Manager" },
                    { value: "developer", label: "Developer" },
                  ]}
                />
                <FilterChecklistGroup
                  label="Outcome"
                  testIdPrefix="pii-hist-outcome"
                  selected={draftPiiHistFilters.outcomes}
                  onChange={(outcomes) => setDraftPiiHistFilters((d) => ({ ...d, outcomes }))}
                  options={[
                    { value: "allowed", label: "Allowed / Verified" },
                    { value: "blocked", label: "Blocked (HTTP 405)" },
                    { value: "denied", label: "Denied" },
                  ]}
                />
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--text-secondary)]">From</span>
                    <input
                      type="date"
                      value={draftPiiHistFilters.startDate}
                      onChange={(e) => setDraftPiiHistFilters((d) => ({ ...d, startDate: e.target.value }))}
                      className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-medium text-[var(--text-secondary)]">To</span>
                    <input
                      type="date"
                      value={draftPiiHistFilters.endDate}
                      onChange={(e) => setDraftPiiHistFilters((d) => ({ ...d, endDate: e.target.value }))}
                      className="w-full h-9 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                    />
                  </label>
                </div>
              </FilterPopover>
            </div>
          </div>
          <div tabIndex={0} role="region" aria-label="Vault access history table" className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[var(--bg-surface)] text-[var(--text-muted)] text-left text-[12px]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Actor</th>
                  <th className="py-2.5 px-4 font-medium">Date &amp; Time (WIB)</th>
                  <th className="py-2.5 px-4 font-medium">Event / Action</th>
                  <th className="py-2.5 px-4 font-medium">Target / Scope</th>
                  <th className="py-2.5 px-4 font-medium">Details</th>
                  <th className="py-2.5 px-4 font-medium">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedVaultAudit.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[var(--text-muted)]">
                      No vault events logged for this filter.
                    </td>
                  </tr>
                ) : (
                  pagedVaultAudit.map((e) => (
                    <tr key={e.id} className="h-[46px]">
                      <td className="px-4 font-medium whitespace-nowrap">{e.actor}</td>
                      <td className="px-4 font-mono text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(e.at, true)}
                      </td>
                      <td className="px-4 whitespace-nowrap">
                        <StatusBadge
                          tone={
                            e.eventType === "PII_MUTATION_BLOCKED"
                              ? "danger"
                              : e.eventType.includes("GRANTED")
                                ? "warning"
                                : "info"
                          }
                        >
                          {e.eventType}
                        </StatusBadge>
                      </td>
                      <td className="px-4 font-mono text-[11.5px] whitespace-nowrap">{e.target}</td>
                      <td className="px-4 text-[var(--text-secondary)] max-w-[300px] truncate">{e.details}</td>
                      <td className="px-4 font-mono text-[11px] whitespace-nowrap">{e.verification}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar
            total={vaultAuditRows.length}
            page={histPage}
            pageSize={pageSize}
            label="audit entries"
            onPage={setHistPage}
          />
        </section>
      )}

      {/* Deny Break-Glass Request Modal */}
      <ModalShell
        open={Boolean(denyTargetId)}
        title="Deny Break-Glass Request"
        onClose={() => setDenyTargetId(null)}
      >
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="font-medium">Reason for Denial (required, min 3 chars)</span>
            <textarea
              rows={3}
              data-testid="pii-deny-note-input"
              value={denyNote}
              onChange={(e) => setDenyNote(e.target.value)}
              placeholder="Explain why PII unmasking was denied..."
              className="w-full px-3 py-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDenyTargetId(null)}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="pii-deny-confirm-btn"
              disabled={denyNote.trim().length < 3}
              onClick={async () => {
                if (!denyTargetId) return;
                try {
                  if (liveMode) {
                    await opsLiveApi.denyBreakGlassRequest(denyTargetId, denyNote.trim());
                    const res = await opsLiveApi.listBreakGlassRequests();
                    setLiveQueue(res.requests);
                  } else {
                    denyPiiRequest(denyTargetId, denyNote.trim());
                  }
                  setDenyTargetId(null);
                  setToast("Break-Glass request denied and logged.");
                } catch (err) {
                  setVaultError(err instanceof Error ? err.message : "Failed to deny request.");
                }
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] font-semibold disabled:opacity-40 cursor-pointer"
            >
              Confirm Deny
            </button>
          </div>
        </div>
      </ModalShell>

      {/* Live Queue Approve Confirm (Unconditional Enrolled TOTP + GRANT-PII-ACCESS) */}
      <ModalShell
        open={Boolean(approveQueueReq)}
        title={`Approve Break-Glass · ${approveQueueReq?.requesterName ?? ""}`}
        onClose={() => {
          setApproveQueueReq(null);
          setApproveQueueToken("");
          setApproveQueueTotp("");
        }}
      >
        {approveQueueReq && (
          <div className="space-y-3.5">
            <p className="text-[var(--text-secondary)]">
              Activates a <strong>{approveQueueReq.durationMinutes}-minute</strong> read-only session scoped strictly to{" "}
              <strong>
                {approveQueueReq.scope === "single_customer"
                  ? `Single Customer (${approveQueueReq.targetCustomerName ?? approveQueueReq.targetCustomerEmailMasked ?? approveQueueReq.targetCustomerId})`
                  : "Full Directory"}
              </strong>
              .
            </p>
            <label className="block space-y-1">
              <span className="font-medium">
                Type exact token <code className="font-mono">GRANT-PII-ACCESS</code>
              </span>
              <input
                type="text"
                data-testid="pii-approve-token-input"
                value={approveQueueToken}
                onChange={(e) => setApproveQueueToken(e.target.value.toUpperCase())}
                placeholder="GRANT-PII-ACCESS"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono uppercase"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">6-Digit Google Authenticator TOTP Code</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                data-testid="pii-approve-totp-input"
                value={approveQueueTotp}
                onChange={(e) => setApproveQueueTotp(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num tracking-[0.3em]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setApproveQueueReq(null);
                  setApproveQueueToken("");
                  setApproveQueueTotp("");
                }}
                className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="pii-approve-confirm-btn"
                disabled={approveQueueToken !== "GRANT-PII-ACCESS" || (Boolean(staffUser?.totpEnabled) && !/^\d{6}$/.test(approveQueueTotp))}
                onClick={async () => {
                  try {
                    await opsLiveApi.approveBreakGlassRequest(
                      approveQueueReq.id,
                      {
                        reviewNote: "Approved via Developer Review Queue",
                        ...(approveQueueTotp ? { totpCode: approveQueueTotp } : {}),
                      },
                      approveQueueToken
                    );
                    const res = await opsLiveApi.listBreakGlassRequests();
                    setLiveQueue(res.requests);
                    await refreshPiiGrants();
                    setApproveQueueReq(null);
                    setApproveQueueToken("");
                    setApproveQueueTotp("");
                    setToast("Approved Break-Glass request.");
                  } catch (err) {
                    setVaultError(err instanceof Error ? err.message : "Failed to approve request.");
                  }
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--status-danger-solid)] text-[#FFFDF9] font-semibold disabled:opacity-40 cursor-pointer"
              >
                Approve &amp; Grant
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Vault Policies Modal */}
      <ModalShell open={policiesOpen} title="PII Vault Access Policies" onClose={() => setPoliciesOpen(false)}>
        <div className="space-y-3">
          <label className="block">
            <span className="text-[12px] font-medium block mb-1">Dormancy Alert Threshold (days)</span>
            <input
              type="number"
              min={7}
              max={365}
              value={vaultPolicies.dormancyThresholdDays}
              onChange={(e) => setVaultPolicies({ ...vaultPolicies, dormancyThresholdDays: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </label>
          <label className="block">
            <span className="text-[12px] font-medium block mb-1">Default Break-Glass TTL (minutes)</span>
            <input
              type="number"
              min={5}
              max={240}
              value={vaultPolicies.breakGlassTtlMinutes}
              onChange={(e) => setVaultPolicies({ ...vaultPolicies, breakGlassTtlMinutes: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
            />
          </label>
          <p className="text-[12px] text-[var(--text-muted)]">
            HTTP Mutation Policy: <strong>405 Method Not Allowed</strong> (locked). Access log exports exclude raw unmasked PII.
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setPoliciesOpen(false)}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setPoliciesOpen(false);
              setPoliciesConfirmOpen(true);
            }}
            className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] font-semibold cursor-pointer"
          >
            Save &amp; Confirm
          </button>
        </div>
      </ModalShell>

      <TypedConfirmCrudModal
        open={policiesConfirmOpen}
        onClose={() => setPoliciesConfirmOpen(false)}
        title="Confirm Vault Policy Update"
        description="Updates vault policy settings and records PII_POLICY_UPDATED in immutable audit history."
        expectedToken="VAULT-POLICIES"
        diffs={[
          { field: "dormancyThresholdDays", before: "30d", after: `${vaultPolicies.dormancyThresholdDays}d` },
          { field: "breakGlassTtlMinutes", before: "15m", after: `${vaultPolicies.breakGlassTtlMinutes}m` },
        ]}
        onConfirm={async (tok) => {
          try {
            if (liveMode) await opsLiveApi.updateVaultPolicies(vaultPolicies, tok);
            else if (staffUser) {
              appendAudit(
                createAuditEntry(
                  "governance",
                  "PII_POLICY_UPDATED",
                  staffUser,
                  "Dormancy Threshold",
                  "30d",
                  `${vaultPolicies.dormancyThresholdDays}d`
                )
              );
            }
            setToast("Vault access policies updated.");
          } catch (err) {
            setVaultError(err instanceof Error ? err.message : "Failed to update vault policies.");
          }
        }}
      />

      <PiiBreakGlassModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        requestId={activeReqId}
        initialScope={activeReq?.scope}
        initialMinutes={activeReq?.durationMinutes}
        targetCustomerId={activeReq?.targetCustomerId ?? selectedId ?? OPS_CUSTOMER_PII_DETAILS[0]?.id}
        onGrant={async (params) => {
          if (liveMode) {
            try {
              if (params.requestId) {
                await opsLiveApi.grantPiiAccess({
                  grantId: params.requestId,
                  scope: params.scope,
                  durationMinutes: params.minutes,
                  typedConfirmationToken: params.typedConfirmationToken as "GRANT-PII-ACCESS",
                  totpCode: params.totpCode,
                });
              } else {
                await opsLiveApi.grantSelfPiiBreakGlass({
                  scope: params.scope,
                  durationMinutes: params.minutes,
                  targetCustomerId: params.scope === "single_customer" ? params.targetCustomerId : undefined,
                  reason: "Developer read-only audit review",
                  typedConfirmationToken: params.typedConfirmationToken as "GRANT-PII-ACCESS",
                  totpCode: params.totpCode,
                });
              }
              await refreshPiiGrants();
              return { ok: true as const };
            } catch (err) {
              return {
                ok: false as const,
                error: err instanceof Error ? err.message : "Break-glass grant failed.",
              };
            }
          }
          return grantPiiAccess({
            scope: params.scope,
            durationMinutes: params.minutes,
            targetCustomerId: params.scope === "single_customer" ? params.targetCustomerId : undefined,
            typedConfirmationToken: params.typedConfirmationToken,
            totpCode: params.totpCode,
            requestId: params.requestId,
          });
        }}
      />
    </div>
  );
}
