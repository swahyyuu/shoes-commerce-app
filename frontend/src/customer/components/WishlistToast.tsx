import { Heart, X } from "lucide-react";

interface WishlistToastProps {
  message: string | null;
  onDismiss: () => void;
}

/** Accessible wishlist feedback toast with instant transition-none mount safety. */
export function WishlistToast({ message, onDismiss }: WishlistToastProps) {
  if (!message) return null;
  const isAdded = message === "Added to Wishlist";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="wishlist-toast"
      className="no-print transition-none fixed bottom-5 left-1/2 -translate-x-1/2 z-50 inline-flex items-center gap-2.5 max-w-[calc(100vw-2rem)] rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[13px] font-semibold text-[var(--text-primary)]"
      style={{ boxShadow: "var(--shadow-modal)" }}
    >
      <Heart
        className="w-4 h-4 shrink-0"
        fill={isAdded ? "var(--brand-primary)" : "none"}
        stroke={isAdded ? "var(--brand-primary)" : "currentColor"}
        aria-hidden="true"
      />
      <span className="whitespace-nowrap">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss wishlist notification"
        className="ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
