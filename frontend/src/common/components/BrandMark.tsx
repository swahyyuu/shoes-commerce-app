interface BrandMarkProps {
  compact?: boolean;
  subtitle?: string;
}

export function BrandMark({ compact = false, subtitle }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          width="32"
          height="32"
          rx="8"
          fill="var(--brand-primary-aa)"
        />
        <path
          d="M7 22L12.5 9.5H15.2L20.5 22M9.6 17.5H17.8"
          stroke="var(--text-on-brand)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="24" cy="20.5" r="2.2" fill="var(--bg-surface)" />
      </svg>
      {compact ? (
        <span className="sr-only">
          Alpha Universal {subtitle ?? "Sneakers"}
        </span>
      ) : (
        <span className="flex flex-col leading-none">
          <span className="font-display text-[15px] font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
            Alpha Universal
          </span>{" "}
          <span className="text-[11px] font-medium tracking-[0.06em] uppercase text-[var(--text-muted)] mt-0.5 whitespace-nowrap">
            {subtitle ?? "Sneakers"}
          </span>
        </span>
      )}
    </span>
  );
}
