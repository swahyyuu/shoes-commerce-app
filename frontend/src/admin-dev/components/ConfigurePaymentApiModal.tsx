import { Activity, CheckCircle2, Lock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ExternalPaymentProvider,
  PaymentApiConfigUpdate,
  PaymentGatewayDto,
  PaymentTestResultDto,
} from "@aus/shared/contracts/payments";
import { StatusBadge } from "@common/components/States";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

const PROVIDER_OPTIONS: Array<{ value: ExternalPaymentProvider; label: string; host: string }> = [
  { value: "midtrans", label: "Midtrans", host: "https://api.midtrans.com" },
  { value: "xendit", label: "Xendit", host: "https://api.xendit.co" },
  { value: "doku", label: "DOKU", host: "https://api.doku.com" },
  { value: "direct_gateway", label: "Direct / Other Gateway", host: "Partner endpoint pending" },
];

function inferProvider(gw: PaymentGatewayDto): ExternalPaymentProvider {
  if (gw.provider) return gw.provider;
  if (gw.code === "midtrans" || gw.code === "xendit" || gw.code === "doku") return gw.code;
  return "direct_gateway";
}

function digitsOnly(raw: string): string {
  return raw.replace(/[^\d]/g, "");
}

function decimalOnly(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const parts = cleaned.split(".");
  return parts.length <= 2 ? cleaned : `${parts[0]}.${parts.slice(1).join("")}`;
}

export function ConfigurePaymentApiModal({
  gateway,
  isDeveloper,
  canTest,
  onClose,
  onSaveBasic,
  onSaveApiConfig,
  onTestConnection,
}: {
  gateway: PaymentGatewayDto | null;
  isDeveloper: boolean;
  canTest: boolean;
  onClose: () => void;
  onSaveBasic: (
    gw: PaymentGatewayDto,
    patch: { displayName?: string; description?: string }
  ) => Promise<void>;
  onSaveApiConfig: (gw: PaymentGatewayDto, payload: PaymentApiConfigUpdate) => Promise<void>;
  onTestConnection: (gw: PaymentGatewayDto) => Promise<PaymentTestResultDto>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [apiEnabled, setApiEnabled] = useState(false);
  const [provider, setProvider] = useState<ExternalPaymentProvider>("midtrans");
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [clientKey, setClientKey] = useState("");
  const [clearClientKey, setClearClientKey] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState("");
  const [clearWebhookSecret, setClearWebhookSecret] = useState(false);
  const [feeModel, setFeeModel] = useState<"fixed" | "percent" | "hybrid">("hybrid");
  const [defaultFeePercent, setDefaultFeePercent] = useState("0");
  const [defaultFeeFlatIdr, setDefaultFeeFlatIdr] = useState("0");
  const [expiryMinutes, setExpiryMinutes] = useState("30");
  const [minOrderIdr, setMinOrderIdr] = useState("1000");
  const [maxOrderIdr, setMaxOrderIdr] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("4000");
  const [fallbackEnabled, setFallbackEnabled] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<PaymentTestResultDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(gateway), onClose, ref);

  useEffect(() => {
    if (!gateway) return;
    setDisplayName(gateway.displayName);
    setDescription(gateway.description);
    setApiEnabled(gateway.apiEnabled);
    setProvider(inferProvider(gateway));
    setApiKey("");
    setClearApiKey(false);
    setClientKey("");
    setClearClientKey(false);
    setWebhookSecret("");
    setClearWebhookSecret(false);
    setFeeModel(gateway.feeModel ?? "hybrid");
    setDefaultFeePercent(String(gateway.defaultFeePercent ?? 0));
    setDefaultFeeFlatIdr(String(gateway.defaultFeeFlatIdr ?? 0));
    setExpiryMinutes(String(gateway.expiryMinutes ?? 30));
    setMinOrderIdr(String(gateway.minOrderIdr ?? 1000));
    setMaxOrderIdr(gateway.maxOrderIdr != null ? String(gateway.maxOrderIdr) : "");
    setTimeoutMs(String(gateway.timeoutMs ?? 4000));
    setFallbackEnabled(gateway.fallbackEnabled !== false);
    setTestResult(
      gateway.lastTestStatus
        ? {
            ok: gateway.lastTestStatus === "ok",
            status: gateway.lastTestStatus as PaymentTestResultDto["status"],
            latencyMs: gateway.lastTestLatencyMs ?? 0,
            message: `Last check: ${gateway.lastTestStatus}${gateway.lastTestLatencyMs != null ? ` (${gateway.lastTestLatencyMs} ms)` : ""}`,
          }
        : null
    );
    setErr(null);
  }, [gateway]);

  if (!gateway || typeof document === "undefined") return null;

  const isLive = gateway.status === "active" && gateway.isActive && !gateway.deletedAt;
  const isManual = gateway.providerType === "manual";
  const selectedMeta = PROVIDER_OPTIONS.find((p) => p.value === provider) ?? PROVIDER_OPTIONS[0]!;

  const handleSave = async () => {
    setErr(null);
    const expiryNum = Number(expiryMinutes || "30");
    const minNum = Number(minOrderIdr || "0");
    const maxNum = maxOrderIdr.trim() ? Number(maxOrderIdr) : null;
    const timeoutNum = Number(timeoutMs || "4000");
    const feePctNum = Number(defaultFeePercent || "0");
    const feeFlatNum = Number(defaultFeeFlatIdr || "0");

    if (!isManual && (expiryNum < 5 || expiryNum > 10080)) {
      setErr("Payment expiry window must be between 5 and 10080 minutes.");
      return;
    }
    if (!isManual && maxNum !== null && maxNum < minNum) {
      setErr("Max order amount must be greater than or equal to min order amount.");
      return;
    }
    if (!isManual && (timeoutNum < 500 || timeoutNum > 15000)) {
      setErr("Request timeout must be between 500 and 15000 ms.");
      return;
    }
    if (feePctNum < 0 || feePctNum > 100) {
      setErr("Fee percent must be between 0 and 100.");
      return;
    }

    setSaving(true);
    try {
      if (isDeveloper && !isManual) {
        const apiPayload: PaymentApiConfigUpdate = {
          apiEnabled,
          provider,
          expiryMinutes: Math.round(expiryNum),
          minOrderIdr: Math.round(minNum),
          maxOrderIdr: maxNum === null ? null : Math.round(maxNum),
          timeoutMs: Math.round(timeoutNum),
          fallbackEnabled,
          feeModel,
          defaultFeePercent: feePctNum,
          defaultFeeFlatIdr: Math.round(feeFlatNum),
          description: description.trim(),
          ...(clearApiKey ? { clearApiKey: true } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(clearClientKey
            ? { clearClientKey: true }
            : clientKey.trim()
              ? { clientKey: clientKey.trim() }
              : {}),
          ...(clearWebhookSecret
            ? { clearWebhookSecret: true }
            : webhookSecret.trim()
              ? { webhookSecret: webhookSecret.trim() }
              : {}),
        };
        await onSaveApiConfig(gateway, apiPayload);
      } else {
        await onSaveBasic(gateway, {
          displayName: displayName.trim(),
          description: description.trim(),
        });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save gateway configuration.");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setErr(null);
    try {
      const res = await onTestConnection(gateway);
      setTestResult(res);
    } catch (e) {
      setTestResult({
        ok: false,
        status: "upstream_error",
        latencyMs: 0,
        message: e instanceof Error ? e.message : "Connection test failed",
      });
    } finally {
      setTesting(false);
    }
  };

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={`Configure ${gateway.displayName}`}
          data-testid="configure-gateway-modal"
          className="pointer-events-auto w-full max-w-[560px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                Configure API — {gateway.displayName}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Allowlisted HTTPS adapter &amp; masked AEAD credentials
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close configure modal"
              className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {isLive && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] text-[var(--status-warning-ink)]">
              Live gateway: non-secret routing/config changes stage an{" "}
              <strong>Unpublished changes</strong> badge until re-confirmed. Secrets update immediately without appearing in staged JSON or audit logs.
            </div>
          )}

          <div className="space-y-3.5 text-[12.5px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold">Display Name</span>
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={isDeveloper && !isManual}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-70"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold">Description</span>
                <input
                  data-testid="configure-gateway-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
              </label>
            </div>

            {!isManual && (
              <>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">Enable External API</p>
                    <p className="text-[11.5px] text-[var(--text-secondary)]">
                      Default Off — keeps local checkout reference mode active until verified.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="cfg-api-enabled-toggle"
                      checked={apiEnabled}
                      disabled={!isDeveloper}
                      onChange={(e) => setApiEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                    />
                    <span className="font-semibold text-[12px]">{apiEnabled ? "On" : "Off"}</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="font-semibold">Provider Adapter (Allowlisted)</span>
                    <select
                      data-testid="cfg-provider-select"
                      value={provider}
                      disabled={!isDeveloper}
                      onChange={(e) => setProvider(e.target.value as ExternalPaymentProvider)}
                      className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-70"
                    >
                      {PROVIDER_OPTIONS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="space-y-1">
                    <span className="font-semibold block">Pinned Origin</span>
                    <div
                      data-testid="cfg-pinned-origin"
                      className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-muted)] font-mono text-[11.5px] flex items-center text-[var(--text-secondary)] truncate"
                    >
                      {selectedMeta.host}
                    </div>
                  </div>
                </div>

                {/* AEAD Credentials Section */}
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                      {isDeveloper ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-link-aa)]" aria-hidden="true" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-[var(--status-warning-ink)]" aria-hidden="true" />
                      )}
                      AEAD-Encrypted Credentials
                    </p>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      {isDeveloper ? "Developer Editable" : "Read-Only Lock"}
                    </span>
                  </div>

                  {!isDeveloper ? (
                    <p
                      data-testid="cfg-credential-lock-notice"
                      className="text-[12px] text-[var(--text-secondary)]"
                    >
                      Developer-only: API keys and webhook signing secrets can only be saved, replaced, or cleared by a Developer account.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      <SecretField
                        label="Server / Secret Key"
                        testId="cfg-api-key"
                        hasSaved={gateway.hasApiKey}
                        last4={gateway.apiKeyLast4}
                        value={apiKey}
                        cleared={clearApiKey}
                        onChange={(v) => {
                          setApiKey(v);
                          if (v) setClearApiKey(false);
                        }}
                        onToggleClear={() => {
                          setClearApiKey((c) => !c);
                          setApiKey("");
                        }}
                      />
                      <SecretField
                        label="Client / Public Key / Client-Id"
                        testId="cfg-client-key"
                        hasSaved={gateway.hasClientKey}
                        last4={gateway.clientKeyLast4}
                        value={clientKey}
                        cleared={clearClientKey}
                        onChange={(v) => {
                          setClientKey(v);
                          if (v) setClearClientKey(false);
                        }}
                        onToggleClear={() => {
                          setClearClientKey((c) => !c);
                          setClientKey("");
                        }}
                      />
                      <SecretField
                        label="Webhook Signature / Callback Secret"
                        testId="cfg-webhook-secret"
                        hasSaved={gateway.hasWebhookSecret}
                        last4={gateway.webhookSecretLast4}
                        value={webhookSecret}
                        cleared={clearWebhookSecret}
                        onChange={(v) => {
                          setWebhookSecret(v);
                          if (v) setClearWebhookSecret(false);
                        }}
                        onToggleClear={() => {
                          setClearWebhookSecret((c) => !c);
                          setWebhookSecret("");
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Fee & Routing Limits */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="block space-y-1">
                    <span className="font-semibold">Fee Model</span>
                    <select
                      value={feeModel}
                      disabled={!isDeveloper}
                      onChange={(e) => setFeeModel(e.target.value as "fixed" | "percent" | "hybrid")}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-70"
                    >
                      <option value="fixed">Fixed IDR</option>
                      <option value="percent">Percent (%)</option>
                      <option value="hybrid">Hybrid</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Fee (%)</span>
                    <input
                      inputMode="decimal"
                      value={defaultFeePercent}
                      disabled={!isDeveloper}
                      onChange={(e) => setDefaultFeePercent(decimalOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Flat Fee (IDR)</span>
                    <input
                      inputMode="numeric"
                      value={defaultFeeFlatIdr}
                      disabled={!isDeveloper}
                      onChange={(e) => setDefaultFeeFlatIdr(digitsOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label className="block space-y-1">
                    <span className="font-semibold">Expiry (min)</span>
                    <input
                      inputMode="numeric"
                      value={expiryMinutes}
                      disabled={!isDeveloper}
                      onChange={(e) => setExpiryMinutes(digitsOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Min Order (IDR)</span>
                    <input
                      inputMode="numeric"
                      value={minOrderIdr}
                      disabled={!isDeveloper}
                      onChange={(e) => setMinOrderIdr(digitsOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Max Order (IDR)</span>
                    <input
                      inputMode="numeric"
                      placeholder="No max"
                      value={maxOrderIdr}
                      disabled={!isDeveloper}
                      onChange={(e) => setMaxOrderIdr(digitsOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Timeout (ms)</span>
                    <input
                      inputMode="numeric"
                      value={timeoutMs}
                      disabled={!isDeveloper}
                      onChange={(e) => setTimeoutMs(digitsOnly(e.target.value))}
                      className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-70"
                    />
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fallbackEnabled}
                    disabled={!isDeveloper}
                    onChange={(e) => setFallbackEnabled(e.target.checked)}
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  <span>Enable pre-charge failover to next active priority provider</span>
                </label>

                {/* Connection Probe */}
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-[var(--text-primary)]">Connection Check</p>
                    {testResult ? (
                      <div
                        data-testid="cfg-test-result"
                        className="flex flex-wrap items-center gap-2 text-[11.5px]"
                      >
                        <StatusBadge tone={testResult.ok ? "success" : "warning"}>
                          {testResult.status}
                        </StatusBadge>
                        <span className="text-[var(--text-secondary)]">{testResult.message}</span>
                        {testResult.latencyMs > 0 && (
                          <span className="font-mono text-[var(--text-muted)]">
                            {testResult.latencyMs} ms
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11.5px] text-[var(--text-muted)]">Not tested yet</p>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="cfg-test-connection-btn"
                    disabled={!canTest || testing}
                    onClick={() => void handleTest()}
                    className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-none"
                  >
                    <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                    {testing ? "Testing..." : "Test Connection"}
                  </button>
                </div>
              </>
            )}
          </div>

          {err && (
            <p className="text-[12px] text-[var(--status-danger-ink)]" role="alert">
              {err}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="configure-gateway-save"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold disabled:opacity-60 cursor-pointer transition-none"
            >
              {saving ? "Saving..." : isLive ? "Stage Changes" : "Save Settings"}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

function SecretField({
  label,
  testId,
  hasSaved,
  last4,
  value,
  cleared,
  onChange,
  onToggleClear,
}: {
  label: string;
  testId: string;
  hasSaved: boolean;
  last4: string | null;
  value: string;
  cleared: boolean;
  onChange: (v: string) => void;
  onToggleClear: () => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[12px]">{label}</span>
        <div className="flex items-center gap-2 text-[11px]">
          {hasSaved && !cleared && (
            <span
              data-testid={`${testId}-masked`}
              className="font-mono text-[var(--text-muted)]"
            >
              Saved ••••{last4 ?? ""}
            </span>
          )}
          {cleared && (
            <span className="font-semibold text-[var(--status-danger-ink)]">Will Clear</span>
          )}
          {hasSaved && (
            <button
              type="button"
              data-testid={`${testId}-clear`}
              onClick={onToggleClear}
              className="text-[var(--status-danger-ink)] hover:underline cursor-pointer"
            >
              {cleared ? "Undo Clear" : "Clear"}
            </button>
          )}
        </div>
      </div>
      <input
        type="password"
        autoComplete="off"
        data-testid={`${testId}-input`}
        value={value}
        disabled={cleared}
        placeholder={hasSaved ? "Enter new value to replace" : "Paste secret value"}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px] disabled:opacity-50"
      />
    </div>
  );
}
