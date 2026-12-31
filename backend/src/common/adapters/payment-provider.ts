import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  PCI_RAW_CARD_FIELD_NAMES,
  type ExternalPaymentProvider,
  type PaymentTestResultDto,
} from "@aus/shared/contracts/payments";
import { AppError } from "../errors.js";

export type PaymentFetchFn = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export const PAYMENT_PROVIDER_ORIGIN_ALLOWLIST: Record<
  Exclude<ExternalPaymentProvider, "direct_gateway">,
  string
> = {
  midtrans: "https://api.midtrans.com",
  xendit: "https://api.xendit.co",
  doku: "https://api.doku.com",
};

export const MIN_PAYMENT_TIMEOUT_MS = 500;
export const MAX_PAYMENT_TIMEOUT_MS = 15_000;
export const DEFAULT_PAYMENT_TIMEOUT_MS = 4_000;
export const DOKU_MAX_TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

export function clampPaymentTimeoutMs(ms: number | null | undefined): number {
  const raw =
    typeof ms === "number" && Number.isFinite(ms)
      ? Math.round(ms)
      : DEFAULT_PAYMENT_TIMEOUT_MS;
  return Math.min(MAX_PAYMENT_TIMEOUT_MS, Math.max(MIN_PAYMENT_TIMEOUT_MS, raw));
}

export function getAllowedPaymentOrigin(provider: ExternalPaymentProvider): string | null {
  if (provider === "direct_gateway") return null;
  return PAYMENT_PROVIDER_ORIGIN_ALLOWLIST[provider] ?? null;
}

/**
 * Strict SSRF guard: HTTPS only, exact origin & hostname match against hardcoded allowlist.
 * No free-text base URL is accepted anywhere.
 */
export function assertAllowlistedPaymentUrl(
  provider: ExternalPaymentProvider,
  rawUrl: string
): URL {
  if (provider === "direct_gateway") {
    throw new AppError(
      400,
      "DIRECT_GATEWAY_NOT_CONFIGURED",
      "Direct gateway adapter awaiting partner credentials"
    );
  }
  const allowedOrigin = PAYMENT_PROVIDER_ORIGIN_ALLOWLIST[provider];
  if (!allowedOrigin) {
    throw new AppError(400, "INVALID_PAYMENT_PROVIDER", "Unsupported payment API provider");
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, "SSRF_HOST_REJECTED", "Invalid payment provider URL");
  }
  if (parsed.protocol !== "https:") {
    throw new AppError(400, "SSRF_HTTPS_REQUIRED", "Payment API calls require HTTPS");
  }
  const expected = new URL(allowedOrigin);
  if (parsed.origin !== expected.origin || parsed.hostname !== expected.hostname) {
    throw new AppError(
      400,
      "SSRF_HOST_REJECTED",
      `Target host is not in the ${provider} allowlist`
    );
  }
  return parsed;
}

/**
 * PCI Tokenization Guard: rejects any payload containing raw PAN/CVV fields.
 * Card channels accept hosted redirect or tokenized references only.
 */
export function assertNoRawCardData(payload: unknown, depth = 0): void {
  if (!payload || typeof payload !== "object" || depth > 8) return;
  if (Array.isArray(payload)) {
    for (const item of payload) assertNoRawCardData(item, depth + 1);
    return;
  }
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const normalized = key.toLowerCase();
    if (PCI_RAW_CARD_FIELD_NAMES.has(normalized)) {
      throw new AppError(
        422,
        "PCI_RAW_CARD_DATA_FORBIDDEN",
        "Raw card numbers, CVV, or expiry data cannot be submitted to this server. Use hosted checkout or a tokenized reference."
      );
    }
    if (value && typeof value === "object") {
      assertNoRawCardData(value, depth + 1);
    }
  }
}

const REDACTED_KEYS = new Set([
  "authorization",
  "x-callback-token",
  "signature",
  "server_key",
  "serverkey",
  "secret_key",
  "secretkey",
  "api_key",
  "apikey",
  "client_key",
  "clientkey",
  "webhook_secret",
  "webhooksecret",
  "email",
  "phone",
  "mobile_number",
  "customer_details",
  "payer_email",
  "recipient",
  "address",
  "shipping_address",
  "billing_address",
  ...PCI_RAW_CARD_FIELD_NAMES,
]);

/** Redact sensitive headers, credentials, card data, and customer PII before persisting webhook JSON. */
export function redactWebhookPayload(input: unknown, depth = 0): unknown {
  if (input === null || input === undefined) return input;
  if (depth > 8) return "[truncated]";
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => redactWebhookPayload(item, depth + 1));
  }
  if (typeof input !== "object") {
    return typeof input === "string" && input.length > 512 ? `${input.slice(0, 512)}…` : input;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const lower = k.toLowerCase();
    if (REDACTED_KEYS.has(lower)) {
      out[k] = "[REDACTED]";
      continue;
    }
    if (lower === "masked_card" && typeof v === "string") {
      out[k] = v.length > 4 ? `••••${v.slice(-4)}` : "••••";
      continue;
    }
    out[k] = redactWebhookPayload(v, depth + 1);
  }
  return out;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Midtrans SHA-512 verification: SHA512(order_id + status_code + gross_amount + serverKey). */
export function computeMidtransSignature(input: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}): string {
  return createHash("sha512")
    .update(`${input.orderId}${input.statusCode}${input.grossAmount}${input.serverKey}`, "utf8")
    .digest("hex");
}

export function verifyMidtransSignature(input: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
  signatureKey: string | undefined;
}): boolean {
  if (!input.serverKey || !input.signatureKey) return false;
  const expected = computeMidtransSignature(input).toLowerCase();
  const actual = input.signatureKey.trim().toLowerCase();
  return safeEqualStrings(expected, actual);
}

/** Xendit callback token verification using constant-time equality. */
export function verifyXenditCallbackToken(
  configuredToken: string | null | undefined,
  headerToken: string | undefined
): boolean {
  if (!configuredToken || !headerToken) return false;
  return safeEqualStrings(configuredToken.trim(), headerToken.trim());
}

/** DOKU SHA-256 Digest header over exact raw request body bytes. */
export function computeDokuDigest(rawBody: Buffer | string): string {
  const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  return `SHA-256=${createHash("sha256").update(buf).digest("base64")}`;
}

export function computeDokuSignature(input: {
  clientId: string;
  requestId: string;
  requestTimestamp: string;
  requestTarget: string;
  rawBody: Buffer | string;
  secretKey: string;
}): string {
  const digest = computeDokuDigest(input.rawBody);
  const component = [
    `Client-Id:${input.clientId}`,
    `Request-Id:${input.requestId}`,
    `Request-Timestamp:${input.requestTimestamp}`,
    `Request-Target:${input.requestTarget}`,
    `Digest:${digest}`,
  ].join("\n");
  const sig = createHmac("sha256", input.secretKey).update(component, "utf8").digest("base64");
  return `HMACSHA256=${sig}`;
}

export function verifyDokuSignature(input: {
  clientId: string | undefined;
  expectedClientId?: string | null;
  requestId: string | undefined;
  requestTimestamp: string | undefined;
  requestTarget: string;
  rawBody: Buffer;
  signatureHeader: string | undefined;
  secretKey: string | null | undefined;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  if (!input.secretKey || !input.clientId || !input.requestId || !input.requestTimestamp || !input.signatureHeader) {
    return { ok: false, reason: "missing_headers" };
  }
  if (input.expectedClientId && !safeEqualStrings(input.expectedClientId.trim(), input.clientId.trim())) {
    return { ok: false, reason: "client_id_mismatch" };
  }
  const tsMs = Date.parse(input.requestTimestamp);
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > DOKU_MAX_TIMESTAMP_SKEW_MS) {
    return { ok: false, reason: "stale_timestamp" };
  }
  const expected = computeDokuSignature({
    clientId: input.clientId,
    requestId: input.requestId,
    requestTimestamp: input.requestTimestamp,
    requestTarget: input.requestTarget,
    rawBody: input.rawBody,
    secretKey: input.secretKey,
  });
  return safeEqualStrings(expected, input.signatureHeader.trim())
    ? { ok: true }
    : { ok: false, reason: "signature_mismatch" };
}

async function fetchPaymentWithTimeout(
  provider: ExternalPaymentProvider,
  rawUrl: string,
  init: RequestInit,
  timeoutMs: number,
  fetchFn: PaymentFetchFn
): Promise<{ response: Response; latencyMs: number }> {
  const safeUrl = assertAllowlistedPaymentUrl(provider, rawUrl);
  const controller = new AbortController();
  const clamped = clampPaymentTimeoutMs(timeoutMs);
  const timer = setTimeout(() => controller.abort(), clamped);
  const startedAt = Date.now();
  try {
    const response = await fetchFn(safeUrl.toString(), {
      ...init,
      redirect: "error",
      signal: controller.signal,
    });
    return { response, latencyMs: Date.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

export interface CreateProviderChargeInput {
  provider: ExternalPaymentProvider;
  apiKey: string;
  clientKey?: string | null;
  orderCode: string;
  idempotencyKey: string;
  channelCode: string;
  providerChannelCode?: string | null;
  amountIdr: number;
  expiryMinutes: number;
  timeoutMs?: number;
  fetchFn?: PaymentFetchFn;
}

export interface CreateProviderChargeResult {
  ok: boolean;
  outcome: "created" | "precharge_failed" | "rejected" | "timeout" | "not_configured";
  providerTxId: string | null;
  maskedInstruction: Record<string, unknown>;
  message: string;
}

function isConfirmedPreChargeNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError") return false;
  const msg = `${err.message} ${String((err as { cause?: { code?: string } }).cause?.code ?? "")}`;
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/i.test(msg);
}

/**
 * Initiates a payment charge against an allowlisted HTTPS provider.
 * Distinguishes confirmed pre-charge failures (safe to fail over) from ambiguous timeouts
 * (MUST NOT fail over to Provider #2 — enter reconciliation_pending instead).
 */
export async function createProviderPaymentCharge(
  input: CreateProviderChargeInput
): Promise<CreateProviderChargeResult> {
  if (input.provider === "direct_gateway") {
    return {
      ok: false,
      outcome: "not_configured",
      providerTxId: null,
      maskedInstruction: {},
      message: "Direct gateway adapter awaiting partner credentials",
    };
  }
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const timeoutMs = clampPaymentTimeoutMs(input.timeoutMs);

  try {
    if (input.provider === "midtrans") {
      const auth = Buffer.from(`${input.apiKey}:`, "utf8").toString("base64");
      const { response } = await fetchPaymentWithTimeout(
        "midtrans",
        `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.midtrans}/v2/charge`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Idempotency-Key": input.idempotencyKey,
          },
          body: JSON.stringify({
            payment_type: input.providerChannelCode || input.channelCode,
            transaction_details: {
              order_id: input.orderCode,
              gross_amount: Math.round(input.amountIdr),
            },
            custom_expiry: {
              expiry_duration: input.expiryMinutes,
              unit: "minute",
            },
          }),
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          outcome: response.status >= 500 ? "precharge_failed" : "rejected",
          providerTxId: null,
          maskedInstruction: {},
          message: `Midtrans returned HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as {
        transaction_id?: string;
        redirect_url?: string;
        va_numbers?: Array<{ bank?: string; va_number?: string }>;
        actions?: Array<{ name?: string; url?: string }>;
      };
      const firstVa = data.va_numbers?.[0]?.va_number;
      return {
        ok: true,
        outcome: "created",
        providerTxId: data.transaction_id ?? null,
        maskedInstruction: {
          mode: "external_api",
          provider: "midtrans",
          ...(firstVa ? { vaHint: `••••${firstVa.slice(-4)}`, bank: data.va_numbers?.[0]?.bank } : {}),
          ...(data.redirect_url ? { redirectUrl: data.redirect_url } : {}),
          ...(data.actions?.find((a) => a.name === "generate-qr-code")?.url
            ? { qrUrl: data.actions.find((a) => a.name === "generate-qr-code")!.url }
            : {}),
        },
        message: "Midtrans payment created",
      };
    }

    if (input.provider === "xendit") {
      const auth = Buffer.from(`${input.apiKey}:`, "utf8").toString("base64");
      const { response } = await fetchPaymentWithTimeout(
        "xendit",
        `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.xendit}/v2/invoices`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "for-user-id": "",
            "Idempotency-Key": input.idempotencyKey,
          },
          body: JSON.stringify({
            external_id: input.orderCode,
            amount: Math.round(input.amountIdr),
            currency: "IDR",
            invoice_duration: input.expiryMinutes * 60,
            payment_methods: [input.providerChannelCode || input.channelCode.toUpperCase()],
          }),
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          outcome: response.status >= 500 ? "precharge_failed" : "rejected",
          providerTxId: null,
          maskedInstruction: {},
          message: `Xendit returned HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as {
        id?: string;
        invoice_url?: string;
      };
      return {
        ok: true,
        outcome: "created",
        providerTxId: data.id ?? null,
        maskedInstruction: {
          mode: "external_api",
          provider: "xendit",
          ...(data.invoice_url ? { redirectUrl: data.invoice_url } : {}),
        },
        message: "Xendit invoice created",
      };
    }

    // doku
    const target = "/checkout/v1/payment";
    const requestId = input.idempotencyKey;
    const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const rawBody = JSON.stringify({
      order: {
        invoice_number: input.orderCode,
        amount: Math.round(input.amountIdr),
      },
      payment: {
        payment_due_date: input.expiryMinutes,
      },
    });
    const signature = computeDokuSignature({
      clientId: input.clientKey ?? "",
      requestId,
      requestTimestamp,
      requestTarget: target,
      rawBody,
      secretKey: input.apiKey,
    });
    const { response } = await fetchPaymentWithTimeout(
      "doku",
      `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.doku}${target}`,
      {
        method: "POST",
        headers: {
          "Client-Id": input.clientKey ?? "",
          "Request-Id": requestId,
          "Request-Timestamp": requestTimestamp,
          Signature: signature,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: rawBody,
      },
      timeoutMs,
      fetchFn
    );
    if (!response.ok) {
      return {
        ok: false,
        outcome: response.status >= 500 ? "precharge_failed" : "rejected",
        providerTxId: null,
        maskedInstruction: {},
        message: `DOKU returned HTTP ${response.status}`,
      };
    }
    const data = (await response.json()) as {
      response?: { payment?: { url?: string }; order?: { invoice_number?: string } };
    };
    return {
      ok: true,
      outcome: "created",
      providerTxId: data.response?.order?.invoice_number ?? input.orderCode,
      maskedInstruction: {
        mode: "external_api",
        provider: "doku",
        ...(data.response?.payment?.url ? { redirectUrl: data.response.payment.url } : {}),
      },
      message: "DOKU payment created",
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        outcome: "timeout",
        providerTxId: null,
        maskedInstruction: {},
        message: `Provider request timed out after ${timeoutMs} ms`,
      };
    }
    if (isConfirmedPreChargeNetworkError(err)) {
      return {
        ok: false,
        outcome: "precharge_failed",
        providerTxId: null,
        maskedInstruction: {},
        message: "Provider unreachable before charge creation",
      };
    }
    // Ambiguous post-send connection reset -> do not fail over blindly
    return {
      ok: false,
      outcome: "timeout",
      providerTxId: null,
      maskedInstruction: {},
      message: "Provider response interrupted; reconciliation required",
    };
  }
}

export async function fetchProviderPaymentStatus(input: {
  provider: ExternalPaymentProvider;
  apiKey: string;
  clientKey?: string | null;
  orderCode: string;
  timeoutMs?: number;
  fetchFn?: PaymentFetchFn;
}): Promise<{
  ok: boolean;
  providerStatus: string | null;
  fraudStatus: string | null;
  providerTxId: string | null;
  latencyMs: number;
  message: string;
}> {
  if (input.provider === "direct_gateway") {
    return {
      ok: false,
      providerStatus: null,
      fraudStatus: null,
      providerTxId: null,
      latencyMs: 0,
      message: "Direct gateway adapter awaiting partner credentials",
    };
  }
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const timeoutMs = clampPaymentTimeoutMs(input.timeoutMs);

  try {
    if (input.provider === "midtrans") {
      const auth = Buffer.from(`${input.apiKey}:`, "utf8").toString("base64");
      const { response, latencyMs } = await fetchPaymentWithTimeout(
        "midtrans",
        `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.midtrans}/v2/${encodeURIComponent(input.orderCode)}/status`,
        {
          method: "GET",
          headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          providerStatus: null,
          fraudStatus: null,
          providerTxId: null,
          latencyMs,
          message: `Midtrans status returned HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as {
        transaction_id?: string;
        transaction_status?: string;
        fraud_status?: string;
      };
      return {
        ok: true,
        providerStatus: data.transaction_status ?? null,
        fraudStatus: data.fraud_status ?? null,
        providerTxId: data.transaction_id ?? null,
        latencyMs,
        message: "Midtrans status checked",
      };
    }

    if (input.provider === "xendit") {
      const auth = Buffer.from(`${input.apiKey}:`, "utf8").toString("base64");
      const { response, latencyMs } = await fetchPaymentWithTimeout(
        "xendit",
        `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.xendit}/v2/invoices?external_id=${encodeURIComponent(input.orderCode)}`,
        {
          method: "GET",
          headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          providerStatus: null,
          fraudStatus: null,
          providerTxId: null,
          latencyMs,
          message: `Xendit status returned HTTP ${response.status}`,
        };
      }
      const rows = (await response.json()) as Array<{ id?: string; status?: string }>;
      const first = Array.isArray(rows) ? rows[0] : undefined;
      return {
        ok: true,
        providerStatus: first?.status ?? null,
        fraudStatus: null,
        providerTxId: first?.id ?? null,
        latencyMs,
        message: "Xendit status checked",
      };
    }

    // doku
    const target = `/orders/v1/status/${encodeURIComponent(input.orderCode)}`;
    const requestId = `chk_${Date.now()}`;
    const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const signature = computeDokuSignature({
      clientId: input.clientKey ?? "",
      requestId,
      requestTimestamp,
      requestTarget: target,
      rawBody: "",
      secretKey: input.apiKey,
    });
    const { response, latencyMs } = await fetchPaymentWithTimeout(
      "doku",
      `${PAYMENT_PROVIDER_ORIGIN_ALLOWLIST.doku}${target}`,
      {
        method: "GET",
        headers: {
          "Client-Id": input.clientKey ?? "",
          "Request-Id": requestId,
          "Request-Timestamp": requestTimestamp,
          Signature: signature,
          Accept: "application/json",
        },
      },
      timeoutMs,
      fetchFn
    );
    if (!response.ok) {
      return {
        ok: false,
        providerStatus: null,
        fraudStatus: null,
        providerTxId: null,
        latencyMs,
        message: `DOKU status returned HTTP ${response.status}`,
      };
    }
    const data = (await response.json()) as {
      transaction?: { status?: string };
      order?: { invoice_number?: string };
    };
    return {
      ok: true,
      providerStatus: data.transaction?.status ?? null,
      fraudStatus: null,
      providerTxId: data.order?.invoice_number ?? input.orderCode,
      latencyMs,
      message: "DOKU status checked",
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      providerStatus: null,
      fraudStatus: null,
      providerTxId: null,
      latencyMs: timeoutMs,
      message: isAbort
        ? `Status check timed out after ${timeoutMs} ms`
        : "Status check failed",
    };
  }
}

export async function testPaymentApiConnection(input: {
  providerType: "api" | "manual";
  apiEnabled: boolean;
  provider: ExternalPaymentProvider | null;
  apiKey: string | null;
  clientKey?: string | null;
  timeoutMs?: number;
  fetchFn?: PaymentFetchFn;
}): Promise<PaymentTestResultDto> {
  if (input.providerType === "manual") {
    return {
      ok: false,
      status: "manual_only",
      latencyMs: 0,
      message: "Manual bank transfer does not use an external API",
    };
  }
  if (!input.apiEnabled) {
    return {
      ok: false,
      status: "disabled",
      latencyMs: 0,
      message: "External API is turned off for this gateway",
    };
  }
  if (!input.provider || input.provider === "direct_gateway") {
    return {
      ok: false,
      status: "not_configured",
      latencyMs: 0,
      message: "Direct gateway adapter awaiting partner credentials",
    };
  }
  if (!input.apiKey || input.apiKey.trim().length === 0) {
    return {
      ok: false,
      status: "missing_credentials",
      latencyMs: 0,
      message: "No API key configured",
    };
  }

  const probe = await fetchProviderPaymentStatus({
    provider: input.provider,
    apiKey: input.apiKey,
    clientKey: input.clientKey,
    orderCode: "AUS-HEALTHCHECK-0",
    timeoutMs: input.timeoutMs,
    fetchFn: input.fetchFn,
  });

  if (probe.ok) {
    return {
      ok: true,
      status: "ok",
      latencyMs: probe.latencyMs,
      message: `Connected to ${input.provider.toUpperCase()} (${probe.latencyMs} ms)`,
    };
  }

  const isTimeout = probe.message.toLowerCase().includes("timed out");
  return {
    ok: false,
    status: isTimeout ? "timeout" : "upstream_error",
    latencyMs: probe.latencyMs,
    message: probe.message,
  };
}
