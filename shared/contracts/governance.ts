import { z } from "zod";
import { NonSequentialIdSchema, PiiAccessScopeSchema } from "./common.js";
import { FeeConfigSchema } from "./checkout.js";
import { TotpCodeSchema } from "./auth.js";

export const TypedConfirmationHeaderSchema = z.object({
  typedConfirmationToken: z.string().min(2).max(120),
});

export const PiiBreakGlassRequestSchema = z
  .object({
    scope: PiiAccessScopeSchema,
    targetCustomerId: NonSequentialIdSchema.optional(),
    reason: z.string().trim().min(15).max(500),
    durationMinutes: z.number().int().min(15).max(240).default(60),
  })
  .refine(
    (data) => data.scope !== "single_customer" || Boolean(data.targetCustomerId),
    { message: "targetCustomerId is required for single_customer scope" }
  );

export const PiiBreakGlassGrantSchema = z.object({
  grantId: NonSequentialIdSchema,
  scope: PiiAccessScopeSchema,
  durationMinutes: z.number().int().min(15).max(240).default(60),
  typedConfirmationToken: z.literal("GRANT-PII-ACCESS"),
  totpCode: TotpCodeSchema,
});

export const FeeConfigUpdateSchema = FeeConfigSchema.extend({
  changeReason: z.string().trim().min(5).max(300),
  typedConfirmationToken: z.literal("CONFIRM-FEES"),
});
