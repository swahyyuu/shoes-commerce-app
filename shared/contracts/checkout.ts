import { z } from "zod";
import { ALPHA_NAME_REGEX } from "../utils/inputGuards.js";
import {
  BrandOriginSchema,
  CART_ITEM_NOTE_MAX_LENGTH,
  DiscountTypeSchema,
  GenderSchema,
  IdrIntSchema,
  NonSequentialIdSchema,
  PaymentChannelSchema,
  PaymentMethodSchema,
  isChannelValidForPaymentMethod,
} from "./common.js";

export const AddressSchema = z.object({
  id: NonSequentialIdSchema.optional(),
  label: z.string().trim().min(1).max(40),
  recipientName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(ALPHA_NAME_REGEX, "Recipient name may only contain letters, spaces, apostrophes, hyphens, and periods"),
  recipientPhone: z
    .string()
    .trim()
    .min(10)
    .max(16)
    .regex(/^\+?\d{10,15}$/, "Phone number must contain digits only"),
  province: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(ALPHA_NAME_REGEX, "Province may only contain letters, spaces, apostrophes, hyphens, and periods"),
  city: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(ALPHA_NAME_REGEX, "City may only contain letters, spaces, apostrophes, hyphens, and periods"),
  district: z.string().trim().min(2).max(60),
  postalCode: z.string().regex(/^\d{5}$/, "Postal code must be 5 digits"),
  streetAddress: z.string().trim().min(5).max(300),
  courierNotes: z.string().trim().max(240).optional(),
  latitude: z.number().min(-11.0).max(6.5),
  longitude: z.number().min(95.0).max(141.5),
  isDefault: z.boolean().default(false),
});

export const CourierServiceTierSchema = z.object({
  id: NonSequentialIdSchema,
  tierName: z.string().min(1).max(40),
  pricingMode: z.enum(["flat_idr", "per_kg_idr"]),
  baseRateIdr: IdrIntSchema,
  etaMinDays: z.number().int().min(1),
  etaMaxDays: z.number().int().min(1),
  isActive: z.boolean().default(true),
});

export const CourierStorefrontStatusSchema = z.enum([
  "pending_approval",
  "live",
  "paused",
]);
export type CourierStorefrontStatus = z.infer<typeof CourierStorefrontStatusSchema>;

export const CourierSchema = z.object({
  id: NonSequentialIdSchema,
  courierCode: z.string().trim().toUpperCase().min(2).max(16),
  courierName: z.string().trim().min(2).max(60),
  isActive: z.boolean().default(true),
  storefrontStatus: CourierStorefrontStatusSchema.optional(),
  deletedAt: z.string().nullable().optional(),
  unpublishedChanges: z.record(z.string(), z.unknown()).nullable().optional(),
  approvedByStaffId: z.string().nullable().optional(),
  approvedAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  trackingUrlTemplate: z.string().url().optional(),
  serviceTiers: z.array(CourierServiceTierSchema).min(1),
});

export const COUPON_CUSTOMER_NOTE_MAX_LENGTH = 500;

export const CouponSchema = z.object({
  id: NonSequentialIdSchema,
  code: z.string().trim().toUpperCase().min(3).max(32),
  termsSummary: z.string().min(5).max(240),
  discountType: DiscountTypeSchema,
  discountValue: z.number().int().positive(),
  maxDiscountIdr: IdrIntSchema.nullable().optional(),
  minOrderIdr: IdrIntSchema.default(0),
  minBuyIdr: IdrIntSchema.optional(),
  minQty: z.number().int().min(1).nullable().optional(),
  applicableProductIds: z.array(z.string().min(1).max(64)).max(200).optional(),
  applicableCategories: z.array(z.string().min(1).max(60)).max(50).optional(),
  firstOrderOnly: z.boolean().optional(),
  maxUsesPerCustomer: z.number().int().min(1).nullable().optional(),
  usageLimit: z.number().int().min(1).optional(),
  customerNote: z.string().trim().max(COUPON_CUSTOMER_NOTE_MAX_LENGTH).nullable().optional(),
  termsSummaryList: z.array(z.string()).optional(),
  scopeOrigin: BrandOriginSchema.nullable().optional(),
  scopeGender: GenderSchema.nullable().optional(),
  scopeBrand: z.string().nullable().optional(),
  perUserLimit: z.number().int().min(1).default(1),
  globalUsageLimit: z.number().int().min(1),
  globalUsedCount: z.number().int().nonnegative().default(0),
  startsAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  isActive: z.boolean().default(true),
});

export interface CouponTermsSummaryInput {
  minBuyIdr?: number | null;
  minOrderIdr?: number | null;
  minQty?: number | null;
  applicableProductIds?: string[] | null;
  applicableCategories?: string[] | null;
  firstOrderOnly?: boolean | null;
  maxUsesPerCustomer?: number | null;
  perUserLimit?: number | null;
  scopeOrigin?: string | null;
  scopeGender?: string | null;
  scopeBrand?: string | null;
}

/** Build concise, customer-friendly checklist condition labels for a coupon. */
export function buildCouponTermsSummaryList(input: CouponTermsSummaryInput): string[] {
  const out: string[] = [];
  const minBuy = Math.max(Number(input.minBuyIdr ?? 0), Number(input.minOrderIdr ?? 0));
  if (minBuy > 0) {
    out.push(`Min. purchase Rp ${Math.round(minBuy).toLocaleString("id-ID")}`);
  }
  if (typeof input.minQty === "number" && input.minQty >= 1) {
    out.push(`Min. ${input.minQty} item${input.minQty === 1 ? "" : "s"}`);
  }
  const prodCount = Array.isArray(input.applicableProductIds) ? input.applicableProductIds.length : 0;
  if (prodCount > 0) {
    out.push(`${prodCount} selected product${prodCount === 1 ? "" : "s"}`);
  }
  const cats = Array.isArray(input.applicableCategories)
    ? input.applicableCategories.filter((c) => c.trim().length > 0)
    : [];
  if (cats.length > 0) {
    out.push(`Categories: ${cats.map((c) => c.replace(/_/g, " ")).join(", ")}`);
  }
  if (input.firstOrderOnly) {
    out.push("First-time buyers only");
  }
  const perCust = input.maxUsesPerCustomer ?? input.perUserLimit ?? null;
  if (typeof perCust === "number" && perCust >= 1) {
    out.push(`Max ${perCust}× per customer`);
  }
  if (input.scopeOrigin) {
    out.push(input.scopeOrigin === "local" ? "Local brands" : "Imported brands");
  }
  if (input.scopeGender) {
    out.push(input.scopeGender);
  }
  if (input.scopeBrand) {
    out.push(input.scopeBrand);
  }
  out.push("Not valid with Flash Sale items");
  return out;
}

export const FeeConfigSchema = z.object({
  taxEnabled: z.boolean(),
  taxRatePercent: z.number().min(0).max(50),
  taxMode: z.enum(["exclusive", "inclusive"]),
  serviceChargeEnabled: z.boolean(),
  serviceChargeType: z.enum(["flat_idr", "percentage"]),
  serviceChargeValue: IdrIntSchema,
  serviceChargeLabel: z.string().trim().min(2).max(60),
  serviceChargeTaxable: z.boolean(),
});

export const CheckoutSubmitSchema = z
  .object({
    addressId: NonSequentialIdSchema,
    courierServiceId: NonSequentialIdSchema,
    paymentMethod: PaymentMethodSchema.optional(),
    paymentChannel: PaymentChannelSchema.optional(),
    couponCode: z.string().trim().toUpperCase().min(3).max(32).optional(),
    itemNotes: z
      .record(NonSequentialIdSchema, z.string().max(CART_ITEM_NOTE_MAX_LENGTH))
      .optional(),
    orderNotes: z.string().trim().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.paymentMethod && !val.paymentChannel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentMethod"],
        message: "Select a payment method",
      });
    }
    if (
      val.paymentMethod &&
      val.paymentChannel &&
      !isChannelValidForPaymentMethod(val.paymentMethod, val.paymentChannel)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentChannel"],
        message: "Payment channel does not match the selected payment method",
      });
    }
  });

export type Courier = z.infer<typeof CourierSchema>;
export type Coupon = z.infer<typeof CouponSchema>;
export type FeeConfig = z.infer<typeof FeeConfigSchema>;
export type CheckoutSubmit = z.infer<typeof CheckoutSubmitSchema>;
