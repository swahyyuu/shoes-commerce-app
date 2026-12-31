import { ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  PaymentFeeBearer,
  PaymentSettlementEstimateDto,
  PaymentSettlementRuleDto,
  PaymentSettlementRuleUpdate,
} from "@aus/shared/contracts/payments";
import { formatIdr } from "@aus/shared/utils/format";
import { useDialogFocusTrap } from "./useDialogFocusTrap";

function digitsOnly(raw: string): string {
  return raw.replace(/[^\d]/g, "");
}

export function SettlementRulesDrawer({
  open,
  canEdit,
  rule,
  estimate,
  onClose,
  onSave,
}: {
  open: boolean;
  canEdit: boolean;
  rule: PaymentSettlementRuleDto;
  estimate?: PaymentSettlementEstimateDto;
  onClose: () => void;
  onSave: (payload: PaymentSettlementRuleUpdate) => Promise<void>;
}) {
  const [cycleDays, setCycleDays] = useState(String(rule.settlementCycleDays));
  const [label, setLabel] = useState(rule.settlementLabel);
  const [cutoffHour, setCutoffHour] = useState(String(rule.cutoffHourWib));
  const [feeBearer, setFeeBearer] = useState<PaymentFeeBearer>(
    rule.feeBearer === "customer_non_restricted" ? "customer_non_restricted" : "merchant"
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);

  useEffect(() => {
    if (!open) return;
    setCycleDays(String(rule.settlementCycleDays));
    setLabel(rule.settlementLabel);
    setCutoffHour(String(rule.cutoffHourWib));
    setFeeBearer(
      rule.feeBearer === "customer_non_restricted" ? "customer_non_restricted" : "merchant"
    );
    setErr(null);
  }, [open, rule]);

  if (!open || typeof document === "undefined") return null;

  const handleSave = async () => {
    setErr(null);
    const days = Number(cycleDays);
    const cutoff = Number(cutoffHour);
    const trimmedLabel = label.trim();

    if (!Number.isInteger(days) || days < 1 || days > 7) {
      setErr("Settlement cycle must be an integer between 1 and 7 days.");
      return;
    }
    if (trimmedLabel.length < 2 || trimmedLabel.length > 60) {
      setErr("Settlement label must be between 2 and 60 characters.");
      return;
    }
    if (!Number.isInteger(cutoff) || cutoff < 0 || cutoff > 23) {
      setErr("Daily cut-off hour (WIB) must be between 0 and 23.");
      return;
    }

    setSaving(true);
    try {
      await onSave({
        baseCurrency: "IDR",
        settlementCycleDays: days,
        settlementLabel: trimmedLabel,
        cutoffHourWib: cutoff,
        feeBearer,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save settlement rules.");
    } finally {
      setSaving(false);
    }
  };

  const est = estimate ?? {
    paidOrderCount: 0,
    grossPaidIdr: 0,
    estimatedFeeIdr: 0,
    estimatedNetPayoutIdr: 0,
  };

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Settlement Rules"
        data-testid="payments-settlement-drawer"
        className="fixed inset-y-0 right-0 z-[85] w-full max-w-[440px] border-l border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 flex flex-col gap-5 overflow-y-auto transition-none"
        style={{ boxShadow: "var(--shadow-modal)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-bold text-[var(--text-primary)]">Settlement Rules</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              {canEdit
                ? "Configurable settlement policy & live payout estimate"
                : "Read-only settlement policy summary"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settlement Rules drawer"
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-[13px]">
          <div className="flex justify-between items-center py-2 border-b border-[var(--border-subtle)]">
            <span className="text-[var(--text-secondary)]">Base Currency (Fixed)</span>
            <span className="font-mono font-semibold text-[var(--text-primary)]">IDR (Rp)</span>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-semibold">Settlement Cycle Days (1–7)</span>
            <input
              inputMode="numeric"
              data-testid="settlement-cycle-input"
              disabled={!canEdit}
              value={cycleDays}
              onChange={(e) => setCycleDays(digitsOnly(e.target.value))}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-65"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-semibold">Settlement Label (max 60 chars)</span>
            <input
              maxLength={60}
              data-testid="settlement-label-input"
              disabled={!canEdit}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-65"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-semibold">Daily Cut-Off Hour (WIB, 0–23)</span>
            <input
              inputMode="numeric"
              data-testid="settlement-cutoff-input"
              disabled={!canEdit}
              value={cutoffHour}
              onChange={(e) => setCutoffHour(digitsOnly(e.target.value))}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-65"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-semibold">Fee Bearer</span>
            <select
              data-testid="settlement-fee-bearer"
              disabled={!canEdit}
              value={feeBearer}
              onChange={(e) => setFeeBearer(e.target.value as PaymentFeeBearer)}
              className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-65"
            >
              <option value="merchant">Merchant (Recommended Default)</option>
              <option value="customer_non_restricted">Customer (Non-restricted methods only)</option>
            </select>
          </label>
        </div>

        {/* Surcharge compliance note */}
        <div
          data-testid="settlement-surcharge-note"
          className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] p-3 text-[12px] text-[var(--status-warning-ink)]"
        >
          <ShieldCheck className="w-4 h-4 mb-1" aria-hidden="true" />
          Indonesian QRIS and card network regulations restrict passing payment surcharges to buyers. Keep Merchant as the default fee bearer for QRIS and card channels.
        </div>

        {/* Live Estimated Net-Payout Breakdown */}
        <div
          data-testid="settlement-estimate-card"
          className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5 text-[12.5px]"
        >
          <p className="font-bold text-[var(--text-primary)]">Estimated Net Payout Summary</p>
          <dl className="space-y-1.5">
            <div className="flex justify-between">
              <dt className="text-[var(--text-secondary)]">Paid Orders</dt>
              <dd className="font-mono font-semibold">{est.paidOrderCount}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-secondary)]">Gross Paid</dt>
              <dd className="font-mono font-semibold">{formatIdr(est.grossPaidIdr)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-secondary)]">Estimated Gateway Fees</dt>
              <dd className="font-mono text-[var(--status-danger-ink)]">
                − {formatIdr(est.estimatedFeeIdr)}
              </dd>
            </div>
            <div className="pt-2 border-t border-[var(--border-subtle)] flex justify-between text-[13.5px]">
              <dt className="font-bold text-[var(--text-primary)]">Net Estimated Payout</dt>
              <dd className="font-mono font-bold text-[var(--status-success-ink)]">
                {formatIdr(est.estimatedNetPayoutIdr)}
              </dd>
            </div>
          </dl>
          <p className="text-[11px] text-[var(--text-muted)]">
            Estimation only — bank payout disbursal is handled externally via your gateway dashboard.
          </p>
        </div>

        {err && (
          <p className="text-[12px] text-[var(--status-danger-ink)]" role="alert">
            {err}
          </p>
        )}

        <div className="flex justify-end gap-2 mt-auto">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none"
          >
            Close
          </button>
          {canEdit && (
            <button
              type="button"
              data-testid="settlement-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold disabled:opacity-60 cursor-pointer transition-none"
            >
              {saving ? "Saving..." : "Save Settlement Rules"}
            </button>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
