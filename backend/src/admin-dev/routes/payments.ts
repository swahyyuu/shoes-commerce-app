import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  buildPaymentConfirmPhrase,
  maskAccountNumber,
  PaymentApiConfigUpdateSchema,
  PaymentGatewayCodeSchema,
  PaymentProviderTypeSchema,
  PaymentSettlementRuleUpdateSchema,
  TripleConfirmPayloadSchema,
  type ExternalPaymentProvider,
  type PaymentChannelDto,
  type PaymentChannelGroupCode,
  type PaymentChannelMappingDto,
  type PaymentGatewayDto,
  type PaymentImpactPreviewDto,
  type PaymentManualAccountDto,
  type PaymentOverviewDto,
  type PaymentSettlementEstimateDto,
  type PaymentSettlementRuleDto,
  type PaymentWebhookEventDto,
} from "@aus/shared/contracts/payments";
import { strictNumberSchema } from "@aus/shared/utils/inputGuards";
import {
  AppError,
  applyVerifiedPaymentState,
  assertNoRawCardData,
  decryptPii,
  encryptPii,
  extractLast4,
  generateNonSequentialId,
  getAllowedPaymentOrigin,
  parseOrThrow,
  redactWebhookPayload,
  summarizeIp,
  testPaymentApiConnection,
  verifyDokuSignature,
  verifyMidtransSignature,
  verifyXenditCallbackToken,
  type AppEnv,
  type CanonicalPaymentEventOutcome,
  type PaymentFetchFn,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import type { StaffAuthRealm } from "../auth-realm.js";

export interface OpsPaymentsDeps {
  env: AppEnv;
  pool: Pool;
  realm: StaffAuthRealm;
  paymentFetchFn?: PaymentFetchFn;
}

const SECRET_KEYS = new Set(["apiKey", "clientKey", "webhookSecret", "api_key", "client_key", "webhook_secret"]);

const CreateGatewaySchema = z.object({
  code: PaymentGatewayCodeSchema,
  displayName: z.string().trim().min(2).max(80),
  providerType: PaymentProviderTypeSchema.default("api"),
  priority: strictNumberSchema("Priority", { int: true, min: 1, max: 999 }),
  providerHost: z
    .string()
    .trim()
    .url("Provider host must be a valid HTTPS URL")
    .refine((v) => v.startsWith("https://"), "Provider host must use https://")
    .nullable()
    .optional(),
  description: z.string().trim().max(240).optional(),
});

const MappingPatchSchema = z.object({
  channelId: z.string().min(2).max(64),
  providerChannelCode: z.string().trim().max(64).nullable().optional(),
  feePercent: strictNumberSchema("Fee percent", { min: 0, max: 100 }).optional(),
  feeFlatIdr: strictNumberSchema("Flat fee (IDR)", { int: true, min: 0, max: 10_000_000 }).optional(),
  priorityOverride: strictNumberSchema("Priority override", { int: true, min: 1, max: 999 })
    .nullable()
    .optional(),
  isEnabled: z.boolean().optional(),
});

const UpdateGatewaySchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  priority: strictNumberSchema("Priority", { int: true, min: 1, max: 999 }).optional(),
  providerHost: z
    .string()
    .trim()
    .url("Provider host must be a valid HTTPS URL")
    .refine((v) => v.startsWith("https://"), "Provider host must use https://")
    .nullable()
    .optional(),
  description: z.string().trim().max(240).optional(),
  mappings: z.array(MappingPatchSchema).max(50).optional(),
  apiKey: z.string().optional(),
  clientKey: z.string().optional(),
  webhookSecret: z.string().optional(),
});

const ManualAccountCreateSchema = z.object({
  bankName: z.string().trim().min(2).max(80),
  accountHolder: z.string().trim().min(2).max(120),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9\-\s]{6,30}$/, "Account number must contain digits, spaces, or hyphens (6-30 chars)"),
  slaMinutesMin: strictNumberSchema("SLA min minutes", { int: true, min: 0, max: 1440 }).default(10),
  slaMinutesMax: strictNumberSchema("SLA max minutes", { int: true, min: 0, max: 1440 }).default(20),
});

const ManualAccountPatchSchema = z.object({
  bankName: z.string().trim().min(2).max(80).optional(),
  accountHolder: z.string().trim().min(2).max(120).optional(),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9\-\s]{6,30}$/, "Account number must contain digits, spaces, or hyphens (6-30 chars)")
    .optional(),
  slaMinutesMin: strictNumberSchema("SLA min minutes", { int: true, min: 0, max: 1440 }).optional(),
  slaMinutesMax: strictNumberSchema("SLA max minutes", { int: true, min: 0, max: 1440 }).optional(),
});

const WebhookQuerySchema = z.object({
  provider: z.string().trim().max(40).optional(),
  status: z.string().trim().max(40).optional(),
  signatureValid: z.enum(["true", "false"]).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const ImpactParamsSchema = z.object({
  kind: z.enum(["gateway", "channel", "account"]),
  id: z.string().trim().min(2).max(64),
});

const UpdateChannelSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(240).nullable().optional(),
  minOrderIdr: strictNumberSchema("Min order (IDR)", { int: true, min: 0 }).optional(),
  maxOrderIdr: strictNumberSchema("Max order (IDR)", { int: true, min: 0 }).nullable().optional(),
  sortOrder: strictNumberSchema("Sort order", { int: true, min: 0, max: 9999 }).optional(),
});

interface GatewayRow {
  id: string;
  code: string;
  display_name: string;
  provider_type: "api" | "manual";
  status: "active" | "inactive";
  api_enabled: boolean;
  priority: number;
  provider_host: string | null;
  config_json: Record<string, unknown> | null;
  unpublished_changes_json: Record<string, unknown> | null;
  api_key_enc: string | null;
  api_key_last4: string | null;
  client_key_enc: string | null;
  client_key_last4: string | null;
  webhook_secret_enc: string | null;
  webhook_secret_last4: string | null;
  last_test_status: string | null;
  last_test_latency_ms: number | null;
  last_test_at: Date | null;
  is_active: boolean;
  deleted_at: Date | null;
  approved_by_staff_id: string | null;
  approved_at: Date | null;
  updated_at: Date;
}

interface MappingJoinRow {
  gateway_id: string;
  channel_id: string;
  channel_code: string;
  group_code: PaymentChannelGroupCode;
  group_label: string;
  label: string;
  description: string | null;
  channel_is_active: boolean;
  channel_deleted_at: Date | null;
  provider_channel_code: string | null;
  fee_percent: string;
  fee_flat_idr: number;
  is_enabled: boolean;
  priority_override: number | null;
  min_order_idr: string;
  max_order_idr: string | null;
  sort_order: number;
}

interface ManualAccountRow {
  id: string;
  gateway_id: string;
  bank_name: string;
  account_holder: string;
  account_number: string;
  sla_minutes_min: number;
  sla_minutes_max: number;
  is_active: boolean;
  deleted_at: Date | null;
  updated_at: Date;
}

interface ChannelRow {
  id: string;
  group_code: PaymentChannelGroupCode;
  group_label: string;
  channel_code: string;
  label: string;
  description: string | null;
  is_active: boolean;
  min_order_idr: string;
  max_order_idr: string | null;
  sort_order: number;
  deleted_at: Date | null;
  updated_at: Date;
}

function mapManualAccount(row: ManualAccountRow): PaymentManualAccountDto {
  return {
    id: row.id,
    gatewayId: row.gateway_id,
    bankName: row.bank_name,
    accountHolder: row.account_holder,
    accountNumberMasked: maskAccountNumber(row.account_number),
    slaMinutesMin: row.sla_minutes_min,
    slaMinutesMax: row.sla_minutes_max,
    isActive: row.is_active,
    deletedAt: row.deleted_at ? row.deleted_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapMapping(row: MappingJoinRow): PaymentChannelMappingDto {
  return {
    gatewayId: row.gateway_id,
    channelId: row.channel_id,
    channelCode: row.channel_code,
    groupCode: row.group_code,
    groupLabel: row.group_label,
    label: row.label,
    description: row.description,
    channelIsActive: row.channel_is_active,
    channelDeletedAt: row.channel_deleted_at ? row.channel_deleted_at.toISOString() : null,
    providerChannelCode: row.provider_channel_code,
    feePercent: Number(row.fee_percent),
    feeFlatIdr: row.fee_flat_idr,
    isEnabled: row.is_enabled,
    priorityOverride: row.priority_override,
    minOrderIdr: Number(row.min_order_idr),
    maxOrderIdr: row.max_order_idr !== null ? Number(row.max_order_idr) : null,
    sortOrder: row.sort_order,
  };
}

function resolveGatewayProvider(row: GatewayRow): ExternalPaymentProvider | null {
  if (row.provider_type === "manual") return null;
  const fromCfg = row.config_json?.provider;
  if (fromCfg === "midtrans" || fromCfg === "xendit" || fromCfg === "doku" || fromCfg === "direct_gateway") {
    return fromCfg;
  }
  if (row.code === "midtrans" || row.code === "xendit" || row.code === "doku") {
    return row.code;
  }
  return "direct_gateway";
}

function mapGateway(
  row: GatewayRow,
  mappings: PaymentChannelMappingDto[],
  manualAccounts: PaymentManualAccountDto[]
): PaymentGatewayDto {
  const cfg = row.config_json ?? {};
  const feeModelRaw = cfg.feeModel;
  const feeModel =
    feeModelRaw === "fixed" || feeModelRaw === "percent" || feeModelRaw === "hybrid"
      ? feeModelRaw
      : "hybrid";
  return {
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    providerType: row.provider_type,
    status: row.status,
    apiEnabled: row.api_enabled,
    priority: row.priority,
    providerHost: row.provider_host,
    provider: resolveGatewayProvider(row),
    description: typeof cfg.description === "string" ? cfg.description : "",
    webhookPath:
      typeof cfg.webhookPath === "string"
        ? cfg.webhookPath
        : `/api/webhooks/payments/${row.code}`,
    expiryMinutes: typeof cfg.expiryMinutes === "number" ? cfg.expiryMinutes : 30,
    minOrderIdr: typeof cfg.minOrderIdr === "number" ? cfg.minOrderIdr : 1000,
    maxOrderIdr: typeof cfg.maxOrderIdr === "number" ? cfg.maxOrderIdr : null,
    timeoutMs: typeof cfg.timeoutMs === "number" ? cfg.timeoutMs : 4000,
    fallbackEnabled: cfg.fallbackEnabled !== false,
    feeModel,
    defaultFeePercent: typeof cfg.defaultFeePercent === "number" ? cfg.defaultFeePercent : 0,
    defaultFeeFlatIdr: typeof cfg.defaultFeeFlatIdr === "number" ? cfg.defaultFeeFlatIdr : 0,
    hasApiKey: Boolean(row.api_key_enc),
    apiKeyLast4: row.api_key_last4,
    hasClientKey: Boolean(row.client_key_enc),
    clientKeyLast4: row.client_key_last4,
    hasWebhookSecret: Boolean(row.webhook_secret_enc),
    webhookSecretLast4: row.webhook_secret_last4,
    unpublishedChanges: row.unpublished_changes_json,
    lastTestStatus: row.last_test_status,
    lastTestLatencyMs: row.last_test_latency_ms,
    lastTestAt: row.last_test_at ? row.last_test_at.toISOString() : null,
    isActive: row.is_active,
    deletedAt: row.deleted_at ? row.deleted_at.toISOString() : null,
    approvedByStaffId: row.approved_by_staff_id,
    approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
    mappings,
    manualAccounts,
  };
}

async function computeSettlementEstimate(pool: Pool): Promise<PaymentSettlementEstimateDto> {
  const res = await pool.query<{
    paid_count: string;
    gross_paid: string;
    est_fee: string;
  }>(
    `SELECT
       COUNT(*)::text AS paid_count,
       COALESCE(SUM(o.total_payment_idr), 0)::text AS gross_paid,
       COALESCE(SUM(
         CASE
           WHEN att.id IS NOT NULL THEN
             ROUND((o.total_payment_idr * att.fee_percent_snapshot) / 100.0) + att.fee_flat_idr_snapshot
           ELSE 0
         END
       ), 0)::text AS est_fee
     FROM commerce.orders o
     LEFT JOIN LATERAL (
       SELECT a.id, a.fee_percent_snapshot, a.fee_flat_idr_snapshot
       FROM commerce.order_payment_attempts a
       WHERE a.order_id = o.id
       ORDER BY a.created_at DESC
       LIMIT 1
     ) att ON TRUE
     WHERE o.payment_status = 'paid'
        OR o.status IN ('paid','packing','shipped','delivered')`
  );
  const row = res.rows[0];
  const paidOrderCount = Number(row?.paid_count ?? 0);
  const grossPaidIdr = Number(row?.gross_paid ?? 0);
  const estimatedFeeIdr = Math.max(0, Math.round(Number(row?.est_fee ?? 0)));
  return {
    paidOrderCount,
    grossPaidIdr,
    estimatedFeeIdr,
    estimatedNetPayoutIdr: Math.max(0, grossPaidIdr - estimatedFeeIdr),
  };
}

function assertTripleConfirm(body: unknown, expectedPhrase: string) {
  const parsed = parseOrThrow(TripleConfirmPayloadSchema, body);
  if (parsed.typedPhrase.toUpperCase() !== expectedPhrase.toUpperCase()) {
    throw new AppError(
      422,
      "TYPED_PHRASE_MISMATCH",
      `Typed confirmation phrase mismatch. Expected "${expectedPhrase}".`,
      { expectedPhrase }
    );
  }
  return parsed;
}

function channelCodeToOrderPaymentChannels(channelCode: string): string[] {
  if (channelCode === "visa" || channelCode === "mastercard" || channelCode === "jcb") {
    return ["card"];
  }
  return [channelCode];
}

async function countVisibleCheckoutMethodsLocked(
  client: PoolClient,
  exclude?: { gatewayId?: string; channelId?: string; mapping?: { gatewayId: string; channelId: string } }
): Promise<number> {
  // Lock active gateways & channels inside transaction so concurrent disables cannot drop to 0.
  await client.query("SELECT id FROM commerce.payment_gateways WHERE deleted_at IS NULL FOR UPDATE");
  await client.query("SELECT id FROM commerce.payment_channels WHERE deleted_at IS NULL FOR UPDATE");

  const res = await client.query<{ count: string }>(
    `SELECT COUNT(DISTINCT c.id)::text AS count
     FROM commerce.payment_channels c
     INNER JOIN commerce.gateway_channel_mappings m
       ON m.channel_id = c.id AND m.is_enabled = TRUE
     INNER JOIN commerce.payment_gateways g
       ON g.id = m.gateway_id
      AND g.status = 'active'
      AND g.is_active = TRUE
      AND g.deleted_at IS NULL
     WHERE c.is_active = TRUE
       AND c.deleted_at IS NULL
       AND ($1::text IS NULL OR g.id <> $1)
       AND ($2::text IS NULL OR c.id <> $2)
       AND ($3::text IS NULL OR $4::text IS NULL OR NOT (m.gateway_id = $3 AND m.channel_id = $4))`,
    [
      exclude?.gatewayId ?? null,
      exclude?.channelId ?? null,
      exclude?.mapping?.gatewayId ?? null,
      exclude?.mapping?.channelId ?? null,
    ]
  );
  return Number(res.rows[0]?.count ?? 0);
}

async function assertMinOneCheckoutMethod(
  client: PoolClient,
  exclude?: { gatewayId?: string; channelId?: string; mapping?: { gatewayId: string; channelId: string } }
): Promise<void> {
  const remaining = await countVisibleCheckoutMethodsLocked(client, exclude);
  if (remaining < 1) {
    throw new AppError(
      409,
      "MIN_ONE_ACTIVE_PAYMENT_METHOD",
      "At least 1 active payment method must remain available on Customer Checkout."
    );
  }
}

export async function registerOpsPaymentsRoutes(
  app: FastifyInstance,
  deps: OpsPaymentsDeps
): Promise<void> {
  app.get("/api/ops/payments/overview", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);

    const [gwRes, mapRes, chRes, accRes, settleRes, ordersRes, whRes, settlementEstimate] = await Promise.all([
      deps.pool.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways ORDER BY deleted_at IS NOT NULL ASC, priority ASC"
      ),
      deps.pool.query<MappingJoinRow>(
        `SELECT m.gateway_id, m.channel_id, c.channel_code, c.group_code, c.group_label,
                c.label, c.description, c.is_active AS channel_is_active,
                c.deleted_at AS channel_deleted_at, m.provider_channel_code,
                m.fee_percent::text AS fee_percent, m.fee_flat_idr, m.is_enabled,
                m.priority_override, c.min_order_idr::text AS min_order_idr,
                c.max_order_idr::text AS max_order_idr, c.sort_order
         FROM commerce.gateway_channel_mappings m
         INNER JOIN commerce.payment_channels c ON c.id = m.channel_id
         ORDER BY c.sort_order ASC`
      ),
      deps.pool.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels ORDER BY deleted_at IS NOT NULL ASC, sort_order ASC"
      ),
      deps.pool.query<ManualAccountRow>(
        "SELECT * FROM commerce.payment_manual_accounts ORDER BY deleted_at IS NOT NULL ASC, created_at ASC"
      ),
      deps.pool.query<{
        id: string;
        base_currency: string;
        settlement_cycle_days: number;
        settlement_label: string;
        cutoff_hour_wib: number;
        fee_bearer: string;
        updated_at: Date;
      }>("SELECT * FROM commerce.payment_settlement_rules WHERE id = 'psr_default_idr' LIMIT 1"),
      deps.pool.query<{ total: string; succeeded: string }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE status IN ('paid','packing','shipped','delivered','refunded'))::text AS succeeded
         FROM commerce.orders
         WHERE created_at >= NOW() - INTERVAL '30 days'`
      ),
      deps.pool.query<{ total: string; ok_count: string }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE http_status >= 200 AND http_status < 300)::text AS ok_count
         FROM commerce.payment_webhook_events
         WHERE received_at >= NOW() - INTERVAL '24 hours'`
      ),
      computeSettlementEstimate(deps.pool),
    ]);

    const mapsByGw = new Map<string, PaymentChannelMappingDto[]>();
    const activeGwMapByChannel = new Map<string, Array<{ gw: GatewayRow; m: MappingJoinRow }>>();
    const gwById = new Map<string, GatewayRow>();
    for (const g of gwRes.rows) gwById.set(g.id, g);

    for (const mRow of mapRes.rows) {
      const dto = mapMapping(mRow);
      const list = mapsByGw.get(mRow.gateway_id) ?? [];
      list.push(dto);
      mapsByGw.set(mRow.gateway_id, list);

      const gw = gwById.get(mRow.gateway_id);
      if (gw && gw.status === "active" && gw.is_active && !gw.deleted_at && mRow.is_enabled) {
        const chList = activeGwMapByChannel.get(mRow.channel_id) ?? [];
        chList.push({ gw, m: mRow });
        activeGwMapByChannel.set(mRow.channel_id, chList);
      }
    }

    const accByGw = new Map<string, PaymentManualAccountDto[]>();
    for (const aRow of accRes.rows) {
      const list = accByGw.get(aRow.gateway_id) ?? [];
      list.push(mapManualAccount(aRow));
      accByGw.set(aRow.gateway_id, list);
    }

    const gateways = gwRes.rows.map((g) =>
      mapGateway(g, mapsByGw.get(g.id) ?? [], accByGw.get(g.id) ?? [])
    );

    const channels: PaymentChannelDto[] = chRes.rows.map((c) => {
      const linked = (activeGwMapByChannel.get(c.id) ?? []).sort(
        (a, b) =>
          (a.m.priority_override ?? a.gw.priority) -
          (b.m.priority_override ?? b.gw.priority)
      );
      const primary = linked[0];
      return {
        id: c.id,
        groupCode: c.group_code,
        groupLabel: c.group_label,
        channelCode: c.channel_code,
        label: c.label,
        description: c.description,
        isActive: c.is_active,
        minOrderIdr: Number(c.min_order_idr),
        maxOrderIdr: c.max_order_idr !== null ? Number(c.max_order_idr) : null,
        sortOrder: c.sort_order,
        deletedAt: c.deleted_at ? c.deleted_at.toISOString() : null,
        updatedAt: c.updated_at.toISOString(),
        activeGatewayCount: linked.length,
        primaryGatewayCode: primary?.gw.code ?? null,
        primaryGatewayName: primary?.gw.display_name ?? null,
        primaryFeePercent: primary ? Number(primary.m.fee_percent) : 0,
        primaryFeeFlatIdr: primary?.m.fee_flat_idr ?? 0,
        checkoutVisible: c.is_active && !c.deleted_at && linked.length > 0,
      };
    });

    const activeGateways = gateways.filter((g) => g.status === "active" && g.isActive && !g.deletedAt);
    const activeApiCount = activeGateways.filter((g) => g.providerType === "api").length;
    const activeManualCount = activeGateways.filter((g) => g.providerType === "manual").length;
    const visibleChannels = channels.filter((c) => c.checkoutVisible);

    const groupShortLabels: Record<PaymentChannelGroupCode, string> = {
      bank_transfer: "VA",
      qris: "QRIS",
      ewallet: "E-Wallet",
      card: "Cards",
      paylater: "PayLater",
      retail: "Retail",
      manual_bank: "Manual",
    };
    const activeGroupNames = Array.from(
      new Set(visibleChannels.map((c) => groupShortLabels[c.groupCode]))
    );

    const totalTx = Number(ordersRes.rows[0]?.total ?? 0);
    const succeededTx = Number(ordersRes.rows[0]?.succeeded ?? 0);
    const successRate30d =
      totalTx > 0 ? Math.round((succeededTx / totalTx) * 1000) / 10 : null;

    const whTotal = Number(whRes.rows[0]?.total ?? 0);
    const whOk = Number(whRes.rows[0]?.ok_count ?? 0);
    const whOkRate = whTotal > 0 ? Math.round((whOk / whTotal) * 1000) / 10 : null;

    const primaryGw = activeGateways[0];
    const backupGw = activeGateways.find((g) => g.id !== primaryGw?.id && g.providerType === "api");

    const settleRow = settleRes.rows[0];
    const settlementRule: PaymentSettlementRuleDto = settleRow
      ? {
          id: settleRow.id,
          baseCurrency: settleRow.base_currency,
          settlementCycleDays: settleRow.settlement_cycle_days,
          settlementLabel: settleRow.settlement_label,
          cutoffHourWib: settleRow.cutoff_hour_wib,
          feeBearer: settleRow.fee_bearer,
          updatedAt: settleRow.updated_at.toISOString(),
        }
      : {
          id: "psr_default_idr",
          baseCurrency: "IDR",
          settlementCycleDays: 1,
          settlementLabel: "T+1 Daily Auto-Disbursal",
          cutoffHourWib: 23,
          feeBearer: "merchant",
          updatedAt: new Date().toISOString(),
        };

    const payload: PaymentOverviewDto = {
      kpis: {
        activeGatewaysCount: activeGateways.length,
        activeApiCount,
        activeManualCount,
        enabledChannelsCount: visibleChannels.length,
        enabledChannelGroupsSummary:
          activeGroupNames.length > 0 ? activeGroupNames.join(", ") : "None active",
        successRate30d,
        totalTransactions30d: totalTx,
        webhookEvents24h: whTotal,
        webhookOkRate24h: whOkRate,
        webhookStatusLabel: whTotal > 0 ? `${whOkRate}% OK` : "No Events Yet",
      },
      metadata: {
        primaryGateway: primaryGw ? `${primaryGw.displayName} (Primary)` : "None",
        backupFailover: backupGw ? `${backupGw.displayName} (Failover)` : "None configured",
        baseCurrency: `${settlementRule.baseCurrency} (Rp)`,
        settlementRule: settlementRule.settlementLabel,
      },
      gateways,
      channels,
      settlementRule,
      settlementEstimate,
    };

    return payload;
  });

  app.get("/api/ops/payments/webhooks", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(WebhookQuerySchema, req.query ?? {});

    const conds: string[] = [];
    const params: unknown[] = [];
    if (query.provider) {
      params.push(query.provider);
      conds.push(`provider_code = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      conds.push(`processing_status = $${params.length}`);
    }
    if (query.signatureValid === "true" || query.signatureValid === "false") {
      params.push(query.signatureValid === "true");
      conds.push(`signature_valid = $${params.length}`);
    }
    if (query.dateFrom) {
      params.push(query.dateFrom);
      conds.push(`(received_at AT TIME ZONE 'Asia/Jakarta')::date >= $${params.length}::date`);
    }
    if (query.dateTo) {
      params.push(query.dateTo);
      conds.push(`(received_at AT TIME ZONE 'Asia/Jakarta')::date <= $${params.length}::date`);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";

    const countRes = await deps.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM commerce.payment_webhook_events ${where}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const listParams = [...params, query.limit, query.offset];
    const res = await deps.pool.query<{
      id: string;
      provider_code: string;
      event_dedup_key: string;
      event_type: string;
      order_code: string | null;
      signature_valid: boolean | null;
      http_status: number | null;
      latency_ms: number | null;
      processing_status: string;
      redacted_payload_json: Record<string, unknown>;
      retry_count: number;
      received_at: Date;
    }>(
      `SELECT * FROM commerce.payment_webhook_events
       ${where}
       ORDER BY received_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const events: PaymentWebhookEventDto[] = res.rows.map((r) => ({
      id: r.id,
      providerCode: r.provider_code,
      eventDedupKey: r.event_dedup_key,
      eventType: r.event_type,
      orderCode: r.order_code,
      signatureValid: r.signature_valid,
      httpStatus: r.http_status,
      latencyMs: r.latency_ms,
      processingStatus: r.processing_status,
      redactedPayloadJson: r.redacted_payload_json ?? {},
      retryCount: r.retry_count,
      receivedAt: r.received_at.toISOString(),
    }));

    return { events, total };
  });

  app.post("/api/ops/payments/webhooks/:id/reprocess", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const evRes = await client.query<{
        id: string;
        provider_code: string;
        event_type: string;
        order_code: string | null;
        signature_valid: boolean | null;
        processing_status: string;
        redacted_payload_json: Record<string, unknown>;
        retry_count: number;
      }>("SELECT * FROM commerce.payment_webhook_events WHERE id = $1 FOR UPDATE", [id]);
      const ev = evRes.rows[0];
      if (!ev) {
        throw new AppError(404, "WEBHOOK_EVENT_NOT_FOUND", "Webhook event not found");
      }
      if (ev.signature_valid !== true) {
        throw new AppError(
          422,
          "UNVERIFIED_WEBHOOK_CANNOT_REPROCESS",
          "Only signature-verified webhook events can be safely reprocessed."
        );
      }

      const payload = ev.redacted_payload_json ?? {};
      const parsedOutcome = normalizeWebhookOutcome(ev.provider_code, payload, ev.event_type);
      const stateRes = await applyVerifiedPaymentState(client, {
        providerCode: ev.provider_code,
        orderCode: ev.order_code ?? parsedOutcome.orderCode,
        providerTxId: parsedOutcome.providerTxId,
        outcome: parsedOutcome.outcome,
        reportedAmountIdr: parsedOutcome.reportedAmountIdr,
        actorId: staff.id,
        actorRole: "developer",
        ipSummary: summarizeIp(req.ip),
      });

      const nextRetry = ev.retry_count + 1;
      await client.query(
        `UPDATE commerce.payment_webhook_events
         SET processing_status = $2, retry_count = $3
         WHERE id = $1`,
        [id, stateRes.processingStatus, nextRetry]
      );

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_WEBHOOK_REPROCESSED",
        targetType: "payment_webhook_event",
        targetId: id,
        beforeJson: { processingStatus: ev.processing_status, retryCount: ev.retry_count },
        afterJson: {
          providerCode: ev.provider_code,
          orderCode: ev.order_code,
          processingStatus: stateRes.processingStatus,
          retryCount: nextRetry,
        },
        ipSummary: summarizeIp(req.ip),
      });

      await client.query("COMMIT");
      return {
        ok: true,
        id,
        processingStatus: stateRes.processingStatus,
        orderUpdated: stateRes.orderUpdated,
        retryCount: nextRetry,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.get("/api/ops/payments/settlement-rules", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const [settleRes, estimate] = await Promise.all([
      deps.pool.query<{
        id: string;
        base_currency: string;
        settlement_cycle_days: number;
        settlement_label: string;
        cutoff_hour_wib: number;
        fee_bearer: string;
        updated_at: Date;
      }>("SELECT * FROM commerce.payment_settlement_rules WHERE id = 'psr_default_idr' LIMIT 1"),
      computeSettlementEstimate(deps.pool),
    ]);
    const row = settleRes.rows[0];
    const settlementRule: PaymentSettlementRuleDto = row
      ? {
          id: row.id,
          baseCurrency: row.base_currency,
          settlementCycleDays: row.settlement_cycle_days,
          settlementLabel: row.settlement_label,
          cutoffHourWib: row.cutoff_hour_wib,
          feeBearer: row.fee_bearer,
          updatedAt: row.updated_at.toISOString(),
        }
      : {
          id: "psr_default_idr",
          baseCurrency: "IDR",
          settlementCycleDays: 1,
          settlementLabel: "T+1 Daily Auto-Disbursal",
          cutoffHourWib: 23,
          feeBearer: "merchant",
          updatedAt: new Date().toISOString(),
        };
    return { settlementRule, estimate };
  });

  app.put("/api/ops/payments/settlement-rules", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const body = parseOrThrow(PaymentSettlementRuleUpdateSchema, req.body);

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<{
        id: string;
        base_currency: string;
        settlement_cycle_days: number;
        settlement_label: string;
        cutoff_hour_wib: number;
        fee_bearer: string;
        updated_at: Date;
      }>(
        `INSERT INTO commerce.payment_settlement_rules (
           id, base_currency, settlement_cycle_days, settlement_label,
           cutoff_hour_wib, fee_bearer, updated_by_staff_id, updated_at
         ) VALUES ('psr_default_idr','IDR',$1,$2,$3,$4,$5,NOW())
         ON CONFLICT (id) DO UPDATE SET
           base_currency = 'IDR',
           settlement_cycle_days = EXCLUDED.settlement_cycle_days,
           settlement_label = EXCLUDED.settlement_label,
           cutoff_hour_wib = EXCLUDED.cutoff_hour_wib,
           fee_bearer = EXCLUDED.fee_bearer,
           updated_by_staff_id = EXCLUDED.updated_by_staff_id,
           updated_at = NOW()
         RETURNING *`,
        [
          body.settlementCycleDays,
          body.settlementLabel,
          body.cutoffHourWib,
          body.feeBearer,
          staff.id,
        ]
      );
      const saved = res.rows[0]!;
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_SETTLEMENT_RULES_UPDATED",
        targetType: "payment_settlement_rules",
        targetId: saved.id,
        afterJson: {
          baseCurrency: "IDR",
          settlementCycleDays: saved.settlement_cycle_days,
          settlementLabel: saved.settlement_label,
          cutoffHourWib: saved.cutoff_hour_wib,
          feeBearer: saved.fee_bearer,
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      const estimate = await computeSettlementEstimate(deps.pool);
      return {
        settlementRule: {
          id: saved.id,
          baseCurrency: saved.base_currency,
          settlementCycleDays: saved.settlement_cycle_days,
          settlementLabel: saved.settlement_label,
          cutoffHourWib: saved.cutoff_hour_wib,
          feeBearer: saved.fee_bearer,
          updatedAt: saved.updated_at.toISOString(),
        },
        estimate,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.get("/api/ops/payments/impact/:kind/:id", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const { kind, id } = parseOrThrow(ImpactParamsSchema, req.params);

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      let preview: PaymentImpactPreviewDto;

      if (kind === "gateway") {
        const gw = await client.query<GatewayRow>(
          "SELECT * FROM commerce.payment_gateways WHERE id = $1 LIMIT 1",
          [id]
        );
        if (!gw.rows[0]) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");
        const ch = await client.query<{ label: string; channel_code: string }>(
          `SELECT c.label, c.channel_code
           FROM commerce.gateway_channel_mappings m
           INNER JOIN commerce.payment_channels c ON c.id = m.channel_id
           WHERE m.gateway_id = $1 AND m.is_enabled = TRUE AND c.is_active = TRUE AND c.deleted_at IS NULL
           ORDER BY c.sort_order ASC`,
          [id]
        );
        const orderChannels = Array.from(
          new Set(ch.rows.flatMap((r) => channelCodeToOrderPaymentChannels(r.channel_code)))
        );
        const pendingRes =
          orderChannels.length > 0
            ? await client.query<{ count: string }>(
                `SELECT COUNT(*)::text AS count FROM commerce.orders
                 WHERE status = 'pending_payment' AND payment_channel = ANY($1::text[])`,
                [orderChannels]
              )
            : { rows: [{ count: "0" }] };
        const remaining = await countVisibleCheckoutMethodsLocked(client, { gatewayId: id });
        preview = {
          kind,
          id,
          code: gw.rows[0].code,
          displayName: gw.rows[0].display_name,
          activeLinkedChannels: ch.rows.map((r) => r.label),
          pendingPaymentOrdersCount: Number(pendingRes.rows[0]?.count ?? 0),
          wouldViolateMinOneGuard: remaining < 1,
        };
      } else if (kind === "channel") {
        const ch = await client.query<ChannelRow>(
          "SELECT * FROM commerce.payment_channels WHERE id = $1 LIMIT 1",
          [id]
        );
        if (!ch.rows[0]) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
        const orderChannels = channelCodeToOrderPaymentChannels(ch.rows[0].channel_code);
        const pendingRes = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM commerce.orders
           WHERE status = 'pending_payment' AND payment_channel = ANY($1::text[])`,
          [orderChannels]
        );
        const remaining = await countVisibleCheckoutMethodsLocked(client, { channelId: id });
        preview = {
          kind,
          id,
          code: ch.rows[0].channel_code,
          displayName: ch.rows[0].label,
          activeLinkedChannels: [],
          pendingPaymentOrdersCount: Number(pendingRes.rows[0]?.count ?? 0),
          wouldViolateMinOneGuard: remaining < 1,
        };
      } else {
        const acc = await client.query<ManualAccountRow>(
          "SELECT * FROM commerce.payment_manual_accounts WHERE id = $1 LIMIT 1",
          [id]
        );
        if (!acc.rows[0]) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Manual bank account not found");
        preview = {
          kind,
          id,
          code: acc.rows[0].id,
          displayName: `${acc.rows[0].bank_name} (${maskAccountNumber(acc.rows[0].account_number)})`,
          activeLinkedChannels: [],
          pendingPaymentOrdersCount: 0,
          wouldViolateMinOneGuard: false,
        };
      }

      await client.query("COMMIT");
      return preview;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const body = parseOrThrow(CreateGatewaySchema, req.body);

    const dup = await deps.pool.query<{ code: string; priority: number }>(
      "SELECT code, priority FROM commerce.payment_gateways WHERE code = $1 OR priority = $2 LIMIT 1",
      [body.code, body.priority]
    );
    if (dup.rows[0]) {
      const field = dup.rows[0].code === body.code ? "code" : "priority";
      throw new AppError(
        409,
        field === "code" ? "GATEWAY_CODE_EXISTS" : "GATEWAY_PRIORITY_EXISTS",
        field === "code"
          ? `Gateway code "${body.code}" already exists.`
          : `Priority #${body.priority} is already assigned to another provider.`
      );
    }

    const id = `pgw_${generateNonSequentialId(16)}`;
    const knownAllowlistedHost =
      body.providerType === "api" && (body.code === "midtrans" || body.code === "xendit" || body.code === "doku")
        ? getAllowedPaymentOrigin(body.code)
        : null;
    if (knownAllowlistedHost && body.providerHost && body.providerHost.replace(/\/$/, "") !== knownAllowlistedHost) {
      throw new AppError(
        422,
        "SSRF_HOST_REJECTED",
        `Provider host for ${body.code} must match the allowlisted origin ${knownAllowlistedHost}.`
      );
    }
    const storedProviderHost =
      body.providerType === "api" ? (knownAllowlistedHost ?? body.providerHost ?? null) : null;
    const configJson = {
      description: body.description ?? "Custom payment provider. Currently inactive until configured.",
      webhookPath: `/api/webhooks/payments/${body.code}`,
    };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<GatewayRow>(
        `INSERT INTO commerce.payment_gateways (
           id, code, display_name, provider_type, status, api_enabled, priority,
           provider_host, config_json, is_active
         ) VALUES ($1,$2,$3,$4,'inactive',FALSE,$5,$6,$7::jsonb,FALSE)
         RETURNING *`,
        [
          id,
          body.code,
          body.displayName,
          body.providerType,
          body.priority,
          storedProviderHost,
          JSON.stringify(configJson),
        ]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_CREATED",
        targetType: "payment_gateway",
        targetId: id,
        afterJson: {
          code: body.code,
          displayName: body.displayName,
          providerType: body.providerType,
          priority: body.priority,
          status: "inactive",
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return reply.status(201).send({ gateway: mapGateway(res.rows[0]!, [], []) });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch("/api/ops/payments/gateways/:id", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };
    const rawBody = (req.body ?? {}) as Record<string, unknown>;

    // PM6A: Credential/secret fields are strictly Developer-only via PUT /api-config.
    const hasSecretKey = Object.keys(rawBody).some((k) => SECRET_KEYS.has(k) && rawBody[k] !== undefined);
    if (hasSecretKey) {
      if (staff.role !== "developer") {
        throw new AppError(
          403,
          "DEVELOPER_ONLY",
          "Payment API credentials can only be managed by a Developer."
        );
      }
      throw new AppError(
        422,
        "USE_API_CONFIG_ENDPOINT",
        "Use PUT /api/ops/payments/gateways/:id/api-config to update encrypted credentials."
      );
    }

    const body = parseOrThrow(UpdateGatewaySchema, rawBody);

    const existing = await deps.pool.query<GatewayRow>(
      "SELECT * FROM commerce.payment_gateways WHERE id = $1 LIMIT 1",
      [id]
    );
    const gw = existing.rows[0];
    if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");

    if (body.priority !== undefined && body.priority !== gw.priority) {
      const dup = await deps.pool.query(
        "SELECT 1 FROM commerce.payment_gateways WHERE priority = $1 AND id <> $2 LIMIT 1",
        [body.priority, id]
      );
      if (dup.rowCount && dup.rowCount > 0) {
        throw new AppError(
          409,
          "GATEWAY_PRIORITY_EXISTS",
          `Priority #${body.priority} is already assigned to another provider.`
        );
      }
    }

    const isLive = gw.status === "active" && gw.is_active && !gw.deleted_at;
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      let updated: GatewayRow;

      if (isLive) {
        // E1: Stage live edits in unpublished_changes_json without altering Checkout until applied.
        const staged: Record<string, unknown> = {
          ...(gw.unpublished_changes_json ?? {}),
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          ...(body.providerHost !== undefined ? { providerHost: body.providerHost } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.mappings !== undefined ? { mappings: body.mappings } : {}),
          stagedAt: new Date().toISOString(),
          stagedBy: staff.full_name,
        };
        const res = await client.query<GatewayRow>(
          `UPDATE commerce.payment_gateways
           SET unpublished_changes_json = $2::jsonb, updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [id, JSON.stringify(staged)]
        );
        updated = res.rows[0]!;
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PAYMENT_GATEWAY_UPDATED",
          targetType: "payment_gateway",
          targetId: id,
          afterJson: { code: gw.code, staged: true, fields: Object.keys(body) },
          ipSummary: summarizeIp(req.ip),
        });
      } else {
        const nextConfig = {
          ...(gw.config_json ?? {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
        };
        const res = await client.query<GatewayRow>(
          `UPDATE commerce.payment_gateways
           SET display_name = COALESCE($2, display_name),
               priority = COALESCE($3, priority),
               provider_host = CASE WHEN $4::boolean THEN $5 ELSE provider_host END,
               config_json = $6::jsonb,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            id,
            body.displayName ?? null,
            body.priority ?? null,
            body.providerHost !== undefined,
            body.providerHost ?? null,
            JSON.stringify(nextConfig),
          ]
        );
        updated = res.rows[0]!;
        if (body.mappings) {
          for (const m of body.mappings) {
            await client.query(
              `UPDATE commerce.gateway_channel_mappings
               SET provider_channel_code = COALESCE($3, provider_channel_code),
                   fee_percent = COALESCE($4, fee_percent),
                   fee_flat_idr = COALESCE($5, fee_flat_idr),
                   priority_override = CASE WHEN $6::boolean THEN $7 ELSE priority_override END,
                   updated_at = NOW()
               WHERE gateway_id = $1 AND channel_id = $2`,
              [
                id,
                m.channelId,
                m.providerChannelCode ?? null,
                m.feePercent ?? null,
                m.feeFlatIdr ?? null,
                m.priorityOverride !== undefined,
                m.priorityOverride ?? null,
              ]
            );
          }
        }
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "PAYMENT_GATEWAY_UPDATED",
          targetType: "payment_gateway",
          targetId: id,
          afterJson: { code: gw.code, staged: false, fields: Object.keys(body) },
          ipSummary: summarizeIp(req.ip),
        });
      }

      await client.query("COMMIT");
      return { gateway: mapGateway(updated, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // Wave 9: Developer-only AEAD-encrypted API configuration & SSRF-safe provider selection.
  app.put("/api/ops/payments/gateways/:id/api-config", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["developer"],
    });
    const { id } = req.params as { id: string };
    assertNoRawCardData(req.body);
    const body = parseOrThrow(PaymentApiConfigUpdateSchema, req.body ?? {});

    if (body.minOrderIdr !== undefined && body.maxOrderIdr != null && body.maxOrderIdr < body.minOrderIdr) {
      throw new AppError(422, "INVALID_AMOUNT_RANGE", "Max order amount must be >= min order amount.");
    }

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");

      const keyHex = deps.env.PII_ENCRYPTION_KEY_HEX;
      if (!keyHex) {
        throw new AppError(500, "ENCRYPTION_KEY_MISSING", "Encryption key unavailable.");
      }

      let apiKeyEnc = gw.api_key_enc;
      let apiKeyLast4 = gw.api_key_last4;
      let clientKeyEnc = gw.client_key_enc;
      let clientKeyLast4 = gw.client_key_last4;
      let webhookSecretEnc = gw.webhook_secret_enc;
      let webhookSecretLast4 = gw.webhook_secret_last4;
      const secretActions: string[] = [];

      if (body.clearApiKey) {
        apiKeyEnc = null;
        apiKeyLast4 = null;
        secretActions.push("apiKey:cleared");
      } else if (typeof body.apiKey === "string" && body.apiKey.trim().length > 0) {
        const clean = body.apiKey.trim();
        apiKeyEnc = encryptPii(clean, keyHex);
        apiKeyLast4 = extractLast4(clean);
        secretActions.push("apiKey:replaced");
      }

      if (body.clearClientKey) {
        clientKeyEnc = null;
        clientKeyLast4 = null;
        secretActions.push("clientKey:cleared");
      } else if (typeof body.clientKey === "string" && body.clientKey.trim().length > 0) {
        const clean = body.clientKey.trim();
        clientKeyEnc = encryptPii(clean, keyHex);
        clientKeyLast4 = extractLast4(clean);
        secretActions.push("clientKey:replaced");
      }

      if (body.clearWebhookSecret) {
        webhookSecretEnc = null;
        webhookSecretLast4 = null;
        secretActions.push("webhookSecret:cleared");
      } else if (typeof body.webhookSecret === "string" && body.webhookSecret.trim().length > 0) {
        const clean = body.webhookSecret.trim();
        webhookSecretEnc = encryptPii(clean, keyHex);
        webhookSecretLast4 = extractLast4(clean);
        secretActions.push("webhookSecret:replaced");
      }

      const nonSecretPatch: Record<string, unknown> = {};
      if (body.apiEnabled !== undefined) nonSecretPatch.apiEnabled = body.apiEnabled;
      if (body.provider !== undefined) {
        nonSecretPatch.provider = body.provider;
        nonSecretPatch.providerHost = getAllowedPaymentOrigin(body.provider);
      }
      if (body.expiryMinutes !== undefined) nonSecretPatch.expiryMinutes = body.expiryMinutes;
      if (body.minOrderIdr !== undefined) nonSecretPatch.minOrderIdr = body.minOrderIdr;
      if (body.maxOrderIdr !== undefined) nonSecretPatch.maxOrderIdr = body.maxOrderIdr;
      if (body.timeoutMs !== undefined) nonSecretPatch.timeoutMs = body.timeoutMs;
      if (body.fallbackEnabled !== undefined) nonSecretPatch.fallbackEnabled = body.fallbackEnabled;
      if (body.feeModel !== undefined) nonSecretPatch.feeModel = body.feeModel;
      if (body.defaultFeePercent !== undefined) nonSecretPatch.defaultFeePercent = body.defaultFeePercent;
      if (body.defaultFeeFlatIdr !== undefined) nonSecretPatch.defaultFeeFlatIdr = body.defaultFeeFlatIdr;
      if (body.description !== undefined) nonSecretPatch.description = body.description;
      if (body.channelCodes !== undefined) nonSecretPatch.channelCodes = body.channelCodes;

      const hasNonSecret = Object.keys(nonSecretPatch).length > 0;
      const isLive = gw.status === "active" && gw.is_active && !gw.deleted_at;

      let updated: GatewayRow;
      if (isLive && hasNonSecret) {
        // W8 E1: Stage non-secret config changes in unpublished_changes_json (ZERO secrets ever!)
        const nextStaged = {
          ...(gw.unpublished_changes_json ?? {}),
          ...nonSecretPatch,
          stagedAt: new Date().toISOString(),
          stagedBy: staff.full_name,
        };
        const res = await client.query<GatewayRow>(
          `UPDATE commerce.payment_gateways
           SET api_key_enc = $2, api_key_last4 = $3,
               client_key_enc = $4, client_key_last4 = $5,
               webhook_secret_enc = $6, webhook_secret_last4 = $7,
               unpublished_changes_json = $8::jsonb,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            id,
            apiKeyEnc,
            apiKeyLast4,
            clientKeyEnc,
            clientKeyLast4,
            webhookSecretEnc,
            webhookSecretLast4,
            JSON.stringify(nextStaged),
          ]
        );
        updated = res.rows[0]!;
      } else {
        const nextCfg = {
          ...(gw.config_json ?? {}),
          ...nonSecretPatch,
        };
        delete nextCfg.apiEnabled;
        delete nextCfg.providerHost;
        const nextApiEnabled = body.apiEnabled !== undefined ? body.apiEnabled : gw.api_enabled;
        const nextHost =
          body.provider !== undefined
            ? getAllowedPaymentOrigin(body.provider)
            : gw.provider_host;
        const res = await client.query<GatewayRow>(
          `UPDATE commerce.payment_gateways
           SET api_key_enc = $2, api_key_last4 = $3,
               client_key_enc = $4, client_key_last4 = $5,
               webhook_secret_enc = $6, webhook_secret_last4 = $7,
               api_enabled = $8,
               provider_host = $9,
               config_json = $10::jsonb,
               updated_at = NOW()
           WHERE id = $1 RETURNING *`,
          [
            id,
            apiKeyEnc,
            apiKeyLast4,
            clientKeyEnc,
            clientKeyLast4,
            webhookSecretEnc,
            webhookSecretLast4,
            nextApiEnabled,
            nextHost,
            JSON.stringify(nextCfg),
          ]
        );
        updated = res.rows[0]!;
      }

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_API_CONFIG_UPDATED",
        targetType: "payment_gateway",
        targetId: id,
        afterJson: {
          code: gw.code,
          staged: isLive && hasNonSecret,
          nonSecretFields: Object.keys(nonSecretPatch),
          secretActions,
          hasApiKey: Boolean(updated.api_key_enc),
          hasClientKey: Boolean(updated.client_key_enc),
          hasWebhookSecret: Boolean(updated.webhook_secret_enc),
        },
        ipSummary: summarizeIp(req.ip),
      });

      await client.query("COMMIT");
      return { gateway: mapGateway(updated, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // Wave 9: Connection probe (Admin Manager + Developer; Basic Admin 403).
  app.post("/api/ops/payments/gateways/:id/test", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const existing = await deps.pool.query<GatewayRow>(
      "SELECT * FROM commerce.payment_gateways WHERE id = $1 LIMIT 1",
      [id]
    );
    const gw = existing.rows[0];
    if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");

    let apiKey: string | null = null;
    let clientKey: string | null = null;
    if (gw.api_key_enc && deps.env.PII_ENCRYPTION_KEY_HEX) {
      try {
        apiKey = decryptPii(gw.api_key_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
      } catch {
        apiKey = null;
      }
    }
    if (gw.client_key_enc && deps.env.PII_ENCRYPTION_KEY_HEX) {
      try {
        clientKey = decryptPii(gw.client_key_enc, deps.env.PII_ENCRYPTION_KEY_HEX);
      } catch {
        clientKey = null;
      }
    }

    const timeoutMs =
      typeof gw.config_json?.timeoutMs === "number" ? gw.config_json.timeoutMs : 4000;
    const result = await testPaymentApiConnection({
      providerType: gw.provider_type,
      apiEnabled: gw.api_enabled,
      provider: resolveGatewayProvider(gw),
      apiKey,
      clientKey,
      timeoutMs,
      fetchFn: deps.paymentFetchFn,
    });

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE commerce.payment_gateways
         SET last_test_status = $2,
             last_test_latency_ms = $3,
             last_test_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [id, result.status, result.latencyMs]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_TESTED",
        targetType: "payment_gateway",
        targetId: id,
        afterJson: {
          code: gw.code,
          ok: result.ok,
          status: result.status,
          latencyMs: result.latencyMs,
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    return result;
  });

  app.post("/api/ops/payments/gateways/:id/apply-changes", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");
      const staged = gw.unpublished_changes_json;
      if (!staged) {
        throw new AppError(409, "NO_UNPUBLISHED_CHANGES", "There are no unpublished changes to apply.");
      }

      const nextPriority =
        typeof staged.priority === "number" ? staged.priority : null;
      if (nextPriority !== null && nextPriority !== gw.priority) {
        const dup = await client.query(
          "SELECT 1 FROM commerce.payment_gateways WHERE priority = $1 AND id <> $2 LIMIT 1",
          [nextPriority, id]
        );
        if (dup.rowCount && dup.rowCount > 0) {
          throw new AppError(
            409,
            "GATEWAY_PRIORITY_EXISTS",
            `Priority #${nextPriority} is already assigned to another provider.`
          );
        }
      }

      const nextConfig = {
        ...(gw.config_json ?? {}),
        ...(typeof staged.description === "string" ? { description: staged.description } : {}),
        ...(typeof staged.provider === "string" ? { provider: staged.provider } : {}),
        ...(typeof staged.expiryMinutes === "number" ? { expiryMinutes: staged.expiryMinutes } : {}),
        ...(typeof staged.minOrderIdr === "number" ? { minOrderIdr: staged.minOrderIdr } : {}),
        ...("maxOrderIdr" in staged ? { maxOrderIdr: staged.maxOrderIdr } : {}),
        ...(typeof staged.timeoutMs === "number" ? { timeoutMs: staged.timeoutMs } : {}),
        ...(typeof staged.fallbackEnabled === "boolean" ? { fallbackEnabled: staged.fallbackEnabled } : {}),
        ...(typeof staged.feeModel === "string" ? { feeModel: staged.feeModel } : {}),
        ...(typeof staged.defaultFeePercent === "number" ? { defaultFeePercent: staged.defaultFeePercent } : {}),
        ...(typeof staged.defaultFeeFlatIdr === "number" ? { defaultFeeFlatIdr: staged.defaultFeeFlatIdr } : {}),
      };
      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET display_name = COALESCE($2, display_name),
             priority = COALESCE($3, priority),
             provider_host = CASE WHEN $4::boolean THEN $5 ELSE provider_host END,
             api_enabled = CASE WHEN $8::boolean THEN $9 ELSE api_enabled END,
             config_json = $6::jsonb,
             unpublished_changes_json = NULL,
             approved_by_staff_id = $7,
             approved_at = NOW(),
             updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [
          id,
          typeof staged.displayName === "string" ? staged.displayName : null,
          nextPriority,
          "providerHost" in staged,
          typeof staged.providerHost === "string" ? staged.providerHost : null,
          JSON.stringify(nextConfig),
          staff.id,
          typeof staged.apiEnabled === "boolean",
          typeof staged.apiEnabled === "boolean" ? staged.apiEnabled : false,
        ]
      );

      if (Array.isArray(staged.mappings)) {
        for (const rawMap of staged.mappings) {
          const parsedMap = MappingPatchSchema.safeParse(rawMap);
          if (!parsedMap.success) continue;
          const m = parsedMap.data;
          await client.query(
            `UPDATE commerce.gateway_channel_mappings
             SET provider_channel_code = COALESCE($3, provider_channel_code),
                 fee_percent = COALESCE($4, fee_percent),
                 fee_flat_idr = COALESCE($5, fee_flat_idr),
                 priority_override = CASE WHEN $6::boolean THEN $7 ELSE priority_override END,
                 updated_at = NOW()
             WHERE gateway_id = $1 AND channel_id = $2`,
            [
              id,
              m.channelId,
              m.providerChannelCode ?? null,
              m.feePercent ?? null,
              m.feeFlatIdr ?? null,
              m.priorityOverride !== undefined,
              m.priorityOverride ?? null,
            ]
          );
        }
      }

      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_CHANGES_APPLIED",
        targetType: "payment_gateway",
        targetId: id,
        beforeJson: { priority: gw.priority, displayName: gw.display_name },
        afterJson: { code: gw.code, priority: res.rows[0]!.priority, displayName: res.rows[0]!.display_name },
        ipSummary: summarizeIp(req.ip),
      });

      await client.query("COMMIT");
      return { gateway: mapGateway(res.rows[0]!, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/activate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");
      if (gw.deleted_at) {
        throw new AppError(409, "GATEWAY_ARCHIVED", "Restore this gateway before activating it.");
      }

      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET status = 'active', is_active = TRUE, approved_by_staff_id = $2,
             approved_at = NOW(), updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id, staff.id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_ACTIVATED",
        targetType: "payment_gateway",
        targetId: id,
        beforeJson: { status: gw.status, isActive: gw.is_active },
        afterJson: { code: gw.code, status: "active", isActive: true },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { gateway: mapGateway(res.rows[0]!, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/deactivate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");
      const confirm = assertTripleConfirm(req.body, buildPaymentConfirmPhrase("DEACTIVATE", gw.code));

      await assertMinOneCheckoutMethod(client, { gatewayId: id });

      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET status = 'inactive', is_active = FALSE, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_DEACTIVATED",
        targetType: "payment_gateway",
        targetId: id,
        beforeJson: { status: gw.status, isActive: gw.is_active },
        afterJson: { code: gw.code, status: "inactive", isActive: false },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { gateway: mapGateway(res.rows[0]!, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/soft-delete", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");
      const confirm = assertTripleConfirm(req.body, buildPaymentConfirmPhrase("DELETE", gw.code));

      await assertMinOneCheckoutMethod(client, { gatewayId: id });

      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET status = 'inactive', is_active = FALSE, deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_SOFT_DELETED",
        targetType: "payment_gateway",
        targetId: id,
        beforeJson: { status: gw.status, isActive: gw.is_active, deletedAt: gw.deleted_at },
        afterJson: { code: gw.code, status: "inactive", isActive: false, deleted: true },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { gateway: mapGateway(res.rows[0]!, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/restore", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<GatewayRow>(
        "SELECT * FROM commerce.payment_gateways WHERE id = $1 FOR UPDATE",
        [id]
      );
      const gw = existing.rows[0];
      if (!gw) throw new AppError(404, "GATEWAY_NOT_FOUND", "Payment gateway not found");

      // PM5A: Restoring strictly returns to inactive (never directly live on Checkout).
      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET status = 'inactive', is_active = FALSE, deleted_at = NULL, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_GATEWAY_RESTORED",
        targetType: "payment_gateway",
        targetId: id,
        beforeJson: { deletedAt: gw.deleted_at },
        afterJson: { code: gw.code, status: "inactive", isActive: false, deletedAt: null },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { gateway: mapGateway(res.rows[0]!, [], []) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // --- Gateway channel toggle ---
  app.post("/api/ops/payments/gateways/:id/channels/:channelId/enable", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, channelId } = req.params as { id: string; channelId: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const chRes = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [channelId]
      );
      const ch = chRes.rows[0];
      if (!ch || ch.deleted_at) {
        throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found or archived");
      }
      await client.query(
        `INSERT INTO commerce.gateway_channel_mappings (gateway_id, channel_id, is_enabled, updated_at)
         VALUES ($1, $2, TRUE, NOW())
         ON CONFLICT (gateway_id, channel_id)
         DO UPDATE SET is_enabled = TRUE, updated_at = NOW()`,
        [id, channelId]
      );
      await client.query(
        "UPDATE commerce.payment_channels SET is_active = TRUE, updated_at = NOW() WHERE id = $1",
        [channelId]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_ENABLED",
        targetType: "payment_channel",
        targetId: channelId,
        afterJson: { gatewayId: id, channelCode: ch.channel_code, isEnabled: true },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/channels/:channelId/deactivate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, channelId } = req.params as { id: string; channelId: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const chRes = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [channelId]
      );
      const ch = chRes.rows[0];
      if (!ch) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
      const confirm = assertTripleConfirm(
        req.body,
        buildPaymentConfirmPhrase("DEACTIVATE", ch.channel_code)
      );

      await assertMinOneCheckoutMethod(client, { mapping: { gatewayId: id, channelId } });

      await client.query(
        `UPDATE commerce.gateway_channel_mappings
         SET is_enabled = FALSE, updated_at = NOW()
         WHERE gateway_id = $1 AND channel_id = $2`,
        [id, channelId]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_DEACTIVATED",
        targetType: "payment_channel",
        targetId: channelId,
        afterJson: { gatewayId: id, channelCode: ch.channel_code, isEnabled: false },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // --- Channel-level lifecycle ---
  app.patch("/api/ops/payments/channels/:id", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };
    const body = parseOrThrow(UpdateChannelSchema, req.body);

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<ChannelRow>(
        `UPDATE commerce.payment_channels
         SET label = COALESCE($2, label),
             description = CASE WHEN $3::boolean THEN $4 ELSE description END,
             min_order_idr = COALESCE($5, min_order_idr),
             max_order_idr = CASE WHEN $6::boolean THEN $7 ELSE max_order_idr END,
             sort_order = COALESCE($8, sort_order),
             updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [
          id,
          body.label ?? null,
          body.description !== undefined,
          body.description ?? null,
          body.minOrderIdr ?? null,
          body.maxOrderIdr !== undefined,
          body.maxOrderIdr ?? null,
          body.sortOrder ?? null,
        ]
      );
      if (!res.rows[0]) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_UPDATED",
        targetType: "payment_channel",
        targetId: id,
        afterJson: body,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { channel: res.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/channels/:id/activate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [id]
      );
      const ch = existing.rows[0];
      if (!ch) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
      if (ch.deleted_at) {
        throw new AppError(409, "CHANNEL_ARCHIVED", "Restore this channel before activating it.");
      }
      await client.query(
        "UPDATE commerce.payment_channels SET is_active = TRUE, updated_at = NOW() WHERE id = $1",
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_ACTIVATED",
        targetType: "payment_channel",
        targetId: id,
        afterJson: { channelCode: ch.channel_code, isActive: true },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/channels/:id/deactivate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [id]
      );
      const ch = existing.rows[0];
      if (!ch) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
      const confirm = assertTripleConfirm(
        req.body,
        buildPaymentConfirmPhrase("DEACTIVATE", ch.channel_code)
      );

      await assertMinOneCheckoutMethod(client, { channelId: id });

      await client.query(
        "UPDATE commerce.payment_channels SET is_active = FALSE, updated_at = NOW() WHERE id = $1",
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_DEACTIVATED",
        targetType: "payment_channel",
        targetId: id,
        beforeJson: { isActive: ch.is_active },
        afterJson: { channelCode: ch.channel_code, isActive: false },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/channels/:id/soft-delete", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [id]
      );
      const ch = existing.rows[0];
      if (!ch) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");
      const confirm = assertTripleConfirm(
        req.body,
        buildPaymentConfirmPhrase("DELETE", ch.channel_code)
      );

      await assertMinOneCheckoutMethod(client, { channelId: id });

      await client.query(
        "UPDATE commerce.payment_channels SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW() WHERE id = $1",
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_SOFT_DELETED",
        targetType: "payment_channel",
        targetId: id,
        afterJson: { channelCode: ch.channel_code, isActive: false, deleted: true },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/channels/:id/restore", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ChannelRow>(
        "SELECT * FROM commerce.payment_channels WHERE id = $1 FOR UPDATE",
        [id]
      );
      const ch = existing.rows[0];
      if (!ch) throw new AppError(404, "CHANNEL_NOT_FOUND", "Payment channel not found");

      await client.query(
        "UPDATE commerce.payment_channels SET is_active = FALSE, deleted_at = NULL, updated_at = NOW() WHERE id = $1",
        [id]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_CHANNEL_RESTORED",
        targetType: "payment_channel",
        targetId: id,
        afterJson: { channelCode: ch.channel_code, isActive: false, deletedAt: null },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { ok: true };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // --- Manual Bank Accounts CRUD (account numbers masked in responses & audit logs) ---
  app.get("/api/ops/payments/gateways/:id/accounts", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const { id } = req.params as { id: string };
    const res = await deps.pool.query<ManualAccountRow>(
      `SELECT * FROM commerce.payment_manual_accounts
       WHERE gateway_id = $1
       ORDER BY deleted_at IS NOT NULL ASC, created_at ASC`,
      [id]
    );
    return { accounts: res.rows.map(mapManualAccount) };
  });

  app.post("/api/ops/payments/gateways/:id/accounts", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id } = req.params as { id: string };
    const body = parseOrThrow(ManualAccountCreateSchema, req.body);
    if (body.slaMinutesMax < body.slaMinutesMin) {
      throw new AppError(422, "INVALID_SLA_RANGE", "SLA max minutes must be >= SLA min minutes.");
    }

    const accountId = `pma_${generateNonSequentialId(16)}`;
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<ManualAccountRow>(
        `INSERT INTO commerce.payment_manual_accounts (
           id, gateway_id, bank_name, account_holder, account_number,
           sla_minutes_min, sla_minutes_max, is_active
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)
         RETURNING *`,
        [
          accountId,
          id,
          body.bankName,
          body.accountHolder,
          body.accountNumber.replace(/\s+/g, ""),
          body.slaMinutesMin,
          body.slaMinutesMax,
        ]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_MANUAL_ACCOUNT_UPDATED",
        targetType: "payment_manual_account",
        targetId: accountId,
        afterJson: {
          action: "created",
          gatewayId: id,
          bankName: body.bankName,
          accountNumberMasked: maskAccountNumber(body.accountNumber),
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return reply.status(201).send({ account: mapManualAccount(res.rows[0]!) });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.patch("/api/ops/payments/gateways/:id/accounts/:accountId", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, accountId } = req.params as { id: string; accountId: string };
    const body = parseOrThrow(ManualAccountPatchSchema, req.body);

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<ManualAccountRow>(
        `UPDATE commerce.payment_manual_accounts
         SET bank_name = COALESCE($3, bank_name),
             account_holder = COALESCE($4, account_holder),
             account_number = COALESCE($5, account_number),
             sla_minutes_min = COALESCE($6, sla_minutes_min),
             sla_minutes_max = COALESCE($7, sla_minutes_max),
             updated_at = NOW()
         WHERE id = $2 AND gateway_id = $1
         RETURNING *`,
        [
          id,
          accountId,
          body.bankName ?? null,
          body.accountHolder ?? null,
          body.accountNumber ? body.accountNumber.replace(/\s+/g, "") : null,
          body.slaMinutesMin ?? null,
          body.slaMinutesMax ?? null,
        ]
      );
      if (!res.rows[0]) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Manual bank account not found");
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_MANUAL_ACCOUNT_UPDATED",
        targetType: "payment_manual_account",
        targetId: accountId,
        afterJson: {
          action: "updated",
          bankName: res.rows[0].bank_name,
          accountNumberMasked: maskAccountNumber(res.rows[0].account_number),
        },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { account: mapManualAccount(res.rows[0]) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/accounts/:accountId/deactivate", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, accountId } = req.params as { id: string; accountId: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ManualAccountRow>(
        "SELECT * FROM commerce.payment_manual_accounts WHERE id = $2 AND gateway_id = $1 FOR UPDATE",
        [id, accountId]
      );
      const acc = existing.rows[0];
      if (!acc) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Manual bank account not found");
      const confirm = assertTripleConfirm(req.body, buildPaymentConfirmPhrase("DEACTIVATE", acc.id));
      const res = await client.query<ManualAccountRow>(
        "UPDATE commerce.payment_manual_accounts SET is_active = FALSE, updated_at = NOW() WHERE id = $1 RETURNING *",
        [accountId]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_MANUAL_ACCOUNT_UPDATED",
        targetType: "payment_manual_account",
        targetId: accountId,
        afterJson: { action: "deactivated", accountNumberMasked: maskAccountNumber(acc.account_number) },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { account: mapManualAccount(res.rows[0]!) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/accounts/:accountId/soft-delete", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, accountId } = req.params as { id: string; accountId: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<ManualAccountRow>(
        "SELECT * FROM commerce.payment_manual_accounts WHERE id = $2 AND gateway_id = $1 FOR UPDATE",
        [id, accountId]
      );
      const acc = existing.rows[0];
      if (!acc) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Manual bank account not found");
      const confirm = assertTripleConfirm(req.body, buildPaymentConfirmPhrase("DELETE", acc.id));
      const res = await client.query<ManualAccountRow>(
        "UPDATE commerce.payment_manual_accounts SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *",
        [accountId]
      );
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_MANUAL_ACCOUNT_UPDATED",
        targetType: "payment_manual_account",
        targetId: accountId,
        afterJson: { action: "soft_deleted", accountNumberMasked: maskAccountNumber(acc.account_number) },
        reason: confirm.auditReason,
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { account: mapManualAccount(res.rows[0]!) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/ops/payments/gateways/:id/accounts/:accountId/restore", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const { id, accountId } = req.params as { id: string; accountId: string };

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query<ManualAccountRow>(
        `UPDATE commerce.payment_manual_accounts
         SET is_active = FALSE, deleted_at = NULL, updated_at = NOW()
         WHERE id = $2 AND gateway_id = $1 RETURNING *`,
        [id, accountId]
      );
      if (!res.rows[0]) throw new AppError(404, "ACCOUNT_NOT_FOUND", "Manual bank account not found");
      await appendAuditLog(client, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "PAYMENT_MANUAL_ACCOUNT_UPDATED",
        targetType: "payment_manual_account",
        targetId: accountId,
        afterJson: { action: "restored", accountNumberMasked: maskAccountNumber(res.rows[0].account_number) },
        ipSummary: summarizeIp(req.ip),
      });
      await client.query("COMMIT");
      return { account: mapManualAccount(res.rows[0]) };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });
}

function parseReportedAmountIdr(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === "string" && raw.trim().length > 0) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

function normalizeWebhookOutcome(
  providerCode: string,
  payload: Record<string, unknown>,
  fallbackEventType?: string
): {
  eventType: string;
  orderCode: string | null;
  providerTxId: string | null;
  reportedAmountIdr: number | null;
  dedupKey: string;
  outcome: CanonicalPaymentEventOutcome;
} {
  if (providerCode === "midtrans") {
    const orderCode = typeof payload.order_id === "string" ? payload.order_id : null;
    const providerTxId = typeof payload.transaction_id === "string" ? payload.transaction_id : null;
    const txStatus = String(payload.transaction_status ?? fallbackEventType ?? "unknown").toLowerCase();
    const fraudStatus = String(payload.fraud_status ?? "").toLowerCase();
    const reportedAmountIdr = parseReportedAmountIdr(payload.gross_amount);
    let outcome: CanonicalPaymentEventOutcome = "ignored";
    if (txStatus === "settlement") outcome = "paid";
    else if (txStatus === "capture") outcome = fraudStatus === "accept" ? "paid" : "fraud_review";
    else if (txStatus === "pending") outcome = "pending";
    else if (txStatus === "expire") outcome = "expired";
    else if (txStatus === "cancel" || txStatus === "deny" || txStatus === "failure") outcome = "failed";
    const dedupKey = `${providerTxId ?? orderCode ?? "evt"}:${txStatus}:${fraudStatus || "none"}`;
    return {
      eventType: txStatus,
      orderCode,
      providerTxId,
      reportedAmountIdr,
      dedupKey,
      outcome,
    };
  }

  if (providerCode === "xendit") {
    const orderCode = typeof payload.external_id === "string" ? payload.external_id : null;
    const providerTxId = typeof payload.id === "string" ? payload.id : null;
    const status = String(payload.status ?? fallbackEventType ?? "unknown").toUpperCase();
    const reportedAmountIdr = parseReportedAmountIdr(payload.amount ?? payload.paid_amount);
    let outcome: CanonicalPaymentEventOutcome = "ignored";
    if (status === "PAID" || status === "SETTLED") outcome = "paid";
    else if (status === "PENDING") outcome = "pending";
    else if (status === "EXPIRED") outcome = "expired";
    else if (status === "FAILED") outcome = "failed";
    const dedupKey = `${providerTxId ?? orderCode ?? "evt"}:${status}`;
    return {
      eventType: status.toLowerCase(),
      orderCode,
      providerTxId,
      reportedAmountIdr,
      dedupKey,
      outcome,
    };
  }

  // doku
  const orderObj =
    payload.order && typeof payload.order === "object"
      ? (payload.order as Record<string, unknown>)
      : {};
  const txObj =
    payload.transaction && typeof payload.transaction === "object"
      ? (payload.transaction as Record<string, unknown>)
      : {};
  const orderCode =
    typeof orderObj.invoice_number === "string"
      ? orderObj.invoice_number
      : typeof payload.order_code === "string"
        ? payload.order_code
        : null;
  const providerTxId =
    typeof txObj.id === "string"
      ? txObj.id
      : typeof payload.transaction_id === "string"
        ? payload.transaction_id
        : orderCode;
  const status = String(txObj.status ?? payload.status ?? fallbackEventType ?? "unknown").toUpperCase();
  const reportedAmountIdr = parseReportedAmountIdr(orderObj.amount ?? payload.amount);
  let outcome: CanonicalPaymentEventOutcome = "ignored";
  if (status === "SUCCESS" || status === "PAID") outcome = "paid";
  else if (status === "PENDING") outcome = "pending";
  else if (status === "EXPIRED") outcome = "expired";
  else if (status === "FAILED") outcome = "failed";
  const dedupKey = `${providerTxId ?? orderCode ?? "evt"}:${status}`;
  return {
    eventType: status.toLowerCase(),
    orderCode,
    providerTxId,
    reportedAmountIdr,
    dedupKey,
    outcome,
  };
}

/**
 * Encapsulated raw-body webhook plugin strictly scoped to /api/webhooks/payments/:provider.
 * Captures exact raw bytes for DOKU SHA-256 Digest & signature verification without disturbing
 * JSON parsing on any other Fastify route.
 */
export async function registerPaymentWebhookRoutes(
  app: FastifyInstance,
  deps: { env: AppEnv; pool: Pool }
): Promise<void> {
  const SUPPORTED_PROVIDERS = new Set(["midtrans", "xendit", "doku"]);

  await app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      }
    );

    webhookApp.post<{ Params: { provider: string } }>(
      "/api/webhooks/payments/:provider",
      async (req, reply) => {
        const startedAt = Date.now();
        const provider = req.params.provider.trim().toLowerCase();
        if (!SUPPORTED_PROVIDERS.has(provider)) {
          return reply.status(404).send({
            error: "UNKNOWN_WEBHOOK_PROVIDER",
            message: "Unsupported payment webhook provider",
          });
        }

        const rawBuf = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}), "utf8");

        let parsedJson: Record<string, unknown>;
        try {
          const val = JSON.parse(rawBuf.toString("utf8")) as unknown;
          if (!val || typeof val !== "object" || Array.isArray(val)) {
            return reply.status(400).send({ error: "INVALID_JSON", message: "Expected JSON object" });
          }
          parsedJson = val as Record<string, unknown>;
        } catch {
          return reply.status(400).send({ error: "INVALID_JSON", message: "Malformed JSON payload" });
        }

        const redactedPayload = redactWebhookPayload({
          ...parsedJson,
          _headers: {
            authorization: req.headers.authorization ? "[REDACTED]" : undefined,
            "x-callback-token": req.headers["x-callback-token"] ? "[REDACTED]" : undefined,
            signature: req.headers.signature ? "[REDACTED]" : undefined,
          },
        }) as Record<string, unknown>;

        const normalized = normalizeWebhookOutcome(provider, parsedJson);

        // Fetch AEAD-encrypted secret for the provider
        const gwRes = await deps.pool.query<{
          api_key_enc: string | null;
          client_key_enc: string | null;
          webhook_secret_enc: string | null;
        }>(
          `SELECT api_key_enc, client_key_enc, webhook_secret_enc
           FROM commerce.payment_gateways
           WHERE code = $1
           LIMIT 1`,
          [provider]
        );
        const gw = gwRes.rows[0];
        const keyHex = deps.env.PII_ENCRYPTION_KEY_HEX;
        const safeDecrypt = (enc: string | null | undefined): string | null => {
          if (!enc || !keyHex) return null;
          try {
            return decryptPii(enc, keyHex);
          } catch {
            return null;
          }
        };

        const apiKey = safeDecrypt(gw?.api_key_enc);
        const clientKey = safeDecrypt(gw?.client_key_enc);
        const webhookSecret = safeDecrypt(gw?.webhook_secret_enc);

        let signatureValid = false;
        let rejectionReason = "invalid_signature";

        if (provider === "midtrans") {
          const signingKey = webhookSecret ?? apiKey ?? "";
          signatureValid = verifyMidtransSignature({
            orderId: String(parsedJson.order_id ?? ""),
            statusCode: String(parsedJson.status_code ?? ""),
            grossAmount: String(parsedJson.gross_amount ?? ""),
            serverKey: signingKey,
            signatureKey: typeof parsedJson.signature_key === "string" ? parsedJson.signature_key : undefined,
          });
        } else if (provider === "xendit") {
          const token = webhookSecret ?? apiKey ?? "";
          const headerToken =
            typeof req.headers["x-callback-token"] === "string"
              ? req.headers["x-callback-token"]
              : undefined;
          signatureValid = verifyXenditCallbackToken(token, headerToken);
        } else if (provider === "doku") {
          const secret = webhookSecret ?? apiKey ?? "";
          const target = req.url.split("?")[0] || `/api/webhooks/payments/${provider}`;
          const check = verifyDokuSignature({
            clientId: typeof req.headers["client-id"] === "string" ? req.headers["client-id"] : undefined,
            expectedClientId: clientKey,
            requestId: typeof req.headers["request-id"] === "string" ? req.headers["request-id"] : undefined,
            requestTimestamp:
              typeof req.headers["request-timestamp"] === "string"
                ? req.headers["request-timestamp"]
                : undefined,
            requestTarget: target,
            rawBody: rawBuf,
            signatureHeader:
              typeof req.headers.signature === "string" ? req.headers.signature : undefined,
            secretKey: secret,
          });
          signatureValid = check.ok;
          if (!check.ok && check.reason) rejectionReason = check.reason;
        }

        if (!signatureValid) {
          const evId = `pwh_${generateNonSequentialId(16)}`;
          const latencyMs = Math.max(0, Date.now() - startedAt);
          await deps.pool.query(
            `INSERT INTO commerce.payment_webhook_events (
               id, provider_code, event_dedup_key, event_type, order_code,
               signature_valid, http_status, latency_ms, processing_status,
               redacted_payload_json, retry_count
             ) VALUES ($1,$2,$3,$4,$5,FALSE,401,$6,$7,$8::jsonb,0)
             ON CONFLICT (provider_code, event_dedup_key) DO NOTHING`,
            [
              evId,
              provider,
              `invalid:${normalized.dedupKey}:${generateNonSequentialId(16)}`,
              normalized.eventType,
              normalized.orderCode,
              latencyMs,
              `rejected_${rejectionReason}`,
              JSON.stringify(redactedPayload),
            ]
          );
          return reply.status(401).send({
            error: "INVALID_WEBHOOK_SIGNATURE",
            message: "Webhook signature verification failed",
            reason: rejectionReason,
          });
        }

        const client = await deps.pool.connect();
        try {
          await client.query("BEGIN");
          const evId = `pwh_${generateNonSequentialId(16)}`;
          const insertRes = await client.query<{ id: string }>(
            `INSERT INTO commerce.payment_webhook_events (
               id, provider_code, event_dedup_key, event_type, order_code,
               signature_valid, http_status, latency_ms, processing_status,
               redacted_payload_json, retry_count
             ) VALUES ($1,$2,$3,$4,$5,TRUE,200,0,'processing',$6::jsonb,0)
             ON CONFLICT (provider_code, event_dedup_key) DO NOTHING
             RETURNING id`,
            [
              evId,
              provider,
              normalized.dedupKey,
              normalized.eventType,
              normalized.orderCode,
              JSON.stringify(redactedPayload),
            ]
          );

          if (!insertRes.rows[0]) {
            await client.query("COMMIT");
            return reply.status(200).send({
              ok: true,
              duplicate: true,
              processingStatus: "duplicate_ignored",
            });
          }

          const stateRes = await applyVerifiedPaymentState(client, {
            providerCode: provider,
            orderCode: normalized.orderCode,
            providerTxId: normalized.providerTxId,
            outcome: normalized.outcome,
            reportedAmountIdr: normalized.reportedAmountIdr,
            actorId: provider,
            actorRole: "system",
            ipSummary: summarizeIp(req.ip),
          });

          const latencyMs = Math.max(0, Date.now() - startedAt);
          await client.query(
            `UPDATE commerce.payment_webhook_events
             SET processing_status = $2, http_status = 200, latency_ms = $3
             WHERE id = $1`,
            [evId, stateRes.processingStatus, latencyMs]
          );

          await client.query("COMMIT");
          return reply.status(200).send({
            ok: true,
            duplicate: false,
            eventId: evId,
            processingStatus: stateRes.processingStatus,
            orderUpdated: stateRes.orderUpdated,
          });
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      }
    );
  });
}
