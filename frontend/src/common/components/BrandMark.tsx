interface BrandMarkProps {
  compact?: boolean;
  subtitle?: string;
}

export function BrandMark({ compact = false, subtitle }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <svg
        width="32"
        height="24"
        viewBox="0 0 36 26"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M4.5 18.2L9.4 5.5C9.8 4.6 10.9 4.6 11.4 5.5L13.8 9.8C15.5 12.6 18.5 14.3 21.9 14.6L28.5 15.2C31.2 15.5 33 17.5 32.8 19.6C32.7 20.8 31.7 21.6 30.5 21.6H5.8C4.4 21.6 3.9 19.9 4.5 18.2Z"
          fill="var(--brand-primary-aa)"
        />
        <path
          d="M5.5 18.8H31.2"
          stroke="var(--text-on-brand)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M15.8 9.8L19.1 12.2M18.6 8.2L21.9 10.6"
          stroke="var(--text-on-brand)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
      {compact ? (
        <span className="sr-only">
          Alpha Universal {subtitle ?? "Sneakers"}
        </span>
      ) : (
        <span className="flex flex-col leading-none">
          <span className="font-display text-[17px] font-extrabold tracking-[0.04em] text-[var(--text-primary)] whitespace-nowrap">
            ALPHA
          </span>
          <span className="text-[9.5px] font-semibold tracking-[0.14em] uppercase text-[var(--text-muted)] mt-0.5 whitespace-nowrap">
            {subtitle ? subtitle : "Universal Sneakers"}
          </span>
        </span>
      )}
    </span>
  );
}
