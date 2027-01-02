import type { Product } from "@aus/shared/contracts/catalog";
import type { Courier } from "@aus/shared/contracts/checkout";
import type {
  CustomerNotificationCategory,
  OrderStatus,
  PaymentChannel,
  PaymentMethod,
  ReviewTopic,
} from "@aus/shared/contracts/common";
import type { StorePaymentGroupDto } from "@aus/shared/contracts/payments";
import { toQueryString } from "@common/utils/http";

/**
 * Live HTTP + SSE client for customer-api (/api/store/*).
 * Activated when VITE_USE_MOCKS=false. Always sends HttpOnly aus_cust cookies via credentials: "include".
 */
const DEFAULT_BASE = "/api/store";

export function getCustomerApiBase(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_BASE).replace(/\/$/, "");
}

export class CustomerApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "CustomerApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type UnauthorizedListener = (path: string) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

const CREDENTIAL_401_CODES = new Set([
  "INVALID_CREDENTIALS",
  "INVALID_PASSWORD",
  "INVALID_PIN",
  "OTP_MISMATCH",
  "INVALID_OTP",
  "MFA_REQUIRED",
  "MFA_EXPIRED",
  "MFA_INVALID_OR_USED",
  "INVALID_REGISTRATION_TOKEN",
  "OAUTH_INVALID_TOKEN",
]);

function isPublicAuthPath(path: string): boolean {
  return (
    path.startsWith("/auth/login") ||
    path.startsWith("/auth/register") ||
    path.startsWith("/auth/otp") ||
    path.startsWith("/auth/dormant") ||
    path.startsWith("/auth/pin/reset")
  );
}

/** Subscribe to 401 session-expiry responses across authenticated customer API calls. */
export function subscribeCustomerUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await apiJsonWithStatus<T>(path, init);
  return data;
}

async function apiJsonWithStatus<T>(
  path: string,
  init?: RequestInit
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${getCustomerApiBase()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg =
      (typeof body?.message === "string" && body.message) ||
      `Request failed (${res.status})`;
    const errorCode = typeof body?.error === "string" ? body.error : undefined;
    if (
      res.status === 401 &&
      !isPublicAuthPath(path) &&
      (!errorCode || !CREDENTIAL_401_CODES.has(errorCode))
    ) {
      for (const listener of unauthorizedListeners) {
        listener(path);
      }
    }
    const retryAfterHeader = res.headers.get("retry-after");
    const baseDetails: Record<string, unknown> =
      body?.details && typeof body.details === "object"
        ? { ...(body.details as Record<string, unknown>) }
        : body
          ? { ...body }
          : {};
    if (retryAfterHeader && baseDetails.retryAfterSeconds === undefined) {
      const parsed = Number(retryAfterHeader);
      if (Number.isFinite(parsed) && parsed > 0) {
        baseDetails.retryAfterSeconds = parsed;
      }
    }
    throw new CustomerApiError(
      msg,
      res.status,
      errorCode,
      Object.keys(baseDetails).length > 0 ? baseDetails : undefined
    );
  }
  return { status: res.status, data: (body ?? {}) as T };
}

export interface LiveCustomerSessionTiming {
  expiresAt: string;
  absoluteExpiresAt: string;
  idleTimeoutSeconds: number;
  warningWindowSeconds: number;
}

export interface LiveCustomerProfile {
  id: string;
  fullName: string;
  email?: string;
  emailMasked: string;
  phone?: string | null;
  phoneMasked: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  pinSetupRequired?: boolean;
  termsVersion: string;
  termsAcceptedAt?: string;
  createdAt?: string;
  themePreference: "light" | "dark" | "system";
  lastActiveAt: string;
  session?: LiveCustomerSessionTiming;
}

export interface LiveCustomerNotification {
  id: string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  deepLinkPath: string | null;
  entityRef: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveCustomerNotificationList {
  items: LiveCustomerNotification[];
  notifications: LiveCustomerNotification[];
  total: number;
  unreadCount: number;
  unreadByCategory: Record<CustomerNotificationCategory, number>;
  page: number;
  limit: number;
  totalPages: number;
}

export interface LiveCustomerChatMessage {
  id: string;
  threadId?: string;
  senderType: "customer" | "staff" | "auto_reply";
  senderDisplayName: string;
  senderRoleLabel: "Staff" | "Manager" | "Automated" | null;
  isAutoReply?: boolean;
  body: string;
  createdAt: string;
  createdAtWib: string;
}

export interface LiveCustomerChatThread {
  id: string;
  topic: string;
  productId: string | null;
  productName?: string | null;
  productImage?: string | null;
  productPath?: string | null;
  orderLookupCode: string | null;
  status: string;
  isClosed?: boolean;
  closedReason?: string | null;
  closedAt?: string | null;
  lastActivityAt?: string;
  lastMessageAt: string;
  lastMessageAtWib: string;
}

export interface LiveProductReview {
  id: string;
  rating: number;
  comment: string;
  photos: string[];
  mediaUrls?: string[];
  topics?: ReviewTopic[];
  authorName: string;
  verified: boolean;
  createdAt: string;
}

export interface LiveReviewsBreakdown {
  total: number;
  counts: Record<"1" | "2" | "3" | "4" | "5", number>;
}

export interface LiveReviewsPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface LiveProduct extends Product {
  path?: string;
  minPriceIdr?: number;
  maxPriceIdr?: number;
  unavailable?: boolean;
  reviewsBreakdown?: LiveReviewsBreakdown;
  reviewsPagination?: LiveReviewsPagination;
  reviews?: LiveProductReview[];
}

export interface LiveFlashSaleItem {
  productId: string;
  name: string;
  brand: string;
  image: string | null;
  path: string;
  regularPriceIdr: number;
  promoPriceIdr: number;
  discountPercent: number;
  pairsLeft: number;
}

export interface LiveFlashSale {
  id: string;
  promoSlug: string | null;
  title: string;
  subtitle?: string;
  bannerSubtitle: string;
  promoBannerUrl?: string | null;
  pricingMode?: "uniform_percent" | "per_shoe_price";
  perCustomerLimit?: number | null;
  discountPercent: number;
  startsAt: string;
  endsAt: string;
  status: string;
  isLive?: boolean;
  targetProductIds?: string[];
  items?: LiveFlashSaleItem[];
}

export interface LiveFeaturedReview {
  id: string;
  rating: number;
  comment: string;
  author: string;
  dateIso: string;
  verified: boolean;
  productId: string;
  productName: string;
  productImage: string | null;
  productPath: string;
}

export interface LiveCartItem {
  id: string;
  productId: string;
  variantId: string;
  productName: string;
  brand: string;
  brandOrigin: "local" | "imported";
  gender: "men" | "women" | "unisex" | "kids";
  colorway: string;
  sizeEu: number;
  priceIdr: number;
  salePriceIdr: number | null;
  compareAtPriceIdr?: number | null;
  effectiveUnitPriceIdr: number;
  stockAvailable: number;
  isActive?: boolean;
  archived: boolean;
  image: string | null;
  productPath?: string;
  quantity: number;
  itemNote: string;
  lineTotalIdr: number;
}

export interface LivePublicCoupon {
  code: string;
  termsSummary: string;
  discountType: "percentage" | "fixed_idr";
  discountValue: number;
  maxDiscountIdr: number | null;
  minOrderIdr: number;
  minBuyIdr?: number;
  minQty?: number | null;
  applicableProductIds?: string[];
  applicableCategories?: string[];
  firstOrderOnly?: boolean;
  maxUsesPerCustomer?: number | null;
  customerNote?: string | null;
  termsSummaryList?: string[];
  scopeOrigin: "local" | "imported" | null;
  scopeGender: "men" | "women" | "unisex" | "kids" | null;
  scopeBrand: string | null;
  perUserLimit: number;
  startsAt: string;
  expiresAt: string;
}

export interface LivePricingBreakdown {
  merchandiseSubtotalIdr: number;
  discountAmountIdr: number;
  netMerchandiseIdr: number;
  shippingFeeIdr: number;
  serviceChargeType: string;
  serviceChargeValue: number;
  serviceChargeAmountIdr: number;
  taxMode: "exclusive" | "inclusive";
  taxRatePercent: number;
  taxAmountIdr: number;
  totalPaymentIdr: number;
}

export interface LiveOrderTabCounts {
  all: number;
  ongoing: number;
  awaiting_payment: number;
  completed: number;
  cancelled: number;
}

export interface LiveOrderStepTimestamps {
  pending_payment: string | null;
  awaiting_packing: string | null;
  packing: string | null;
  shipping: string | null;
  delivered: string | null;
  cancelled: string | null;
  refunded: string | null;
}

export interface LiveOrderSummary {
  orderId: string;
  orderToken: string;
  lookupCode: string;
  orderCode?: string;
  status: OrderStatus;
  statusLabel?: string;
  paymentStatus: "unpaid" | "paid" | "expired" | "refunded";
  paymentMethod?: PaymentMethod | null;
  paymentChannel: PaymentChannel;
  paymentLabel?: string;
  bucket: "awaiting_payment" | "ongoing" | "completed" | "succeed" | "cancelled";
  courierName: string;
  courierTier: string;
  awbTrackingNumber: string | null;
  awbCode?: string | null;
  estDeliveryLabel?: string | null;
  paymentExpiresAt?: string;
  cancelAllowed?: boolean;
  cancelReasonDisabled?: string | null;
  customerNotes?: string | null;
  orderNotes?: string | null;
  cancelReason?: string | null;
  restoredToCartAt?: string | null;
  totalPaymentIdr: number;
  totalIdr?: number;
  itemCount: number;
  secondaryItemThumb?: string | null;
  latestTrackingEvent?: { title: string; detail: string; at: string } | null;
  reviewedProductIds?: string[];
  stepTimestamps?: LiveOrderStepTimestamps;
  items: Array<{
    id: string;
    productId: string;
    variantId: string;
    productName: string;
    brand: string;
    colorway: string;
    sizeEu: number;
    unitPriceIdr: number;
    compareAtPriceIdr?: number | null;
    quantity: number;
    itemNote: string;
    image?: string | null;
    productPath?: string | null;
  }>;
  timeline?: Array<{ label: string; title?: string; detail: string; at: string; done: boolean }>;
  paidAt?: string | null;
  deliveredAt: string | null;
  cancelledAt?: string | null;
  refundedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface LiveOrdersPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface LiveCancelRestoreSummary {
  itemCount: number;
  restoredAt: string;
  adjustments: Array<{
    variantId: string;
    productName: string;
    requestedQty: number;
    restoredQty: number;
    reason: "out_of_stock" | "stock_clamped" | "max_cart_limit";
  }>;
}

export interface LiveOrderDetail {
  orderId: string;
  orderToken: string;
  lookupCode: string;
  orderCode?: string;
  status: OrderStatus;
  statusLabel?: string;
  paymentStatus: "unpaid" | "paid" | "expired" | "refunded";
  paymentMethod?: PaymentMethod | null;
  paymentChannel: PaymentChannel;
  paymentLabel?: string;
  paymentReferenceCode: string;
  paymentExpiresAt: string;
  cancelAllowed?: boolean;
  cancelReasonDisabled?: string | null;
  bucket: "awaiting_payment" | "ongoing" | "completed" | "succeed" | "cancelled";
  pricing: LivePricingBreakdown & { couponCode: string | null };
  courier: {
    name: string;
    tier: string;
    awbTrackingNumber: string | null;
    awbCode?: string | null;
    trackingUrlTemplate: string | null;
    trackingUrl?: string | null;
    estArrival?: string | null;
  };
  shippingProvince: string;
  shippingCoordinates: { lat: number; lng: number } | null;
  shippingAddress: {
    label?: string | null;
    name?: string | null;
    phone?: string | null;
    address?: string | null;
    district?: string | null;
    city?: string | null;
    province?: string | null;
    postalCode?: string | null;
  } | null;
  customerNotes?: string | null;
  orderNotes?: string | null;
  cancelReason: string | null;
  restoredToCartAt?: string | null;
  items: Array<{
    id: string;
    productId: string;
    variantId: string;
    productName: string;
    brand: string;
    brandOrigin: "local" | "imported";
    gender: "men" | "women" | "unisex" | "kids";
    colorway: string;
    sizeEu: number;
    unitPriceIdr: number;
    compareAtPriceIdr?: number | null;
    quantity: number;
    itemNote: string;
    image?: string | null;
    slug?: string | null;
    productPath?: string | null;
  }>;
  returns: Array<{
    id: string;
    requestCode: string;
    orderItemId: string;
    requestType: "refund" | "size_exchange";
    requestedVariantId: string | null;
    reason: string;
    proofPhotos: string[];
    status: string;
    customerReturnAwb: string | null;
    replacementAwb: string | null;
    createdAt: string;
  }>;
  reviewedProductIds?: string[];
  stepTimestamps?: LiveOrderStepTimestamps;
  timeline: Array<{ label: string; title?: string; detail: string; at: string; done: boolean }>;
  paidAt: string | null;
  deliveredAt: string | null;
  cancelledAt?: string | null;
  refundedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface LiveAddress {
  id: string;
  label: string;
  recipientName: string;
  recipientPhone: string;
  province: string;
  city: string;
  district: string;
  postalCode: string;
  streetAddress: string;
  courierNotes?: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
}

export interface LiveSession {
  id: string;
  deviceLabel: string;
  ipSummary: string;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export interface LiveTicketAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  url: string;
  createdAt: string;
}

export interface LiveTicketMessage {
  id: string;
  senderRole: "customer" | "staff";
  senderDisplayName: string;
  body: string;
  attachments?: LiveTicketAttachment[];
  createdAt: string;
}

export interface LiveEligibleOrder {
  id: string;
  orderToken: string;
  lookupCode: string;
  status: string;
  totalPaymentIdr: number;
  deliveredAt: string | null;
  createdAt: string;
  courierName?: string | null;
  courierTier?: string | null;
  itemCount: number;
  primaryProductName: string;
  primaryProductImage: string | null;
  primarySizeEu?: number | null;
  primaryQty?: number;
  exchangeEligible?: boolean;
  exchangeEligibilityReason?: string;
}

export interface LiveSupportTicket {
  id: string;
  ticketCode: string;
  category: string;
  orderId: string | null;
  orderLookupCode: string | null;
  subject: string;
  message: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  customerStatus?: "open" | "in_progress" | "resolved";
  isFinalized?: boolean;
  repliesAllowed?: boolean;
  handledByName?: string | null;
  ratingScore?: number | null;
  ratedAt?: string | null;
  attachmentCount: number;
  messageCount?: number;
  initialAttachments?: LiveTicketAttachment[];
  attachments: LiveTicketAttachment[];
  messages?: LiveTicketMessage[];
  linkedOrder?: {
    id: string | null;
    orderToken?: string | null;
    lookupCode: string;
    status: string | null;
    totalPaymentIdr: number | null;
    deliveredAt: string | null;
    createdAt?: string | null;
    courierName?: string | null;
    courierTier?: string | null;
    primaryProductName?: string | null;
    primaryProductImage?: string | null;
    primarySizeEu?: number | null;
    primaryQty?: number;
    exchangeEligible?: boolean;
    exchangeEligibilityReason?: string;
  } | null;
  linkedReturnId?: string | null;
  linkedReturnCode?: string | null;
  linkedReturnStatus?: string | null;
  createdAt: string;
  updatedAt: string;
  inProgressAt?: string | null;
  resolvedAt: string | null;
  closedAt?: string | null;
}

export interface LiveProofPhoto {
  filename: string;
  mimeType?: string;
  dataBase64: string;
}

export const customerLiveApi = {
  // Auth (v1.2.0 Wave 3: 3-step email OTP register, 2-step Password -> PIN login, Google OAuth)
  register: (input: {
    fullName: string;
    email: string;
    phone?: string;
    password?: string;
    otpChannel: "email";
    acceptedTerms: boolean;
  }) =>
    apiJson<{
      userId: string;
      challengeId: string;
      channel: "email";
      emailMasked: string;
      phoneMasked: string;
      termsVersion: string;
      termsAcceptedAt: string;
      expiresAt: string;
    }>("/auth/register", { method: "POST", body: JSON.stringify(input) }),
  requestRegisterOtp: (email: string) =>
    apiJson<{
      sent: boolean;
      challengeId: string;
      emailMasked: string;
      expiresAt: string;
      cooldownSeconds: number;
    }>("/auth/register/request-otp", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  verifyRegisterOtp: (challengeId: string, code: string) =>
    apiJson<{
      verified: boolean;
      registrationToken: string;
      emailMasked: string;
      expiresInSeconds: number;
    }>("/auth/register/verify-otp", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    }),
  completeRegister: (input: {
    registrationToken: string;
    fullName: string;
    password: string;
    confirmPassword: string;
    acceptedTerms: boolean;
  }) =>
    apiJson<{
      registered: boolean;
      userId: string;
      emailMasked: string;
      pinSetupRequired: boolean;
      termsVersion: string;
      termsAcceptedAt: string;
    }>("/auth/register/complete", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  loginWithPassword: (email: string, password: string) =>
    apiJson<{
      mfaRequired: boolean;
      mode: "pin_verify" | "pin_setup";
      emailMasked: string;
      expiresInSeconds: number;
    }>("/auth/login/password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  getMfaStatus: () =>
    apiJson<{
      active: boolean;
      mode: "pin_verify" | "pin_setup";
      emailMasked: string;
      expiresInSeconds: number;
    }>("/auth/login/mfa-status"),
  verifyLoginPin: (pin: string) =>
    apiJsonWithStatus<{
      user?: LiveCustomerProfile;
      status?: string;
      challengeId?: string;
      emailMasked?: string;
      expiresAt?: string;
    }>("/auth/login/pin", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  setupInitialPin: (pin: string, confirmPin: string) =>
    apiJson<{ pinConfigured: boolean; user: LiveCustomerProfile }>("/auth/login/pin-setup", {
      method: "POST",
      body: JSON.stringify({ pin, confirmPin }),
    }),
  getGoogleOAuthStatus: () =>
    apiJson<{ configured: boolean }>("/auth/google/status"),
  verifyOtp: (challengeId: string, code: string) =>
    apiJson<{ verified: boolean; user: LiveCustomerProfile }>("/auth/otp/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    }),
  resendOtp: (input: {
    email: string;
    channel: "email";
    purpose: "signup" | "dormant_verify" | "pin_reset" | "step_up";
  }) =>
    apiJson<{ sent: boolean; challengeId?: string; expiresAt?: string }>("/auth/otp/resend", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  setupPin: (pin: string) =>
    apiJson<{ pinConfigured: boolean }>("/auth/pin/setup", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  verifyDormantOtp: (challengeId: string, code: string) =>
    apiJson<{ verified: boolean; user: LiveCustomerProfile }>("/auth/dormant/verify", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    }),
  requestPinReset: (email: string) =>
    apiJson<{ sent: boolean; challengeId?: string; expiresAt?: string }>("/auth/pin/reset-request", {
      method: "POST",
      body: JSON.stringify({ email, channel: "email" }),
    }),
  confirmPinReset: (challengeId: string, code: string, newPin: string) =>
    apiJson<{ pinReset: boolean }>("/auth/pin/reset-confirm", {
      method: "POST",
      body: JSON.stringify({ challengeId, code, newPin }),
    }),
  requestAccountPinReset: (currentPassword: string) =>
    apiJson<{
      sent: boolean;
      challengeId: string;
      emailMasked: string;
      expiresAt: string;
      cooldownSeconds: number;
    }>("/account/pin/reset/request", {
      method: "POST",
      body: JSON.stringify({ currentPassword }),
    }),
  confirmAccountPinReset: (input: {
    challengeId?: string;
    otp: string;
    newPin: string;
    confirmPin: string;
  }) =>
    apiJson<{
      pinReset: boolean;
      auditId: string;
      notificationId: string;
    }>("/account/pin/reset/confirm", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  stepUp: (pin: string) =>
    apiJson<{ stepUpVerified: boolean }>("/auth/step-up", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  refreshSession: () =>
    apiJson<LiveCustomerSessionTiming>("/auth/session/refresh", {
      method: "POST",
    }),
  logout: () => apiJson<{ loggedOut: boolean }>("/auth/logout", { method: "POST" }),

  // Catalog, PDP & Search (FR-01, FR-02)
  getCatalog: (params: Record<string, string | number | boolean | undefined>) =>
    apiJson<{
      items: LiveProduct[];
      facets?: {
        origin: Record<string, number>;
        gender: Record<string, number>;
        activityCategory: Record<string, number>;
        brand: Record<string, number>;
        sizeEu: Record<string, number>;
        minRating: Record<string, number>;
        inStockOnly: number;
        onSaleOnly: number;
      };
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    }>(`/catalog${toQueryString(params)}`),
  getProduct: (
    origin: string,
    slugWithIds: string,
    reviewParams?: {
      rating?: number;
      hasMedia?: boolean;
      topic?: ReviewTopic;
      page?: number;
      pageSize?: number;
    }
  ) =>
    apiJson<LiveProduct>(
      `/products/${encodeURIComponent(origin)}/${encodeURIComponent(slugWithIds)}${reviewParams ? toQueryString(reviewParams) : ""}`
    ),
  getActiveFlashSale: () =>
    apiJson<{ flashSale: LiveFlashSale | null }>("/flash-sales/active"),
  getFlashSaleBySlug: (slug: string) =>
    apiJson<{ flashSale: LiveFlashSale }>(`/flash-sales/${encodeURIComponent(slug)}`),
  getFeaturedReviews: () =>
    apiJson<{ reviews: LiveFeaturedReview[] }>("/reviews/featured"),
  searchSuggest: (q: string) =>
    apiJson<{
      products: Array<{
        id: string;
        name: string;
        brand: string;
        brandOrigin: "local" | "imported";
        gender: "men" | "women" | "unisex" | "kids";
        minPriceIdr: number;
        image: string | null;
        path: string;
      }>;
      brands: string[];
      shortcuts: Array<{ origin: string; gender: string; href: string }>;
    }>(`/search/suggest${toQueryString({ q })}`),
  getCouriers: () => apiJson<{ couriers: Courier[] }>("/couriers"),

  // Wishlist & Back-in-stock (FR-21)
  listWishlist: () =>
    apiJson<{
      items: Array<{
        id: string;
        productId: string;
        name: string;
        brand: string;
        brandOrigin: "local" | "imported";
        gender: "men" | "women" | "unisex" | "kids";
        minPriceIdr: number;
        image: string | null;
        path: string;
        createdAt: string;
      }>;
    }>("/wishlist"),
  addWishlist: (productId: string) =>
    apiJson<{ id: string; productId: string; createdAt: string }>("/wishlist", {
      method: "POST",
      body: JSON.stringify({ productId }),
    }),
  removeWishlist: (wishlistId: string) =>
    apiJson<{ deleted: boolean }>(`/wishlist/${encodeURIComponent(wishlistId)}`, {
      method: "DELETE",
    }),
  listStockAlerts: () =>
    apiJson<{
      alerts: Array<{
        id: string;
        variantId: string;
        productName: string;
        colorway: string;
        sizeEu: number;
        notifiedAt: string | null;
        createdAt: string;
      }>;
    }>("/alerts/back-in-stock"),
  addStockAlert: (variantId: string) =>
    apiJson<{ id: string; variantId: string; createdAt: string }>("/alerts/back-in-stock", {
      method: "POST",
      body: JSON.stringify({ variantId }),
    }),
  removeStockAlert: (alertId: string) =>
    apiJson<{ deleted: boolean }>(`/alerts/back-in-stock/${encodeURIComponent(alertId)}`, {
      method: "DELETE",
    }),

  // Cart, Coupon, Checkout & Payment (FR-08, FR-09)
  getCart: () =>
    apiJson<{ items: LiveCartItem[]; cartNotes?: string; pricing: LivePricingBreakdown }>("/cart"),
  updateCartNotes: (notes: string) =>
    apiJson<{ cartNotes: string }>("/cart/notes", {
      method: "PUT",
      body: JSON.stringify({ notes }),
    }),
  addCartItem: (variantId: string, quantity = 1, itemNote = "") =>
    apiJson<{ id: string; variantId: string; quantity: number; itemNote: string }>("/cart/items", {
      method: "POST",
      body: JSON.stringify({ variantId, quantity, itemNote }),
    }),
  patchCartItem: (variantId: string, patch: { quantity?: number; itemNote?: string }) =>
    apiJson<{ id: string; variantId: string; quantity: number; itemNote: string }>(
      `/cart/items/${encodeURIComponent(variantId)}`,
      { method: "PATCH", body: JSON.stringify(patch) }
    ),
  deleteCartItem: (variantId: string) =>
    apiJson<{ deleted: boolean }>(`/cart/items/${encodeURIComponent(variantId)}`, {
      method: "DELETE",
    }),
  listCoupons: () =>
    apiJson<{ coupons: LivePublicCoupon[] }>("/coupons"),
  validateCoupon: (couponCode: string) =>
    apiJson<{
      valid: boolean;
      couponCode: string;
      termsSummary: string;
      customerNote?: string | null;
      termsSummaryList?: string[];
      discountAmountIdr: number;
    }>("/coupons/validate", {
      method: "POST",
      body: JSON.stringify({ couponCode }),
    }),
  submitCheckout: (
    payload: {
      addressId: string;
      courierServiceId: string;
      paymentMethod?: PaymentMethod;
      paymentChannel?: PaymentChannel;
      couponCode?: string;
      itemNotes?: Record<string, string>;
      orderNotes?: string;
    },
    idempotencyKey: string
  ) =>
    apiJson<{
      orderId: string;
      orderToken: string;
      lookupCode: string;
      status: OrderStatus;
      paymentMethod?: PaymentMethod | null;
      paymentChannel?: PaymentChannel;
      paymentStatus: string;
      orderNotes?: string | null;
      pricing: LivePricingBreakdown;
      payment: { referenceCode: string; expiresAt: string; channel: PaymentChannel };
      shippingCoordinates: { lat: number; lng: number } | null;
    }>("/checkout", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(payload),
    }),
  getPaymentInfo: (orderToken: string) =>
    apiJson<{
      orderId: string;
      orderToken: string;
      lookupCode: string;
      status: OrderStatus;
      paymentStatus: string;
      payment: {
        channel: PaymentChannel;
        referenceCode: string;
        amountIdr: number;
        expiresAt: string;
      };
    }>(`/pay/${encodeURIComponent(orderToken)}`),
  simulatePay: (orderToken: string) =>
    apiJson<{
      orderToken: string;
      lookupCode: string;
      status: OrderStatus;
      paymentStatus: string;
    }>(`/pay/${encodeURIComponent(orderToken)}/simulate`, { method: "POST" }),

  // Orders, Reviews, Returns & Help (FR-10, FR-12–FR-14)
  listOrders: (params?: {
    tab?: string;
    status?: string;
    paymentChannel?: string;
    paymentMethod?: string;
    dateRange?: "all" | "30d" | "6m" | "1y";
    q?: string;
    page?: number;
    pageSize?: number;
  }) =>
    apiJson<{
      orders: LiveOrderSummary[];
      total?: number;
      page?: number;
      pageSize?: number;
      totalPages?: number;
      tabCounts?: LiveOrderTabCounts;
      pagination?: LiveOrdersPagination;
    }>(`/orders${toQueryString(params ?? {})}`),
  getOrderDetail: (orderRef: string) =>
    apiJson<LiveOrderDetail>(`/orders/${encodeURIComponent(orderRef)}`),
  downloadOrderInvoice: async (orderRef: string): Promise<void> => {
    const res = await fetch(
      `${getCustomerApiBase()}/orders/${encodeURIComponent(orderRef)}/invoice`,
      { credentials: "include" }
    );
    if (!res.ok) {
      throw new CustomerApiError(`Invoice download failed (${res.status})`, res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `AUS-Invoice-${orderRef.replace(/[^A-Za-z0-9-]/g, "")}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  cancelOrder: (orderRef: string, reason?: string) =>
    apiJson<{
      orderId: string;
      orderToken: string;
      lookupCode: string;
      status: OrderStatus;
      cancelledAt?: string;
    }>(
      `/orders/${encodeURIComponent(orderRef)}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) }
    ),
  createReview: (input: {
    orderId: string;
    productId: string;
    rating: number;
    comment: string;
    photos?: LiveProofPhoto[];
  }) =>
    apiJson<{
      id: string;
      orderId: string;
      productId: string;
      rating: number;
      comment: string;
      createdAt: string;
    }>("/reviews", { method: "POST", body: JSON.stringify(input) }),
  listReturns: () =>
    apiJson<{
      returns: Array<{
        id: string;
        requestCode: string;
        orderId: string;
        orderToken: string;
        orderLookupCode: string;
        orderItemId: string;
        requestType: "refund" | "size_exchange";
        requestedVariantId: string | null;
        reason: string;
        proofPhotos: string[];
        status: string;
        createdAt: string;
      }>;
    }>("/returns"),
  createReturn: (input: {
    orderId: string;
    orderItemId: string;
    requestType: "refund" | "size_exchange";
    requestedVariantId?: string;
    reason: string;
    proofPhotos?: LiveProofPhoto[];
  }) =>
    apiJson<{
      id: string;
      requestCode: string;
      orderId: string;
      requestType: "refund" | "size_exchange";
      status: string;
      createdAt: string;
    }>("/returns", { method: "POST", body: JSON.stringify(input) }),
  getFaqs: (params?: { category?: string; q?: string }) =>
    apiJson<{
      faqs: Array<{ id: string; category: string; question: string; answer: string }>;
      supportHoursWib: string;
    }>(`/help/faqs${toQueryString(params ?? {})}`),
  listTickets: () =>
    apiJson<{
      tickets: Array<{
        id: string;
        ticketCode: string;
        category: string;
        orderLookupCode: string | null;
        subject: string;
        message: string;
        status: string;
        createdAt: string;
        updatedAt: string;
      }>;
    }>("/help/tickets"),
  createTicket: (input: {
    category: string;
    orderLookupCode?: string;
    subject: string;
    message: string;
  }) =>
    apiJson<{
      id: string;
      ticketCode: string;
      category: string;
      orderLookupCode: string | null;
      subject: string;
      message: string;
      status: string;
      createdAt: string;
    }>("/help/tickets", { method: "POST", body: JSON.stringify(input) }),

  // Support Tickets (v1.4.0 Wave 3 + v1.9.0 Wave 1 + v1.13.0 Wave 4a multi-select & 10/page pagination)
  listSupportTickets: (
    arg:
      | "all"
      | "open"
      | "in_progress"
      | "resolved"
      | "closed"
      | {
          statuses?: readonly string[];
          categories?: readonly string[];
          page?: number;
          pageSize?: number;
        } = "all"
  ) => {
    const query =
      typeof arg === "string"
        ? { status: arg }
        : {
            status: arg.statuses && arg.statuses.length > 0 ? arg.statuses.join(",") : undefined,
            category:
              arg.categories && arg.categories.length > 0 ? arg.categories.join(",") : undefined,
            page: arg.page,
            pageSize: arg.pageSize,
          };
    return apiJson<{
      tickets: LiveSupportTicket[];
      pagination?: { page: number; pageSize: number; total: number; totalPages: number };
      counts?: { all: number; byStatus: Record<string, number>; byCategory: Record<string, number> };
    }>(`/tickets${toQueryString(query)}`);
  },
  getEligibleTicketOrders: (includeAll = false) =>
    apiJson<{ orders: LiveEligibleOrder[] }>(
      `/tickets/eligible-orders${includeAll ? "?includeAll=true" : ""}`
    ),
  getSupportTicketDetail: (ticketCode: string) =>
    apiJson<{ ticket: LiveSupportTicket }>(`/tickets/${encodeURIComponent(ticketCode)}`),
  createSupportTicketMultipart: async (input: {
    category: string;
    orderId?: string;
    orderLookupCode?: string;
    subject: string;
    message: string;
    files: File[];
  }): Promise<LiveSupportTicket> => {
    const fd = new FormData();
    fd.append("category", input.category);
    if (input.orderId) fd.append("orderId", input.orderId);
    if (input.orderLookupCode) fd.append("orderLookupCode", input.orderLookupCode);
    fd.append("subject", input.subject);
    fd.append("message", input.message);
    for (const file of input.files) {
      fd.append("evidence", file, file.name);
    }
    const res = await fetch(`${getCustomerApiBase()}/tickets`, {
      method: "POST",
      credentials: "include",
      body: fd,
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      throw new CustomerApiError(
        (typeof body?.message === "string" && body.message) || `Request failed (${res.status})`,
        res.status,
        typeof body?.error === "string" ? body.error : undefined
      );
    }
    return body as unknown as LiveSupportTicket;
  },
  replySupportTicket: (ticketCode: string, body: string) =>
    apiJson<{ message: LiveTicketMessage }>(
      `/tickets/${encodeURIComponent(ticketCode)}/replies`,
      { method: "POST", body: JSON.stringify({ body }) }
    ),
  replySupportTicketMultipart: async (
    ticketCode: string,
    bodyText: string,
    files: File[]
  ): Promise<{ message: LiveTicketMessage }> => {
    if (files.length === 0) {
      return apiJson<{ message: LiveTicketMessage }>(
        `/tickets/${encodeURIComponent(ticketCode)}/replies`,
        { method: "POST", body: JSON.stringify({ body: bodyText }) }
      );
    }
    const fd = new FormData();
    fd.append("body", bodyText);
    for (const file of files) {
      fd.append("evidence", file, file.name);
    }
    const res = await fetch(
      `${getCustomerApiBase()}/tickets/${encodeURIComponent(ticketCode)}/replies`,
      { method: "POST", credentials: "include", body: fd }
    );
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      throw new CustomerApiError(
        (typeof body?.message === "string" && body.message) || `Request failed (${res.status})`,
        res.status,
        typeof body?.error === "string" ? body.error : undefined
      );
    }
    return body as unknown as { message: LiveTicketMessage };
  },
  rateSupportTicket: (ticketCode: string, score: number) =>
    apiJson<{ ticketCode: string; ratingScore: number; ratedAt: string }>(
      `/tickets/${encodeURIComponent(ticketCode)}/rating`,
      { method: "POST", body: JSON.stringify({ score }) }
    ),

  // Profile, Addresses, Sessions & Privacy (FR-07, FR-25, v1.4.0 W2)
  getMe: () => apiJson<LiveCustomerProfile>("/me"),
  updateMe: (patch: { fullName?: string; phone?: string; themePreference?: "light" | "dark" | "system" }) =>
    apiJson<LiveCustomerProfile>("/me", { method: "PATCH", body: JSON.stringify(patch) }),
  updateProfile: (patch: { fullName?: string; phone?: string; themePreference?: "light" | "dark" | "system" }) =>
    apiJson<LiveCustomerProfile>("/profile", { method: "PATCH", body: JSON.stringify(patch) }),
  requestEmailChangeOtp: (newEmail: string) =>
    apiJson<{
      sent: boolean;
      challengeId: string;
      newEmailMasked: string;
      expiresAt: string;
      cooldownSeconds: number;
    }>("/profile/email/request-otp", { method: "POST", body: JSON.stringify({ newEmail }) }),
  verifyEmailChangeOtp: (challengeId: string, code: string) =>
    apiJson<LiveCustomerProfile>("/profile/email/verify-otp", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    }),
  listAddresses: () => apiJson<{ addresses: LiveAddress[] }>("/addresses"),
  createAddress: (input: Omit<LiveAddress, "id">) =>
    apiJson<LiveAddress>("/addresses", { method: "POST", body: JSON.stringify(input) }),
  patchAddress: (addressId: string, patch: Partial<Omit<LiveAddress, "id">>) =>
    apiJson<LiveAddress>(`/addresses/${encodeURIComponent(addressId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  setDefaultAddress: (addressId: string) =>
    apiJson<LiveAddress>(`/addresses/${encodeURIComponent(addressId)}/default`, {
      method: "PATCH",
    }),
  deleteAddress: (addressId: string) =>
    apiJson<{ deleted: boolean }>(`/addresses/${encodeURIComponent(addressId)}`, {
      method: "DELETE",
    }),
  listSessions: () => apiJson<{ sessions: LiveSession[] }>("/sessions"),
  revokeSession: (sessionId: string) =>
    apiJson<{ revoked: boolean; id: string }>(`/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    }),
  logoutAllSessions: () =>
    apiJson<{ revokedCount: number }>("/sessions/logout-all", { method: "POST" }),
  exportData: () => apiJson<Record<string, unknown>>("/privacy/export", { method: "POST" }),
  deleteAccount: () =>
    apiJson<{ deleted: boolean; anonymized: boolean }>("/privacy/delete", {
      method: "POST",
      body: JSON.stringify({ confirmPhrase: "DELETE-MY-ACCOUNT" }),
    }),

  // Notifications & Product Live Chat (FR-15, FR-26, FR-add-C12)
  getNotifications: (params?: {
    categories?: CustomerNotificationCategory[];
    page?: number;
    limit?: number;
    unreadOnly?: boolean;
  }) => {
    const qs = toQueryString({
      category: params?.categories && params.categories.length > 0 ? params.categories.join(",") : undefined,
      page: params?.page,
      limit: params?.limit,
      unreadOnly: params?.unreadOnly ? "true" : undefined,
    });
    return apiJson<LiveCustomerNotificationList>(`/notifications${qs}`);
  },
  setNotificationReadState: (notificationId: string, isRead: boolean) =>
    apiJson<{
      updated: boolean;
      notification: LiveCustomerNotification;
      unreadCount: number;
      unreadByCategory: Record<CustomerNotificationCategory, number>;
    }>(`/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: "PATCH",
      body: JSON.stringify({ isRead }),
    }),
  markNotificationRead: (notificationId: string) =>
    apiJson<{
      updated: boolean;
      notification: LiveCustomerNotification;
      unreadCount: number;
      unreadByCategory: Record<CustomerNotificationCategory, number>;
    }>(`/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: "PATCH",
      body: JSON.stringify({ isRead: true }),
    }),
  markAllNotificationsRead: (category?: CustomerNotificationCategory) =>
    apiJson<{
      updated: boolean;
      updatedCount: number;
      unreadCount: number;
      unreadByCategory: Record<CustomerNotificationCategory, number>;
    }>("/notifications/read-all", {
      method: "POST",
      body: JSON.stringify(category ? { category } : {}),
    }),
  listChats: (q?: string) =>
    apiJson<{
      activeAdminCount: number;
      threads: LiveCustomerChatThread[];
    }>(`/chats${q?.trim() ? toQueryString({ q: q.trim() }) : ""}`),
  getChatThread: (threadId: string) =>
    apiJson<{
      activeAdminCount: number;
      thread: LiveCustomerChatThread;
      messages: LiveCustomerChatMessage[];
    }>(`/chats/${encodeURIComponent(threadId)}`),
  createChat: (
    body: string,
    productId: string,
    colorway?: string
  ) =>
    apiJson<{
      thread: LiveCustomerChatThread;
      message: LiveCustomerChatMessage;
      autoReplyMessage?: LiveCustomerChatMessage | null;
    }>("/chats", {
      method: "POST",
      body: JSON.stringify({
        topic: "product_inquiry",
        productId,
        ...(colorway ? { colorway } : {}),
        body,
      }),
    }),
  sendChatMessage: (
    threadId: string,
    body: string,
    context?: { productId?: string; colorway?: string }
  ) =>
    apiJson<{
      message: LiveCustomerChatMessage;
      autoReplyMessage?: LiveCustomerChatMessage | null;
    }>(`/chats/${encodeURIComponent(threadId)}/messages`, {
      method: "POST",
      body: JSON.stringify({
        body,
        ...(context?.productId ? { productId: context.productId } : {}),
        ...(context?.colorway ? { colorway: context.colorway } : {}),
      }),
    }),
  getPaymentMethods: (totalIdr?: number) => {
    const qs = totalIdr !== undefined ? `?totalIdr=${Math.max(0, Math.round(totalIdr))}` : "";
    return apiJson<{ groups: StorePaymentGroupDto[]; activeChannelCount: number }>(
      `/payment-methods${qs}`
    );
  },
};

/**
 * Opens an authenticated EventSource to /api/store/events/stream with clean teardown.
 */
export function openCustomerEventStream(handlers: {
  onNotification?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
  onChatMessage?: (evt: { type: string; payload: Record<string, unknown>; occurredAt: string }) => void;
}): () => void {
  const es = new EventSource(`${getCustomerApiBase()}/events/stream`, { withCredentials: true });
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
  es.addEventListener("notification", onNotif);
  es.addEventListener("chat_message", onChat);
  return () => {
    es.removeEventListener("notification", onNotif);
    es.removeEventListener("chat_message", onChat);
    es.close();
  };
}
