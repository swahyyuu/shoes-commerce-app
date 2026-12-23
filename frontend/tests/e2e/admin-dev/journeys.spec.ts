import { expect, test } from "@playwright/test";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
import { OpsWorkflowsPage } from "../../pages/admin-dev/OpsWorkflowsPage";
import { GovernanceAndAnalyticsPage } from "../../pages/admin-dev/GovernanceAndAnalyticsPage";
import {
  ADMIN_BASE_URL,
  assertZeroSensitiveStorage,
} from "../../pages/urls";

async function navigateViaSidebar(page: import("@playwright/test").Page, label: string) {
  const openNavBtn = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Operations navigation" });
  if (await openNavBtn.isVisible()) {
    await expect(nav).toHaveCount(0);
    await openNavBtn.click();
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(nav).toHaveCount(0);
    return;
  }
  await nav.getByRole("link", { name: label, exact: true }).click();
}

test.describe("Admin/Dev Console Journeys (J-07 to J-10)", () => {
  test("J-07 @mock staff login TOTP, theme persistence, and 30m/15m idle-timeout simulation", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await assertZeroSensitiveStorage(page);

    // Light <-> Dark theme persistence
    await shell.toggleTheme();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // 30m Manager idle warning -> Stay Signed In
    await shell.triggerIdleWarning();
    await expect(page.getByTestId("idle-warning-modal")).toBeVisible();
    await expect(page.getByText(/30 minutes/i)).toBeVisible();
    await shell.staySignedIn();
    await expect(page.getByTestId("idle-warning-modal")).toBeHidden();

    // Switch to Developer -> 15m idle warning -> Expire Session Now clears drafts & redirects
    await shell.switchRole("developer");
    await shell.triggerIdleWarning();
    await expect(page.getByText(/15 minutes/i)).toBeVisible();
    await shell.expireSessionNow();
    await expect(page).toHaveURL(/\/admin\/login/);
    await assertZeroSensitiveStorage(page);
  });

  test("J-08 @mock Dashboard Quick-Tracker, (i) tooltips, Orders drawer + label + ORDER_PII_VIEWED, Products draft & Bulk CSV dry-run", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    const ops = new OpsWorkflowsPage(page);

    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // Ordinary Admin must NOT see Online Staff panel
    await expect(ops.onlineStaffPanel).toBeHidden();

    // Quick-Tracker bucket sync
    await ops.selectOrderBucket("not_processed");
    await expect(page).toHaveURL(/bucket=not_processed/);

    // (i) Tooltip click/tap & Escape dismiss
    const tooltip = await ops.openKpiTooltip("Today's Net Revenue");
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();

    // Orders drawer -> Full Order detail -> Print Shipping Label
    await navigateViaSidebar(page, "Orders");
    await ops.openOrderDrawer("AUS-9L2M7Q");
    await ops.openFullOrderFromDrawer();
    await expect(page).toHaveURL(/\/admin\/orders\/ord_tkn_/);
    await ops.toggleShippingLabel();
    await expect(page.getByTestId("shipping-label-preview")).toBeVisible();

    // Verify ORDER_PII_VIEWED logged silently in SPA state by switching to Manager
    await shell.switchRole("admin_manager");
    await navigateViaSidebar(page, "Order Audit");
    await expect(page.getByText("ORDER_PII_VIEWED").first()).toBeVisible();

    // Products refresh-safe draft & Bulk CSV dry-run + TypedConfirmCrudModal
    await navigateViaSidebar(page, "Products");
    await ops.openAddProductForm();
    await ops.fillProductDraftName("Draft Runner Pro", "DRF-RUN-01");
    await page.reload();
    await expect(page.getByTestId("product-draft-name")).toHaveValue(
      "Draft Runner Pro"
    );

    await ops.openBulkCsv();
    const commitBtn = page.getByRole("button", {
      name: /Commit Valid Rows/i,
    });
    await expect(commitBtn).toBeDisabled(); // malformed sample loaded by default
    await ops.loadValidCsvSample();
    await expect(commitBtn).toBeEnabled();
    await commitBtn.click();
    await ops.verifyTypedModalBlocksAndCommits("import-csv", "IMPORT-CSV");
    await expect(page.getByText(/Imported 1 SKU/i)).toBeVisible();
  });

  test("J-09 @mock Manager Online Staff, 10 Analytics charts, Reports export, and ordinary_admin-only /admin/staff", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    const ops = new OpsWorkflowsPage(page);
    const gov = new GovernanceAndAnalyticsPage(page);

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(ops.onlineStaffPanel).toBeVisible();

    // 10 Analytics chart panels
    await gov.gotoAnalytics();
    await expect(
      page.getByRole("heading", { name: "Full E-Commerce Analytics" })
    ).toBeVisible();
    for (const label of [
      "1. Revenue Growth",
      "2. Payment Methods Used",
      "3. Regions Shipped",
      "4. Top Products",
      "5. Gender Interactions Funnel",
      "6. Gender Interaction Share",
      "7. Impressions vs. Conversion Rate",
      "8. Local vs. Imported Split",
      "9. EU Size Demand",
      "10a. Order & Return Health",
      "10b. Coupon AOV Impact",
    ]) {
      await expect(page.getByText(label, { exact: false }).first()).toBeVisible();
    }

    // Reports preview & export logs REPORT_GENERATED
    await gov.gotoReports();
    await gov.exportReport("pdf");
    await expect(page.getByText(/REPORT_GENERATED logged/i)).toBeVisible();

    // Manager /admin/staff shows ONLY ordinary_admin rows (no Manager/Dev)
    await gov.gotoStaff();
    const tableBody = await page.locator("tbody").innerText();
    expect(tableBody).not.toMatch(/admin manager/i);
    expect(tableBody).not.toMatch(/developer/i);
    await gov.provisionOrdinaryAdmin("Citra Pratama", "citra@aus.local");
    await expect(
      page.getByRole("cell", { name: "citra@aus.local" })
    ).toBeVisible();
  });

  test("J-10 @mock Developer /dev/fees CONFIRM-FEES, read-only /dev/customers, and 3-step single_customer PII break-glass scoping", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    const gov = new GovernanceAndAnalyticsPage(page);

    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");

    // Fee config enforces exact CONFIRM-FEES token
    await gov.gotoDevFees();
    await gov.updateServiceFee("3500", "confirm-fees", "CONFIRM-FEES");
    await expect(page.getByText(/FEE_CONFIG_UPDATED logged/i)).toBeVisible();

    // /dev/customers is strictly read-only (zero Edit/Delete buttons in table)
    await gov.gotoDevCustomers();
    await expect(page.locator("tbody button")).toHaveCount(0);
    await expect(page.locator("tbody tr")).toHaveCount(2);

    // Grant pending single_customer break-glass request for Budi Hartono
    await gov.grantPiiBreakGlass({
      fromPendingRequest: true,
      token: "GRANT-PII-ACCESS",
      totp: "482917",
    });
    await expect(gov.piiActiveBanner).toBeVisible();
    await expect(gov.piiActiveBanner).toContainText("Single Customer");

    // Developer still sees all 2 rows
    await expect(page.locator("tbody tr")).toHaveCount(2);

    // Switch role to Admin Manager in-SPA -> MUST see ONLY Budi Hartono (1 row)
    await shell.switchRole("admin_manager");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody")).toContainText("Budi Hartono");
    await expect(page.locator("tbody")).not.toContainText("Sari Kusuma");

    // Switch back to Developer & revoke -> Manager immediately gets HTTP 403
    await shell.switchRole("developer");
    await gov.revokePiiFromBanner();
    await expect(gov.piiActiveBanner).toBeHidden();
    await shell.switchRole("admin_manager");
    await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
  });

  test("J-11 @mock v1.3.0 Wave 1 Step 1 has no TOTP input, unlinked staff sees reminder & QR setup modal, enrolling hides reminder", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);

    await shell.gotoLogin();
    // Step 1 shows Email/Username + Password ONLY (zero TOTP box visible upfront)
    await expect(shell.emailInput).toBeVisible();
    await expect(shell.passwordInput).toBeVisible();
    await expect(shell.totpInput).toHaveCount(0);

    // Unlinked staff account enters console directly via username without Step 2 TOTP
    await shell.emailInput.fill("manager2");
    await shell.passwordInput.fill("AusStaff!2026");
    await shell.submitButton.click();
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // Reminder dialog appears with "Set Up Now" & "Remind Me Later"
    const reminder = page.getByTestId("totp-reminder-modal");
    await expect(reminder).toBeVisible();
    await expect(reminder).toContainText("Protect your account with Google Authenticator");
    await page.getByTestId("totp-remind-later").click();
    await expect(reminder).toBeHidden();

    // Non-blocking top reminder bar stays visible with "Set up 2FA" button
    const banner = page.getByTestId("totp-reminder-banner");
    await expect(banner).toBeVisible();
    await page.getByTestId("totp-banner-setup-link").click();

    // Manual QR + Base32 setup modal renders inline SVG QR code with zero external image tags
    const setupModal = page.getByTestId("totp-setup-modal");
    await expect(setupModal).toBeVisible();
    await expect(setupModal.locator('[data-testid="totp-qr-container"] svg')).toBeVisible();
    await expect(setupModal.locator("img")).toHaveCount(0);
    await expect(page.getByTestId("totp-manual-key")).toContainText(/^[A-Z2-7]{16,}$/);

    // Completing setup removes reminder & banner
    await page.getByTestId("totp-setup-code-input").fill("482917");
    await page.getByTestId("totp-setup-verify-submit").click();
    await expect(setupModal).toBeHidden();
    await expect(banner).toBeHidden();
    await expect(page.getByTestId("totp-enrolled-toast")).toBeVisible();
  });

  test("J-12 @mock v1.4.0 Wave 3 Support Tickets console filters, views delivered order & WebP evidence, replies, transitions status, and enforces Developer read-only RBAC", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    const openNavBtn = page.getByRole("button", { name: "Open navigation" });
    if (await openNavBtn.isVisible()) {
      await openNavBtn.click();
    }
    await page.getByRole("link", { name: "Support Tickets" }).click();
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/tickets`);
    await expect(page.getByTestId("ops-tickets-console")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Filter by resolved -> shows TKT-4M9K2P only
    await page.getByTestId("ops-ticket-filter-resolved").click();
    await expect(page.getByTestId("ops-ticket-row-TKT-4M9K2P")).toBeVisible();
    await expect(page.getByTestId("ops-ticket-row-TKT-7P2M9K")).toHaveCount(0);
    await page.getByTestId("ops-ticket-filter-all").click();

    // Select TKT-7P2M9K -> inspect linked delivered order & WebP evidence gallery
    await page.getByTestId("ops-ticket-row-TKT-7P2M9K").click();
    await expect(page.getByTestId("ops-ticket-linked-order")).toContainText("AUS-3R9W5T");
    await expect(page.getByTestId("ops-ticket-evidence-gallery")).toContainText("image/webp");

    // Staff reply auto-moves open -> in_progress
    await page.getByTestId("ops-ticket-reply-input").fill("Replacement box approved and dispatched tomorrow.");
    await page.getByTestId("ops-ticket-reply-send").click();
    await expect(page.getByText("Replacement box approved and dispatched tomorrow.")).toBeVisible();
    await expect(page.getByTestId("ops-ticket-row-TKT-7P2M9K")).toContainText("In Progress");

    // Mark Resolved
    await page.getByTestId("ops-ticket-set-status-resolved").click();
    await expect(page.getByTestId("ops-ticket-row-TKT-7P2M9K")).toContainText("Resolved");

    // Switch to Developer -> read-only RBAC hides reply composer & status transition buttons
    await shell.switchRole("developer");
    await expect(page.getByText(/Developer Read-Only View/i)).toBeVisible();
    await expect(page.getByTestId("ops-ticket-reply-input")).toHaveCount(0);
    await expect(page.getByTestId("ops-ticket-set-status-closed")).toHaveCount(0);
  });
});
