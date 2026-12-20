import { AlertCircle, Lock, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

export type UiStateMode =
  | "populated"
  | "loading"
  | "empty"
  | "validation"
  | "error"
  | "guard";

export function StatusBadge({
  tone,
  children,
}: {
  tone: "success" | "warning" | "info" | "danger" | "neutral" | "brand";
  children: ReactNode;
}) {
  const styles: Record<typeof tone, string> = {
    success:
      "text-[var(--status-success-ink)] bg-[var(--status-success-bg)]",
    warning:
      "text-[var(--status-warning-ink)] bg-[var(--status-warning-bg)]",
    info: "text-[var(--status-info-ink)] bg-[var(--status-info-bg)]",
    danger: "text-[var(--status-danger-ink)] bg-[var(--status-danger-bg)]",
    neutral:
      "text-[var(--status-neutral-ink)] bg-[var(--status-neutral-bg)]",
    brand: "text-[var(--brand-link-aa)] bg-[var(--brand-soft)]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap ${styles[tone]}`}
    >
      {children}
    </span>
  );
}

/** Fixed-height product card skeleton (1:1 studio frame + 76px text block, CLS < 0.05). */
export function ProductCardSkeleton() {
  return (
    <div
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
      aria-hidden="true"
    >
      <div className="aspect-square w-full rounded-[var(--radius-md)] skeleton-pulse" />
      <div className="h-[76px] pt-3 flex flex-col justify-between">
        <div className="space-y-1.5">
          <div className="h-3.5 w-4/5 rounded skeleton-pulse" />
          <div className="h-3.5 w-1/2 rounded skeleton-pulse" />
        </div>
        <div className="flex items-center justify-between">
          <div className="h-4 w-24 rounded skeleton-pulse" />
          <div className="h-3 w-12 rounded skeleton-pulse" />
        </div>
      </div>
    </div>
  );
}

/** Fixed-height 108px KPI card skeleton. */
export function KpiCardSkeleton() {
  return (
    <div
      className="h-[108px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex flex-col justify-between"
      aria-hidden="true"
    >
      <div className="h-3.5 w-28 rounded skeleton-pulse" />
      <div className="h-7 w-36 rounded skeleton-pulse" />
      <div className="h-3 w-20 rounded skeleton-pulse" />
    </div>
  );
}

/** Fixed-height chart card skeleton (320px desktop / 260px mobile). */
export function ChartCardSkeleton({ title }: { title?: string }) {
  return (
    <div
      className="h-[260px] lg:h-[320px] rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between"
      aria-busy="true"
      aria-label={title ? `Loading ${title}` : "Loading chart"}
    >
      <div className="flex items-center justify-between">
        <div className="h-4 w-40 rounded skeleton-pulse" />
        <div className="h-4 w-16 rounded skeleton-pulse" />
      </div>
      <div className="flex-1 mt-5 rounded-[var(--radius-md)] skeleton-pulse" />
    </div>
  );
}

/** Fixed-height admin table skeleton (48px x N rows). */
export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div
      className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
      aria-busy="true"
      aria-label="Loading table rows"
    >
      <div className="h-11 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-4 flex items-center gap-4">
        <div className="h-3 w-24 rounded skeleton-pulse" />
        <div className="h-3 w-40 rounded skeleton-pulse" />
        <div className="h-3 w-24 rounded skeleton-pulse ml-auto" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-[48px] border-b last:border-b-0 border-[var(--border-subtle)] px-4 flex items-center gap-4"
        >
          <div className="h-3.5 w-24 rounded skeleton-pulse" />
          <div className="h-3.5 w-48 rounded skeleton-pulse" />
          <div className="h-3.5 w-28 rounded skeleton-pulse hidden sm:block" />
          <div className="h-5 w-20 rounded-full skeleton-pulse ml-auto" />
        </div>
      ))}
    </div>
  );
}

export function ApiErrorBanner({
  title = "Unable to load data",
  message = "We could not reach the server. Your unsaved draft values remain safe.",
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-lg)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3">
        <AlertCircle
          className="w-5 h-5 shrink-0 mt-0.5 text-[var(--status-danger-ink)]"
          aria-hidden="true"
        />
        <div>
          <p className="text-[14px] font-semibold text-[var(--status-danger-ink)]">
            {title}
          </p>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            {message}
          </p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}

export function ValidationSummary({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/35 bg-[var(--status-danger-bg)] px-4 py-3"
    >
      <p className="text-[13px] font-semibold text-[var(--status-danger-ink)]">
        Please review {errors.length} validation issue{errors.length > 1 ? "s" : ""}:
      </p>
      <ul className="mt-1 list-disc list-inside text-[13px] text-[var(--text-secondary)] space-y-0.5">
        {errors.map((err, i) => (
          <li key={i}>{err}</li>
        ))}
      </ul>
    </div>
  );
}

export function PermissionGuardCard({
  code = "403",
  title = "Access Restricted",
  message = "Your current role does not have permission to view this resource.",
  actionLabel = "Go Back",
  onAction,
  asPageHeading = false,
}: {
  code?: string;
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  asPageHeading?: boolean;
}) {
  const HeadingTag = asPageHeading ? "h1" : "h2";
  return (
    <div
      role="alert"
      className="max-w-lg mx-auto my-8 rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-8 text-center"
    >
      <div className="w-12 h-12 rounded-full bg-[var(--brand-soft)] mx-auto flex items-center justify-center mb-4">
        <Lock
          className="w-5 h-5 text-[var(--brand-primary)]"
          aria-hidden="true"
        />
      </div>
      <span className="font-mono-num text-[12px] font-semibold text-[var(--brand-link-aa)] uppercase tracking-wider">
        HTTP {code}
      </span>
      <HeadingTag className="mt-2 text-[22px] font-bold text-[var(--text-primary)]">
        {title}
      </HeadingTag>
      <p className="mt-2 text-[14px] text-[var(--text-secondary)]">{message}</p>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-6 inline-flex items-center justify-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[14px] font-semibold transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function UiStatePreviewBar({
  value,
  onChange,
}: {
  value: UiStateMode;
  onChange: (next: UiStateMode) => void;
}) {
  const states: Array<{ id: UiStateMode; label: string }> = [
    { id: "populated", label: "Populated" },
    { id: "loading", label: "Loading" },
    { id: "empty", label: "Empty" },
    { id: "validation", label: "Validation" },
    { id: "error", label: "API Error" },
    { id: "guard", label: "403 Guard" },
  ];

  return (
    <div
      className="no-print flex flex-wrap items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px]"
      role="group"
      aria-label="Preview UI state switcher"
    >
      <span className="font-medium text-[var(--text-muted)] mr-1">
        UI State:
      </span>
      {states.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onChange(s.id)}
          aria-pressed={value === s.id}
          className={`min-h-[26px] px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
            value === s.id
              ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
          }`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
