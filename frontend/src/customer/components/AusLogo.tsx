interface AusLogoProps {
  size?: "header" | "footer" | "auth";
  lightBg?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AusLogoProps["size"]>, string> = {
  header: "h-9 sm:h-11",
  footer: "h-12 sm:h-14",
  auth: "h-10 sm:h-11",
};

export function AusLogo({
  size = "header",
  lightBg = false,
  className = "",
}: AusLogoProps) {
  return (
    <img
      src="/media/brand/aus-logo.webp"
      alt="Alpha Universal Sneakers"
      width={560}
      height={406}
      decoding="async"
      className={`aus-logo-img select-none shrink-0 ${
        lightBg ? "aus-logo-light-bg" : ""
      } ${SIZE_CLASSES[size]} ${className}`.trim()}
    />
  );
}
