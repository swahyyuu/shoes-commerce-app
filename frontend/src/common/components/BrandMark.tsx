interface BrandMarkProps {
  compact?: boolean;
  subtitle?: string;
  invertOnDarkScrim?: boolean;
}

export function BrandMark({
  compact = false,
  subtitle,
  invertOnDarkScrim = false,
}: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <img
        src="/media/brand/aus-logo.webp"
        alt={compact ? `Alpha Universal ${subtitle ?? "Sneakers"}` : ""}
        aria-hidden={compact ? undefined : true}
        width={560}
        height={406}
        decoding="async"
        className={`aus-logo-img h-8 w-auto shrink-0 ${
          invertOnDarkScrim ? "brightness-0 invert" : ""
        }`}
      />
      {compact ? (
        <span className="sr-only">
          Alpha Universal {subtitle ?? "Sneakers"}
        </span>
      ) : (
        <span className="flex flex-col leading-none">
          <span
            className={`font-display text-[17px] font-extrabold tracking-[0.04em] whitespace-nowrap ${
              invertOnDarkScrim ? "text-[#FFFDF9]" : "text-[var(--text-primary)]"
            }`}
          >
            ALPHA
          </span>
          <span
            className={`text-[9.5px] font-semibold tracking-[0.14em] uppercase mt-0.5 whitespace-nowrap ${
              invertOnDarkScrim ? "text-[#E7D8C9]" : "text-[var(--text-muted)]"
            }`}
          >
            {subtitle ? subtitle : "Universal Sneakers"}
          </span>
        </span>
      )}
    </span>
  );
}
