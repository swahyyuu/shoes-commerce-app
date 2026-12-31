import type { Pool, PoolClient } from "pg";
import type { ExternalPaymentProvider } from "@aus/shared/contracts/payments";
import { decryptPii, generateNonSequentialId } from "../crypto.js";
import { AppError } from "../errors.js";
import {
  assertNoRawCardData,
  createProviderPaymentCharge,
  fetchProviderPaymentStatus,
  type PaymentFetchFn,
} from "./payment-provider.js";

export interface InitiateOrderPaymentInput {
  orderId?: string;
  orderCode: string;
  channelCode: string;
  idempotencyKey: string;
  extraPayload?: Record<string, unknown>;
}

export interface InitiateOrderPaymentResult {
  attemptId: string;
  orderId: string;
  orderCode: string;
  gatewayId: string | null;
  providerCode: string;
  channelCode: string;
  attemptStatus: "pending_payment" | "reconciliation_pending" | "paid" | "failed";
  expectedAmountIdr: number;
  feePercentSnapshot: number;
  feeFlatIdrSnapshot: number;
  providerTxId: string | null;
  maskedInstruction: Record<string, unknown>;
  expiresAt: string;
  failedOverFrom: string | null;
  message: string;
}

interface CandidateGatewayRow {
  gateway_id: string;
  code: string;
  display_name: string;
  provider_type: "api" | "manual";
  api_enabled: boolean;
  priority: number;
  config_json: Record<string, unknown> | null;
  api_key_enc: string | null;
  client_key_enc: string | null;
  provider_channel_code: string | null;
  fee_percent: string;
  fee_flat_idr: number;
  priority_override: number | null;
}

function asExternalProvider(code: string, cfg: Record<string, unknown> | null): ExternalPaymentProvider {
  const configured = typeof cfg?.provider === "string" ? cfg.provider : code;
  if (configured === "midtrans" || configured === "xendit" || configured === "doku") {
    return configured;
  }
  return "direct_gateway";
}

function numConfig(cfg: Record<string, unknown> | null, key: string, fallback: number): number {
  const v = cfg?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/**
 * Reusable order payment initiation service.
 * - Rejects raw card PAN/CVV payloads with HTTP 422 (PCI tokenization guard).
 * - Uses authoritative DB order.total_payment_idr (never trusts client amounts).
 * - When api_enabled=false on selected gateway, records a clean local/manual pending_payment snapshot.
 * - When api_enabled=true, fails over Priority #1 -> Priority #2 STRICTLY on confirmed pre-charge failure.
 * - On ambiguous timeout (AbortError / post-send reset), DOES NOT fire Priority #2; persists
 *   reconciliation_pending and performs a status lookup on Priority #1 to avoid duplicate charges.
 */
export async function initiateOrderPayment(
  pool: Pool,
  piiEncryptionKeyHex: string,
  input: InitiateOrderPaymentInput,
  opts?: { fetchFn?: PaymentFetchFn }
): Promise<InitiateOrderPaymentResult> {
  if (input.extraPayload) {
    assertNoRawCardData(input.extraPayload);
  }
  assertNoRawCardData(input);

  const existingAttempt = await pool.query<{
    id: string;
    order_id: string;
    order_code: string;
    payment_gateway_id: string | null;
    provider_code: string;
    payment_channel_code: string;
    attempt_status: InitiateOrderPaymentResult["attemptStatus"];
    expected_amount_idr: string;
    fee_percent_snapshot: string;
    fee_flat_idr_snapshot: number;
    provider_tx_id: string | null;
    masked_instruction_json: Record<string, unknown>;
    expires_at: Date | null;
  }>(
    "SELECT * FROM commerce.order_payment_attempts WHERE idempotency_key = $1 LIMIT 1",
    [input.idempotencyKey]
  );
  if (existingAttempt.rows[0]) {
    const r = existingAttempt.rows[0];
    return {
      attemptId: r.id,
      orderId: r.order_id,
      orderCode: r.order_code,
      gatewayId: r.payment_gateway_id,
      providerCode: r.provider_code,
      channelCode: r.payment_channel_code,
      attemptStatus: r.attempt_status,
      expectedAmountIdr: Number(r.expected_amount_idr),
      feePercentSnapshot: Number(r.fee_percent_snapshot),
      feeFlatIdrSnapshot: r.fee_flat_idr_snapshot,
      providerTxId: r.provider_tx_id,
      maskedInstruction: r.masked_instruction_json ?? {},
      expiresAt: (r.expires_at ?? new Date()).toISOString(),
      failedOverFrom: null,
      message: "Returned existing idempotent payment attempt",
    };
  }

  const orderRes = await pool.query<{
    id: string;
    lookup_code: string;
    total_payment_idr: string;
    payment_expires_at: Date;
    payment_reference_code: string;
    status: string;
  }>(
    `SELECT id, lookup_code, total_payment_idr::text, payment_expires_at, payment_reference_code, status
     FROM commerce.orders
     WHERE ${input.orderId ? "id = $1" : "lookup_code = $1"}
     LIMIT 1`,
    [input.orderId ?? input.orderCode]
  );
  const order = orderRes.rows[0];
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  }
  const amountIdr = Number(order.total_payment_idr);

  const candidatesRes = await pool.query<CandidateGatewayRow>(
    `SELECT g.id AS gateway_id, g.code, g.display_name, g.provider_type, g.api_enabled,
            g.priority, g.config_json, g.api_key_enc, g.client_key_enc,
            m.provider_channel_code, m.fee_percent::text, m.fee_flat_idr, m.priority_override
     FROM commerce.gateway_channel_mappings m
     INNER JOIN commerce.payment_channels c ON c.id = m.channel_id
     INNER JOIN commerce.payment_gateways g ON g.id = m.gateway_id
     WHERE c.channel_code = $1
       AND c.is_active = TRUE
       AND c.deleted_at IS NULL
       AND m.is_enabled = TRUE
       AND g.status = 'active'
       AND g.is_active = TRUE
       AND g.deleted_at IS NULL
     ORDER BY COALESCE(m.priority_override, g.priority) ASC, g.priority ASC`,
    [input.channelCode]
  );

  const candidates = candidatesRes.rows;
  if (candidates.length === 0) {
    throw new AppError(
      409,
      "PAYMENT_CHANNEL_UNAVAILABLE",
      "No active payment gateway is mapped to the selected channel."
    );
  }

  const attemptId = `pay_${generateNonSequentialId(16)}`;
  const primary = candidates[0]!;
  const expiryMinutes = numConfig(primary.config_json, "expiryMinutes", 30);
  const expiresAt =
    order.payment_expires_at ?? new Date(Date.now() + expiryMinutes * 60 * 1000);

  // Default local/manual mode (api_enabled = false): store clean local pending_payment snapshot
  if (!primary.api_enabled || primary.provider_type === "manual") {
    const maskedInstruction = {
      mode: primary.provider_type === "manual" ? "manual_bank" : "local_reference",
      referenceHint: order.payment_reference_code
        ? `••••${order.payment_reference_code.slice(-4)}`
        : null,
      channelCode: input.channelCode,
    };
    await pool.query(
      `INSERT INTO commerce.order_payment_attempts (
         id, order_id, order_code, payment_gateway_id, provider_code, payment_channel_code,
         idempotency_key, attempt_status, expected_amount_idr, fee_percent_snapshot,
         fee_flat_idr_snapshot, masked_instruction_json, expires_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_payment',$8,$9,$10,$11::jsonb,$12)`,
      [
        attemptId,
        order.id,
        order.lookup_code,
        primary.gateway_id,
        primary.code,
        input.channelCode,
        input.idempotencyKey,
        amountIdr,
        Number(primary.fee_percent),
        primary.fee_flat_idr,
        JSON.stringify(maskedInstruction),
        expiresAt.toISOString(),
      ]
    );
    return {
      attemptId,
      orderId: order.id,
      orderCode: order.lookup_code,
      gatewayId: primary.gateway_id,
      providerCode: primary.code,
      channelCode: input.channelCode,
      attemptStatus: "pending_payment",
      expectedAmountIdr: amountIdr,
      feePercentSnapshot: Number(primary.fee_percent),
      feeFlatIdrSnapshot: primary.fee_flat_idr,
      providerTxId: null,
      maskedInstruction,
      expiresAt: expiresAt.toISOString(),
      failedOverFrom: null,
      message: "Payment instruction created in local mode",
    };
  }

  // External API mode with strict non-duplicate failover
  let failedOverFrom: string | null = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (!candidate.api_enabled || candidate.provider_type === "manual") {
      if (i === 0) break;
      continue;
    }
    const provider = asExternalProvider(candidate.code, candidate.config_json);
    const timeoutMs = numConfig(candidate.config_json, "timeoutMs", 4000);
    const fallbackEnabled = candidate.config_json?.fallbackEnabled !== false;
    const apiKey = candidate.api_key_enc
      ? decryptPii(candidate.api_key_enc, piiEncryptionKeyHex)
      : "";
    const clientKey = candidate.client_key_enc
      ? decryptPii(candidate.client_key_enc, piiEncryptionKeyHex)
      : null;

    if (!apiKey) {
      if (fallbackEnabled && i + 1 < candidates.length) {
        failedOverFrom = candidate.code;
        continue;
      }
      throw new AppError(
        503,
        "PAYMENT_PROVIDER_NOT_CONFIGURED",
        "Selected payment provider is missing API credentials."
      );
    }

    const chargeRes = await createProviderPaymentCharge({
      provider,
      apiKey,
      clientKey,
      orderCode: order.lookup_code,
      idempotencyKey: input.idempotencyKey,
      channelCode: input.channelCode,
      providerChannelCode: candidate.provider_channel_code,
      amountIdr,
      expiryMinutes,
      timeoutMs,
      fetchFn: opts?.fetchFn,
    });

    if (chargeRes.outcome === "created") {
      await pool.query(
        `INSERT INTO commerce.order_payment_attempts (
           id, order_id, order_code, payment_gateway_id, provider_code, payment_channel_code,
           idempotency_key, provider_tx_id, attempt_status, expected_amount_idr,
           fee_percent_snapshot, fee_flat_idr_snapshot, masked_instruction_json, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending_payment',$9,$10,$11,$12::jsonb,$13)`,
        [
          attemptId,
          order.id,
          order.lookup_code,
          candidate.gateway_id,
          candidate.code,
          input.channelCode,
          input.idempotencyKey,
          chargeRes.providerTxId,
          amountIdr,
          Number(candidate.fee_percent),
          candidate.fee_flat_idr,
          JSON.stringify(chargeRes.maskedInstruction),
          expiresAt.toISOString(),
        ]
      );
      return {
        attemptId,
        orderId: order.id,
        orderCode: order.lookup_code,
        gatewayId: candidate.gateway_id,
        providerCode: candidate.code,
        channelCode: input.channelCode,
        attemptStatus: "pending_payment",
        expectedAmountIdr: amountIdr,
        feePercentSnapshot: Number(candidate.fee_percent),
        feeFlatIdrSnapshot: candidate.fee_flat_idr,
        providerTxId: chargeRes.providerTxId,
        maskedInstruction: chargeRes.maskedInstruction,
        expiresAt: expiresAt.toISOString(),
        failedOverFrom,
        message: failedOverFrom
          ? `Created via ${candidate.display_name} after pre-charge failover from ${failedOverFrom}`
          : chargeRes.message,
      };
    }

    if (chargeRes.outcome === "timeout") {
      // Ambiguous timeout: NEVER fire Provider #2! Persist reconciliation_pending & check #1 status.
      let reconciledStatus: InitiateOrderPaymentResult["attemptStatus"] = "reconciliation_pending";
      let resolvedTxId: string | null = null;
      const statusCheck = await fetchProviderPaymentStatus({
        provider,
        apiKey,
        clientKey,
        orderCode: order.lookup_code,
        timeoutMs,
        fetchFn: opts?.fetchFn,
      });
      if (statusCheck.ok && statusCheck.providerTxId) {
        resolvedTxId = statusCheck.providerTxId;
        const lower = (statusCheck.providerStatus ?? "").toLowerCase();
        if (lower === "settlement" || lower === "paid" || lower === "success" || (lower === "capture" && statusCheck.fraudStatus === "accept")) {
          reconciledStatus = "paid";
        } else if (lower === "pending") {
          reconciledStatus = "pending_payment";
        }
      }
      const maskedInstruction = {
        mode: "reconciliation_pending",
        provider: candidate.code,
        statusLookupOk: statusCheck.ok,
      };
      await pool.query(
        `INSERT INTO commerce.order_payment_attempts (
           id, order_id, order_code, payment_gateway_id, provider_code, payment_channel_code,
           idempotency_key, provider_tx_id, attempt_status, expected_amount_idr,
           fee_percent_snapshot, fee_flat_idr_snapshot, masked_instruction_json,
           expires_at, paid_at, failure_reason
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16)`,
        [
          attemptId,
          order.id,
          order.lookup_code,
          candidate.gateway_id,
          candidate.code,
          input.channelCode,
          input.idempotencyKey,
          resolvedTxId,
          reconciledStatus,
          amountIdr,
          Number(candidate.fee_percent),
          candidate.fee_flat_idr,
          JSON.stringify(maskedInstruction),
          expiresAt.toISOString(),
          reconciledStatus === "paid" ? new Date().toISOString() : null,
          chargeRes.message,
        ]
      );
      return {
        attemptId,
        orderId: order.id,
        orderCode: order.lookup_code,
        gatewayId: candidate.gateway_id,
        providerCode: candidate.code,
        channelCode: input.channelCode,
        attemptStatus: reconciledStatus,
        expectedAmountIdr: amountIdr,
        feePercentSnapshot: Number(candidate.fee_percent),
        feeFlatIdrSnapshot: candidate.fee_flat_idr,
        providerTxId: resolvedTxId,
        maskedInstruction,
        expiresAt: expiresAt.toISOString(),
        failedOverFrom: null,
        message: "Payment confirmation is pending reconciliation with the primary provider.",
      };
    }

    if (chargeRes.outcome === "precharge_failed" && fallbackEnabled && i + 1 < candidates.length) {
      failedOverFrom = candidate.code;
      continue;
    }

    // Terminal failure or no failover available
    await pool.query(
      `INSERT INTO commerce.order_payment_attempts (
         id, order_id, order_code, payment_gateway_id, provider_code, payment_channel_code,
         idempotency_key, attempt_status, expected_amount_idr, fee_percent_snapshot,
         fee_flat_idr_snapshot, masked_instruction_json, expires_at, failure_reason
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'failed',$8,$9,$10,'{}'::jsonb,$11,$12)`,
      [
        attemptId,
        order.id,
        order.lookup_code,
        candidate.gateway_id,
        candidate.code,
        input.channelCode,
        input.idempotencyKey,
        amountIdr,
        Number(candidate.fee_percent),
        candidate.fee_flat_idr,
        expiresAt.toISOString(),
        chargeRes.message,
      ]
    );
    return {
      attemptId,
      orderId: order.id,
      orderCode: order.lookup_code,
      gatewayId: candidate.gateway_id,
      providerCode: candidate.code,
      channelCode: input.channelCode,
      attemptStatus: "failed",
      expectedAmountIdr: amountIdr,
      feePercentSnapshot: Number(candidate.fee_percent),
      feeFlatIdrSnapshot: candidate.fee_flat_idr,
      providerTxId: null,
      maskedInstruction: {},
      expiresAt: expiresAt.toISOString(),
      failedOverFrom,
      message: chargeRes.message,
    };
  }

  throw new AppError(502, "PAYMENT_INITIATION_FAILED", "Unable to initiate payment with configured gateways.");
}

export type CanonicalPaymentEventOutcome =
  | "paid"
  | "pending"
  | "expired"
  | "failed"
  | "fraud_review"
  | "ignored";

export interface ApplyWebhookStateResult {
  processingStatus:
    | "processed_paid"
    | "processed_pending"
    | "processed_expired"
    | "processed_failed"
    | "fraud_review"
    | "amount_mismatch"
    | "ignored_stale"
    | "order_not_found";
  orderUpdated: boolean;
  attemptUpdated: boolean;
}

/**
 * Forward-only order & attempt payment state machine with exact integer amount-mismatch guard.
 * Used by both live webhook ingestion and Developer-only Safe Reprocess.
 */
export async function applyVerifiedPaymentState(
  client: PoolClient,
  input: {
    providerCode: string;
    orderCode: string | null;
    providerTxId: string | null;
    outcome: CanonicalPaymentEventOutcome;
    reportedAmountIdr: number | null;
    actorId?: string;
    actorRole?: "developer" | "system";
    ipSummary?: string;
  }
): Promise<ApplyWebhookStateResult> {
  if (!input.orderCode) {
    return { processingStatus: "order_not_found", orderUpdated: false, attemptUpdated: false };
  }

  const orderRes = await client.query<{
    id: string;
    lookup_code: string;
    status: string;
    payment_status: string;
    total_payment_idr: string;
  }>(
    `SELECT id, lookup_code, status, payment_status, total_payment_idr::text
     FROM commerce.orders
     WHERE lookup_code = $1
     FOR UPDATE`,
    [input.orderCode]
  );
  const order = orderRes.rows[0];
  if (!order) {
    return { processingStatus: "order_not_found", orderUpdated: false, attemptUpdated: false };
  }

  const expectedAmount = Number(order.total_payment_idr);
  const attemptRes = await client.query<{ id: string; attempt_status: string }>(
    `SELECT id, attempt_status
     FROM commerce.order_payment_attempts
     WHERE order_code = $1
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [order.lookup_code]
  );
  const attempt = attemptRes.rows[0];

  const isTerminalPaid =
    order.payment_status === "paid" ||
    order.payment_status === "refunded" ||
    order.status === "paid" ||
    order.status === "packing" ||
    order.status === "shipped" ||
    order.status === "delivered" ||
    order.status === "refunded";

  if (input.outcome === "ignored") {
    return { processingStatus: "ignored_stale", orderUpdated: false, attemptUpdated: false };
  }

  // Forward-only guard: never downgrade paid/refunded back to pending/failed/expired
  if (isTerminalPaid && (input.outcome === "pending" || input.outcome === "failed" || input.outcome === "expired")) {
    return { processingStatus: "ignored_stale", orderUpdated: false, attemptUpdated: false };
  }

  if (input.outcome === "fraud_review") {
    let attemptUpdated = false;
    if (attempt) {
      await client.query(
        `UPDATE commerce.order_payment_attempts
         SET attempt_status = 'fraud_review',
             provider_tx_id = COALESCE($2, provider_tx_id),
             failure_reason = 'Provider flagged transaction for fraud review',
             updated_at = NOW()
         WHERE id = $1`,
        [attempt.id, input.providerTxId]
      );
      attemptUpdated = true;
    }
    return { processingStatus: "fraud_review", orderUpdated: false, attemptUpdated };
  }

  if (input.outcome === "paid") {
    // Exact integer amount-mismatch guard: NEVER mark paid or release to packing if mismatched!
    if (
      input.reportedAmountIdr === null ||
      !Number.isFinite(input.reportedAmountIdr) ||
      Math.round(input.reportedAmountIdr) !== expectedAmount
    ) {
      let attemptUpdated = false;
      if (attempt) {
        await client.query(
          `UPDATE commerce.order_payment_attempts
           SET attempt_status = 'fraud_review',
               provider_tx_id = COALESCE($2, provider_tx_id),
               failure_reason = $3,
               updated_at = NOW()
           WHERE id = $1`,
          [
            attempt.id,
            input.providerTxId,
            `Amount mismatch: reported=${String(input.reportedAmountIdr)} expected=${expectedAmount}`,
          ]
        );
        attemptUpdated = true;
      }
      await client.query(
        `INSERT INTO ops.audit_logs (
           id, actor_id, actor_role, event_type, target_type, target_id,
           after_json, ip_summary, reason
         ) VALUES ($1,$2,$3,'PAYMENT_AMOUNT_MISMATCH','order',$4,$5::jsonb,$6,$7)`,
        [
          `aud_${generateNonSequentialId(18)}`,
          input.actorId ?? input.providerCode,
          input.actorRole ?? "system",
          order.id,
          JSON.stringify({
            provider: input.providerCode,
            orderCode: order.lookup_code,
            reportedAmountIdr: input.reportedAmountIdr,
            expectedAmountIdr: expectedAmount,
          }),
          input.ipSummary ?? "webhook",
          "Webhook reported amount did not match server order total",
        ]
      );
      return { processingStatus: "amount_mismatch", orderUpdated: false, attemptUpdated };
    }

    if (isTerminalPaid) {
      return { processingStatus: "ignored_stale", orderUpdated: false, attemptUpdated: false };
    }

    await client.query(
      `UPDATE commerce.orders
       SET status = CASE WHEN status = 'pending_payment' THEN 'paid' ELSE status END,
           payment_status = 'paid',
           paid_at = COALESCE(paid_at, NOW()),
           updated_at = NOW()
       WHERE id = $1`,
      [order.id]
    );
    let attemptUpdated = false;
    if (attempt) {
      await client.query(
        `UPDATE commerce.order_payment_attempts
         SET attempt_status = 'paid',
             provider_tx_id = COALESCE($2, provider_tx_id),
             paid_at = COALESCE(paid_at, NOW()),
             updated_at = NOW()
         WHERE id = $1`,
        [attempt.id, input.providerTxId]
      );
      attemptUpdated = true;
    }
    return { processingStatus: "processed_paid", orderUpdated: true, attemptUpdated };
  }

  if (input.outcome === "expired") {
    await client.query(
      `UPDATE commerce.orders
       SET payment_status = CASE WHEN payment_status = 'unpaid' THEN 'expired' ELSE payment_status END,
           updated_at = NOW()
       WHERE id = $1`,
      [order.id]
    );
    let attemptUpdated = false;
    if (attempt && attempt.attempt_status !== "paid") {
      await client.query(
        `UPDATE commerce.order_payment_attempts
         SET attempt_status = 'expired',
             provider_tx_id = COALESCE($2, provider_tx_id),
             updated_at = NOW()
         WHERE id = $1`,
        [attempt.id, input.providerTxId]
      );
      attemptUpdated = true;
    }
    return { processingStatus: "processed_expired", orderUpdated: true, attemptUpdated };
  }

  if (input.outcome === "failed") {
    let attemptUpdated = false;
    if (attempt && attempt.attempt_status !== "paid") {
      await client.query(
        `UPDATE commerce.order_payment_attempts
         SET attempt_status = 'failed',
             provider_tx_id = COALESCE($2, provider_tx_id),
             updated_at = NOW()
         WHERE id = $1`,
        [attempt.id, input.providerTxId]
      );
      attemptUpdated = true;
    }
    return { processingStatus: "processed_failed", orderUpdated: false, attemptUpdated };
  }

  // pending
  return { processingStatus: "processed_pending", orderUpdated: false, attemptUpdated: false };
}
