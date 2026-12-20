import { Heart, Star } from "lucide-react";
import { motion } from "motion/react";
import { Link } from "react-router-dom";
import type { Product } from "@aus/shared/contracts/catalog";
import { buildProductPath, formatIdr } from "@common/format";

interface ProductCardProps {
  product: Product;
  wishlisted?: boolean;
  onToggleWishlist?: (productId: string) => void;
}

export function ProductCard({
  product,
  wishlisted = false,
  onToggleWishlist,
}: ProductCardProps) {
  const firstVariant = product.variants[0];
  const minPrice = Math.min(...product.variants.map((v) => v.salePriceIdr ?? v.priceIdr));
  const originalPrice = firstVariant?.priceIdr ?? minPrice;
  const isOnSale = Boolean(firstVariant?.salePriceIdr && firstVariant.salePriceIdr < originalPrice);
  const path = buildProductPath(
    product.brandOrigin,
    product.seoSlug,
    product.publicIds.idA,
    product.publicIds.idB
  );

  const originLabel = product.brandOrigin === "local" ? "Local" : "Imported";
  const genderLabel =
    product.gender.charAt(0).toUpperCase() + product.gender.slice(1);

  return (
    <motion.article
      whileHover={{ y: -2 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="group relative flex flex-col rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 hover:border-[var(--border-strong)] transition-colors"
    >
      <Link
        to={path}
        className="relative aspect-square w-full overflow-hidden rounded-[var(--radius-md)] bg-[var(--bg-surface)] flex items-center justify-center p-4"
      >
        <img
          src={product.images[0]}
          alt={product.name}
          loading="lazy"
          className="w-full h-full object-contain group-hover:scale-[1.03] transition-transform duration-200"
        />
        <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)]/90 border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
          {originLabel} · {genderLabel}
        </span>
        {isOnSale && (
          <span className="absolute bottom-2.5 left-2.5 rounded-full bg-[var(--brand-primary-aa)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-on-brand)]">
            Flash Sale
          </span>
        )}
      </Link>

      {onToggleWishlist && (
        <button
          type="button"
          onClick={() => onToggleWishlist(product.id)}
          aria-label={wishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
          aria-pressed={wishlisted}
          className="absolute top-5 right-5 w-8 h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/95 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <Heart
            className="w-4 h-4"
            fill={wishlisted ? "var(--brand-primary)" : "none"}
            stroke={wishlisted ? "var(--brand-primary)" : "currentColor"}
            aria-hidden="true"
          />
        </button>
      )}

      <div className="pt-3 flex-1 flex flex-col justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-muted)]">
            {product.brand}
          </p>
          <Link to={path} className="block mt-0.5">
            <h4 className="text-[14px] font-semibold leading-snug text-[var(--text-primary)] line-clamp-2 group-hover:text-[var(--brand-primary-aa)] transition-colors">
              {product.name}
            </h4>
          </Link>
        </div>

        <div className="flex items-end justify-between gap-2 pt-1">
          <div className="flex flex-col leading-tight">
            <span className="font-mono-num text-[14px] font-semibold text-[var(--text-primary)]">
              {formatIdr(minPrice)}
            </span>
            {isOnSale && (
              <span className="font-mono-num text-[11px] text-[var(--text-muted)] line-through">
                {formatIdr(originalPrice)}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
            <Star
              className="w-3.5 h-3.5 text-[#C98212]"
              fill="#C98212"
              aria-hidden="true"
            />
            {product.ratingAvg.toFixed(1)}
            <span className="text-[var(--text-muted)]">({product.ratingCount})</span>
          </span>
        </div>
      </div>
    </motion.article>
  );
}
