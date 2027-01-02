import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AuthGuardCheckingShell,
  buildLoginRedirectPath,
  buildSessionExpiredLoginPath,
  resolveCustomerGuardOutcome,
  sanitizeNextPath,
} from "@customer/components/RequireCustomerAuth";
import { formatSessionCountdown } from "@customer/components/SessionTimeoutModal";
import {
  createMockCustomerSession,
  CUSTOMER_SESSION_POLICY,
} from "@customer/data/mockData";
import { shouldTriggerActivityRefresh } from "@customer/hooks/useCustomerSessionTimeout";

describe("RequireCustomerAuth zero-flash guard logic", () => {
  it("blocks unauthenticated visitors and encodes the return path", () => {
    const res = resolveCustomerGuardOutcome(
      "unauthenticated",
      "/orders/ord_tkn_K8mP2xLqR7vN4wTz",
      "?tab=ongoing"
    );
    expect(res).toEqual({
      allow: false,
      mode: "redirect",
      to: "/login?next=%2Forders%2Ford_tkn_K8mP2xLqR7vN4wTz%3Ftab%3Dongoing",
    });
  });

  it("holds protected content behind a neutral skeleton while checking", () => {
    const res = resolveCustomerGuardOutcome("checking", "/checkout");
    expect(res).toEqual({ allow: false, mode: "checking" });
    const html = renderToStaticMarkup(createElement(AuthGuardCheckingShell));
    expect(html).toContain('data-testid="auth-guard-checking"');
    expect(html).toContain("skeleton-pulse");
    expect(html).not.toContain("Snapshotted Total");
  });

  it("allows authenticated customers through", () => {
    expect(resolveCustomerGuardOutcome("authenticated", "/cart")).toEqual({
      allow: true,
    });
  });

  it("prevents open redirects in next query param", () => {
    expect(sanitizeNextPath("/settings/privacy")).toBe("/settings/privacy");
    expect(sanitizeNextPath("//evil.example/steal")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath("/javascript:alert(1)")).toBe("/");
    expect(sanitizeNextPath("javascript:alert(1)")).toBe("/");
    expect(sanitizeNextPath("/\\evil.example")).toBe("/");
    expect(sanitizeNextPath("/orders\\evil")).toBe("/");
    expect(sanitizeNextPath("/login")).toBe("/");
    expect(sanitizeNextPath("/login?reason=session_expired")).toBe("/");
    expect(sanitizeNextPath("/admin/orders")).toBe("/");
    expect(sanitizeNextPath("/dev/customers")).toBe("/");
    expect(sanitizeNextPath(null)).toBe("/");
    expect(buildLoginRedirectPath("/checkout")).toBe("/login?next=%2Fcheckout");
    expect(
      buildLoginRedirectPath("/local/compass-gazelle-123456789012345678-987654321098765432", "", "cart")
    ).toBe(
      "/login?next=%2Flocal%2Fcompass-gazelle-123456789012345678-987654321098765432&reason=cart"
    );
  });

  it("[FR-add-C10] builds canonical session-expired redirect paths and prevents /login self-loops", () => {
    expect(buildSessionExpiredLoginPath("/orders", "?tab=ongoing")).toBe(
      "/login?reason=session_expired&next=%2Forders%3Ftab%3Dongoing"
    );
    expect(buildSessionExpiredLoginPath("/login", "?reason=session_expired")).toBe(
      "/login?reason=session_expired&next=%2F"
    );
    expect(buildSessionExpiredLoginPath("//evil.example")).toBe(
      "/login?reason=session_expired&next=%2F"
    );
  });

  it("[FR-add-C10] formats mm:ss countdown and enforces 5-minute heartbeat throttle & 24h absolute cap metadata", () => {
    expect(formatSessionCountdown(120)).toBe("02:00");
    expect(formatSessionCountdown(65)).toBe("01:05");
    expect(formatSessionCountdown(0)).toBe("00:00");
    expect(formatSessionCountdown(-5)).toBe("00:00");

    const baseNow = 1_700_000_000_000;
    const mockSess = createMockCustomerSession(baseNow);
    expect(mockSess.idleTimeoutSeconds).toBe(CUSTOMER_SESSION_POLICY.idleTimeoutSeconds);
    expect(mockSess.warningWindowSeconds).toBe(120);
    expect(new Date(mockSess.expiresAt).getTime()).toBe(baseNow + 30 * 60 * 1000);
    expect(new Date(mockSess.absoluteExpiresAt).getTime()).toBe(baseNow + 24 * 60 * 60 * 1000);

    // Throttled inside 5-minute window
    expect(
      shouldTriggerActivityRefresh({
        nowMs: baseNow + 4 * 60 * 1000,
        lastRefreshAtMs: baseNow,
        warningOpen: false,
        inFlight: false,
        expiresAtMs: baseNow + 30 * 60 * 1000,
        absoluteExpiresAtMs: baseNow + 24 * 60 * 60 * 1000,
      })
    ).toBe(false);

    // Allowed at/after 5 minutes while active and outside warning modal
    expect(
      shouldTriggerActivityRefresh({
        nowMs: baseNow + 5 * 60 * 1000,
        lastRefreshAtMs: baseNow,
        warningOpen: false,
        inFlight: false,
        expiresAtMs: baseNow + 30 * 60 * 1000,
        absoluteExpiresAtMs: baseNow + 24 * 60 * 60 * 1000,
      })
    ).toBe(true);

    // Blocked when warning modal is open or session already expired
    expect(
      shouldTriggerActivityRefresh({
        nowMs: baseNow + 29 * 60 * 1000,
        lastRefreshAtMs: baseNow,
        warningOpen: true,
        inFlight: false,
        expiresAtMs: baseNow + 30 * 60 * 1000,
        absoluteExpiresAtMs: baseNow + 24 * 60 * 60 * 1000,
      })
    ).toBe(false);
    expect(
      shouldTriggerActivityRefresh({
        nowMs: baseNow + 30 * 60 * 1000,
        lastRefreshAtMs: baseNow,
        warningOpen: false,
        inFlight: false,
        expiresAtMs: baseNow + 30 * 60 * 1000,
        absoluteExpiresAtMs: baseNow + 24 * 60 * 60 * 1000,
      })
    ).toBe(false);
  });
});
