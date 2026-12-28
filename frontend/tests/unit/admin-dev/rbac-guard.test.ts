import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildStaffLoginRedirectPath,
  resolveStaffGuardOutcome,
  sanitizeOpsNextPath,
  StaffGuardCheckingShell,
} from "@admin-dev/components/RequireStaffRole";
import { INITIAL_OPS_STAFF } from "@admin-dev/data/mockData";
import {
  canManageStaffTarget,
  mutateStaffAccountMock,
} from "@admin-dev/services/opsApi";

describe("RequireStaffRole 3-tier RBAC matrix & open-redirect protection", () => {
  it("sanitizes next param against open redirects and login loops", () => {
    expect(sanitizeOpsNextPath("/admin/orders")).toBe("/admin/orders");
    expect(sanitizeOpsNextPath("/dev/audit?scope=accounts")).toBe("/dev/audit?scope=accounts");
    expect(sanitizeOpsNextPath("//evil.example/phish")).toBe("/admin/dashboard");
    expect(sanitizeOpsNextPath("https://evil.example")).toBe("/admin/dashboard");
    expect(sanitizeOpsNextPath("/javascript:alert(1)")).toBe("/admin/dashboard");
    expect(sanitizeOpsNextPath("/admin/login")).toBe("/admin/dashboard");
    expect(sanitizeOpsNextPath(null)).toBe("/admin/dashboard");
    expect(buildStaffLoginRedirectPath("/admin/analytics", "?origin=local")).toBe(
      "/admin/login?next=%2Fadmin%2Fanalytics%3Forigin%3Dlocal"
    );
  });

  it("redirects unauthenticated and pending-onboarding visitors with zero flash", () => {
    expect(
      resolveStaffGuardOutcome({
        status: "checking",
        role: null,
        onboardingComplete: false,
        allowedRoles: ["ordinary_admin"],
        pathname: "/admin/dashboard",
      })
    ).toEqual({ allow: false, mode: "checking" });

    const html = renderToStaticMarkup(createElement(StaffGuardCheckingShell));
    expect(html).toContain('data-testid="staff-guard-checking"');
    expect(html).toContain("skeleton-pulse");
    expect(html).not.toContain("Online Staff");

    expect(
      resolveStaffGuardOutcome({
        status: "unauthenticated",
        role: null,
        onboardingComplete: false,
        allowedRoles: ["ordinary_admin"],
        pathname: "/admin/orders",
      })
    ).toEqual({
      allow: false,
      mode: "redirect",
      to: "/admin/login?next=%2Fadmin%2Forders",
    });

    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "ordinary_admin",
        onboardingComplete: false,
        emailVerified: false,
        allowedRoles: ["ordinary_admin"],
        pathname: "/admin/dashboard",
      })
    ).toEqual({ allow: false, mode: "redirect", to: "/admin/verify" });

    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "ordinary_admin",
        onboardingComplete: false,
        emailVerified: true,
        allowedRoles: ["ordinary_admin"],
        pathname: "/admin/dashboard",
      })
    ).toEqual({ allow: false, mode: "redirect", to: "/admin/totp-setup" });
  });

  it("enforces Ordinary Admin, Admin Manager, PII break-glass, and Developer boundaries", () => {
    // Ordinary Admin blocked from Manager & Dev routes
    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "ordinary_admin",
        onboardingComplete: true,
        allowedRoles: ["admin_manager", "developer"],
        pathname: "/admin/analytics",
      })
    ).toEqual({ allow: false, mode: "forbidden", statusCode: 403 });

    // Admin Manager allowed on Manager routes, blocked on /dev/*
    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "admin_manager",
        onboardingComplete: true,
        allowedRoles: ["admin_manager", "developer"],
        pathname: "/admin/analytics",
      })
    ).toEqual({ allow: true });

    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "admin_manager",
        onboardingComplete: true,
        allowedRoles: ["developer"],
        pathname: "/dev/fees",
      })
    ).toEqual({ allow: false, mode: "forbidden", statusCode: 403 });

    // Manager on /dev/customers requires active break-glass grant
    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "admin_manager",
        onboardingComplete: true,
        allowedRoles: ["developer"],
        allowManagerWithPiiGrant: true,
        piiUnlockedForManager: false,
        pathname: "/dev/customers",
      })
    ).toEqual({ allow: false, mode: "forbidden", statusCode: 403 });

    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "admin_manager",
        onboardingComplete: true,
        allowedRoles: ["developer"],
        allowManagerWithPiiGrant: true,
        piiUnlockedForManager: true,
        pathname: "/dev/customers",
      })
    ).toEqual({ allow: true });

    // Developer allowed on /dev/*
    expect(
      resolveStaffGuardOutcome({
        status: "authenticated",
        role: "developer",
        onboardingComplete: true,
        allowedRoles: ["developer"],
        pathname: "/dev/audit",
      })
    ).toEqual({ allow: true });
  });

  it("restricts Admin Manager staff mutations strictly to ordinary_admin targets", () => {
    const manager = INITIAL_OPS_STAFF.find((s) => s.role === "admin_manager")!;
    const dev = INITIAL_OPS_STAFF.find((s) => s.role === "developer")!;

    expect(canManageStaffTarget("admin_manager", "ordinary_admin")).toBe(true);
    expect(canManageStaffTarget("admin_manager", "admin_manager")).toBe(false);
    expect(canManageStaffTarget("admin_manager", "developer")).toBe(false);
    expect(canManageStaffTarget("ordinary_admin", "ordinary_admin")).toBe(false);
    expect(canManageStaffTarget("developer", "admin_manager")).toBe(true);
    expect(canManageStaffTarget("developer", "developer")).toBe(true);

    const blockedPeer = mutateStaffAccountMock({
      actor: manager,
      targetEmail: "peer@aus.local",
      targetRole: "admin_manager",
      action: "suspend",
      typedConfirmationToken: "peer@aus.local",
    });
    expect(blockedPeer.ok).toBe(false);
    if (!blockedPeer.ok) expect(blockedPeer.status).toBe(403);

    const blockedDev = mutateStaffAccountMock({
      actor: manager,
      targetEmail: "dev@aus.local",
      targetRole: "developer",
      action: "reset_totp",
      typedConfirmationToken: "dev@aus.local",
    });
    expect(blockedDev.ok).toBe(false);
    if (!blockedDev.ok) expect(blockedDev.status).toBe(403);

    const allowedOrd = mutateStaffAccountMock({
      actor: manager,
      targetEmail: "staff1@aus.local",
      targetRole: "ordinary_admin",
      action: "suspend",
      typedConfirmationToken: "staff1@aus.local",
    });
    expect(allowedOrd.ok).toBe(true);

    const devCreatesManager = mutateStaffAccountMock({
      actor: dev,
      targetEmail: "mgr2@aus.local",
      targetRole: "admin_manager",
      action: "create",
      typedConfirmationToken: "mgr2@aus.local",
      fullName: "Second Manager",
    });
    expect(devCreatesManager.ok).toBe(true);
  });
});
