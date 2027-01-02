import { Heart, Plus, Star } from "lucide-react";
import { motion } from "motion/react";
import { Link } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import { buildProductPath, formatIdr } from "@common/format";
import { getPriceDisplay, getProductPriceRange } from "@aus/shared/utils/format";

export type EditorialBadgeKind = "limited" | "trending" | "new" | "restocked";

const BADGE_CONFIG: Record<EditorialBadgeKind, { label: string; ink: string; bg: string }> = {
  limited: { label: "Limited Drop", ink: "var(--pill-limited-ink)", bg: "var(--pill-limited-bg)" },
  trending: { label: "Trending", ink: "var(--pill-trending-ink)", bg: "var(--pill-trending-bg)" },
  new: { label: "New Arrival", ink: "var(--pill-new-ink)", bg: "var(--pill-new-bg)" },
  restocked: { label: "Restocked", ink: "var(--pill-restocked-ink)", bg: "var(--pill-restocked-bg)" },
};

const COLOR_HEX_MAP: Record<string, string> = {
  black: "#1F1612",
  white: "#EDE5D8",
  cream: "#E5D3B3",
  gum: "#B08252",
  green: "#2F6F4E",
  navy: "#1F3557",
  blue: "#3B66A8",
  red: "#C41630",
  crimson: "#C41630",
  pink: "#C95A7B",
  grey: "#7D746D",
  gray: "#7D746D",
  silver: "#A8A29E",
  brown: "#6F4E37",
  tan: "#C29B61",
  gold: "#C98212",
  yellow: "#D4A017",
};

function swatchColor(label: string, idx: number): string {
  const lower = label.toLowerCase();
  for (const [key, hex] of Object.entries(COLOR_HEX_MAP)) {
    if (lower.includes(key)) return hex;
  }
  const fallbacks = ["#1F1612", "#C41630", "#B08252", "#4A5B7C"];
  return fallbacks[idx % fallbacks.length]!;
}

interface ProductCardProps {
  product: Product;
  wishlisted?: boolean;
  onToggleWishlist?: (productId: string) => void;
  onQuickAdd?: (product: Product) => void;
  editorialBadge?: EditorialBadgeKind;
  compact?: boolean;
}

export function ProductCard({
  product,
  wishlisted = false,
  onToggleWishlist,
  onQuickAdd,
  editorialBadge,
  compact = false,
}: ProductCardProps) {
  const firstVariant = product.variants[0];
  const { minPriceIdr: minPrice, hasPriceRange } = getProductPriceRange(product.variants);
  const matchingVariant =
    product.variants.find((v) => (v.salePriceIdr ?? v.priceIdr) === minPrice) ?? firstVariant;
  const priceDisplay = getPriceDisplay({
    priceIdr: matchingVariant?.priceIdr ?? minPrice,
    salePriceIdr: matchingVariant?.salePriceIdr ?? null,
    compareAtPriceIdr: product.compareAtPriceIdr ?? null,
  });
  const isOnSale = priceDisplay.hasDiscount;
  const discountPct = priceDisplay.discountPercent;

  const path = buildProductPath(
    product.brandOrigin,
    product.seoSlug,
    product.publicIds.idA,
    product.publicIds.idB
  );

  const originLabel = product.brandOrigin === "local" ? "Local" : "Imported";
  const genderLabel = product.gender.charAt(0).toUpperCase() + product.gender.slice(1);

  const uniqueColorways = Array.from(new Set(product.variants.map((v) => v.colorway))).slice(0, 4);
  const badge = editorialBadge ? BADGE_CONFIG[editorialBadge] : null;

  return (
    <motion.article
      whileHover={{ y: -2 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className="group relative flex flex-col h-full flex-1 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] card-caption-tint hover:border-[var(--border-strong)] transition-colors overflow-hidden"
    >
      <Link
        to={path}
        data-testid="product-card-image-well"
        className={`relative w-full overflow-hidden shoe-mat border-b border-[var(--border-subtle)] flex items-center justify-center ${
          compact ? "aspect-[4/3] p-4" : "aspect-square p-5"
        }`}
      >
        <img
          src={product.images[0]}
          alt={product.name}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-contain shoe-cutout-img group-hover:scale-[1.04] transition-transform duration-200"
        />
        {badge ? (
          <span
            className="absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold leading-tight"
            style={{ color: badge.ink, backgroundColor: badge.bg }}
          >
            {badge.label}
          </span>
        ) : isOnSale && discountPct > 0 ? (
          <span className="absolute top-2.5 right-2.5 rounded-full bg-[var(--brand-primary-aa)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--text-on-brand)] font-mono-num">
            -{discountPct}%
          </span>
        ) : null}
        {!compact && (
          <span className="absolute top-2.5 left-2.5 inline-flex items-center rounded-full bg-[var(--bg-elevated)]/92 border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            {originLabel} · {genderLabel}
          </span>
        )}
      </Link>

      <div
        data-testid="product-card-caption"
        className="card-caption-tint p-3.5 flex-1 flex flex-col justify-between gap-2.5"
      >
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)] truncate">
              {product.brand}
            </p>
            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums shrink-0">
              <Star className="w-3 h-3 text-[#C98212]" fill="#C98212" aria-hidden="true" />
              {product.ratingAvg.toFixed(1)}
            </span>
          </div>
          <Link to={path} className="block">
            <h3 className="text-[14px] font-semibold leading-snug text-[var(--text-primary)] line-clamp-2 min-h-[2.75rem] group-hover:text-[var(--brand-link-aa)] transition-colors">
              {product.name}
            </h3>
          </Link>
        </div>

        <div className="mt-auto flex items-end justify-between gap-2 pt-0.5">
          <div className="flex flex-col leading-tight min-w-0">
            <span
              data-testid="product-card-price"
              className="font-mono-num text-[14px] font-bold text-[var(--text-primary)] tabular-nums"
            >
              {hasPriceRange ? `From ${formatIdr(priceDisplay.currentPriceIdr)}` : formatIdr(priceDisplay.currentPriceIdr)}
            </span>
            <span className="inline-flex items-center gap-1.5 mt-0.5 min-h-[1.125rem]">
              {priceDisplay.hasDiscount && priceDisplay.originalPriceIdr !== null && (
                <>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)] line-through tabular-nums">
                    <span className="sr-only">Original price </span>
                    {formatIdr(priceDisplay.originalPriceIdr)}
                  </span>
                  <span className="text-[10.5px] font-bold text-[var(--brand-link-aa)] tabular-nums">
                    -{discountPct}%
                  </span>
                </>
              )}
            </span>
            <div className="flex items-center gap-1 mt-1.5" aria-hidden="true">
              {uniqueColorways.map((cw, idx) => (
                <span
                  key={cw}
                  className="w-2.5 h-2.5 rounded-full border border-[var(--border-strong)]"
                  style={{ backgroundColor: swatchColor(cw, idx) }}
                />
              ))}
            </div>
          </div>

          {onQuickAdd ? (
            <button
              type="button"
              onClick={() => onQuickAdd(product)}
              aria-label={`Quick add ${product.name}`}
              className="w-8 h-8 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--brand-primary-aa)] hover:border-[var(--brand-primary-aa)] hover:text-[var(--text-on-brand)] text-[var(--text-primary)] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : onToggleWishlist ? (
            <button
              type="button"
              data-gsap="wishlist-heart"
              onClick={() => onToggleWishlist(product.id)}
              aria-label={wishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
              aria-pressed={wishlisted}
              className="w-8 h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Heart
                className="w-3.5 h-3.5"
                fill={wishlisted ? "var(--brand-primary)" : "none"}
                stroke={wishlisted ? "var(--brand-primary)" : "currentColor"}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>
      </div>
    </motion.article>
  );
}
