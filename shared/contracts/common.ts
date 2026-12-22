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
export const ActivityCategorySchema = z.enum([
  "running",
  "hiking_trail",
  "casual_lifestyle",
  "court_tennis",
  "basketball_hightop",
  "skate_street",
  "boots",
  "slipon_clogs_sandals",
]);
export const ACTIVITY_CATEGORIES = [
  { value: "running", label: "Running" },
  { value: "hiking_trail", label: "Hiking & Trail" },
  { value: "casual_lifestyle", label: "Casual & Lifestyle" },
  { value: "court_tennis", label: "Court & Tennis" },
  { value: "basketball_hightop", label: "Basketball & High-Top" },
  { value: "skate_street", label: "Skate & Street" },
  { value: "boots", label: "Boots" },
  { value: "slipon_clogs_sandals", label: "Slip-On, Clogs & Sandals" },
] as const;
export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  running: "Running",
  hiking_trail: "Hiking & Trail",
  casual_lifestyle: "Casual & Lifestyle",
  court_tennis: "Court & Tennis",
  basketball_hightop: "Basketball & High-Top",
  skate_street: "Skate & Street",
  boots: "Boots",
  slipon_clogs_sandals: "Slip-On, Clogs & Sandals",
};
export const ReviewTopicSchema = z.enum([
  "comfort",
  "sizing_fit",
  "quality",
  "design",
  "delivery",
]);
export const REVIEW_TOPICS = [
  { value: "comfort", label: "Comfort" },
  { value: "sizing_fit", label: "Sizing & Fit" },
  { value: "quality", label: "Quality" },
  { value: "design", label: "Design" },
  { value: "delivery", label: "Delivery" },
] as const;
export const REVIEW_TOPIC_LABELS: Record<ReviewTopic, string> = {
  comfort: "Comfort",
  sizing_fit: "Sizing & Fit",
  quality: "Quality",
  design: "Design",
  delivery: "Delivery",
};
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
export type ActivityCategory = z.infer<typeof ActivityCategorySchema>;
export type ReviewTopic = z.infer<typeof ReviewTopicSchema>;
export type BrandOrigin = z.infer<typeof BrandOriginSchema>;
export type OtpChannel = z.infer<typeof OtpChannelSchema>;
export type PaymentChannel = z.infer<typeof PaymentChannelSchema>;
export type StaffRole = z.infer<typeof StaffRoleSchema>;
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type DiscountType = z.infer<typeof DiscountTypeSchema>;
export type PiiAccessScope = z.infer<typeof PiiAccessScopeSchema>;
