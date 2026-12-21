import { SEED_PRODUCTS } from "@aus/shared/fixtures/catalog";
import {
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
} from "@aus/shared/fixtures/commerce";
import type { OrderStatus, PaymentChannel } from "@aus/shared/contracts/common";

export {
  SEED_ACTIVE_FLASH_SALE,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
};

export interface SafeCustomerProfile {
  id: string;
  fullName: string;
  email: string;
  emailMasked: string;
  phoneMasked: string;
  termsVersion: string;
  termsAcceptedAt: string;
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
    phoneMasked: "+628****4821",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-09-10T04:15:00.000Z",
    isDormant30Days: false,
    lastActiveAt: "2026-12-20T11:30:00.000Z",
    passkeyEnabled: true,
  },
  {
    id: "cst_drm_Q5vR9nJxP6mK3wHt",
    fullName: "Sari Kusuma",
    email: "sari@aus.local",
    emailMasked: "s***@aus.local",
    phoneMasked: "+628****7732",
    termsVersion: "v1.0",
    termsAcceptedAt: "2026-08-01T07:20:00.000Z",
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
  orderToken?: string;
  author: string;
  city: string;
  rating: number;
  dateIso: string;
  verified: boolean;
  sizeBought: string;
  comment: string;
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
  senderRole: "customer" | "staff";
  senderName: string;
  roleLabel?: string;
  at: string;
  text: string;
  productContext?: string;
}

export interface CustomerNotification {
  id: string;
  title: string;
  body: string;
  at: string;
  unread: boolean;
  href: string;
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
  image: string;
}

export interface CustomerOrder {
  orderToken: string;
  lookupCode: string;
  status: OrderStatus;
  bucket: "ongoing" | "succeed" | "cancelled";
  createdAt: string;
  deliveredAt?: string;
  courierName: string;
  courierTier: string;
  awb: string | null;
  paymentChannel: PaymentChannel;
  paymentLabel: string;
  subtotalIdr: number;
  discountIdr: number;
  shippingFeeIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  couponCode: string | null;
  shippingCoordinates?: { lat: number; lng: number };
  items: Array<{
    productId: string;
    name: string;
    brand: string;
    colorway: string;
    sizeEu: number;
    qty: number;
    unitPriceIdr: number;
    image: string;
  }>;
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
    paymentLabel: "GoPay •••• 4821",
    subtotalIdr: 394000,
    discountIdr: 50000,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 37840,
    totalIdr: 399340,
    couponCode: "LOCAL50K",
    items: [
      {
        productId: "prd_cmp_GzlLwBw8K4p2MqN7",
        name: "Compass Gazelle Low Black White",
        brand: "Compass",
        colorway: "Black/White",
        sizeEu: 42,
        qty: 1,
        unitPriceIdr: 394000,
        image: "/images/shoes/compass-gazelle-low.svg",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "30-minute stock hold confirmed", at: "2026-12-18T03:15:00.000Z", done: true },
      { label: "Payment Confirmed", detail: "GoPay sandbox verified", at: "2026-12-18T03:18:00.000Z", done: true },
      { label: "Packing", detail: "Double-boxed at Jakarta hub", at: "2026-12-18T07:42:00.000Z", done: true },
      { label: "Shipped", detail: "Handed to JNE REG · AWB JNE0084927164ID", at: "2026-12-19T02:10:00.000Z", done: true },
      { label: "Delivered", detail: "Estimated arrival 21 Dec 2026", at: "2026-12-21T09:00:00.000Z", done: false },
    ],
  },
  {
    orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
    lookupCode: "AUS-3R9W5T",
    status: "delivered",
    bucket: "succeed",
    createdAt: "2026-12-12T06:20:00.000Z",
    deliveredAt: "2026-12-16T08:45:00.000Z",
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
    items: [
      {
        productId: "prd_nke_Af107Wh7K3m9PqR2",
        name: "Nike Air Force 1 '07 Triple White",
        brand: "Nike",
        colorway: "Triple White",
        sizeEu: 42,
        qty: 1,
        unitPriceIdr: 1549000,
        image: "/images/shoes/nike-af1-white.svg",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "Stock reserved", at: "2026-12-12T06:20:00.000Z", done: true },
      { label: "Payment Confirmed", detail: "QRIS paid", at: "2026-12-12T06:23:00.000Z", done: true },
      { label: "Shipped", detail: "SiCepat BEST · AWB SCP9910283746", at: "2026-12-13T04:00:00.000Z", done: true },
      { label: "Delivered", detail: "Received by Budi Hartono", at: "2026-12-16T08:45:00.000Z", done: true },
    ],
  },
  {
    orderToken: "ord_tkn_H7cV5jNsT2mL9qKp", // gitleaks:allow
    lookupCode: "AUS-7N2Q8X",
    status: "pending_payment",
    bucket: "ongoing",
    createdAt: "2026-12-20T12:40:00.000Z",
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
    items: [
      {
        productId: "prd_vnt_PubLwBk3R9w5TzL2",
        name: "Ventela Public Low Black Natural",
        brand: "Ventela",
        colorway: "Black/Natural",
        sizeEu: 40,
        qty: 1,
        unitPriceIdr: 289000,
        image: "/images/shoes/ventela-public-low.svg",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "Awaiting BCA VA payment (30m hold)", at: "2026-12-20T12:40:00.000Z", done: true },
      { label: "Payment Pending", detail: "Expires in 29:54", at: "2026-12-20T13:10:00.000Z", done: false },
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
    items: [
      {
        productId: "prd_ptr_IvnLwCh4M7v2YqR9",
        name: "Patrobas Ivan Low Charcoal",
        brand: "Patrobas",
        colorway: "Charcoal/Gum",
        sizeEu: 41,
        qty: 1,
        unitPriceIdr: 329000,
        image: "/images/shoes/patrobas-ivan-low.svg",
      },
    ],
    timeline: [
      { label: "Order Placed", detail: "30-minute stock hold started", at: "2026-12-09T09:10:00.000Z", done: true },
      { label: "Cancelled", detail: "Auto-expired after 30 minutes unpaid; stock restored", at: "2026-12-09T09:40:00.000Z", done: true },
    ],
  },
];

export const CUSTOMER_REVIEWS = [
  {
    id: "rev_K9mP2xLqR7vN4wTz",
    author: "Dimas A.",
    city: "Jakarta Selatan",
    rating: 5,
    dateIso: "2026-12-17T10:15:00.000Z",
    verified: true,
    sizeBought: "EU 42",
    comment:
      "True to size for wide feet. Canvas stitching is crisp, box arrived double-packed with zero creases via JNE REG.",
  },
  {
    id: "rev_B4nQ8yWrM3kP6vCx",
    author: "Nadia P.",
    city: "Bandung",
    rating: 5,
    dateIso: "2026-12-14T14:30:00.000Z",
    verified: true,
    sizeBought: "EU 38",
    comment:
      "Budi Santoso in live chat helped confirm the CM length before I ordered. Fits my commute effortlessly.",
  },
  {
    id: "rev_H7cV5jNsT2mL9qKp",
    author: "Raka M.",
    city: "Surabaya",
    rating: 4,
    dateIso: "2026-12-09T08:05:00.000Z",
    verified: true,
    sizeBought: "EU 41",
    comment:
      "Clean silhouette and solid grip on wet pavement. Break-in took about two days around the heel collar.",
  },
];

export const CUSTOMER_CHAT_MESSAGES = [
  {
    id: "msg_1_K8mP2xLqR7vN",
    senderRole: "customer" as const,
    senderName: "Budi Hartono",
    at: "2026-12-20T11:10:00.000Z",
    text: "Hi team, for Compass Gazelle Low, should I size down from Nike EU 42?",
  },
  {
    id: "msg_2_B4nQ8yWrM3kP",
    senderRole: "staff" as const,
    senderName: "Budi Santoso",
    roleLabel: "Staff",
    at: "2026-12-20T11:14:00.000Z",
    text: "Hi Budi! Compass Gazelle runs about half a size longer than Nike. If your foot is 27.5 cm, EU 41 gives a snug fit or stay EU 42 for roomier socks.",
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

export const CUSTOMER_NOTIFICATIONS = [
  {
    id: "ntf_1_K8mP2xLqR7vN",
    title: "Order AUS-8K4P2M Shipped",
    body: "Your Compass Gazelle Low is en route with JNE REG (AWB JNE0084927164ID).",
    at: "2026-12-19T02:10:00.000Z",
    unread: true,
    href: "/orders/ord_tkn_K8mP2xLqR7vN4wTz",
  },
  {
    id: "ntf_2_B4nQ8yWrM3kP",
    title: "Rina Putri replied in Chat",
    body: "Also confirming our 7-day size exchange window applies...",
    at: "2026-12-20T11:19:00.000Z",
    unread: true,
    href: "/chat",
  },
  {
    id: "ntf_3_H7cV5jNsT2mL",
    title: "Back in Stock: EU 42",
    body: "Patrobas Ivan Low Charcoal is restocked (16 pairs available).",
    at: "2026-12-18T06:00:00.000Z",
    unread: false,
    href: "/local/patrobas-ivan-low-charcoal-2938475610293847562-9182736450918273645",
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
