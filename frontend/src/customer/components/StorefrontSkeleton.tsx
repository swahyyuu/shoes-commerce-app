import { ProductCardSkeleton } from "@common/components/States";

export type StorefrontSkeletonVariant =
  | "home"
  | "catalog"
  | "pdp"
  | "checkout"
  | "account"
  | "auth"
  | "support";

export function pickStorefrontSkeletonVariant(
  pathname: string
): StorefrontSkeletonVariant {
  if (pathname === "/") return "home";
  if (
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/verify-otp")
  ) {
    return "auth";
  }
  if (
    pathname.startsWith("/cart") ||
    pathname.startsWith("/checkout") ||
    pathname.startsWith("/pay/") ||
    pathname.includes("/confirmation")
  ) {
    return "checkout";
  }
  if (
    pathname.startsWith("/support") ||
    pathname.startsWith("/help") ||
    pathname.startsWith("/account/support") ||
    pathname.startsWith("/terms") ||
    pathname.startsWith("/privacy")
  ) {
    return "support";
  }
  if (
    pathname.startsWith("/orders") ||
    pathname.startsWith("/account") ||
    pathname.startsWith("/settings") ||
    pathname.startsWith("/chat")
  ) {
    return "account";
  }
  if (
    pathname.startsWith("/catalog") ||
    pathname.startsWith("/search") ||
    pathname.startsWith("/promo/") ||
    pathname.startsWith("/wishlist")
  ) {
    return "catalog";
  }
  return "pdp";
}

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
        data-testid="route-skeleton"
        data-skeleton-variant="home"
        className="min-h-screen space-y-10 pb-8"
      >
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4 py-6">
            <div className="h-5 w-36 rounded-full skeleton-pulse" />
            <div className="h-12 w-full rounded-[var(--radius-md)] skeleton-pulse" />
            <div className="h-12 w-4/5 rounded-[var(--radius-md)] skeleton-pulse" />
            <div className="h-5 w-full rounded skeleton-pulse" />
            <div className="h-11 w-44 rounded-full skeleton-pulse mt-2" />
          </div>
          <div className="lg:col-span-7 h-[420px] lg:h-[456px] w-full rounded-[20px] skeleton-pulse" />
        </div>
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
        data-testid="route-skeleton"
        data-skeleton-variant="pdp"
        className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8"
      >
        <div className="lg:col-span-7 space-y-4">
          <div className="aspect-[4/3] sm:aspect-[16/11] w-full rounded-[var(--radius-xl)] skeleton-pulse" />
          <div className="grid grid-cols-5 gap-2.5 max-w-2xl mx-auto">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="aspect-square rounded-[var(--radius-md)] skeleton-pulse" />
            ))}
          </div>
        </div>
        <div className="lg:col-span-5 space-y-4">
          <div className="h-5 w-32 rounded skeleton-pulse" />
          <div className="h-10 w-4/5 rounded skeleton-pulse" />
          <div className="h-8 w-40 rounded skeleton-pulse" />
          <div className="h-28 w-full rounded-[var(--radius-lg)] skeleton-pulse" />
          <div className="grid grid-cols-4 gap-2">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <div key={i} className="h-10 rounded-[var(--radius-md)] skeleton-pulse" />
            ))}
          </div>
          <div className="h-12 w-full rounded-full skeleton-pulse" />
        </div>
      </div>
    );
  }

  if (variant === "checkout") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading checkout"
        data-testid="route-skeleton"
        data-skeleton-variant="checkout"
        className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-8 space-y-6"
      >
        <div className="h-9 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-4">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-32 w-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex items-center gap-4"
              >
                <div className="w-24 h-24 rounded-[var(--radius-md)] skeleton-pulse shrink-0" />
                <div className="flex-1 space-y-2.5">
                  <div className="h-4 w-3/5 rounded skeleton-pulse" />
                  <div className="h-3.5 w-2/5 rounded skeleton-pulse" />
                  <div className="h-4 w-28 rounded skeleton-pulse" />
                </div>
              </div>
            ))}
          </div>
          <div className="lg:col-span-4 h-[320px] rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <div className="h-5 w-36 rounded skeleton-pulse" />
            <div className="h-4 w-full rounded skeleton-pulse" />
            <div className="h-4 w-full rounded skeleton-pulse" />
            <div className="h-4 w-4/5 rounded skeleton-pulse" />
            <div className="h-11 w-full rounded-full skeleton-pulse mt-6" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "account") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading account page"
        data-testid="route-skeleton"
        data-skeleton-variant="account"
        className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        <div className="hidden lg:block lg:col-span-3 h-[340px] rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-9 w-full rounded-[var(--radius-md)] skeleton-pulse" />
          ))}
        </div>
        <div className="lg:col-span-9 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="h-9 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
            <div className="h-9 w-28 rounded-[var(--radius-md)] skeleton-pulse" />
          </div>
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 w-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex items-center gap-4"
            >
              <div className="w-14 h-14 rounded-[var(--radius-md)] skeleton-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 rounded skeleton-pulse" />
                <div className="h-3.5 w-3/4 rounded skeleton-pulse" />
              </div>
              <div className="h-6 w-20 rounded-full skeleton-pulse shrink-0" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "auth") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading sign in"
        data-testid="route-skeleton"
        data-skeleton-variant="auth"
        className="mx-auto max-w-[960px] min-h-[calc(100vh-140px)] px-4 sm:px-6 py-10 flex items-center"
      >
        <div className="w-full rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-2 min-h-[520px]">
          <div className="hidden md:block skeleton-pulse" />
          <div className="p-8 sm:p-10 flex flex-col justify-center space-y-4">
            <div className="h-8 w-48 rounded skeleton-pulse" />
            <div className="h-4 w-64 max-w-full rounded skeleton-pulse" />
            <div className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse mt-2" />
            <div className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse" />
            <div className="h-11 w-full rounded-full skeleton-pulse mt-2" />
          </div>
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
        data-testid="route-skeleton"
        data-skeleton-variant="support"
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
      data-testid="route-skeleton"
      data-skeleton-variant="catalog"
      className="mx-auto max-w-[1320px] min-h-screen px-4 sm:px-6 py-6 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-9 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="flex items-center gap-2">
          <div className="h-9 w-24 rounded-[var(--radius-md)] skeleton-pulse" />
          <div className="h-9 w-36 rounded-[var(--radius-md)] skeleton-pulse" />
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <ProductCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
