import type { ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import type { StaffRole } from "@aus/shared/contracts/common";
import { PermissionGuardCard } from "@common/components/States";
import { useOps, type StaffAuthStatus } from "../context/OpsContext";

/** Allow only single-leading-slash relative paths to prevent open redirects or login loops. */
export function sanitizeOpsNextPath(next: string | null | undefined): string {
  if (!next) return "/admin/dashboard";
  const trimmed = next.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/admin/dashboard";
  }
  if (/^\/[a-zA-Z]+:/.test(trimmed)) return "/admin/dashboard";
  if (trimmed.startsWith("/admin/login")) return "/admin/dashboard";
  return trimmed;
}

export function buildStaffLoginRedirectPath(
  pathname: string,
  search = ""
): string {
  const safe = sanitizeOpsNextPath(`${pathname}${search}`);
  return `/admin/login?next=${encodeURIComponent(safe)}`;
}

export function StaffGuardCheckingShell() {
  return (
    <div
      role="status"
      data-testid="staff-guard-checking"
      className="min-h-screen p-6 space-y-5 bg-[var(--bg-canvas)]"
      aria-busy="true"
      aria-label="Verifying staff session"
    >
      <div className="h-10 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[108px] rounded-[var(--radius-lg)] skeleton-pulse" />
        ))}
      </div>
      <div className="h-[320px] rounded-[var(--radius-lg)] skeleton-pulse" />
    </div>
  );
}

export type StaffGuardDecision =
  | { allow: true }
  | { allow: false; mode: "checking" }
  | { allow: false; mode: "redirect"; to: string }
  | { allow: false; mode: "forbidden"; statusCode: 403 };

/** Pure zero-flash 3-tier RBAC decision helper (directly unit-testable). */
export function resolveStaffGuardOutcome(params: {
  status: StaffAuthStatus;
  role: StaffRole | null;
  onboardingComplete: boolean;
  emailVerified?: boolean;
  allowedRoles: StaffRole[];
  pathname: string;
  search?: string;
  piiUnlockedForManager?: boolean;
  allowManagerWithPiiGrant?: boolean;
}): StaffGuardDecision {
  if (params.status === "checking") {
    return { allow: false, mode: "checking" };
  }
  if (params.status === "unauthenticated" || !params.role) {
    return {
      allow: false,
      mode: "redirect",
      to: buildStaffLoginRedirectPath(params.pathname, params.search),
    };
  }
  if (!params.onboardingComplete) {
    return {
      allow: false,
      mode: "redirect",
      to: params.emailVerified === false ? "/admin/verify" : "/admin/totp-setup",
    };
  }
  if (params.allowedRoles.includes(params.role)) {
    return { allow: true };
  }
  if (
    params.allowManagerWithPiiGrant &&
    params.role === "admin_manager" &&
    params.piiUnlockedForManager
  ) {
    return { allow: true };
  }
  return { allow: false, mode: "forbidden", statusCode: 403 };
}

export function RequireStaffRole({
  allowedRoles,
  allowManagerWithPiiGrant = false,
  title = "Access Restricted",
  message = "Your current staff role does not have permission to view this resource.",
  children,
}: {
  allowedRoles: StaffRole[];
  allowManagerWithPiiGrant?: boolean;
  title?: string;
  message?: string;
  children: ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { authStatus, staffUser, piiGrant } = useOps();

  const outcome = resolveStaffGuardOutcome({
    status: authStatus,
    role: staffUser?.role ?? null,
    onboardingComplete: Boolean(
      staffUser?.emailVerified &&
        staffUser?.status === "active" &&
        !staffUser?.suspended
    ),
    emailVerified: staffUser?.emailVerified,
    allowedRoles,
    pathname: location.pathname,
    search: location.search,
    allowManagerWithPiiGrant,
    piiUnlockedForManager: Boolean(piiGrant?.active),
  });

  if (!outcome.allow) {
    if (outcome.mode === "checking") {
      return <StaffGuardCheckingShell />;
    }
    if (outcome.mode === "redirect") {
      return <Navigate to={outcome.to} replace />;
    }
    return (
      <div data-testid="staff-permission-guard-403">
        <PermissionGuardCard
          asPageHeading
          code="403"
          title={title}
          message={message}
          actionLabel="Back to Dashboard"
          onAction={() => navigate("/admin/dashboard")}
        />
      </div>
    );
  }

  return <>{children}</>;
}
