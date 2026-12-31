import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, PlugZap, ShieldCheck } from "lucide-react";
import { StatusBadge } from "@common/components/States";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import {
  createDefaultCourierApiConfig,
  type CourierApiConfigDto,
  type OpsCourier,
  type ShippingApiProvider,
} from "../data/mockData";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { createAuditEntry } from "../services/opsApi";
import {
  formatShippingProviderLabel,
  getCourierLifecycleStatus,
} from "../utils/opsHelpers";

interface Props {
  couriers: OpsCourier[];
  onToast: (msg: string) => void;
  onError: (msg: string | null) => void;
}

const PROVIDER_OPTIONS: ReadonlyArray<{ value: ShippingApiProvider; label: string }> = [
  { value: "biteship", label: "Biteship" },
  { value: "rajaongkir_v2", label: "RajaOngkir (Komerce V2)" },
  { value: "direct_carrier", label: "Direct Carrier (JNE / J&T / AnterAja)" },
];

export function CourierExternalApiSection({ couriers, onToast, onError }: Props) {
  const {
    liveMode,
    role,
    staffUser,
    courierApiConfigs,
    saveCourierApiConfig,
    refreshCouriers,
  } = useOps();

  const isDev = role === "developer";
  const activeCouriers = couriers.filter(
    (c) => getCourierLifecycleStatus(c) !== "archived"
  );

  const [expanded, setExpanded] = useState(true);
  const [selectedCourierId, setSelectedCourierId] = useState<string>(
    activeCouriers[0]?.id ?? ""
  );
  const [config, setConfig] = useState<CourierApiConfigDto>(() => {
    const first = activeCouriers[0];
    return first
      ? courierApiConfigs[first.id] ?? createDefaultCourierApiConfig(first.id, first.courierCode)
      : createDefaultCourierApiConfig("", "");
  });

  // Ephemeral secret input buffers — never prefilled with existing secrets
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [usernameInput, setUsernameInput] = useState("");
  const [clearUsername, setClearUsername] = useState(false);
  const [secondaryInput, setSecondaryInput] = useState("");
  const [clearSecondary, setClearSecondary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    status: string;
    latencyMs: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (activeCouriers.length === 0) return;
    if (!selectedCourierId || !activeCouriers.some((c) => c.id === selectedCourierId)) {
      setSelectedCourierId(activeCouriers[0]!.id);
    }
  }, [activeCouriers, selectedCourierId]);

  useEffect(() => {
    if (!selectedCourierId) return;
    const courier = activeCouriers.find((c) => c.id === selectedCourierId);
    setApiKeyInput("");
    setClearApiKey(false);
    setUsernameInput("");
    setClearUsername(false);
    setSecondaryInput("");
    setClearSecondary(false);
    setTestResult(null);

    if (!liveMode) {
      const existing = courierApiConfigs[selectedCourierId];
      setConfig(
        existing ??
          createDefaultCourierApiConfig(selectedCourierId, courier?.courierCode ?? "")
      );
      return;
    }

    let cancelled = false;
    opsLiveApi
      .getCourierApiConfig(selectedCourierId)
      .then(({ config: loaded }) => {
        if (cancelled) return;
        const dto = loaded as unknown as CourierApiConfigDto;
        setConfig(dto);
        if (dto.lastTestStatus) {
          setTestResult({
            ok: dto.lastTestStatus === "ok",
            status: dto.lastTestStatus,
            latencyMs: dto.lastTestLatencyMs ?? 0,
            message: dto.lastTestSummary ?? "",
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setConfig(createDefaultCourierApiConfig(selectedCourierId, courier?.courierCode ?? ""));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCourierId, liveMode]);

  const selectedCourier = activeCouriers.find((c) => c.id === selectedCourierId);
  const activeProvider: ShippingApiProvider = config.provider ?? "biteship";
  const isDirectCarrier = activeProvider === "direct_carrier";

  const handleSave = async () => {
    if (!selectedCourierId) return;
    const postal = config.originPostalCode.trim();
    if (postal && !/^\d{5}$/.test(postal)) {
      onError("Origin postal code must be exactly 5 numeric digits.");
      return;
    }
    if (!Number.isInteger(config.defaultWeightGrams) || config.defaultWeightGrams <= 0) {
      onError("Default parcel weight must be a positive whole number in grams.");
      return;
    }
    if (config.requestTimeoutMs < 500 || config.requestTimeoutMs > 15_000) {
      onError("Request timeout must be between 500 and 15000 ms.");
      return;
    }
    if (config.rateCacheTtlSeconds < 0 || config.rateCacheTtlSeconds > 86_400) {
      onError("Rate cache TTL must be between 0 and 86400 seconds.");
      return;
    }

    setSaving(true);
    onError(null);
    try {
      const payload: Record<string, unknown> = {
        apiEnabled: config.apiEnabled,
        provider: activeProvider,
        providerCourierCode: config.providerCourierCode.trim() || null,
        allowedServiceCodes: config.allowedServiceCodes.trim() || null,
        originPostalCode: postal || null,
        originAreaId: config.originAreaId.trim() || null,
        originLatitude: config.originLatitude,
        originLongitude: config.originLongitude,
        defaultWeightGrams: config.defaultWeightGrams,
        defaultLengthCm: config.defaultLengthCm,
        defaultWidthCm: config.defaultWidthCm,
        defaultHeightCm: config.defaultHeightCm,
        requestTimeoutMs: config.requestTimeoutMs,
        rateCacheTtlSeconds: config.rateCacheTtlSeconds,
        requireTrackingPhoneLast5: config.requireTrackingPhoneLast5,
        fallbackToFlatRate: config.fallbackToFlatRate,
      };
      if (isDev) {
        if (clearApiKey) payload.clearApiKey = true;
        else if (apiKeyInput.trim()) payload.apiKey = apiKeyInput.trim();
        if (clearUsername) payload.clearUsernameCode = true;
        else if (usernameInput.trim()) payload.usernameCode = usernameInput.trim();
        if (clearSecondary) payload.clearSecondarySecret = true;
        else if (secondaryInput.trim()) payload.secondarySecret = secondaryInput.trim();
      }

      if (liveMode) {
        const res = await opsLiveApi.saveCourierApiConfig(selectedCourierId, payload);
        setConfig(res.config as unknown as CourierApiConfigDto);
        await refreshCouriers();
      } else if (staffUser) {
        let nextHasKey = config.hasApiKey;
        let nextKeyMasked = config.apiKeyMasked;
        if (isDev && clearApiKey) {
          nextHasKey = false;
          nextKeyMasked = null;
        } else if (isDev && apiKeyInput.trim()) {
          nextHasKey = true;
          nextKeyMasked = `••••${apiKeyInput.trim().slice(-4)}`;
        }
        let nextHasUser = config.hasUsernameCode;
        let nextUserMasked = config.usernameCodeMasked;
        if (isDev && clearUsername) {
          nextHasUser = false;
          nextUserMasked = null;
        } else if (isDev && usernameInput.trim()) {
          nextHasUser = true;
          nextUserMasked = `••••${usernameInput.trim().slice(-4)}`;
        }
        let nextHasSec = config.hasSecondarySecret;
        let nextSecMasked = config.secondarySecretMasked;
        if (isDev && clearSecondary) {
          nextHasSec = false;
          nextSecMasked = null;
        } else if (isDev && secondaryInput.trim()) {
          nextHasSec = true;
          nextSecMasked = `••••${secondaryInput.trim().slice(-4)}`;
        }
        const nextDto: CourierApiConfigDto = {
          ...config,
          provider: activeProvider,
          originPostalCode: postal,
          hasApiKey: nextHasKey,
          apiKeyMasked: nextKeyMasked,
          hasUsernameCode: nextHasUser,
          usernameCodeMasked: nextUserMasked,
          hasSecondarySecret: nextHasSec,
          secondarySecretMasked: nextSecMasked,
          updatedAt: new Date().toISOString(),
        };
        setConfig(nextDto);
        saveCourierApiConfig(
          nextDto,
          createAuditEntry(
            "couriers",
            "COURIER_API_CONFIG_UPDATED",
            staffUser,
            selectedCourier?.courierCode ?? selectedCourierId,
            "previous",
            `${nextDto.apiEnabled ? "api_enabled" : "flat_rate"}:${activeProvider}`
          )
        );
      }

      setApiKeyInput("");
      setClearApiKey(false);
      setUsernameInput("");
      setClearUsername(false);
      setSecondaryInput("");
      setClearSecondary(false);
      onToast(
        `Saved external API settings for ${selectedCourier?.courierName ?? "courier"}.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save external API settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!selectedCourierId) return;
    setTesting(true);
    onError(null);
    try {
      if (liveMode) {
        const res = await opsLiveApi.testCourierApiConnection(selectedCourierId);
        setTestResult({
          ok: res.ok,
          status: res.status,
          latencyMs: res.latencyMs,
          message: res.message,
        });
        setConfig((prev) => ({
          ...prev,
          lastTestStatus: res.status,
          lastTestLatencyMs: res.latencyMs,
          lastTestSummary: res.message,
          lastTestAt: res.checkedAt,
        }));
      } else {
        let nextResult: { ok: boolean; status: string; latencyMs: number; message: string };
        if (!config.apiEnabled) {
          nextResult = {
            ok: false,
            status: "disabled",
            latencyMs: 0,
            message: "External API is turned off for this courier",
          };
        } else if (activeProvider === "direct_carrier") {
          nextResult = {
            ok: false,
            status: "not_configured",
            latencyMs: 0,
            message: "Direct carrier adapter requires partner credentials",
          };
        } else if (!config.hasApiKey) {
          nextResult = {
            ok: false,
            status: "missing_credentials",
            latencyMs: 0,
            message: "No API key configured",
          };
        } else {
          nextResult = {
            ok: true,
            status: "ok",
            latencyMs: 142,
            message: `Connected to ${formatShippingProviderLabel(activeProvider)} (1 service)`,
          };
        }
        setTestResult(nextResult);
        if (staffUser) {
          const nextDto: CourierApiConfigDto = {
            ...config,
            lastTestStatus: nextResult.status,
            lastTestLatencyMs: nextResult.latencyMs,
            lastTestSummary: nextResult.message,
            lastTestAt: new Date().toISOString(),
          };
          setConfig(nextDto);
          saveCourierApiConfig(
            nextDto,
            createAuditEntry(
              "couriers",
              "COURIER_API_TESTED",
              staffUser,
              selectedCourier?.courierCode ?? selectedCourierId,
              "test",
              `${nextResult.status}:${nextResult.latencyMs}ms`
            )
          );
        }
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Test connection failed.");
    } finally {
      setTesting(false);
    }
  };

  const statusTone = testResult
    ? testResult.ok
      ? "success"
      : testResult.status === "disabled" || testResult.status === "not_configured"
        ? "neutral"
        : "warning"
    : "neutral";

  const statusLabel = testResult
    ? testResult.ok
      ? "Connected"
      : testResult.status === "disabled"
        ? "Disabled"
        : testResult.status === "missing_credentials"
          ? "Missing Key"
          : testResult.status === "not_configured"
            ? "Not Configured"
            : "Connection Issue"
    : "Not Tested";

  return (
    <section
      data-testid="courier-external-api-section"
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
    >
      <button
        type="button"
        data-testid="courier-api-section-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface)] cursor-pointer transition-none"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <PlugZap className="w-4 h-4 text-[var(--brand-primary-aa)] shrink-0" aria-hidden="true" />
            <h2 className="text-[15px] font-bold">
              Section B — External API Integration
            </h2>
            <StatusBadge tone={config.apiEnabled ? "info" : "neutral"}>
              {config.apiEnabled
                ? `API Enabled · ${formatShippingProviderLabel(activeProvider)}`
                : "Flat Rate (Off)"}
            </StatusBadge>
          </div>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
            Optional live rate &amp; tracking integration via allowlisted HTTPS providers. Turned off by default so approved flat-rate database tiers remain active.
          </p>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-4 border-t border-[var(--border-subtle)] space-y-5 text-[13px]">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <label className="block space-y-1">
              <span className="font-medium">Courier</span>
              <select
                data-testid="courier-api-courier-select"
                value={selectedCourierId}
                onChange={(e) => setSelectedCourierId(e.target.value)}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                {activeCouriers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.courierName} ({c.courierCode})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium">Provider</span>
              <select
                data-testid="courier-api-provider-select"
                value={activeProvider}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    provider: e.target.value as ShippingApiProvider,
                  })
                }
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              >
                {PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-between gap-3 h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <span className="font-medium text-[12.5px]">Enable External API</span>
              <button
                type="button"
                role="switch"
                aria-checked={config.apiEnabled}
                aria-label="Enable External API"
                data-testid="courier-api-enable-toggle"
                onClick={() => setConfig({ ...config, apiEnabled: !config.apiEnabled })}
                className={`relative w-10 h-6 rounded-full cursor-pointer transition-none ${
                  config.apiEnabled ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white mx-1 transition-none ${
                    config.apiEnabled ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Credentials Block (Developer-editable; masked read-only notice for Admin Manager) */}
          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                <h3 className="text-[13px] font-bold">Encrypted API Credentials</h3>
              </div>
              {!isDev && (
                <span data-testid="courier-api-readonly-notice">
                  <StatusBadge tone="warning">Read-only · Developer role required</StatusBadge>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="courier-api-key-input" className="font-medium">
                    API Key / Token
                  </label>
                  <div className="inline-flex items-center gap-2 text-[12px]">
                    <span
                      data-testid="courier-api-key-mask"
                      className="font-mono text-[var(--text-secondary)]"
                    >
                      {clearApiKey
                        ? "Will be cleared on save"
                        : config.hasApiKey && config.apiKeyMasked
                          ? `Saved: ${config.apiKeyMasked}`
                          : "Not set"}
                    </span>
                    {isDev && config.hasApiKey && !clearApiKey && (
                      <button
                        type="button"
                        data-testid="courier-api-key-clear-btn"
                        onClick={() => {
                          setClearApiKey(true);
                          setApiKeyInput("");
                        }}
                        className="h-6 px-2 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[11px] font-semibold cursor-pointer transition-none"
                      >
                        Clear
                      </button>
                    )}
                    {isDev && clearApiKey && (
                      <button
                        type="button"
                        onClick={() => setClearApiKey(false)}
                        className="h-6 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] text-[11px] font-semibold cursor-pointer transition-none"
                      >
                        Undo
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id="courier-api-key-input"
                  type="password"
                  autoComplete="new-password"
                  disabled={!isDev || clearApiKey}
                  data-testid="courier-api-key-input"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    isDev
                      ? config.hasApiKey
                        ? "Enter new key to replace existing encrypted value"
                        : "Paste provider API key / token"
                      : "Masked — Developer access required to modify"
                  }
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12.5px] disabled:opacity-60"
                />
              </div>

              {isDirectCarrier && (
                <>
                  <div className="space-y-1.5" data-testid="courier-api-username-group">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="courier-api-username-input" className="font-medium">
                        Username / Branch / Customer Code
                      </label>
                      <span
                        data-testid="courier-api-username-mask"
                        className="font-mono text-[12px] text-[var(--text-secondary)]"
                      >
                        {clearUsername
                          ? "Will clear"
                          : config.hasUsernameCode && config.usernameCodeMasked
                            ? `Saved: ${config.usernameCodeMasked}`
                            : "Not set"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="courier-api-username-input"
                        type="password"
                        autoComplete="new-password"
                        disabled={!isDev || clearUsername}
                        data-testid="courier-api-username-input"
                        value={usernameInput}
                        onChange={(e) => setUsernameInput(e.target.value)}
                        placeholder={isDev ? "Optional branch / customer code" : "Masked"}
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12.5px] disabled:opacity-60"
                      />
                      {isDev && config.hasUsernameCode && !clearUsername && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearUsername(true);
                            setUsernameInput("");
                          }}
                          className="h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[11.5px] font-semibold cursor-pointer transition-none"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5" data-testid="courier-api-secondary-group">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="courier-api-secondary-input" className="font-medium">
                        Secondary Secret Key / Access Key ID
                      </label>
                      <span
                        data-testid="courier-api-secondary-mask"
                        className="font-mono text-[12px] text-[var(--text-secondary)]"
                      >
                        {clearSecondary
                          ? "Will clear"
                          : config.hasSecondarySecret && config.secondarySecretMasked
                            ? `Saved: ${config.secondarySecretMasked}`
                            : "Not set"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="courier-api-secondary-input"
                        type="password"
                        autoComplete="new-password"
                        disabled={!isDev || clearSecondary}
                        data-testid="courier-api-secondary-input"
                        value={secondaryInput}
                        onChange={(e) => setSecondaryInput(e.target.value)}
                        placeholder={isDev ? "Optional secondary secret / access key" : "Masked"}
                        className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12.5px] disabled:opacity-60"
                      />
                      {isDev && config.hasSecondarySecret && !clearSecondary && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearSecondary(true);
                            setSecondaryInput("");
                          }}
                          className="h-10 px-2.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[11.5px] font-semibold cursor-pointer transition-none"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Routing, Origin, Dimensions & Guardrails */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="block space-y-1">
              <span className="font-medium">Provider Courier Code</span>
              <input
                data-testid="courier-api-provider-code-input"
                value={config.providerCourierCode}
                onChange={(e) =>
                  setConfig({ ...config, providerCourierCode: e.target.value })
                }
                placeholder="e.g., jne, jnt, sicepat"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Allowed Service Code(s)</span>
              <input
                data-testid="courier-api-allowed-services-input"
                value={config.allowedServiceCodes}
                onChange={(e) =>
                  setConfig({ ...config, allowedServiceCodes: e.target.value })
                }
                placeholder="e.g., reg, yes"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Store Origin Postal Code</span>
              <input
                data-testid="courier-api-origin-postal-input"
                {...numericInputProps}
                maxLength={5}
                value={config.originPostalCode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    originPostalCode: sanitizeNumericInput(e.target.value).slice(0, 5),
                  })
                }
                placeholder="12190"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Origin Area / Subdistrict ID</span>
              <input
                data-testid="courier-api-origin-area-input"
                value={config.originAreaId}
                onChange={(e) => setConfig({ ...config, originAreaId: e.target.value })}
                placeholder="Optional provider area ID"
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium">Default Weight (grams)</span>
              <input
                data-testid="courier-api-weight-input"
                {...numericInputProps}
                value={String(config.defaultWeightGrams)}
                onChange={(e) => {
                  const d = sanitizeNumericInput(e.target.value);
                  setConfig({ ...config, defaultWeightGrams: d ? Number(d) : 0 });
                }}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Parcel L × W × H (cm)</span>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  aria-label="Parcel length cm"
                  {...numericInputProps}
                  value={config.defaultLengthCm ? String(config.defaultLengthCm) : ""}
                  onChange={(e) => {
                    const d = sanitizeNumericInput(e.target.value);
                    setConfig({ ...config, defaultLengthCm: d ? Number(d) : null });
                  }}
                  placeholder="L"
                  className="w-full h-10 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
                <input
                  aria-label="Parcel width cm"
                  {...numericInputProps}
                  value={config.defaultWidthCm ? String(config.defaultWidthCm) : ""}
                  onChange={(e) => {
                    const d = sanitizeNumericInput(e.target.value);
                    setConfig({ ...config, defaultWidthCm: d ? Number(d) : null });
                  }}
                  placeholder="W"
                  className="w-full h-10 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
                <input
                  aria-label="Parcel height cm"
                  {...numericInputProps}
                  value={config.defaultHeightCm ? String(config.defaultHeightCm) : ""}
                  onChange={(e) => {
                    const d = sanitizeNumericInput(e.target.value);
                    setConfig({ ...config, defaultHeightCm: d ? Number(d) : null });
                  }}
                  placeholder="H"
                  className="w-full h-10 px-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
                />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Request Timeout (ms)</span>
              <input
                data-testid="courier-api-timeout-input"
                {...numericInputProps}
                value={String(config.requestTimeoutMs)}
                onChange={(e) => {
                  const d = sanitizeNumericInput(e.target.value);
                  setConfig({ ...config, requestTimeoutMs: d ? Number(d) : 0 });
                }}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Rate Cache TTL (seconds)</span>
              <input
                data-testid="courier-api-cache-ttl-input"
                {...numericInputProps}
                value={String(config.rateCacheTtlSeconds)}
                onChange={(e) => {
                  const d = sanitizeNumericInput(e.target.value);
                  setConfig({ ...config, rateCacheTtlSeconds: d ? Number(d) : 0 });
                }}
                className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="inline-flex items-center gap-2.5 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                data-testid="courier-api-phone-last5-toggle"
                checked={config.requireTrackingPhoneLast5}
                onChange={(e) =>
                  setConfig({ ...config, requireTrackingPhoneLast5: e.target.checked })
                }
                className="w-4 h-4 accent-[var(--brand-primary-aa)]"
              />
              <span>Require last 5 digits of recipient phone for tracking</span>
            </label>
            <label className="inline-flex items-center gap-2.5 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                data-testid="courier-api-fallback-toggle"
                checked={config.fallbackToFlatRate}
                onChange={(e) =>
                  setConfig({ ...config, fallbackToFlatRate: e.target.checked })
                }
                className="w-4 h-4 accent-[var(--brand-primary-aa)]"
              />
              <span>Use base flat rate if API call fails</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="courier-api-save-btn"
                disabled={saving}
                onClick={() => void handleSave()}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-60 transition-none"
              >
                {saving ? "Saving..." : "Save External API Config"}
              </button>
              <button
                type="button"
                data-testid="courier-api-test-btn"
                disabled={testing}
                onClick={() => void handleTestConnection()}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer disabled:opacity-60 transition-none"
              >
                {testing ? "Testing..." : "Test Connection"}
              </button>
            </div>

            {testResult && (
              <div
                data-testid="courier-api-test-result"
                className="flex flex-wrap items-center gap-2 text-[12px]"
              >
                <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {testResult.latencyMs} ms
                </span>
                <span className="text-[var(--text-secondary)]">{testResult.message}</span>
              </div>
            )}
          </div>

          <p className="text-[11.5px] text-[var(--text-muted)]">
            Customer-facing checkout visibility remains controlled from{" "}
            <span className="font-mono">/admin/couriers</span>. Webhooks, pickup booking, and automated AWB creation stay out of scope.
          </p>
        </div>
      )}
    </section>
  );
}
