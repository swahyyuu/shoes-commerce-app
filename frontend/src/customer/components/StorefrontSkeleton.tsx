import { ProductCardSkeleton } from "@common/components/States";

export type StorefrontSkeletonVariant = "home" | "catalog" | "pdp" | "support";

export function StorefrontSkeleton({
  variant = "catalog",
}: {
  variant?: StorefrontSkeletonVariant;
}) {
  if (variant === "home") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading storefront"
        className="min-h-screen space-y-10 pb-8"
      >
        <div className="h-[460px] w-full skeleton-pulse" />
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 space-y-10">
          <div className="h-[240px] w-full rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            {[0, 1, 2, 3].map((i) => (
              <ProductCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (variant === "pdp") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading product details"
        className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8"
      >
        <div className="lg:col-span-7 space-y-4">
          <div className="aspect-[4/3] w-full rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="grid grid-cols-5 gap-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="aspect-square rounded-[var(--radius-md)] skeleton-pulse" />
            ))}
          </div>
        </div>
        <div className="lg:col-span-5 space-y-4">
          <div className="h-6 w-32 rounded skeleton-pulse" />
          <div className="h-10 w-4/5 rounded skeleton-pulse" />
          <div className="h-8 w-40 rounded skeleton-pulse" />
          <div className="h-28 w-full rounded-[var(--radius-lg)] skeleton-pulse" />
          <div className="h-12 w-full rounded-full skeleton-pulse" />
        </div>
      </div>
    );
  }

  if (variant === "support") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading support center"
        className="mx-auto max-w-[960px] min-h-screen px-4 sm:px-6 py-8 space-y-6"
      >
        <div className="h-10 w-64 rounded skeleton-pulse" />
        <div className="h-5 w-96 max-w-full rounded skeleton-pulse" />
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 w-full rounded-[var(--radius-lg)] skeleton-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading catalog"
      className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-6 space-y-6"
    >
      <div className="h-9 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {[0, 1, 2, 3].map((i) => (
          <ProductCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
