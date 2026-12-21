import type { Product } from "@aus/shared/contracts/catalog";
import type { Coupon, FeeConfig } from "@aus/shared/contracts/checkout";
import { formatIdr } from "@aus/shared/utils/format";

export interface CartItem {
  productId: string;
  variantId: string;
  qty: number;
  note: string;
}

export const MAX_CART_ITEM_QTY = 10;

export function clampCartQty(qty: number, stockAvailable: number): number {
  const cap = Math.max(0, Math.min(MAX_CART_ITEM_QTY, stockAvailable));
  if (cap === 0) return 0;
  return Math.max(1, Math.min(cap, Math.floor(qty)));
}

export interface CouponValidationResult {
  valid: boolean;
  coupon: Coupon | null;
  discountIdr: number;
  error: string | null;
}

export function validateCoupon(
  rawCode: string | null | undefined,
  items: CartItem[],
  products: Product[],
  coupons: Coupon[],
  nowIso: string = new Date().toISOString()
): CouponValidationResult {
  const code = (rawCode ?? "").trim().toUpperCase();
  if (!code) {
    return { valid: false, coupon: null, discountIdr: 0, error: null };
  }

  const coupon = coupons.find((c) => c.code.toUpperCase() === code);
  if (!coupon) {
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${code}" was not found.`,
    };
  }
  if (!coupon.isActive) {
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${coupon.code}" is currently inactive.`,
    };
  }
  const nowMs = Date.parse(nowIso);
  if (nowMs < Date.parse(coupon.startsAt) || nowMs > Date.parse(coupon.expiresAt)) {
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${coupon.code}" is outside its valid redemption window.`,
    };
  }
  if (coupon.globalUsedCount >= coupon.globalUsageLimit) {
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${coupon.code}" has reached its usage limit.`,
    };
  }

  let merchandiseSubtotal = 0;
  let eligibleSubtotal = 0;
  for (const item of items) {
    const product = products.find((p) => p.id === item.productId);
    const variant = product?.variants.find((v) => v.id === item.variantId);
    if (!product || !variant) continue;
    const lineTotal = (variant.salePriceIdr ?? variant.priceIdr) * item.qty;
    merchandiseSubtotal += lineTotal;

    const matchesOrigin =
      !coupon.scopeOrigin || product.brandOrigin === coupon.scopeOrigin;
    const matchesGender =
      !coupon.scopeGender || product.gender === coupon.scopeGender;
    const matchesBrand =
      !coupon.scopeBrand ||
      product.brand.toLowerCase() === coupon.scopeBrand.toLowerCase();
    if (matchesOrigin && matchesGender && matchesBrand) {
      eligibleSubtotal += lineTotal;
    }
  }

  if (eligibleSubtotal === 0) {
    const scopeParts = [
      coupon.scopeOrigin ? `${coupon.scopeOrigin} brand` : null,
      coupon.scopeGender ? `${coupon.scopeGender}` : null,
      coupon.scopeBrand ? `${coupon.scopeBrand}` : null,
    ].filter(Boolean);
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${coupon.code}" applies only to ${scopeParts.join(" ")} shoes.`,
    };
  }

  if (eligibleSubtotal < coupon.minOrderIdr) {
    return {
      valid: false,
      coupon: null,
      discountIdr: 0,
      error: `Coupon "${coupon.code}" requires a minimum eligible order of ${formatIdr(coupon.minOrderIdr)}.`,
    };
  }

  const rawDiscount =
    coupon.discountType === "fixed_idr"
      ? coupon.discountValue
      : Math.min(
          Math.round((eligibleSubtotal * coupon.discountValue) / 100),
          coupon.maxDiscountIdr ?? Number.MAX_SAFE_INTEGER
        );

  const discountIdr = Math.max(0, Math.min(rawDiscount, merchandiseSubtotal));
  return { valid: true, coupon, discountIdr, error: null };
}

export interface CheckoutPricing {
  subtotal: number;
  discount: number;
  net: number;
  shippingFee: number;
  serviceCharge: number;
  tax: number;
  total: number;
  appliedCoupon: string | null;
  couponError: string | null;
}

/**
 * Locked 8-step integer IDR checkout formula (PRD FR-09):
 * 1. merchandiseSubtotal = SUM(effective_unit_price * qty)
 * 2. discountAmount = single validated coupon discount (<= subtotal)
 * 3. netMerchandise = subtotal - discount
 * 4. shippingFee = selected courier tier rate (untaxed)
 * 5. serviceCharge = flat Rp or ROUND(net * value / 100)
 * 6. taxableBase = net + (serviceChargeTaxable ? serviceCharge : 0)
 * 7. tax = ROUND(taxableBase * rate / 100) (exclusive) or extracted (inclusive)
 * 8. total = net + shippingFee + serviceCharge + (taxMode === 'exclusive' ? tax : 0)
 */
export function computeCheckoutPricing(
  items: CartItem[],
  shippingFeeIdr: number,
  appliedCouponCode: string | null | undefined,
  products: Product[],
  coupons: Coupon[],
  feeConfig: FeeConfig,
  nowIso?: string
): CheckoutPricing {
  let subtotal = 0;
  for (const item of items) {
    const product = products.find((p) => p.id === item.productId);
    const variant = product?.variants.find((v) => v.id === item.variantId);
    if (!variant) continue;
    subtotal += (variant.salePriceIdr ?? variant.priceIdr) * item.qty;
  }

  const couponCheck = validateCoupon(
    appliedCouponCode,
    items,
    products,
    coupons,
    nowIso
  );
  const discount = couponCheck.valid ? couponCheck.discountIdr : 0;
  const net = subtotal - discount;
  const shippingFee = Math.max(0, Math.round(shippingFeeIdr));

  const serviceCharge = feeConfig.serviceChargeEnabled
    ? feeConfig.serviceChargeType === "flat_idr"
      ? feeConfig.serviceChargeValue
      : Math.round((net * feeConfig.serviceChargeValue) / 100)
    : 0;

  const taxableBase =
    net + (feeConfig.serviceChargeTaxable ? serviceCharge : 0);

  let tax = 0;
  if (feeConfig.taxEnabled && feeConfig.taxRatePercent > 0) {
    if (feeConfig.taxMode === "exclusive") {
      tax = Math.round((taxableBase * feeConfig.taxRatePercent) / 100);
    } else {
      tax = Math.round(
        taxableBase - taxableBase / (1 + feeConfig.taxRatePercent / 100)
      );
    }
  }

  const total =
    net +
    shippingFee +
    serviceCharge +
    (feeConfig.taxMode === "exclusive" ? tax : 0);

  return {
    subtotal,
    discount,
    net,
    shippingFee,
    serviceCharge,
    tax,
    total,
    appliedCoupon: couponCheck.valid ? couponCheck.coupon!.code : null,
    couponError: couponCheck.error,
  };
}
