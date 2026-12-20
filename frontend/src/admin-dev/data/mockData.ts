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
import type { OrderStatus } from "@aus/shared/contracts/common";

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
  courierName: string;
  courierTier: string;
  awb: string | null;
  subtotalIdr: number;
  discountIdr: number;
  shippingFeeIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  createdAt: string;
  notes: string;
  timeline: Array<{ actor: string; label: string; at: string }>;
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
    productName: "Compass Gazelle Low Black White",
    skuBaseCode: "CMP-GZL-LW-BW",
    colorway: "Black/White",
    sizeEu: 42,
    qty: 1,
    image: "/images/shoes/compass-gazelle-low.svg",
    status: "shipped",
    bucket: "shipping",
    paymentChannel: "GoPay",
    courierName: "JNE",
    courierTier: "REG",
    awb: "JNE0084927164ID",
    subtotalIdr: 394000,
    discountIdr: 50000,
    shippingFeeIdr: 15000,
    serviceChargeIdr: 2500,
    taxIdr: 37840,
    totalIdr: 399340,
    createdAt: "2026-12-18T03:15:00.000Z",
    notes: "Double-box requested for gift.",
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
    productName: "Adidas Samba OG Cloud White",
    skuBaseCode: "ADI-SMB-OG-CW",
    colorway: "Cloud White/Core Black",
    sizeEu: 38,
    qty: 1,
    image: "/images/shoes/adidas-samba-og.svg",
    status: "paid",
    bucket: "not_processed",
    paymentChannel: "QRIS",
    courierName: "SiCepat",
    courierTier: "BEST",
    awb: null,
    subtotalIdr: 2200000,
    discountIdr: 150000,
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
    productName: "ASICS Gel-Kayano 14 Cream Silver",
    skuBaseCode: "ASC-KYN-14-CS",
    colorway: "Cream/Metallic Silver",
    sizeEu: 43,
    qty: 1,
    image: "/images/shoes/asics-kayano-14.svg",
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
    productName: "Nike Air Force 1 '07 Triple White",
    skuBaseCode: "NKE-AF1-07-TW",
    colorway: "Triple White",
    sizeEu: 42,
    qty: 1,
    image: "/images/shoes/nike-af1-white.svg",
    status: "delivered",
    bucket: "delivered",
    paymentChannel: "QRIS",
    courierName: "SiCepat",
    courierTier: "BEST",
    awb: "SCP9910283746",
    subtotalIdr: 1549000,
    discountIdr: 150000,
    shippingFeeIdr: 28000,
    serviceChargeIdr: 2500,
    taxIdr: 153890,
    totalIdr: 1583390,
    createdAt: "2026-12-12T06:20:00.000Z",
    notes: "",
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
    productName: "Ventela Public Low Black Natural",
    skuBaseCode: "VNT-PUB-LW-BN",
    colorway: "Black/Natural",
    sizeEu: 40,
    qty: 1,
    image: "/images/shoes/ventela-public-low.svg",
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
    productName: "Patrobas Ivan Low Charcoal",
    skuBaseCode: "PTR-IVN-LW-CH",
    colorway: "Charcoal/Gum",
    sizeEu: 41,
    qty: 1,
    image: "/images/shoes/patrobas-ivan-low.svg",
    status: "cancelled",
    bucket: "cancelled",
    paymentChannel: "DANA",
    courierName: "J&T Express",
    courierTier: "EZ",
    awb: null,
    subtotalIdr: 329000,
    discountIdr: 0,
    shippingFeeIdr: 16000,
    serviceChargeIdr: 2500,
    taxIdr: 36190,
    totalIdr: 383690,
    createdAt: "2026-12-09T09:10:00.000Z",
    notes: "Unpaid 30m auto-expire.",
    timeline: [
      { actor: "System", label: "Order placed", at: "2026-12-09T09:10:00.000Z" },
      { actor: "Worker Cron", label: "Auto-cancelled (30m unpaid); stock restored", at: "2026-12-09T09:40:00.000Z" },
    ],
  },
];

export const OPS_RETURNS = [
  {
    id: "ret_K9mP2xLqR7vN4wTz",
    code: "RET-5N9Q1X",
    orderCode: "AUS-3R9W5T",
    customerName: "Budi Hartono",
    type: "size_exchange" as const,
    item: "Nike Air Force 1 '07 Triple White (EU 42 → EU 43)",
    reason: "Snug toebox with thick socks, unworn in original box.",
    status: "pending_review" as const,
    createdAt: "2026-12-19T11:20:00.000Z",
  },
  {
    id: "ret_B4nQ8yWrM3kP6vCx",
    code: "RET-8K2M4P",
    orderCode: "AUS-9L2M7Q",
    customerName: "Sari Kusuma",
    type: "refund" as const,
    item: "Adidas Samba OG Cloud White (EU 38)",
    reason: "Ordered duplicate colorway by mistake.",
    status: "approved" as const,
    createdAt: "2026-12-18T06:00:00.000Z",
  },
];

export const AUDIT_LOGS = [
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
];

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
  { name: "Compass Gazelle Low", units: 142, revenue: 55948000 },
  { name: "Nike Air Force 1 '07", units: 89, revenue: 137861000 },
  { name: "Ventela Public Low", units: 118, revenue: 34102000 },
  { name: "Adidas Samba OG", units: 64, revenue: 140800000 },
  { name: "New Balance 550", units: 49, revenue: 102851000 },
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
