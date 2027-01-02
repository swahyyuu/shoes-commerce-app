import { SEED_PRODUCTS } from "@aus/shared/fixtures/catalog";
import {
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
} from "@aus/shared/fixtures/commerce";
import type {
  CustomerNotificationCategory,
  OrderStatus,
  PaymentChannel,
  PaymentMethod,
  ReviewTopic,
} from "@aus/shared/contracts/common";

export {
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
};

export interface CustomerSessionTiming {
  expiresAt: string;
  absoluteExpiresAt: string;
  idleTimeoutSeconds: number;
  warningWindowSeconds: number;
}

export const CUSTOMER_SESSION_POLICY = {
  idleTimeoutSeconds: 30 * 60, // 30 minutes
  absoluteMaxSeconds: 24 * 60 * 60, // 24 hours
  warningWindowSeconds: 120, // 2 minutes
  heartbeatThrottleSeconds: 5 * 60, // 5 minutes
} as const;

/** Deterministic session timing fixture metadata for VITE_USE_MOCKS=true (never stores raw tokens). */
export function createMockCustomerSession(
  nowMs = Date.now(),
  overrides?: Partial<{
    idleTimeoutSeconds: number;
    absoluteMaxSeconds: number;
    warningWindowSeconds: number;
  }>
): CustomerSessionTiming {
  const idleTimeoutSeconds =
    overrides?.idleTimeoutSeconds ?? CUSTOMER_SESSION_POLICY.idleTimeoutSeconds;
  const absoluteMaxSeconds =
    overrides?.absoluteMaxSeconds ?? CUSTOMER_SESSION_POLICY.absoluteMaxSeconds;
  const warningWindowSeconds =
    overrides?.warningWindowSeconds ?? CUSTOMER_SESSION_POLICY.warningWindowSeconds;
  const expiresMs = Math.min(
    nowMs + idleTimeoutSeconds * 1000,
    nowMs + absoluteMaxSeconds * 1000
  );
  return {
    expiresAt: new Date(expiresMs).toISOString(),
    absoluteExpiresAt: new Date(nowMs + absoluteMaxSeconds * 1000).toISOString(),
    idleTimeoutSeconds,
    warningWindowSeconds,
  };
}

export interface SafeCustomerProfile {
  id: string;
  fullName: string;
  email: string;
  emailMasked: string;
  phone?: string | null;
  phoneMasked: string;
  termsVersion: string;
  termsAcceptedAt: string;
  createdAt?: string;
  isDormant30Days: boolean;
  lastActiveAt: string;
  passkeyEnabled: boolean;
}

export const CUSTOMER_MOCK_PERSONAS: SafeCustomerProfile[] = [
  {
    id: "cst_act_M8pK4tYqL2xN7wRz",
    fullName: "Budi Hartono",
    email: "budi@aus.local",
    emailMasked: "b***@aus.local",
    phone: "+6281234564821",
    phoneMasked: "+628****4821",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-09-10T04:15:00.000Z",
    createdAt: "2026-09-10T04:15:00.000Z",
    isDormant30Days: false,
    lastActiveAt: "2026-12-20T11:30:00.000Z",
    passkeyEnabled: true,
  },
  {
    id: "cst_drm_Q5vR9nJxP6mK3wHt",
    fullName: "Sari Kusuma",
    email: "sari@aus.local",
    emailMasked: "s***@aus.local",
    phone: null,
    phoneMasked: "",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-08-01T07:20:00.000Z",
    createdAt: "2026-08-01T07:20:00.000Z",
    isDormant30Days: true,
    lastActiveAt: "2026-11-05T09:00:00.000Z",
    passkeyEnabled: false,
  },
];

export const CUSTOMER_PERSONAS_SAFE = CUSTOMER_MOCK_PERSONAS[0]!;

export interface SavedAddress {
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

export const INITIAL_SAVED_ADDRESSES: SavedAddress[] = [
  {
    id: "adr_jkt_K8mP2xLqR7vN4wTz",
    label: "Home",
    recipientName: "Budi Hartono",
    recipientPhone: "+6281234564821",
    province: "DKI Jakarta",
    city: "Jakarta Selatan",
    district: "Kebayoran Baru",
    postalCode: "12190",
    streetAddress: "Jl. Senopati No. 48",
    courierNotes: "Ring the black gate bell twice.",
    latitude: -6.2297,
    longitude: 106.8091,
    isDefault: true,
  },
  {
    id: "adr_bdg_B4nQ8yWrM3kP6vCx",
    label: "Office",
    recipientName: "Budi Hartono",
    recipientPhone: "+6281234564821",
    province: "Jawa Barat",
    city: "Bandung",
    district: "Coblong",
    postalCode: "40132",
    streetAddress: "Jl. Ir. H. Juanda No. 112",
    courierNotes: "Drop at lobby reception.",
    latitude: -6.8851,
    longitude: 107.6138,
    isDefault: false,
  },
];

export interface AttachedPaymentRef {
  id: string;
  channel: PaymentChannel;
  label: string;
  maskedRef: string;
  linkedAt: string;
}

export const INITIAL_ATTACHED_PAYMENTS: AttachedPaymentRef[] = [
  {
    id: "pay_ref_K8mP2xLqR7vN4wTz",
    channel: "gopay",
    label: "GoPay",
    maskedRef: "GoPay •••• 4821",
    linkedAt: "2026-10-02T05:10:00.000Z",
  },
  {
    id: "pay_ref_B4nQ8yWrM3kP6vCx",
    channel: "va_bca",
    label: "BCA VA Alias",
    maskedRef: "BCA VA •••• 7721",
    linkedAt: "2026-11-11T09:30:00.000Z",
  },
];

export interface ActiveDevice {
  id: string;
  deviceLabel: string;
  city: string;
  lastActiveAt: string;
  isCurrent: boolean;
}

export const INITIAL_ACTIVE_DEVICES: ActiveDevice[] = [
  {
    id: "dev_cur_K8mP2xLqR7vN4wTz",
    deviceLabel: "Chrome on Windows 11",
    city: "Jakarta",
    lastActiveAt: "2026-12-20T11:30:00.000Z",
    isCurrent: true,
  },
  {
    id: "dev_mob_B4nQ8yWrM3kP6vCx",
    deviceLabel: "Safari on iPhone",
    city: "Bandung",
    lastActiveAt: "2026-12-18T14:20:00.000Z",
    isCurrent: false,
  },
];

export interface SupportTicket {
  id: string;
  lookupCode: string;
  category: string;
  orderLookupCode?: string;
  subject: string;
  message: string;
  status: "open" | "answered" | "resolved";
  createdAt: string;
}

export const INITIAL_SUPPORT_TICKETS: SupportTicket[] = [
  {
    id: "tkt_1_K8mP2xLqR7vN4wTz",
    lookupCode: "TKT-4M9K2P",
    category: "orders_shipping",
    orderLookupCode: "AUS-8K4P2M",
    subject: "Delivery ETA confirmation for Jakarta Selatan",
    message: "Checking whether JNE REG delivers on Saturday afternoon.",
    status: "answered",
    createdAt: "2026-12-19T05:12:00.000Z",
  },
];

export interface VerifiedReview {
  id: string;
  productId?: string;
  productName?: string;
  productImage?: string | null;
  productPath?: string;
  orderToken?: string;
  author: string;
  city?: string;
  rating: number;
  dateIso: string;
  verified: boolean;
  sizeBought: string;
  comment: string;
  photos?: string[];
  mediaUrls?: string[];
  topics?: ReviewTopic[];
}

export interface ReturnExchangeRequest {
  id: string;
  requestCode: string;
  orderToken: string;
  orderLookupCode: string;
  requestType: "refund" | "size_exchange";
  requestedSizeEu?: number;
  reason: string;
  status: "submitted";
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  senderRole: "customer" | "staff" | "auto_reply";
  senderName: string;
  roleLabel?: string;
  isAutoReply?: boolean;
  at: string;
  text: string;
  productContext?: string;
}

export interface CustomerNotification {
  id: string;
  category: CustomerNotificationCategory;
  title: string;
  body: string;
  at: string;
  unread: boolean;
  readAt?: string | null;
  href: string | null;
  entityRef?: string | null;
}

export interface CustomerOrderItem {
  productId: string;
  variantId?: string;
  name: string;
  brand: string;
  colorway: string;
  sizeEu: number;
  qty: number;
  unitPriceIdr: number;
  compareAtPriceIdr?: number | null;
  itemNote?: string;
  image: string;
}

export interface CustomerOrder {
  orderToken: string;
  lookupCode: string;
  status: OrderStatus;
  bucket: "ongoing" | "succeed" | "cancelled";
  createdAt: string;
  deliveredAt?: string;
  paymentExpiresAt?: string;
  courierName: string;
  courierTier: string;
  awb: string | null;
  paymentMethod?: PaymentMethod | null;
  paymentChannel: PaymentChannel;
  paymentLabel: string;
  subtotalIdr: number;
  discountIdr: number;
  shippingFeeIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  couponCode: string | null;
  orderNotes?: string | null;
  restoredToCartAt?: string | null;
  shippingCoordinates?: { lat: number; lng: number };
  shippingAddress?: {
    name?: string | null;
    phone?: string | null;
    address?: string | null;
    district?: string | null;
    city?: string | null;
    province?: string | null;
    postalCode?: string | null;
  } | null;
  items: CustomerOrderItem[];
  timeline: Array<{
    label: string;
    detail: string;
    at: string;
    done: boolean;
  }>;
}

export const CUSTOMER_ORDERS: CustomerOrder[] = [
  {
    orderToken: "ord_tkn_K8mP2xLqR7vN4wTz", // gitleaks:allow
    lookupCode: "AUS-8K4P2M",
    status: "shipped",
    bucket: "ongoing",
    createdAt: "2026-12-18T03:15:00.000Z",
    courierName: "JNE",
    courierTier: "REG",
    awb: "JNE0084927164ID",
    paymentChannel: "gopay",
    paymentLabel: "GoPay",
    subtotalIdr: 394000,
    discountIdr: 50000,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 37840,
    totalIdr: 399340,
    couponCode: "LOCAL50K",
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Senopati No. 48, Kebayoran Baru",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12190",
    },
    items: [
      {
        productId: "prd_vns_OskBkWh5M9q3XnR6",
        name: "Old Skool Skate Style — Black White",
        brand: "Vans",
        colorway: "Black/White",
        sizeEu: 42,
        qty: 1,
        unitPriceIdr: 749000,
        image: "/shoes-catalog/vans-old-skool/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "30-minute stock hold confirmed", at: "2026-12-18T03:15:00.000Z", done: true },
      { label: "Payment Completed", detail: "GoPay payment verified", at: "2026-12-18T03:18:00.000Z", done: true },
      { label: "Order Packed", detail: "Double-boxed at Jakarta hub", at: "2026-12-18T07:42:00.000Z", done: true },
      { label: "In Transit · Shipping", detail: "Departed Jakarta Selatan Hub · JNE REG (AWB JNE0084927164ID)", at: "2026-12-19T02:10:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
    lookupCode: "AUS-3R9W5T",
    status: "delivered",
    bucket: "succeed",
    createdAt: "2026-12-12T06:20:00.000Z",
    deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    courierName: "SiCepat",
    courierTier: "BEST",
    awb: "SCP9910283746",
    paymentChannel: "qris",
    paymentLabel: "QRIS",
    subtotalIdr: 1549000,
    discountIdr: 150000,
    shippingFeeIdr: 28000,
    serviceChargeIdr: 2500,
    taxIdr: 153890,
    totalIdr: 1583390,
    couponCode: "ALPHA10",
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Senopati No. 48, Kebayoran Baru",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12190",
    },
    items: [
      {
        productId: "prd_nke_Af1LwWh7K3m9PqR2",
        name: "Air Force 1 Low Style — Triple White",
        brand: "Nike",
        colorway: "Triple White",
        sizeEu: 42,
        qty: 1,
        unitPriceIdr: 1316000,
        image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "Stock reserved", at: "2026-12-12T06:20:00.000Z", done: true },
      { label: "Payment Completed", detail: "QRIS verified", at: "2026-12-12T06:23:00.000Z", done: true },
      { label: "Order Packed", detail: "Packed at Alpha Universal Warehouse", at: "2026-12-12T10:10:00.000Z", done: true },
      { label: "In Transit · Shipping", detail: "SiCepat BEST · AWB SCP9910283746", at: "2026-12-13T04:00:00.000Z", done: true },
      { label: "Delivered", detail: "Received by Budi Hartono", at: "2026-12-16T08:45:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_H7cV5jNsT2mL9qKp", // gitleaks:allow
    lookupCode: "AUS-7N2Q8X",
    status: "pending_payment",
    bucket: "ongoing",
    createdAt: "2026-12-27T11:20:00.000Z",
    paymentExpiresAt: new Date(Date.now() + 26 * 60_000).toISOString(),
    courierName: "AnterAja",
    courierTier: "Regular",
    awb: null,
    paymentChannel: "va_bca",
    paymentLabel: "BCA Virtual Account",
    subtotalIdr: 289000,
    discountIdr: 0,
    shippingFeeIdr: 13000,
    serviceChargeIdr: 2500,
    taxIdr: 31790,
    totalIdr: 336290,
    couponCode: null,
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Senopati No. 48, Kebayoran Baru",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12190",
    },
    items: [
      {
        productId: "prd_cnv_ChkHiBk8T2k5LqV7",
        variantId: SEED_PRODUCTS.find((p) => p.id === "prd_cnv_ChkHiBk8T2k5LqV7")?.variants[2]?.id ?? SEED_PRODUCTS.find((p) => p.id === "prd_cnv_ChkHiBk8T2k5LqV7")?.variants[0]?.id,
        name: "Chuck Taylor High-Top Style — Black Canvas",
        brand: "Converse",
        colorway: "Black/White",
        sizeEu: 40,
        qty: 1,
        unitPriceIdr: 899000,
        image: "/shoes-catalog/converse-chuck-taylor-all-star-high-top/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "Order created, awaiting BCA Virtual Account payment.", at: "2026-12-27T11:20:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_W3zF6dRyX8hJ2bVn", // gitleaks:allow
    lookupCode: "AUS-5M1K9Z",
    status: "cancelled",
    bucket: "cancelled",
    createdAt: "2026-12-09T09:10:00.000Z",
    courierName: "J&T Express",
    courierTier: "EZ",
    awb: null,
    paymentChannel: "dana",
    paymentLabel: "DANA",
    subtotalIdr: 329000,
    discountIdr: 0,
    shippingFeeIdr: 16000,
    serviceChargeIdr: 2500,
    taxIdr: 36190,
    totalIdr: 383690,
    couponCode: null,
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Ir. H. Juanda No. 112, Coblong",
      city: "Bandung",
      province: "Jawa Barat",
      postalCode: "40132",
    },
    items: [
      {
        productId: "prd_rbk_ClbC85Ch4M7v2YqR",
        name: "Club C 85 Court Style — Chalk White",
        brand: "Reebok",
        colorway: "Chalk/Off-White",
        sizeEu: 40,
        qty: 1,
        unitPriceIdr: 1199000,
        image: "/shoes-catalog/reebok-club-c-85/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "30-minute stock hold started", at: "2026-12-09T09:10:00.000Z", done: true },
      { label: "Cancelled", detail: "Auto-expired after 30 minutes unpaid; stock released", at: "2026-12-09T09:40:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_P6xM9kLrT4vN2wQa", // gitleaks:allow
    lookupCode: "AUS-2J6T4P",
    status: "delivered",
    bucket: "succeed",
    createdAt: "2026-12-04T04:10:00.000Z",
    deliveredAt: "2026-12-07T08:00:00.000Z",
    courierName: "JNE",
    courierTier: "YES",
    awb: "JNE0084112299ID",
    paymentChannel: "va_bni",
    paymentLabel: "BNI Virtual Account",
    subtotalIdr: 2598000,
    discountIdr: 0,
    shippingFeeIdr: 24000,
    serviceChargeIdr: 2500,
    taxIdr: 285780,
    totalIdr: 2910280,
    couponCode: null,
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Senopati No. 48, Kebayoran Baru",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12190",
    },
    items: [
      {
        productId: SEED_PRODUCTS[2]!.id,
        variantId: SEED_PRODUCTS[2]!.variants[0]?.id,
        name: SEED_PRODUCTS[2]!.name,
        brand: SEED_PRODUCTS[2]!.brand,
        colorway: SEED_PRODUCTS[2]!.variants[0]?.colorway ?? "Core",
        sizeEu: SEED_PRODUCTS[2]!.variants[0]?.sizeEu ?? 42,
        qty: 1,
        unitPriceIdr: 1299000,
        image: SEED_PRODUCTS[2]!.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      },
      {
        productId: SEED_PRODUCTS[3]!.id,
        variantId: SEED_PRODUCTS[3]!.variants[0]?.id,
        name: SEED_PRODUCTS[3]!.name,
        brand: SEED_PRODUCTS[3]!.brand,
        colorway: SEED_PRODUCTS[3]!.variants[0]?.colorway ?? "Core",
        sizeEu: SEED_PRODUCTS[3]!.variants[0]?.sizeEu ?? 42,
        qty: 1,
        unitPriceIdr: 1299000,
        image: SEED_PRODUCTS[3]!.images[0] ?? "/shoes-catalog/vans-old-skool/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "Order confirmed", at: "2026-12-04T04:10:00.000Z", done: true },
      { label: "Payment Completed", detail: "BNI VA verified", at: "2026-12-04T04:15:00.000Z", done: true },
      { label: "Order Packed", detail: "Double-boxed at Alpha Warehouse", at: "2026-12-04T09:00:00.000Z", done: true },
      { label: "In Transit · Shipping", detail: "JNE YES · AWB JNE0084112299ID", at: "2026-12-05T02:00:00.000Z", done: true },
      { label: "Delivered", detail: "Received at front desk", at: "2026-12-07T08:00:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_L2wK8pQrM5nV7xBc", // gitleaks:allow
    lookupCode: "AUS-9C3L7V",
    status: "delivered",
    bucket: "succeed",
    createdAt: "2026-11-28T07:30:00.000Z",
    deliveredAt: "2026-12-01T10:15:00.000Z",
    courierName: "SiCepat",
    courierTier: "REG",
    awb: "SCP9900112233",
    paymentChannel: "ovo",
    paymentLabel: "OVO",
    subtotalIdr: 999000,
    discountIdr: 50000,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 104390,
    totalIdr: 1070890,
    couponCode: "LOCAL50K",
    items: [
      {
        productId: SEED_PRODUCTS[4]!.id,
        variantId: SEED_PRODUCTS[4]!.variants[0]?.id,
        name: SEED_PRODUCTS[4]!.name,
        brand: SEED_PRODUCTS[4]!.brand,
        colorway: SEED_PRODUCTS[4]!.variants[0]?.colorway ?? "Core",
        sizeEu: SEED_PRODUCTS[4]!.variants[0]?.sizeEu ?? 41,
        qty: 1,
        unitPriceIdr: 999000,
        image: SEED_PRODUCTS[4]!.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "Order confirmed", at: "2026-11-28T07:30:00.000Z", done: true },
      { label: "Delivered", detail: "Delivered via SiCepat REG", at: "2026-12-01T10:15:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_R9tJ4mNqW8vP3cKz", // gitleaks:allow
    lookupCode: "AUS-4D8N1W",
    status: "delivered",
    bucket: "succeed",
    createdAt: "2026-11-20T05:00:00.000Z",
    deliveredAt: "2026-11-23T09:40:00.000Z",
    courierName: "J&T Express",
    courierTier: "EZ",
    awb: "JT0019283746",
    paymentChannel: "gopay",
    paymentLabel: "GoPay",
    subtotalIdr: 1149000,
    discountIdr: 0,
    shippingFeeIdr: 16000,
    serviceChargeIdr: 2500,
    taxIdr: 126390,
    totalIdr: 1293890,
    couponCode: null,
    items: [
      {
        productId: SEED_PRODUCTS[5]!.id,
        variantId: SEED_PRODUCTS[5]!.variants[0]?.id,
        name: SEED_PRODUCTS[5]!.name,
        brand: SEED_PRODUCTS[5]!.brand,
        colorway: SEED_PRODUCTS[5]!.variants[0]?.colorway ?? "Core",
        sizeEu: SEED_PRODUCTS[5]!.variants[0]?.sizeEu ?? 42,
        qty: 1,
        unitPriceIdr: 1149000,
        image: SEED_PRODUCTS[5]!.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "Order confirmed", at: "2026-11-20T05:00:00.000Z", done: true },
      { label: "Delivered", detail: "Delivered via J&T Express", at: "2026-11-23T09:40:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_M4kT9vLpR2xQ7wNs", // gitleaks:allow
    lookupCode: "AUS-6F2R8Y",
    status: "refunded",
    bucket: "cancelled",
    createdAt: "2026-05-10T03:00:00.000Z",
    courierName: "SiCepat",
    courierTier: "REG",
    awb: "SCP8811223344",
    paymentChannel: "va_mandiri",
    paymentLabel: "Mandiri Virtual Account",
    subtotalIdr: 1299000,
    discountIdr: 0,
    shippingFeeIdr: 14000,
    serviceChargeIdr: 2500,
    taxIdr: 142890,
    totalIdr: 1458390,
    couponCode: null,
    shippingAddress: {
      name: "Budi Hartono",
      phone: "+62 812-3456-4821",
      address: "Jl. Senopati No. 48, Kebayoran Baru",
      city: "Jakarta Selatan",
      province: "DKI Jakarta",
      postalCode: "12190",
    },
    items: [
      {
        productId: SEED_PRODUCTS[1]!.id,
        variantId: SEED_PRODUCTS[1]!.variants[0]?.id,
        name: SEED_PRODUCTS[1]!.name,
        brand: SEED_PRODUCTS[1]!.brand,
        colorway: SEED_PRODUCTS[1]!.variants[0]?.colorway ?? "Core",
        sizeEu: SEED_PRODUCTS[1]!.variants[0]?.sizeEu ?? 42,
        qty: 1,
        unitPriceIdr: 1299000,
        image: SEED_PRODUCTS[1]!.images[0] ?? "/shoes-catalog/adidas-superstar/01-hero.webp",
      },
    ],
    timeline: [
      { label: "Order Created", detail: "Order created, awaiting payment.", at: "2026-05-10T03:00:00.000Z", done: true },
      { label: "Cancelled", detail: "Order cancelled following approved return request.", at: "2026-05-13T06:20:00.000Z", done: true },
      { label: "Refunded", detail: "Full refund issued to Mandiri Virtual Account.", at: "2026-05-14T09:15:00.000Z", done: true },
    ],
  },
];

export const CUSTOMER_REVIEWS: VerifiedReview[] = [
  // Flagship Air Force 1 Low (12 reviews spanning 1–5 stars, topics & WebP media for 7/page pagination)
  {
    id: "rev_K9mP2xLqR7vN4wTz",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    productImage: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    productPath: "/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849",
    author: "Dimas A.",
    rating: 5,
    dateIso: "2026-12-17T10:15:00.000Z",
    verified: true,
    sizeBought: "EU 42",
    topics: ["sizing_fit", "quality", "delivery"],
    mediaUrls: ["/shoes-catalog/nike-air-force-1-low/01-hero.webp"],
    comment:
      "Crisp white tumbled leather and true to size. Box arrived double-packed via JNE REG with zero creases.",
  },
  {
    id: "rev_fls_mock_02",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Putri S.",
    rating: 5,
    dateIso: "2026-12-16T09:10:00.000Z",
    verified: true,
    sizeBought: "EU 39",
    topics: ["design", "quality"],
    mediaUrls: ["/shoes-catalog/nike-air-force-1-low/02-angle.webp"],
    comment:
      "Crisp white finish pairs cleanly with denim and chinos. Zero glue stains on arrival.",
  },
  {
    id: "rev_fls_mock_03",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Bagus W.",
    rating: 5,
    dateIso: "2026-12-15T11:25:00.000Z",
    verified: true,
    sizeBought: "EU 43",
    topics: ["comfort"],
    mediaUrls: [],
    comment:
      "Wore them on a full day of errands and the cushioned sole stayed comfortable all evening.",
  },
  {
    id: "rev_fls_mock_04",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Sinta L.",
    rating: 5,
    dateIso: "2026-12-14T08:00:00.000Z",
    verified: true,
    sizeBought: "EU 40",
    topics: ["delivery"],
    mediaUrls: ["/shoes-catalog/nike-air-force-1-low/03-angle.webp"],
    comment:
      "Same-day dispatch and spotless outer box. Definitely ordering my next pair here.",
  },
  {
    id: "rev_fls_mock_05",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Reza D.",
    rating: 5,
    dateIso: "2026-12-13T15:30:00.000Z",
    verified: true,
    sizeBought: "EU 41",
    topics: ["sizing_fit", "quality"],
    mediaUrls: [],
    comment:
      "True to EU sizing with clean perforations and a sturdy stitched cupsole.",
  },
  {
    id: "rev_fls_mock_06",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Laras N.",
    rating: 5,
    dateIso: "2026-12-12T12:15:00.000Z",
    verified: true,
    sizeBought: "EU 38",
    topics: ["design", "comfort"],
    mediaUrls: ["/shoes-catalog/nike-air-force-1-low/04-angle.webp"],
    comment:
      "Timeless everyday silhouette. Leather wipes clean easily after light rain.",
  },
  {
    id: "rev_fls_mock_07",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Andi P.",
    rating: 4,
    dateIso: "2026-12-11T10:05:00.000Z",
    verified: true,
    sizeBought: "EU 42",
    topics: ["quality", "comfort"],
    mediaUrls: [],
    comment:
      "Great build quality overall, though the leather needs a couple of wears to soften up.",
  },
  {
    id: "rev_fls_mock_08",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Citra M.",
    rating: 4,
    dateIso: "2026-12-10T16:20:00.000Z",
    verified: true,
    sizeBought: "EU 40",
    topics: ["sizing_fit"],
    mediaUrls: ["/shoes-catalog/nike-air-force-1-low/05-angle.webp"],
    comment:
      "Slightly roomy in the forefoot — half size down works nicely for narrow feet.",
  },
  {
    id: "rev_fls_mock_09",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Yoga H.",
    rating: 3,
    dateIso: "2026-12-09T09:40:00.000Z",
    verified: true,
    sizeBought: "EU 43",
    topics: ["design", "delivery"],
    mediaUrls: [],
    comment:
      "Nice look and crisp stitching, but courier took an extra day beyond the initial ETA.",
  },
  {
    id: "rev_fls_mock_10",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Maya R.",
    rating: 3,
    dateIso: "2026-12-08T14:50:00.000Z",
    verified: true,
    sizeBought: "EU 39",
    topics: ["comfort"],
    mediaUrls: [],
    comment:
      "A bit heavier than my running trainers, still solid for casual weekend outfits.",
  },
  {
    id: "rev_fls_mock_11",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Hendra K.",
    rating: 2,
    dateIso: "2026-12-07T07:30:00.000Z",
    verified: true,
    sizeBought: "EU 44",
    topics: ["quality", "design"],
    mediaUrls: [],
    comment:
      "Creased across the toe box faster than expected after two short wears.",
  },
  {
    id: "rev_fls_mock_12",
    productId: "prd_nke_Af1LwWh7K3m9PqR2",
    productName: "Air Force 1 Low Style",
    author: "Ilham T.",
    rating: 1,
    dateIso: "2026-12-06T18:10:00.000Z",
    verified: true,
    sizeBought: "EU 42",
    topics: ["sizing_fit", "delivery"],
    mediaUrls: [],
    comment:
      "Had to exchange EU 42 for EU 41 because the fit ran noticeably larger than expected.",
  },
  // Additional products for Home Customer Experience deck
  {
    id: "rev_B4nQ8yWrM3kP6vCx",
    productId: "prd_adi_SpsWhBk4L8n2VxT6",
    productName: "Superstar Shell-Toe Style",
    productImage: "/shoes-catalog/adidas-superstar/01-hero.webp",
    productPath: "/imported/adidas-superstar-6273849501928374652-2738495016273849503",
    author: "Nadia P.",
    rating: 5,
    dateIso: "2026-12-14T14:30:00.000Z",
    verified: true,
    sizeBought: "EU 38",
    topics: ["sizing_fit", "design"],
    mediaUrls: ["/shoes-catalog/adidas-superstar/01-hero.webp"],
    comment:
      "Budi Santoso in live chat helped confirm the CM length before I ordered. Fits my commute effortlessly.",
  },
  {
    id: "rev_H7cV5jNsT2mL9qKp",
    productId: "prd_asc_KynSlBl2R6t8JnM5",
    productName: "GEL-Kayano Heritage Style",
    productImage: "/shoes-catalog/asics-gel-kayano/01-hero.webp",
    productPath: "/imported/asics-gel-kayano-5849302174658392014-8392017465839201745",
    author: "Raka M.",
    rating: 5,
    dateIso: "2026-12-12T08:05:00.000Z",
    verified: true,
    sizeBought: "EU 41",
    topics: ["comfort", "quality"],
    mediaUrls: ["/shoes-catalog/asics-gel-kayano/01-hero.webp"],
    comment:
      "Silver-blue mesh breathes really well in humid weather and the cushioned heel feels supportive all day.",
  },
  {
    id: "rev_T4rM8nJxP2wK6vLs",
    productId: "prd_jrd_Aj1HiCh3R9w5TzL2",
    productName: "Jordan 1 Retro High Style",
    productImage: "/shoes-catalog/air-jordan-1-retro-high/01-hero.webp",
    productPath: "/imported/air-jordan-1-retro-high-8192736450192837461-6501928374651029384",
    author: "Tania K.",
    rating: 5,
    dateIso: "2026-12-10T16:40:00.000Z",
    verified: true,
    sizeBought: "EU 40",
    topics: ["quality", "design", "delivery"],
    mediaUrls: [],
    comment:
      "Rich Chicago red panels and clean stitching. Shipped same day and SiCepat BEST reached me in two days.",
  },
  {
    id: "rev_W9mH2yL4vN7qB5xZ",
    productId: "prd_vns_OskBkWh5M9q3XnR6",
    productName: "Old Skool Skate Style",
    productImage: "/shoes-catalog/vans-old-skool/01-hero.webp",
    productPath: "/local/vans-old-skool-4758691023456789012-8172635490817263541",
    author: "Fajar H.",
    rating: 5,
    dateIso: "2026-12-08T11:20:00.000Z",
    verified: true,
    sizeBought: "EU 43",
    topics: ["quality", "design"],
    mediaUrls: [],
    comment:
      "Flash sale price was unbeatable. Classic waffle grip and suede toe look even sharper in person.",
  },
];

export const MOCK_CHAT_AUTO_REPLY_OVERRIDES: Record<string, string> = {
  [SEED_PRODUCTS[0]!.id]:
    "Hi {{customer_name}}, {{product_name}} ({{colorway}}) is a flagship classic — status: {{stock_status}}. Ask us anything about EU sizing!",
  [SEED_PRODUCTS[1]!.id]:
    "Hi {{customer_name}}, thanks for asking about {{product_name}} ({{colorway}}). Status: {{stock_status}}. Ships double-boxed from Jakarta.",
};

export const CUSTOMER_CHAT_MESSAGES = [
  {
    id: "msg_1_K8mP2xLqR7vN",
    senderRole: "customer" as const,
    senderName: "Budi Hartono",
    at: "2026-12-20T11:10:00.000Z",
    text: "Hi team, for Old Skool Skate Style, should I pick EU 42 or size up?",
  },
  {
    id: "msg_2_B4nQ8yWrM3kP",
    senderRole: "staff" as const,
    senderName: "Budi Santoso",
    roleLabel: "Staff",
    at: "2026-12-20T11:14:00.000Z",
    text: "Hi Budi! It runs true to size for regular feet. If your foot is 27.5 cm, EU 42 gives a comfortable everyday fit.",
  },
  {
    id: "msg_3_H7cV5jNsT2mL",
    senderRole: "staff" as const,
    senderName: "Rina Putri",
    roleLabel: "Manager",
    at: "2026-12-20T11:19:00.000Z",
    text: "Also confirming our 7-day size exchange window applies if the pair is unworn in its original box.",
  },
];

export const CUSTOMER_NOTIFICATIONS: CustomerNotification[] = [
  {
    id: "cntf_mock_01_K8mP2xLqR7",
    category: "orders_shipping",
    title: "Order AUS-8K4P2M Shipped",
    body: "Your Old Skool Skate Style is en route with JNE REG (AWB JNE0084927164ID).",
    at: "2026-12-20T12:10:00.000Z",
    unread: true,
    readAt: null,
    href: "/orders/ord_tkn_K8mP2xLqR7vN4wTz",
    entityRef: "AUS-8K4P2M",
  },
  {
    id: "cntf_mock_02_B4nQ8yWrM3",
    category: "support_chat",
    title: "Rina Putri replied in Chat",
    body: "Also confirming our 7-day size exchange window applies if the pair is unworn in its original box.",
    at: "2026-12-20T11:19:00.000Z",
    unread: true,
    readAt: null,
    href: "/chat",
    entityRef: "cht_mock_vns_osk",
  },
  {
    id: "cntf_mock_03_R2mT6vKpW9",
    category: "returns_refunds",
    title: "Return Evidence Verified",
    body: "Your return inspection passed verification and replacement packing has been queued.",
    at: "2026-12-20T09:40:00.000Z",
    unread: true,
    readAt: null,
    href: "/orders/ord_tkn_K8mP2xLqR7vN4wTz",
    entityRef: "RET-9M2K4P",
  },
  {
    id: "cntf_mock_04_S5xL9nPqV4",
    category: "account_security",
    title: "New Device Sign-In Confirmed",
    body: "A verified sign-in from Chrome on Desktop was recorded for your account.",
    at: "2026-12-20T08:05:00.000Z",
    unread: true,
    readAt: null,
    href: "/settings/privacy",
    entityRef: null,
  },
  {
    id: "cntf_mock_05_D7cV3jNsT1",
    category: "orders_shipping",
    title: "Order AUS-8K4P2M Packing Complete",
    body: "Your order passed double-box quality check and is scheduled for courier handover.",
    at: "2026-12-19T15:30:00.000Z",
    unread: true,
    readAt: null,
    href: "/orders/ord_tkn_K8mP2xLqR7vN4wTz",
    entityRef: "AUS-8K4P2M",
  },
  {
    id: "cntf_mock_06_T4kP8mWxQ2",
    category: "support_chat",
    title: "Support Ticket TKT-4M9K2P Answered",
    body: "Our support team posted an ETA update for Jakarta Selatan Saturday delivery.",
    at: "2026-12-19T10:15:00.000Z",
    unread: true,
    readAt: null,
    href: "/account/support",
    entityRef: "TKT-4M9K2P",
  },
  {
    id: "cntf_mock_07_F8wN1rLpZ6",
    category: "returns_refunds",
    title: "Refund Processed for AUS-3N7Q1R",
    body: "Your approved refund has been finalized back to your original payment rail.",
    at: "2026-12-18T14:20:00.000Z",
    unread: false,
    readAt: "2026-12-18T16:00:00.000Z",
    href: "/account/orders",
    entityRef: "AUS-3N7Q1R",
  },
  {
    id: "cntf_mock_08_A9jH2bKvC5",
    category: "account_security",
    title: "Account PIN Security Check Passed",
    body: "Your 6-digit account PIN verification succeeded without issues.",
    at: "2026-12-18T10:00:00.000Z",
    unread: false,
    readAt: "2026-12-18T10:05:00.000Z",
    href: "/settings/privacy",
    entityRef: null,
  },
  {
    id: "cntf_mock_09_H7cV5jNsT2",
    category: "orders_shipping",
    title: "Back in Stock: EU 42",
    body: "Club C 85 Court Style is restocked in chalk white.",
    at: "2026-12-18T06:00:00.000Z",
    unread: false,
    readAt: "2026-12-18T07:10:00.000Z",
    href: "/local/reebok-club-c-85-2938475610293847562-9182736450918273645",
    entityRef: null,
  },
  {
    id: "cntf_mock_10_M3qR6tYxN8",
    category: "support_chat",
    title: "Budi Santoso replied in Chat",
    body: "Hi Budi! It runs true to size for regular feet. EU 42 gives a comfortable fit.",
    at: "2026-12-17T11:14:00.000Z",
    unread: false,
    readAt: "2026-12-17T11:30:00.000Z",
    href: "/chat",
    entityRef: "cht_mock_vns_osk",
  },
  {
    id: "cntf_mock_11_P6zW4vBmL9",
    category: "orders_shipping",
    title: "Order AUS-2M9L7X Delivered",
    body: "Your delivery was received in Jakarta Selatan. Share a verified buyer review anytime.",
    at: "2026-12-16T09:45:00.000Z",
    unread: false,
    readAt: "2026-12-16T12:00:00.000Z",
    href: "/account/orders",
    entityRef: "AUS-2M9L7X",
  },
  {
    id: "cntf_mock_12_Q1sD8gFhK4",
    category: "returns_refunds",
    title: "Size Exchange Request Received",
    body: "We logged your EU 42 to EU 43 size exchange request and assigned a reviewer.",
    at: "2026-12-15T08:30:00.000Z",
    unread: false,
    readAt: "2026-12-15T09:15:00.000Z",
    href: "/account/orders",
    entityRef: "RET-2K8N1Q",
  },
];

export const HELP_FAQS = [
  {
    id: "faq_sizing_1",
    category: "sizing",
    question: "How do I convert between EU, US, UK, and CM shoe sizes?",
    answer:
      "Measure your heel-to-toe length in centimeters standing against a wall, then add 0.5 cm for everyday socks. Use the Size Guide modal on every Product Detail page to compare EU (primary), US, UK, and CM equivalents.",
  },
  {
    id: "faq_ship_1",
    category: "orders_shipping",
    question: "Which Indonesian couriers do you ship with and how long is delivery?",
    answer:
      "We ship nationwide from Jakarta using JNE (REG/YES), SiCepat (REG/BEST), J&T Express (EZ), and AnterAja (Regular/Next Day). Estimated arrival is 1–4 business days depending on province.",
  },
  {
    id: "faq_pay_1",
    category: "payments_coupons",
    question: "What happens if my 30-minute payment window expires?",
    answer:
      "Each checkout atomically reserves your shoe size for 30 minutes. If unpaid after 30 minutes, the order automatically cancels and both stock and any applied coupon quota return to the catalog.",
  },
  {
    id: "faq_ret_1",
    category: "returns_exchanges",
    question: "Can I exchange shoe sizes if the pair does not fit?",
    answer:
      "Yes. Request a size exchange or refund within 7 days of delivery from your Order Detail page. Shoes must be unworn in the original box with proof photos attached.",
  },
  {
    id: "faq_sec_1",
    category: "account_security",
    question: "Why did I receive an Email OTP check after entering my 6-digit PIN?",
    answer:
      "For your safety, accounts inactive for 30 days or more trigger a dormant-account Email OTP double verification before issuing a fresh session.",
  },
];

export const SIZE_GUIDE_ROWS = [
  { eu: 36, us: "4", uk: "3.5", cm: "23.0" },
  { eu: 38, us: "6", uk: "5.5", cm: "24.5" },
  { eu: 40, us: "7.5", uk: "6.5", cm: "26.0" },
  { eu: 41, us: "8", uk: "7", cm: "26.5" },
  { eu: 42, us: "9", uk: "8", cm: "27.5" },
  { eu: 43, us: "10", uk: "9", cm: "28.0" },
  { eu: 44, us: "10.5", uk: "9.5", cm: "28.5" },
];
