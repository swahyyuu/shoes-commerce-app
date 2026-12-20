import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PaymentChannel } from "@aus/shared/contracts/common";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  CUSTOMER_CHAT_MESSAGES,
  CUSTOMER_MOCK_PERSONAS,
  CUSTOMER_NOTIFICATIONS,
  CUSTOMER_ORDERS,
  CUSTOMER_REVIEWS,
  INITIAL_ACTIVE_DEVICES,
  INITIAL_ATTACHED_PAYMENTS,
  INITIAL_SAVED_ADDRESSES,
  INITIAL_SUPPORT_TICKETS,
  SEED_COURIERS,
  SEED_PRODUCTS,
  type ActiveDevice,
  type AttachedPaymentRef,
  type ChatMessage,
  type CustomerNotification,
  type CustomerOrder,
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
  submitCheckoutMock,
} from "../services/customerApi";

export type CustomerAuthStatus = "checking" | "authenticated" | "unauthenticated";

export interface CheckoutDraft {
  addressId: string;
  courierTierId: string;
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
  paymentChannel: "gopay",
  couponCode: "ALPHA10",
};

const DEFAULT_WISHLIST: string[] = [
  SEED_PRODUCTS[0]!.id,
  SEED_PRODUCTS[8]!.id,
];

interface CustomerContextValue {
  authStatus: CustomerAuthStatus;
  user: SafeCustomerProfile | null;
  signInAsPersona: (profile: SafeCustomerProfile) => void;
  signOut: () => void;
  updateProfileName: (fullName: string) => void;
  togglePasskey: () => void;

  wishlist: string[];
  toggleWishlist: (productId: string) => void;
  stockAlerts: string[];
  toggleStockAlert: (variantId: string) => void;

  cart: CartItem[];
  cartCount: number;
  addToCart: (productId: string, variantId: string) => void;
  updateCartQty: (variantId: string, delta: number) => void;
  removeFromCart: (variantId: string) => void;
  updateCartNote: (variantId: string, note: string) => void;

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
  revokeDevice: (id: string) => void;
  revokeOtherDevices: () => void;

  orders: CustomerOrder[];
  createOrderFromCheckout: (pinCoords?: { lat: number; lng: number }) =>
    | { ok: true; order: CustomerOrder }
    | { ok: false; errors: string[] };
  markOrderPaid: (orderToken: string) => void;
  cancelUnpaidOrder: (orderToken: string) => void;

  reviews: VerifiedReview[];
  addReview: (review: VerifiedReview) => void;

  returnRequests: ReturnExchangeRequest[];
  addReturnRequest: (req: ReturnExchangeRequest) => void;

  chatMessages: ChatMessage[];
  chatDraft: string;
  setChatDraft: (val: string) => void;
  sendChatMessage: (text: string, productContext?: string) => void;

  notifications: CustomerNotification[];
  unreadNotificationCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;

  supportTickets: SupportTicket[];
  addSupportTicket: (ticket: SupportTicket) => void;

  lastExportAtMs: number | null;
  recordDataExport: () => void;
  anonymizeAndDeleteAccount: () => void;
}

const CustomerContext = createContext<CustomerContextValue | null>(null);

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SafeCustomerProfile | null>(() => {
    const savedId = readMockSessionId();
    if (!savedId) return null;
    return CUSTOMER_MOCK_PERSONAS.find((p) => p.id === savedId) ?? null;
  });

  const authStatus: CustomerAuthStatus = user
    ? "authenticated"
    : "unauthenticated";

  const [wishlist, setWishlist] = useState<string[]>(() =>
    readDraft<string[]>("wishlist", DEFAULT_WISHLIST)
  );
  const [stockAlerts, setStockAlerts] = useState<string[]>(() =>
    readDraft<string[]>("stockAlerts", [])
  );
  const [cart, setCart] = useState<CartItem[]>(() =>
    readDraft<CartItem[]>("cart", DEFAULT_CART)
  );
  const [checkoutDraft, setCheckoutDraft] = useState<CheckoutDraft>(() =>
    readDraft<CheckoutDraft>("checkout", DEFAULT_CHECKOUT_DRAFT)
  );
  const [chatDraft, setChatDraft] = useState<string>(() =>
    readDraft<string>("chatDraft", "")
  );

  const [addresses, setAddresses] = useState<SavedAddress[]>(
    INITIAL_SAVED_ADDRESSES
  );
  const [attachedPayments, setAttachedPayments] = useState<
    AttachedPaymentRef[]
  >(INITIAL_ATTACHED_PAYMENTS);
  const [devices, setDevices] = useState<ActiveDevice[]>(
    INITIAL_ACTIVE_DEVICES
  );
  const [orders, setOrders] = useState<CustomerOrder[]>(CUSTOMER_ORDERS);
  const [reviews, setReviews] = useState<VerifiedReview[]>(CUSTOMER_REVIEWS);
  const [returnRequests, setReturnRequests] = useState<ReturnExchangeRequest[]>(
    []
  );
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(
    CUSTOMER_CHAT_MESSAGES
  );
  const [notifications, setNotifications] = useState<CustomerNotification[]>(
    CUSTOMER_NOTIFICATIONS
  );
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>(
    INITIAL_SUPPORT_TICKETS
  );
  const [lastExportAtMs, setLastExportAtMs] = useState<number | null>(null);

  useEffect(() => {
    writeDraft("wishlist", wishlist);
  }, [wishlist]);

  useEffect(() => {
    writeDraft("stockAlerts", stockAlerts);
  }, [stockAlerts]);

  useEffect(() => {
    writeDraft("cart", cart);
  }, [cart]);

  useEffect(() => {
    writeDraft("checkout", checkoutDraft);
  }, [checkoutDraft]);

  useEffect(() => {
    writeDraft("chatDraft", chatDraft);
  }, [chatDraft]);

  const signInAsPersona = useCallback((profile: SafeCustomerProfile) => {
    setUser(profile);
    writeMockSessionId(profile.id);
  }, []);

  const signOut = useCallback(() => {
    setUser(null);
    writeMockSessionId(null);
    clearAllCustomerDrafts();
    setChatDraft("");
  }, []);

  const updateProfileName = useCallback((fullName: string) => {
    const trimmed = fullName.trim();
    if (trimmed.length < 2) return;
    setUser((prev) => (prev ? { ...prev, fullName: trimmed } : prev));
  }, []);

  const togglePasskey = useCallback(() => {
    setUser((prev) =>
      prev ? { ...prev, passkeyEnabled: !prev.passkeyEnabled } : prev
    );
  }, []);

  const toggleWishlist = useCallback((productId: string) => {
    setWishlist((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  }, []);

  const toggleStockAlert = useCallback((variantId: string) => {
    setStockAlerts((prev) =>
      prev.includes(variantId)
        ? prev.filter((id) => id !== variantId)
        : [...prev, variantId]
    );
  }, []);

  const addToCart = useCallback((productId: string, variantId: string) => {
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
  }, []);

  const updateCartQty = useCallback((variantId: string, delta: number) => {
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
  }, []);

  const removeFromCart = useCallback((variantId: string) => {
    setCart((prev) => prev.filter((i) => i.variantId !== variantId));
  }, []);

  const updateCartNote = useCallback((variantId: string, note: string) => {
    setCart((prev) =>
      prev.map((i) =>
        i.variantId === variantId ? { ...i, note: note.slice(0, 200) } : i
      )
    );
  }, []);

  const updateCheckoutDraft = useCallback((patch: Partial<CheckoutDraft>) => {
    setCheckoutDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const addAddress = useCallback((addr: Omit<SavedAddress, "id">) => {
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
  }, []);

  const setDefaultAddress = useCallback((id: string) => {
    setAddresses((prev) =>
      prev.map((a) => ({ ...a, isDefault: a.id === id }))
    );
    setCheckoutDraft((prev) => ({ ...prev, addressId: id }));
  }, []);

  const removeAddress = useCallback((id: string) => {
    setAddresses((prev) => {
      const next = prev.filter((a) => a.id !== id);
      if (next.length > 0 && !next.some((a) => a.isDefault)) {
        next[0] = { ...next[0]!, isDefault: true };
      }
      return next;
    });
  }, []);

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

  const revokeDevice = useCallback((id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id || d.isCurrent));
  }, []);

  const revokeOtherDevices = useCallback(() => {
    setDevices((prev) => prev.filter((d) => d.isCurrent));
  }, []);

  const createOrderFromCheckout = useCallback((pinCoords?: { lat: number; lng: number }) => {
    const result = submitCheckoutMock({
      addressId: checkoutDraft.addressId,
      courierServiceId: checkoutDraft.courierTierId,
      paymentChannel: checkoutDraft.paymentChannel,
      couponCode: checkoutDraft.couponCode,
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
        id: `ntf_${generateNonSequentialId(16)}`,
        title: `Order ${result.order.lookupCode} Placed`,
        body: `30-minute stock hold active. Complete ${result.order.paymentLabel} payment.`,
        at: result.order.createdAt,
        unread: true,
        href: `/pay/${result.order.orderToken}`,
      },
      ...prev,
    ]);
    setCart([]);
    return { ok: true as const, order: result.order };
  }, [addresses, cart, checkoutDraft]);

  const markOrderPaid = useCallback((orderToken: string) => {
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
              detail: `${o.paymentLabel} sandbox payment verified`,
              at: nowIso,
              done: true,
            },
          ],
        };
      })
    );
  }, []);

  const cancelUnpaidOrder = useCallback((orderToken: string) => {
    const nowIso = new Date().toISOString();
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
              detail: "Cancelled by customer before payment; stock & coupon restored",
              at: nowIso,
              done: true,
            },
          ],
        };
      })
    );
  }, []);

  const addReview = useCallback((review: VerifiedReview) => {
    setReviews((prev) => [review, ...prev]);
  }, []);

  const addReturnRequest = useCallback((req: ReturnExchangeRequest) => {
    setReturnRequests((prev) => [req, ...prev]);
    setNotifications((prev) => [
      {
        id: `ntf_${generateNonSequentialId(16)}`,
        title: `Return ${req.requestCode} Submitted`,
        body: `Your ${req.requestType === "size_exchange" ? "size exchange" : "refund"} request for ${req.orderLookupCode} is logged.`,
        at: req.createdAt,
        unread: true,
        href: `/orders/${req.orderToken}`,
      },
      ...prev,
    ]);
  }, []);

  const sendChatMessage = useCallback(
    (text: string, productContext?: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setChatMessages((prev) => [
        ...prev,
        {
          id: `msg_${generateNonSequentialId(16)}`,
          senderRole: "customer",
          senderName: user?.fullName ?? "Guest",
          at: new Date().toISOString(),
          text: trimmed,
          productContext,
        },
      ]);
      setChatDraft("");
    },
    [user?.fullName]
  );

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
    );
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  }, []);

  const addSupportTicket = useCallback((ticket: SupportTicket) => {
    setSupportTickets((prev) => [ticket, ...prev]);
  }, []);

  const recordDataExport = useCallback(() => {
    setLastExportAtMs(Date.now());
  }, []);

  const anonymizeAndDeleteAccount = useCallback(() => {
    setUser(null);
    writeMockSessionId(null);
    clearAllCustomerDrafts();
    setCart([]);
    setWishlist([]);
    setStockAlerts([]);
    setAddresses([]);
    setAttachedPayments([]);
    setChatDraft("");
  }, []);

  const cartCount = useMemo(
    () => cart.reduce((sum, i) => sum + i.qty, 0),
    [cart]
  );
  const unreadNotificationCount = useMemo(
    () => notifications.filter((n) => n.unread).length,
    [notifications]
  );

  const value: CustomerContextValue = {
    authStatus,
    user,
    signInAsPersona,
    signOut,
    updateProfileName,
    togglePasskey,
    wishlist,
    toggleWishlist,
    stockAlerts,
    toggleStockAlert,
    cart,
    cartCount,
    addToCart,
    updateCartQty,
    removeFromCart,
    updateCartNote,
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
    chatMessages,
    chatDraft,
    setChatDraft,
    sendChatMessage,
    notifications,
    unreadNotificationCount,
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
