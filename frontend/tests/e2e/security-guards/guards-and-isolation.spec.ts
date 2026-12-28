import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
import {
  ADMIN_BASE_URL,
  CUSTOMER_BASE_URL,
  assertZeroSensitiveStorage,
} from "../../pages/urls";

const DIST_CUSTOMER_ASSETS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../dist/customer/assets"
);

const FORBIDDEN_CUSTOMER_STRINGS = [
  "recharts",
  "PiiBreakGlassModal",
  "DevCustomersVaultPage",
  "DevFeesPage",
  "ordinary_admin",
  "admin_manager",
  "GRANT-PII-ACCESS",
  "ORDER_PII_VIEWED",
  "TypedConfirmCrudModal",
  "/dev/customers",
];

test.describe("Security Guards, RBAC, Storage & Bundle Isolation (US-011)", () => {
  test("unauthenticated customer routes redirect cleanly and reject external ?next= open redirects", async ({
    page,
  }) => {
    for (const route of [
      "/cart",
      "/checkout",
      "/checkout/confirmation/ord_tkn_guardcheck1234",
      "/orders",
      "/orders/ord_tkn_guardcheck1234/confirmation",
      "/account/orders",
      "/account/orders/AUS-8K4P2M",
      "/settings/profile",
      "/chat",
      "/wishlist",
    ]) {
      await page.goto(`${CUSTOMER_BASE_URL}${route}`);
      await expect(page).toHaveURL(/\/login\?next=/);
      await expect(
        page.locator("main").getByText(/Shopping Cart|Checkout|Order History/i)
      ).toHaveCount(0);
    }

    const auth = new CustomerAuthPage(page);
    for (const evilNext of ["https://evil.example", "//evil.example"]) {
      await auth.gotoLogin(evilNext);
      await auth.submitPinLogin({ email: "budi@aus.local", pin: "482917" });
      await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);
      await assertZeroSensitiveStorage(page);
      await page.evaluate(() => window.localStorage.clear());
    }
  });

  test("unauthenticated staff routes redirect cleanly and reject external ?next= open redirects", async ({
    page,
  }) => {
    for (const route of [
      "/admin/dashboard",
      "/admin/orders",
      "/dev/fees",
      "/dev/customers",
    ]) {
      await page.goto(`${ADMIN_BASE_URL}${route}`);
      await expect(page).toHaveURL(/\/admin\/login\?next=/);
      await expect(page.getByText(/Operations Overview|Tax \(PPN\)/i)).toHaveCount(0);
    }

    const shell = new StaffAuthAndShellPage(page);
    for (const evilNext of ["https://evil.example", "//evil.example"]) {
      await shell.gotoLogin(evilNext);
      await shell.loginAs("manager@aus.local", "482917");
      await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
      await assertZeroSensitiveStorage(page);
      await page.evaluate(() => window.localStorage.clear());
    }
  });

  test("ordinary_admin receives HTTP 403 on all Manager and Developer routes", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const blockedRoutes = [
      "/admin/flash-sales",
      "/admin/analytics",
      "/admin/reports",
      "/admin/staff",
      "/admin/audit/orders",
      "/admin/audit/products",
      "/dev/admins",
      "/dev/fees",
      "/dev/customers",
      "/dev/audit",
    ];

    for (const route of blockedRoutes) {
      await page.goto(`${ADMIN_BASE_URL}${route}`);
      await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
      await expect(page.getByTestId("staff-permission-guard-403")).toContainText(
        "HTTP 403"
      );
    }
  });

  test("admin_manager receives HTTP 403 on Developer routes, ALL Audit routes, and ungranted PII vault", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    for (const route of [
      "/dev/admins",
      "/dev/fees",
      "/dev/audit",
      "/dev/audit/flash-sales",
      "/dev/audit/coupons",
      "/dev/audit/tickets",
      "/dev/audit/returns",
      "/dev/audit/couriers",
      "/admin/audit/orders",
      "/admin/audit/products",
      "/admin/audit/chats",
      "/admin/staff/history/aud_6_M9kL2pRsT4vX",
      "/dev/admins/history/aud_6_M9kL2pRsT4vX",
      "/dev/customers",
    ]) {
      await page.goto(`${ADMIN_BASE_URL}${route}`);
      await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
      await expect(page.getByTestId("staff-permission-guard-403")).toContainText(
        "HTTP 403"
      );
    }
  });

  test("customer-web production bundle isolates zero admin/dev/analytics code and /admin/login does not preload charts", async ({
    page,
  }) => {
    expect(
      fs.existsSync(DIST_CUSTOMER_ASSETS),
      `Missing built customer assets at ${DIST_CUSTOMER_ASSETS}`
    ).toBe(true);

    const jsFiles = fs
      .readdirSync(DIST_CUSTOMER_ASSETS)
      .filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThanOrEqual(1);

    for (const file of jsFiles) {
      const contents = fs.readFileSync(
        path.join(DIST_CUSTOMER_ASSETS, file),
        "utf8"
      );
      for (const forbidden of FORBIDDEN_CUSTOMER_STRINGS) {
        expect(
          contents.includes(forbidden),
          `Forbidden string "${forbidden}" leaked into customer chunk ${file}`
        ).toBe(false);
      }
    }

    const loadedRequests: string[] = [];
    page.on("request", (req) => loadedRequests.push(req.url()));
    await page.goto(`${ADMIN_BASE_URL}/admin/login`);
    await expect(page.getByTestId("staff-login-submit")).toBeVisible();
    const chartRequests = loadedRequests.filter(
      (url) => url.includes("recharts-vendor") || url.includes("d3-vendor")
    );
    expect(chartRequests).toHaveLength(0);
  });
});
