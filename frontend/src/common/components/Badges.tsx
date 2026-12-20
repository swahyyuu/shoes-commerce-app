export const PAYMENT_BADGES = [
  "GoPay",
  "OVO",
  "DANA",
  "BCA VA",
  "BNI VA",
  "BRI VA",
  "Mandiri VA",
  "QRIS",
  "Alfamart",
  "Indomaret",
] as const;

export const COURIER_BADGES = [
  "JNE",
  "SiCepat",
  "J&T Express",
  "AnterAja",
] as const;

export function PaymentCourierBadges({
  compact = false,
}: {
  compact?: boolean;
}) {
  const payments = compact ? PAYMENT_BADGES.slice(0, 7) : PAYMENT_BADGES;
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[11px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-2">
          Indonesian Payments (Sandbox)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {payments.map((label) => (
            <span
              key={label}
              className="inline-flex items-center px-2 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {label}
            </span>
          ))}
        </div>
      </div>
      <div>
        <p className="text-[11px] uppercase tracking-[0.06em] font-medium text-[var(--text-muted)] mb-2">
          Couriers
        </p>
        <div className="flex flex-wrap gap-1.5">
          {COURIER_BADGES.map((label) => (
            <span
              key={label}
              className="inline-flex items-center px-2 py-0.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
