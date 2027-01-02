import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Product } from "@aus/shared/contracts/catalog";
import type { Courier } from "@aus/shared/contracts/checkout";
import {
  CART_ITEM_NOTE_MAX_LENGTH,
  CUSTOMER_NOTIFICATION_CATEGORIES,
  type CustomerNotificationCategory,
  type PaymentChannel,
  type PaymentMethod,
} from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  CHAT_AUTO_REPLY_MAX_LENGTH,
  DEFAULT_CHAT_AUTO_REPLY_BODY,
  computeChatStockStatus,
  renderChatAutoReplyTemplate,
  validateChatAutoReplyTemplate,
} from "@aus/shared/utils/chatAutoReply";
import { resolveWishlistToastText } from "../data/storefrontHelpers";
import {
  createMockCustomerSession,
  CUSTOMER_CHAT_MESSAGES,
  CUSTOMER_MOCK_PERSONAS,
  CUSTOMER_NOTIFICATIONS,
  CUSTOMER_ORDERS,
  CUSTOMER_REVIEWS,
  INITIAL_ACTIVE_DEVICES,
  INITIAL_ATTACHED_PAYMENTS,
  INITIAL_SAVED_ADDRESSES,
  INITIAL_SUPPORT_TICKETS,
  MOCK_CHAT_AUTO_REPLY_OVERRIDES,
  SEED_COURIERS,
  SEED_PRODUCTS,
  type ActiveDevice,
  type AttachedPaymentRef,
  type ChatMessage,
  type CustomerNotification,
  type CustomerOrder,
  type CustomerSessionTiming,
  type ReturnExchangeRequest,
  type SafeCustomerProfile,
  type SavedAddress,
  type SupportTicket,
  type VerifiedReview,
} from "../data/mockData";
import {
  clearAllCustomerDrafts,
  readDraft,
  readMockSessionId,
  writeDraft,
  writeMockSessionId,
} from "../data/draftStorage";
import { clampCartQty, type CartItem } from "../data/pricing";
import {
  PAYMENT_RAIL_LABELS,
  isMockMode,
  submitCheckoutMock,
} from "../services/customerApi";
import {
  CustomerApiError,
  customerLiveApi,
  openCustomerEventStream,
  type LiveCancelRestoreSummary,
  type LiveCartItem,
  type LiveCustomerChatThread,
  type LiveCustomerProfile,
  type LiveOrderSummary,
  type LivePricingBreakdown,
} from "../services/liveClient";

export interface ChatProductContext {
  id: string;
  name: string;
  image?: string | null;
  colorway?: string | null;
}

const DEFAULT_MOCK_CHAT_THREADS: LiveCustomerChatThread[] = [
  {
    id: "cht_mock_vns_osk",
    topic: "product_inquiry",
    productId: SEED_PRODUCTS[3]!.id,
    productName: SEED_PRODUCTS[3]!.name,
    productImage: SEED_PRODUCTS[3]!.images[0] ?? null,
    productPath: `/local/${SEED_PRODUCTS[3]!.seoSlug}-${SEED_PRODUCTS[3]!.publicIds.idA}-${SEED_PRODUCTS[3]!.publicIds.idB}`,
    orderLookupCode: null,
    status: "open",
    isClosed: false,
    closedReason: null,
    closedAt: null,
    lastActivityAt: "2026-12-20T11:19:00.000Z",
    lastMessageAt: "2026-12-20T11:19:00.000Z",
    lastMessageAtWib: "20 Dec 2026, 18:19 WIB",
  },
  {
    id: "cht_mock_af1_closed",
    topic: "product_inquiry",
    productId: SEED_PRODUCTS[0]!.id,
    productName: SEED_PRODUCTS[0]!.name,
    productImage: SEED_PRODUCTS[0]!.images[0] ?? null,
    productPath: `/imported/${SEED_PRODUCTS[0]!.seoSlug}-${SEED_PRODUCTS[0]!.publicIds.idA}-${SEED_PRODUCTS[0]!.publicIds.idB}`,
    orderLookupCode: null,
    status: "closed",
    isClosed: true,
    closedReason: "inactivity_30d",
    closedAt: "2026-12-10T04:00:00.000Z",
    lastActivityAt: "2026-11-09T04:00:00.000Z",
    lastMessageAt: "2026-11-09T04:00:00.000Z",
    lastMessageAtWib: "09 Nov 2026, 11:00 WIB",
  },
];

const DEFAULT_MOCK_CLOSED_MESSAGES: ChatMessage[] = [
  {
    id: "msg_closed_1",
    senderRole: "customer",
    senderName: "Budi Hartono",
    at: "2026-11-09T03:50:00.000Z",
    text: "Does the Triple White Air Force 1 come with extra laces?",
  },
  {
    id: "msg_closed_2",
    senderRole: "staff",
    senderName: "Budi Santoso",
    roleLabel: "Staff",
    at: "2026-11-09T04:00:00.000Z",
    text: "It includes one matching flat white cotton lace set inside the original box.",
  },
];

export type CustomerAuthStatus = "checking" | "authenticated" | "unauthenticated";

export interface CheckoutDraft {
  addressId: string;
  courierTierId: string;
  paymentMethod: PaymentMethod;
  paymentChannel: PaymentChannel;
  couponCode: string | null;
}

const DEFAULT_CART: CartItem[] = [
  {
    productId: SEED_PRODUCTS[0]!.id,
    variantId: SEED_PRODUCTS[0]!.variants[3]!.id,
    qty: 1,
    note: "",
  },
  {
    productId: SEED_PRODUCTS[1]!.id,
    variantId: SEED_PRODUCTS[1]!.variants[1]!.id,
    qty: 1,
    note: "Double box please",
  },
];

const DEFAULT_CHECKOUT_DRAFT: CheckoutDraft = {
  addressId: INITIAL_SAVED_ADDRESSES[0]!.id,
  courierTierId: SEED_COURIERS[0]!.serviceTiers[0]!.id,
  paymentMethod: "ewallet",
  paymentChannel: "gopay",
  couponCode: "ALPHA10",
};

const EMPTY_CHECKOUT_DRAFT: CheckoutDraft = {
  addressId: "",
  courierTierId: "",
  paymentMethod: "ewallet",
  paymentChannel: "gopay",
  couponCode: null,
};

const DEFAULT_WISHLIST: string[] = [
  SEED_PRODUCTS[0]!.id,
  SEED_PRODUCTS[8]!.id,
];

function mapLiveProfile(me: LiveCustomerProfile): SafeCustomerProfile {
  return {
    id: me.id,
    fullName: me.fullName,
    email: me.email ?? me.emailMasked,
    emailMasked: me.emailMasked,
    phone: me.phone ?? null,
    phoneMasked: me.phoneMasked,
    termsVersion: me.termsVersion,
    termsAcceptedAt: me.termsAcceptedAt ?? me.lastActiveAt,
    createdAt: me.createdAt ?? me.termsAcceptedAt ?? me.lastActiveAt,
    passkeyEnabled: false,
    lastActiveAt: me.lastActiveAt,
    isDormant30Days: false,
  };
}

function mapLiveOrderSummary(o: LiveOrderSummary): CustomerOrder {
  return {
    orderToken: o.orderToken,
    lookupCode: o.lookupCode,
    status: o.status,
    bucket:
      o.bucket === "completed" || o.bucket === "succeed"
        ? "succeed"
        : o.bucket === "cancelled"
          ? "cancelled"
          : "ongoing",
    createdAt: o.createdAt,
    deliveredAt: o.deliveredAt ?? undefined,
    courierName: o.courierName,
    courierTier: o.courierTier,
    awb: o.awbTrackingNumber,
    paymentMethod: o.paymentMethod ?? null,
    paymentChannel: o.paymentChannel,
    paymentLabel: PAYMENT_RAIL_LABELS[o.paymentChannel] ?? o.paymentChannel,
    subtotalIdr: o.totalPaymentIdr,
    discountIdr: 0,
    shippingFeeIdr: 0,
    serviceChargeIdr: 0,
    taxIdr: 0,
    totalIdr: o.totalPaymentIdr,
    couponCode: null,
    orderNotes: o.orderNotes ?? null,
    restoredToCartAt: o.restoredToCartAt ?? null,
    items: o.items.map((it) => ({
      productId: it.productId,
      variantId: it.variantId,
      name: it.productName,
      brand: it.brand,
      colorway: it.colorway,
      sizeEu: it.sizeEu,
      qty: it.quantity,
      unitPriceIdr: it.unitPriceIdr,
      compareAtPriceIdr: it.compareAtPriceIdr ?? null,
      itemNote: it.itemNote,
      image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    })),
    timeline: o.timeline ?? [],
  };
}

interface CustomerContextValue {
  liveMode: boolean;
  authStatus: CustomerAuthStatus;
  user: SafeCustomerProfile | null;
  sessionTiming: CustomerSessionTiming | null;
  authRedirectReason: "session_expired" | null;
  clearAuthRedirectReason: () => void;
  refreshSession: () => Promise<CustomerSessionTiming | null>;
  clearSessionOnExpiry: () => void;
  signInAsPersona: (profile: SafeCustomerProfile) => void;
  hydrateLiveUser: (me: LiveCustomerProfile) => void;
  signOut: () => void;
  updateProfileName: (fullName: string) => void;
  updateProfile: (patch: { fullName?: string; phone?: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  applyVerifiedEmailMock: (newEmail: string) => void;
  togglePasskey: () => void;

  products: Product[];
  couriers: Courier[];
  liveCartItems: LiveCartItem[];
  liveCartPricing: LivePricingBreakdown | null;
  activeAdminCount: number;
  refreshCart: () => Promise<void>;
  refreshOrders: () => Promise<void>;
  refreshAddresses: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshTickets: () => Promise<void>;

  wishlist: string[];
  wishlistToast: { id: number; text: "Added to Wishlist" | "Removed from Wishlist" } | null;
  dismissWishlistToast: () => void;
  toggleWishlist: (productId: string) => Promise<{ ok: true; saved: boolean } | { ok: false; error: string }>;
  addToWishlist: (productId: string) => "added" | "exists";
  stockAlerts: string[];
  toggleStockAlert: (variantId: string) => void;

  cart: CartItem[];
  cartNotes: string;
  cartCount: number;
  cartError: string | null;
  clearCartError: () => void;
  addToCart: (productId: string, variantId: string) => void;
  updateCartQty: (variantId: string, delta: number) => void;
  removeFromCart: (variantId: string) => void;
  updateCartNote: (variantId: string, note: string) => void;
  updateCartNotes: (notes: string) => void;

  checkoutDraft: CheckoutDraft;
  updateCheckoutDraft: (patch: Partial<CheckoutDraft>) => void;

  addresses: SavedAddress[];
  addAddress: (addr: Omit<SavedAddress, "id">) => void;
  setDefaultAddress: (id: string) => void;
  removeAddress: (id: string) => void;

  attachedPayments: AttachedPaymentRef[];
  linkPaymentRef: (channel: PaymentChannel, aliasSuffix: string) => void;
  unlinkPaymentRef: (id: string) => void;

  devices: ActiveDevice[];
  revokeDevice: (id: string) => Promise<{ ok: true } | { ok: false; error: string; status?: number }>;
  revokeOtherDevices: () => void;

  orders: CustomerOrder[];
  createOrderFromCheckout: (pinCoords?: { lat: number; lng: number }) =>
    | { ok: true; order: CustomerOrder }
    | { ok: false; errors: string[] };
  markOrderPaid: (orderToken: string) => void;
  cancelUnpaidOrder: (orderToken: string) => Promise<LiveCancelRestoreSummary | null>;

  reviews: VerifiedReview[];
  addReview: (review: VerifiedReview) => void;

  returnRequests: ReturnExchangeRequest[];
  addReturnRequest: (req: ReturnExchangeRequest) => void;

  chatThreads: LiveCustomerChatThread[];
  activeChatThreadId: string | null;
  selectChatThread: (threadId: string | null) => void;
  chatMessages: ChatMessage[];
  chatDraft: string;
  setChatDraft: (val: string) => void;
  sendChatMessage: (text: string, productContext?: ChatProductContext | null) => void;

  notifications: CustomerNotification[];
  unreadNotificationCount: number;
  unreadNotificationsByCategory: Record<CustomerNotificationCategory, number>;
  refreshNotifications: () => Promise<void>;
  pushMockNotification: (input: {
    category: CustomerNotificationCategory;
    title: string;
    body: string;
    href?: string | null;
  }) => void;
  setNotificationReadState: (id: string, isRead: boolean) => Promise<void>;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (category?: CustomerNotificationCategory) => Promise<void>;

  supportTickets: SupportTicket[];
  addSupportTicket: (ticket: SupportTicket) => void;

  lastExportAtMs: number | null;
  recordDataExport: () => void;
  anonymizeAndDeleteAccount: () => void;
}

const CustomerContext = createContext<CustomerContextValue | null>(null);

export function CustomerProvider({ children }: { children: ReactNode }) {
  const liveMode = !isMockMode();
  const [user, setUser] = useState<SafeCustomerProfile | null>(() => {
    if (!isMockMode()) return null;
    const savedId = readMockSessionId();
    if (!savedId) return null;
    return CUSTOMER_MOCK_PERSONAS.find((p) => p.id === savedId) ?? null;
  });
  const [sessionTiming, setSessionTiming] = useState<CustomerSessionTiming | null>(() => {
    if (!isMockMode()) return null;
    const savedId = readMockSessionId();
    if (!savedId) return null;
    return CUSTOMER_MOCK_PERSONAS.some((p) => p.id === savedId)
      ? createMockCustomerSession(Date.now())
      : null;
  });
  const sessionTimingRef = useRef<CustomerSessionTiming | null>(sessionTiming);
  sessionTimingRef.current = sessionTiming;
  const [authRedirectReason, setAuthRedirectReason] = useState<"session_expired" | null>(null);
  const clearAuthRedirectReason = useCallback(() => setAuthRedirectReason(null), []);
  const [liveAuthResolved, setLiveAuthResolved] = useState(!liveMode);
  const [chatThreads, setChatThreads] = useState<LiveCustomerChatThread[]>(() => {
    if (liveMode) return [];
    const savedId = readMockSessionId();
    return savedId === "cst_drm_Q5vR9nJxP6mK3wHt" ? [] : DEFAULT_MOCK_CHAT_THREADS;
  });
  const [activeChatThreadId, setActiveChatThreadId] = useState<string | null>(() => {
    if (liveMode) return null;
    const savedId = readMockSessionId();
    return savedId === "cst_drm_Q5vR9nJxP6mK3wHt" ? null : DEFAULT_MOCK_CHAT_THREADS[0]!.id;
  });

  const [products, setProducts] = useState<Product[]>(liveMode ? [] : SEED_PRODUCTS);
  const [couriers, setCouriers] = useState<Courier[]>(liveMode ? [] : SEED_COURIERS);
  const [liveCartItems, setLiveCartItems] = useState<LiveCartItem[]>([]);
  const [liveCartPricing, setLiveCartPricing] = useState<LivePricingBreakdown | null>(null);
  const [wishlistIdByProduct, setWishlistIdByProduct] = useState<Record<string, string>>({});
  const [alertIdByVariant, setAlertIdByVariant] = useState<Record<string, string>>({});
  const [activeAdminCount, setActiveAdminCount] = useState<number>(liveMode ? 0 : 2);

  const authStatus: CustomerAuthStatus = !liveAuthResolved
    ? "checking"
    : user
      ? "authenticated"
      : "unauthenticated";

  const [wishlist, setWishlist] = useState<string[]>(() =>
    liveMode ? [] : readDraft<string[]>("wishlist", DEFAULT_WISHLIST)
  );
  const [wishlistToast, setWishlistToast] = useState<{
    id: number;
    text: "Added to Wishlist" | "Removed from Wishlist";
  } | null>(null);
  const wishlistToastTimerRef = useRef<number | null>(null);
  const wishlistToastSeqRef = useRef(0);

  const dismissWishlistToast = useCallback(() => {
    if (wishlistToastTimerRef.current !== null) {
      window.clearTimeout(wishlistToastTimerRef.current);
      wishlistToastTimerRef.current = null;
    }
    setWishlistToast(null);
  }, []);

  const showWishlistToast = useCallback((saved: boolean) => {
    if (wishlistToastTimerRef.current !== null) {
      window.clearTimeout(wishlistToastTimerRef.current);
    }
    wishlistToastSeqRef.current += 1;
    setWishlistToast({
      id: wishlistToastSeqRef.current,
      text: resolveWishlistToastText(saved),
    });
    wishlistToastTimerRef.current = window.setTimeout(() => {
      wishlistToastTimerRef.current = null;
      setWishlistToast(null);
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (wishlistToastTimerRef.current !== null) {
        window.clearTimeout(wishlistToastTimerRef.current);
        wishlistToastTimerRef.current = null;
      }
    };
  }, []);
  const [stockAlerts, setStockAlerts] = useState<string[]>(() =>
    liveMode ? [] : readDraft<string[]>("stockAlerts", [])
  );
  const [cart, setCart] = useState<CartItem[]>(() =>
    liveMode ? [] : readDraft<CartItem[]>("cart", DEFAULT_CART)
  );
  const [cartError, setCartError] = useState<string | null>(null);
  const clearCartError = useCallback(() => setCartError(null), []);
  const [cartNotes, setCartNotes] = useState<string>(() =>
    liveMode ? "" : readDraft<string>("cartNotes", "")
  );
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft>(() =>
    readDraft<CheckoutDraft>(
      "checkout",
      liveMode ? EMPTY_CHECKOUT_DRAFT : DEFAULT_CHECKOUT_DRAFT
    )
  );
  const [chatDraft, setChatDraft] = useState<string>(() =>
    readDraft<string>("chatDraft", "")
  );

  const [addresses, setAddresses] = useState<SavedAddress[]>(
    liveMode ? [] : INITIAL_SAVED_ADDRESSES
  );
  const [attachedPayments, setAttachedPayments] = useState<AttachedPaymentRef[]>(
    liveMode ? [] : INITIAL_ATTACHED_PAYMENTS
  );
  const [devices, setDevices] = useState<ActiveDevice[]>(
    liveMode ? [] : INITIAL_ACTIVE_DEVICES
  );
  const [orders, setOrders] = useState<CustomerOrder[]>(
    liveMode ? [] : CUSTOMER_ORDERS
  );
  const [reviews, setReviews] = useState<VerifiedReview[]>(
    liveMode ? [] : CUSTOMER_REVIEWS
  );
  const [returnRequests, setReturnRequests] = useState<ReturnExchangeRequest[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(
    liveMode ? [] : CUSTOMER_CHAT_MESSAGES
  );
  const [mockMessagesByThread, setMockMessagesByThread] = useState<Record<string, ChatMessage[]>>(
    () => ({
      cht_mock_vns_osk: CUSTOMER_CHAT_MESSAGES,
      cht_mock_af1_closed: DEFAULT_MOCK_CLOSED_MESSAGES,
    })
  );
  const mockAutoReplyAtRef = useRef<Record<string, number>>({});
  const [notifications, setNotifications] = useState<CustomerNotification[]>(() =>
    liveMode ? [] : readDraft<CustomerNotification[]>("notifications", CUSTOMER_NOTIFICATIONS)
  );
  const [liveUnreadCount, setLiveUnreadCount] = useState<number>(0);
  const [liveUnreadByCategory, setLiveUnreadByCategory] = useState<
    Record<CustomerNotificationCategory, number>
  >({
    orders_shipping: 0,
    returns_refunds: 0,
    support_chat: 0,
    account_security: 0,
  });
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>(
    liveMode ? [] : INITIAL_SUPPORT_TICKETS
  );
  const [lastExportAtMs, setLastExportAtMs] = useState<number | null>(null);

  useEffect(() => {
    if (!liveMode) writeDraft("wishlist", wishlist);
  }, [liveMode, wishlist]);

  useEffect(() => {
    if (!liveMode) writeDraft("stockAlerts", stockAlerts);
  }, [liveMode, stockAlerts]);

  useEffect(() => {
    if (!liveMode) writeDraft("cart", cart);
  }, [liveMode, cart]);

  useEffect(() => {
    if (!liveMode) writeDraft("cartNotes", cartNotes);
  }, [liveMode, cartNotes]);

  useEffect(() => {
    writeDraft("checkout", checkoutDraft);
  }, [checkoutDraft]);

  useEffect(() => {
    writeDraft("chatDraft", chatDraft);
  }, [chatDraft]);

  useEffect(() => {
    if (!liveMode) writeDraft("notifications", notifications);
  }, [liveMode, notifications]);

  const refreshNotifications = useCallback(async () => {
    if (!liveMode) return;
    try {
      const res = await customerLiveApi.getNotifications({ page: 1, limit: 25 });
      setNotifications(
        res.items.map((n) => ({
          id: n.id,
          category: n.category,
          title: n.title,
          body: n.body,
          at: n.createdAt,
          unread: !n.isRead,
          readAt: n.readAt,
          href: n.deepLinkPath,
          entityRef: n.entityRef,
        }))
      );
      setLiveUnreadCount(res.unreadCount);
      setLiveUnreadByCategory(res.unreadByCategory);
    } catch {
      // Non-fatal: bell retains last known count
    }
  }, [liveMode]);
  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .getCatalog({ pageSize: 48 })
      .then((res) => {
        if (active) setProducts(res.items);
      })
      .catch(() => undefined);
    customerLiveApi
      .getCouriers()
      .then((res) => {
        if (!active) return;
        setCouriers(res.couriers);
        const firstTierId = res.couriers[0]?.serviceTiers[0]?.id;
        if (firstTierId) {
          setCheckoutDraft((prev) =>
            prev.courierTierId &&
            res.couriers.some((c) => c.serviceTiers.some((t) => t.id === prev.courierTierId))
              ? prev
              : { ...prev, courierTierId: firstTierId }
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode]);

  // Live mode: hydrate session from HttpOnly aus_cust cookie (zero flash, zero mock fallback)
  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    customerLiveApi
      .getMe()
      .then((me) => {
        if (!active) return;
        setUser(mapLiveProfile(me));
        setSessionTiming(me.session ?? createMockCustomerSession(Date.now()));
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setSessionTiming(null);
      })
      .finally(() => {
        if (active) setLiveAuthResolved(true);
      });
    return () => {
      active = false;
    };
  }, [liveMode]);

  const refreshCart = useCallback(async () => {
    if (!liveMode) return;
    const res = await customerLiveApi.getCart();
    setLiveCartItems(res.items);
    setLiveCartPricing(res.pricing);
    setCartNotes(res.cartNotes ?? "");
    setCart(
      res.items.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        qty: it.quantity,
        note: it.itemNote,
      }))
    );
  }, [liveMode]);

  const refreshOrders = useCallback(async () => {
    if (!liveMode) return;
    const res = await customerLiveApi.listOrders();
    setOrders(res.orders.map(mapLiveOrderSummary));
  }, [liveMode]);

  const refreshAddresses = useCallback(async () => {
    if (!liveMode) return;
    const res = await customerLiveApi.listAddresses();
    setAddresses(res.addresses);
    const preferred = res.addresses.find((a) => a.isDefault) ?? res.addresses[0];
    if (preferred) {
      setCheckoutDraft((prev) =>
        prev.addressId && res.addresses.some((a) => a.id === prev.addressId)
          ? prev
          : { ...prev, addressId: preferred.id }
      );
    }
  }, [liveMode]);

  const refreshSessions = useCallback(async () => {
    if (!liveMode) return;
    const res = await customerLiveApi.listSessions();
    setDevices(
      res.sessions.map((s) => ({
        id: s.id,
        deviceLabel: s.deviceLabel,
        city: s.ipSummary,
        lastActiveAt: s.lastActiveAt,
        isCurrent: s.isCurrent,
      }))
    );
  }, [liveMode]);

  const refreshTickets = useCallback(async () => {
    if (!liveMode) return;
    const res = await customerLiveApi.listTickets();
    setSupportTickets(
      res.tickets.map((t) => ({
        id: t.id,
        lookupCode: t.ticketCode,
        category: t.category,
        orderLookupCode: t.orderLookupCode ?? undefined,
        subject: t.subject,
        message: t.message,
        status: t.status === "answered" ? "answered" : t.status === "closed" ? "resolved" : "open",
        createdAt: t.createdAt,
      }))
    );
  }, [liveMode]);

  // Live mode: hydrate customer-owned resources + SSE stream after auth
  useEffect(() => {
    if (!liveMode || !user) return;
    let cancelled = false;

    const refreshChat = () => {
      customerLiveApi
        .listChats()
        .then((res) => {
          if (cancelled) return;
          setActiveAdminCount(res.activeAdminCount);
          setChatThreads(res.threads);
          const first = res.threads[0];
          if (!first) {
            setActiveChatThreadId(null);
            setChatMessages([]);
            return;
          }
          setActiveChatThreadId(first.id);
          return customerLiveApi.getChatThread(first.id).then((detail) => {
            if (cancelled) return;
            setActiveAdminCount(detail.activeAdminCount);
            setChatMessages(
              detail.messages.map((m) => ({
                id: m.id,
                senderRole: m.isAutoReply || m.senderType === "auto_reply" ? "auto_reply" : m.senderType,
                senderName: m.isAutoReply || m.senderType === "auto_reply" ? "Auto-Reply" : m.senderDisplayName,
                roleLabel: m.isAutoReply || m.senderType === "auto_reply" ? "Automated" : (m.senderRoleLabel ?? undefined),
                isAutoReply: Boolean(m.isAutoReply || m.senderType === "auto_reply"),
                at: m.createdAt,
                text: m.body,
              }))
            );
          });
        })
        .catch(() => undefined);
    };

    void refreshCart().catch(() => undefined);
    void refreshOrders().catch(() => undefined);
    void refreshAddresses().catch(() => undefined);
    void refreshSessions().catch(() => undefined);
    void refreshTickets().catch(() => undefined);
    customerLiveApi
      .listWishlist()
      .then((res) => {
        if (cancelled) return;
        setWishlist(res.items.map((w) => w.productId));
        setWishlistIdByProduct(
          Object.fromEntries(res.items.map((w) => [w.productId, w.id]))
        );
      })
      .catch(() => undefined);
    customerLiveApi
      .listStockAlerts()
      .then((res) => {
        if (cancelled) return;
        setStockAlerts(res.alerts.map((a) => a.variantId));
        setAlertIdByVariant(
          Object.fromEntries(res.alerts.map((a) => [a.variantId, a.id]))
        );
      })
      .catch(() => undefined);
    customerLiveApi
      .listReturns()
      .then((res) => {
        if (cancelled) return;
        setReturnRequests(
          res.returns.map((r) => ({
            id: r.id,
            requestCode: r.requestCode,
            orderToken: r.orderToken,
            orderLookupCode: r.orderLookupCode,
            requestType: r.requestType,
            reason: r.reason,
            status: "submitted",
            createdAt: r.createdAt,
          }))
        );
      })
      .catch(() => undefined);

    void refreshNotifications();
    refreshChat();

    const notifPollTimer = window.setInterval(() => {
      if (!cancelled) void refreshNotifications();
    }, 30_000);

    const closeStream = openCustomerEventStream({
      onNotification: () => {
        if (!cancelled) void refreshNotifications();
      },
      onChatMessage: (evt) => {
        const msg = evt.payload.message as
          | {
              id: string;
              senderType: "customer" | "staff" | "auto_reply";
              senderDisplayName: string;
              senderRoleLabel: "Staff" | "Manager" | "Automated" | null;
              isAutoReply?: boolean;
              body: string;
              createdAt: string;
            }
          | undefined;
        if (msg?.id) {
          const isAuto = Boolean(msg.isAutoReply || msg.senderType === "auto_reply");
          setChatMessages((prev) =>
            prev.some((m) => m.id === msg.id)
              ? prev
              : [
                  ...prev,
                  {
                    id: msg.id,
                    senderRole: isAuto ? "auto_reply" : msg.senderType,
                    senderName: isAuto ? "Auto-Reply" : msg.senderDisplayName,
                    roleLabel: isAuto ? "Automated" : (msg.senderRoleLabel ?? undefined),
                    isAutoReply: isAuto,
                    at: msg.createdAt,
                    text: msg.body,
                  },
                ]
          );
        } else {
          refreshChat();
        }
      },
    });

    return () => {
      cancelled = true;
      window.clearInterval(notifPollTimer);
      closeStream();
    };
  }, [liveMode, user, refreshCart, refreshOrders, refreshAddresses, refreshSessions, refreshTickets, refreshNotifications]);

  const signInAsPersona = useCallback(
    (profile: SafeCustomerProfile) => {
      setAuthRedirectReason(null);
      setUser(profile);
      setSessionTiming(createMockCustomerSession(Date.now()));
      if (!liveMode) {
        writeMockSessionId(profile.id);
        const threads =
          profile.id === "cst_drm_Q5vR9nJxP6mK3wHt" ? [] : DEFAULT_MOCK_CHAT_THREADS;
        setChatThreads(threads);
        setActiveChatThreadId(threads[0]?.id ?? null);
        setChatMessages(
          threads[0] ? (mockMessagesByThread[threads[0].id] ?? []) : []
        );
      }
    },
    [liveMode, mockMessagesByThread]
  );

  const hydrateLiveUser = useCallback((me: LiveCustomerProfile) => {
    setAuthRedirectReason(null);
    setUser(mapLiveProfile(me));
    setSessionTiming(me.session ?? createMockCustomerSession(Date.now()));
    setLiveAuthResolved(true);
  }, []);

  const clearClientAuthState = useCallback(() => {
    if (liveMode) {
      setCart([]);
      setCartNotes("");
      setLiveCartItems([]);
      setLiveCartPricing(null);
      setWishlist([]);
      setStockAlerts([]);
      setAddresses([]);
      setOrders([]);
      setDevices([]);
      setNotifications([]);
      setLiveUnreadCount(0);
      setLiveUnreadByCategory({
        orders_shipping: 0,
        returns_refunds: 0,
        support_chat: 0,
        account_security: 0,
      });
      setChatThreads([]);
      setChatMessages([]);
      setSupportTickets([]);
    }
    setUser(null);
    setSessionTiming(null);
    dismissWishlistToast();
    setActiveChatThreadId(null);
    if (!liveMode) {
      writeMockSessionId(null);
      mockAutoReplyAtRef.current = {};
      setChatThreads(DEFAULT_MOCK_CHAT_THREADS);
      setChatMessages(CUSTOMER_CHAT_MESSAGES);
    }
    clearAllCustomerDrafts();
    setChatDraft("");
  }, [liveMode, dismissWishlistToast]);

  const signOut = useCallback(() => {
    setAuthRedirectReason(null);
    if (liveMode) {
      void customerLiveApi.logout().catch(() => undefined);
    }
    clearClientAuthState();
  }, [liveMode, clearClientAuthState]);

  const clearSessionOnExpiry = useCallback(() => {
    setAuthRedirectReason("session_expired");
    clearClientAuthState();
  }, [clearClientAuthState]);

  const refreshSession = useCallback(async (): Promise<CustomerSessionTiming | null> => {
    if (liveMode) {
      const next = await customerLiveApi.refreshSession();
      setSessionTiming(next);
      return next;
    }
    const nowMs = Date.now();
    const current = sessionTimingRef.current ?? createMockCustomerSession(nowMs);
    const absMs = new Date(current.absoluteExpiresAt).getTime();
    if (nowMs >= absMs) {
      return null;
    }
    const nextExpiresMs = Math.min(
      nowMs + current.idleTimeoutSeconds * 1000,
      absMs
    );
    const updated: CustomerSessionTiming = {
      ...current,
      expiresAt: new Date(nextExpiresMs).toISOString(),
    };
    setSessionTiming(updated);
    return updated;
  }, [liveMode]);

  const updateProfileName = useCallback(
    (fullName: string) => {
      const trimmed = fullName.trim();
      if (trimmed.length < 2) return;
      if (liveMode) {
        void customerLiveApi
          .updateProfile({ fullName: trimmed })
          .then((me) => setUser(mapLiveProfile(me)))
          .catch(() => undefined);
        return;
      }
      setUser((prev) => (prev ? { ...prev, fullName: trimmed } : prev));
    },
    [liveMode]
  );

  const updateProfile = useCallback(
    async (patch: { fullName?: string; phone?: string }): Promise<{ ok: true } | { ok: false; error: string }> => {
      const cleanName = patch.fullName?.trim();
      const cleanPhone = patch.phone?.trim().replace(/[\s-]/g, "");
      if (cleanName !== undefined && cleanName.length < 2) {
        return { ok: false, error: "Full name must be at least 2 characters." };
      }
      if (cleanPhone && !/^(\+628|08)\d{8,13}$/.test(cleanPhone)) {
        return { ok: false, error: "Enter a valid Indonesian mobile number (+628... or 08...)." };
      }
      if (liveMode) {
        try {
          const payload: { fullName?: string; phone?: string } = {};
          if (cleanName) payload.fullName = cleanName;
          if (cleanPhone) payload.phone = cleanPhone;
          const me = await customerLiveApi.updateProfile(payload);
          setUser(mapLiveProfile(me));
          return { ok: true };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : "Failed to save profile." };
        }
      }
      setUser((prev) => {
        if (!prev) return prev;
        let nextPhone = prev.phone ?? null;
        let nextPhoneMasked = prev.phoneMasked;
        if (cleanPhone) {
          const norm = cleanPhone.startsWith("08") ? `+62${cleanPhone.slice(1)}` : cleanPhone;
          nextPhone = norm;
          nextPhoneMasked = `${norm.slice(0, 4)}****${norm.slice(-4)}`;
        }
        return {
          ...prev,
          fullName: cleanName ?? prev.fullName,
          phone: nextPhone,
          phoneMasked: nextPhoneMasked,
        };
      });
      return { ok: true };
    },
    [liveMode]
  );

  const applyVerifiedEmailMock = useCallback(
    (newEmail: string) => {
      if (liveMode) return;
      const norm = newEmail.trim().toLowerCase();
      const at = norm.indexOf("@");
      const masked = at > 0 ? `${norm[0]}***@${norm.slice(at + 1)}` : norm;
      setUser((prev) => (prev ? { ...prev, email: norm, emailMasked: masked } : prev));
    },
    [liveMode]
  );

  const togglePasskey = useCallback(() => {
    if (liveMode) return;
    setUser((prev) =>
      prev ? { ...prev, passkeyEnabled: !prev.passkeyEnabled } : prev
    );
  }, [liveMode]);

  const toggleWishlist = useCallback(
    async (
      productId: string
    ): Promise<{ ok: true; saved: boolean } | { ok: false; error: string }> => {
      if (liveMode) {
        const existingId = wishlistIdByProduct[productId];
        try {
          if (existingId) {
            await customerLiveApi.removeWishlist(existingId);
            setWishlist((prev) => prev.filter((id) => id !== productId));
            setWishlistIdByProduct((prev) => {
              const next = { ...prev };
              delete next[productId];
              return next;
            });
            showWishlistToast(false);
            return { ok: true, saved: false };
          }
          const res = await customerLiveApi.addWishlist(productId);
          setWishlist((prev) =>
            prev.includes(productId) ? prev : [...prev, productId]
          );
          setWishlistIdByProduct((prev) => ({ ...prev, [productId]: res.id }));
          showWishlistToast(true);
          return { ok: true, saved: true };
        } catch (err) {
          return {
            ok: false,
            error:
              err instanceof Error
                ? err.message
                : "Could not update wishlist. Please try again.",
          };
        }
      }
      const alreadySaved = wishlist.includes(productId);
      setWishlist((prev) =>
        alreadySaved ? prev.filter((id) => id !== productId) : [...prev, productId]
      );
      showWishlistToast(!alreadySaved);
      return { ok: true, saved: !alreadySaved };
    },
    [liveMode, wishlist, wishlistIdByProduct, showWishlistToast]
  );

  const addToWishlist = useCallback(
    (productId: string): "added" | "exists" => {
      if (wishlist.includes(productId)) {
        return "exists";
      }
      if (liveMode) {
        void customerLiveApi
          .addWishlist(productId)
          .then((res) => {
            setWishlist((prev) =>
              prev.includes(productId) ? prev : [...prev, productId]
            );
            setWishlistIdByProduct((prev) => ({ ...prev, [productId]: res.id }));
            showWishlistToast(true);
          })
          .catch(() => undefined);
      } else {
        setWishlist((prev) =>
          prev.includes(productId) ? prev : [...prev, productId]
        );
        showWishlistToast(true);
      }
      return "added";
    },
    [liveMode, wishlist, showWishlistToast]
  );

  const toggleStockAlert = useCallback(
    (variantId: string) => {
      if (liveMode) {
        const existingId = alertIdByVariant[variantId];
        if (existingId) {
          void customerLiveApi
            .removeStockAlert(existingId)
            .then(() => {
              setStockAlerts((prev) => prev.filter((id) => id !== variantId));
              setAlertIdByVariant((prev) => {
                const next = { ...prev };
                delete next[variantId];
                return next;
              });
            })
            .catch(() => undefined);
        } else {
          void customerLiveApi
            .addStockAlert(variantId)
            .then((res) => {
              setStockAlerts((prev) =>
                prev.includes(variantId) ? prev : [...prev, variantId]
              );
              setAlertIdByVariant((prev) => ({ ...prev, [variantId]: res.id }));
            })
            .catch(() => undefined);
        }
        return;
      }
      setStockAlerts((prev) =>
        prev.includes(variantId)
          ? prev.filter((id) => id !== variantId)
          : [...prev, variantId]
      );
    },
    [liveMode, alertIdByVariant]
  );

  const addToCart = useCallback(
    (productId: string, variantId: string) => {
      setCartError(null);
      if (liveMode) {
        void customerLiveApi
          .addCartItem(variantId, 1, "")
          .then(() => refreshCart())
          .catch((err) => {
            setCartError(
              err instanceof CustomerApiError
                ? err.message
                : "Could not add this item to your cart."
            );
            void refreshCart();
          });
        return;
      }
      const product = SEED_PRODUCTS.find((p) => p.id === productId);
      const variant = product?.variants.find((v) => v.id === variantId);
      if (!variant || variant.stockAvailable <= 0) return;
      setCart((prev) => {
        const existing = prev.find((i) => i.variantId === variantId);
        if (existing) {
          return prev.map((i) =>
            i.variantId === variantId
              ? { ...i, qty: clampCartQty(i.qty + 1, variant.stockAvailable) }
              : i
          );
        }
        return [...prev, { productId, variantId, qty: 1, note: "" }];
      });
    },
    [liveMode, refreshCart]
  );

  const updateCartQty = useCallback(
    (variantId: string, delta: number) => {
      setCartError(null);
      if (liveMode) {
        const current = liveCartItems.find((i) => i.variantId === variantId);
        if (!current) return;
        const nextQty = current.quantity + delta;
        const req =
          nextQty <= 0
            ? customerLiveApi.deleteCartItem(variantId)
            : customerLiveApi.patchCartItem(variantId, { quantity: Math.min(nextQty, 10) });
        void req
          .then(() => refreshCart())
          .catch((err) => {
            setCartError(
              err instanceof CustomerApiError
                ? err.message
                : "Could not update item quantity."
            );
            void refreshCart();
          });
        return;
      }
      setCart((prev) =>
        prev
          .map((i) => {
            const p = SEED_PRODUCTS.find((x) => x.id === i.productId);
            const v = p?.variants.find((x) => x.id === i.variantId);
            if (i.variantId !== variantId) return i;
            const nextQty = i.qty + delta;
            if (nextQty <= 0) return { ...i, qty: 0 };
            return {
              ...i,
              qty: clampCartQty(nextQty, v?.stockAvailable ?? 10),
            };
          })
          .filter((i) => i.qty > 0)
      );
    },
    [liveMode, liveCartItems, refreshCart]
  );

  const removeFromCart = useCallback(
    (variantId: string) => {
      if (liveMode) {
        void customerLiveApi
          .deleteCartItem(variantId)
          .then(() => refreshCart())
          .catch(() => undefined);
        return;
      }
      setCart((prev) => prev.filter((i) => i.variantId !== variantId));
    },
    [liveMode, refreshCart]
  );

  const noteTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = noteTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const updateCartNote = useCallback(
    (variantId: string, note: string) => {
      const sliced = note.slice(0, CART_ITEM_NOTE_MAX_LENGTH);
      setCart((prev) =>
        prev.map((i) => (i.variantId === variantId ? { ...i, note: sliced } : i))
      );
      setLiveCartItems((prev) =>
        prev.map((i) => (i.variantId === variantId ? { ...i, itemNote: sliced } : i))
      );
      if (liveMode) {
        const prevTimer = noteTimersRef.current.get(variantId);
        if (prevTimer !== undefined) {
          window.clearTimeout(prevTimer);
        }
        const timerId = window.setTimeout(() => {
          noteTimersRef.current.delete(variantId);
          void customerLiveApi
            .patchCartItem(variantId, { itemNote: sliced })
            .catch(() => undefined);
        }, 220);
        noteTimersRef.current.set(variantId, timerId);
      }
    },
    [liveMode]
  );

  const updateCartNotes = useCallback(
    (notes: string) => {
      const sliced = notes.slice(0, 500);
      setCartNotes(sliced);
      if (liveMode) {
        void customerLiveApi.updateCartNotes(sliced).catch(() => undefined);
      }
    },
    [liveMode]
  );

  const updateCheckoutDraft = useCallback((patch: Partial<CheckoutDraft>) => {
    setCheckoutDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const addAddress = useCallback(
    (addr: Omit<SavedAddress, "id">) => {
      if (liveMode) {
        void customerLiveApi
          .createAddress(addr)
          .then((created) => {
            void refreshAddresses();
            if (created.isDefault) {
              setCheckoutDraft((prev) => ({ ...prev, addressId: created.id }));
            }
          })
          .catch(() => undefined);
        return;
      }
      const id = `adr_${generateNonSequentialId(16)}`;
      setAddresses((prev) => {
        const base = addr.isDefault
          ? prev.map((a) => ({ ...a, isDefault: false }))
          : prev;
        return [{ ...addr, id }, ...base];
      });
      if (addr.isDefault) {
        setCheckoutDraft((prev) => ({ ...prev, addressId: id }));
      }
    },
    [liveMode, refreshAddresses]
  );

  const setDefaultAddress = useCallback(
    (id: string) => {
      if (liveMode) {
        void customerLiveApi
          .setDefaultAddress(id)
          .then(() => {
            void refreshAddresses();
            setCheckoutDraft((prev) => ({ ...prev, addressId: id }));
          })
          .catch(() => undefined);
        return;
      }
      setAddresses((prev) => prev.map((a) => ({ ...a, isDefault: a.id === id })));
      setCheckoutDraft((prev) => ({ ...prev, addressId: id }));
    },
    [liveMode, refreshAddresses]
  );

  const removeAddress = useCallback(
    (id: string) => {
      if (liveMode) {
        void customerLiveApi
          .deleteAddress(id)
          .then(() => refreshAddresses())
          .catch(() => undefined);
        return;
      }
      setAddresses((prev) => {
        const next = prev.filter((a) => a.id !== id);
        if (next.length > 0 && !next.some((a) => a.isDefault)) {
          next[0] = { ...next[0]!, isDefault: true };
        }
        return next;
      });
    },
    [liveMode, refreshAddresses]
  );

  const linkPaymentRef = useCallback(
    (channel: PaymentChannel, aliasSuffix: string) => {
      const cleanDigits = aliasSuffix.replace(/\D/g, "").slice(-4) || "0000";
      setAttachedPayments((prev) => [
        {
          id: `pay_ref_${generateNonSequentialId(16)}`,
          channel,
          label: PAYMENT_RAIL_LABELS[channel],
          maskedRef: `${PAYMENT_RAIL_LABELS[channel]} •••• ${cleanDigits}`,
          linkedAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    []
  );

  const unlinkPaymentRef = useCallback((id: string) => {
    setAttachedPayments((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const revokeDevice = useCallback(
    async (id: string) => {
      if (liveMode) {
        try {
          await customerLiveApi.revokeSession(id);
          setDevices((prev) => prev.filter((d) => d.id !== id));
          return { ok: true as const };
        } catch (err) {
          return {
            ok: false as const,
            error: err instanceof Error ? err.message : "Unable to revoke device.",
            status: err instanceof CustomerApiError ? err.status : undefined,
          };
        }
      }
      setDevices((prev) => prev.filter((d) => d.id !== id || d.isCurrent));
      return { ok: true as const };
    },
    [liveMode]
  );

  const revokeOtherDevices = useCallback(() => {
    if (liveMode) {
      void customerLiveApi
        .logoutAllSessions()
        .then(() => {
          setUser(null);
          clearAllCustomerDrafts();
        })
        .catch(() => undefined);
      return;
    }
    setDevices((prev) => prev.filter((d) => d.isCurrent));
  }, [liveMode]);

  const createOrderFromCheckout = useCallback(
    (pinCoords?: { lat: number; lng: number }) => {
      if (liveMode) {
        return {
          ok: false as const,
          errors: ["Use async live checkout handler in live mode."],
        };
      }
      const result = submitCheckoutMock({
        addressId: checkoutDraft.addressId,
        courierServiceId: checkoutDraft.courierTierId,
        paymentMethod: checkoutDraft.paymentMethod,
        paymentChannel: checkoutDraft.paymentChannel,
        couponCode: checkoutDraft.couponCode,
        orderNotes: cartNotes,
        cart,
        savedAddresses: addresses,
        pinCoords,
      });
      if (!result.ok) {
        return { ok: false as const, errors: result.errors };
      }
      setOrders((prev) => [result.order, ...prev]);
      setNotifications((prev) => [
        {
          id: `cntf_${generateNonSequentialId(16)}`,
          category: "orders_shipping",
          title: `Order ${result.order.lookupCode} Placed`,
          body: `30-minute stock hold active. Complete ${result.order.paymentLabel} payment.`,
          at: result.order.createdAt,
          unread: true,
          readAt: null,
          href: `/pay/${result.order.orderToken}`,
          entityRef: result.order.lookupCode,
        },
        ...prev,
      ]);
      setCart([]);
      setCartNotes("");
      return { ok: true as const, order: result.order };
    },
    [liveMode, addresses, cart, cartNotes, checkoutDraft]
  );

  const markOrderPaid = useCallback(
    (orderToken: string) => {
      if (liveMode) {
        void customerLiveApi
          .simulatePay(orderToken)
          .then(() => refreshOrders())
          .catch(() => undefined);
        return;
      }
      const nowIso = new Date().toISOString();
      setOrders((prev) =>
        prev.map((o) => {
          if (o.orderToken !== orderToken || o.status !== "pending_payment") {
            return o;
          }
          return {
            ...o,
            status: "paid",
            bucket: "ongoing",
            timeline: [
              ...o.timeline.map((t) => ({ ...t, done: true })),
              {
                label: "Payment Confirmed",
                detail: `${o.paymentLabel} payment verified`,
                at: nowIso,
                done: true,
              },
            ],
          };
        })
      );
    },
    [liveMode, refreshOrders]
  );

  const cancelUnpaidOrder = useCallback(
    async (orderToken: string): Promise<LiveCancelRestoreSummary | null> => {
      if (liveMode) {
        await customerLiveApi.cancelOrder(orderToken);
        await refreshOrders();
        return null;
      }
      const target = orders.find((o) => o.orderToken === orderToken);
      if (!target || target.status !== "pending_payment") {
        return null;
      }
      const nowIso = new Date().toISOString();

      // v1.4.0 W1 (#3): Cancel order WITHOUT restoring items back into cart or touching cartNotes
      setOrders((prev) =>
        prev.map((o) => {
          if (o.orderToken !== orderToken || o.status !== "pending_payment") {
            return o;
          }
          return {
            ...o,
            status: "cancelled",
            bucket: "cancelled",
            timeline: [
              ...o.timeline,
              {
                label: "Cancelled",
                detail: "Cancelled by customer before payment; stock hold released",
                at: nowIso,
                done: true,
              },
            ],
          };
        })
      );

      return null;
    },
    [liveMode, orders, refreshOrders]
  );

  const addReview = useCallback((review: VerifiedReview) => {
    setReviews((prev) => [review, ...prev]);
  }, []);

  const addReturnRequest = useCallback((req: ReturnExchangeRequest) => {
    setReturnRequests((prev) => [req, ...prev]);
    setNotifications((prev) => [
      {
        id: `cntf_${generateNonSequentialId(16)}`,
        category: "returns_refunds",
        title: `Return ${req.requestCode} Submitted`,
        body: `Your ${req.requestType === "size_exchange" ? "size exchange" : "refund"} request for ${req.orderLookupCode} is logged.`,
        at: req.createdAt,
        unread: true,
        readAt: null,
        href: `/orders/${req.orderToken}`,
        entityRef: req.requestCode,
      },
      ...prev,
    ]);
  }, []);

  const selectChatThread = useCallback(
    (threadId: string | null) => {
      setActiveChatThreadId(threadId);
      if (!threadId) {
        return;
      }
      if (liveMode) {
        void customerLiveApi
          .getChatThread(threadId)
          .then((detail) => {
            setActiveAdminCount(detail.activeAdminCount);
            setChatMessages(
              detail.messages.map((m) => ({
                id: m.id,
                senderRole: m.isAutoReply || m.senderType === "auto_reply" ? "auto_reply" : m.senderType,
                senderName: m.isAutoReply || m.senderType === "auto_reply" ? "Auto-Reply" : m.senderDisplayName,
                roleLabel: m.isAutoReply || m.senderType === "auto_reply" ? "Automated" : (m.senderRoleLabel ?? undefined),
                isAutoReply: Boolean(m.isAutoReply || m.senderType === "auto_reply"),
                at: m.createdAt,
                text: m.body,
              }))
            );
          })
          .catch(() => undefined);
        return;
      }
      setChatMessages(mockMessagesByThread[threadId] ?? []);
    },
    [liveMode, mockMessagesByThread]
  );

  const sendChatMessage = useCallback(
    (text: string, productContext?: ChatProductContext | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (liveMode) {
        const matchingProductThread = productContext
          ? chatThreads.find((t) => t.productId === productContext.id && !t.isClosed && t.status !== "closed")
          : undefined;
        const activeRow = chatThreads.find((t) => t.id === activeChatThreadId);
        const targetThreadId = productContext
          ? matchingProductThread?.id ?? null
          : activeRow && !activeRow.isClosed && activeRow.status !== "closed"
            ? activeChatThreadId
            : null;
        if (!targetThreadId && !productContext?.id) {
          // Product-only initiation & block replies on permanently closed 30-day threads.
          return;
        }
        const req = targetThreadId
          ? customerLiveApi
              .sendChatMessage(
                targetThreadId,
                trimmed,
                productContext
                  ? {
                      productId: productContext.id,
                      colorway: productContext.colorway ?? undefined,
                    }
                  : undefined
              )
              .then((res) => ({
                message: res.message,
                autoReplyMessage: res.autoReplyMessage ?? null,
              }))
          : customerLiveApi
              .createChat(trimmed, productContext!.id, productContext!.colorway ?? undefined)
              .then((res) => {
                setActiveChatThreadId(res.thread.id);
                setChatThreads((prev) =>
                  prev.some((t) => t.id === res.thread.id) ? prev : [res.thread, ...prev]
                );
                setChatMessages([]);
                return { message: res.message, autoReplyMessage: res.autoReplyMessage ?? null };
              });
        void req
          .then(({ message, autoReplyMessage }) => {
            setChatMessages((prev) => {
              const next = [...prev];
              if (!next.some((m) => m.id === message.id)) {
                next.push({
                  id: message.id,
                  senderRole: message.isAutoReply || message.senderType === "auto_reply" ? "auto_reply" : message.senderType,
                  senderName: message.isAutoReply || message.senderType === "auto_reply" ? "Auto-Reply" : message.senderDisplayName,
                  roleLabel: message.isAutoReply || message.senderType === "auto_reply" ? "Automated" : (message.senderRoleLabel ?? undefined),
                  isAutoReply: Boolean(message.isAutoReply || message.senderType === "auto_reply"),
                  at: message.createdAt,
                  text: message.body,
                  productContext: productContext?.name,
                });
              }
              if (autoReplyMessage && !next.some((m) => m.id === autoReplyMessage.id)) {
                next.push({
                  id: autoReplyMessage.id,
                  senderRole: "auto_reply",
                  senderName: "Auto-Reply",
                  roleLabel: "Automated",
                  isAutoReply: true,
                  at: autoReplyMessage.createdAt,
                  text: autoReplyMessage.body,
                  productContext: productContext?.name,
                });
              }
              return next;
            });
            setChatDraft("");
          })
          .catch(() => undefined);
        return;
      }
      const existingActiveForProduct = productContext?.id
        ? chatThreads.find((t) => t.productId === productContext.id && !t.isClosed && t.status !== "closed")
        : undefined;
      const currentRow = chatThreads.find((t) => t.id === activeChatThreadId);
      if (!productContext?.id && (!currentRow || currentRow.isClosed || currentRow.status === "closed")) {
        return;
      }
      let targetThreadId = productContext?.id
        ? existingActiveForProduct?.id ?? null
        : activeChatThreadId;
      const msg: ChatMessage = {
        id: `msg_${generateNonSequentialId(16)}`,
        senderRole: "customer",
        senderName: user?.fullName ?? "Guest",
        at: new Date().toISOString(),
        text: trimmed,
        productContext: productContext?.name,
      };
      const buildMockAutoReply = (
        threadId: string,
        inquiryProductId: string | null,
        inquiryProductName: string | null,
        inquiryColorway: string | null
      ): ChatMessage | null => {
        if (!inquiryProductId) return null;
        const dedupKey = `${threadId}::${inquiryProductId}`;
        const nowMs = Date.now();
        const lastSentMs = mockAutoReplyAtRef.current[dedupKey];
        if (lastSentMs !== undefined && nowMs - lastSentMs < 24 * 60 * 60 * 1000) {
          return null;
        }
        const rawTpl =
          MOCK_CHAT_AUTO_REPLY_OVERRIDES[inquiryProductId] ?? DEFAULT_CHAT_AUTO_REPLY_BODY;
        const tplCheck = validateChatAutoReplyTemplate(rawTpl, true);
        if (!tplCheck.ok) return null;
        const prod = products.find((p) => p.id === inquiryProductId);
        const requestedColorway = inquiryColorway?.trim() || null;
        const matchingColorVariants =
          prod && requestedColorway
            ? prod.variants.filter(
                (v) => v.colorway.trim().toLowerCase() === requestedColorway.toLowerCase()
              )
            : [];
        const stockSource =
          matchingColorVariants.length > 0 ? matchingColorVariants : (prod?.variants ?? []);
        const stockStatus =
          stockSource.length > 0
            ? computeChatStockStatus(
                stockSource.map((v) => ({
                  stockAvailable: v.stockAvailable,
                  lowStockThreshold: v.lowStockThreshold,
                }))
              )
            : "In Stock";
        const renderedRaw = renderChatAutoReplyTemplate(tplCheck.normalized, {
          customerName: user?.fullName ?? "Guest",
          productName: inquiryProductName ?? prod?.name ?? "this sneaker",
          colorway: requestedColorway ?? prod?.variants[0]?.colorway ?? null,
          stockStatus,
        });
        const rendered =
          renderedRaw.length > CHAT_AUTO_REPLY_MAX_LENGTH
            ? renderedRaw.slice(0, CHAT_AUTO_REPLY_MAX_LENGTH)
            : renderedRaw;
        mockAutoReplyAtRef.current[dedupKey] = nowMs;
        return {
          id: `msg_auto_${generateNonSequentialId(16)}`,
          senderRole: "auto_reply",
          senderName: "Auto-Reply",
          roleLabel: "Automated",
          isAutoReply: true,
          at: new Date(nowMs + 1000).toISOString(),
          text: rendered,
          productContext: inquiryProductName ?? prod?.name,
        };
      };

      if (!targetThreadId && productContext?.id) {
        targetThreadId = `cht_mock_${generateNonSequentialId(16)}`;
        setChatThreads((prev) => [
          {
            id: targetThreadId!,
            topic: "product_inquiry",
            productId: productContext.id,
            productName: productContext.name,
            productImage: productContext.image ?? null,
            orderLookupCode: null,
            status: "open",
            isClosed: false,
            closedReason: null,
            closedAt: null,
            lastActivityAt: msg.at,
            lastMessageAt: msg.at,
            lastMessageAtWib: "Just now",
          },
          ...prev,
        ]);
        const autoReply = buildMockAutoReply(
          targetThreadId,
          productContext.id,
          productContext.name,
          productContext.colorway ?? null
        );
        const batch: ChatMessage[] = autoReply ? [msg, autoReply] : [msg];
        setActiveChatThreadId(targetThreadId);
        setMockMessagesByThread((prev) => ({ ...prev, [targetThreadId!]: batch }));
        setChatMessages(batch);
        setChatDraft("");
        return;
      }
      if (targetThreadId) {
        const inquiryProductId = productContext?.id ?? currentRow?.productId ?? null;
        const inquiryProductName = productContext?.name ?? currentRow?.productName ?? null;
        const autoReply = buildMockAutoReply(
          targetThreadId,
          inquiryProductId,
          inquiryProductName,
          productContext?.colorway ?? null
        );
        const appended: ChatMessage[] = autoReply ? [msg, autoReply] : [msg];
        setMockMessagesByThread((prev) => {
          const existing = prev[targetThreadId!] ?? [];
          const next = [...existing];
          for (const item of appended) {
            if (!next.some((m) => m.id === item.id)) next.push(item);
          }
          return { ...prev, [targetThreadId!]: next };
        });
        setChatMessages((prev) => {
          const next = [...prev];
          for (const item of appended) {
            if (!next.some((m) => m.id === item.id)) next.push(item);
          }
          return next;
        });
      }
      setChatDraft("");
    },
    [liveMode, activeChatThreadId, chatThreads, products, user?.fullName]
  );

  const pushMockNotification = useCallback(
    (input: {
      category: CustomerNotificationCategory;
      title: string;
      body: string;
      href?: string | null;
    }) => {
      if (liveMode) return;
      const nowIso = new Date().toISOString();
      const suffix = Math.random().toString(36).slice(2, 10);
      setNotifications((prev) => [
        {
          id: `cntf_sec_${Date.now().toString(36)}_${suffix}`,
          category: input.category,
          title: input.title,
          body: input.body,
          at: nowIso,
          unread: true,
          readAt: null,
          href: input.href ?? null,
          entityRef: null,
        },
        ...prev,
      ]);
    },
    [liveMode]
  );

  const setNotificationReadState = useCallback(
    async (id: string, isRead: boolean) => {
      const nowIso = isRead ? new Date().toISOString() : null;
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, unread: !isRead, readAt: nowIso } : n))
      );
      if (liveMode) {
        try {
          const res = await customerLiveApi.setNotificationReadState(id, isRead);
          setLiveUnreadCount(res.unreadCount);
          setLiveUnreadByCategory(res.unreadByCategory);
        } catch {
          void refreshNotifications();
        }
      }
    },
    [liveMode, refreshNotifications]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      void setNotificationReadState(id, true);
    },
    [setNotificationReadState]
  );

  const markAllNotificationsRead = useCallback(
    async (category?: CustomerNotificationCategory) => {
      const nowIso = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((n) =>
          !category || n.category === category
            ? { ...n, unread: false, readAt: n.readAt ?? nowIso }
            : n
        )
      );
      if (liveMode) {
        try {
          const res = await customerLiveApi.markAllNotificationsRead(category);
          setLiveUnreadCount(res.unreadCount);
          setLiveUnreadByCategory(res.unreadByCategory);
        } catch {
          void refreshNotifications();
        }
      }
    },
    [liveMode, refreshNotifications]
  );

  const addSupportTicket = useCallback((ticket: SupportTicket) => {
    setSupportTickets((prev) => [ticket, ...prev]);
  }, []);

  const recordDataExport = useCallback(() => {
    setLastExportAtMs(Date.now());
  }, []);

  const anonymizeAndDeleteAccount = useCallback(() => {
    setUser(null);
    if (!liveMode) {
      writeMockSessionId(null);
      mockAutoReplyAtRef.current = {};
      setChatThreads(DEFAULT_MOCK_CHAT_THREADS);
      setChatMessages(CUSTOMER_CHAT_MESSAGES);
    }
    clearAllCustomerDrafts();
    setCart([]);
    setCartNotes("");
    setLiveCartItems([]);
    setLiveCartPricing(null);
    setWishlist([]);
    dismissWishlistToast();
    setStockAlerts([]);
    setAddresses([]);
    setAttachedPayments([]);
    setChatDraft("");
  }, [liveMode, dismissWishlistToast]);

  const cartCount = useMemo(
    () =>
      liveMode
        ? liveCartItems.reduce((sum, i) => sum + i.quantity, 0)
        : cart.reduce((sum, i) => sum + i.qty, 0),
    [liveMode, liveCartItems, cart]
  );
  const unreadNotificationsByCategory = useMemo(() => {
    if (liveMode) return liveUnreadByCategory;
    const counts: Record<CustomerNotificationCategory, number> = {
      orders_shipping: 0,
      returns_refunds: 0,
      support_chat: 0,
      account_security: 0,
    };
    for (const n of notifications) {
      if (n.unread && (CUSTOMER_NOTIFICATION_CATEGORIES as readonly string[]).includes(n.category)) {
        counts[n.category] += 1;
      }
    }
    return counts;
  }, [liveMode, liveUnreadByCategory, notifications]);

  const unreadNotificationCount = useMemo(
    () => (liveMode ? liveUnreadCount : notifications.filter((n) => n.unread).length),
    [liveMode, liveUnreadCount, notifications]
  );

  const value: CustomerContextValue = {
    liveMode,
    authStatus,
    user,
    sessionTiming,
    authRedirectReason,
    clearAuthRedirectReason,
    refreshSession,
    clearSessionOnExpiry,
    signInAsPersona,
    hydrateLiveUser,
    signOut,
    updateProfileName,
    updateProfile,
    applyVerifiedEmailMock,
    togglePasskey,
    products,
    couriers,
    liveCartItems,
    liveCartPricing,
    activeAdminCount,
    refreshCart,
    refreshOrders,
    refreshAddresses,
    refreshSessions,
    refreshTickets,
    wishlist,
    wishlistToast,
    dismissWishlistToast,
    toggleWishlist,
    addToWishlist,
    stockAlerts,
    toggleStockAlert,
    cart,
    cartNotes,
    cartCount,
    cartError,
    clearCartError,
    addToCart,
    updateCartQty,
    removeFromCart,
    updateCartNote,
    updateCartNotes,
    checkoutDraft,
    updateCheckoutDraft,
    addresses,
    addAddress,
    setDefaultAddress,
    removeAddress,
    attachedPayments,
    linkPaymentRef,
    unlinkPaymentRef,
    devices,
    revokeDevice,
    revokeOtherDevices,
    orders,
    createOrderFromCheckout,
    markOrderPaid,
    cancelUnpaidOrder,
    reviews,
    addReview,
    returnRequests,
    addReturnRequest,
    chatThreads,
    activeChatThreadId,
    selectChatThread,
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
    notifications,
    unreadNotificationCount,
    unreadNotificationsByCategory,
    refreshNotifications,
    pushMockNotification,
    setNotificationReadState,
    markNotificationRead,
    markAllNotificationsRead,
    supportTickets,
    addSupportTicket,
    lastExportAtMs,
    recordDataExport,
    anonymizeAndDeleteAccount,
  };

  return (
    <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>
  );
}

export function useCustomer(): CustomerContextValue {
  const ctx = useContext(CustomerContext);
  if (!ctx) {
    throw new Error("useCustomer must be used inside <CustomerProvider>");
  }
  return ctx;
}
