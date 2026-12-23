import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AuthGuardCheckingShell,
  buildLoginRedirectPath,
  resolveCustomerGuardOutcome,
  sanitizeNextPath,
} from "@customer/components/RequireCustomerAuth";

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
    expect(sanitizeNextPath(null)).toBe("/");
    expect(buildLoginRedirectPath("/checkout")).toBe("/login?next=%2Fcheckout");
    expect(
      buildLoginRedirectPath("/local/compass-gazelle-123456789012345678-987654321098765432", "", "cart")
    ).toBe(
      "/login?next=%2Flocal%2Fcompass-gazelle-123456789012345678-987654321098765432&reason=cart"
    );
  });
});
