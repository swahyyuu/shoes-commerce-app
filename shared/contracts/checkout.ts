import { z } from "zod";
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
  recipientName: z.string().trim().min(2).max(80),
  recipientPhone: z.string().trim().min(10).max(16),
  province: z.string().trim().min(2).max(60),
  city: z.string().trim().min(2).max(60),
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

export const CourierSchema = z.object({
  id: NonSequentialIdSchema,
  courierCode: z.string().trim().toUpperCase().min(2).max(16),
  courierName: z.string().trim().min(2).max(60),
  isActive: z.boolean().default(true),
  trackingUrlTemplate: z.string().url().optional(),
  serviceTiers: z.array(CourierServiceTierSchema).min(1),
});

export const CouponSchema = z.object({
  id: NonSequentialIdSchema,
  code: z.string().trim().toUpperCase().min(3).max(32),
  termsSummary: z.string().min(5).max(240),
  discountType: DiscountTypeSchema,
  discountValue: z.number().int().positive(),
  maxDiscountIdr: IdrIntSchema.nullable().optional(),
  minOrderIdr: IdrIntSchema.default(0),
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
