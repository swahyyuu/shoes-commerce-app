import { z } from "zod";

export const PaymentProviderTypeSchema = z.enum(["api", "manual"]);
export type PaymentProviderType = z.infer<typeof PaymentProviderTypeSchema>;

export const PaymentGatewayStatusSchema = z.enum(["active", "inactive"]);
export type PaymentGatewayStatus = z.infer<typeof PaymentGatewayStatusSchema>;

export const PaymentChannelGroupCodeSchema = z.enum([
  "bank_transfer",
  "qris",
  "ewallet",
  "card",
  "paylater",
  "retail",
  "manual_bank",
]);
export type PaymentChannelGroupCode = z.infer<typeof PaymentChannelGroupCodeSchema>;

export const PaymentGatewayCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{2,40}$/, "Use 2-40 lowercase letters, digits, or underscores");

export const TripleConfirmPayloadSchema = z.object({
  confirmAcknowledge: z.literal(true, {
    errorMap: () => ({ message: "You must acknowledge the impact review before proceeding." }),
  }),
  typedPhrase: z.string().trim().min(3).max(80),
  auditReason: z.string().trim().min(5, "Audit reason must be at least 5 characters.").max(300),
});
export type TripleConfirmPayload = z.infer<typeof TripleConfirmPayloadSchema>;

export function buildPaymentConfirmPhrase(
  action: "DEACTIVATE" | "DELETE",
  code: string
): string {
  return `${action} ${code.trim().toUpperCase()}`;
}

export function maskAccountNumber(raw: string): string {
  const digits = raw.replace(/\s+/g, "");
  if (digits.length <= 4) return "••••";
  return `••••${digits.slice(-4)}`;
}

export interface PaymentChannelMappingDto {
  gatewayId: string;
  channelId: string;
  channelCode: string;
  groupCode: PaymentChannelGroupCode;
  groupLabel: string;
  label: string;
  description: string | null;
  channelIsActive: boolean;
  channelDeletedAt: string | null;
  providerChannelCode: string | null;
  feePercent: number;
  feeFlatIdr: number;
  isEnabled: boolean;
  priorityOverride: number | null;
  minOrderIdr: number;
  maxOrderIdr: number | null;
  sortOrder: number;
}

export interface PaymentManualAccountDto {
  id: string;
  gatewayId: string;
  bankName: string;
  accountHolder: string;
  accountNumberMasked: string;
  slaMinutesMin: number;
  slaMinutesMax: number;
  isActive: boolean;
  deletedAt: string | null;
  updatedAt: string;
}

export const ExternalPaymentProviderSchema = z.enum([
  "midtrans",
  "xendit",
  "doku",
  "direct_gateway",
]);
export type ExternalPaymentProvider = z.infer<typeof ExternalPaymentProviderSchema>;

export const PaymentFeeBearerSchema = z.enum(["merchant", "customer_non_restricted"]);
export type PaymentFeeBearer = z.infer<typeof PaymentFeeBearerSchema>;

export const PaymentApiConfigUpdateSchema = z
  .object({
    apiEnabled: z.boolean().optional(),
    provider: ExternalPaymentProviderSchema.optional(),
    apiKey: z.string().max(512).optional(),
    clearApiKey: z.boolean().optional(),
    clientKey: z.string().max(512).optional(),
    clearClientKey: z.boolean().optional(),
    webhookSecret: z.string().max(512).optional(),
    clearWebhookSecret: z.boolean().optional(),
    expiryMinutes: z.number().int().min(5).max(10080).optional(),
    minOrderIdr: z.number().int().min(0).max(1_000_000_000).optional(),
    maxOrderIdr: z.number().int().min(0).max(5_000_000_000).nullable().optional(),
    timeoutMs: z.number().int().min(500).max(15_000).optional(),
    fallbackEnabled: z.boolean().optional(),
    feeModel: z.enum(["fixed", "percent", "hybrid"]).optional(),
    defaultFeePercent: z.number().min(0).max(100).optional(),
    defaultFeeFlatIdr: z.number().int().min(0).max(10_000_000).optional(),
    channelCodes: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    description: z.string().trim().max(240).optional(),
  })
  .strict();
export type PaymentApiConfigUpdate = z.infer<typeof PaymentApiConfigUpdateSchema>;

export const PaymentSettlementRuleUpdateSchema = z
  .object({
    baseCurrency: z.literal("IDR").optional(),
    settlementCycleDays: z.number().int().min(1).max(7),
    settlementLabel: z.string().trim().min(2).max(60),
    cutoffHourWib: z.number().int().min(0).max(23),
    feeBearer: PaymentFeeBearerSchema.default("merchant"),
  })
  .strict();
export type PaymentSettlementRuleUpdate = z.infer<typeof PaymentSettlementRuleUpdateSchema>;

export interface PaymentSettlementEstimateDto {
  paidOrderCount: number;
  grossPaidIdr: number;
  estimatedFeeIdr: number;
  estimatedNetPayoutIdr: number;
}

export interface PaymentTestResultDto {
  ok: boolean;
  status:
    | "ok"
    | "disabled"
    | "manual_only"
    | "not_configured"
    | "missing_credentials"
    | "upstream_error"
    | "timeout";
  latencyMs: number;
  message: string;
}

export const PCI_RAW_CARD_FIELD_NAMES = new Set([
  "cardnumber",
  "card_number",
  "pan",
  "cvv",
  "cvc",
  "cardcvv",
  "card_cvv",
  "cardcvc",
  "card_cvc",
  "securitycode",
  "security_code",
  "cardexpiry",
  "card_expiry",
  "expirymonth",
  "expiry_month",
  "expiryyear",
  "expiry_year",
]);

export interface PaymentGatewayDto {
  id: string;
  code: string;
  displayName: string;
  providerType: PaymentProviderType;
  status: PaymentGatewayStatus;
  apiEnabled: boolean;
  priority: number;
  providerHost: string | null;
  provider?: ExternalPaymentProvider | null;
  description: string;
  webhookPath: string;
  expiryMinutes?: number;
  minOrderIdr?: number;
  maxOrderIdr?: number | null;
  timeoutMs?: number;
  fallbackEnabled?: boolean;
  feeModel?: "fixed" | "percent" | "hybrid";
  defaultFeePercent?: number;
  defaultFeeFlatIdr?: number;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  hasClientKey: boolean;
  clientKeyLast4: string | null;
  hasWebhookSecret: boolean;
  webhookSecretLast4: string | null;
  unpublishedChanges: Record<string, unknown> | null;
  lastTestStatus: string | null;
  lastTestLatencyMs: number | null;
  lastTestAt: string | null;
  isActive: boolean;
  deletedAt: string | null;
  approvedByStaffId: string | null;
  approvedAt: string | null;
  updatedAt: string;
  mappings: PaymentChannelMappingDto[];
  manualAccounts: PaymentManualAccountDto[];
}

export interface PaymentChannelDto {
  id: string;
  groupCode: PaymentChannelGroupCode;
  groupLabel: string;
  channelCode: string;
  label: string;
  description: string | null;
  isActive: boolean;
  minOrderIdr: number;
  maxOrderIdr: number | null;
  sortOrder: number;
  deletedAt: string | null;
  updatedAt: string;
  activeGatewayCount: number;
  primaryGatewayCode: string | null;
  primaryGatewayName: string | null;
  primaryFeePercent: number;
  primaryFeeFlatIdr: number;
  checkoutVisible: boolean;
}

export interface PaymentSettlementRuleDto {
  id: string;
  baseCurrency: string;
  settlementCycleDays: number;
  settlementLabel: string;
  cutoffHourWib: number;
  feeBearer: string;
  updatedAt: string;
}

export interface PaymentWebhookEventDto {
  id: string;
  providerCode: string;
  eventDedupKey: string;
  eventType: string;
  orderCode: string | null;
  signatureValid: boolean | null;
  httpStatus: number | null;
  latencyMs: number | null;
  processingStatus: string;
  redactedPayloadJson: Record<string, unknown>;
  retryCount: number;
  receivedAt: string;
}

export interface PaymentOverviewDto {
  kpis: {
    activeGatewaysCount: number;
    activeApiCount: number;
    activeManualCount: number;
    enabledChannelsCount: number;
    enabledChannelGroupsSummary: string;
    successRate30d: number | null;
    totalTransactions30d: number;
    webhookEvents24h: number;
    webhookOkRate24h: number | null;
    webhookStatusLabel: string;
  };
  metadata: {
    primaryGateway: string;
    backupFailover: string;
    baseCurrency: string;
    settlementRule: string;
  };
  gateways: PaymentGatewayDto[];
  channels: PaymentChannelDto[];
  settlementRule: PaymentSettlementRuleDto;
  settlementEstimate?: PaymentSettlementEstimateDto;
}

export interface PaymentImpactPreviewDto {
  kind: "gateway" | "channel" | "account";
  id: string;
  code: string;
  displayName: string;
  activeLinkedChannels: string[];
  pendingPaymentOrdersCount: number;
  wouldViolateMinOneGuard: boolean;
}

export interface StorePaymentChannelDto {
  channelCode: string;
  label: string;
  description: string | null;
  minOrderIdr: number;
  maxOrderIdr: number | null;
  sortOrder: number;
}

export interface StorePaymentGroupDto {
  groupCode: PaymentChannelGroupCode;
  groupLabel: string;
  channels: StorePaymentChannelDto[];
}
