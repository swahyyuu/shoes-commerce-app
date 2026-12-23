import {
  CustomerPasswordSchema,
  CustomerPinSchema,
  CustomerRegisterCompleteSchema,
  CustomerRegisterRequestOtpSchema,
  CustomerRegisterSchema,
  OtpCodeSchema,
} from "@aus/shared/contracts/auth";
import {
  AddressSchema,
  CheckoutSubmitSchema,
} from "@aus/shared/contracts/checkout";
import type { PaymentChannel, PaymentMethod } from "@aus/shared/contracts/common";
import {
  defaultChannelForPaymentMethod,
  derivePaymentMethodFromChannel,
} from "@aus/shared/contracts/common";
import {
  generateLookupCode,
  generateNonSequentialId,
} from "@aus/shared/utils/ids";
import {
  CUSTOMER_MOCK_PERSONAS,
  type CustomerOrder,
  type ReturnExchangeRequest,
  type SafeCustomerProfile,
  type SavedAddress,
  type SupportTicket,
  type VerifiedReview,
  SEED_COURIERS,
  SEED_COUPONS,
  SEED_FEE_CONFIG,
  SEED_PRODUCTS,
} from "../data/mockData";
import { computeCheckoutPricing, type CartItem } from "../data/pricing";

// shortcut: Stage 1 in-memory mock service adapter gated by VITE_USE_MOCKS=true; live fetch to customer-api wired in Stage 2 US-023
export function isMockMode(): boolean {
  return import.meta.env.VITE_USE_MOCKS !== "false";
}

export const SANDBOX_DEMO_PIN = "482917";
export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 15 * 60 * 1000;
export const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const DATA_EXPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const ORDER_PAYMENT_HOLD_MS = 30 * 60 * 1000;

export const PAYMENT_RAIL_LABELS: Record<PaymentChannel, string> = {
  gopay: "GoPay",
  ovo: "OVO",
  dana: "DANA",
  qris: "QRIS",
  va_bca: "BCA Virtual Account",
  va_bni: "BNI Virtual Account",
  va_bri: "BRI Virtual Account",
  va_mandiri: "Mandiri Virtual Account",
  va_permata: "Permata Virtual Account",
  alfamart: "Alfamart",
  indomaret: "Indomaret",
  card: "Credit / Debit Card",
};

const ONGOING_LOCK_STATUSES = new Set([
  "pending_payment",
  "paid",
  "packing",
  "shipped",
]);

export function registerCustomerMock(input: {
  fullName: string;
  email: string;
  phone?: string;
  otpChannel: "email";
  acceptedTerms: boolean;
}):
  | {
      ok: true;
      data: {
        email: string;
        fullName: string;
        otpChannel: "email";
        termsVersion: "v1.2";
        acceptedAt: string;
      };
    }
  | { ok: false; status: 422; errors: string[] } {
  const parsed = CustomerRegisterSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      errors: parsed.error.issues.map((i) => i.message),
    };
  }
  return {
    ok: true,
    data: {
      email: parsed.data.email,
      fullName: parsed.data.fullName,
      otpChannel: "email",
      termsVersion: "v1.2",
      acceptedAt: new Date().toISOString(),
    },
  };
}

export function requestRegisterEmailOtpMock(email: string):
  | { ok: true; email: string }
  | { ok: false; errors: string[] } {
  const parsed = CustomerRegisterRequestOtpSchema.safeParse({ email });
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  }
  return { ok: true, email: parsed.data.email };
}

export function completeRegisterMock(input: {
  fullName: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
}): { ok: true } | { ok: false; errors: string[] } {
  const parsed = CustomerRegisterCompleteSchema.safeParse({
    ...input,
    registrationToken: "mock_reg_token_1234567890123456",
  });
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => i.message) };
  }
  return { ok: true };
}

export function loginPasswordMock(email: string, password: string):
  | { ok: true; email: string; profile: SafeCustomerProfile }
  | { ok: false; error: string } {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (!password.trim()) {
    return { ok: false, error: "Enter your password." };
  }
  const profile =
    CUSTOMER_MOCK_PERSONAS.find((p) => p.email === cleanEmail) ??
    CUSTOMER_MOCK_PERSONAS[0]!;
  return { ok: true, email: cleanEmail, profile };
}

export function validatePasswordRules(password: string) {
  return {
    minLength: password.length >= 8,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasDigit: /\d/.test(password),
    allValid: CustomerPasswordSchema.safeParse(password).success,
  };
}

export type LoginPinResult =
  | { ok: true; status: 200; profile: SafeCustomerProfile }
  | { ok: false; status: 202; reason: "dormant30d"; profile: SafeCustomerProfile }
  | {
      ok: false;
      status: 401;
      error: string;
      attemptsRemaining: number;
      failedAttempts: number;
    }
  | {
      ok: false;
      status: 423;
      error: string;
      lockedUntilMs: number;
    }
  | { ok: false; status: 422; error: string };

export function loginWithPinMock(input: {
  email: string;
  pin: string;
  failedAttempts: number;
  lockedUntilMs: number | null;
  forceDormant?: boolean;
  nowMs?: number;
}): LoginPinResult {
  const nowMs = input.nowMs ?? Date.now();
  if (input.lockedUntilMs && nowMs < input.lockedUntilMs) {
    const secs = Math.ceil((input.lockedUntilMs - nowMs) / 1000);
    return {
      ok: false,
      status: 423,
      error: `PIN login is temporarily locked. Try again in ${Math.floor(secs / 60)}m ${secs % 60}s or recover via OTP.`,
      lockedUntilMs: input.lockedUntilMs,
    };
  }

  const pinParsed = CustomerPinSchema.safeParse(input.pin);
  if (!pinParsed.success) {
    return {
      ok: false,
      status: 422,
      error: pinParsed.error.issues[0]?.message ?? "Invalid 6-digit PIN.",
    };
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const profile =
    CUSTOMER_MOCK_PERSONAS.find((p) => p.email === normalizedEmail) ??
    CUSTOMER_MOCK_PERSONAS[0]!;

  if (pinParsed.data !== SANDBOX_DEMO_PIN) {
    const nextAttempts = input.failedAttempts + 1;
    if (nextAttempts >= MAX_PIN_ATTEMPTS) {
      return {
        ok: false,
        status: 423,
        error: "5 consecutive failed PIN attempts. Account PIN locked for 15 minutes.",
        lockedUntilMs: nowMs + PIN_LOCKOUT_MS,
      };
    }
    return {
      ok: false,
      status: 401,
      error: `Incorrect PIN. ${MAX_PIN_ATTEMPTS - nextAttempts} attempt(s) remaining before 15-minute lockout.`,
      failedAttempts: nextAttempts,
      attemptsRemaining: MAX_PIN_ATTEMPTS - nextAttempts,
    };
  }

  if (input.forceDormant || profile.isDormant30Days) {
    return {
      ok: false,
      status: 202,
      reason: "dormant30d",
      profile,
    };
  }

  return { ok: true, status: 200, profile };
}

export function verifyOtpMock(code: string): { ok: boolean; error?: string } {
  const parsed = OtpCodeSchema.safeParse(code);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid OTP code." };
  }
  return { ok: true };
}

export function submitCheckoutMock(input: {
  addressId: string;
  courierServiceId: string;
  paymentMethod?: PaymentMethod;
  paymentChannel?: PaymentChannel;
  couponCode?: string | null;
  orderNotes?: string;
  cart: CartItem[];
  savedAddresses: SavedAddress[];
  pinCoords?: { lat: number; lng: number };
}): { ok: true; order: CustomerOrder } | { ok: false; status: 422; errors: string[] } {
  if (input.cart.length === 0) {
    return { ok: false, status: 422, errors: ["Your cart is empty."] };
  }
  const address = input.savedAddresses.find((a) => a.id === input.addressId);
  if (!address) {
    return { ok: false, status: 422, errors: ["Select a delivery address."] };
  }
  const effectiveAddress: SavedAddress = input.pinCoords
    ? {
        ...address,
        latitude: input.pinCoords.lat,
        longitude: input.pinCoords.lng,
      }
    : address;
  const addrValid = AddressSchema.safeParse(effectiveAddress);
  if (!addrValid.success) {
    return {
      ok: false,
      status: 422,
      errors: addrValid.error.issues.map((i) => i.message),
    };
  }

  const resolvedChannel: PaymentChannel =
    input.paymentChannel ??
    (input.paymentMethod ? defaultChannelForPaymentMethod(input.paymentMethod) : "gopay");
  const resolvedMethod: PaymentMethod | null =
    input.paymentMethod ?? derivePaymentMethodFromChannel(resolvedChannel);

  const normalizedSubmit = CheckoutSubmitSchema.safeParse({
    addressId: input.addressId,
    courierServiceId: input.courierServiceId,
    paymentMethod: resolvedMethod ?? undefined,
    paymentChannel: resolvedChannel,
    couponCode: input.couponCode ? input.couponCode : undefined,
  });
  if (!normalizedSubmit.success) {
    return {
      ok: false,
      status: 422,
      errors: normalizedSubmit.error.issues.map((i) => i.message),
    };
  }

  const courierMatch = SEED_COURIERS.flatMap((c) =>
    c.serviceTiers.map((t) => ({ courier: c, tier: t }))
  ).find((entry) => entry.tier.id === input.courierServiceId);
  if (!courierMatch) {
    return { ok: false, status: 422, errors: ["Select a valid Indonesian courier tier."] };
  }

  const pricing = computeCheckoutPricing(
    input.cart,
    courierMatch.tier.baseRateIdr,
    input.couponCode ?? null,
    SEED_PRODUCTS,
    SEED_COUPONS,
    SEED_FEE_CONFIG
  );

  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + ORDER_PAYMENT_HOLD_MS).toISOString();
  const orderItems = input.cart
    .map((ci) => {
      const p = SEED_PRODUCTS.find((x) => x.id === ci.productId);
      const v = p?.variants.find((x) => x.id === ci.variantId);
      if (!p || !v) return null;
      return {
        productId: p.id,
        variantId: v.id,
        name: p.name,
        brand: p.brand,
        colorway: v.colorway,
        sizeEu: v.sizeEu,
        qty: ci.qty,
        unitPriceIdr: v.salePriceIdr ?? v.priceIdr,
        compareAtPriceIdr: p.compareAtPriceIdr ?? null,
        itemNote: ci.note.trim(),
        image: p.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const order: CustomerOrder = {
    orderToken: `ord_tkn_${generateNonSequentialId(16)}`,
    lookupCode: generateLookupCode("AUS", 6),
    status: "pending_payment",
    bucket: "ongoing",
    createdAt: nowIso,
    courierName: courierMatch.courier.courierName,
    courierTier: courierMatch.tier.tierName,
    awb: null,
    paymentMethod: resolvedMethod,
    paymentChannel: resolvedChannel,
    paymentLabel: PAYMENT_RAIL_LABELS[resolvedChannel],
    subtotalIdr: pricing.subtotal,
    discountIdr: pricing.discount,
    shippingFeeIdr: pricing.shippingFee,
    serviceChargeIdr: pricing.serviceCharge,
    taxIdr: pricing.tax,
    totalIdr: pricing.total,
    couponCode: pricing.appliedCoupon,
    orderNotes: input.orderNotes?.trim() || null,
    shippingCoordinates: {
      lat: effectiveAddress.latitude,
      lng: effectiveAddress.longitude,
    },
    items: orderItems,
    timeline: [
      {
        label: "Order Placed",
        detail: `30-minute stock hold started · ${address.city}, ${address.province}`,
        at: nowIso,
        done: true,
      },
      {
        label: "Payment Pending",
        detail: `Complete ${PAYMENT_RAIL_LABELS[resolvedChannel]} before expiry`,
        at: expiresIso,
        done: false,
      },
    ],
  };

  return { ok: true, order };
}

export function createVerifiedReviewMock(input: {
  order: CustomerOrder;
  productId: string;
  rating: number;
  comment: string;
  authorName: string;
  city: string;
}): { ok: true; review: VerifiedReview } | { ok: false; status: 403 | 422; error: string } {
  if (input.order.status !== "delivered") {
    return {
      ok: false,
      status: 403,
      error: "Only delivered orders are eligible for verified reviews.",
    };
  }
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return { ok: false, status: 422, error: "Rating must be between 1 and 5 stars." };
  }
  const trimmed = input.comment.trim();
  if (trimmed.length < 5 || trimmed.length > 1000) {
    return { ok: false, status: 422, error: "Review comment must be 5–1,000 characters." };
  }
  const matchedItem = input.order.items.find((i) => i.productId === input.productId) ?? input.order.items[0];
  return {
    ok: true,
    review: {
      id: `rev_${generateNonSequentialId(16)}`,
      productId: matchedItem?.productId ?? input.productId,
      orderToken: input.order.orderToken,
      author: input.authorName,
      city: input.city,
      rating: input.rating,
      dateIso: new Date().toISOString(),
      verified: true,
      sizeBought: `EU ${matchedItem?.sizeEu ?? 42}`,
      comment: trimmed,
    },
  };
}

export function isReturnWindowEligible(
  deliveredAtIso: string | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!deliveredAtIso) return false;
  const deliveredMs = Date.parse(deliveredAtIso);
  if (!Number.isFinite(deliveredMs)) return false;
  return nowMs - deliveredMs <= RETURN_WINDOW_MS;
}

export function createReturnRequestMock(input: {
  order: CustomerOrder;
  requestType: "refund" | "size_exchange";
  requestedSizeEu?: number;
  reason: string;
  nowMs?: number;
}): { ok: true; request: ReturnExchangeRequest } | { ok: false; status: 422; error: string } {
  if (input.order.status !== "delivered") {
    return { ok: false, status: 422, error: "Returns apply only to delivered orders." };
  }
  if (!isReturnWindowEligible(input.order.deliveredAt, input.nowMs)) {
    return {
      ok: false,
      status: 422,
      error: "The 7-day return & size-exchange window from delivery has closed.",
    };
  }
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) {
    return {
      ok: false,
      status: 422,
      error: "Please provide a reason between 10 and 500 characters.",
    };
  }
  if (input.requestType === "size_exchange" && !input.requestedSizeEu) {
    return {
      ok: false,
      status: 422,
      error: "Select your requested replacement EU shoe size.",
    };
  }
  return {
    ok: true,
    request: {
      id: `ret_${generateNonSequentialId(16)}`,
      requestCode: generateLookupCode("RET", 6),
      orderToken: input.order.orderToken,
      orderLookupCode: input.order.lookupCode,
      requestType: input.requestType,
      requestedSizeEu: input.requestedSizeEu,
      reason,
      status: "submitted",
      createdAt: new Date().toISOString(),
    },
  };
}

export function createSupportTicketMock(input: {
  category: string;
  orderLookupCode?: string;
  subject: string;
  message: string;
}): { ok: true; ticket: SupportTicket } | { ok: false; error: string } {
  const subject = input.subject.trim();
  const message = input.message.trim();
  if (subject.length < 5 || subject.length > 120) {
    return { ok: false, error: "Subject must be 5–120 characters." };
  }
  if (message.length < 15 || message.length > 2000) {
    return { ok: false, error: "Message must be 15–2,000 characters." };
  }
  return {
    ok: true,
    ticket: {
      id: `tkt_${generateNonSequentialId(16)}`,
      lookupCode: generateLookupCode("TKT", 6),
      category: input.category,
      orderLookupCode: input.orderLookupCode?.trim() || undefined,
      subject,
      message,
      status: "open",
      createdAt: new Date().toISOString(),
    },
  };
}

export function checkDeletionEligibility(
  orders: CustomerOrder[],
  returnRequests: ReturnExchangeRequest[]
): { eligible: boolean; blockingCodes: string[] } {
  const activeOrders = orders
    .filter((o) => ONGOING_LOCK_STATUSES.has(o.status))
    .map((o) => o.lookupCode);
  const activeReturns = returnRequests.map((r) => r.requestCode);
  const blockingCodes = [...activeOrders, ...activeReturns];
  return { eligible: blockingCodes.length === 0, blockingCodes };
}
