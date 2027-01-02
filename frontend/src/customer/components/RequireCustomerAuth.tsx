import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { sanitizeInternalDeepLink } from "@aus/shared/contracts/common";
import {
  useCustomer,
  type CustomerAuthStatus,
} from "../context/CustomerContext";

/** Allow only validated customer storefront relative paths (reusing W1 isSafeInternalDeepLink; blocks //, https:, javascript:, backslashes, /admin, /dev, and /login self-loops). */
export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next) return "/";
  const safe = sanitizeInternalDeepLink(next);
  if (!safe) return "/";
  return safe;
}

export function buildLoginRedirectPath(
  pathname: string,
  search = "",
  reason?: string
): string {
  const target = `${pathname}${search}`;
  const reasonQs = reason ? `&reason=${encodeURIComponent(reason)}` : "";
  return `/login?next=${encodeURIComponent(sanitizeNextPath(target))}${reasonQs}`;
}

/** Build the canonical session-expired login redirect URL without self-loops or open redirects. */
export function buildSessionExpiredLoginPath(
  pathname: string,
  search = ""
): string {
  const safeNext = sanitizeNextPath(`${pathname}${search}`);
  return `/login?reason=session_expired&next=${encodeURIComponent(safeNext)}`;
}

export function AuthGuardCheckingShell() {
  return (
    <div
      role="status"
      data-testid="auth-guard-checking"
      className="mx-auto max-w-[1320px] px-4 sm:px-6 py-10 space-y-4"
      aria-busy="true"
      aria-label="Checking session"
    >
      <div className="h-8 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
      <div className="h-[260px] rounded-[var(--radius-xl)] skeleton-pulse" />
    </div>
  );
}

/** Pure decision helper for zero-flash auth gating (directly unit-testable). */
export function resolveCustomerGuardOutcome(
  status: CustomerAuthStatus,
  pathname: string,
  search = ""
): { allow: true } | { allow: false; mode: "checking" } | { allow: false; mode: "redirect"; to: string } {
  if (status === "checking") return { allow: false, mode: "checking" };
  if (status === "unauthenticated") {
    return {
      allow: false,
      mode: "redirect",
      to: buildLoginRedirectPath(pathname, search),
    };
  }
  return { allow: true };
}

export function RequireCustomerAuth({
  children,
  statusOverride,
}: {
  children: ReactNode;
  statusOverride?: CustomerAuthStatus;
}) {
  const location = useLocation();
  const { authStatus, authRedirectReason } = useCustomer();
  const status = statusOverride ?? authStatus;
  const outcome = resolveCustomerGuardOutcome(
    status,
    location.pathname,
    location.search
  );

  if (!outcome.allow) {
    if (outcome.mode === "checking") {
      return <AuthGuardCheckingShell />;
    }
    const target =
      authRedirectReason === "session_expired"
        ? buildSessionExpiredLoginPath(location.pathname, location.search)
        : outcome.to;
    return <Navigate to={target} replace />;
  }

  return <>{children}</>;
}
