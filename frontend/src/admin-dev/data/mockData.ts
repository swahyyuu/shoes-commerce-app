import type { Product } from "@aus/shared/contracts/catalog";
import type { Coupon, Courier } from "@aus/shared/contracts/checkout";
import {
  SEED_ACTIVE_FLASH_SALE,
  SEED_ANALYTICS_30_DAYS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_CUSTOMER_PERSONAS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
  SEED_PROVINCIAL_SALES,
  SEED_STAFF_PERSONAS,
} from "@aus/shared/fixtures";
import {
  ACTIVITY_CATEGORIES,
  type ActivityCategory,
  type BrandOrigin,
  type Gender,
  type OrderStatus,
  type PiiAccessScope,
  type StaffRole,
  type ThemePreference,
} from "@aus/shared/contracts/common";
export { ACTIVITY_CATEGORIES };
import type { SeedStaffPersona } from "@aus/shared/fixtures/personas";

export {
  SEED_ACTIVE_FLASH_SALE,
  SEED_ANALYTICS_30_DAYS,
  SEED_COUPONS,
  SEED_COURIERS,
  SEED_CUSTOMER_PERSONAS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
  SEED_PROVINCIAL_SALES,
  SEED_STAFF_PERSONAS,
};

export interface OpsOrderLineItem {
  id?: string;
  productName: string;
  skuBaseCode?: string;
  colorway: string;
  sizeEu: number;
  qty: number;
  unitPriceIdr: number;
  itemNote?: string;
  image?: string;
}

export interface OpsOrder {
  orderToken: string;
  lookupCode: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  province: string;
  address: string;
  coordinates: { lat: number; lng: number };
  productName: string;
  skuBaseCode: string;
  colorway: string;
  sizeEu: number;
  qty: number;
  image: string;
  items?: OpsOrderLineItem[];
  status: OrderStatus;
  bucket:
    | "not_processed"
    | "pending_payment"
    | "packing"
    | "shipping"
    | "refund_exchange_active"
    | "delivered"
    | "cancelled";
  paymentChannel: string;
  paymentStatus?: string;
  courierName: string;
  courierTier: string;
  awb: string | null;
  subtotalIdr: number;
  discountIdr: number;
  couponCode?: string | null;
  isFlashSale?: boolean;
  flashSaleTitle?: string | null;
  flashSaleDiscountPercent?: number | null;
  flashSaleSavingsIdr?: number;
  shippingFeeIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  createdAt: string;
  notes: string;
  timeline: Array<{ actor: string; label: string; at: string }>;
  linkedReturnCode?: string | null;
  linkedReturnType?: "return" | "size_exchange" | null;
  linkedReturnStatus?: string | null;
  linkedTicketCode?: string | null;
  hasActiveTicketReview?: boolean;
  canRefundViaTicket?: boolean;
}

export const OPS_ORDERS: OpsOrder[] = [
  {
    orderToken: "ord_tkn_K8mP2xLqR7vN4wTz", // gitleaks:allow
    lookupCode: "AUS-8K4P2M",
    customerName: "Budi Hartono",
    customerEmail: "budi@aus.local",
    customerPhone: "+6281234564821",
    province: "DKI Jakarta",
    address: "Jl. Senopati No. 48, Kebayoran Baru, Jakarta Selatan 12190",
    coordinates: { lat: -6.2297, lng: 106.8091 },
    productName: "Old Skool Skate Style — Black White",
    skuBaseCode: "VNS-OSK-BW-01",
    colorway: "Black/White",
    sizeEu: 42,
    qty: 1,
    image: "/shoes-catalog/vans-old-skool/01-hero.webp",
    status: "shipped",
    bucket: "shipping",
    paymentChannel: "GoPay",
    courierName: "JNE",
    courierTier: "REG",
    awb: "JNE0084927164ID",
    subtotalIdr: 394000,
    discountIdr: 50000,
    couponCode: "LOCAL50K",
    isFlashSale: false,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 37840,
    totalIdr: 399340,
    createdAt: "2026-12-18T03:15:00.000Z",
    notes: "Double-box requested for gift.",
    linkedReturnCode: "RET-3N8X9K",
    linkedReturnType: "size_exchange",
    linkedReturnStatus: "shipping",
    linkedTicketCode: "TKT-3N8X9K",
    hasActiveTicketReview: true,
    canRefundViaTicket: false,
    timeline: [
      { actor: "System", label: "Order placed (30m stock hold)", at: "2026-12-18T03:15:00.000Z" },
      { actor: "GoPay Sandbox", label: "Payment confirmed", at: "2026-12-18T03:18:00.000Z" },
      { actor: "Budi Santoso", label: "Moved to Packing", at: "2026-12-18T07:42:00.000Z" },
      { actor: "Budi Santoso", label: "Shipped via JNE REG (JNE0084927164ID)", at: "2026-12-19T02:10:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_P3kL7vCxR9mQ2yWr", // gitleaks:allow
    lookupCode: "AUS-9L2M7Q",
    customerName: "Sari Kusuma",
    customerEmail: "sari@aus.local",
    customerPhone: "+6285789017732",
    province: "Jawa Barat",
    address: "Jl. Riau No. 112, Bandung Wetan, Bandung 40115",
    coordinates: { lat: -6.9059, lng: 107.6191 },
    productName: "Superstar Shell-Toe Style — White Black",
    skuBaseCode: "ADI-SPS-WH-BK",
    colorway: "Cloud White/Core Black",
    sizeEu: 38,
    qty: 1,
    image: "/shoes-catalog/adidas-superstar/01-hero.webp",
    status: "paid",
    bucket: "not_processed",
    paymentChannel: "QRIS",
    courierName: "SiCepat",
    courierTier: "BEST",
    awb: null,
    subtotalIdr: 2200000,
    discountIdr: 150000,
    couponCode: "ALPHA10",
    isFlashSale: false,
    shippingFeeIdr: 28000,
    serviceChargeIdr: 2500,
    taxIdr: 225500,
    totalIdr: 2306000,
    createdAt: "2026-12-20T09:10:00.000Z",
    notes: "Call recipient 15 mins before delivery.",
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-20T09:10:00.000Z" },
      { actor: "QRIS Sandbox", label: "Payment confirmed", at: "2026-12-20T09:12:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_V9hJ3bVnQ6wF8dRy", // gitleaks:allow
    lookupCode: "AUS-4V8K1N",
    customerName: "Raka Mahendra",
    customerEmail: "raka@aus.local",
    customerPhone: "+6281398762201",
    province: "Jawa Timur",
    address: "Jl. Darmo Permai No. 19, Sukomanunggal, Surabaya 60189",
    coordinates: { lat: -7.2892, lng: 112.7112 },
    productName: "GEL-Kayano Heritage Style — Silver Blue",
    skuBaseCode: "ASC-KYN-SL-BL",
    colorway: "Metallic Silver/Blue",
    sizeEu: 43,
    qty: 1,
    image: "/shoes-catalog/asics-gel-kayano/01-hero.webp",
    status: "packing",
    bucket: "packing",
    paymentChannel: "BCA VA",
    courierName: "J&T Express",
    courierTier: "EZ",
    awb: null,
    subtotalIdr: 2349000,
    discountIdr: 0,
    shippingFeeIdr: 16000,
    serviceChargeIdr: 2500,
    taxIdr: 258390,
    totalIdr: 2625890,
    createdAt: "2026-12-19T14:25:00.000Z",
    notes: "Include EU size exchange slip.",
    linkedReturnCode: "RET-2K1X3Y",
    linkedReturnType: "return",
    linkedReturnStatus: "refunded",
    linkedTicketCode: "TKT-2K1X3Y",
    hasActiveTicketReview: false,
    canRefundViaTicket: false,
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-19T14:25:00.000Z" },
      { actor: "BCA VA Sandbox", label: "Payment confirmed", at: "2026-12-19T14:31:00.000Z" },
      { actor: "Rina Putri", label: "Assigned to packing station", at: "2026-12-20T03:00:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
    lookupCode: "AUS-3R9W5T",
    customerName: "Budi Hartono",
    customerEmail: "budi@aus.local",
    customerPhone: "+6281234564821",
    province: "DKI Jakarta",
    address: "Jl. Senopati No. 48, Kebayoran Baru, Jakarta Selatan 12190",
    coordinates: { lat: -6.2297, lng: 106.8091 },
    productName: "Air Force 1 Low Style — Triple White",
    skuBaseCode: "NKE-AF1-LW-TW",
    colorway: "Triple White",
    sizeEu: 42,
    qty: 1,
    image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    status: "delivered",
    bucket: "delivered",
    paymentChannel: "QRIS",
    courierName: "SiCepat",
    courierTier: "BEST",
    awb: "SCP9910283746",
    subtotalIdr: 1549000,
    discountIdr: 150000,
    couponCode: "ALPHA10",
    isFlashSale: false,
    shippingFeeIdr: 28000,
    serviceChargeIdr: 2500,
    taxIdr: 153890,
    totalIdr: 1583390,
    createdAt: "2026-12-12T06:20:00.000Z",
    notes: "",
    linkedReturnCode: "RET-5N9Q1X",
    linkedReturnType: "size_exchange",
    linkedReturnStatus: "pending_review",
    linkedTicketCode: "TKT-7P2M9K",
    hasActiveTicketReview: true,
    canRefundViaTicket: false,
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-12T06:20:00.000Z" },
      { actor: "Budi Santoso", label: "Shipped via SiCepat BEST", at: "2026-12-13T04:00:00.000Z" },
      { actor: "SiCepat", label: "Delivered to recipient", at: "2026-12-16T08:45:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_H7cV5jNsT2mL9qKp", // gitleaks:allow
    lookupCode: "AUS-7N2Q8X",
    customerName: "Nadia Putri",
    customerEmail: "nadia@aus.local",
    customerPhone: "+6281122334455",
    province: "Bali",
    address: "Jl. Sunset Road No. 88, Seminyak, Badung 80361",
    coordinates: { lat: -8.6901, lng: 115.1682 },
    productName: "Chuck Taylor High-Top Style — Black Canvas",
    skuBaseCode: "CNV-CHK-HI-BK",
    colorway: "Black/White",
    sizeEu: 40,
    qty: 1,
    image: "/shoes-catalog/converse-chuck-taylor-all-star-high-top/01-hero.webp",
    status: "pending_payment",
    bucket: "pending_payment",
    paymentChannel: "OVO",
    courierName: "AnterAja",
    courierTier: "Regular",
    awb: null,
    subtotalIdr: 289000,
    discountIdr: 0,
    shippingFeeIdr: 13000,
    serviceChargeIdr: 2500,
    taxIdr: 31790,
    totalIdr: 336290,
    createdAt: "2026-12-20T12:40:00.000Z",
    notes: "",
    timeline: [
      { actor: "System", label: "Order placed (awaiting OVO)", at: "2026-12-20T12:40:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_W3zF6dRyX8hJ2bVn", // gitleaks:allow
    lookupCode: "AUS-5M1K9Z",
    customerName: "Taufik Hidayat",
    customerEmail: "taufik@aus.local",
    customerPhone: "+6281788990011",
    province: "Banten",
    address: "Jl. BSD Grand Boulevard, Tangerang 15345",
    coordinates: { lat: -6.3021, lng: 106.6525 },
    productName: "Club C 85 Court Style — Chalk White",
    skuBaseCode: "RBK-CLB-85-CH",
    colorway: "Chalk/Off-White",
    sizeEu: 40,
    qty: 1,
    image: "/shoes-catalog/reebok-club-c-85/01-hero.webp",
    status: "delivered",
    bucket: "delivered",
    paymentChannel: "DANA",
    paymentStatus: "refunded",
    courierName: "J&T Express",
    courierTier: "EZ",
    awb: "JNTW10887766",
    subtotalIdr: 329000,
    discountIdr: 0,
    shippingFeeIdr: 16000,
    serviceChargeIdr: 2500,
    taxIdr: 36190,
    totalIdr: 383690,
    createdAt: "2026-12-09T09:10:00.000Z",
    notes: "Completed return lifecycle — 1:1 synced Delivered & Refunded.",
    linkedReturnCode: "RET-1J9W5V",
    linkedReturnType: "size_exchange",
    linkedReturnStatus: "delivered",
    linkedTicketCode: "TKT-1J9W5V",
    hasActiveTicketReview: false,
    canRefundViaTicket: false,
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-09T09:10:00.000Z" },
      { actor: "DANA Sandbox", label: "Payment confirmed", at: "2026-12-09T09:14:00.000Z" },
      { actor: "Rina Putri", label: "Shipped via J&T Express EZ (JNTW10887766)", at: "2026-12-10T04:00:00.000Z" },
      { actor: "J&T Express", label: "Delivered to recipient", at: "2026-12-12T08:20:00.000Z" },
      { actor: "Dewi Kartika", label: "Return RET-1J9W5V completed · Synced Delivered & Refunded", at: "2026-12-15T06:45:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_F6sH2kPqW9vN4xTz", // gitleaks:allow
    lookupCode: "AUS-4F8S2L",
    customerName: "Budi Hartono",
    customerEmail: "budi@aus.local",
    customerPhone: "+6281234564821",
    province: "Kalimantan Timur",
    address: "Jl. Jenderal Sudirman No. 22, Balikpapan 76114",
    coordinates: { lat: -1.2654, lng: 116.8312 },
    productName: "Clifton Max-Cushion Running Style — Blue Orange",
    skuBaseCode: "HOK-CLF-RN-BO",
    colorway: "Gradient Blue/Orange",
    sizeEu: 39,
    qty: 1,
    image: "/shoes-catalog/hoka-clifton-bondi/01-hero.webp",
    status: "paid",
    bucket: "not_processed",
    paymentChannel: "Mandiri VA",
    paymentStatus: "paid",
    courierName: "JNE",
    courierTier: "YES",
    awb: null,
    subtotalIdr: 1999200,
    discountIdr: 0,
    couponCode: null,
    isFlashSale: true,
    flashSaleTitle: "Year-End Sneaker Spotlight — 20% Off",
    flashSaleDiscountPercent: 20,
    flashSaleSavingsIdr: 499800,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 219912,
    totalIdr: 2236612,
    createdAt: "2026-12-20T03:00:00.000Z",
    notes: "Active Flash-Sale order (20% off, non-stackable with coupons).",
    timeline: [
      { actor: "System", label: "Order placed under Year-End Sneaker Spotlight (20% Off)", at: "2026-12-20T03:00:00.000Z" },
      { actor: "Mandiri VA Sandbox", label: "Payment confirmed · Awaiting packing", at: "2026-12-20T03:04:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_C6pK9mLrT3wN7vQy", // gitleaks:allow
    lookupCode: "AUS-6C2P9K",
    customerName: "Dimas Nugroho",
    customerEmail: "dimas.demo@aus.local",
    customerPhone: "+6281299001122",
    province: "Banten",
    address: "Jl. Raya Serpong No. 18, Tangerang Selatan 15310",
    coordinates: { lat: -6.2889, lng: 106.6661 },
    productName: "990 Heritage Running Style — Grey Suede",
    skuBaseCode: "NBL-990-HR-GY",
    colorway: "Castlerock Grey",
    sizeEu: 42,
    qty: 1,
    image: "/shoes-catalog/new-balance-990-heritage-running/01-hero.webp",
    status: "cancelled",
    bucket: "cancelled",
    paymentChannel: "DANA",
    paymentStatus: "expired",
    courierName: "JNE",
    courierTier: "REG",
    awb: null,
    subtotalIdr: 2799000,
    discountIdr: 0,
    couponCode: null,
    isFlashSale: false,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 307890,
    totalIdr: 3124390,
    createdAt: "2026-12-16T08:15:00.000Z",
    notes: "Payment window expired (30m unpaid); stock restored.",
    timeline: [
      { actor: "System", label: "Order placed (30m stock hold)", at: "2026-12-16T08:15:00.000Z" },
      { actor: "System Worker", label: "Auto-cancelled (payment expired); stock restored", at: "2026-12-16T08:45:00.000Z" },
    ],
  },
  {
    orderToken: "ord_tkn_R2mD5vJxQ8kP4wLz", // gitleaks:allow
    lookupCode: "AUS-2R7M5D",
    customerName: "Ayu Lestari",
    customerEmail: "ayu.demo@aus.local",
    customerPhone: "+6281577889900",
    province: "Sulawesi Selatan",
    address: "Jl. Ahmad Yani No. 41, Makassar 90111",
    coordinates: { lat: -5.1354, lng: 119.4126 },
    productName: "Carnaby Court Casual Style — Crisp White",
    skuBaseCode: "LCS-CRN-CT-WH",
    colorway: "White/Green",
    sizeEu: 38,
    qty: 1,
    image: "/shoes-catalog/lacoste-carnaby-court-sneaker/01-hero.webp",
    status: "refunded",
    bucket: "cancelled",
    paymentChannel: "OVO",
    paymentStatus: "refunded",
    courierName: "SiCepat",
    courierTier: "REG",
    awb: "SCPW60991122",
    subtotalIdr: 1599000,
    discountIdr: 0,
    couponCode: null,
    isFlashSale: false,
    shippingFeeIdr: 14000,
    serviceChargeIdr: 2500,
    taxIdr: 175890,
    totalIdr: 1791390,
    createdAt: "2026-12-14T05:10:00.000Z",
    notes: "Full refund completed following approved defect claim.",
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-14T05:10:00.000Z" },
      { actor: "OVO Sandbox", label: "Payment confirmed", at: "2026-12-14T05:13:00.000Z" },
      { actor: "Rina Putri", label: "Shipped via SiCepat REG (SCPW60991122)", at: "2026-12-15T04:00:00.000Z" },
      { actor: "SiCepat", label: "Delivered to recipient", at: "2026-12-17T07:30:00.000Z" },
      { actor: "Dewi Kartika", label: "Refund completed (excluded from Net Revenue)", at: "2026-12-18T09:00:00.000Z" },
    ],
  },
];

export interface OpsStaffMember extends SeedStaffPersona {
  suspended?: boolean;
  activeChatsCount?: number;
}

export const INITIAL_OPS_STAFF: OpsStaffMember[] = SEED_STAFF_PERSONAS.map(
  (s) => ({
    ...s,
    suspended: false,
    activeChatsCount:
      s.role === "ordinary_admin" && s.totpEnabled
        ? 3
        : s.role === "admin_manager"
          ? 1
          : 0,
  })
);

export interface OpsProduct extends Product {
  isDraft?: boolean;
  deletedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ReturnPolicy {
  windowDays: number;
  eligibleConditions: string[];
  allowSizeExchange: boolean;
  allowRefund: boolean;
  restockingFeeIdr: number;
}

export const DEFAULT_RETURN_POLICY: ReturnPolicy = {
  windowDays: 7,
  eligibleConditions: ["unworn", "original_box", "tags_attached"],
  allowSizeExchange: true,
  allowRefund: true,
  restockingFeeIdr: 0,
};

export interface ReturnHistoryTimelineItem {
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
}

export interface OpsReturn {
  id: string;
  code: string;
  orderCode: string;
  customerName: string;
  province?: string;
  type: "size_exchange" | "refund";
  item: string;
  colorway?: string;
  image?: string;
  reason: string;
  status:
    | "pending_review"
    | "reviewing"
    | "done_review"
    | "packing"
    | "shipping"
    | "approved"
    | "in_transit"
    | "rejected"
    | "completed"
    | "refunded"
    | "delivered";
  listedInReturnsQueue?: boolean;
  reviewStartedAt?: string | null;
  reviewStartedByName?: string | null;
  evidenceChecklist?: Record<string, boolean>;
  evidenceVerdict?: "valid" | "invalid" | null;
  evidenceVerdictNotes?: string | null;
  evidenceVerifiedAt?: string | null;
  evidenceVerifiedByName?: string | null;
  evidenceVerifiedByRole?: string | null;
  historyTimeline?: ReturnHistoryTimelineItem[];
  customerReturnAwb?: string | null;
  replacementAwb?: string | null;
  createdAt: string;
}

export const OPS_RETURNS: OpsReturn[] = [
  {
    id: "ret_K9mP2xLqR7vN4wTz",
    code: "RET-5N9Q1X",
    orderCode: "AUS-3R9W5T",
    customerName: "Protected",
    province: "DKI Jakarta",
    type: "size_exchange",
    item: "Nike Air Force 1 '07 Triple White (EU 42 → EU 43)",
    image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    reason: "Snug toebox with thick socks, unworn in original box.",
    status: "pending_review",
    createdAt: "2026-12-21T07:15:00.000Z",
  },
  {
    id: "ret_B4nQ8yWrM3kP6vCx",
    code: "RET-8K2M4P",
    orderCode: "AUS-9L2M7Q",
    customerName: "Protected",
    province: "Jawa Barat",
    type: "refund",
    item: "Adidas Samba OG Cloud White (EU 38)",
    image: "/shoes-catalog/adidas-superstar/01-hero.webp",
    reason: "Ordered duplicate colorway by mistake.",
    status: "reviewing",
    createdAt: "2026-12-19T03:30:00.000Z",
  },
  {
    id: "ret_M3nX8kR2vP9qL5tW",
    code: "RET-3N8X9K",
    orderCode: "AUS-8K4P2M",
    customerName: "Protected",
    province: "DKI Jakarta",
    type: "size_exchange",
    item: "Vans Old Skool Black/White (EU 42 → EU 43)",
    image: "/shoes-catalog/vans-old-skool/01-hero.webp",
    reason: "Too tight around the instep.",
    status: "in_transit",
    listedInReturnsQueue: true,
    reviewStartedAt: "2026-12-18T10:00:00.000Z",
    reviewStartedByName: "Dewi Kartika",
    evidenceChecklist: {
      box_intact: true,
      tags_attached: true,
      unworn_condition: true,
      photos_verified: true,
      sku_size_matched: true,
    },
    evidenceVerdict: "valid",
    evidenceVerdictNotes: "All 5 checks passed; verified authentic unworn pair in original box.",
    evidenceVerifiedAt: "2026-12-18T10:25:00.000Z",
    evidenceVerifiedByName: "Dewi Kartika",
    evidenceVerifiedByRole: "Admin Manager",
    historyTimeline: [
      {
        id: "tkt_h_1",
        source: "ticket",
        eventType: "TICKET_OPENED",
        fromStatus: null,
        toStatus: "open",
        actorName: "Customer",
        actorRole: "Customer",
        note: "Support ticket submitted requesting EU 43 exchange.",
        at: "2026-12-18T08:30:00.000Z",
        atWib: "18 Dec 2026, 15:30 WIB",
      },
      {
        id: "tkt_h_2",
        source: "ticket",
        eventType: "TICKET_IN_PROGRESS",
        fromStatus: "open",
        toStatus: "in_progress",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "Claimed ticket and reviewed unboxing photos.",
        at: "2026-12-18T09:10:00.000Z",
        atWib: "18 Dec 2026, 16:10 WIB",
      },
      {
        id: "ret_h_1",
        source: "return",
        eventType: "created",
        fromStatus: null,
        toStatus: "pending_review",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "Escalated from Support Ticket TKT-7P2M9K (Size Exchange)",
        at: "2026-12-18T09:45:00.000Z",
        atWib: "18 Dec 2026, 16:45 WIB",
      },
      {
        id: "ret_h_2",
        source: "return",
        eventType: "review_started",
        fromStatus: "pending_review",
        toStatus: "reviewing",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "Review started to unlock evidence verification checklist",
        at: "2026-12-18T10:00:00.000Z",
        atWib: "18 Dec 2026, 17:00 WIB",
      },
      {
        id: "ret_h_3",
        source: "return",
        eventType: "evidence_valid_locked",
        fromStatus: "reviewing",
        toStatus: "done_review",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "All 5 checks passed; verified authentic unworn pair in original box.",
        at: "2026-12-18T10:25:00.000Z",
        atWib: "18 Dec 2026, 17:25 WIB",
      },
      {
        id: "ret_h_4",
        source: "return",
        eventType: "moved_to_packing",
        fromStatus: "done_review",
        toStatus: "packing",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "Status advanced to packing",
        at: "2026-12-18T11:05:00.000Z",
        atWib: "18 Dec 2026, 18:05 WIB",
      },
      {
        id: "ret_h_5",
        source: "return",
        eventType: "shipped",
        fromStatus: "packing",
        toStatus: "shipping",
        actorName: "Dewi Kartika",
        actorRole: "Admin Manager",
        note: "Dispatched with AWB SCP8844120091",
        at: "2026-12-18T12:15:00.000Z",
        atWib: "18 Dec 2026, 19:15 WIB",
      },
    ],
    replacementAwb: "SCP8844120091",
    createdAt: "2026-12-18T09:45:00.000Z",
  },
  {
    id: "ret_P2kX1yZ8wM4nB6vC",
    code: "RET-2K1X3Y",
    orderCode: "AUS-4V8K1N",
    customerName: "Protected",
    province: "Jawa Timur",
    type: "refund",
    item: "ASICS GEL-Kayano Silver Blue (EU 43)",
    image: "/shoes-catalog/asics-gel-kayano/01-hero.webp",
    reason: "Changed mind, unworn with original tags.",
    status: "completed",
    createdAt: "2026-12-17T04:20:00.000Z",
  },
  {
    id: "ret_J9wV5tK3qL7mN2pX",
    code: "RET-1J9W5V",
    orderCode: "AUS-5M1K9Z",
    customerName: "Protected",
    province: "Banten",
    type: "size_exchange",
    item: "Reebok Club C 85 Chalk White (EU 40 → EU 41)",
    image: "/shoes-catalog/reebok-club-c-85/01-hero.webp",
    reason: "Exchanging for EU 41.",
    status: "delivered",
    createdAt: "2026-12-15T02:15:00.000Z",
  },
];

export type AuditScope =
  | "orders"
  | "products"
  | "flash_sales"
  | "coupons"
  | "tickets"
  | "returns"
  | "couriers"
  | "chats"
  | "accounts"
  | "governance";

export interface AuditLogEntry {
  id: string;
  scope: AuditScope;
  action: string;
  actor: string;
  target: string;
  before: string;
  after: string;
  at: string;
}

export const AUDIT_LOGS: AuditLogEntry[] = [
  {
    id: "aud_1_K8mP2xLqR7vN",
    scope: "orders",
    action: "ORDER_PII_VIEWED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "AUS-8K4P2M",
    before: "—",
    after: "Viewed unmasked shipping contact & map pin",
    at: "2026-12-20T12:15:00.000Z",
  },
  {
    id: "aud_2_B4nQ8yWrM3kP",
    scope: "products",
    action: "PRODUCT_STOCK_UPDATED",
    actor: "Rina Putri (admin_manager)",
    target: "CMP-GZL-LW-BW",
    before: "EU 42 stock: 12",
    after: "EU 42 stock: 20",
    at: "2026-12-20T10:02:00.000Z",
  },
  {
    id: "aud_3_H7cV5jNsT2mL",
    scope: "orders",
    action: "ORDER_SHIPPED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "AUS-8K4P2M",
    before: "status: packing",
    after: "status: shipped · AWB JNE0084927164ID",
    at: "2026-12-19T02:10:00.000Z",
  },
  {
    id: "aud_4_W3zF6dRyX8hJ",
    scope: "governance",
    action: "REPORT_GENERATED",
    actor: "Rina Putri (admin_manager)",
    target: "Sales Report (21 Nov 2026 – 20 Dec 2026)",
    before: "—",
    after: "Exported CSV (594 orders reconciled)",
    at: "2026-12-20T08:40:00.000Z",
  },
  {
    id: "aud_5_Q5vR9nJxP6mK",
    scope: "governance",
    action: "FEE_CONFIG_UPDATED",
    actor: "Dimas Pratama (developer)",
    target: "Tax & Service Charge",
    before: "serviceCharge: Rp 2.000",
    after: "serviceCharge: Rp 2.500 (CONFIRM-FEES)",
    at: "2026-12-18T17:30:00.000Z",
  },
  {
    id: "aud_6_M9kL2pRsT4vX",
    scope: "accounts",
    action: "ACCOUNT_CREATED",
    actor: "Rina Putri (admin_manager)",
    target: "staff2@aus.local",
    before: "—",
    after: "Created ordinary_admin (pending email verify + TOTP)",
    at: "2026-12-19T08:00:00.000Z",
  },
  {
    id: "aud_7_F2sL9aQmK4pW",
    scope: "flash_sales",
    action: "PROMO_CREATED",
    actor: "Rina Putri (admin_manager)",
    target: "year-end-drop-2026",
    before: "—",
    after: "Scheduled 25% Flash Sale (12 SKUs)",
    at: "2026-12-21T09:15:00.000Z",
  },
  {
    id: "aud_8_C6pN3tRwM8xB",
    scope: "coupons",
    action: "COUPON_UPDATED",
    actor: "Rina Putri (admin_manager)",
    target: "WELCOME10",
    before: "minBuyIdr: Rp 500.000",
    after: "minBuyIdr: Rp 750.000 · firstOrderOnly: true",
    at: "2026-12-21T10:30:00.000Z",
  },
  {
    id: "aud_9_T4kV7mJxQ2zR",
    scope: "tickets",
    action: "SUPPORT_TICKET_PRIORITY_UPDATED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "TKT-9R2M4K",
    before: "priority: normal",
    after: "priority: high (Size Exchange)",
    at: "2026-12-21T11:05:00.000Z",
  },
  {
    id: "aud_10_R8bH5nCpL6yD",
    scope: "returns",
    action: "RETURN_UPDATED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "RTN-4P8W2M",
    before: "status: pending_review",
    after: "status: approved_exchange",
    at: "2026-12-21T12:20:00.000Z",
  },
  {
    id: "aud_11_K3wJ6qFsN9mT",
    scope: "couriers",
    action: "COURIER_RATES_BULK_UPDATED",
    actor: "Rina Putri (admin_manager)",
    target: "JNE-REG",
    before: "baseRateIdr: Rp 18.000",
    after: "baseRateIdr: Rp 20.000",
    at: "2026-12-21T13:10:00.000Z",
  },
  {
    id: "aud_12_X7mC2vKpR5nQ",
    scope: "chats",
    action: "CHAT_FOCUSED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "cht_9x2k4m8p",
    before: "focusStaffId: null",
    after: "focusStaffId: stf_adm_budi (Locked)",
    at: "2026-12-21T14:00:00.000Z",
  },
  {
    id: "aud_13_Z5tR8bLnW3kF",
    scope: "chats",
    action: "CHAT_FOCUS_BLOCKED",
    actor: "Rina Putri (admin_manager)",
    target: "cht_9x2k4m8p",
    before: "attemptedAction: reply",
    after: "outcome: 409 Conflict (Non-owner blocked)",
    at: "2026-12-21T14:04:00.000Z",
  },
  {
    id: "aud_14_P9dQ4hYmV7sK",
    scope: "chats",
    action: "CHAT_REPLIED",
    actor: "Budi Santoso (ordinary_admin)",
    target: "cht_9x2k4m8p",
    before: "status: open",
    after: "status: waiting_customer",
    at: "2026-12-21T14:06:00.000Z",
  },
];

export interface OpsCoupon extends Coupon {
  isDraft?: boolean;
  discountGivenIdr?: number;
  minBuyIdr?: number;
  minQty?: number | null;
  applicableProductIds?: string[];
  applicableCategories?: string[];
  firstOrderOnly?: boolean;
  maxUsesPerCustomer?: number | null;
  usageLimit?: number;
  customerNote?: string | null;
  termsSummaryList?: string[];
  termsJson?: {
    firstOrderOnly?: boolean;
    perCustomerLimit?: number;
    customRules?: string;
  };
}

export interface CouponSettings {
  allowStacking: false;
  defaultPerUserLimit: number;
  expiringSoonDays: number;
  defaultMinOrderIdr: number;
}

export const DEFAULT_COUPON_SETTINGS: CouponSettings = {
  allowStacking: false,
  defaultPerUserLimit: 1,
  expiringSoonDays: 30,
  defaultMinOrderIdr: 0,
};

export type ShippingApiProvider = "biteship" | "rajaongkir_v2" | "direct_carrier";

export interface CourierApiSummary {
  apiEnabled: boolean;
  provider: ShippingApiProvider | null;
  lastTestStatus: string | null;
}

export interface CourierApiConfigDto {
  courierId: string;
  apiEnabled: boolean;
  provider: ShippingApiProvider | null;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  hasUsernameCode: boolean;
  usernameCodeMasked: string | null;
  hasSecondarySecret: boolean;
  secondarySecretMasked: string | null;
  providerCourierCode: string;
  allowedServiceCodes: string;
  originPostalCode: string;
  originAreaId: string;
  originLatitude: number | null;
  originLongitude: number | null;
  defaultWeightGrams: number;
  defaultLengthCm: number | null;
  defaultWidthCm: number | null;
  defaultHeightCm: number | null;
  requestTimeoutMs: number;
  rateCacheTtlSeconds: number;
  requireTrackingPhoneLast5: boolean;
  fallbackToFlatRate: boolean;
  lastTestStatus: string | null;
  lastTestLatencyMs: number | null;
  lastTestAt: string | null;
  lastTestSummary: string | null;
  updatedAt: string | null;
}

export function createDefaultCourierApiConfig(
  courierId: string,
  courierCode = ""
): CourierApiConfigDto {
  return {
    courierId,
    apiEnabled: false,
    provider: "biteship",
    hasApiKey: false,
    apiKeyMasked: null,
    hasUsernameCode: false,
    usernameCodeMasked: null,
    hasSecondarySecret: false,
    secondarySecretMasked: null,
    providerCourierCode: courierCode.toLowerCase(),
    allowedServiceCodes: "",
    originPostalCode: "12190",
    originAreaId: "",
    originLatitude: null,
    originLongitude: null,
    defaultWeightGrams: 1000,
    defaultLengthCm: 33,
    defaultWidthCm: 23,
    defaultHeightCm: 13,
    requestTimeoutMs: 4000,
    rateCacheTtlSeconds: 600,
    requireTrackingPhoneLast5: false,
    fallbackToFlatRate: true,
    lastTestStatus: null,
    lastTestLatencyMs: null,
    lastTestAt: null,
    lastTestSummary: null,
    updatedAt: null,
  };
}

export interface OpsCourier extends Courier {
  coverageRegion?: "nationwide" | "java_bali" | "jabodetabek";
  trackingMode?: "auto_awb" | "manual_awb";
  priority?: number;
  notes?: string | null;
  storefrontStatus?: "pending_approval" | "live" | "paused";
  deletedAt?: string | null;
  unpublishedChanges?: Record<string, unknown> | null;
  approvedByStaffId?: string | null;
  approvedAt?: string | null;
  updatedAt?: string | null;
  externalApiSummary?: CourierApiSummary;
}

export interface ShippingRules {
  defaultRegion: "nationwide" | "java_bali" | "jabodetabek";
  autoAwbEnabled: boolean;
  freeShippingThresholdIdr: number;
  insuranceRequiredAboveIdr: number;
}

export const DEFAULT_SHIPPING_RULES: ShippingRules = {
  defaultRegion: "nationwide",
  autoAwbEnabled: true,
  freeShippingThresholdIdr: 1_500_000,
  insuranceRequiredAboveIdr: 2_000_000,
};

export interface DefaultShoeBox {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightGrams: number;
}

export const DEFAULT_SHOE_BOX: DefaultShoeBox = {
  lengthCm: 33,
  widthCm: 23,
  heightCm: 13,
  weightGrams: 1100,
};

export interface PromoRules {
  maxDiscountPercent: number;
  maxConcurrentActive: number;
  requireBannerPreview: boolean;
  allowCouponOverlap: boolean;
}

export const DEFAULT_PROMO_RULES: PromoRules = {
  maxDiscountPercent: 50,
  maxConcurrentActive: 3,
  requireBannerPreview: false,
  allowCouponOverlap: false,
};

export interface OpsFlashSaleItem {
  productId: string;
  skuBaseCode: string;
  name: string;
  brand: string;
  image: string | null;
  regularPriceIdr: number;
  promoPriceIdr: number;
  discountPercent: number;
  stockAvailable: number;
}

export interface OpsFlashSale {
  id: string;
  promoSlug: string;
  title: string;
  subtitle?: string;
  bannerSubtitle: string;
  bannerUrl?: string | null;
  promoBannerUrl?: string | null;
  showOnHomepage?: boolean;
  pricingMode?: "uniform_percent" | "per_shoe_price";
  perCustomerLimit?: number | null;
  isDraft?: boolean;
  campaignType?: "flash_sale" | "promo_banner" | "seasonal_drop";
  discountType: "percentage" | "fixed_idr";
  discountValue: number;
  startsAt: string;
  endsAt: string;
  status?: "scheduled" | "active" | "ended" | "cancelled";
  effectiveStatus?: "draft" | "scheduled" | "live" | "active" | "paused" | "ended" | "cancelled";
  isActive: boolean;
  isPaused?: boolean;
  attributedRevenueIdr?: number;
  promoOrderCount?: number;
  pairStockTotal?: number;
  targetProductIds: string[];
  items?: OpsFlashSaleItem[];
}

export type CatalogAttributeKind =
  | "brand"
  | "brand_origin"
  | "fit"
  | "category"
  | "low_stock_threshold";

export interface CatalogAttribute {
  id: string;
  kind: CatalogAttributeKind;
  code: string;
  label: string;
  numericValue: number | null;
  isActive: boolean;
}

export const INITIAL_CATALOG_ATTRIBUTES: CatalogAttribute[] = [
  { id: "cat_org_local", kind: "brand_origin", code: "local", label: "Local Indonesian", numericValue: null, isActive: true },
  { id: "cat_org_imported", kind: "brand_origin", code: "imported", label: "Imported Global", numericValue: null, isActive: true },
  { id: "cat_fit_men", kind: "fit", code: "men", label: "Men", numericValue: null, isActive: true },
  { id: "cat_fit_women", kind: "fit", code: "women", label: "Women", numericValue: null, isActive: true },
  { id: "cat_fit_unisex", kind: "fit", code: "unisex", label: "Unisex", numericValue: null, isActive: true },
  { id: "cat_fit_kids", kind: "fit", code: "kids", label: "Kids", numericValue: null, isActive: true },
  ...ACTIVITY_CATEGORIES.map((c) => ({
    id: `cat_ctg_${c.value}`,
    kind: "category" as const,
    code: c.value,
    label: c.label,
    numericValue: null,
    isActive: true,
  })),
  { id: "cat_lst_3", kind: "low_stock_threshold", code: "3", label: "3 pairs", numericValue: 3, isActive: true },
  { id: "cat_lst_5", kind: "low_stock_threshold", code: "5", label: "5 pairs (Default)", numericValue: 5, isActive: true },
  { id: "cat_lst_10", kind: "low_stock_threshold", code: "10", label: "10 pairs", numericValue: 10, isActive: true },
  { id: "cat_lst_15", kind: "low_stock_threshold", code: "15", label: "15 pairs", numericValue: 15, isActive: true },
  ...Array.from(new Set(SEED_PRODUCTS.map((p) => p.brand)))
    .sort((a, b) => a.localeCompare(b))
    .map((brand) => ({
      id: `cat_brd_${brand.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "brand" as const,
      code: brand.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      label: brand,
      numericValue: null,
      isActive: true,
    })),
];

export const INITIAL_OPS_FLASH_SALES: OpsFlashSale[] = [
  {
    id: "fls_chr_K2mP7xLqR4vN9wTz",
    promoSlug: "christmas-night-sale",
    title: "Christmas Night Sale",
    subtitle: "Verified IDR discounts on selected pairs.",
    bannerSubtitle: "Verified IDR discounts on selected pairs.",
    bannerUrl: null,
    promoBannerUrl: null,
    showOnHomepage: true,
    pricingMode: "uniform_percent",
    perCustomerLimit: 2,
    isDraft: false,
    campaignType: "flash_sale",
    discountType: "percentage",
    discountValue: SEED_ACTIVE_FLASH_SALE.discountPercent,
    startsAt: SEED_ACTIVE_FLASH_SALE.startsAt,
    endsAt: SEED_ACTIVE_FLASH_SALE.endsAt,
    status: "active",
    effectiveStatus: "paused",
    isActive: false,
    isPaused: true,
    attributedRevenueIdr: 0,
    promoOrderCount: 0,
    targetProductIds: SEED_ACTIVE_FLASH_SALE.targetProductIds.slice(0, 4),
    items: SEED_PRODUCTS.filter((p) => SEED_ACTIVE_FLASH_SALE.targetProductIds.slice(0, 4).includes(p.id)).map((p) => {
      const reg = p.variants[0]?.priceIdr ?? 0;
      const pct = SEED_ACTIVE_FLASH_SALE.discountPercent;
      return {
        productId: p.id,
        skuBaseCode: p.skuBaseCode,
        name: p.name,
        brand: p.brand,
        image: p.images[0] ?? null,
        regularPriceIdr: reg,
        promoPriceIdr: Math.round((reg * (100 - pct)) / 100),
        discountPercent: pct,
        stockAvailable: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
      };
    }),
  },
  {
    id: "fls_ny_9Q3wM7xKr2vN8tLz",
    promoSlug: "year-end-local-drop",
    title: "Year-End Drop — Up to 25% Off",
    subtitle: "Limited-time verified IDR markdowns on curated pairs.",
    bannerSubtitle: "Limited-time verified IDR markdowns on curated pairs.",
    bannerUrl: null,
    promoBannerUrl: null,
    showOnHomepage: true,
    pricingMode: "per_shoe_price",
    perCustomerLimit: 2,
    isDraft: false,
    campaignType: "seasonal_drop",
    discountType: "percentage",
    discountValue: 25,
    startsAt: "2026-12-10T17:00:00.000Z",
    endsAt: "2026-12-19T16:59:59.000Z",
    status: "ended",
    effectiveStatus: "ended",
    isActive: false,
    isPaused: false,
    attributedRevenueIdr: 0,
    promoOrderCount: 0,
    targetProductIds: SEED_PRODUCTS.slice(4, 8).map((p) => p.id),
    items: SEED_PRODUCTS.slice(4, 8).map((p) => {
      const reg = p.variants[0]?.priceIdr ?? 0;
      return {
        productId: p.id,
        skuBaseCode: p.skuBaseCode,
        name: p.name,
        brand: p.brand,
        image: p.images[0] ?? null,
        regularPriceIdr: reg,
        promoPriceIdr: Math.round((reg * 75) / 100),
        discountPercent: 25,
        stockAvailable: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
      };
    }),
  },
];

export interface OpsChatMessage {
  id: string;
  senderRole: "customer" | "staff" | "auto_reply";
  senderName: string;
  roleLabel?: string;
  isAutoReply?: boolean;
  at: string;
  text: string;
}

export interface OpsChatThread {
  id: string;
  customerName: string;
  topic: "product_inquiry" | "order_support" | "general_help";
  subject: string;
  status: "open" | "waiting_customer" | "resolved";
  unreadCount: number;
  productContext?: string;
  productBrand?: string;
  productImage?: string;
  productPriceIdr?: number;
  productPath?: string;
  focusStaffId?: string | null;
  focusStaffName?: string | null;
  focusStaffRole?: string | null;
  orderLookupCode?: string;
  messages: OpsChatMessage[];
}

export const INITIAL_OPS_CHAT_THREADS: OpsChatThread[] = [
  {
    id: "cht_1_K8mP2xLqR7vN4wTz",
    customerName: "Budi Hartono",
    topic: "product_inquiry",
    subject: "Air Force 1 Low sizing & exchange policy",
    status: "open",
    unreadCount: 0,
    productContext: SEED_PRODUCTS[0]!.name,
    productBrand: SEED_PRODUCTS[0]!.brand,
    productImage: SEED_PRODUCTS[0]!.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    productPriceIdr:
      SEED_PRODUCTS[0]!.variants[0]?.salePriceIdr ??
      SEED_PRODUCTS[0]!.variants[0]?.priceIdr ??
      1599000,
    productPath: `/${SEED_PRODUCTS[0]!.brandOrigin}/${SEED_PRODUCTS[0]!.seoSlug}-${SEED_PRODUCTS[0]!.publicIds.idA}-${SEED_PRODUCTS[0]!.publicIds.idB}`,
    focusStaffId: null,
    focusStaffName: null,
    messages: [
      {
        id: "cmsg_1_K8mP2xLq",
        senderRole: "customer",
        senderName: "Budi Hartono",
        at: "2026-12-20T11:10:00.000Z",
        text: "Hi, is Air Force 1 Low EU 42 true to size for wide feet?",
      },
      {
        id: "cmsg_2_B4nQ8yWr",
        senderRole: "staff",
        senderName: "Budi Santoso",
        roleLabel: "Staff",
        at: "2026-12-20T11:14:00.000Z",
        text: "Hi Budi! It runs slightly roomy in the toe box — true to size works great for everyday wear.",
      },
      {
        id: "cmsg_3_H7cV5jNs",
        senderRole: "staff",
        senderName: "Rina Putri",
        roleLabel: "Manager",
        at: "2026-12-20T11:19:00.000Z",
        text: "Also confirming our 7-day size exchange window applies if the pair is unworn in its original box.",
      },
    ],
  },
  {
    id: "cht_2_M4qL9vCxR2kP7wTz",
    customerName: "Sari Kusuma",
    topic: "order_support",
    subject: "Dispatch time for SiCepat BEST",
    status: "waiting_customer",
    unreadCount: 0,
    productContext: SEED_PRODUCTS[1]!.name,
    productBrand: SEED_PRODUCTS[1]!.brand,
    productImage: SEED_PRODUCTS[1]!.images[0] ?? "/shoes-catalog/adidas-superstar/01-hero.webp",
    productPriceIdr:
      SEED_PRODUCTS[1]!.variants[0]?.salePriceIdr ??
      SEED_PRODUCTS[1]!.variants[0]?.priceIdr ??
      1499000,
    productPath: `/${SEED_PRODUCTS[1]!.brandOrigin}/${SEED_PRODUCTS[1]!.seoSlug}-${SEED_PRODUCTS[1]!.publicIds.idA}-${SEED_PRODUCTS[1]!.publicIds.idB}`,
    focusStaffId: "stf_adm_H7cV5jNsT2mL9qKp",
    focusStaffName: "Budi Santoso",
    focusStaffRole: "ordinary_admin",
    orderLookupCode: "AUS-9L2M7Q",
    messages: [
      {
        id: "cmsg_4_W3zF6dRy",
        senderRole: "customer",
        senderName: "Sari Kusuma",
        at: "2026-12-20T09:20:00.000Z",
        text: "When will my Superstar order be picked up by SiCepat?",
      },
      {
        id: "cmsg_5_Q5vR9nJx",
        senderRole: "staff",
        senderName: "Budi Santoso",
        roleLabel: "Staff",
        at: "2026-12-20T09:28:00.000Z",
        text: "It is queued at our Jakarta hub for today's 16:00 WIB pickup batch.",
      },
    ],
  },
  {
    id: "cht_3_A9rP4kLmQ2vN8wTx",
    customerName: "Budi Hartono",
    topic: "product_inquiry",
    subject: "Samba OG stock status",
    status: "open",
    unreadCount: 1,
    productContext: SEED_PRODUCTS[2]?.name ?? SEED_PRODUCTS[0]!.name,
    productBrand: SEED_PRODUCTS[2]?.brand ?? SEED_PRODUCTS[0]!.brand,
    productImage:
      SEED_PRODUCTS[2]?.images[0] ?? "/shoes-catalog/adidas-samba-og/01-hero.webp",
    productPriceIdr:
      SEED_PRODUCTS[2]?.variants[0]?.salePriceIdr ??
      SEED_PRODUCTS[2]?.variants[0]?.priceIdr ??
      1899000,
    productPath: SEED_PRODUCTS[2]
      ? `/${SEED_PRODUCTS[2].brandOrigin}/${SEED_PRODUCTS[2].seoSlug}-${SEED_PRODUCTS[2].publicIds.idA}-${SEED_PRODUCTS[2].publicIds.idB}`
      : undefined,
    focusStaffId: null,
    focusStaffName: null,
    messages: [
      {
        id: "cmsg_6_N2tY8pQw",
        senderRole: "customer",
        senderName: "Budi Hartono",
        at: "2026-12-20T12:02:00.000Z",
        text: "Hi, is EU 42 still available to ship today?",
      },
      {
        id: "cmsg_7_A4rP9kLm",
        senderRole: "auto_reply",
        senderName: "Auto-Reply",
        roleLabel: "Automated",
        isAutoReply: true,
        at: "2026-12-20T12:02:01.000Z",
        text: `Hi Budi Hartono, thanks for asking about ${SEED_PRODUCTS[2]?.name ?? SEED_PRODUCTS[0]!.name} (${SEED_PRODUCTS[2]?.variants[0]?.colorway ?? "Core White"}). Current status: In Stock. Our team will reply shortly.`,
      },
    ],
  },
];

export interface OpsNotification {
  id: string;
  audience: StaffRole[];
  category:
    | "orders"
    | "chats"
    | "returns"
    | "tickets"
    | "coupons"
    | "products"
    | "flash_sales"
    | "reports"
    | "pii_vault";
  title: string;
  body: string;
  at: string;
  unread: boolean;
  href: string;
}

export const INITIAL_OPS_NOTIFICATIONS: OpsNotification[] = [
  {
    id: "ontf_1_K8mP2xLqR7vN",
    audience: ["ordinary_admin", "admin_manager"],
    category: "orders",
    title: "New Paid Order · AUS-9L2M7Q",
    body: "Adidas Samba OG (EU 38) paid via QRIS, awaiting packing.",
    at: "2026-12-20T09:12:00.000Z",
    unread: true,
    href: "/admin/orders",
  },
  {
    id: "ontf_2_B4nQ8yWrM3kP",
    audience: ["ordinary_admin", "admin_manager"],
    category: "products",
    title: "Low-Stock Alert (≤ 5 pairs)",
    body: "ASICS Gel-Kayano 14 and 5 other SKUs hit low-stock threshold.",
    at: "2026-12-20T08:30:00.000Z",
    unread: true,
    href: "/admin/products?stockStatus=low",
  },
  {
    id: "ontf_3_H7cV5jNsT2mL",
    audience: ["ordinary_admin", "admin_manager"],
    category: "returns",
    title: "Active Return Request · RET-5N9Q1X",
    body: "Size exchange EU 42 → EU 43 awaits staff review.",
    at: "2026-12-19T11:20:00.000Z",
    unread: false,
    href: "/admin/returns",
  },
  {
    id: "ontf_6_C3mR8xLpK2vQ",
    audience: ["ordinary_admin", "admin_manager"],
    category: "chats",
    title: "Incoming Customer Chat",
    body: "Budi Hartono asked about EU 42 sizing on Compass Gazelle.",
    at: "2026-12-20T10:15:00.000Z",
    unread: true,
    href: "/admin/chats",
  },
  {
    id: "ontf_7_T9kL4pVnS6wD",
    audience: ["ordinary_admin", "admin_manager"],
    category: "tickets",
    title: "New Support Ticket · TKT-4M8R2Q",
    body: "Customer reported a box crease on delivered order.",
    at: "2026-12-20T07:50:00.000Z",
    unread: true,
    href: "/admin/tickets",
  },
  {
    id: "ontf_8_P2nJ7wXcF5yM",
    audience: ["ordinary_admin", "admin_manager"],
    category: "coupons",
    title: "Coupon Expiring Soon · ALPHA10",
    body: "Promo code ALPHA10 expires within 48 hours.",
    at: "2026-12-20T06:00:00.000Z",
    unread: true,
    href: "/admin/coupons",
  },
  {
    id: "ontf_9_F6bQ2zKmH8rT",
    audience: ["ordinary_admin", "admin_manager"],
    category: "flash_sales",
    title: "Flash Sale Ending Soon · FLASH-YEAREND",
    body: "Year-End Sneaker Drop ends within 48 hours.",
    at: "2026-12-20T05:30:00.000Z",
    unread: false,
    href: "/admin/flash-sales",
  },
  {
    id: "ontf_10_R8dN3tYqL9xS",
    audience: ["admin_manager", "developer"],
    category: "reports",
    title: "Sales Report Downloaded (CSV)",
    body: "Rina Putri downloaded sales report 2026-12-01 to 2026-12-20.",
    at: "2026-12-20T11:40:00.000Z",
    unread: true,
    href: "/admin/reports",
  },
  {
    id: "ontf_4_W3zF6dRyX8hJ",
    audience: ["developer"],
    category: "pii_vault",
    title: "Manager PII Access Request",
    body: "Rina Putri requested 1h read-only access for Budi Hartono.",
    at: "2026-12-20T12:10:00.000Z",
    unread: true,
    href: "/dev/customers",
  },
];

export interface PiiAccessRequest {
  id: string;
  requestedByName: string;
  requestedByEmail: string;
  scope: PiiAccessScope;
  targetCustomerId?: string;
  reason: string;
  durationMinutes: number;
  status: "pending" | "approved" | "denied" | "revoked" | "expired";
  reviewNote?: string;
  reviewedByName?: string;
  expiresAt?: string;
  createdAt: string;
}

export const INITIAL_PII_REQUESTS: PiiAccessRequest[] = [
  {
    id: "preq_1_K8mP2xLqR7vN4wTz",
    requestedByName: "Rina Putri",
    requestedByEmail: "manager@aus.local",
    scope: "single_customer",
    targetCustomerId: SEED_CUSTOMER_PERSONAS[0]!.id,
    reason: "Investigating duplicate delivery dispute reported on AUS-8K4P2M.",
    durationMinutes: 60,
    status: "pending",
    createdAt: "2026-12-20T12:10:00.000Z",
  },
];

export interface ActivePiiGrant {
  grantId: string;
  scope: PiiAccessScope;
  targetCustomerId?: string;
  grantedBy: string;
  grantedAt: string;
  expiresAtMs: number;
  active: boolean;
}

export interface OpsCustomerPiiDetail {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  termsVersion: string;
  termsAcceptedAt: string;
  themePreference: ThemePreference;
  isDormant30Days: boolean;
  lastActiveAt: string;
  createdAt: string;
  addresses: Array<{
    label: string;
    street: string;
    city: string;
    province: string;
    postalCode: string;
    lat: number;
    lng: number;
  }>;
  devices: Array<{ label: string; city: string; lastActiveAt: string }>;
  ordersCount: number;
}

export const OPS_CUSTOMER_PII_DETAILS: OpsCustomerPiiDetail[] =
  SEED_CUSTOMER_PERSONAS.map((c, idx) => ({
    id: c.id,
    fullName: c.fullName,
    email: c.email,
    phone: c.phone,
    termsVersion: c.termsVersion,
    termsAcceptedAt: c.termsAcceptedAt,
    themePreference: c.themePreference,
    isDormant30Days: c.isDormant30Days,
    lastActiveAt: c.lastActiveAt,
    createdAt: c.createdAt,
    addresses:
      idx === 0
        ? [
            {
              label: "Home",
              street: "Jl. Senopati No. 48, Kebayoran Baru",
              city: "Jakarta Selatan",
              province: "DKI Jakarta",
              postalCode: "12190",
              lat: -6.2297,
              lng: 106.8091,
            },
          ]
        : [
            {
              label: "Home",
              street: "Jl. Riau No. 112, Bandung Wetan",
              city: "Bandung",
              province: "Jawa Barat",
              postalCode: "40115",
              lat: -6.9059,
              lng: 107.6191,
            },
          ],
    devices: [
      {
        label: idx === 0 ? "Chrome on Windows 11" : "Safari on iOS",
        city: idx === 0 ? "Jakarta" : "Bandung",
        lastActiveAt: c.lastActiveAt,
      },
    ],
    ordersCount: idx === 0 ? 4 : 2,
  }));

export interface ProductVariantDraft {
  id?: string;
  groupKey?: string;
  colorway: string;
  sizeEu: string;
  priceIdr: string;
  stockAvailable: string;
  lowStockThreshold: string;
  sku?: string;
}

export interface ProductFormDraft {
  editingProductId: string | null;
  name: string;
  brand: string;
  brandOrigin: BrandOrigin | "";
  gender: Gender | "";
  activityCategory: ActivityCategory | "";
  skuBaseCode: string;
  description: string;
  weightGrams: string;
  colorway: string;
  sizeEu: string;
  priceIdr: string;
  stockAvailable: string;
  lowStockThreshold: string;
  status?: "" | "active" | "draft";
  isDraft?: boolean;
  variants?: ProductVariantDraft[];
}

export const EMPTY_PRODUCT_DRAFT: ProductFormDraft = {
  editingProductId: null,
  name: "",
  brand: "",
  brandOrigin: "",
  gender: "",
  activityCategory: "",
  skuBaseCode: "",
  description: "",
  weightGrams: "",
  colorway: "",
  sizeEu: "",
  priceIdr: "",
  stockAvailable: "",
  lowStockThreshold: "",
  status: "",
  isDraft: false,
  variants: undefined,
};

export const ANALYTICS_PROV_ORIGINS = [
  "DKI Jakarta",
  "Jawa Barat",
  "Jawa Timur",
  "Banten",
  "Bali",
  "Jawa Tengah",
  "DI Yogyakarta",
] as const;

// Analytics datasets for all 10 panels on /admin/analytics (DESIGN.md & PRD FR-17)
export const ANALYTICS_PAYMENT_METHODS = [
  { name: "GoPay", orders: 168, revenue: 158400000 },
  { name: "QRIS", orders: 132, revenue: 121900000 },
  { name: "BCA VA", orders: 109, revenue: 112600000 },
  { name: "OVO", orders: 74, revenue: 64200000 },
  { name: "DANA", orders: 61, revenue: 49800000 },
  { name: "Minimarket", orders: 50, revenue: 39100000 },
];

export const ANALYTICS_TOP_PRODUCTS = [
  { name: "Compass Gazelle Low", units: 142, revenue: 55948000, image: "/shoes-catalog/vans-old-skool/01-hero.webp" },
  { name: "Ventela Public Low", units: 118, revenue: 34102000, image: "/shoes-catalog/converse-chuck-taylor-all-star-high-top/01-hero.webp" },
  { name: "Nike Air Force 1 '07", units: 89, revenue: 137861000, image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp" },
  { name: "Adidas Samba OG", units: 64, revenue: 140800000, image: "/shoes-catalog/adidas-superstar/01-hero.webp" },
  { name: "New Balance 550", units: 49, revenue: 102851000, image: "/shoes-catalog/reebok-club-c-85/01-hero.webp" },
];

export const ANALYTICS_GENDER_FUNNEL = [
  { gender: "Men", views: 4820, cart: 910, paid: 224 },
  { gender: "Women", views: 4190, cart: 830, paid: 196 },
  { gender: "Unisex", views: 3640, cart: 720, paid: 138 },
  { gender: "Kids", views: 1580, cart: 260, paid: 36 },
];

export const ANALYTICS_GENDER_SHARE = [
  { name: "Men", value: 34 },
  { name: "Women", value: 30 },
  { name: "Unisex", value: 25 },
  { name: "Kids", value: 11 },
];

export const ANALYTICS_ORIGIN_SPLIT = [
  { name: "Local Brands", value: 58 },
  { name: "Imported Brands", value: 42 },
];

export const ANALYTICS_EU_SIZE_DEMAND = [
  { size: "36", pairs: 42 },
  { size: "38", pairs: 86 },
  { size: "40", pairs: 114 },
  { size: "41", pairs: 138 },
  { size: "42", pairs: 162 },
  { size: "43", pairs: 98 },
  { size: "44", pairs: 54 },
];

export const ANALYTICS_ORDER_HEALTH = [
  { week: "W1 Dec", delivered: 128, active: 22, returned: 6, cancelled: 11 },
  { week: "W2 Dec", delivered: 142, active: 26, returned: 8, cancelled: 14 },
  { week: "W3 Dec", delivered: 156, active: 34, returned: 7, cancelled: 12 },
];

export const ANALYTICS_COUPON_IMPACT = [
  { label: "With Coupon", aovIdr: 1090000, orders: 248 },
  { label: "No Coupon", aovIdr: 860000, orders: 346 },
];

// --- v1.12.0 Wave 8: Payment Gateways & Methods @mock seed & localStorage helpers ---
import type {
  PaymentChannelDto,
  PaymentChannelGroupCode,
  PaymentGatewayDto,
  PaymentOverviewDto,
  PaymentWebhookEventDto,
  StorePaymentGroupDto,
} from "@aus/shared/contracts/payments";

export const MOCK_PAYMENTS_STORAGE_KEY = "aus_mock_payments_v1";
export const MOCK_PAYMENT_WEBHOOKS_STORAGE_KEY = "aus_mock_payment_webhooks_v1";

export function createInitialMockPaymentWebhooks(): PaymentWebhookEventDto[] {
  const now = Date.now();
  return [
    {
      id: "pwh_mock_midtrans_01",
      providerCode: "midtrans",
      eventDedupKey: "tx-mt-9001:settlement:none",
      eventType: "settlement",
      orderCode: "AUS-2026-0001",
      signatureValid: true,
      httpStatus: 200,
      latencyMs: 84,
      processingStatus: "processed_paid",
      redactedPayloadJson: {
        order_id: "AUS-2026-0001",
        transaction_status: "settlement",
        gross_amount: "1899000",
        payment_type: "qris",
        _headers: { authorization: "[REDACTED]" },
      },
      retryCount: 0,
      receivedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: "pwh_mock_xendit_02",
      providerCode: "xendit",
      eventDedupKey: "tx-xd-9002:EXPIRED",
      eventType: "expired",
      orderCode: "AUS-2026-0002",
      signatureValid: false,
      httpStatus: 401,
      latencyMs: 12,
      processingStatus: "rejected_invalid_signature",
      redactedPayloadJson: {
        external_id: "AUS-2026-0002",
        status: "EXPIRED",
        _headers: { "x-callback-token": "[REDACTED]" },
      },
      retryCount: 0,
      receivedAt: new Date(now - 5 * 60 * 60 * 1000).toISOString(),
    },
  ];
}

export function createInitialMockPaymentsOverview(): PaymentOverviewDto {
  const now = new Date().toISOString();
  const baseChannels: Array<Omit<PaymentChannelDto, "activeGatewayCount" | "primaryGatewayCode" | "primaryGatewayName" | "primaryFeePercent" | "primaryFeeFlatIdr" | "checkoutVisible" | "updatedAt">> = [
    { id: "pch_va_bca", groupCode: "bank_transfer", groupLabel: "Bank Transfer / Virtual Account", channelCode: "va_bca", label: "BCA", description: "BCA Virtual Account auto-verification", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 10, deletedAt: null },
    { id: "pch_va_bni", groupCode: "bank_transfer", groupLabel: "Bank Transfer / Virtual Account", channelCode: "va_bni", label: "BNI", description: "BNI Virtual Account auto-verification", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 11, deletedAt: null },
    { id: "pch_va_bri", groupCode: "bank_transfer", groupLabel: "Bank Transfer / Virtual Account", channelCode: "va_bri", label: "BRI", description: "BRI Virtual Account auto-verification", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 12, deletedAt: null },
    { id: "pch_va_mandiri", groupCode: "bank_transfer", groupLabel: "Bank Transfer / Virtual Account", channelCode: "va_mandiri", label: "Mandiri", description: "Mandiri Bill / Virtual Account", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 13, deletedAt: null },
    { id: "pch_va_permata", groupCode: "bank_transfer", groupLabel: "Bank Transfer / Virtual Account", channelCode: "va_permata", label: "Permata", description: "Permata Virtual Account auto-verification", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 14, deletedAt: null },
    { id: "pch_qris", groupCode: "qris", groupLabel: "QRIS", channelCode: "qris", label: "QRIS", description: "Instant QR code from any supported banking or e-wallet app", isActive: true, minOrderIdr: 1000, maxOrderIdr: 10000000, sortOrder: 20, deletedAt: null },
    { id: "pch_gopay", groupCode: "ewallet", groupLabel: "E-Wallet", channelCode: "gopay", label: "GoPay", description: "Instant approval via GoPay", isActive: true, minOrderIdr: 1000, maxOrderIdr: 20000000, sortOrder: 30, deletedAt: null },
    { id: "pch_ovo", groupCode: "ewallet", groupLabel: "E-Wallet", channelCode: "ovo", label: "OVO", description: "Instant approval via OVO", isActive: true, minOrderIdr: 1000, maxOrderIdr: 20000000, sortOrder: 31, deletedAt: null },
    { id: "pch_dana", groupCode: "ewallet", groupLabel: "E-Wallet", channelCode: "dana", label: "DANA", description: "Instant approval via DANA", isActive: true, minOrderIdr: 1000, maxOrderIdr: 20000000, sortOrder: 32, deletedAt: null },
    { id: "pch_visa", groupCode: "card", groupLabel: "Credit / Debit Card", channelCode: "visa", label: "Visa", description: "Tokenized Visa credit or debit card", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 40, deletedAt: null },
    { id: "pch_mastercard", groupCode: "card", groupLabel: "Credit / Debit Card", channelCode: "mastercard", label: "Mastercard", description: "Tokenized Mastercard credit or debit card", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 41, deletedAt: null },
    { id: "pch_jcb", groupCode: "card", groupLabel: "Credit / Debit Card", channelCode: "jcb", label: "JCB", description: "Tokenized JCB credit or debit card", isActive: true, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 42, deletedAt: null },
    { id: "pch_shopeepay", groupCode: "ewallet", groupLabel: "E-Wallet", channelCode: "shopeepay", label: "ShopeePay", description: "ShopeePay instant e-wallet", isActive: false, minOrderIdr: 1000, maxOrderIdr: 20000000, sortOrder: 33, deletedAt: null },
    { id: "pch_linkaja", groupCode: "ewallet", groupLabel: "E-Wallet", channelCode: "linkaja", label: "LinkAja", description: "LinkAja e-wallet", isActive: false, minOrderIdr: 1000, maxOrderIdr: 20000000, sortOrder: 34, deletedAt: null },
    { id: "pch_kredivo", groupCode: "paylater", groupLabel: "PayLater", channelCode: "kredivo", label: "Kredivo", description: "Buy now pay later installment via Kredivo", isActive: false, minOrderIdr: 50000, maxOrderIdr: 30000000, sortOrder: 50, deletedAt: null },
    { id: "pch_akulaku", groupCode: "paylater", groupLabel: "PayLater", channelCode: "akulaku", label: "Akulaku", description: "Buy now pay later installment via Akulaku", isActive: false, minOrderIdr: 50000, maxOrderIdr: 25000000, sortOrder: 51, deletedAt: null },
    { id: "pch_alfamart", groupCode: "retail", groupLabel: "Retail Outlets", channelCode: "alfamart", label: "Alfamart", description: "Over-the-counter payment at Alfamart", isActive: false, minOrderIdr: 10000, maxOrderIdr: 5000000, sortOrder: 60, deletedAt: null },
    { id: "pch_indomaret", groupCode: "retail", groupLabel: "Retail Outlets", channelCode: "indomaret", label: "Indomaret", description: "Over-the-counter payment at Indomaret", isActive: false, minOrderIdr: 10000, maxOrderIdr: 5000000, sortOrder: 61, deletedAt: null },
    { id: "pch_direct_bca", groupCode: "manual_bank", groupLabel: "Direct Bank Transfer", channelCode: "direct_bca_manual", label: "BCA Direct Transfer", description: "Manual offline transfer to BCA corporate account", isActive: false, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 70, deletedAt: null },
    { id: "pch_direct_mandiri", groupCode: "manual_bank", groupLabel: "Direct Bank Transfer", channelCode: "direct_mandiri_manual", label: "Mandiri Direct Transfer", description: "Manual offline transfer to Mandiri corporate account", isActive: false, minOrderIdr: 10000, maxOrderIdr: 500000000, sortOrder: 71, deletedAt: null },
  ];

  const byId = new Map(baseChannels.map((c) => [c.id, c]));
  const mkMap = (
    gatewayId: string,
    channelId: string,
    providerChannelCode: string,
    feePercent: number,
    feeFlatIdr: number,
    isEnabled: boolean
  ) => {
    const ch = byId.get(channelId)!;
    return {
      gatewayId,
      channelId,
      channelCode: ch.channelCode,
      groupCode: ch.groupCode,
      groupLabel: ch.groupLabel,
      label: ch.label,
      description: ch.description,
      channelIsActive: ch.isActive,
      channelDeletedAt: ch.deletedAt,
      providerChannelCode,
      feePercent,
      feeFlatIdr,
      isEnabled,
      priorityOverride: null,
      minOrderIdr: ch.minOrderIdr,
      maxOrderIdr: ch.maxOrderIdr,
      sortOrder: ch.sortOrder,
    };
  };

  const gateways: PaymentGatewayDto[] = [
    {
      id: "pgw_midtrans",
      code: "midtrans",
      displayName: "Midtrans",
      providerType: "api",
      status: "active",
      apiEnabled: false,
      priority: 1,
      providerHost: "https://api.midtrans.com",
      description: "Primary gateway for Virtual Accounts, QRIS, E-Wallets, and Credit Cards.",
      webhookPath: "/api/webhooks/payments/midtrans",
      hasApiKey: false,
      apiKeyLast4: null,
      hasClientKey: false,
      clientKeyLast4: null,
      hasWebhookSecret: false,
      webhookSecretLast4: null,
      unpublishedChanges: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestAt: null,
      isActive: true,
      deletedAt: null,
      approvedByStaffId: null,
      approvedAt: now,
      updatedAt: now,
      mappings: [
        mkMap("pgw_midtrans", "pch_va_bca", "bca_va", 0, 4000, true),
        mkMap("pgw_midtrans", "pch_va_bni", "bni_va", 0, 4000, true),
        mkMap("pgw_midtrans", "pch_va_bri", "bri_va", 0, 4000, true),
        mkMap("pgw_midtrans", "pch_va_mandiri", "echannel", 0, 4000, true),
        mkMap("pgw_midtrans", "pch_va_permata", "permata_va", 0, 4000, true),
        mkMap("pgw_midtrans", "pch_qris", "qris", 0.7, 0, true),
        mkMap("pgw_midtrans", "pch_gopay", "gopay", 2.0, 0, true),
        mkMap("pgw_midtrans", "pch_ovo", "ovo", 1.5, 0, true),
        mkMap("pgw_midtrans", "pch_dana", "dana", 1.5, 0, true),
        mkMap("pgw_midtrans", "pch_visa", "credit_card", 2.9, 2000, true),
        mkMap("pgw_midtrans", "pch_mastercard", "credit_card", 2.9, 2000, true),
        mkMap("pgw_midtrans", "pch_jcb", "credit_card", 2.9, 2000, true),
        mkMap("pgw_midtrans", "pch_shopeepay", "shopeepay", 2.0, 0, false),
        mkMap("pgw_midtrans", "pch_linkaja", "linkaja", 1.5, 0, false),
      ],
      manualAccounts: [],
    },
    {
      id: "pgw_xendit",
      code: "xendit",
      displayName: "Xendit",
      providerType: "api",
      status: "active",
      apiEnabled: false,
      priority: 2,
      providerHost: "https://api.xendit.co",
      description: "Secondary failover gateway for Virtual Accounts, E-Wallets, retail outlets, and PayLater.",
      webhookPath: "/api/webhooks/payments/xendit",
      hasApiKey: false,
      apiKeyLast4: null,
      hasClientKey: false,
      clientKeyLast4: null,
      hasWebhookSecret: false,
      webhookSecretLast4: null,
      unpublishedChanges: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestAt: null,
      isActive: true,
      deletedAt: null,
      approvedByStaffId: null,
      approvedAt: now,
      updatedAt: now,
      mappings: [
        mkMap("pgw_xendit", "pch_va_bca", "BCA", 0, 3800, true),
        mkMap("pgw_xendit", "pch_va_bni", "BNI", 0, 3800, true),
        mkMap("pgw_xendit", "pch_va_bri", "BRI", 0, 3800, true),
        mkMap("pgw_xendit", "pch_va_mandiri", "MANDIRI", 0, 3800, true),
        mkMap("pgw_xendit", "pch_va_permata", "PERMATA", 0, 3800, true),
        mkMap("pgw_xendit", "pch_qris", "QRIS", 0.7, 0, true),
        mkMap("pgw_xendit", "pch_ovo", "OVO", 1.5, 0, true),
        mkMap("pgw_xendit", "pch_dana", "DANA", 1.5, 0, true),
        mkMap("pgw_xendit", "pch_shopeepay", "SHOPEEPAY", 1.5, 0, false),
        mkMap("pgw_xendit", "pch_kredivo", "KREDIVO", 2.5, 0, false),
        mkMap("pgw_xendit", "pch_akulaku", "AKULAKU", 2.5, 0, false),
        mkMap("pgw_xendit", "pch_alfamart", "ALFAMART", 0, 2500, false),
        mkMap("pgw_xendit", "pch_indomaret", "INDOMARET", 0, 2500, false),
      ],
      manualAccounts: [],
    },
    {
      id: "pgw_manual_bank",
      code: "manual_bank",
      displayName: "Direct Bank Transfer",
      providerType: "manual",
      status: "active",
      apiEnabled: false,
      priority: 3,
      providerHost: null,
      description: "Manual offline transfer with proof of payment upload reviewed by finance team.",
      webhookPath: "/api/webhooks/payments/manual_bank",
      hasApiKey: false,
      apiKeyLast4: null,
      hasClientKey: false,
      clientKeyLast4: null,
      hasWebhookSecret: false,
      webhookSecretLast4: null,
      unpublishedChanges: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestAt: null,
      isActive: true,
      deletedAt: null,
      approvedByStaffId: null,
      approvedAt: now,
      updatedAt: now,
      mappings: [
        mkMap("pgw_manual_bank", "pch_direct_bca", "DIRECT_BCA", 0, 0, false),
        mkMap("pgw_manual_bank", "pch_direct_mandiri", "DIRECT_MANDIRI", 0, 0, false),
      ],
      manualAccounts: [
        {
          id: "pma_bca_01",
          gatewayId: "pgw_manual_bank",
          bankName: "Bank Central Asia (BCA)",
          accountHolder: "PT Alpha Universal Sneakers",
          accountNumberMasked: "••••8812",
          slaMinutesMin: 10,
          slaMinutesMax: 20,
          isActive: true,
          deletedAt: null,
          updatedAt: now,
        },
        {
          id: "pma_mandiri_01",
          gatewayId: "pgw_manual_bank",
          bankName: "Bank Mandiri",
          accountHolder: "PT Alpha Universal Sneakers",
          accountNumberMasked: "••••4518",
          slaMinutesMin: 10,
          slaMinutesMax: 20,
          isActive: true,
          deletedAt: null,
          updatedAt: now,
        },
      ],
    },
    {
      id: "pgw_doku",
      code: "doku",
      displayName: "DOKU",
      providerType: "api",
      status: "inactive",
      apiEnabled: false,
      priority: 10,
      providerHost: "https://api.doku.com",
      description: "Backup payment gateway. Currently disabled until setup is completed.",
      webhookPath: "/api/webhooks/payments/doku",
      hasApiKey: false,
      apiKeyLast4: null,
      hasClientKey: false,
      clientKeyLast4: null,
      hasWebhookSecret: false,
      webhookSecretLast4: null,
      unpublishedChanges: null,
      lastTestStatus: null,
      lastTestLatencyMs: null,
      lastTestAt: null,
      isActive: false,
      deletedAt: null,
      approvedByStaffId: null,
      approvedAt: null,
      updatedAt: now,
      mappings: [
        mkMap("pgw_doku", "pch_va_bca", "VIRTUAL_ACCOUNT_BCA", 2.8, 2000, false),
        mkMap("pgw_doku", "pch_va_mandiri", "VIRTUAL_ACCOUNT_BANK_MANDIRI", 2.8, 2000, false),
        mkMap("pgw_doku", "pch_qris", "QRIS", 0.7, 0, false),
        mkMap("pgw_doku", "pch_visa", "CREDIT_CARD", 2.8, 2000, false),
        mkMap("pgw_doku", "pch_mastercard", "CREDIT_CARD", 2.8, 2000, false),
        mkMap("pgw_doku", "pch_alfamart", "ONLINE_TO_OFFLINE_ALFA", 0, 2500, false),
        mkMap("pgw_doku", "pch_indomaret", "ONLINE_TO_OFFLINE_INDOMARET", 0, 2500, false),
      ],
      manualAccounts: [],
    },
  ];

  const channels: PaymentChannelDto[] = baseChannels.map((c) => ({
    ...c,
    updatedAt: now,
    activeGatewayCount: 0,
    primaryGatewayCode: null,
    primaryGatewayName: null,
    primaryFeePercent: 0,
    primaryFeeFlatIdr: 0,
    checkoutVisible: false,
  }));

  return recomputeMockPaymentsOverview({
    kpis: {
      activeGatewaysCount: 3,
      activeApiCount: 2,
      activeManualCount: 1,
      enabledChannelsCount: 12,
      enabledChannelGroupsSummary: "VA, QRIS, E-Wallet, Cards",
      successRate30d: null,
      totalTransactions30d: 0,
      webhookEvents24h: 0,
      webhookOkRate24h: null,
      webhookStatusLabel: "No Events Yet",
    },
    metadata: {
      primaryGateway: "Midtrans (Primary)",
      backupFailover: "Xendit (Failover)",
      baseCurrency: "IDR (Rp)",
      settlementRule: "T+1 Daily Auto-Disbursal",
    },
    gateways,
    channels,
    settlementRule: {
      id: "psr_default_idr",
      baseCurrency: "IDR",
      settlementCycleDays: 1,
      settlementLabel: "T+1 Daily Auto-Disbursal",
      cutoffHourWib: 23,
      feeBearer: "merchant",
      updatedAt: now,
    },
    settlementEstimate: {
      paidOrderCount: 4,
      grossPaidIdr: 8_496_000,
      estimatedFeeIdr: 68_472,
      estimatedNetPayoutIdr: 8_427_528,
    },
  });
}

export function recomputeMockPaymentsOverview(ov: PaymentOverviewDto): PaymentOverviewDto {
  const activeGws = ov.gateways
    .filter((g) => g.status === "active" && g.isActive && !g.deletedAt)
    .sort((a, b) => a.priority - b.priority);

  const channels: PaymentChannelDto[] = ov.channels.map((ch) => {
    const linked = activeGws
      .map((gw) => {
        const m = gw.mappings.find((mp) => mp.channelId === ch.id && mp.isEnabled);
        return m ? { gw, m } : null;
      })
      .filter((x): x is { gw: PaymentGatewayDto; m: PaymentGatewayDto["mappings"][number] } => Boolean(x))
      .sort((a, b) => (a.m.priorityOverride ?? a.gw.priority) - (b.m.priorityOverride ?? b.gw.priority));
    const primary = linked[0];
    return {
      ...ch,
      activeGatewayCount: linked.length,
      primaryGatewayCode: primary?.gw.code ?? null,
      primaryGatewayName: primary?.gw.displayName ?? null,
      primaryFeePercent: primary?.m.feePercent ?? 0,
      primaryFeeFlatIdr: primary?.m.feeFlatIdr ?? 0,
      checkoutVisible: ch.isActive && !ch.deletedAt && linked.length > 0,
    };
  });

  const visible = channels.filter((c) => c.checkoutVisible);
  const shortLabels: Record<PaymentChannelGroupCode, string> = {
    bank_transfer: "VA",
    qris: "QRIS",
    ewallet: "E-Wallet",
    card: "Cards",
    paylater: "PayLater",
    retail: "Retail",
    manual_bank: "Manual",
  };
  const groupSummary = Array.from(new Set(visible.map((c) => shortLabels[c.groupCode]))).join(", ") || "None active";
  const primaryGw = activeGws[0];
  const backupGw = activeGws.find((g) => g.id !== primaryGw?.id && g.providerType === "api");

  return {
    ...ov,
    gateways: [...ov.gateways].sort((a, b) => Number(Boolean(a.deletedAt)) - Number(Boolean(b.deletedAt)) || a.priority - b.priority),
    channels,
    kpis: {
      ...ov.kpis,
      activeGatewaysCount: activeGws.length,
      activeApiCount: activeGws.filter((g) => g.providerType === "api").length,
      activeManualCount: activeGws.filter((g) => g.providerType === "manual").length,
      enabledChannelsCount: visible.length,
      enabledChannelGroupsSummary: groupSummary,
    },
    metadata: {
      primaryGateway: primaryGw ? `${primaryGw.displayName} (Primary)` : "None",
      backupFailover: backupGw ? `${backupGw.displayName} (Failover)` : "None configured",
      baseCurrency: `${ov.settlementRule.baseCurrency} (Rp)`,
      settlementRule: ov.settlementRule.settlementLabel,
    },
  };
}

export function deriveStorePaymentGroupsFromOverview(ov: PaymentOverviewDto): StorePaymentGroupDto[] {
  const order: PaymentChannelGroupCode[] = [
    "bank_transfer",
    "qris",
    "ewallet",
    "card",
    "paylater",
    "retail",
    "manual_bank",
  ];
  const byGroup = new Map<PaymentChannelGroupCode, StorePaymentGroupDto>();
  for (const ch of ov.channels.filter((c) => c.checkoutVisible)) {
    let g = byGroup.get(ch.groupCode);
    if (!g) {
      g = { groupCode: ch.groupCode, groupLabel: ch.groupLabel, channels: [] };
      byGroup.set(ch.groupCode, g);
    }
    g.channels.push({
      channelCode: ch.channelCode,
      label: ch.label,
      description: ch.description,
      minOrderIdr: ch.minOrderIdr,
      maxOrderIdr: ch.maxOrderIdr,
      sortOrder: ch.sortOrder,
    });
  }
  return order
    .map((code) => byGroup.get(code))
    .filter((g): g is StorePaymentGroupDto => Boolean(g && g.channels.length > 0))
    .map((g) => ({ ...g, channels: g.channels.sort((a, b) => a.sortOrder - b.sortOrder) }));
}
