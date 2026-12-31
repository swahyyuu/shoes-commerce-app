import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  buildPaymentConfirmPhrase,
  maskAccountNumber,
  PaymentGatewayCodeSchema,
  PaymentProviderTypeSchema,
  TripleConfirmPayloadSchema,
  type PaymentChannelDto,
  type PaymentChannelGroupCode,
  type PaymentChannelMappingDto,
  type PaymentGatewayDto,
  type PaymentImpactPreviewDto,
  type PaymentManualAccountDto,
  type PaymentOverviewDto,
  type PaymentSettlementRuleDto,
  type PaymentWebhookEventDto,
} from "@aus/shared/contracts/payments";
import { strictNumberSchema } from "@aus/shared/utils/inputGuards";
import {
  AppError,
  generateNonSequentialId,
  parseOrThrow,
  summarizeIp,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import type { StaffAuthRealm } from "../auth-realm.js";

export interface OpsPaymentsDeps {
  pool: Pool;
  realm: StaffAuthRealm;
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

function mapGateway(
  row: GatewayRow,
  mappings: PaymentChannelMappingDto[],
  manualAccounts: PaymentManualAccountDto[]
): PaymentGatewayDto {
  const cfg = row.config_json ?? {};
  return {
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    providerType: row.provider_type,
    status: row.status,
    apiEnabled: row.api_enabled,
    priority: row.priority,
    providerHost: row.provider_host,
    description: typeof cfg.description === "string" ? cfg.description : "",
    webhookPath:
      typeof cfg.webhookPath === "string"
        ? cfg.webhookPath
        : `/api/webhooks/payments/${row.code}`,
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

    const [gwRes, mapRes, chRes, accRes, settleRes, ordersRes, whRes] = await Promise.all([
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
    const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";

    params.push(query.limit, query.offset);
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
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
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

    return { events, total: events.length };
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
          body.providerType === "api" ? (body.providerHost ?? null) : null,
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

    // PM6A: Credential/secret fields are strictly Developer-only (reserved for Wave 9).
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
        "CREDENTIALS_WAVE9_ONLY",
        "Encrypted external API credential saving is scheduled for Wave 9."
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
      };
      const res = await client.query<GatewayRow>(
        `UPDATE commerce.payment_gateways
         SET display_name = COALESCE($2, display_name),
             priority = COALESCE($3, priority),
             provider_host = CASE WHEN $4::boolean THEN $5 ELSE provider_host END,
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
