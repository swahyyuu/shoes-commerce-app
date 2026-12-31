import { useState } from "react";

const COURIER_LOGO_ASSETS: Readonly<Record<string, string>> = {
  jne: "/media/couriers/jne.webp",
  jnt: "/media/couriers/jnt.webp",
  sicepat: "/media/couriers/sicepat.webp",
  anteraja: "/media/couriers/anteraja.webp",
};

/**
 * Normalize courier code/name (case-insensitive, stripping spaces, hyphens, underscores, `&`)
 * into a canonical logo slug covering JNE, J&T, SiCepat, and AnterAja.
 */
export function normalizeCourierSlug(codeOrName: string): string {
  const compact = codeOrName
    .trim()
    .toLowerCase()
    .replace(/j\s*&\s*t/g, "jnt")
    .replace(/[\s_-]+/g, "");
  if (compact.includes("anteraja")) return "anteraja";
  if (compact.includes("sicepat")) return "sicepat";
  if (compact.includes("jnt")) return "jnt";
  if (compact.includes("jne")) return "jne";
  return compact;
}

export function resolveCourierLogoSrc(codeOrName: string): string | null {
  const slug = normalizeCourierSlug(codeOrName);
  return COURIER_LOGO_ASSETS[slug] ?? null;
}

function courierInitials(codeOrName: string): string {
  const cleaned = codeOrName.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (cleaned || "EX").slice(0, 2);
}

export interface CourierLogoProps {
  code?: string | null;
  name?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<CourierLogoProps["size"]>, string> = {
  sm: "h-6 w-14 px-1 py-0.5 text-[10px]",
  md: "h-8 w-20 px-1.5 py-0.5 text-[11px]",
  lg: "h-9 w-22 px-1.5 py-0.5 text-[11px]",
};

/**
 * Canonical courier logo pill shared by Admin Couriers and Customer Checkout / Order Detail.
 * Renders a crisp high-contrast white pill in both Light and Dark modes, with an initials
 * fallback if the courier has no asset yet or if the image emits onError.
 */
export function CourierLogo({
  code,
  name,
  size = "md",
  className = "",
}: CourierLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const label = (name || code || "Courier").trim();
  const lookup = code || name || "";
  const slug = normalizeCourierSlug(lookup);
  const src = resolveCourierLogoSrc(lookup) ?? (name && code ? resolveCourierLogoSrc(name) : null);

  if (!src || imgFailed) {
    return (
      <span
        data-testid={`courier-logo-fallback-${slug || "unknown"}`}
        aria-label={`${label} logo`}
        className={`inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-peach-soft)] font-mono font-bold text-[var(--text-primary)] shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`.trim()}
      >
        {courierInitials(code || name || "EX")}
      </span>
    );
  }

  return (
    <span
      data-testid={`courier-logo-pill-${slug}`}
      className={`inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-white shrink-0 overflow-hidden select-none ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <img
        src={src}
        alt={`${label} logo`}
        data-testid={`courier-logo-${slug}`}
        width={160}
        height={64}
        decoding="async"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-contain"
      />
    </span>
  );
}
