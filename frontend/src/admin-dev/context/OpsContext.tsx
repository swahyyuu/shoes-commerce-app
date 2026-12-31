import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { FeeConfig } from "@aus/shared/contracts/checkout";
import type { PiiAccessScope, StaffRole } from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  AUDIT_LOGS,
  DEFAULT_COUPON_SETTINGS,
  DEFAULT_PROMO_RULES,
  DEFAULT_RETURN_POLICY,
  DEFAULT_SHIPPING_RULES,
  DEFAULT_SHOE_BOX,
  EMPTY_PRODUCT_DRAFT,
  INITIAL_OPS_CHAT_THREADS,
  INITIAL_OPS_FLASH_SALES,
  INITIAL_OPS_NOTIFICATIONS,
  INITIAL_OPS_STAFF,
  INITIAL_CATALOG_ATTRIBUTES,
  OPS_ORDERS,
  OPS_RETURNS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
  type ActivePiiGrant,
  type AuditLogEntry,
  type CatalogAttribute,
  type CouponSettings,
  type CourierApiConfigDto,
  type DefaultShoeBox,
  type OpsChatThread,
  type OpsCoupon,
  type OpsCourier,
  type OpsFlashSale,
  type OpsFlashSaleItem,
  type OpsNotification,
  type OpsOrder,
  type OpsProduct,
  type OpsReturn,
  type OpsStaffMember,
  type PiiAccessRequest,
  type ProductFormDraft,
  type PromoRules,
  type ReturnPolicy,
  type ShippingRules,
  INITIAL_PII_REQUESTS,
} from "../data/mockData";
import {
  clearAllOpsDrafts,
  clearOpsDraft,
  readMockStaffPersonaId,
  readOpsDraft,
  writeMockStaffPersonaId,
  writeOpsDraft,
} from "../data/opsDraftStorage";
import {
  authenticateStaffMock,
  authenticateStaffStep1Mock,
  createAuditEntry,
  getIdleTimeoutConfig,
  grantPiiBreakGlassMock,
  isOpsMockMode,
  validatePiiBreakGlassRequest,
  verifyStaffSecondFactorMock,
} from "../services/opsApi";
import { openOpsEventStream, opsLiveApi, type LivePiiGrant, type LiveStaffProfile } from "../services/liveClient";

function mapLiveStaff(staff: LiveStaffProfile): OpsStaffMember {
  return {
    id: staff.id,
    fullName: staff.fullName,
    username: staff.username ?? staff.email.split("@")[0] ?? "",
    email: staff.email,
    role: staff.role,
    status: staff.status === "pending_verification" ? "pending_verification" : "active",
    emailVerified: staff.emailVerified,
    totpEnabled: staff.totpEnabled,
    themePreference: staff.themePreference,
    idleTimeoutMinutes: staff.idleTimeoutMinutes === 15 ? 15 : 30,
    suspended: staff.status === "suspended",
    presenceStatus: staff.presenceStatus,
    lastSeenAt: staff.lastSeenAt ?? new Date().toISOString(),
    activeChatsCount: 0,
  };
}

function mapOrderBucket(status: string): OpsOrder["bucket"] {
  if (status === "pending_payment") return "pending_payment";
  if (status === "paid") return "not_processed";
  if (status === "packing") return "packing";
  if (status === "shipped") return "shipping";
  if (status === "delivered") return "delivered";
  return "cancelled";
}

function mapLiveOrderRow(o: Record<string, unknown>): OpsOrder {
  const status = String(o.status ?? "pending_payment") as OpsOrder["status"];
  const total = Number(o.totalPaymentIdr ?? 0);
  const firstItem = Array.isArray(o.items) ? (o.items[0] as Record<string, unknown> | undefined) : undefined;
  return {
    orderToken: String(o.orderToken ?? ""),
    lookupCode: String(o.lookupCode ?? ""),
    customerName: String(o.customerName ?? "Customer"),
    customerEmail: String(o.customerEmail ?? "Protected"),
    customerPhone: String(o.customerPhone ?? "Protected"),
    province: String(o.shippingProvince ?? "DKI Jakarta"),
    address: String(o.streetAddress ?? o.shippingProvince ?? "View detail for shipping address"),
    coordinates: {
      lat: Number(o.latitude ?? -6.2297),
      lng: Number(o.longitude ?? 106.8091),
    },
    productName: String(firstItem?.productName ?? firstItem?.name ?? "Sneaker Order"),
    skuBaseCode: String(firstItem?.sku ?? "AUS-ORDER"),
    colorway: String(firstItem?.colorway ?? "—"),
    sizeEu: Number(firstItem?.sizeEu ?? 42),
    qty: Number(firstItem?.quantity ?? firstItem?.qty ?? 1),
    image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    courierName: String(o.courierName ?? "JNE"),
    courierTier: String(o.courierTier ?? "REG"),
    awb: typeof o.awb === "string" ? o.awb : null,
    paymentChannel: String(o.paymentChannel ?? "qris"),
    paymentStatus: typeof o.paymentStatus === "string" ? o.paymentStatus : undefined,
    status,
    bucket: mapOrderBucket(status),
    subtotalIdr: Number(o.subtotalIdr ?? total),
    discountIdr: Number(o.discountAmountIdr ?? o.discountIdr ?? 0),
    couponCode: typeof o.couponCode === "string" && o.couponCode.trim() ? o.couponCode : null,
    isFlashSale: Boolean(o.isFlashSale),
    flashSaleTitle: typeof o.flashSaleTitle === "string" ? o.flashSaleTitle : null,
    flashSaleDiscountPercent:
      typeof o.flashSaleDiscountPercent === "number" ? o.flashSaleDiscountPercent : null,
    flashSaleSavingsIdr: Number(o.flashSaleSavingsIdr ?? 0),
    shippingFeeIdr: Number(o.shippingFeeIdr ?? 0),
    serviceChargeIdr: Number(o.serviceChargeIdr ?? 0),
    taxIdr: Number(o.taxIdr ?? 0),
    totalIdr: total,
    createdAt: String(o.createdAt ?? new Date().toISOString()),
    notes: String(o.customerNotes ?? o.notes ?? ""),
    linkedReturnCode: typeof o.linkedReturnCode === "string" ? o.linkedReturnCode : null,
    linkedReturnType:
      o.linkedReturnType === "size_exchange" || o.linkedReturnType === "return"
        ? o.linkedReturnType
        : null,
    linkedReturnStatus: typeof o.linkedReturnStatus === "string" ? o.linkedReturnStatus : null,
    linkedTicketCode: typeof o.linkedTicketCode === "string" ? o.linkedTicketCode : null,
    hasActiveTicketReview: Boolean(o.hasActiveTicketReview),
    canRefundViaTicket: Boolean(o.canRefundViaTicket),
    timeline: [],
  };
}

function mapLiveGrantToRequest(g: LivePiiGrant): PiiAccessRequest {
  return {
    id: g.id,
    requestedByName: g.requestedByManagerId,
    requestedByEmail: "",
    scope: g.scope,
    targetCustomerId: g.targetCustomerId ?? undefined,
    reason: g.reason,
    durationMinutes: g.durationMinutes,
    status: g.status === "active" ? "approved" : g.status === "pending" ? "pending" : "revoked",
    createdAt: g.createdAt,
  };
}

export type StaffAuthStatus = "checking" | "authenticated" | "unauthenticated";

interface OpsContextValue {
  liveMode: boolean;
  authStatus: StaffAuthStatus;
  staffUser: OpsStaffMember | null;
  role: StaffRole;
  usedTotpCodes: string[];
  usedBackupCodes: string[];
  signIn: (input: {
    email: string;
    password: string;
    totpOrBackup: string;
  }) => ReturnType<typeof authenticateStaffMock>;
  signInStep1: (input: {
    identifier: string;
    password: string;
  }) => ReturnType<typeof authenticateStaffStep1Mock>;
  signInStep2Totp: (input: {
    staff: OpsStaffMember;
    totpOrBackup: string;
  }) => ReturnType<typeof verifyStaffSecondFactorMock>;
  totpReminderDismissed: boolean;
  dismissTotpReminder: () => void;
  totpSetupModalOpen: boolean;
  openTotpSetupModal: () => void;
  closeTotpSetupModal: () => void;
  hydrateLiveStaff: (staff: LiveStaffProfile) => void;
  refreshOrders: () => Promise<void>;
  refreshProducts: () => Promise<void>;
  refreshReturns: () => Promise<void>;
  refreshCoupons: () => Promise<void>;
  refreshCouriers: () => Promise<void>;
  refreshFlashSales: () => Promise<void>;
  refreshCatalogAttributes: () => Promise<void>;
  refreshStaffList: (devMode?: boolean) => Promise<void>;
  refreshPiiGrants: () => Promise<void>;
  refreshFeeConfig: () => Promise<void>;
  switchSimulatedRole: (role: StaffRole) => void;
  signOut: (reason?: "manual" | "idle_timeout") => void;
  completeEmailVerify: (email: string) => void;
  completeTotpSetup: (email: string) => void;

  // Idle timeout (FR-05)
  idleWarningOpen: boolean;
  idleSecondsLeft: number;
  idleTimeoutMinutes: 15 | 30;
  triggerIdleWarningNow: () => void;
  staySignedIn: () => void;
  expireSessionNow: () => void;

  // Stateful domain stores
  orders: OpsOrder[];
  replaceOrder: (order: OpsOrder, audit: AuditLogEntry) => void;
  logOrderPiiViewed: (orderLookupCode: string) => void;

  products: OpsProduct[];
  upsertProduct: (product: OpsProduct, audit: AuditLogEntry) => void;
  importProductsBatch: (products: OpsProduct[], audit: AuditLogEntry) => void;
  productDraft: ProductFormDraft;
  updateProductDraft: (patch: Partial<ProductFormDraft>) => void;
  resetProductDraft: () => void;

  returns: OpsReturn[];
  updateReturn: (req: OpsReturn, audit: AuditLogEntry) => void;
  createReturn: (req: OpsReturn, audit: AuditLogEntry) => void;
  returnPolicy: ReturnPolicy;
  saveReturnPolicy: (policy: ReturnPolicy, audit: AuditLogEntry) => void;

  coupons: OpsCoupon[];
  saveCoupon: (coupon: OpsCoupon, audit: AuditLogEntry) => void;
  couponSettings: CouponSettings;
  saveCouponSettings: (settings: CouponSettings, audit: AuditLogEntry) => void;

  couriers: OpsCourier[];
  saveCourier: (courier: OpsCourier, audit: AuditLogEntry) => void;
  courierApiConfigs: Record<string, CourierApiConfigDto>;
  saveCourierApiConfig: (config: CourierApiConfigDto, audit: AuditLogEntry) => void;
  shippingRules: ShippingRules;
  saveShippingRules: (settings: ShippingRules, audit: AuditLogEntry) => void;
  defaultShoeBox: DefaultShoeBox;
  saveDefaultShoeBox: (box: DefaultShoeBox, audit: AuditLogEntry) => void;

  flashSales: OpsFlashSale[];
  flashSaleKpis: {
    liveNow: number;
    maxConcurrentSlots: number;
    scheduled: number;
    paused: number;
    ended: number;
    drafts: number;
    promoOrders: number;
    promoRevenueIdr: number;
  };
  saveFlashSale: (promo: OpsFlashSale, audit: AuditLogEntry) => void;
  promoRules: PromoRules;
  savePromoRules: (settings: PromoRules, audit: AuditLogEntry) => void;

  catalogAttributes: CatalogAttribute[];
  saveCatalogAttribute: (attr: CatalogAttribute, audit: AuditLogEntry) => void;
  toggleCatalogAttribute: (id: string, isActive: boolean, audit: AuditLogEntry) => void;

  chatThreads: OpsChatThread[];
  chatReplyDraft: string;
  setChatReplyDraft: (text: string) => void;
  sendNamedStaffReply: (threadId: string, text: string) => void;

  staffList: OpsStaffMember[];
  applyStaffMutation: (params: {
    audit: AuditLogEntry;
    createdStaff?: OpsStaffMember;
    targetEmail?: string;
    patch?: Partial<OpsStaffMember>;
  }) => void;

  feeConfig: FeeConfig;
  setFeeConfigWithAudit: (next: FeeConfig, audit: AuditLogEntry) => void;

  // PII Break-Glass (FR-24)
  piiRequests: PiiAccessRequest[];
  piiGrant: ActivePiiGrant | null;
  piiRemainingLabel: string;
  submitPiiRequest: (input: {
    scope: PiiAccessScope;
    targetCustomerId?: string;
    reason: string;
    durationMinutes: number;
  }) => { ok: true } | { ok: false; error: string };
  grantPiiAccess: (input: {
    scope: PiiAccessScope;
    durationMinutes: number;
    targetCustomerId?: string;
    typedConfirmationToken: string;
    totpCode: string;
    requestId?: string;
  }) => { ok: true } | { ok: false; error: string };
  revokePiiAccess: () => void;
  denyPiiRequest: (requestId: string, reviewNote: string) => void;
  revokePiiRequest: (requestId: string) => void;
  logPiiRecordViewed: (customerId: string, customerName: string) => void;

  // Append-only audit logs & role-scoped notifications
  auditLogs: AuditLogEntry[];
  appendAudit: (entry: AuditLogEntry) => void;

  notifications: OpsNotification[];
  visibleNotifications: OpsNotification[];
  unreadNotificationsCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
}

const OpsContext = createContext<OpsContextValue | null>(null);

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function OpsProvider({ children }: { children: ReactNode }) {
  const liveMode = !isOpsMockMode();
  const [staffList, setStaffList] = useState<OpsStaffMember[]>(
    liveMode ? [] : INITIAL_OPS_STAFF
  );
  const [staffUserId, setStaffUserId] = useState<string | null>(() =>
    isOpsMockMode() ? readMockStaffPersonaId() : null
  );
  const [liveAuthResolved, setLiveAuthResolved] = useState(!liveMode);
  const [usedTotpCodes, setUsedTotpCodes] = useState<string[]>([]);
  const [usedBackupCodes, setUsedBackupCodes] = useState<string[]>([]);

  const staffUser = useMemo(
    () =>
      staffUserId
        ? staffList.find((s) => s.id === staffUserId) ?? null
        : null,
    [staffList, staffUserId]
  );
  // Key effects and callbacks on stable primitives so staffList refreshes never trigger re-fetch/SSE storms.
  const staffId = staffUser?.id ?? null;
  const staffRole = staffUser?.role ?? null;

  const authStatus: StaffAuthStatus = !liveAuthResolved
    ? "checking"
    : staffUser
      ? "authenticated"
      : "unauthenticated";
  const role: StaffRole = staffUser?.role ?? "ordinary_admin";
  const idleCfg = getIdleTimeoutConfig(role);

  const [orders, setOrders] = useState<OpsOrder[]>(liveMode ? [] : OPS_ORDERS);
  const [products, setProducts] = useState<OpsProduct[]>(() => {
    if (liveMode) return [];
    const nowMs = Date.now();
    const dayOffsets = [2, 5, 1, 11, 19, 25, 42, 58, 34, 7, 14, 48, 3, 22, 65, 9];
    return SEED_PRODUCTS.map((p, idx) => {
      const daysAgo = dayOffsets[idx % dayOffsets.length] ?? idx * 3;
      const iso = new Date(nowMs - daysAgo * 86_400_000 - (idx % 5) * 3_600_000).toISOString();
      return { ...p, createdAt: iso, updatedAt: iso };
    });
  });
  const [returns, setReturns] = useState<OpsReturn[]>(liveMode ? [] : OPS_RETURNS);
  const [returnPolicy, setReturnPolicy] = useState<ReturnPolicy>(DEFAULT_RETURN_POLICY);
  const [coupons, setCoupons] = useState<OpsCoupon[]>(liveMode ? [] : SEED_COUPONS);
  const [couponSettings, setCouponSettings] = useState<CouponSettings>(DEFAULT_COUPON_SETTINGS);
  const [couriers, setCouriers] = useState<OpsCourier[]>(() =>
    liveMode
      ? []
      : SEED_COURIERS.map((c) => ({
          ...c,
          storefrontStatus: c.storefrontStatus ?? "live",
          deletedAt: null,
          unpublishedChanges: null,
          externalApiSummary: {
            apiEnabled: false,
            provider: null,
            lastTestStatus: null,
          },
        }))
  );
  const [courierApiConfigs, setCourierApiConfigs] = useState<Record<string, CourierApiConfigDto>>(
    {}
  );
  const [shippingRules, setShippingRules] = useState<ShippingRules>(DEFAULT_SHIPPING_RULES);
  const [defaultShoeBox, setDefaultShoeBox] = useState<DefaultShoeBox>(DEFAULT_SHOE_BOX);
  const [flashSales, setFlashSales] = useState<OpsFlashSale[]>(
    liveMode ? [] : INITIAL_OPS_FLASH_SALES
  );
  const [flashSaleKpis, setFlashSaleKpis] = useState({
    liveNow: 0,
    maxConcurrentSlots: 3,
    scheduled: 0,
    paused: 0,
    ended: 0,
    drafts: 0,
    promoOrders: 0,
    promoRevenueIdr: 0,
  });
  const [promoRules, setPromoRules] = useState<PromoRules>(DEFAULT_PROMO_RULES);
  const [catalogAttributes, setCatalogAttributes] = useState<CatalogAttribute[]>(
    liveMode ? [] : INITIAL_CATALOG_ATTRIBUTES
  );
  const [chatThreads, setChatThreads] = useState<OpsChatThread[]>(
    liveMode ? [] : INITIAL_OPS_CHAT_THREADS
  );
  const [feeConfig, setFeeConfig] = useState<FeeConfig>(SEED_FEE_CONFIG);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(
    liveMode ? [] : AUDIT_LOGS
  );
  const [notifications, setNotifications] = useState<OpsNotification[]>(
    liveMode ? [] : INITIAL_OPS_NOTIFICATIONS
  );
  const [piiRequests, setPiiRequests] = useState<PiiAccessRequest[]>(
    liveMode ? [] : INITIAL_PII_REQUESTS
  );
  const [piiGrant, setPiiGrant] = useState<ActivePiiGrant | null>(null);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  // Non-sensitive refresh-safe drafts (FR-06)
  const [productDraft, setProductDraft] = useState<ProductFormDraft>(() =>
    readOpsDraft<ProductFormDraft>("productForm", EMPTY_PRODUCT_DRAFT)
  );
  const [chatReplyDraft, setChatReplyDraft] = useState<string>(() =>
    readOpsDraft<string>("chatReplyDraft", "")
  );

  // Idle timeout warning simulation state (FR-05)
  const [idleWarningOpen, setIdleWarningOpen] = useState(false);
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(120);
  // Per-visit TOTP reminder dismissal (resets on every login / reload while totpEnabled === false)
  const [totpReminderDismissed, setTotpReminderDismissed] = useState(false);
  const [totpSetupModalOpen, setTotpSetupModalOpen] = useState(false);

  useEffect(() => {
    writeOpsDraft("productForm", productDraft);
  }, [productDraft]);

  useEffect(() => {
    writeOpsDraft("chatReplyDraft", chatReplyDraft);
  }, [chatReplyDraft]);

  const appendAudit = useCallback((entry: AuditLogEntry) => {
    setAuditLogs((prev) => [entry, ...prev]);
  }, []);

  // Countdown for active PII Break-Glass grant + automatic expiry
  useEffect(() => {
    if (!piiGrant?.active) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowTickMs(now);
      if (now >= piiGrant.expiresAtMs) {
        setPiiGrant(null);
        setAuditLogs((prev) => [
          createAuditEntry(
            "governance",
            "PII_ACCESS_EXPIRED",
            { fullName: "System Worker", role: "developer" },
            piiGrant.scope,
            "Manager PII Vault: unlocked",
            "Auto-expired at TTL boundary"
          ),
          ...prev,
        ]);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [piiGrant]);

  const piiRemainingLabel = useMemo(() => {
    if (!piiGrant?.active) return "00:00";
    const secs = Math.max(0, Math.floor((piiGrant.expiresAtMs - nowTickMs) / 1000));
    return formatCountdown(secs);
  }, [piiGrant, nowTickMs]);

  const hydrateLiveStaff = useCallback((staff: LiveStaffProfile) => {
    const mapped = mapLiveStaff(staff);
    setStaffList((prev) =>
      prev.some((s) => s.id === staff.id)
        ? prev.map((s) => (s.id === staff.id ? { ...s, ...mapped } : s))
        : [mapped, ...prev]
    );
    setStaffUserId((prevId) => {
      if (prevId !== staff.id) {
        setTotpReminderDismissed(false);
      }
      return staff.id;
    });
    setLiveAuthResolved(true);
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!liveMode) return;
    const res = await opsLiveApi.listOrders({ pageSize: 50 });
    setOrders(res.orders.map(mapLiveOrderRow));
  }, [liveMode]);

  const refreshProducts = useCallback(async () => {
    if (!liveMode) return;
    const res = await opsLiveApi.listProducts();
    setProducts(res.products as unknown as OpsProduct[]);
  }, [liveMode]);

  const refreshReturns = useCallback(async () => {
    if (!liveMode) return;
    const [res, polRes] = await Promise.all([
      opsLiveApi.listReturns(),
      opsLiveApi.getReturnPolicy().catch(() => null),
    ]);
    if (polRes?.policy) setReturnPolicy(polRes.policy);
    setReturns(
      res.returns.map((r) => ({
        id: String(r.id ?? ""),
        code: String(r.requestCode ?? ""),
        orderCode: String(r.orderLookupCode ?? ""),
        customerName: "Protected",
        province: String(r.shippingProvince ?? "DKI Jakarta"),
        type: r.requestType === "refund" ? "refund" : "size_exchange",
        item: r.sizeEu
          ? `${String(r.productName ?? "Order Item")} (EU ${String(r.sizeEu)})`
          : String(r.productName ?? r.orderItemId ?? "Order Item"),
        image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
        reason: String(r.reason ?? ""),
        status: (r.status === "approved" ||
          r.status === "rejected" ||
          r.status === "completed" ||
          r.status === "in_transit"
          ? r.status
          : r.status === "return_shipped" || r.status === "replacement_shipped"
            ? "in_transit"
            : "pending_review") as OpsReturn["status"],
        customerReturnAwb: typeof r.customerReturnAwb === "string" ? r.customerReturnAwb : null,
        replacementAwb: typeof r.replacementAwb === "string" ? r.replacementAwb : null,
        createdAt: String(r.createdAt ?? new Date().toISOString()),
      }))
    );
  }, [liveMode]);

  const refreshCoupons = useCallback(async () => {
    if (!liveMode) return;
    const [res, settingsRes] = await Promise.all([
      opsLiveApi.listCoupons(),
      opsLiveApi.getCouponSettings().catch(() => null),
    ]);
    if (settingsRes?.settings) setCouponSettings(settingsRes.settings);
    setCoupons(res.coupons as unknown as OpsCoupon[]);
  }, [liveMode]);

  const refreshCouriers = useCallback(async () => {
    if (!liveMode) return;
    const [res, rulesRes, boxRes] = await Promise.all([
      opsLiveApi.listCouriers(),
      opsLiveApi.getShippingRules().catch(() => null),
      opsLiveApi.getDefaultShoeBox().catch(() => null),
    ]);
    if (rulesRes?.settings) setShippingRules(rulesRes.settings);
    if (boxRes?.defaultShoeBox) setDefaultShoeBox(boxRes.defaultShoeBox);
    setCouriers(res.couriers as unknown as OpsCourier[]);
  }, [liveMode]);

  const refreshCatalogAttributes = useCallback(async () => {
    if (!liveMode) return;
    const res = await opsLiveApi.listCatalogAttributes();
    setCatalogAttributes(res.attributes);
  }, [liveMode]);

  const refreshFlashSales = useCallback(async () => {
    if (!liveMode) return;
    const [res, rulesRes] = await Promise.all([
      opsLiveApi.listFlashSales(),
      opsLiveApi.getPromoRules().catch(() => null),
    ]);
    if (res.promoRules) setPromoRules(res.promoRules);
    else if (rulesRes?.settings) setPromoRules(rulesRes.settings);
    if (res.kpis) setFlashSaleKpis(res.kpis);
    setFlashSales(
      res.flashSales.map((f) => ({
        id: String(f.id ?? ""),
        promoSlug: String(f.promoSlug ?? ""),
        title: String(f.title ?? ""),
        subtitle: typeof f.subtitle === "string" ? f.subtitle : String(f.bannerSubtitle ?? ""),
        bannerSubtitle: String(f.bannerSubtitle ?? f.subtitle ?? ""),
        bannerUrl: typeof f.bannerUrl === "string" ? f.bannerUrl : (typeof f.bannerImagePath === "string" ? f.bannerImagePath : null),
        promoBannerUrl: typeof f.promoBannerUrl === "string" ? f.promoBannerUrl : (typeof f.bannerUrl === "string" ? f.bannerUrl : null),
        showOnHomepage: typeof f.showOnHomepage === "boolean" ? f.showOnHomepage : true,
        pricingMode: f.pricingMode === "per_shoe_price" ? "per_shoe_price" : "uniform_percent",
        perCustomerLimit: typeof f.perCustomerLimit === "number" ? f.perCustomerLimit : null,
        isDraft: Boolean(f.isDraft),
        campaignType:
          f.campaignType === "promo_banner" || f.campaignType === "seasonal_drop"
            ? f.campaignType
            : "flash_sale",
        discountType: "percentage",
        discountValue: Number(f.discountPercent ?? 0),
        startsAt: String(f.startsAt ?? new Date().toISOString()),
        endsAt: String(f.endsAt ?? new Date().toISOString()),
        status: (f.status === "active" || f.status === "ended" || f.status === "cancelled"
          ? f.status
          : "scheduled") as OpsFlashSale["status"],
        effectiveStatus: (f.effectiveStatus === "draft" ||
        f.effectiveStatus === "live" ||
        f.effectiveStatus === "active" ||
        f.effectiveStatus === "paused" ||
        f.effectiveStatus === "ended" ||
        f.effectiveStatus === "cancelled"
          ? f.effectiveStatus
          : "scheduled") as OpsFlashSale["effectiveStatus"],
        isActive: f.status === "active" && !f.isPaused && !f.isDraft,
        isPaused: Boolean(f.isPaused),
        attributedRevenueIdr: Number(f.attributedRevenueIdr ?? 0),
        promoOrderCount: Number(f.promoOrderCount ?? 0),
        pairStockTotal: Number(f.pairStockTotal ?? 0),
        targetProductIds: Array.isArray(f.productIds)
          ? (f.productIds as string[])
          : Array.isArray(f.targetProductIds)
            ? (f.targetProductIds as string[])
            : [],
        items: Array.isArray(f.items) ? (f.items as OpsFlashSaleItem[]) : [],
      }))
    );
  }, [liveMode]);

  const refreshStaffList = useCallback(
    async (devMode = false) => {
      if (!liveMode) return;
      const res = await opsLiveApi.listStaff(devMode);
      const mapped = res.staff.map(mapLiveStaff);
      setStaffList((prev) => {
        const current = prev.find((s) => s.id === staffUserId);
        const byId = new Map(mapped.map((m) => [m.id, m]));
        if (current && !byId.has(current.id)) byId.set(current.id, current);
        return [...byId.values()];
      });
    },
    [liveMode, staffUserId]
  );

  const refreshPiiGrants = useCallback(async () => {
    if (!liveMode || !staffId || !staffRole || staffRole === "ordinary_admin") return;
    const res = await opsLiveApi.listPiiGrants(staffRole === "developer");
    setPiiRequests(res.grants.map(mapLiveGrantToRequest));
    const active = res.grants.find(
      (g) => g.status === "active" && g.expiresAt && Date.parse(g.expiresAt) > Date.now()
    );
    if (active && active.expiresAt) {
      setPiiGrant({
        active: true,
        grantId: active.id,
        scope: active.scope,
        targetCustomerId: active.targetCustomerId ?? undefined,
        grantedBy: active.approvedByDeveloperId ?? "Developer",
        grantedAt: active.grantedAt ?? active.createdAt,
        expiresAtMs: Date.parse(active.expiresAt),
      });
    } else {
      setPiiGrant(null);
    }
  }, [liveMode, staffId, staffRole]);

  const refreshFeeConfig = useCallback(async () => {
    if (!liveMode || !staffId || staffRole !== "developer") return;
    const res = await opsLiveApi.getFeeConfig();
    setFeeConfig(res.feeConfig);
  }, [liveMode, staffId, staffRole]);

  // Live mode: hydrate staff session from HttpOnly SameSite=Strict aus_staff cookie
  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    const controller = new AbortController();
    opsLiveApi
      .getMe(controller.signal)
      .then(({ staff }) => {
        if (!active) return;
        hydrateLiveStaff(staff);
      })
      .catch(() => {
        if (!active) return;
        setStaffUserId(null);
      })
      .finally(() => {
        if (active) setLiveAuthResolved(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [liveMode, hydrateLiveStaff]);

  // Live mode: coordinated boot hydration (capped concurrency to avoid HTTP/1.1 6-socket starvation) + deferred SSE + 60s heartbeat
  useEffect(() => {
    if (!liveMode || !staffId || !staffRole) return;
    let cancelled = false;
    let closeStream: (() => void) | null = null;

    const refreshNotifications = () =>
      opsLiveApi
        .getNotifications()
        .then((res) => {
          if (cancelled) return;
          setNotifications(
            res.notifications.map((n) => ({
              id: n.id,
              audience: [staffRole],
              category: n.category ?? "orders",
              title: n.title,
              body: n.body,
              at: n.createdAt,
              unread: !n.isRead,
              href: n.linkPath ?? "/admin/dashboard",
            }))
          );
        })
        .catch(() => undefined);

    const refreshChats = () =>
      opsLiveApi
        .listChats()
        .then((res) => {
          if (cancelled) return;
          setChatThreads(
            res.threads.map((t) => {
              const topic: OpsChatThread["topic"] =
                t.topic === "product_inquiry" || t.topic === "order_support"
                  ? t.topic
                  : "general_help";
              return {
                id: t.id,
                customerName: t.customerName,
                topic,
                subject:
                  t.orderLookupCode
                    ? `Order ${t.orderLookupCode}`
                    : topic === "product_inquiry"
                      ? "Product inquiry"
                      : "General support",
                status: (t.status === "waiting_customer" || t.status === "resolved"
                  ? t.status
                  : "open") as OpsChatThread["status"],
                unreadCount: t.status === "open" ? 1 : 0,
                orderLookupCode: t.orderLookupCode ?? undefined,
                messages: t.lastMessage
                  ? [
                      {
                        id: `last_${t.id}`,
                        senderRole:
                          t.lastSenderType === "auto_reply"
                            ? "auto_reply"
                            : t.lastSenderType === "staff"
                              ? "staff"
                              : "customer",
                        senderName:
                          t.lastSenderType === "auto_reply"
                            ? "Auto-Reply"
                            : (t.lastSenderName ?? t.customerName),
                        isAutoReply: t.lastSenderType === "auto_reply",
                        at: t.lastMessageAt,
                        text: t.lastMessage,
                      },
                    ]
                  : [],
              };
            })
          );
        })
        .catch(() => undefined);

    const runBoot = async () => {
      const batches: Array<Array<() => Promise<unknown>>> = [
        [() => opsLiveApi.heartbeat("online"), refreshNotifications, refreshChats],
        [refreshOrders, refreshProducts, refreshCatalogAttributes],
        [refreshReturns, refreshCoupons, refreshCouriers],
      ];
      if (staffRole === "admin_manager" || staffRole === "developer") {
        batches.push([
          refreshFlashSales,
          () => refreshStaffList(staffRole === "developer"),
          refreshPiiGrants,
        ]);
      }
      if (staffRole === "developer") {
        batches.push([refreshFeeConfig]);
      }

      for (const batch of batches) {
        if (cancelled) return;
        await Promise.allSettled(batch.map((fn) => fn()));
      }
      if (cancelled) return;
      closeStream = openOpsEventStream({
        onNotification: () => {
          void refreshNotifications();
        },
        onChatMessage: () => {
          void refreshChats();
        },
      });
    };

    void runBoot();
    const hb = window.setInterval(() => {
      void opsLiveApi.heartbeat("online").catch(() => undefined);
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(hb);
      closeStream?.();
    };
  }, [
    liveMode,
    staffId,
    staffRole,
    refreshOrders,
    refreshProducts,
    refreshCatalogAttributes,
    refreshReturns,
    refreshCoupons,
    refreshCouriers,
    refreshFlashSales,
    refreshStaffList,
    refreshPiiGrants,
    refreshFeeConfig,
  ]);

  const signOut = useCallback(
    (reason: "manual" | "idle_timeout" = "manual") => {
      if (liveMode) {
        void opsLiveApi.logout().catch(() => undefined);
      }
      if (staffUser) {
        appendAudit(
          createAuditEntry(
            "accounts",
            reason === "idle_timeout" ? "SESSION_IDLE_TIMEOUT" : "STAFF_LOGOUT",
            staffUser,
            staffUser.email,
            "presence: online",
            reason === "idle_timeout"
              ? `Revoked after ${getIdleTimeoutConfig(staffUser.role).timeoutMinutes}m inactivity; drafts cleared`
              : "presence: offline; drafts cleared"
          )
        );
        setStaffList((prev) =>
          prev.map((s) =>
            s.id === staffUser.id
              ? { ...s, presenceStatus: "offline", lastSeenAt: new Date().toISOString() }
              : s
          )
        );
      }
      setIdleWarningOpen(false);
      setIdleSecondsLeft(120);
      setTotpReminderDismissed(false);
      setTotpSetupModalOpen(false);
      setStaffUserId(null);
      if (!liveMode) {
        writeMockStaffPersonaId(null);
      }
      clearAllOpsDrafts();
      setProductDraft(EMPTY_PRODUCT_DRAFT);
      setChatReplyDraft("");
    },
    [appendAudit, liveMode, staffUser]
  );

  // Idle warning countdown ticks once open; auto-logs out at 00:00
  useEffect(() => {
    if (!idleWarningOpen || !staffId) return;
    const id = window.setInterval(() => {
      setIdleSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [idleWarningOpen, staffId]);

  useEffect(() => {
    if (idleWarningOpen && idleSecondsLeft === 0 && staffId) {
      signOut("idle_timeout");
    }
  }, [idleWarningOpen, idleSecondsLeft, staffId, signOut]);

  // Real inactivity timer scaled by role (30m Basic Admin / 30m Manager / 15m Developer)
  useEffect(() => {
    if (!staffId || idleWarningOpen) return;
    const warnMs = idleCfg.warningAtMinutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      setIdleSecondsLeft(120);
      setIdleWarningOpen(true);
      setStaffList((prev) =>
        prev.map((s) =>
          s.id === staffId ? { ...s, presenceStatus: "idle" } : s
        )
      );
    }, warnMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIdleSecondsLeft(120);
        setIdleWarningOpen(true);
      }, warnMs);
    };

    const events = ["pointerdown", "keydown"] as const;
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [staffId, idleWarningOpen, idleCfg.warningAtMinutes]);

  const triggerIdleWarningNow = useCallback(() => {
    if (!staffUser) return;
    setIdleSecondsLeft(120);
    setIdleWarningOpen(true);
    setStaffList((prev) =>
      prev.map((s) =>
        s.id === staffUser.id ? { ...s, presenceStatus: "idle" } : s
      )
    );
  }, [staffUser]);

  const staySignedIn = useCallback(() => {
    setIdleWarningOpen(false);
    setIdleSecondsLeft(120);
    if (staffUser) {
      setStaffList((prev) =>
        prev.map((s) =>
          s.id === staffUser.id
            ? { ...s, presenceStatus: "online", lastSeenAt: new Date().toISOString() }
            : s
        )
      );
    }
  }, [staffUser]);

  const expireSessionNow = useCallback(() => {
    signOut("idle_timeout");
  }, [signOut]);

  const signInStep1 = useCallback(
    (input: { identifier: string; password: string }) => {
      const res = authenticateStaffStep1Mock({
        identifier: input.identifier,
        password: input.password,
        staffList,
      });
      if (!res.ok) return res;
      if (!res.mfaRequired) {
        setStaffUserId(res.staff.id);
        writeMockStaffPersonaId(res.staff.id);
        setIdleWarningOpen(false);
        setIdleSecondsLeft(120);
        setTotpReminderDismissed(false);
        setTotpSetupModalOpen(false);
        setStaffList((prev) =>
          prev.map((s) =>
            s.id === res.staff.id
              ? { ...s, presenceStatus: "online", lastSeenAt: new Date().toISOString() }
              : s
          )
        );
        appendAudit(
          createAuditEntry(
            "accounts",
            "STAFF_LOGIN",
            res.staff,
            res.staff.email,
            "presence: offline",
            "presence: online (TOTP not yet enrolled)"
          )
        );
      }
      return res;
    },
    [staffList, appendAudit]
  );

  const signInStep2Totp = useCallback(
    (input: { staff: OpsStaffMember; totpOrBackup: string }) => {
      const res = verifyStaffSecondFactorMock({
        totpOrBackup: input.totpOrBackup,
        usedTotpCodes,
        usedBackupCodes,
      });
      if (!res.ok) return res;
      if (res.consumedTotp) {
        setUsedTotpCodes((prev) => [...prev, res.consumedTotp!]);
      }
      if (res.consumedBackup) {
        setUsedBackupCodes((prev) => [...prev, res.consumedBackup!]);
      }
      setStaffUserId(input.staff.id);
      writeMockStaffPersonaId(input.staff.id);
      setIdleWarningOpen(false);
      setIdleSecondsLeft(120);
      setTotpReminderDismissed(false);
      setTotpSetupModalOpen(false);
      setStaffList((prev) =>
        prev.map((s) =>
          s.id === input.staff.id
            ? { ...s, presenceStatus: "online", lastSeenAt: new Date().toISOString() }
            : s
        )
      );
      appendAudit(
        createAuditEntry(
          "accounts",
          "STAFF_LOGIN",
          input.staff,
          input.staff.email,
          "presence: offline",
          "presence: online (TOTP verified)"
        )
      );
      return res;
    },
    [usedTotpCodes, usedBackupCodes, appendAudit]
  );

  const dismissTotpReminder = useCallback(() => {
    setTotpReminderDismissed(true);
  }, []);

  const openTotpSetupModal = useCallback(() => {
    setTotpSetupModalOpen(true);
  }, []);

  const closeTotpSetupModal = useCallback(() => {
    setTotpSetupModalOpen(false);
  }, []);

  const signIn = useCallback(
    (input: { email: string; password: string; totpOrBackup: string }) => {
      const res = authenticateStaffMock({
        ...input,
        staffList,
        usedTotpCodes,
        usedBackupCodes,
      });
      if (!res.ok) return res;
      if (res.consumedTotp) {
        setUsedTotpCodes((prev) => [...prev, res.consumedTotp!]);
      }
      if (res.consumedBackup) {
        setUsedBackupCodes((prev) => [...prev, res.consumedBackup!]);
      }
      setStaffUserId(res.staff.id);
      writeMockStaffPersonaId(res.staff.id);
      setIdleWarningOpen(false);
      setIdleSecondsLeft(120);
      setStaffList((prev) =>
        prev.map((s) =>
          s.id === res.staff.id
            ? { ...s, presenceStatus: "online", lastSeenAt: new Date().toISOString() }
            : s
        )
      );
      appendAudit(
        createAuditEntry(
          "accounts",
          "STAFF_LOGIN",
          res.staff,
          res.staff.email,
          "presence: offline",
          "presence: online (TOTP verified)"
        )
      );
      return res;
    },
    [staffList, usedTotpCodes, usedBackupCodes, appendAudit]
  );

  const switchSimulatedRole = useCallback(
    (nextRole: StaffRole) => {
      const persona = staffList.find(
        (s) => s.role === nextRole && s.emailVerified && s.totpEnabled && !s.suspended
      );
      if (!persona) return;
      setStaffUserId(persona.id);
      writeMockStaffPersonaId(persona.id);
      setIdleWarningOpen(false);
      setIdleSecondsLeft(120);
    },
    [staffList]
  );

  const completeEmailVerify = useCallback((email: string) => {
    const normalized = email.trim().toLowerCase();
    setStaffList((prev) =>
      prev.map((s) =>
        s.email.toLowerCase() === normalized ? { ...s, emailVerified: true } : s
      )
    );
  }, []);

  const completeTotpSetup = useCallback(
    (email: string) => {
      const normalized = email.trim().toLowerCase();
      const target = staffList.find((s) => s.email.toLowerCase() === normalized);
      setStaffList((prev) =>
        prev.map((s) =>
          s.email.toLowerCase() === normalized
            ? {
                ...s,
                emailVerified: true,
                totpEnabled: true,
                status: "active",
                presenceStatus: "online",
                lastSeenAt: new Date().toISOString(),
              }
            : s
        )
      );
      if (target) {
        setStaffUserId(target.id);
        writeMockStaffPersonaId(target.id);
        appendAudit(
          createAuditEntry(
            "accounts",
            "ACCOUNT_TOTP_ENABLED",
            target,
            target.email,
            "totpEnabled: false",
            "totpEnabled: true · 8 backup codes acknowledged"
          )
        );
      }
    },
    [staffList, appendAudit]
  );

  const replaceOrder = useCallback(
    (updated: OpsOrder, audit: AuditLogEntry) => {
      setOrders((prev) =>
        prev.map((o) => (o.orderToken === updated.orderToken ? updated : o))
      );
      appendAudit(audit);
    },
    [appendAudit]
  );

  const logOrderPiiViewed = useCallback(
    (orderLookupCode: string) => {
      if (!staffUser) return;
      appendAudit(
        createAuditEntry(
          "orders",
          "ORDER_PII_VIEWED",
          staffUser,
          orderLookupCode,
          "—",
          "Viewed unmasked shipping contact & map pin"
        )
      );
    },
    [staffUser, appendAudit]
  );

  const upsertProduct = useCallback(
    (product: OpsProduct, audit: AuditLogEntry) => {
      setProducts((prev) => {
        const idx = prev.findIndex((p) => p.id === product.id);
        if (idx === -1) return [product, ...prev];
        return prev.map((p) => (p.id === product.id ? product : p));
      });
      appendAudit(audit);
    },
    [appendAudit]
  );

  const importProductsBatch = useCallback(
    (newProducts: OpsProduct[], audit: AuditLogEntry) => {
      setProducts((prev) => [...newProducts, ...prev]);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const updateProductDraft = useCallback((patch: Partial<ProductFormDraft>) => {
    setProductDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetProductDraft = useCallback(() => {
    setProductDraft(EMPTY_PRODUCT_DRAFT);
    clearOpsDraft("productForm");
  }, []);

  const updateReturn = useCallback(
    (req: OpsReturn, audit: AuditLogEntry) => {
      setReturns((prev) => prev.map((r) => (r.id === req.id ? req : r)));
      appendAudit(audit);
    },
    [appendAudit]
  );

  const createReturn = useCallback(
    (req: OpsReturn, audit: AuditLogEntry) => {
      setReturns((prev) => [req, ...prev]);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveReturnPolicy = useCallback(
    (policy: ReturnPolicy, audit: AuditLogEntry) => {
      setReturnPolicy(policy);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveCoupon = useCallback(
    (coupon: OpsCoupon, audit: AuditLogEntry) => {
      setCoupons((prev) => {
        const idx = prev.findIndex((c) => c.id === coupon.id);
        if (idx === -1) return [coupon, ...prev];
        return prev.map((c) => (c.id === coupon.id ? coupon : c));
      });
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveCouponSettings = useCallback(
    (settings: CouponSettings, audit: AuditLogEntry) => {
      setCouponSettings(settings);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveCourier = useCallback(
    (courier: OpsCourier, audit: AuditLogEntry) => {
      setCouriers((prev) => {
        const idx = prev.findIndex((c) => c.id === courier.id);
        if (idx === -1) return [...prev, courier];
        return prev.map((c) => (c.id === courier.id ? courier : c));
      });
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveCourierApiConfig = useCallback(
    (config: CourierApiConfigDto, audit: AuditLogEntry) => {
      setCourierApiConfigs((prev) => ({ ...prev, [config.courierId]: config }));
      setCouriers((prev) =>
        prev.map((c) =>
          c.id === config.courierId
            ? {
                ...c,
                externalApiSummary: {
                  apiEnabled: config.apiEnabled,
                  provider: config.provider,
                  lastTestStatus: config.lastTestStatus,
                },
              }
            : c
        )
      );
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveShippingRules = useCallback(
    (settings: ShippingRules, audit: AuditLogEntry) => {
      setShippingRules(settings);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveDefaultShoeBox = useCallback(
    (box: DefaultShoeBox, audit: AuditLogEntry) => {
      setDefaultShoeBox(box);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveFlashSale = useCallback(
    (promo: OpsFlashSale, audit: AuditLogEntry) => {
      setFlashSales((prev) => {
        const idx = prev.findIndex((f) => f.id === promo.id);
        if (idx === -1) return [promo, ...prev];
        return prev.map((f) => (f.id === promo.id ? promo : f));
      });
      appendAudit(audit);
    },
    [appendAudit]
  );

  const savePromoRules = useCallback(
    (settings: PromoRules, audit: AuditLogEntry) => {
      setPromoRules(settings);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const saveCatalogAttribute = useCallback(
    (attr: CatalogAttribute, audit: AuditLogEntry) => {
      setCatalogAttributes((prev) => {
        const idx = prev.findIndex((a) => a.id === attr.id);
        if (idx === -1) return [...prev, attr];
        return prev.map((a) => (a.id === attr.id ? attr : a));
      });
      appendAudit(audit);
    },
    [appendAudit]
  );

  const toggleCatalogAttribute = useCallback(
    (id: string, isActive: boolean, audit: AuditLogEntry) => {
      setCatalogAttributes((prev) =>
        prev.map((a) => (a.id === id ? { ...a, isActive } : a))
      );
      appendAudit(audit);
    },
    [appendAudit]
  );

  const sendNamedStaffReply = useCallback(
    (threadId: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !staffUser || staffUser.role === "developer") return;
      const roleLabel =
        staffUser.role === "admin_manager" ? "Manager" : "Staff";
      if (liveMode) {
        void opsLiveApi
          .replyToChat(threadId, trimmed)
          .then(({ message }) => {
            setChatThreads((prev) =>
              prev.map((th) =>
                th.id === threadId
                  ? {
                      ...th,
                      status: "waiting_customer",
                      unreadCount: 0,
                      messages: [
                        ...th.messages,
                        {
                          id: message.id,
                          senderRole: "staff",
                          senderName: message.senderDisplayName,
                          roleLabel:
                            message.senderRoleLabel === "Manager" ? "Manager" : "Staff",
                          at: message.createdAt,
                          text: message.body,
                        },
                      ],
                    }
                  : th
              )
            );
            setChatReplyDraft("");
            clearOpsDraft("chatReplyDraft");
          })
          .catch(() => undefined);
        return;
      }
      setChatThreads((prev) =>
        prev.map((th) =>
          th.id === threadId
            ? {
                ...th,
                status: "waiting_customer",
                unreadCount: 0,
                messages: [
                  ...th.messages,
                  {
                    id: `cmsg_${generateNonSequentialId(16)}`,
                    senderRole: "staff",
                    senderName: staffUser.fullName,
                    roleLabel,
                    at: new Date().toISOString(),
                    text: trimmed,
                  },
                ],
              }
            : th
        )
      );
      setChatReplyDraft("");
      clearOpsDraft("chatReplyDraft");
    },
    [liveMode, staffUser]
  );

  const applyStaffMutation = useCallback(
    (params: {
      audit: AuditLogEntry;
      createdStaff?: OpsStaffMember;
      targetEmail?: string;
      patch?: Partial<OpsStaffMember>;
    }) => {
      if (params.createdStaff) {
        setStaffList((prev) => [...prev, params.createdStaff!]);
      } else if (params.targetEmail && params.patch) {
        const emailLower = params.targetEmail.toLowerCase();
        setStaffList((prev) =>
          prev.map((s) =>
            s.email.toLowerCase() === emailLower ? { ...s, ...params.patch } : s
          )
        );
      }
      appendAudit(params.audit);
    },
    [appendAudit]
  );

  const setFeeConfigWithAudit = useCallback(
    (next: FeeConfig, audit: AuditLogEntry) => {
      setFeeConfig(next);
      appendAudit(audit);
    },
    [appendAudit]
  );

  const submitPiiRequest = useCallback(
    (input: {
      scope: PiiAccessScope;
      targetCustomerId?: string;
      reason: string;
      durationMinutes: number;
    }) => {
      if (!staffUser || staffUser.role !== "admin_manager") {
        return { ok: false as const, error: "Only Admin Manager submits break-glass requests." };
      }
      const parsed = validatePiiBreakGlassRequest(input);
      if (!parsed.success) {
        return {
          ok: false as const,
          error: parsed.error.issues[0]?.message ?? "Invalid PII request details.",
        };
      }
      const req: PiiAccessRequest = {
        id: `preq_${generateNonSequentialId(16)}`,
        requestedByName: staffUser.fullName,
        requestedByEmail: staffUser.email,
        scope: parsed.data.scope,
        targetCustomerId: parsed.data.targetCustomerId,
        reason: parsed.data.reason,
        durationMinutes: parsed.data.durationMinutes,
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      setPiiRequests((prev) => [req, ...prev]);
      appendAudit(
        createAuditEntry(
          "governance",
          "PII_ACCESS_REQUESTED",
          staffUser,
          req.scope,
          "Manager PII Vault: locked",
          `Requested ${req.durationMinutes}m · ${req.reason}`
        )
      );
      setNotifications((prev) => [
        {
          id: `ontf_${generateNonSequentialId(16)}`,
          audience: ["developer"],
          category: "pii_vault",
          title: "New PII Access Request",
          body: `${staffUser.fullName} requested ${req.durationMinutes}m (${req.scope}).`,
          at: req.createdAt,
          unread: true,
          href: "/dev/customers",
        },
        ...prev,
      ]);
      return { ok: true as const };
    },
    [staffUser, appendAudit]
  );

  const grantPiiAccess = useCallback(
    (input: {
      scope: PiiAccessScope;
      durationMinutes: number;
      targetCustomerId?: string;
      typedConfirmationToken: string;
      totpCode: string;
      requestId?: string;
    }) => {
      if (!staffUser) return { ok: false as const, error: "Not authenticated." };
      const res = grantPiiBreakGlassMock({
        actor: staffUser,
        grantId: `pgr_${generateNonSequentialId(16)}`,
        scope: input.scope,
        durationMinutes: input.durationMinutes,
        targetCustomerId: input.targetCustomerId,
        typedConfirmationToken: input.typedConfirmationToken,
        totpCode: input.totpCode,
      });
      if (!res.ok) return { ok: false as const, error: res.error };
      setPiiGrant(res.grant);
      setNowTickMs(Date.now());
      if (input.requestId) {
        setPiiRequests((prev) =>
          prev.map((r) =>
            r.id === input.requestId ? { ...r, status: "approved" } : r
          )
        );
      }
      appendAudit(res.audit);
      return { ok: true as const };
    },
    [staffUser, appendAudit]
  );

  const revokePiiAccess = useCallback(() => {
    if (!staffUser || staffUser.role !== "developer") return;
    setPiiGrant(null);
    appendAudit(
      createAuditEntry(
        "governance",
        "PII_ACCESS_REVOKED",
        staffUser,
        "Customer PII Vault",
        "Manager PII Vault: unlocked",
        "Immediately revoked by Developer"
      )
    );
  }, [staffUser, appendAudit]);

  const denyPiiRequest = useCallback(
    (requestId: string, reviewNote: string) => {
      if (!staffUser || staffUser.role !== "developer") return;
      setPiiRequests((prev) =>
        prev.map((r) =>
          r.id === requestId
            ? { ...r, status: "denied", reviewNote, reviewedByName: staffUser.fullName }
            : r
        )
      );
      appendAudit(
        createAuditEntry(
          "governance",
          "PII_ACCESS_DENIED",
          staffUser,
          requestId,
          "status: pending",
          `status: denied · ${reviewNote}`
        )
      );
    },
    [staffUser, appendAudit]
  );

  const revokePiiRequest = useCallback(
    (requestId: string) => {
      if (!staffUser || staffUser.role !== "developer") return;
      setPiiRequests((prev) =>
        prev.map((r) =>
          r.id === requestId ? { ...r, status: "revoked", reviewedByName: staffUser.fullName } : r
        )
      );
      setPiiGrant(null);
      appendAudit(
        createAuditEntry(
          "governance",
          "PII_ACCESS_REVOKED",
          staffUser,
          requestId,
          "status: approved",
          "status: revoked · instant re-mask"
        )
      );
    },
    [staffUser, appendAudit]
  );

  const logPiiRecordViewed = useCallback(
    (customerId: string, customerName: string) => {
      if (!staffUser) return;
      appendAudit(
        createAuditEntry(
          "governance",
          "PII_RECORD_VIEWED",
          staffUser,
          `${customerName} (${customerId})`,
          "—",
          "Read-only PII Vault detail viewed"
        )
      );
    },
    [staffUser, appendAudit]
  );

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        if (!n.audience.includes(role)) return false;
        if (role === "ordinary_admin" && (n.category === "reports" || n.category === "pii_vault")) {
          return false;
        }
        return true;
      }),
    [notifications, role]
  );
  const unreadNotificationsCount = useMemo(
    () => visibleNotifications.filter((n) => n.unread).length,
    [visibleNotifications]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
      );
      if (liveMode) {
        void opsLiveApi.markNotificationRead(id).catch(() => undefined);
      }
    },
    [liveMode]
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) =>
      prev.map((n) => (n.audience.includes(role) ? { ...n, unread: false } : n))
    );
    if (liveMode) {
      void opsLiveApi.markAllNotificationsRead().catch(() => undefined);
    }
  }, [liveMode, role]);

  const value: OpsContextValue = {
    liveMode,
    authStatus,
    staffUser,
    role,
    usedTotpCodes,
    usedBackupCodes,
    signIn,
    signInStep1,
    signInStep2Totp,
    totpReminderDismissed,
    dismissTotpReminder,
    totpSetupModalOpen,
    openTotpSetupModal,
    closeTotpSetupModal,
    hydrateLiveStaff,
    refreshOrders,
    refreshProducts,
    refreshCatalogAttributes,
    refreshReturns,
    refreshCoupons,
    refreshCouriers,
    refreshFlashSales,
    refreshStaffList,
    refreshPiiGrants,
    refreshFeeConfig,
    switchSimulatedRole,
    signOut,
    completeEmailVerify,
    completeTotpSetup,
    idleWarningOpen,
    idleSecondsLeft,
    idleTimeoutMinutes: idleCfg.timeoutMinutes,
    triggerIdleWarningNow,
    staySignedIn,
    expireSessionNow,
    orders,
    replaceOrder,
    logOrderPiiViewed,
    products,
    upsertProduct,
    importProductsBatch,
    productDraft,
    updateProductDraft,
    resetProductDraft,
    returns,
    updateReturn,
    createReturn,
    returnPolicy,
    saveReturnPolicy,
    coupons,
    saveCoupon,
    couponSettings,
    saveCouponSettings,
    couriers,
    saveCourier,
    courierApiConfigs,
    saveCourierApiConfig,
    shippingRules,
    saveShippingRules,
    defaultShoeBox,
    saveDefaultShoeBox,
    flashSales,
    flashSaleKpis,
    saveFlashSale,
    promoRules,
    savePromoRules,
    catalogAttributes,
    saveCatalogAttribute,
    toggleCatalogAttribute,
    chatThreads,
    chatReplyDraft,
    setChatReplyDraft,
    sendNamedStaffReply,
    staffList,
    applyStaffMutation,
    feeConfig,
    setFeeConfigWithAudit,
    piiRequests,
    piiGrant,
    piiRemainingLabel,
    submitPiiRequest,
    grantPiiAccess,
    revokePiiAccess,
    denyPiiRequest,
    revokePiiRequest,
    logPiiRecordViewed,
    auditLogs,
    appendAudit,
    notifications,
    visibleNotifications,
    unreadNotificationsCount,
    markNotificationRead,
    markAllNotificationsRead,
  };

  return <OpsContext.Provider value={value}>{children}</OpsContext.Provider>;
}

export function useOps(): OpsContextValue {
  const ctx = useContext(OpsContext);
  if (!ctx) {
    throw new Error("useOps must be used inside <OpsProvider>");
  }
  return ctx;
}
