import { z } from "zod";

export const NonSequentialIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,36}$/, "Expected non-sequential CSPRNG identifier");

export const PublicProductIdPairSchema = z.object({
  idA: z.string().regex(/^\d{18,20}$/),
  idB: z.string().regex(/^\d{18,20}$/),
});

export const IdrIntSchema = z.number().int().nonnegative();
export const GenderSchema = z.enum(["men", "women", "unisex", "kids"]);
export const BrandOriginSchema = z.enum(["local", "imported"]);
export const OtpChannelSchema = z.enum(["email", "sms", "whatsapp"]);
export const PaymentChannelSchema = z.enum([
  "gopay",
  "ovo",
  "dana",
  "va_bca",
  "va_bni",
  "va_bri",
  "va_mandiri",
  "va_permata",
  "qris",
  "alfamart",
  "indomaret",
]);
export const StaffRoleSchema = /* @__PURE__ */ z.enum([
  "ordinary_admin",
  "admin_manager",
  "developer",
]);
export const ThemePreferenceSchema = z.enum(["light", "dark", "system"]);
export const OrderStatusSchema = z.enum([
  "pending_payment",
  "paid",
  "packing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
]);
export const DiscountTypeSchema = z.enum(["percentage", "fixed_idr"]);
export const PiiAccessScopeSchema = /* @__PURE__ */ z.enum(["single_customer", "full_directory"]);

export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["paid", "cancelled"],
  paid: ["packing", "cancelled"],
  packing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: ["refunded"],
  refunded: [],
};

export const MarkNotificationReadSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("single"),
    notificationId: z.string().min(4).max(64),
  }),
  z.object({
    mode: z.literal("all"),
  }),
]);

export type Gender = z.infer<typeof GenderSchema>;
export type BrandOrigin = z.infer<typeof BrandOriginSchema>;
export type OtpChannel = z.infer<typeof OtpChannelSchema>;
export type PaymentChannel = z.infer<typeof PaymentChannelSchema>;
export type StaffRole = z.infer<typeof StaffRoleSchema>;
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type DiscountType = z.infer<typeof DiscountTypeSchema>;
export type PiiAccessScope = z.infer<typeof PiiAccessScopeSchema>;
