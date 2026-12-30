import { Check, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { formatIdr } from "@common/format";

export interface AddToCartPopupItem {
  title: string;
  image: string;
  colorway?: string;
  sizeEu: number;
  priceIdr: number;
  qty: number;
}

interface AddToCartPopupProps {
  item: AddToCartPopupItem | null;
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
}

export function AddToCartPopup({
  item,
  onClose,
  returnFocusTo,
}: AddToCartPopupProps) {
  const continueBtnRef = useRef<HTMLButtonElement>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const isOpen = item !== null;
    if (isOpen && !prevOpenRef.current) {
      window.setTimeout(() => continueBtnRef.current?.focus(), 20);
    } else if (!isOpen && prevOpenRef.current) {
      returnFocusTo?.focus?.();
    }
    prevOpenRef.current = isOpen;
  }, [item, returnFocusTo]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  return (
    <AnimatePresence>
      {item && (
        <>
          <motion.div
            key="cart-pop-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-[#15110F]/45"
          />
          <motion.div
            key="cart-pop-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Thank you — Added to your cart"
            data-testid="add-to-cart-popup"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[420px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-5"
            style={{ boxShadow: "var(--shadow-modal)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 w-7 h-7 rounded-full bg-[var(--status-success-bg)] text-[var(--status-success-ink)] flex items-center justify-center shrink-0">
                  <Check className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-display text-[17px] font-bold leading-snug text-[var(--text-primary)]">
                    Thank you — Added to your cart
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                    Your pair is saved in your shopping cart.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close added to cart popup"
                className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-3.5 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="w-16 h-16 rounded-[var(--radius-md)] shoe-mat border border-[var(--border-subtle)] p-1.5 shrink-0 flex items-center justify-center">
                <img
                  src={item.image}
                  alt={item.title}
                  className="w-full h-full object-contain shoe-cutout-img"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[13.5px] font-bold text-[var(--text-primary)] line-clamp-2">
                  {item.title}
                </p>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {item.colorway ? `${item.colorway} · ` : ""}Size EU {item.sizeEu} · Qty {item.qty}
                </p>
                <p className="font-mono-num text-[13.5px] font-bold text-[var(--text-primary)] tabular-nums">
                  {formatIdr(item.priceIdr)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                ref={continueBtnRef}
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[13px] font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                Continue Shopping
              </button>
              <Link
                to="/cart"
                onClick={onClose}
                className="h-10 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-bold inline-flex items-center justify-center"
              >
                View Cart
              </Link>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
