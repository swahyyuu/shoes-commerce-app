import type { Redis } from "ioredis";
import { AppError } from "../errors.js";

export type ShippingApiProvider = "biteship" | "rajaongkir_v2" | "direct_carrier";
export type ShippingFetchFn = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

const PROVIDER_ORIGIN_ALLOWLIST: Record<Exclude<ShippingApiProvider, "direct_carrier">, string> = {
  biteship: "https://api.biteship.com",
  rajaongkir_v2: "https://rajaongkir.komerce.id",
};

export const MIN_PROVIDER_TIMEOUT_MS = 500;
export const MAX_PROVIDER_TIMEOUT_MS = 15_000;
export const DEFAULT_PROVIDER_TIMEOUT_MS = 4_000;
export const MAX_CACHE_TTL_SECONDS = 86_400;

export function gramsToKilograms(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round(grams) / 1000;
}

export function clampTimeoutMs(ms: number | null | undefined): number {
  const raw = typeof ms === "number" && Number.isFinite(ms) ? Math.round(ms) : DEFAULT_PROVIDER_TIMEOUT_MS;
  return Math.min(MAX_PROVIDER_TIMEOUT_MS, Math.max(MIN_PROVIDER_TIMEOUT_MS, raw));
}

export function clampCacheTtlSeconds(ttl: number | null | undefined): number {
  const raw = typeof ttl === "number" && Number.isFinite(ttl) ? Math.round(ttl) : 600;
  return Math.min(MAX_CACHE_TTL_SECONDS, Math.max(0, raw));
}

export function extractLast4(secret: string): string {
  const trimmed = secret.trim();
  return trimmed.slice(-4);
}

export function maskSecretPreview(last4: string | null | undefined): string | null {
  if (!last4 || last4.trim().length === 0) return null;
  return `••••${last4.trim().slice(-4)}`;
}

/**
 * Strict SSRF guard: HTTPS only, exact origin & hostname match against hardcoded allowlist.
 * Direct carrier slot has zero outbound origin allowed until partner endpoint contracts are wired.
 */
export function assertAllowlistedProviderUrl(
  provider: ShippingApiProvider,
  rawUrl: string
): URL {
  if (provider === "direct_carrier") {
    throw new AppError(
      400,
      "DIRECT_CARRIER_NOT_CONFIGURED",
      "Direct carrier adapter requires partner credentials before outbound calls"
    );
  }
  const allowedOrigin = PROVIDER_ORIGIN_ALLOWLIST[provider];
  if (!allowedOrigin) {
    throw new AppError(400, "INVALID_PROVIDER", "Unsupported shipping API provider");
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, "SSRF_HOST_REJECTED", "Invalid shipping provider URL");
  }
  if (parsed.protocol !== "https:") {
    throw new AppError(400, "SSRF_HTTPS_REQUIRED", "Shipping API calls require HTTPS");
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

export interface NormalizedRateQuote {
  courierCode: string;
  serviceCode: string;
  serviceName: string;
  priceIdr: number;
  etd: string;
  source: "external_api" | "flat_rate";
}

export interface ExternalRatesInput {
  provider: ShippingApiProvider;
  apiKey: string | null;
  providerCourierCode: string;
  allowedServiceCodes?: string | null;
  originPostalCode?: string | null;
  originAreaId?: string | null;
  originLatitude?: number | null;
  originLongitude?: number | null;
  destinationPostalCode?: string | null;
  destinationAreaId?: string | null;
  weightGrams: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  timeoutMs?: number;
  fetchFn?: ShippingFetchFn;
}

export interface ExternalRatesResult {
  ok: boolean;
  status: "ok" | "disabled" | "not_configured" | "missing_credentials" | "upstream_error" | "timeout";
  message: string;
  latencyMs: number;
  quotes: NormalizedRateQuote[];
}

export function filterAllowedServices(
  quotes: NormalizedRateQuote[],
  allowedCsv: string | null | undefined
): NormalizedRateQuote[] {
  if (!allowedCsv || allowedCsv.trim().length === 0) return quotes;
  const allow = new Set(
    allowedCsv
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  if (allow.size === 0) return quotes;
  return quotes.filter((q) => allow.has(q.serviceCode.trim().toLowerCase()));
}

async function fetchWithTimeout(
  provider: ShippingApiProvider,
  rawUrl: string,
  init: RequestInit,
  timeoutMs: number,
  fetchFn: ShippingFetchFn
): Promise<{ response: Response; latencyMs: number }> {
  const safeUrl = assertAllowlistedProviderUrl(provider, rawUrl);
  const controller = new AbortController();
  const clamped = clampTimeoutMs(timeoutMs);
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

export async function fetchExternalRates(
  input: ExternalRatesInput
): Promise<ExternalRatesResult> {
  if (input.provider === "direct_carrier") {
    return {
      ok: false,
      status: "not_configured",
      message: "Direct carrier adapter requires partner credentials",
      latencyMs: 0,
      quotes: [],
    };
  }
  if (!input.apiKey || input.apiKey.trim().length === 0) {
    return {
      ok: false,
      status: "missing_credentials",
      message: "No API key configured",
      latencyMs: 0,
      quotes: [],
    };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const timeoutMs = clampTimeoutMs(input.timeoutMs);
  const courierCode = input.providerCourierCode.trim().toLowerCase();
  const weightGrams = Math.max(1, Math.round(input.weightGrams || 1000));

  try {
    if (input.provider === "biteship") {
      const payload: Record<string, unknown> = {
        couriers: courierCode,
        items: [
          {
            name: "Sneakers Parcel",
            description: "Retail footwear shipment",
            value: 1_000_000,
            weight: weightGrams,
            quantity: 1,
            ...(input.lengthCm ? { length: input.lengthCm } : {}),
            ...(input.widthCm ? { width: input.widthCm } : {}),
            ...(input.heightCm ? { height: input.heightCm } : {}),
          },
        ],
      };
      if (input.originAreaId) payload.origin_area_id = input.originAreaId;
      else if (input.originPostalCode) payload.origin_postal_code = Number(input.originPostalCode);
      if (typeof input.originLatitude === "number") payload.origin_latitude = input.originLatitude;
      if (typeof input.originLongitude === "number") payload.origin_longitude = input.originLongitude;
      if (input.destinationAreaId) payload.destination_area_id = input.destinationAreaId;
      else if (input.destinationPostalCode) {
        payload.destination_postal_code = Number(input.destinationPostalCode);
      }

      const { response, latencyMs } = await fetchWithTimeout(
        "biteship",
        `${PROVIDER_ORIGIN_ALLOWLIST.biteship}/v1/rates/couriers`,
        {
          method: "POST",
          headers: {
            Authorization: input.apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(payload),
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          status: "upstream_error",
          message: `Biteship returned HTTP ${response.status}`,
          latencyMs,
          quotes: [],
        };
      }
      const data = (await response.json()) as {
        pricing?: Array<{
          courier_code?: string;
          courier_service_code?: string;
          courier_service_name?: string;
          price?: number;
          duration?: string;
        }>;
      };
      const rawQuotes: NormalizedRateQuote[] = (data.pricing ?? [])
        .filter((p) => typeof p.price === "number" && Number.isFinite(p.price))
        .map((p) => ({
          courierCode: String(p.courier_code ?? courierCode).toLowerCase(),
          serviceCode: String(p.courier_service_code ?? "reg").toLowerCase(),
          serviceName: String(p.courier_service_name ?? p.courier_service_code ?? "Regular"),
          priceIdr: Math.max(0, Math.round(Number(p.price))),
          etd: String(p.duration ?? ""),
          source: "external_api",
        }));
      const filtered = filterAllowedServices(rawQuotes, input.allowedServiceCodes);
      return {
        ok: true,
        status: "ok",
        message: `Connected to Biteship (${filtered.length} service${filtered.length === 1 ? "" : "s"})`,
        latencyMs,
        quotes: filtered,
      };
    }

    // rajaongkir_v2 (Komerce V2) — x-www-form-urlencoded, weight in grams
    const form = new URLSearchParams();
    form.set("origin", input.originAreaId || input.originPostalCode || "12190");
    form.set("destination", input.destinationAreaId || input.destinationPostalCode || "12190");
    form.set("weight", String(weightGrams));
    form.set("courier", courierCode);

    const { response, latencyMs } = await fetchWithTimeout(
      "rajaongkir_v2",
      `${PROVIDER_ORIGIN_ALLOWLIST.rajaongkir_v2}/api/v1/calculate/domestic-cost`,
      {
        method: "POST",
        headers: {
          key: input.apiKey,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
      },
      timeoutMs,
      fetchFn
    );
    if (!response.ok) {
      return {
        ok: false,
        status: "upstream_error",
        message: `RajaOngkir V2 returned HTTP ${response.status}`,
        latencyMs,
        quotes: [],
      };
    }
    const data = (await response.json()) as {
      data?: Array<{
        code?: string;
        service?: string;
        description?: string;
        cost?: number;
        etd?: string;
      }>;
    };
    const rawQuotes: NormalizedRateQuote[] = (data.data ?? [])
      .filter((p) => typeof p.cost === "number" && Number.isFinite(p.cost))
      .map((p) => ({
        courierCode: String(p.code ?? courierCode).toLowerCase(),
        serviceCode: String(p.service ?? "REG").toLowerCase(),
        serviceName: String(p.description ?? p.service ?? "Regular"),
        priceIdr: Math.max(0, Math.round(Number(p.cost))),
        etd: String(p.etd ?? ""),
        source: "external_api",
      }));
    const filtered = filterAllowedServices(rawQuotes, input.allowedServiceCodes);
    return {
      ok: true,
      status: "ok",
      message: `Connected to RajaOngkir V2 (${filtered.length} service${filtered.length === 1 ? "" : "s"})`,
      latencyMs,
      quotes: filtered,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? "timeout" : "upstream_error",
      message: isAbort
        ? `Provider request timed out after ${timeoutMs} ms`
        : "Provider connection failed",
      latencyMs: timeoutMs,
      quotes: [],
    };
  }
}

export interface ExternalTrackingInput {
  provider: ShippingApiProvider;
  apiKey: string | null;
  providerCourierCode: string;
  waybillId: string;
  requireTrackingPhoneLast5?: boolean;
  recipientPhoneLast5?: string | null;
  timeoutMs?: number;
  fetchFn?: ShippingFetchFn;
}

export interface ExternalTrackingResult {
  ok: boolean;
  status: "ok" | "not_configured" | "missing_credentials" | "upstream_error" | "timeout";
  message: string;
  latencyMs: number;
  trackingStatus: string | null;
  rawSummary: Record<string, unknown> | null;
}

export async function fetchExternalTracking(
  input: ExternalTrackingInput
): Promise<ExternalTrackingResult> {
  const waybill = input.waybillId.trim();
  if (!/^[A-Za-z0-9-]{4,64}$/.test(waybill)) {
    throw new AppError(422, "INVALID_WAYBILL", "Waybill must be 4–64 alphanumeric characters.");
  }
  const phoneLast5 = input.recipientPhoneLast5?.trim() ?? "";
  if (input.requireTrackingPhoneLast5 && !/^\d{5}$/.test(phoneLast5)) {
    throw new AppError(
      422,
      "INVALID_TRACKING_PHONE_LAST5",
      "Recipient phone last 5 digits must be exactly 5 numeric digits."
    );
  }
  if (phoneLast5 && !/^\d{5}$/.test(phoneLast5)) {
    throw new AppError(
      422,
      "INVALID_TRACKING_PHONE_LAST5",
      "Recipient phone last 5 digits must be exactly 5 numeric digits."
    );
  }
  if (input.provider === "direct_carrier") {
    return {
      ok: false,
      status: "not_configured",
      message: "Direct carrier adapter requires partner credentials",
      latencyMs: 0,
      trackingStatus: null,
      rawSummary: null,
    };
  }
  if (!input.apiKey || input.apiKey.trim().length === 0) {
    return {
      ok: false,
      status: "missing_credentials",
      message: "No API key configured",
      latencyMs: 0,
      trackingStatus: null,
      rawSummary: null,
    };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const timeoutMs = clampTimeoutMs(input.timeoutMs);
  const courierCode = input.providerCourierCode.trim().toLowerCase();

  try {
    if (input.provider === "biteship") {
      const url = `${PROVIDER_ORIGIN_ALLOWLIST.biteship}/v1/trackings/${encodeURIComponent(waybill)}/couriers/${encodeURIComponent(courierCode)}`;
      const { response, latencyMs } = await fetchWithTimeout(
        "biteship",
        url,
        {
          method: "GET",
          headers: {
            Authorization: input.apiKey,
            Accept: "application/json",
          },
        },
        timeoutMs,
        fetchFn
      );
      if (!response.ok) {
        return {
          ok: false,
          status: "upstream_error",
          message: `Biteship tracking returned HTTP ${response.status}`,
          latencyMs,
          trackingStatus: null,
          rawSummary: null,
        };
      }
      const data = (await response.json()) as { status?: string; history?: unknown[] };
      return {
        ok: true,
        status: "ok",
        message: "Tracking retrieved from Biteship",
        latencyMs,
        trackingStatus: data.status ?? null,
        rawSummary: { status: data.status ?? null, historyCount: Array.isArray(data.history) ? data.history.length : 0 },
      };
    }

    const form = new URLSearchParams();
    form.set("awb", waybill);
    form.set("courier", courierCode);
    if (phoneLast5) form.set("last_phone_number", phoneLast5);

    const { response, latencyMs } = await fetchWithTimeout(
      "rajaongkir_v2",
      `${PROVIDER_ORIGIN_ALLOWLIST.rajaongkir_v2}/api/v1/track/waybill`,
      {
        method: "POST",
        headers: {
          key: input.apiKey,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
      },
      timeoutMs,
      fetchFn
    );
    if (!response.ok) {
      return {
        ok: false,
        status: "upstream_error",
        message: `RajaOngkir V2 tracking returned HTTP ${response.status}`,
        latencyMs,
        trackingStatus: null,
        rawSummary: null,
      };
    }
    const data = (await response.json()) as {
      data?: { summary?: { status?: string }; manifest?: unknown[] };
    };
    const statusText = data.data?.summary?.status ?? null;
    return {
      ok: true,
      status: "ok",
      message: "Tracking retrieved from RajaOngkir V2",
      latencyMs,
      trackingStatus: statusText,
      rawSummary: {
        status: statusText,
        manifestCount: Array.isArray(data.data?.manifest) ? data.data!.manifest.length : 0,
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? "timeout" : "upstream_error",
      message: isAbort
        ? `Tracking request timed out after ${timeoutMs} ms`
        : "Tracking request failed",
      latencyMs: timeoutMs,
      trackingStatus: null,
      rawSummary: null,
    };
  }
}

export async function testCourierApiConnection(input: {
  apiEnabled: boolean;
  provider: ShippingApiProvider | null;
  apiKey: string | null;
  providerCourierCode: string;
  originPostalCode?: string | null;
  originAreaId?: string | null;
  weightGrams?: number;
  timeoutMs?: number;
  fetchFn?: ShippingFetchFn;
}): Promise<{
  ok: boolean;
  status: "ok" | "disabled" | "not_configured" | "missing_credentials" | "upstream_error" | "timeout";
  latencyMs: number;
  message: string;
}> {
  if (!input.apiEnabled) {
    return {
      ok: false,
      status: "disabled",
      latencyMs: 0,
      message: "External API is turned off for this courier",
    };
  }
  if (!input.provider) {
    return {
      ok: false,
      status: "not_configured",
      latencyMs: 0,
      message: "No shipping API provider selected",
    };
  }
  if (input.provider === "direct_carrier") {
    return {
      ok: false,
      status: "not_configured",
      latencyMs: 0,
      message: "Direct carrier adapter requires partner credentials",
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

  const probe = await fetchExternalRates({
    provider: input.provider,
    apiKey: input.apiKey,
    providerCourierCode: input.providerCourierCode || "jne",
    originPostalCode: input.originPostalCode ?? "12190",
    originAreaId: input.originAreaId ?? null,
    destinationPostalCode: input.originPostalCode ?? "12190",
    destinationAreaId: input.originAreaId ?? null,
    weightGrams: input.weightGrams ?? 1000,
    timeoutMs: input.timeoutMs,
    fetchFn: input.fetchFn,
  });

  return {
    ok: probe.ok,
    status: probe.status,
    latencyMs: probe.latencyMs,
    message: probe.message,
  };
}

const memoryRateCache = new Map<string, { value: string; expiresAt: number }>();

export function buildRateCacheKey(parts: {
  courierId: string;
  origin: string;
  destination: string;
  weightGrams: number;
  allowedServiceCodes?: string | null;
}): string {
  const allowed = (parts.allowedServiceCodes ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(",");
  return `aus:shiprate:${parts.courierId}:${parts.origin}:${parts.destination}:${Math.round(parts.weightGrams)}:${allowed || "*"}`;
}

export async function readCachedRates(
  redis: Pick<Redis, "get"> | null | undefined,
  key: string
): Promise<NormalizedRateQuote[] | null> {
  try {
    if (redis) {
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit) as NormalizedRateQuote[];
    }
  } catch {
    // Fall back to in-memory cache if Redis is unavailable.
  }
  const mem = memoryRateCache.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    return JSON.parse(mem.value) as NormalizedRateQuote[];
  }
  if (mem) memoryRateCache.delete(key);
  return null;
}

export async function writeCachedRates(
  redis: Pick<Redis, "set"> | null | undefined,
  key: string,
  quotes: NormalizedRateQuote[],
  ttlSeconds: number
): Promise<void> {
  const ttl = clampCacheTtlSeconds(ttlSeconds);
  if (ttl <= 0) return;
  const serialized = JSON.stringify(quotes);
  try {
    if (redis) {
      await redis.set(key, serialized, "EX", ttl);
      return;
    }
  } catch {
    // Fall back to in-memory cache if Redis is unavailable.
  }
  memoryRateCache.set(key, { value: serialized, expiresAt: Date.now() + ttl * 1000 });
}

export async function resolveCourierRatesWithCacheAndFallback(input: {
  courierId: string;
  courierCode: string;
  apiEnabled: boolean;
  provider: ShippingApiProvider | null;
  apiKey: string | null;
  providerCourierCode: string;
  allowedServiceCodes?: string | null;
  originPostalCode?: string | null;
  originAreaId?: string | null;
  originLatitude?: number | null;
  originLongitude?: number | null;
  destinationPostalCode?: string | null;
  destinationAreaId?: string | null;
  weightGrams: number;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  timeoutMs?: number;
  rateCacheTtlSeconds?: number;
  fallbackToFlatRate: boolean;
  flatRateFallbackQuotes: NormalizedRateQuote[];
  redis?: Pick<Redis, "get" | "set"> | null;
  fetchFn?: ShippingFetchFn;
}): Promise<{
  ok: boolean;
  source: "external_api" | "flat_rate" | "none";
  cacheHit: boolean;
  status: string;
  message: string;
  latencyMs: number;
  quotes: NormalizedRateQuote[];
}> {
  const fallbackResult = (status: string, message: string, latencyMs = 0) =>
    input.fallbackToFlatRate
      ? {
          ok: true,
          source: "flat_rate" as const,
          cacheHit: false,
          status,
          message: `${message} — using base flat rate`,
          latencyMs,
          quotes: input.flatRateFallbackQuotes,
        }
      : {
          ok: false,
          source: "none" as const,
          cacheHit: false,
          status,
          message,
          latencyMs,
          quotes: [],
        };

  if (!input.apiEnabled) {
    return fallbackResult("disabled", "External API is turned off");
  }
  if (!input.provider || input.provider === "direct_carrier") {
    return fallbackResult(
      "not_configured",
      input.provider === "direct_carrier"
        ? "Direct carrier adapter requires partner credentials"
        : "No shipping API provider selected"
    );
  }
  if (!input.apiKey) {
    return fallbackResult("missing_credentials", "No API key configured");
  }

  const originKey = input.originAreaId || input.originPostalCode || "default";
  const destKey = input.destinationAreaId || input.destinationPostalCode || "default";
  const cacheKey = buildRateCacheKey({
    courierId: input.courierId,
    origin: originKey,
    destination: destKey,
    weightGrams: input.weightGrams,
    allowedServiceCodes: input.allowedServiceCodes,
  });

  const cached = await readCachedRates(input.redis, cacheKey);
  if (cached) {
    return {
      ok: true,
      source: "external_api",
      cacheHit: true,
      status: "ok",
      message: "Served from rate cache",
      latencyMs: 0,
      quotes: cached,
    };
  }

  const live = await fetchExternalRates({
    provider: input.provider,
    apiKey: input.apiKey,
    providerCourierCode: input.providerCourierCode || input.courierCode,
    allowedServiceCodes: input.allowedServiceCodes,
    originPostalCode: input.originPostalCode,
    originAreaId: input.originAreaId,
    originLatitude: input.originLatitude,
    originLongitude: input.originLongitude,
    destinationPostalCode: input.destinationPostalCode,
    destinationAreaId: input.destinationAreaId,
    weightGrams: input.weightGrams,
    lengthCm: input.lengthCm,
    widthCm: input.widthCm,
    heightCm: input.heightCm,
    timeoutMs: input.timeoutMs,
    fetchFn: input.fetchFn,
  });

  if (live.ok && live.quotes.length > 0) {
    await writeCachedRates(input.redis, cacheKey, live.quotes, input.rateCacheTtlSeconds ?? 600);
    return {
      ok: true,
      source: "external_api",
      cacheHit: false,
      status: live.status,
      message: live.message,
      latencyMs: live.latencyMs,
      quotes: live.quotes,
    };
  }

  return fallbackResult(live.status, live.message, live.latencyMs);
}
