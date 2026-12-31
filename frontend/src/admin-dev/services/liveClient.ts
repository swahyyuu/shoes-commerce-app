import type { OrderStatus, PiiAccessScope, StaffRole } from "@aus/shared/contracts/common";
import type {
  PaymentApiConfigUpdate,
  PaymentGatewayDto,
  PaymentImpactPreviewDto,
  PaymentManualAccountDto,
  PaymentOverviewDto,
  PaymentSettlementEstimateDto,
  PaymentSettlementRuleDto,
  PaymentSettlementRuleUpdate,
  PaymentTestResultDto,
  PaymentWebhookEventDto,
  TripleConfirmPayload,
} from "@aus/shared/contracts/payments";
import { toQueryString } from "@common/utils/http";

/**
 * Live HTTP + SSE client for admin-dev-api (/api/ops/*).
 * Activated when VITE_USE_MOCKS=false. Always sends HttpOnly aus_staff cookies via credentials: "include".
 */
const DEFAULT_OPS_BASE = "/api/ops";

export function getOpsApiBase(): string {
  const configured = import.meta.env.VITE_OPS_API_BASE_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_OPS_BASE).replace(/\/$/, "");
}

export interface OpsApiIssue {
  path: string;
  code?: string;
  message: string;
}

export class OpsApiError extends Error {
  status: number;
  code?: string;
  issues?: OpsApiIssue[];

  constructor(message: string, status: number, code?: string, issues?: OpsApiIssue[]) {
    super(message);
    this.name = "OpsApiError";
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

async function opsJson<T>(
  path: string,
  init?: RequestInit & { typedConfirmationToken?: string; timeoutMs?: number }
): Promise<T> {
  const { typedConfirmationToken, timeoutMs = 20_000, signal: externalSignal, ...rest } = init ?? {};
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = {
    ...(rest.body ? { "Content-Type": "application/json" } : {}),
    ...(typedConfirmationToken ? { "x-typed-confirmation-token": typedConfirmationToken } : {}),
    ...((rest.headers as Record<string, string> | undefined) ?? {}),
  };
  try {
    const res = await fetch(`${getOpsApiBase()}${path}`, {
      ...rest,
      signal: controller.signal,
      credentials: "include",
      headers,
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
        issues?: OpsApiIssue[];
      } | null;
      throw new OpsApiError(
        errBody?.message ?? `Request failed (${res.status})`,
        res.status,
        errBody?.error,
        Array.isArray(errBody?.issues) ? errBody.issues : undefined
      );
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof OpsApiError) throw err;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new OpsApiError("Request timed out. Please try again.", 0, "TIMEOUT");
    }
    if (err instanceof TypeError) {
      throw new OpsApiError(
        "Could not reach the server. Check your connection and try again.",
        0,
        "NETWORK_ERROR"
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export interface LiveStaffProfile {
  id: string;
  fullName: string;
  username?: string;
  email: string;
  role: StaffRole;
  status: "pending_verification" | "active" | "suspended";
  emailVerified: boolean;
  totpEnabled: boolean;
  totpEnrolled?: boolean;
  totpReminderRequired?: boolean;
  themePreference: "light" | "dark" | "system";
  presenceStatus: "online" | "idle" | "offline";
  idleTimeoutMinutes: number;
  lastSeenAt: string | null;
}

export interface LiveAuditActionDetail {
  id: string;
  scope: string;
  occurredAt: string;
  occurredAtWib: string;
  eventType: string;
  outcome: "success" | "blocked" | "failure";
  targetType: string;
  targetId: string;
  actorId: string;
  actorName: string | null;
  actorRole: string;
  actorEmailMasked: string;
  before: unknown;
  after: unknown;
  reason: string | null;
  ipSummary: string;
  userAgentSummary: string;
  requestId: string;
  relatedRoute: string | null;
}

export interface LiveOpsNotification {
  id: string;
  category?:
    | "orders"
    | "chats"
    | "returns"
    | "tickets"
    | "coupons"
    | "products"
    | "flash_sales"
    | "reports"
    | "pii_vault";
  eventType: string;
  title: string;
  body: string;
  linkPath: string | null;
  isRead: boolean;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveTicketStatusHistoryItem {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorDisplayName: string;
  actorRole: string;
  note: string | null;
  createdAt: string;
}

export interface LiveOpsChatThreadSummary {
  id: string;
  customerId: string;
  customerName: string;
  topic: string;
  productId: string | null;
  productName?: string | null;
  productBrand?: string | null;
  productImage?: string | null;
  productPriceIdr?: number | null;
  productPath?: string | null;
  orderLookupCode: string | null;
  assignedStaffId: string | null;
  assignedStaffName?: string | null;
  focusStaffId?: string | null;
  focusStaffName?: string | null;
  focusStaffRole?: string | null;
  isUnanswered?: boolean;
  unansweredSince?: string | null;
  status: string;
  unreadCount?: number;
  lastMessage: string | null;
  lastSenderName: string | null;
  lastSenderType: string | null;
  lastMessageAt: string;
  lastMessageAtWib: string;
}

export interface LiveOpsChatMessage {
  id: string;
  threadId?: string;
  senderType: "customer" | "staff" | "auto_reply";
  senderDisplayName: string;
  senderRoleLabel: string | null;
  isAutoReply?: boolean;
  staffId?: string | null;
  body: string;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveChatAutoReplyGlobalTemplate {
  id: string;
  scope: "global";
  productId: null;
  enabled: boolean;
  bodyTemplate: string;
  updatedByName: string | null;
  updatedAt: string;
  updatedAtWib: string;
}

export interface LiveChatAutoReplyProductOverride {
  id: string;
  scope: "product";
  productId: string;
  productName: string;
  productBrand: string;
  productImage: string | null;
  sampleColorway: string | null;
  stockStatus: "In Stock" | "Low Stock" | "Out of Stock";
  enabled: boolean;
  bodyTemplate: string;
  updatedByName: string | null;
  updatedAt: string;
  updatedAtWib: string;
}

export interface LivePiiGrant {
  id: string;
  requestedByManagerId: string;
  approvedByDeveloperId: string | null;
  scope: PiiAccessScope;
  targetCustomerId: string | null;
  reason: string;
  status: "pending" | "active" | "revoked" | "expired";
  durationMinutes: number;
  grantedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface LiveAuditEntry {
  id: string;
  actorId: string;
  actorName?: string | null;
  actorRole: string;
  eventType: string;
  targetType: string;
  targetId: string;
  beforeJson?: Record<string, unknown> | null;
  afterJson?: Record<string, unknown> | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason: string | null;
  createdAt?: string;
  occurredAt?: string;
  createdAtWib?: string;
  occurredAtWib?: string;
}

export interface LiveAnalyticsOverview {
  dateRange: {
    startDate: string;
    endDate: string;
    startDateWib: string;
    endDateWib: string;
    days: number;
  };
  revenueSeries: Array<{
    date: string;
    labelWib: string;
    orderCount: number;
    paidOrderCount: number;
    grossIdr: number;
    netIdr: number;
  }>;
  revenueTotals: {
    orderCount: number;
    paidOrderCount: number;
    grossIdr: number;
    netIdr: number;
    previousNetIdr: number;
    deltaPercent: number | null;
  };
  provinces: Array<{
    province: string;
    orderCount: number;
    netIdr: number;
    grossIdr: number;
  }>;
  topProducts: Array<{
    productId: string;
    productName: string;
    brand: string;
    brandOrigin: string;
    gender: string;
    unitsSold: number;
    netIdr: number;
  }>;
  originSplit: Array<{
    origin: string;
    unitsSold: number;
    netIdr: number;
    sharePercent: number;
  }>;
  euSizeDemand: Array<{
    sizeEu: number;
    unitsSold: number;
    netIdr: number;
  }>;
  genderFunnel: Array<{
    gender: string;
    views: number;
    addToCart: number;
    paidOrders: number;
    sharePercent: number;
  }>;
  impressionsConversion: Array<{
    date: string;
    labelWib: string;
    impressions: number;
    uniqueVisitors: number;
    paidOrders: number;
    conversionRatePercent: number;
  }>;
  paymentRails: Array<{
    channel: string;
    count: number;
    totalIdr: number;
    sharePercent: number;
  }>;
  orderHealth: {
    daily: Array<{
      date: string;
      labelWib: string;
      pendingPayment: number;
      paid: number;
      packing: number;
      shipped: number;
      delivered: number;
      cancelled: number;
      refunded: number;
    }>;
    returnStats: {
      totalRequests: number;
      refundRequests: number;
      exchangeRequests: number;
      approvedRequests: number;
    };
  };
  couponImpact: {
    withCoupon: {
      orderCount: number;
      netSalesIdr: number;
      discountTotalIdr: number;
      aovIdr: number;
    };
    withoutCoupon: {
      orderCount: number;
      netSalesIdr: number;
      aovIdr: number;
    };
    coupons: Array<{
      code: string;
      usageCount: number;
      discountTotalIdr: number;
      netSalesIdr: number;
      aovIdr: number;
    }>;
  };
}

export const opsLiveApi = {
  // Auth & Onboarding (FR-05 + v1.3.0 optional Step 2 TOTP)
  getMe: (signal?: AbortSignal) =>
    opsJson<{ sessionId: string; staff: LiveStaffProfile }>("/auth/me", { signal }),
  login: (email: string, password: string, code: string) =>
    opsJson<{ sessionId: string; expiresAt: string; staff: LiveStaffProfile }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, code }),
    }),
  loginStep1Password: (identifier: string, password: string) =>
    opsJson<
      | {
          mfaRequired: true;
          totpEnrolled: true;
          totpReminderRequired: false;
          email: string;
          expiresInSeconds: number;
        }
      | {
          mfaRequired: false;
          totpEnrolled: false;
          totpReminderRequired: true;
          sessionId: string;
          expiresAt: string;
          staff: LiveStaffProfile;
        }
    >("/auth/login/password", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    }),
  loginStep2Totp: (code: string) =>
    opsJson<{ sessionId: string; expiresAt: string; staff: LiveStaffProfile }>("/auth/login/totp", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  startTotpSetup: () =>
    opsJson<{
      secret: string;
      manualKey: string;
      otpauthUri: string;
      issuer: string;
      account: string;
      backupCodes: string[];
      expiresInSeconds: number;
    }>("/auth/totp/setup/start", {
      method: "POST",
    }),
  verifyTotpSetup: (totpCode: string, acknowledgedBackupCodes = true) =>
    opsJson<{
      totpEnabled: boolean;
      totpEnrolled: boolean;
      totpReminderRequired: boolean;
      status: string;
      staff: LiveStaffProfile;
    }>("/auth/totp/setup/verify", {
      method: "POST",
      body: JSON.stringify({ totpCode, acknowledgedBackupCodes }),
    }),
  verifyEmail: (token: string, password: string) =>
    opsJson<{
      emailVerified: boolean;
      totpSetupRequired: boolean;
      sessionId: string;
      staff: LiveStaffProfile;
    }>("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    }),
  provisionTotp: () =>
    opsJson<{ secret: string; otpauthUri: string; backupCodes: string[] }>("/auth/totp/provision", {
      method: "POST",
    }),
  setupTotp: (totpCode: string) =>
    opsJson<{ totpEnabled: boolean; status: string; staff: LiveStaffProfile }>("/auth/totp/setup", {
      method: "POST",
      body: JSON.stringify({ totpCode }),
    }),
  heartbeat: (status: "online" | "idle" = "online") =>
    opsJson<{ status: string; presenceStatus: string }>("/auth/heartbeat", {
      method: "POST",
      body: JSON.stringify({ status }),
    }),
  logout: () => opsJson<{ loggedOut: boolean }>("/auth/logout", { method: "POST" }),
  getOnlineStaff: (onlineOnly = true) =>
    opsJson<{ staff: Array<LiveStaffProfile & { displayName?: string; activeChatsCount?: number }> }>(
      `/staff/online${toQueryString({ onlineOnly: onlineOnly ? "true" : "false" })}`
    ),

  // Dashboard Overview
  getDashboard: (
    params:
      | {
          bucket?: string;
          range?: "7d" | "8d" | "14d" | "30d";
          dateFrom?: string;
          dateTo?: string;
          status?: string;
          q?: string;
          orderDateFrom?: string;
          orderDateTo?: string;
          page?: number;
          pageSize?: number;
        }
      | string = "active_all"
  ) => {
    const q = typeof params === "string" ? { bucket: params } : params;
    return opsJson<{
      bucket: string;
      range?: string;
      asOfDateWib?: string;
      bucketCounts: Record<string, number>;
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      summary?: {
        todaysOrdersCount: number;
        todayNetRevenueIdr: number;
        yesterdayNetRevenueIdr: number;
        revenueDeltaPercent: number | null;
        unprocessedOrdersCount: number;
        activeReturnsCount: number;
        lowStockVariantsCount: number;
        lowStockProductsCount?: number;
        unreadChatsCount: number;
        activeStaffCount: number;
      };
      revenueSeries?: Array<{ date: string; label: string; netRevenueIdr: number }>;
      topProducts?: Array<{
        productId: string;
        name: string;
        brand: string;
        image: string;
        units: number;
        revenueIdr: number;
      }>;
      genderBreakdown?: Array<{ gender: string; label: string; units: number; netIdr: number }>;
      todaysOrdersCount?: number;
      unreadChatsCount?: number;
      lowStockAlerts: Array<{
        variantId: string;
        productId: string;
        skuBaseCode: string;
        productName: string;
        brand: string;
        colorway: string;
        sizeEu: number;
        stockAvailable: number;
        lowStockThreshold: number;
      }>;
      orders?: Array<Record<string, unknown>>;
      recentOrders?: Array<Record<string, unknown>>;
    }>(`/dashboard/overview${toQueryString(q)}`);
  },

  // Orders (FR-10 + v1.8.0 FR-180-05)
  listOrders: (params?: {
    bucket?: string;
    tab?: "all" | "storefront" | "ticket_review";
    ticketFlag?: "all" | "storefront_only" | "ticket_return" | "ticket_size_exchange";
    status?: string;
    paymentChannel?: string;
    courier?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: "newest" | "oldest";
    q?: string;
    page?: number;
    pageSize?: number;
  }) =>
    opsJson<{
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
      awaitingPackingCount?: number;
      tabCounts?: {
        storefront: number;
        ticketReview: number;
      };
      kpis?: {
        totalOrders: number;
        awaitingPacking: number;
        shipping: number;
        delivered: number;
        pendingPayment: number;
        cancelled: number;
      };
      orders: Array<Record<string, unknown>>;
    }>(`/orders${toQueryString(params ?? {})}`),
  getOrderDetail: (orderToken: string, revealContact = true) =>
    opsJson<{ order: Record<string, unknown> }>(
      `/orders/${encodeURIComponent(orderToken)}${toQueryString({ revealContact: revealContact ? "true" : "false" })}`
    ),
  transitionOrderStatus: (
    orderToken: string,
    payload: {
      targetStatus: OrderStatus;
      trackingNumber?: string;
      cancelReason?: string;
      typedConfirmationToken: string;
    }
  ) =>
    opsJson<{ order: Record<string, unknown> }>(`/orders/${encodeURIComponent(orderToken)}/status`, {
      method: "PATCH",
      typedConfirmationToken: payload.typedConfirmationToken,
      body: JSON.stringify(payload),
    }),
  getShippingLabel: (orderToken: string) =>
    opsJson<Record<string, unknown>>(`/orders/${encodeURIComponent(orderToken)}/label`),

  // Products & Bulk CSV (FR-19, FR-23)
  listProducts: (params?: {
    q?: string;
    origin?: string;
    gender?: string;
    stockStatus?: string;
    datePreset?: "all" | "7d" | "30d" | "custom";
    dateFrom?: string;
    dateTo?: string;
    sort?: "default" | "recently_added";
  }) =>
    opsJson<{ products: Array<Record<string, unknown>> }>(`/products${toQueryString(params ?? {})}`),
  exportCatalogCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/products/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Catalog export failed (${res.status})`, res.status);
    return res.text();
  },
  createProduct: (payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ product: Record<string, unknown> }>("/products", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  updateProduct: (productId: string, payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ product: Record<string, unknown> }>(`/products/${encodeURIComponent(productId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  deactivateProductColorway: (productId: string, colorway: string) =>
    opsJson<{
      colorway: string;
      deactivatedCount: number;
      product: Record<string, unknown>;
    }>(`/products/${encodeURIComponent(productId)}/variants/deactivate-colorway`, {
      method: "PATCH",
      body: JSON.stringify({ colorway }),
    }),
  archiveProduct: (productId: string, typedConfirmationToken: string, restore = false) =>
    opsJson<{ product: Record<string, unknown> }>(`/products/${encodeURIComponent(productId)}`, {
      method: "DELETE",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken, restore }),
    }),
  bulkCsvDryRun: (csvText: string) =>
    opsJson<Record<string, unknown>>("/products/bulk-csv/dry-run", {
      method: "POST",
      body: JSON.stringify({ csvText }),
    }),
  bulkCsvCommit: (csvText: string, typedConfirmationToken: string) =>
    opsJson<Record<string, unknown>>("/products/bulk-csv/commit", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ csvText, typedConfirmationToken }),
    }),

  // Couriers, Coupons, Returns, Flash Sales (FR-08, FR-11, FR-13, FR-22)
  listCouriers: () => opsJson<{ couriers: Array<Record<string, unknown>> }>("/couriers"),
  createCourier: (payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>("/couriers", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  updateCourier: (courierId: string, payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>(`/couriers/${encodeURIComponent(courierId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  applyCourier: (courierId: string, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>(`/couriers/${encodeURIComponent(courierId)}/apply`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  pauseCourier: (courierId: string, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>(`/couriers/${encodeURIComponent(courierId)}/pause`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  deleteCourier: (courierId: string, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>(`/couriers/${encodeURIComponent(courierId)}`, {
      method: "DELETE",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  restoreCourier: (courierId: string, typedConfirmationToken: string) =>
    opsJson<{ courier: Record<string, unknown> }>(`/couriers/${encodeURIComponent(courierId)}/restore`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  listCourierApiConfigs: () =>
    opsJson<{ configs: Array<Record<string, unknown>> }>("/couriers/api-configs"),
  getCourierApiConfig: (courierId: string) =>
    opsJson<{ config: Record<string, unknown> }>(
      `/couriers/${encodeURIComponent(courierId)}/api-config`
    ),
  saveCourierApiConfig: (courierId: string, payload: Record<string, unknown>) =>
    opsJson<{ config: Record<string, unknown> }>(
      `/couriers/${encodeURIComponent(courierId)}/api-config`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),
  testCourierApiConnection: (courierId: string) =>
    opsJson<{
      ok: boolean;
      status: string;
      latencyMs: number;
      message: string;
      provider: string | null;
      checkedAt: string;
    }>(`/couriers/${encodeURIComponent(courierId)}/api-config/test`, {
      method: "POST",
    }),
  bulkUpdateCourierRates: (
    updates: Array<{ tierId: string; baseRateIdr: number }>,
    typedConfirmationToken: string
  ) =>
    opsJson<{ updatedCount: number; updatedTierIds: string[] }>("/couriers/bulk-rates", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ updates, typedConfirmationToken }),
    }),
  getDefaultShoeBox: () =>
    opsJson<{
      defaultShoeBox: {
        lengthCm: number;
        widthCm: number;
        heightCm: number;
        weightGrams: number;
      };
      updatedAt: string | null;
    }>("/couriers/default-box"),
  getShippingRules: () =>
    opsJson<{
      settings: {
        defaultRegion: "nationwide" | "java_bali" | "jabodetabek";
        autoAwbEnabled: boolean;
        freeShippingThresholdIdr: number;
        insuranceRequiredAboveIdr: number;
      };
      updatedAt: string | null;
    }>("/couriers/settings"),
  updateShippingRules: (
    settings: {
      defaultRegion: "nationwide" | "java_bali" | "jabodetabek";
      autoAwbEnabled: boolean;
      freeShippingThresholdIdr: number;
      insuranceRequiredAboveIdr: number;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ settings: Record<string, unknown>; updatedAt: string }>("/couriers/settings", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...settings, typedConfirmationToken }),
    }),
  listCoupons: () => opsJson<{ coupons: Array<Record<string, unknown>> }>("/coupons"),
  exportCouponsCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/coupons/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Coupons export failed (${res.status})`, res.status);
    return res.text();
  },
  exportCouponsReportBinary: async (format: "csv" | "html" | "pdf") => {
    const res = await fetch(`${getOpsApiBase()}/coupons/report?format=${format}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Coupons report failed (${res.status})`, res.status);
    const blob = await res.blob();
    const cd = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(cd);
    return { blob, filename: match?.[1] ?? `aus-coupons-report.${format}` };
  },
  createCoupon: (payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ coupon: Record<string, unknown> }>("/coupons", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  updateCoupon: (couponId: string, payload: Record<string, unknown>, typedConfirmationToken: string) =>
    opsJson<{ coupon: Record<string, unknown> }>(`/coupons/${encodeURIComponent(couponId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  deactivateCoupon: (couponId: string, typedConfirmationToken: string) =>
    opsJson<{ coupon: Record<string, unknown> }>(`/coupons/${encodeURIComponent(couponId)}`, {
      method: "DELETE",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  getCouponSettings: () =>
    opsJson<{
      settings: {
        allowStacking: false;
        defaultPerUserLimit: number;
        expiringSoonDays: number;
        defaultMinOrderIdr: number;
      };
      updatedAt: string | null;
    }>("/coupons/settings"),
  updateCouponSettings: (
    settings: {
      allowStacking: false;
      defaultPerUserLimit: number;
      expiringSoonDays: number;
      defaultMinOrderIdr: number;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ settings: Record<string, unknown>; updatedAt: string }>("/coupons/settings", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...settings, typedConfirmationToken }),
    }),
  listReturns: (params?: {
    status?: string;
    type?: string;
    q?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: "newest" | "oldest";
    page?: number;
    pageSize?: number;
  }) =>
    opsJson<{
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
      kpis?: {
        total: number;
        pendingReview: number;
        reviewing: number;
        doneReview: number;
        packing: number;
        shipping: number;
        refunded: number;
        delivered: number;
        rejected: number;
      };
      returns: Array<Record<string, unknown>>;
    }>(`/returns${toQueryString(params ?? {})}`),
  getReturnDetail: (returnCodeOrId: string) =>
    opsJson<{
      returnRequest: {
        id: string;
        returnCode: string;
        requestCode: string;
        listedInReturnsQueue?: boolean;
        sourceTicketId: string | null;
        sourceTicketCode: string | null;
        sourceTicketSubject: string | null;
        sourceTicketCategory: string | null;
        sourceTicketMessage: string | null;
        sourceTicketStatus?: string | null;
        sourceTicketPriority?: string | null;
        sourceTicketPriorityLocked?: boolean;
        sourceTicketAssigneeName?: string | null;
        orderId: string;
        orderToken: string;
        orderLookupCode: string;
        orderStatus: string;
        orderTotalIdr: number;
        courierName: string;
        orderAwb: string | null;
        customerName: string;
        customerEmailMasked: string;
        shippingProvince: string;
        productName: string;
        productImage: string | null;
        colorway: string;
        sizeEu: number | null;
        requestedSizeEu: number | null;
        requestType: "refund" | "size_exchange";
        requestedVariantId: string | null;
        reason: string;
        reviewNotes: string;
        evidenceChecklist: Record<string, boolean>;
        reviewStartedAt?: string | null;
        reviewStartedByStaffId?: string | null;
        reviewStartedByName?: string | null;
        evidenceVerdict?: "valid" | "invalid" | null;
        evidenceVerdictNotes?: string | null;
        evidenceVerifiedAt?: string | null;
        evidenceVerifiedByStaffId?: string | null;
        evidenceVerifiedByName?: string | null;
        evidenceVerifiedByRole?: string | null;
        claimedEvidenceAttachmentIds?: string[];
        status: string;
        rawStatus: string;
        customerReturnAwb: string | null;
        replacementAwb: string | null;
        restockedOriginal: boolean;
        evidenceAttachments: Array<{ id: string; name: string; url: string }>;
        historyTimeline?: Array<{
          id: string;
          source: "ticket" | "return";
          eventType: string;
          fromStatus: string | null;
          toStatus: string | null;
          actorName: string;
          actorRole: string;
          note: string | null;
          at: string;
          atWib: string;
        }>;
        timeline: Array<{ eventType: string; actor: string; after: Record<string, unknown> | null; at: string; atWib: string }>;
        createdAt: string;
        createdAtWib: string;
      };
    }>(`/returns/${encodeURIComponent(returnCodeOrId)}`),
  updateReturnDetail: (
    returnCodeOrId: string,
    payload: {
      status?: string;
      reviewNotes?: string | null;
      evidenceChecklist?: Record<string, boolean>;
      replacementAwb?: string;
      customerReturnAwb?: string;
      restockOriginal?: boolean;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ returnRequest: Record<string, unknown> }>(`/returns/${encodeURIComponent(returnCodeOrId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  startReturnReview: (returnCodeOrId: string, typedConfirmationToken: string) =>
    opsJson<{
      returnRequest: {
        id: string;
        returnCode: string;
        status: string;
        reviewStartedAt: string | null;
        reviewStartedByStaffId: string | null;
        reviewStartedByName: string | null;
      };
    }>(`/returns/${encodeURIComponent(returnCodeOrId)}/start-review`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  verifyReturnEvidence: (
    returnCodeOrId: string,
    payload: {
      checklist: Record<string, boolean>;
      verdict: "valid" | "invalid";
      notes?: string;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{
      returnRequest: {
        id: string;
        returnCode: string;
        status?: string;
        listedInReturnsQueue?: boolean;
        evidenceVerdict: "valid" | "invalid" | null;
        evidenceVerdictNotes: string | null;
        evidenceVerifiedAt: string | null;
        evidenceVerifiedByStaffId?: string | null;
        evidenceVerifiedByName?: string | null;
        evidenceVerifiedByRole?: string | null;
        evidenceChecklist: Record<string, boolean>;
      };
      reopenedTicket: {
        ticketCode: string;
        status: string;
        priority: string;
        priorityLocked: boolean;
      } | null;
    }>(`/returns/${encodeURIComponent(returnCodeOrId)}/verify-evidence`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  getReturnPolicy: () =>
    opsJson<{
      policy: {
        windowDays: number;
        eligibleConditions: string[];
        allowSizeExchange: boolean;
        allowRefund: boolean;
        restockingFeeIdr: number;
      };
      updatedAt: string | null;
    }>("/returns/policy"),
  updateReturnPolicy: (
    policy: {
      windowDays: number;
      eligibleConditions: string[];
      allowSizeExchange: boolean;
      allowRefund: boolean;
      restockingFeeIdr: number;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ policy: Record<string, unknown>; updatedAt: string }>("/returns/policy", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...policy, typedConfirmationToken }),
    }),
  exportReturnsCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/returns/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Returns export failed (${res.status})`, res.status);
    return res.text();
  },
  createReturn: (
    payload: {
      orderLookupCode: string;
      orderItemId?: string;
      requestType: "refund" | "size_exchange";
      requestedVariantId?: string;
      reason: string;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ returnRequest: Record<string, unknown> }>("/returns", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  decideReturn: (returnId: string, status: string, typedConfirmationToken: string, note?: string) =>
    opsJson<{ returnRequest: Record<string, unknown> }>(`/returns/${encodeURIComponent(returnId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ status, note, typedConfirmationToken }),
    }),
  listFlashSales: () =>
    opsJson<{
      flashSales: Array<Record<string, unknown>>;
      kpis?: {
        liveNow: number;
        maxConcurrentSlots: number;
        scheduled: number;
        paused: number;
        ended: number;
        drafts: number;
        promoOrders: number;
        promoRevenueIdr: number;
      };
      promoRules?: {
        maxDiscountPercent: number;
        maxConcurrentActive: number;
        requireBannerPreview: boolean;
        allowCouponOverlap: boolean;
      };
    }>("/flash-sales"),
  getFlashSale: (slugOrId: string) =>
    opsJson<{
      flashSale: Record<string, unknown>;
      promoRules: {
        maxDiscountPercent: number;
        maxConcurrentActive: number;
        requireBannerPreview: boolean;
        allowCouponOverlap: boolean;
      };
    }>(`/flash-sales/${encodeURIComponent(slugOrId)}`),
  uploadFlashSaleBanner: (payload: { filename?: string; mimeType?: string; dataBase64: string }) =>
    opsJson<{
      url: string;
      publicUrl: string;
      filename: string;
      width: number;
      height: number;
      sizeBytes: number;
    }>("/flash-sales/banner", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  uploadProductImage: (payload: { filename?: string; mimeType?: string; dataBase64: string }) =>
    opsJson<{
      url: string;
      publicUrl: string;
      filename: string;
      width: number;
      height: number;
      sizeBytes: number;
    }>("/products/image", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listCatalogAttributes: (kind?: string) =>
    opsJson<{
      attributes: Array<{
        id: string;
        kind: "brand" | "brand_origin" | "fit" | "category" | "low_stock_threshold";
        code: string;
        label: string;
        numericValue: number | null;
        isActive: boolean;
      }>;
    }>(`/catalog-attributes${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),
  createCatalogAttribute: (payload: {
    kind: "brand" | "brand_origin" | "fit" | "category" | "low_stock_threshold";
    code?: string;
    label: string;
    numericValue?: number | null;
    isActive?: boolean;
  }) =>
    opsJson<{
      attribute: {
        id: string;
        kind: "brand" | "brand_origin" | "fit" | "category" | "low_stock_threshold";
        code: string;
        label: string;
        numericValue: number | null;
        isActive: boolean;
      };
    }>("/catalog-attributes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCatalogAttribute: (
    id: string,
    payload: { label?: string; numericValue?: number | null; isActive?: boolean }
  ) =>
    opsJson<{
      attribute: {
        id: string;
        kind: "brand" | "brand_origin" | "fit" | "category" | "low_stock_threshold";
        code: string;
        label: string;
        numericValue: number | null;
        isActive: boolean;
      };
    }>(`/catalog-attributes/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deactivateCatalogAttribute: (id: string) =>
    opsJson<{ deactivated: boolean; id: string }>(`/catalog-attributes/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  saveFlashSale: (payload: Record<string, unknown>, typedConfirmationToken: string, id?: string) =>
    opsJson<{ flashSale: Record<string, unknown> }>(
      id ? `/flash-sales/${encodeURIComponent(id)}` : "/flash-sales",
      {
        method: id ? "PATCH" : "POST",
        typedConfirmationToken,
        body: JSON.stringify({ ...payload, typedConfirmationToken }),
      }
    ),
  cancelFlashSale: (id: string, typedConfirmationToken: string) =>
    opsJson<{ flashSale: Record<string, unknown> }>(`/flash-sales/${encodeURIComponent(id)}`, {
      method: "DELETE",
      typedConfirmationToken,
      body: JSON.stringify({ typedConfirmationToken }),
    }),
  getPromoRules: () =>
    opsJson<{
      settings: {
        maxDiscountPercent: number;
        maxConcurrentActive: number;
        requireBannerPreview: boolean;
        allowCouponOverlap: boolean;
      };
      updatedAt: string | null;
    }>("/flash-sales/settings"),
  updatePromoRules: (
    settings: {
      maxDiscountPercent: number;
      maxConcurrentActive: number;
      requireBannerPreview: boolean;
      allowCouponOverlap: boolean;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ settings: Record<string, unknown>; updatedAt: string }>("/flash-sales/settings", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...settings, typedConfirmationToken }),
    }),

  // Analytics & Reports (FR-17, FR-18 — Manager/Dev only)
  getAnalyticsOverview: (
    startDate: string,
    endDate: string,
    filters?: {
      gender?: string;
      origin?: string;
      brand?: string;
      province?: string;
      paymentChannel?: string;
    }
  ) =>
    opsJson<LiveAnalyticsOverview>(
      `/analytics/overview${toQueryString({ startDate, endDate, ...(filters ?? {}) })}`
    ),
  getAnalyticsConfig: () =>
    opsJson<{
      config: {
        defaultWindowDays: number;
        currencyUnit: "juta_idr" | "full_idr";
        showComparisonDelta: boolean;
        conversionTargetPercent: number;
      };
      updatedAt: string | null;
    }>("/analytics/config"),
  updateAnalyticsConfig: (
    config: {
      defaultWindowDays: number;
      currencyUnit: "juta_idr" | "full_idr";
      showComparisonDelta: boolean;
      conversionTargetPercent: number;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ config: Record<string, unknown>; updatedAt: string }>("/analytics/config", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...config, typedConfirmationToken }),
    }),
  exportAnalyticsBinary: async (
    params: {
      startDate: string;
      endDate: string;
      gender?: string;
      origin?: string;
      province?: string;
      paymentChannel?: string;
    },
    format: "csv" | "pdf" | "html" = "csv"
  ) => {
    const res = await fetch(`${getOpsApiBase()}/analytics/export${toQueryString({ ...params, format })}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Analytics export failed (${res.status})`, res.status);
    const blob = await res.blob();
    const contentDisposition = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(contentDisposition);
    const filename = match?.[1] ?? `aus-analytics-${params.startDate}-to-${params.endDate}.${format}`;
    return { blob, filename, contentType: res.headers.get("content-type") ?? "" };
  },
  getReportConfig: () =>
    opsJson<{
      config: {
        defaultWindowDays: number;
        includeZeroValueOrders: boolean;
        reconciliationMode: "wib_calendar" | "utc_calendar";
        defaultExportFormat: "csv" | "pdf";
      };
      updatedAt: string | null;
    }>("/reports/config"),
  updateReportConfig: (
    config: {
      defaultWindowDays: number;
      includeZeroValueOrders: boolean;
      reconciliationMode: "wib_calendar" | "utc_calendar";
      defaultExportFormat: "csv" | "pdf";
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ config: Record<string, unknown>; updatedAt: string }>("/reports/config", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...config, typedConfirmationToken }),
    }),
  getReportPreview: (
    startDate: string,
    endDate: string,
    filters?: {
      payment?: string;
      courier?: string;
      status?: string;
      promoType?: "all" | "coupon" | "flash_sale" | "standard";
      sort?: "newest" | "oldest";
      q?: string;
    }
  ) =>
    opsJson<{
      dateRange: { startDate: string; endDate: string; startDateWib: string; endDateWib: string };
      activeFeeConfig: {
        taxEnabled: boolean;
        taxRatePercent: number;
        taxMode: string;
        serviceChargeEnabled: boolean;
        serviceChargeType: string;
        serviceChargeValue: number;
        serviceChargeLabel: string;
        serviceChargeTaxable: boolean;
      } | null;
      summary: {
        orderCount: number;
        merchandiseSubtotalIdr: number;
        discountAmountIdr: number;
        netMerchandiseIdr: number;
        shippingFeeIdr: number;
        serviceChargeAmountIdr: number;
        taxAmountIdr: number;
        totalPaymentIdr: number;
      };
      dailySeries: Array<{
        date: string;
        labelWib: string;
        grossIdr: number;
        netIdr: number;
        orderCount: number;
      }>;
      categoryBreakdown: Array<{
        category: string;
        revenueIdr: number;
        unitsSold: number;
        sharePercent: number;
      }>;
      orders: Array<{
        id: string;
        orderToken: string;
        lookupCode: string;
        status: string;
        paymentChannel: string;
        paymentStatus: string;
        courierName: string;
        shippingProvince: string;
        couponCode?: string | null;
        isFlashSale?: boolean;
        merchandiseSubtotalIdr: number;
        discountAmountIdr: number;
        netMerchandiseIdr: number;
        serviceChargeAmountIdr: number;
        taxAmountIdr: number;
        totalPaymentIdr: number;
        createdAt: string;
        createdAtWib: string;
      }>;
    }>(`/reports/preview${toQueryString({ startDate, endDate, ...(filters ?? {}) })}`),
  exportReportBinary: async (
    startDate: string,
    endDate: string,
    format: "csv" | "pdf" | "html",
    filters?: {
      paymentChannel?: string;
      courier?: string;
      orderStatus?: string;
      promoType?: "all" | "coupon" | "flash_sale" | "standard";
      sort?: "newest" | "oldest";
      q?: string;
    }
  ) => {
    const res = await fetch(`${getOpsApiBase()}/reports/export`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startDate, endDate, format, ...(filters ?? {}) }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      throw new OpsApiError(
        errBody?.message ?? `Export failed (${res.status})`,
        res.status,
        errBody?.error
      );
    }
    const blob = await res.blob();
    const contentDisposition = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(contentDisposition);
    const filename = match?.[1] ?? `aus-sales-report-${startDate}-to-${endDate}.${format}`;
    return { blob, filename, contentType: res.headers.get("content-type") ?? "" };
  },

  // Staff Lifecycle, Audits, Fees & PII Break-Glass (FR-20, FR-24)
  listStaff: (devMode = false) =>
    opsJson<{
      staff: LiveStaffProfile[];
      summary?: {
        total: number;
        pendingOnboarding: number;
        totpEnabled: number;
        online: number;
        offline: number;
        managers: number;
        developers: number;
        basicAdmins: number;
        accountModifications: number;
      };
    }>(devMode ? "/dev/admins" : "/staff"),
  requestStaffVerificationCode: (payload: { email: string; fullName?: string }) =>
    opsJson<{ sent: boolean; email: string; expiresInMinutes: number }>("/staff/verification-code", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  requestPasswordChangeCode: () =>
    opsJson<{ sent: boolean; expiresInMinutes: number }>("/account/password-code", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  changeOwnPassword: (payload: {
    currentPassword: string;
    verificationCode: string;
    newPassword: string;
  }) =>
    opsJson<{ changed: boolean }>("/account/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createStaff: (
    payload: {
      fullName: string;
      username?: string;
      email: string;
      role?: StaffRole;
      password?: string;
      verificationCode?: string;
      typedConfirmationToken: string;
    },
    devMode = false
  ) =>
    opsJson<{ staff: LiveStaffProfile }>(devMode ? "/dev/admins" : "/staff", {
      method: "POST",
      typedConfirmationToken: payload.typedConfirmationToken,
      body: JSON.stringify(payload),
    }),
  mutateStaff: (
    staffId: string,
    payload: Record<string, unknown>,
    typedConfirmationToken: string,
    devMode = false
  ) =>
    opsJson<{ staff: LiveStaffProfile }>(
      `${devMode ? "/dev/admins" : "/staff"}/${encodeURIComponent(staffId)}`,
      {
        method: "PATCH",
        typedConfirmationToken,
        body: JSON.stringify({ ...payload, typedConfirmationToken }),
      }
    ),
  resendStaffInvite: (staffId: string, typedConfirmationToken: string, devMode = false) =>
    opsJson<{ resent: boolean; email: string }>(
      `${devMode ? "/dev/admins" : "/staff"}/${encodeURIComponent(staffId)}/resend-invite`,
      {
        method: "POST",
        typedConfirmationToken,
        body: JSON.stringify({ typedConfirmationToken }),
      }
    ),
  getStaffAccessRules: () =>
    opsJson<{
      rules: {
        requireTotpForNewStaff: boolean;
        inviteExpiryHours: number;
        idleTimeoutMinutes: number;
        allowManagerSuspendOrdinary: boolean;
        allowManagerResetTotp: boolean;
      };
      updatedAt: string | null;
    }>("/staff/access-rules"),
  updateStaffAccessRules: (
    rules: {
      requireTotpForNewStaff: boolean;
      inviteExpiryHours: number;
      idleTimeoutMinutes: number;
      allowManagerSuspendOrdinary: boolean;
      allowManagerResetTotp: boolean;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ rules: Record<string, unknown>; updatedAt: string }>("/staff/access-rules", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...rules, typedConfirmationToken }),
    }),
  getStaffAudit: (params?: { category?: string; q?: string; page?: number; limit?: number }) =>
    opsJson<{ total: number; page: number; limit: number; entries: LiveAuditEntry[] }>(
      `/staff/audit${toQueryString(params ?? {})}`
    ),
  exportStaffAuditCsv: async (devMode = false) => {
    const res = await fetch(`${getOpsApiBase()}${devMode ? "/dev/admins/audit/export" : "/staff/audit/export"}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Audit export failed (${res.status})`, res.status);
    return res.text();
  },
  exportStaffAuditBinary: async (format: "csv" | "html" | "pdf", devMode = false) => {
    const path = `${devMode ? "/dev/admins/audit/export" : "/staff/audit/export"}?format=${format}`;
    const res = await fetch(`${getOpsApiBase()}${path}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Audit export failed (${res.status})`, res.status);
    const blob = await res.blob();
    const cd = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(cd);
    return {
      blob,
      filename: match?.[1] ?? `${devMode ? "aus-admin-audit" : "aus-staff-audit"}.${format}`,
    };
  },
  exportScopedAuditBinary: async (
    scope:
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
      | "full",
    format: "csv" | "html" | "pdf",
    params?: {
      q?: string;
      eventType?: string;
      actorRole?: string;
      auditScope?: string;
      startDate?: string;
      endDate?: string;
    }
  ) => {
    const qs = toQueryString({ format, ...(params ?? {}) });
    const res = await fetch(`${getOpsApiBase()}/audit/${scope}/export${qs}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Audit export failed (${res.status})`, res.status);
    const blob = await res.blob();
    const cd = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(cd);
    return {
      blob,
      filename: match?.[1] ?? `aus-${scope}-audit.${format}`,
    };
  },
  getAuditActionDetail: (
    scope:
      | "order"
      | "product"
      | "flash_sale"
      | "coupon"
      | "support_ticket"
      | "return"
      | "courier"
      | "chat"
      | "full"
      | "staff_history"
      | "admins_history"
      | "pii_vault"
      | "tax_fee",
    eventId: string
  ) =>
    opsJson<{ event: LiveAuditActionDetail }>(
      `/audit/${encodeURIComponent(scope)}/${encodeURIComponent(eventId)}`
    ),
  getPlatformSettings: () =>
    opsJson<{ settings: Array<{ key: string; value: Record<string, unknown>; updatedAt: string }> }>("/settings"),
  updatePlatformSetting: (
    key: string,
    value: Record<string, unknown>,
    typedConfirmationToken: string
  ) =>
    opsJson<{ key: string; value: Record<string, unknown>; updatedAt: string }>(
      `/settings/${encodeURIComponent(key)}`,
      {
        method: "PATCH",
        typedConfirmationToken,
        body: JSON.stringify({ ...value, typedConfirmationToken }),
      }
    ),
  getAdminAccessPolicies: () =>
    opsJson<{
      policies: {
        developerIdleTimeoutMinutes: number;
        requireTypedConfirmForRoleChange: boolean;
        blockSelfSuspension: boolean;
        blockSelfRoleStrip: boolean;
        sessionRevokeOnTotpReset: boolean;
      };
      updatedAt: string | null;
    }>("/dev/admins/access-policies"),
  updateAdminAccessPolicies: (
    policies: {
      developerIdleTimeoutMinutes: number;
      requireTypedConfirmForRoleChange: boolean;
      blockSelfSuspension: boolean;
      blockSelfRoleStrip: boolean;
      sessionRevokeOnTotpReset: boolean;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ policies: Record<string, unknown>; updatedAt: string }>("/dev/admins/access-policies", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...policies, typedConfirmationToken }),
    }),
  getAdminAudit: (params?: { category?: string; q?: string; page?: number; limit?: number }) =>
    opsJson<{ total: number; page: number; limit: number; entries: LiveAuditEntry[] }>(
      `/dev/admins/audit${toQueryString(params ?? {})}`
    ),
  getAuditLogs: (
    scope:
      | "orders"
      | "products"
      | "flash_sales"
      | "coupons"
      | "tickets"
      | "returns"
      | "couriers"
      | "chats"
      | "all",
    params?: {
      q?: string;
      eventType?: string;
      actorRole?: string;
      auditScope?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    }
  ) =>
    opsJson<{
      logs: LiveAuditEntry[];
      entries?: LiveAuditEntry[];
      total?: number;
      page?: number;
      totalPages?: number;
      limit?: number;
    }>(`${scope === "all" ? "/dev/audit" : `/audit/${scope}`}${toQueryString(params ?? {})}`),
  getFeeConfig: () =>
    opsJson<{
      feeConfig: {
        taxEnabled: boolean;
        taxRatePercent: number;
        taxMode: "exclusive" | "inclusive";
        serviceChargeEnabled: boolean;
        serviceChargeType: "flat_idr" | "percentage";
        serviceChargeValue: number;
        serviceChargeLabel: string;
        serviceChargeTaxable: boolean;
        updatedAt?: string;
        updatedAtWib?: string;
        updatedByStaffId?: string | null;
      };
    }>("/dev/fees"),
  getFeeRules: () =>
    opsJson<{
      rules: {
        statutoryPpnPercent: number;
        referenceLaw: string;
        exclusiveFormula: string;
        inclusiveFormula: string;
        appliesTo: string;
      };
      updatedAt: string | null;
    }>("/dev/fees/rules"),
  getFeeHistory: (params?: { category?: string; q?: string; page?: number; limit?: number }) =>
    opsJson<{
      total: number;
      page: number;
      limit: number;
      entries: Array<{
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
        bucket: string;
      }>;
    }>(`/dev/fees/history${toQueryString(params ?? {})}`),
  exportFeeAuditCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/dev/fees/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Fee audit export failed (${res.status})`, res.status);
    return res.text();
  },
  updateFeeConfig: (
    payload: {
      taxEnabled: boolean;
      taxRatePercent: number;
      taxMode: "exclusive" | "inclusive";
      serviceChargeEnabled: boolean;
      serviceChargeType: "flat_idr" | "percentage";
      serviceChargeValue: number;
      serviceChargeLabel: string;
      serviceChargeTaxable: boolean;
      changeReason: string;
      typedConfirmationToken: "CONFIRM-FEES";
    }
  ) =>
    opsJson<{ feeConfig: Record<string, unknown> }>("/dev/fees", {
      method: "PATCH",
      typedConfirmationToken: payload.typedConfirmationToken,
      body: JSON.stringify(payload),
    }),
  listCustomersVault: (params?: {
    q?: string;
    status?: string;
    verification?: string;
    province?: string;
    orderActivity?: string;
    targetCustomerId?: string;
  }) =>
    opsJson<{
      readOnly: boolean;
      breakGlassActive: boolean;
      activeGrant: LivePiiGrant | null;
      scopedGrantId: string | null;
      availableProvinces?: string[];
      customers: Array<{
        id: string;
        fullName: string;
        email: string;
        phone: string | null;
        emailMasked: string;
        phoneMasked: string;
        masked: boolean;
        emailVerified?: boolean;
        phoneVerified?: boolean;
        termsVersion: string;
        termsAcceptedAtWib: string;
        lastActiveAt: string;
        isDormant30Days: boolean;
        status: string;
        orderCount?: number;
        provinces?: string[];
      }>;
    }>(`/dev/customers${toQueryString(params ?? {})}`),
  grantSelfPiiBreakGlass: (payload: {
    scope: PiiAccessScope;
    durationMinutes: number;
    targetCustomerId?: string;
    reason: string;
    typedConfirmationToken: "GRANT-PII-ACCESS";
    totpCode: string;
  }) =>
    opsJson<{ grant: LivePiiGrant }>("/dev/pii/toggle", {
      method: "POST",
      typedConfirmationToken: payload.typedConfirmationToken,
      body: JSON.stringify({ ...payload, selfSession: true }),
    }),
  getVaultPolicies: () =>
    opsJson<{
      policies: {
        dormancyThresholdDays: number;
        breakGlassTtlMinutes: number;
        maxBreakGlassDurationMinutes: number;
        requireTripleConfirm: boolean;
        exportIncludesRawPii: false;
        httpMutationPolicy: "405 Method Not Allowed";
      };
      updatedAt: string | null;
    }>("/dev/pii/policies"),
  updateVaultPolicies: (
    policies: {
      dormancyThresholdDays: number;
      breakGlassTtlMinutes: number;
      maxBreakGlassDurationMinutes: number;
      requireTripleConfirm: boolean;
      exportIncludesRawPii: false;
      httpMutationPolicy: "405 Method Not Allowed";
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ policies: Record<string, unknown>; updatedAt: string }>("/dev/pii/policies", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...policies, typedConfirmationToken }),
    }),
  getPiiAudit: (params?: {
    category?: string;
    eventType?: string;
    actorRole?: string;
    outcome?: string;
    targetId?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) =>
    opsJson<{ total: number; page: number; limit: number; entries: LiveAuditEntry[] }>(
      `/dev/pii/audit${toQueryString(params ?? {})}`
    ),
  exportPiiAuditCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/dev/pii/audit/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`PII audit export failed (${res.status})`, res.status);
    return res.text();
  },
  exportPiiAuditBinary: async (format: "csv" | "html" | "pdf") => {
    const res = await fetch(`${getOpsApiBase()}/dev/pii/audit/export?format=${format}`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`PII audit export failed (${res.status})`, res.status);
    const blob = await res.blob();
    const cd = res.headers.get("content-disposition") ?? "";
    const match = /filename="?([^"]+)"?/i.exec(cd);
    return { blob, filename: match?.[1] ?? `aus-pii-vault-access-log.${format}` };
  },
  searchCustomersMasked: (params?: {
    q?: string;
    status?: "all" | "active" | "dormant" | "suspended";
    orderActivity?: "all" | "with_orders" | "no_orders";
    sort?: "name" | "newest" | "last_active" | "orders";
    limit?: number;
  }) =>
    opsJson<{
      masked: true;
      customers: Array<{
        id: string;
        fullName: string;
        emailMasked: string;
        phoneMasked: string;
        status: string;
        orderCount: number;
        isDormant30Days: boolean;
        lastActiveAt: string;
        lastActiveAtWib: string;
      }>;
    }>(`/pii/customers/search${toQueryString(params ?? {})}`),
  listBreakGlassRequests: () =>
    opsJson<{
      requests: Array<{
        id: string;
        requesterStaffId: string;
        requesterName: string;
        requesterEmail: string | null;
        scope: PiiAccessScope;
        targetCustomerId: string | null;
        targetCustomerName: string | null;
        targetCustomerEmailMasked: string | null;
        reason: string;
        durationMinutes: number;
        status: "pending" | "approved" | "denied" | "revoked" | "expired";
        reviewedByStaffId: string | null;
        reviewerName: string | null;
        reviewNote: string | null;
        expiresAt: string | null;
        expiresAtWib: string | null;
        createdAt: string;
        createdAtWib: string;
        updatedAt: string;
      }>;
    }>("/pii/requests"),
  submitBreakGlassRequest: (
    payload: { reason: string; durationMinutes: number; scope?: PiiAccessScope; targetCustomerId?: string },
    typedConfirmationToken: string
  ) =>
    opsJson<{ request: Record<string, unknown> }>("/pii/requests", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  approveBreakGlassRequest: (
    id: string,
    payload: { reviewNote?: string; scope?: PiiAccessScope; targetCustomerId?: string | null; totpCode?: string },
    typedConfirmationToken: string
  ) =>
    opsJson<{ request: Record<string, unknown> }>(`/pii/requests/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  denyBreakGlassRequest: (id: string, reviewNote: string) =>
    opsJson<{ request: Record<string, unknown> }>(`/pii/requests/${encodeURIComponent(id)}/deny`, {
      method: "POST",
      body: JSON.stringify({ reviewNote }),
    }),
  revokeBreakGlassRequest: (id: string) =>
    opsJson<{ request: Record<string, unknown> }>(`/pii/requests/${encodeURIComponent(id)}/revoke`, {
      method: "POST",
    }),
  getCustomerVaultDetail: (customerId: string) =>
    opsJson<{
      readOnly: boolean;
      customer: Record<string, unknown>;
      addresses: Array<Record<string, unknown>>;
      sessions: Array<Record<string, unknown>>;
      ordersCount: number;
    }>(`/dev/customers/${encodeURIComponent(customerId)}`),
  requestPiiAccess: (payload: {
    scope: PiiAccessScope;
    targetCustomerId?: string;
    reason: string;
    durationMinutes: number;
  }) =>
    opsJson<{ grant: LivePiiGrant }>("/pii/request", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listPiiGrants: (devMode = false) =>
    opsJson<{ grants: LivePiiGrant[] }>(devMode ? "/dev/pii/grants" : "/pii/grants"),
  grantPiiAccess: (payload: {
    grantId: string;
    scope: PiiAccessScope;
    durationMinutes: number;
    typedConfirmationToken: "GRANT-PII-ACCESS";
    totpCode: string;
  }) =>
    opsJson<{ grant: LivePiiGrant }>("/dev/pii/toggle", {
      method: "POST",
      typedConfirmationToken: payload.typedConfirmationToken,
      body: JSON.stringify(payload),
    }),
  revokePiiGrant: (grantId: string) =>
    opsJson<{ grant: LivePiiGrant }>(`/dev/pii/grants/${encodeURIComponent(grantId)}/revoke`, {
      method: "POST",
    }),

  // Notifications & Named-Admin Chat (FR-15, FR-26, v1.7.0 FR-add-03)
  getNotifications: (category?: string) =>
    opsJson<{
      unreadCount: number;
      categoryCounts?: Record<string, number>;
      grouped?: Record<string, LiveOpsNotification[]>;
      notifications: LiveOpsNotification[];
    }>(`/notifications${category ? `?category=${encodeURIComponent(category)}` : ""}`),
  markNotificationRead: (notificationId: string) =>
    opsJson<{ updated: boolean }>(`/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: "POST",
    }),
  markAllNotificationsRead: () =>
    opsJson<{ updated: boolean }>("/notifications/read-all", {
      method: "POST",
    }),
  listChats: (params?: {
    scope?: "general" | "focus";
    generalStatus?: "all" | "open" | "unanswered" | "resolved";
    tab?: string;
    q?: string;
  }) =>
    opsJson<{
      threads: LiveOpsChatThreadSummary[];
    }>(`/chats${toQueryString(params ?? {})}`),
  getChatStaffOptions: () =>
    opsJson<{ staff: Array<{ id: string; fullName: string; role: string }> }>("/chats/staff-options"),
  getChatSettings: () =>
    opsJson<{
      settings: {
        autoCloseInactiveDays: number;
        defaultAssignmentMode: "manual" | "round_robin";
        requireProductContext: boolean;
        greetingMessage: string;
      };
      updatedAt: string | null;
    }>("/chats/settings"),
  updateChatSettings: (
    settings: {
      autoCloseInactiveDays: number;
      defaultAssignmentMode: "manual" | "round_robin";
      requireProductContext: boolean;
      greetingMessage: string;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ settings: Record<string, unknown>; updatedAt: string }>("/chats/settings", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...settings, typedConfirmationToken }),
    }),
  getChatAutoReplyTemplates: () =>
    opsJson<{
      globalTemplate: LiveChatAutoReplyGlobalTemplate | null;
      productOverrides: LiveChatAutoReplyProductOverride[];
    }>("/chats/auto-reply-templates"),
  saveGlobalChatAutoReplyTemplate: (payload: { enabled: boolean; bodyTemplate: string }) =>
    opsJson<{ template: LiveChatAutoReplyGlobalTemplate }>("/chats/auto-reply-templates/global", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  createProductChatAutoReplyTemplate: (payload: {
    productId: string;
    enabled: boolean;
    bodyTemplate: string;
  }) =>
    opsJson<{ template: LiveChatAutoReplyProductOverride }>(
      "/chats/auto-reply-templates/products",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  updateProductChatAutoReplyTemplate: (
    productId: string,
    payload: { enabled: boolean; bodyTemplate: string }
  ) =>
    opsJson<{ template: LiveChatAutoReplyProductOverride }>(
      `/chats/auto-reply-templates/products/${encodeURIComponent(productId)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),
  deleteProductChatAutoReplyTemplate: (productId: string) =>
    opsJson<{ deleted: true; revertedTo: "global" }>(
      `/chats/auto-reply-templates/products/${encodeURIComponent(productId)}`,
      {
        method: "DELETE",
      }
    ),
  exportChatsCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/chats/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Chat export failed (${res.status})`, res.status);
    return res.text();
  },
  createChat: (
    payload: {
      customerId: string;
      topic: "product_inquiry" | "order_support" | "general_help";
      orderLookupCode?: string | null;
      assignedStaffId?: string | null;
      initialMessage?: string;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ thread: Record<string, unknown> }>("/chats", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  patchChat: (
    threadId: string,
    payload: {
      status?: string;
      assignToSelf?: boolean;
      focusMode?: boolean;
      assignedStaffId?: string | null;
      reassignFocusStaffId?: string | null;
    },
    typedConfirmationToken?: string
  ) =>
    opsJson<{ thread: Record<string, unknown> }>(`/chats/${encodeURIComponent(threadId)}`, {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify(payload),
    }),
  getChatThread: (threadId: string) =>
    opsJson<{ thread: LiveOpsChatThreadSummary; messages: LiveOpsChatMessage[] }>(
      `/chats/${encodeURIComponent(threadId)}`
    ),
  replyToChat: (threadId: string, body: string) =>
    opsJson<{ message: LiveOpsChatMessage }>(`/chats/${encodeURIComponent(threadId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  // Support Tickets Console (v1.4.0 Wave 3 + v1.6.0 Wave 3 priority/assignee/settings/export)
  listTickets: (params?: {
    status?: string;
    priority?: string;
    category?: string;
    assigneeStaffId?: string;
    assigneeQuery?: string;
    sort?: "oldest" | "newest";
    q?: string;
  }) =>
    opsJson<{
      avgResponseMinutes?: number | null;
      tickets: Array<{
        id: string;
        ticketCode: string;
        category: string;
        priority?: "none" | "low" | "normal" | "high" | "urgent";
        priorityLocked?: boolean;
        reopenedFromReturnId?: string | null;
        reopenedFromReturnCode?: string | null;
        assigneeStaffId?: string | null;
        assigneeName?: string | null;
        orderId: string | null;
        orderLookupCode: string | null;
        linkedReturnId?: string | null;
        linkedReturnCode?: string | null;
        linkedReturnStatus?: string | null;
        linkedReturnListed?: boolean | null;
        subject: string;
        message: string;
        status: "open" | "in_progress" | "resolved" | "closed";
        customerName: string;
        customerEmailMasked: string;
        attachmentCount: number;
        messageCount: number;
        createdAt: string;
        updatedAt: string;
        inProgressAt?: string | null;
        resolvedAt: string | null;
        closedAt?: string | null;
        ratingScore?: number | null;
        ratedAt?: string | null;
      }>;
    }>(`/tickets${toQueryString(params ?? {})}`),
  getTicketSettings: () =>
    opsJson<{
      settings: {
        defaultPriority: "low" | "normal" | "high" | "urgent";
        slaFirstResponseMinutes: number;
        slaResolutionHours: number;
        allowCustomerAttachments: boolean;
      };
      updatedAt: string | null;
    }>("/tickets/settings"),
  updateTicketSettings: (
    settings: {
      defaultPriority: "low" | "normal" | "high" | "urgent";
      slaFirstResponseMinutes: number;
      slaResolutionHours: number;
      allowCustomerAttachments: boolean;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ settings: Record<string, unknown>; updatedAt: string }>("/tickets/settings", {
      method: "PATCH",
      typedConfirmationToken,
      body: JSON.stringify({ ...settings, typedConfirmationToken }),
    }),
  exportTicketsCsv: async () => {
    const res = await fetch(`${getOpsApiBase()}/tickets/export`, {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) throw new OpsApiError(`Tickets export failed (${res.status})`, res.status);
    return res.text();
  },
  createTicket: (
    payload: {
      customerId: string;
      category: string;
      priority: "low" | "normal" | "high" | "urgent";
      assigneeStaffId?: string | null;
      orderLookupCode?: string | null;
      subject: string;
      message: string;
    },
    typedConfirmationToken: string
  ) =>
    opsJson<{ ticket: Record<string, unknown> }>("/tickets", {
      method: "POST",
      typedConfirmationToken,
      body: JSON.stringify({ ...payload, typedConfirmationToken }),
    }),
  takeTicket: (ticketCode: string, typedConfirmationToken: string) =>
    opsJson<{
      ticketCode: string;
      status: "open" | "in_progress" | "resolved" | "closed";
      assigneeStaffId: string;
      assigneeName: string;
      inProgressAt?: string | null;
      updatedAt?: string;
      historyEntries?: LiveTicketStatusHistoryItem[];
    }>(`/tickets/${encodeURIComponent(ticketCode)}/take`, {
      method: "POST",
      typedConfirmationToken,
    }),
  updateTicketPriority: (
    ticketCode: string,
    priority: "none" | "low" | "normal" | "high" | "urgent"
  ) =>
    opsJson<{
      ticketCode: string;
      priority: "none" | "low" | "normal" | "high" | "urgent";
      updatedAt: string;
    }>(`/tickets/${encodeURIComponent(ticketCode)}/priority`, {
      method: "PATCH",
      body: JSON.stringify({ priority }),
    }),
  updateTicketMeta: (
    ticketCode: string,
    payload: { priority?: "none" | "low" | "normal" | "high" | "urgent"; assigneeStaffId?: string | null }
  ) =>
    opsJson<{
      ticketCode: string;
      priority: "none" | "low" | "normal" | "high" | "urgent";
      assigneeStaffId: string | null;
      updatedAt: string;
    }>(`/tickets/${encodeURIComponent(ticketCode)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getTicketDetail: (ticketCode: string) =>
    opsJson<{
      ticket: {
        id: string;
        ticketCode: string;
        category: string;
        priority?: "none" | "low" | "normal" | "high" | "urgent";
        priorityLocked?: boolean;
        reopenedFromReturnId?: string | null;
        reopenedFromReturnCode?: string | null;
        assigneeStaffId?: string | null;
        assigneeName?: string | null;
        linkedReturnId?: string | null;
        linkedReturnCode?: string | null;
        linkedReturnStatus?: string | null;
        linkedReturnListed?: boolean | null;
        canEscalateToReturn?: boolean;
        subject: string;
        message: string;
        status: "open" | "in_progress" | "resolved" | "closed";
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
        statusHistory?: LiveTicketStatusHistoryItem[];
        createdAt: string;
        updatedAt: string;
        inProgressAt?: string | null;
        resolvedAt: string | null;
        closedAt?: string | null;
      };
    }>(`/tickets/${encodeURIComponent(ticketCode)}`),
  replyTicket: (ticketCode: string, body: string, isInternal = false) =>
    opsJson<{
      status: "open" | "in_progress" | "resolved" | "closed";
      assigneeStaffId?: string;
      historyEntries?: LiveTicketStatusHistoryItem[];
      message: {
        id: string;
        senderRole: "staff";
        senderDisplayName: string;
        body: string;
        isInternal?: boolean;
        createdAt: string;
      };
    }>(`/tickets/${encodeURIComponent(ticketCode)}/messages`, {
      method: "POST",
      body: JSON.stringify({ body, isInternal }),
    }),
  revealTicketContact: (ticketCode: string, typedConfirmationToken: string) =>
    opsJson<{ email: string; phone: string }>(`/tickets/${encodeURIComponent(ticketCode)}/reveal-contact`, {
      method: "POST",
      typedConfirmationToken,
    }),
  escalateTicketToReturn: (
    ticketCode: string,
    payload: {
      requestType: "refund" | "size_exchange";
      reason?: string;
      claimedAttachmentIds?: string[];
    }
  ) =>
    opsJson<{
      relisted?: boolean;
      ticketStatus?: "open" | "in_progress" | "resolved" | "closed";
      historyEntries?: LiveTicketStatusHistoryItem[];
      returnRequest: {
        id: string;
        returnCode: string;
        orderLookupCode: string;
        ticketCode: string;
        requestType: "refund" | "size_exchange";
        status: string;
        listedInReturnsQueue?: boolean;
      };
    }>(`/tickets/${encodeURIComponent(ticketCode)}/escalate-return`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTicketStatus: (
    ticketCode: string,
    status: "open" | "in_progress" | "resolved" | "closed"
  ) =>
    opsJson<{
      ticketCode: string;
      status: "open" | "in_progress" | "resolved" | "closed";
      autoClosed?: boolean;
      updatedAt: string;
      inProgressAt?: string | null;
      resolvedAt: string | null;
      closedAt?: string | null;
      historyEntries?: LiveTicketStatusHistoryItem[];
    }>(`/tickets/${encodeURIComponent(ticketCode)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  // v1.12.0 Wave 8: Payment Gateways & Methods Console
  getPaymentsOverview: () => opsJson<PaymentOverviewDto>("/payments/overview"),
  getPaymentWebhooks: (params?: {
    provider?: string;
    status?: string;
    signatureValid?: string;
    dateFrom?: string;
    dateTo?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = toQueryString({
      provider: params?.provider,
      status: params?.status,
      signatureValid: params?.signatureValid,
      dateFrom: params?.dateFrom,
      dateTo: params?.dateTo,
      limit: params?.limit,
      offset: params?.offset,
    });
    return opsJson<{ events: PaymentWebhookEventDto[]; total: number }>(`/payments/webhooks${qs}`);
  },
  reprocessPaymentWebhook: (id: string) =>
    opsJson<{
      ok: true;
      id: string;
      processingStatus: string;
      orderUpdated: boolean;
      retryCount: number;
    }>(`/payments/webhooks/${encodeURIComponent(id)}/reprocess`, { method: "POST" }),
  updatePaymentApiConfig: (id: string, payload: PaymentApiConfigUpdate) =>
    opsJson<{ gateway: PaymentGatewayDto }>(`/payments/gateways/${encodeURIComponent(id)}/api-config`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testPaymentGateway: (id: string) =>
    opsJson<PaymentTestResultDto>(`/payments/gateways/${encodeURIComponent(id)}/test`, {
      method: "POST",
    }),
  getPaymentSettlementRules: () =>
    opsJson<{
      settlementRule: PaymentSettlementRuleDto;
      estimate: PaymentSettlementEstimateDto;
    }>("/payments/settlement-rules"),
  updatePaymentSettlementRules: (payload: PaymentSettlementRuleUpdate) =>
    opsJson<{
      settlementRule: PaymentSettlementRuleDto;
      estimate: PaymentSettlementEstimateDto;
    }>("/payments/settlement-rules", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getPaymentImpactPreview: (kind: "gateway" | "channel" | "account", id: string) =>
    opsJson<PaymentImpactPreviewDto>(`/payments/impact/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`),
  createPaymentGateway: (payload: {
    code: string;
    displayName: string;
    providerType: "api" | "manual";
    priority: number;
    providerHost?: string | null;
    description?: string;
  }) =>
    opsJson<{ gateway: PaymentGatewayDto }>("/payments/gateways", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePaymentGateway: (
    id: string,
    payload: {
      displayName?: string;
      priority?: number;
      providerHost?: string | null;
      description?: string;
      mappings?: Array<{
        channelId: string;
        providerChannelCode?: string | null;
        feePercent?: number;
        feeFlatIdr?: number;
        priorityOverride?: number | null;
      }>;
    }
  ) =>
    opsJson<{ gateway: PaymentGatewayDto }>(`/payments/gateways/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  applyPaymentGatewayChanges: (id: string) =>
    opsJson<{ gateway: PaymentGatewayDto }>(
      `/payments/gateways/${encodeURIComponent(id)}/apply-changes`,
      { method: "POST" }
    ),
  activatePaymentGateway: (id: string) =>
    opsJson<{ gateway: PaymentGatewayDto }>(
      `/payments/gateways/${encodeURIComponent(id)}/activate`,
      { method: "POST" }
    ),
  deactivatePaymentGateway: (id: string, payload: TripleConfirmPayload) =>
    opsJson<{ gateway: PaymentGatewayDto }>(
      `/payments/gateways/${encodeURIComponent(id)}/deactivate`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  softDeletePaymentGateway: (id: string, payload: TripleConfirmPayload) =>
    opsJson<{ gateway: PaymentGatewayDto }>(
      `/payments/gateways/${encodeURIComponent(id)}/soft-delete`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  restorePaymentGateway: (id: string) =>
    opsJson<{ gateway: PaymentGatewayDto }>(
      `/payments/gateways/${encodeURIComponent(id)}/restore`,
      { method: "POST" }
    ),
  enableGatewayChannel: (gatewayId: string, channelId: string) =>
    opsJson<{ ok: true }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/channels/${encodeURIComponent(channelId)}/enable`,
      { method: "POST" }
    ),
  deactivateGatewayChannel: (gatewayId: string, channelId: string, payload: TripleConfirmPayload) =>
    opsJson<{ ok: true }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/channels/${encodeURIComponent(channelId)}/deactivate`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  activatePaymentChannel: (channelId: string) =>
    opsJson<{ ok: true }>(`/payments/channels/${encodeURIComponent(channelId)}/activate`, {
      method: "POST",
    }),
  deactivatePaymentChannel: (channelId: string, payload: TripleConfirmPayload) =>
    opsJson<{ ok: true }>(`/payments/channels/${encodeURIComponent(channelId)}/deactivate`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  softDeletePaymentChannel: (channelId: string, payload: TripleConfirmPayload) =>
    opsJson<{ ok: true }>(`/payments/channels/${encodeURIComponent(channelId)}/soft-delete`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  restorePaymentChannel: (channelId: string) =>
    opsJson<{ ok: true }>(`/payments/channels/${encodeURIComponent(channelId)}/restore`, {
      method: "POST",
    }),
  createManualBankAccount: (
    gatewayId: string,
    payload: {
      bankName: string;
      accountHolder: string;
      accountNumber: string;
      slaMinutesMin: number;
      slaMinutesMax: number;
    }
  ) =>
    opsJson<{ account: PaymentManualAccountDto }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/accounts`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  updateManualBankAccount: (
    gatewayId: string,
    accountId: string,
    payload: {
      bankName?: string;
      accountHolder?: string;
      accountNumber?: string;
      slaMinutesMin?: number;
      slaMinutesMax?: number;
    }
  ) =>
    opsJson<{ account: PaymentManualAccountDto }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/accounts/${encodeURIComponent(accountId)}`,
      { method: "PATCH", body: JSON.stringify(payload) }
    ),
  deactivateManualBankAccount: (
    gatewayId: string,
    accountId: string,
    payload: TripleConfirmPayload
  ) =>
    opsJson<{ account: PaymentManualAccountDto }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/accounts/${encodeURIComponent(accountId)}/deactivate`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  softDeleteManualBankAccount: (
    gatewayId: string,
    accountId: string,
    payload: TripleConfirmPayload
  ) =>
    opsJson<{ account: PaymentManualAccountDto }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/accounts/${encodeURIComponent(accountId)}/soft-delete`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  restoreManualBankAccount: (gatewayId: string, accountId: string) =>
    opsJson<{ account: PaymentManualAccountDto }>(
      `/payments/gateways/${encodeURIComponent(gatewayId)}/accounts/${encodeURIComponent(accountId)}/restore`,
      { method: "POST" }
    ),
};

/**
 * Opens an authenticated EventSource to /api/ops/events/stream with clean teardown.
 */
export function openOpsEventStream(handlers: {
  onNotification?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onChatMessage?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onPresence?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
}): () => void {
  const es = new EventSource(`${getOpsApiBase()}/events/stream`, { withCredentials: true });
  const parse = (e: Event) => {
    try {
      return JSON.parse((e as MessageEvent<string>).data) as {
        type: string;
        payload: Record<string, unknown>;
        occurredAt: string;
      };
    } catch {
      return null;
    }
  };
  const onNotif = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onNotification?.(data);
  };
  const onChat = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onChatMessage?.(data);
  };
  const onPres = (e: Event) => {
    const data = parse(e);
    if (data) handlers.onPresence?.(data);
  };
  es.addEventListener("notification", onNotif);
  es.addEventListener("chat_message", onChat);
  es.addEventListener("presence", onPres);
  return () => {
    es.removeEventListener("notification", onNotif);
    es.removeEventListener("chat_message", onChat);
    es.removeEventListener("presence", onPres);
    es.close();
  };
}
