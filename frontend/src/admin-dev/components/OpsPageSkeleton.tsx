import {
  ChartCardSkeleton,
  KpiCardSkeleton,
  TableSkeleton,
} from "@common/components/States";

export type OpsSkeletonVariant =
  | "dashboard"
  | "analytics"
  | "table"
  | "detail"
  | "auth";

const DETAIL_STATIC_PATHS = new Set([
  "/admin/products/new",
  "/admin/products/attributes",
  "/admin/flash-sales/new",
  "/admin/staff/new",
  "/dev/admins/new",
  "/admin/settings",
  "/dev/fees",
]);

const DETAIL_PREFIX_RE =
  /^\/(?:admin\/(?:orders|returns|tickets|flash-sales|staff\/history|audit\/[^/]+)|dev\/(?:admins\/history|audit\/[^/]+|audit|customers))\/[^/]+/;

export function pickOpsSkeletonVariant(pathname: string): OpsSkeletonVariant {
  if (
    pathname.startsWith("/admin/login") ||
    pathname.startsWith("/admin/verify") ||
    pathname.startsWith("/admin/totp-setup")
  ) {
    return "auth";
  }
  if (pathname === "/admin/dashboard") return "dashboard";
  if (pathname.startsWith("/admin/analytics") || pathname.startsWith("/admin/reports")) {
    return "analytics";
  }
  if (DETAIL_STATIC_PATHS.has(pathname) || DETAIL_PREFIX_RE.test(pathname)) {
    return "detail";
  }
  return "table";
}

export function OpsPageSkeleton({
  variant = "table",
}: {
  variant?: OpsSkeletonVariant;
}) {
  if (variant === "auth") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading operations sign in"
        data-testid="route-skeleton"
        data-skeleton-variant="auth"
        className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]"
      >
        <div className="w-full max-w-[960px] rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden grid grid-cols-1 md:grid-cols-2 min-h-[540px]">
          <div className="hidden md:block skeleton-pulse" />
          <div className="p-6 sm:p-10 flex flex-col justify-center space-y-4">
            <div className="h-8 w-44 rounded skeleton-pulse" />
            <div className="h-4 w-64 max-w-full rounded skeleton-pulse" />
            <div className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse mt-2" />
            <div className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse" />
            <div className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse mt-2" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "dashboard") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading operations dashboard"
        data-testid="route-skeleton"
        data-skeleton-variant="dashboard"
        className="space-y-5 min-h-[640px]"
      >
        <div className="h-9 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <KpiCardSkeleton key={i} />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8">
            <ChartCardSkeleton title="revenue chart" />
          </div>
          <div className="xl:col-span-4">
            <ChartCardSkeleton title="summary breakdown" />
          </div>
        </div>
        <TableSkeleton rows={5} />
      </div>
    );
  }

  if (variant === "analytics") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading analytics"
        data-testid="route-skeleton"
        data-skeleton-variant="analytics"
        className="space-y-5 min-h-[640px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="h-9 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
          <div className="h-9 w-40 rounded-[var(--radius-md)] skeleton-pulse" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <KpiCardSkeleton key={i} />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <ChartCardSkeleton title="primary analytics chart" />
          <ChartCardSkeleton title="secondary analytics chart" />
        </div>
      </div>
    );
  }

  if (variant === "detail") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading record details"
        data-testid="route-skeleton"
        data-skeleton-variant="detail"
        className="space-y-5 min-h-[560px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="h-9 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
          <div className="h-9 w-32 rounded-[var(--radius-md)] skeleton-pulse" />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-8 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-4">
            <div className="h-5 w-44 rounded skeleton-pulse" />
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-11 w-full rounded-[var(--radius-md)] skeleton-pulse" />
            ))}
          </div>
          <div className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 space-y-3">
            <div className="h-5 w-32 rounded skeleton-pulse" />
            <div className="h-4 w-full rounded skeleton-pulse" />
            <div className="h-4 w-4/5 rounded skeleton-pulse" />
            <div className="h-10 w-full rounded-[var(--radius-md)] skeleton-pulse mt-4" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading operations table"
      data-testid="route-skeleton"
      data-skeleton-variant="table"
      className="space-y-5 min-h-[560px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-9 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="flex items-center gap-2">
          <div className="h-9 w-28 rounded-[var(--radius-md)] skeleton-pulse" />
          <div className="h-9 w-32 rounded-[var(--radius-md)] skeleton-pulse" />
        </div>
      </div>
      <div className="h-12 w-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 flex items-center gap-3">
        <div className="h-7 w-64 max-w-full rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="h-7 w-24 rounded-[var(--radius-md)] skeleton-pulse ml-auto" />
      </div>
      <TableSkeleton rows={7} />
    </div>
  );
}
