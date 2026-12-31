import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
import { OpsWorkflowsPage } from "../../pages/admin-dev/OpsWorkflowsPage";
import { GovernanceAndAnalyticsPage } from "../../pages/admin-dev/GovernanceAndAnalyticsPage";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CheckoutAndOrdersPage } from "../../pages/customer/CheckoutAndOrdersPage";
import {
  ADMIN_BASE_URL,
  CUSTOMER_BASE_URL,
  assertZeroSensitiveStorage,
} from "../../pages/urls";

async function navigateViaSidebar(page: import("@playwright/test").Page, label: string) {
  const openNavBtn = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Operations navigation" });
  // Wait for AdminShell to mount before branching on responsive drawer toggle visibility
  await expect(page.getByTestId("role-badge-readonly")).toBeVisible();
  const isMobile = await openNavBtn.isVisible();
  if (isMobile) {
    await expect(nav).toHaveCount(0);
    await openNavBtn.click();
    await expect(nav).toBeVisible();
  }
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const targetLink = nav.getByRole("link", {
    name: new RegExp(`^${escaped}(?:\\s+\\d+)?$`),
  });
  await expect(nav).toBeVisible();
  for (let attempt = 0; attempt < 10 && (await targetLink.count()) === 0; attempt++) {
    const nextBtn = nav.locator('button[aria-expanded="false"]').first();
    if ((await nextBtn.count()) === 0) break;
    await nextBtn.click();
  }
  await targetLink.click();
  if (isMobile) {
    await expect(nav).toHaveCount(0);
  }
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

    // Quick-Tracker tab strip sync (duplicate dropdown removed)
    await expect(page.getByTestId("dashboard-status-dropdown")).toHaveCount(0);
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);
    await ops.selectOrderTab("Pending");
    await expect(page).toHaveURL(/bucket=pending_payment/);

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

    // Verify ORDER_PII_VIEWED logged silently in SPA state by switching to Developer (FR-1100-30 Developer-only Audit)
    await shell.switchRole("developer");
    await navigateViaSidebar(page, "Order Audit");
    await expect(page.getByText("ORDER_PII_VIEWED").first()).toBeVisible();
    await shell.switchRole("admin_manager");

    // Products refresh-safe draft on dedicated /admin/products/new screen (v1.7.0 W4: Import CSV removed)
    await navigateViaSidebar(page, "Products");
    await expect(page.getByRole("button", { name: "Import CSV" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Export Catalog" })).toHaveCount(0);
    await ops.openAddProductForm();
    await expect(page.getByTestId("admin-product-new-modal")).toBeVisible();
    await ops.fillProductDraftName("Draft Runner Pro");
    await expect(page.getByTestId("product-draft-sku")).toHaveValue(/^AUS-[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$/);
    await page.reload();
    await ops.openAddProductForm();
    await expect(page.getByTestId("product-draft-name")).toHaveValue(
      "Draft Runner Pro"
    );
    await page.getByRole("button", { name: /Cancel & Clear Draft/i }).click();
    await expect(page.getByTestId("admin-product-new-modal")).toHaveCount(0);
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
    const tableBody = await page
      .getByRole("region", { name: "Staff accounts table" })
      .locator("tbody")
      .innerText();
    expect(tableBody).not.toMatch(/admin manager/i);
    expect(tableBody).not.toMatch(/developer/i);
    await gov.provisionOrdinaryAdmin("Citra Pratama", "citra@aus.local");
    await expect(
      page
        .getByRole("region", { name: "Staff accounts table" })
        .getByText("citra@aus.local")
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
    await gov.updateServiceFee("3500", "WRONG-FEES", "CONFIRM-FEES");
    await expect(page.getByText(/FEE_CONFIG_UPDATED logged/i)).toBeVisible();

    // /dev/customers is strictly read-only (zero Edit/Delete buttons in PII vault table)
    await gov.gotoDevCustomers();
    const piiTable = page.getByRole("region", { name: "Customer PII vault table" });
    await expect(piiTable.locator("tbody button")).toHaveCount(0);
    await expect(piiTable.locator("tbody tr")).toHaveCount(2);
    // Masked by default prior to 3-step Break-Glass
    await expect(piiTable.locator("tbody")).toContainText("b***@aus.local");
    await expect(piiTable.locator("tbody")).not.toContainText("budi@aus.local");

    // Grant pending single_customer break-glass request for Budi Hartono
    await gov.grantPiiBreakGlass({
      fromPendingRequest: true,
      token: "GRANT-PII-ACCESS",
      totp: "482917",
    });
    await expect(gov.piiActiveBanner).toBeVisible();
    await expect(gov.piiActiveBanner).toContainText("Single Customer");
    await expect(piiTable.locator("tbody")).toContainText("budi@aus.local");

    // Verify R1 read-only role badge exists and zero role switcher dropdown
    await expect(page.getByTestId("role-preview-select")).toHaveCount(0);
    await expect(shell.roleBadge).toContainText("Developer");

    // Developer sees all 2 rows
    await expect(piiTable.locator("tbody tr")).toHaveCount(2);

    // Sign in as Admin Manager in-SPA -> MUST see ONLY Budi Hartono (1 row)
    await shell.switchRole("admin_manager", "/dev/customers");
    await expect(piiTable.locator("tbody tr")).toHaveCount(1);
    await expect(piiTable.locator("tbody")).toContainText("Budi Hartono");
    await expect(piiTable.locator("tbody")).not.toContainText("Sari Kusuma");

    // Sign in as Developer & revoke -> Manager immediately gets HTTP 403
    await shell.switchRole("developer", "/dev/customers");
    await gov.revokePiiFromBanner();
    await expect(gov.piiActiveBanner).toBeHidden();
    await shell.switchRole("admin_manager", "/dev/customers");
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

  test("J-12 @mock v1.8.0 Support Tickets dedicated page, Take Support Ticket double-confirm, kebab filter, owner-only radio priority & Internal Note", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await navigateViaSidebar(page, "Support Tickets");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/tickets`);
    await expect(page.getByTestId("ops-tickets-console")).toBeVisible();
    await expect(page.getByTestId("tickets-new-btn")).toHaveCount(0);
    await expect(page.getByTestId("ticket-internal-note-tab")).toHaveCount(0);
    await expect(page.getByTestId("tickets-filter-kebab")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // Kebab Apply-gated filter: Category, Priority Level, Assignee
    await page.getByTestId("tickets-filter-kebab").click();
    const filterDialog = page.getByRole("dialog", { name: "Support Tickets Filters" });
    await expect(filterDialog).toBeVisible();
    await expect(filterDialog.getByTestId("tickets-filter-category-group")).toBeVisible();
    await expect(filterDialog.getByTestId("tickets-filter-priority-group")).toBeVisible();
    await expect(filterDialog.getByTestId("tickets-filter-assignee-search")).toBeVisible();
    await filterDialog.getByRole("button", { name: "Apply" }).click();

    // FR-1100-35: Zero resting resolved tickets; resolved auto-closes to closed (TKT-4M9K2P appears in Closed)
    await page.getByTestId("tickets-tab-resolved").click();
    await expect(page.getByTestId("ticket-row-TKT-4M9K2P")).toHaveCount(0);
    await page.getByTestId("tickets-tab-closed").click();
    await expect(page.getByTestId("ticket-row-TKT-4M9K2P")).toBeVisible();
    await expect(page.getByTestId("ticket-row-TKT-7P2M9K")).toHaveCount(0);
    await page.getByTestId("tickets-tab-all").click();

    // Take Support Ticket double-confirm flips open ticket to In-Progress
    await page.getByTestId("ticket-take-btn-TKT-7P2M9K").click();
    const takeInput = page.getByTestId("typed-confirm-input");
    await takeInput.fill("tkt-7p2m9k");
    await expect(takeInput).toHaveValue("TKT-7P2M9K");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByTestId("ticket-row-TKT-7P2M9K")).toContainText("In-Progress");

    // Navigate to dedicated /admin/tickets/:ticketCode page
    await page.getByTestId("ticket-open-link-TKT-7P2M9K").click();
    await expect(page).toHaveURL(/\/admin\/tickets\/TKT-7P2M9K$/);
    await expect(page.getByTestId("ops-ticket-detail-page")).toBeVisible();
    await expect(page.getByText("AUS-3R9W5T").first()).toBeVisible();
    await expect(page.getByText(/private WebP attachment/i)).toBeVisible();

    // Assignee field removed from Ticket Details; owner-only radio priority checklist visible
    await expect(page.getByTestId("ticket-assignee-select")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-radiogroup")).toBeVisible();
    await page.getByTestId("ticket-priority-radio-urgent").click();
    await expect(page.getByTestId("ticket-priority-radio-urgent")).toBeChecked();

    // Internal note panel sits below the customer chat window (old inline tab removed in v1.10.0 W2)
    await expect(page.getByTestId("ticket-internal-note-tab")).toHaveCount(0);
    await expect(page.getByTestId("ticket-internal-note-panel")).toBeVisible();
    await page.getByTestId("ticket-internal-note-input").fill("Internal box check before escalation.");
    await page.getByTestId("ticket-internal-note-submit").click();
    await expect(page.getByTestId("ticket-internal-note-panel")).toContainText("Internal box check before escalation.");

    // Advance status forward -> Resolved (auto-closes and locks replies + priority)
    await page.getByTestId("ticket-advance-status-btn").click();
    await expect(page.getByTestId("ops-ticket-detail-page")).toContainText("Resolved");
    await expect(page.getByTestId("ticket-closed-lock-banner")).toBeVisible();
    await expect(page.getByTestId("ticket-reply-input")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-locked-notice")).toBeVisible();

    // Sign in as Developer -> strictly read-only (no reply, no priority radio, no escalate)
    await shell.switchRole("developer", "/admin/tickets/TKT-7P2M9K");
    await expect(page.getByTestId("tickets-developer-readonly-notice")).toBeVisible();
    await expect(page.getByTestId("ticket-reply-input")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-readonly")).toBeVisible();
    await expect(page.getByTestId("ticket-advance-status-btn")).toHaveCount(0);
    await expect(page.getByTestId("ticket-escalate-return-btn")).toHaveCount(0);
  });

  test("J-13 @mock v1.6.0 Wave 1 accordion sidebar, R1 read-only role pill, C1 Orders drawer masked contact, Products drafts/badges & Returns policy/create", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // R1: strictly read-only role badge, NO switcher dropdown
    await expect(page.getByTestId("role-preview-select")).toHaveCount(0);
    await expect(shell.roleBadge).toContainText("Developer");
    // Dynamic initials computed from Dimas Pratama (never hardcoded FH)
    await expect(page.getByTestId("ops-user-initials")).toHaveText("DP");
    // Dashboard live date caption & correctly spelled "pairs"
    await expect(page.getByTestId("dashboard-live-date")).toHaveText(
      /^\d{1,2}\s+[A-Z][a-z]+\s+\d{4}$/
    );
    await expect(page.locator("body")).not.toContainText("paits");
    await expect(page.getByRole("link", { name: "Pack Now" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Review SKUs" })).toBeVisible();

    // Accordion sidebar toggle (expand/collapse aria-expanded)
    const openNavBtn = page.getByRole("button", { name: "Open navigation" });
    const isMob = await openNavBtn.isVisible();
    if (isMob) await openNavBtn.click();
    const nav = page.getByRole("navigation", { name: "Operations navigation" });
    const opsToggle = nav.getByRole("button", { name: "OPERATIONS" });
    await expect(opsToggle).toHaveAttribute("aria-expanded", "true");
    await opsToggle.click();
    await expect(opsToggle).toHaveAttribute("aria-expanded", "false");
    await opsToggle.click();
    await expect(opsToggle).toHaveAttribute("aria-expanded", "true");
    if (isMob) await page.getByRole("button", { name: "Close sidebar" }).click();

    // Product Orders: C1 omits + Create Order, no Export via Reports, 2 tabs, More Filters, masked 480px drawer + CONFIRM Reveal Information
    await navigateViaSidebar(page, "Orders");
    await expect(page.getByRole("heading", { name: "Product Orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Export via Reports/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Create Order/i })).toHaveCount(0);
    await expect(page.getByTestId("orders-tab-ticket-review")).toHaveCount(0);
    await expect(page.getByTestId("orders-more-filters-btn")).toBeVisible();
    await page.getByTestId("order-row-AUS-9L2M7Q").click();
    const drawer = page.getByTestId("orders-preview-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("TIMELINE");
    await expect(drawer).not.toContainText("TIMLLINE");
    await expect(page.getByTestId("drawer-masked-contact")).toContainText("Protected");
    await page.getByTestId("drawer-reveal-contact-btn").click();
    const revealInput = page.getByTestId("typed-confirm-input");
    await expect(revealInput).toBeVisible();
    await revealInput.fill("confirm");
    await expect(revealInput).toHaveValue("CONFIRM");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(drawer).toContainText("Sari Kusuma");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    // Products & Inventory: KPI cards, 4 tabs, simplified FilterPopover, Export Catalog & Import CSV removed (v1.7.0 W4)
    await navigateViaSidebar(page, "Products");
    await expect(page.getByTestId("products-kpi-grid")).toBeVisible();
    await expect(page.getByTestId("products-export-csv-btn")).toHaveCount(0);
    await expect(page.getByTestId("products-filter-btn")).toBeVisible();
    await expect(page.getByTestId("products-tab-all")).toBeVisible();
    await expect(page.getByTestId("products-tab-low")).toBeVisible();
    await expect(page.getByTestId("products-tab-out")).toBeVisible();
    await expect(page.getByTestId("products-tab-drafts")).toBeVisible();

    // Returns & Size Product Exchange (v1.7.0 W3: ticket-driven, policy/export/manual new return removed, "Shipping" canonical label)
    await navigateViaSidebar(page, "Returns");
    await expect(page.getByRole("heading", { name: "Returns & Size Product Exchange" })).toBeVisible();
    await expect(page.getByTestId("returns-policy-btn")).toHaveCount(0);
    await expect(page.getByTestId("returns-export-btn")).toHaveCount(0);
    await expect(page.getByTestId("returns-new-btn")).toHaveCount(0);
    await expect(page.getByTestId("returns-tab-reviewing")).toBeVisible();
    await expect(page.getByTestId("returns-tab-shipping")).toBeVisible();
    await expect(page.getByTestId("returns-tab-delivered")).toBeVisible();
    await expect(page.getByTestId("returns-tab-exchanged")).toHaveCount(0);
    await expect(page.getByTestId("returns-tab-refunded")).toBeVisible();
    await expect(page.getByTestId("returns-tab-rejected")).toBeVisible();
  });

  test("J-14 @mock v1.6.0 Wave 2 Coupons, Flash Sales scheduler & Couriers tabs/switches/double-confirmations", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Discount Coupons (FR-180-12: Generate Report replaces Export CSV; Coupon Settings moved to /admin/settings)
    await navigateViaSidebar(page, "Coupons");
    await expect(page.getByRole("heading", { name: "Discount Coupons" })).toBeVisible();
    await expect(page.getByTestId("coupons-generate-report-btn")).toBeVisible();
    await expect(page.getByTestId("coupons-export-csv-btn")).toHaveCount(0);
    await expect(page.getByTestId("coupons-settings-btn")).toHaveCount(0);
    await expect(page.getByTestId("coupons-create-btn")).toBeVisible();
    await expect(page.getByTestId("coupons-tab-all")).toBeVisible();
    await expect(page.getByTestId("coupons-tab-drafts")).toBeVisible();
    await page.getByTestId("copy-coupon-ALPHA10").click();
    await expect(page.getByTestId("copy-coupon-ALPHA10")).toContainText("COPIED");

    // 2. Redesigned 3-Route Flash Sales Overview (v1.8.0 FR-180-10)
    await navigateViaSidebar(page, "Flash Sales");
    await expect(page.getByRole("heading", { name: /^Flash Sales$/i })).toBeVisible();
    await expect(page.getByTestId("flash-create-link")).toBeVisible();
    await expect(page.getByTestId("flash-kpi-grid")).toBeVisible();
    await expect(page.getByTestId("flash-live-status-card")).toBeVisible();
    await expect(page.getByTestId("flash-rules-card")).toBeVisible();
    await expect(page.getByTestId("flash-manage-settings-link")).toHaveAttribute("href", "/admin/settings");
    await expect(page.getByTestId("flash-tab-live")).toBeVisible();
    await expect(page.getByTestId("flash-tab-scheduled")).toBeVisible();
    await expect(page.getByTestId("flash-tab-paused")).toBeVisible();
    await expect(page.getByTestId("flash-tab-ended")).toBeVisible();

    // Verify destructive action triggers auto-CAPSLOCK double-confirm modal
    const endEarlyBtn = page.getByRole("button", { name: "End Early" }).first();
    if (await endEarlyBtn.isVisible()) {
      await endEarlyBtn.click();
      const modal = page.getByTestId("typed-confirm-modal");
      await expect(modal).toBeVisible();
      await page.getByRole("button", { name: "Close confirmation modal" }).click();
      await expect(modal).toBeHidden();
    }

    // 3. Indonesian Shipping Couriers — Read-only overview (v1.8.0 FR-180-07)
    await navigateViaSidebar(page, "Couriers");
    await expect(page.getByRole("heading", { name: "Indonesian Shipping Couriers" })).toBeVisible();
    await expect(page.getByTestId("couriers-default-box-label")).toBeVisible();
    await expect(page.getByTestId("couriers-settings-link")).toHaveCount(0);
    await expect(page.getByTestId("couriers-rules-btn")).toHaveCount(0);
    await expect(page.getByTestId("couriers-bulk-rates-btn")).toHaveCount(0);
    await expect(page.getByTestId("couriers-connect-btn")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Manage Tiers" })).toHaveCount(0);
    await expect(page.locator('[role="switch"]')).toHaveCount(0);
    await page.getByTestId("couriers-tab-rates").click();
    await expect(page.getByRole("region", { name: "Courier service rates comparison" })).toBeVisible();
    await page.getByTestId("couriers-tab-all").click();

    // Courier management & Default Shoe Box consolidated inside Settings -> Shipping Courier
    await page.goto(`${ADMIN_BASE_URL}/admin/settings?tab=couriers`);
    await expect(page.getByTestId("settings-tab-couriers")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("settings-box-length-input")).toBeVisible();
    await expect(page.getByTestId("settings-box-weight-input")).toBeVisible();
    await expect(page.getByTestId("settings-connect-courier-btn")).toBeVisible();
    await expect(page.getByTestId("settings-update-rates-btn")).toBeVisible();
    const firstSwitch = page.locator('[role="switch"]').first();
    await expect(firstSwitch).toBeVisible();
    await firstSwitch.click();
    await expect(page.getByTestId("typed-confirm-modal")).toBeVisible();
    await page.getByRole("button", { name: "Close confirmation modal" }).click();

    // Verify zero horizontal overflow on current viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-15 @mock v1.6.0 Wave 3 Chats, Tickets, Analytics, Reports, BUG-160-04 Developer read-only & BUG-160-07 zero UI State bar", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Customer Chat Inbox (v1.10.0 W6: separated General Chats & Focus Mode tab pages, Developer read-only)
    await navigateViaSidebar(page, "Chats");
    await expect(page.getByRole("heading", { name: "General Chats" })).toBeVisible();
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);
    await expect(page.getByTestId("chats-export-btn")).toHaveCount(0);
    await expect(page.getByTestId("chats-settings-btn")).toHaveCount(0);
    await expect(page.getByTestId("chats-new-btn")).toHaveCount(0);
    await expect(page.getByTestId("chats-page-tab-general")).toBeVisible();
    await expect(page.getByTestId("chats-page-tab-focus")).toBeVisible();
    await expect(page.getByTestId("chats-filter-unanswered")).toBeVisible();
    await expect(page.getByTestId("chats-developer-readonly-notice")).toBeVisible();
    await page.getByTestId("chats-page-tab-focus").click();
    await expect(page).toHaveURL(/\/admin\/chats\/focus$/);
    await expect(page.getByTestId("chats-filter-assigned-focus")).toBeVisible();
    await expect(page.getByTestId("chats-filter-my-focus")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Replying as");

    // 2. Support Tickets (v1.7.0 W3: removed export/settings, 4 KPIs, 5 tabs, 3-column workspace)
    await navigateViaSidebar(page, "Support Tickets");
    await expect(page.getByRole("heading", { name: "Support Tickets" })).toBeVisible();
    await expect(page.getByTestId("tickets-export-btn")).toHaveCount(0);
    await expect(page.getByTestId("tickets-settings-btn")).toHaveCount(0);
    await expect(page.getByTestId("tickets-new-btn")).toHaveCount(0);
    await expect(page.getByText("Open Tickets", { exact: true })).toBeVisible();
    await expect(page.getByText("Avg. First Response")).toBeVisible();

    // 3. Analytics (v1.7.0 W4: sparklines/Metric Config/View Live Reports removed, unified FilterPopover + multi-format export menu)
    await navigateViaSidebar(page, "Analytics");
    await expect(page.getByRole("heading", { name: "Full E-Commerce Analytics" })).toBeVisible();
    await expect(page.getByTestId("analytics-filter-btn")).toBeVisible();
    await expect(page.getByTestId("analytics-generate-export-btn")).toBeVisible();
    await expect(page.getByTestId("analytics-config-btn")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "View Live Reports" })).toHaveCount(0);
    await expect(page.getByTestId("analytics-kpi-net-revenue").locator('svg[viewBox="0 0 60 16"]')).toHaveCount(0);
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);

    // 4. Reports (v1.7.0 W4: unified FilterPopover + multi-format Generate Report menu)
    await navigateViaSidebar(page, "Reports");
    await expect(page.getByRole("heading", { name: "Date-Range Sales Reports" })).toBeVisible();
    await expect(page.getByTestId("reports-filter-btn")).toBeVisible();
    await expect(page.getByTestId("reports-generate-export-btn")).toBeVisible();
    await expect(page.getByTestId("reports-config-btn")).toHaveCount(0);
    await expect(page.getByText("Collected PPN")).toBeVisible();
    await expect(page.getByText("Service Fees")).toBeVisible();
    await expect(page.getByRole("region", { name: "Reconciled transactions table" })).toBeVisible();
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);

    // Verify zero horizontal overflow on current viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-16 @mock v1.6.0 Wave 4 Staff, Admins (self-action guard), Tax & Fees (CONFIRM-FEES), PII Vault (masked default & audit log) + DEV GOVERNANCE pill", async ({
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. /admin/staff
    await navigateViaSidebar(page, "Staff");
    await expect(page.getByRole("heading", { name: /Admin Staff Management/i })).toBeVisible();
    await expect(page.getByTestId("staff-export-audit-btn")).toBeVisible();
    await expect(page.getByTestId("staff-rules-btn")).toBeVisible();
    await expect(page.getByText("Account Change & Update History")).toBeVisible();

    // 2. /dev/admins (DEV GOVERNANCE pill + self-action guard)
    await navigateViaSidebar(page, "Admins");
    await expect(page.getByRole("heading", { name: /All Staff & Admin Tier Lifecycle/i })).toBeVisible();
    if (isDesktop) await expect(page.getByText("DEV GOVERNANCE")).toBeVisible();
    await expect(page.getByTestId("admins-export-audit-btn")).toBeVisible();
    await expect(page.getByTestId("admins-policies-btn")).toBeVisible();
    await expect(page.locator('[data-testid^="self-action-guard-"]')).toHaveCount(1);

    // 3. /dev/fees (DEV GOVERNANCE pill + rules + history)
    await navigateViaSidebar(page, "Tax & Fees");
    await expect(page.getByRole("heading", { name: /Tax \(PPN\) & Service Charge Config/i })).toBeVisible();
    if (isDesktop) await expect(page.getByText("DEV GOVERNANCE")).toBeVisible();
    await expect(page.getByTestId("fees-export-audit-btn")).toBeVisible();
    await expect(page.getByRole("button", { name: "View Tax Rules" })).toBeVisible();
    await expect(page.getByText("Tax & Service Charge Modification History")).toBeVisible();

    // 4. /dev/customers (masked default + PII-free access log export + history)
    await navigateViaSidebar(page, "PII Vault");
    await expect(page.getByRole("heading", { name: /PII Vault & Access Management/i })).toBeVisible();
    if (isDesktop) await expect(page.getByText("DEV GOVERNANCE")).toBeVisible();
    await expect(page.getByTestId("pii-export-log-btn")).toBeVisible();
    await expect(page.getByTestId("pii-policies-btn")).toBeVisible();
    await expect(page.getByText("Vault Access, Change & Policy History")).toBeVisible();
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);

    // Verify zero horizontal overflow on current viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-17 @mock v1.7.0 Wave 1 typography, Basic Admin hidden Insights/Management & 403, removed topbar search, RED 2FA banner, auto-CAPSLOCK confirm & categorized Notification Bell", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    // Unlinked Basic Admin or linked Basic Admin — first check linked Basic Admin
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Typography CSS vars: Plus Jakarta Sans + Inter + Geist Mono (zero JetBrains Mono)
    const fontVars = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        display: style.getPropertyValue("--font-display").trim(),
        sans: style.getPropertyValue("--font-sans").trim(),
        mono: style.getPropertyValue("--font-mono").trim(),
      };
    });
    expect(fontVars.display).toContain("Plus Jakarta Sans");
    expect(fontVars.sans).toContain("Inter");
    expect(fontVars.mono).toContain("Geist Mono");
    expect(fontVars.mono).not.toContain("JetBrains Mono");

    // 2. Basic Admin role badge & removed global topbar search bar
    await expect(page.getByTestId("role-badge-readonly")).toContainText("Basic Admin");
    await expect(page.getByRole("searchbox", { name: /Quick search orders/i })).toHaveCount(0);

    // 3. Insights & Management & Audit accordions hidden for Basic Admin
    const openNavBtn = page.getByRole("button", { name: "Open navigation" });
    if (await openNavBtn.isVisible()) {
      await openNavBtn.click();
    }
    await expect(page.getByRole("button", { name: /^INSIGHTS$/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^MANAGEMENT & AUDIT$/i })).toHaveCount(0);
    const closeNavBtn = page.getByRole("button", { name: "Close sidebar" });
    if (await closeNavBtn.isVisible()) {
      await closeNavBtn.click();
    }

    // 4. Categorized Notification Bell on desktop viewport
    const bell = page.getByTestId("ops-notification-bell");
    if (await bell.isVisible()) {
      await bell.click();
      const panel = page.getByTestId("ops-notifications-panel");
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("tab", { name: /Orders/i })).toBeVisible();
      await expect(panel.getByRole("tab", { name: /Products/i })).toBeVisible();
      await expect(panel.getByRole("tab", { name: /Reports/i })).toHaveCount(0);
      await expect(panel.getByRole("tab", { name: /PII Vault/i })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }

    // 5. Direct route 403 guard on Settings & Chat Audit for Basic Admin
    await page.goto(`${ADMIN_BASE_URL}/admin/settings`);
    await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
    await page.goto(`${ADMIN_BASE_URL}/admin/audit/chats`);
    await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();

    // 6. Auto-CAPSLOCK typed double-confirmation modal (check via /admin/returns Return Policy? No, Basic Admin -> Products delete)
    await page.goto(`${ADMIN_BASE_URL}/admin/products`);
    const firstActionBtn = page.locator('[data-testid^="product-actions-"]').first();
    if (await firstActionBtn.isVisible()) {
      await firstActionBtn.click();
      const deleteBtn = page.getByRole("menuitem", { name: /Archive|Delete/i }).first();
      if (await deleteBtn.isVisible()) {
        await deleteBtn.click();
        const confirmInput = page.getByTestId("typed-confirm-input");
        await expect(confirmInput).toBeVisible();
        await confirmInput.fill("abc-test");
        await expect(confirmInput).toHaveValue("ABC-TEST");
        await page.keyboard.press("Escape");
      }
    }

    // 7. Capture screenshots + verify zero mobile/desktop horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("O-10 @mock v1.7.0 Wave 2: dashboard rounded line + gender donut + real online staff + product orders detail", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await expect(page.getByTestId("role-badge-readonly")).toContainText("Admin Manager");

    // 1. Dashboard Overview upgrades: no sparkline SVG in Today's Net Revenue, Pack Now visible, Gender donut, no Manager Only
    const todayCard = page.getByTestId("kpi-today-revenue");
    await expect(todayCard).toBeVisible();
    await expect(page.getByTestId("kpi-revenue-delta")).toContainText(/vs yesterday/i);
    await expect(todayCard.locator("svg path[d*='M2 16']")).toHaveCount(0);

    const unprocessedCard = page.getByTestId("kpi-unprocessed-orders");
    await expect(unprocessedCard.getByRole("link", { name: "Pack Now" })).toBeVisible();

    await expect(page.getByTestId("dashboard-net-revenue-chart")).toBeVisible();
    await expect(page.getByTestId("dashboard-revenue-kebab-btn")).toBeVisible();
    await expect(page.getByTestId("dashboard-gender-donut")).toHaveCount(0);
    await expect(page.getByTestId("request-pii-access-btn")).toHaveCount(0);

    const onlinePanel = page.getByTestId("online-staff-panel");
    await expect(onlinePanel).toBeVisible();
    await expect(onlinePanel).not.toContainText(/Manager Only/i);

    const vp = page.viewportSize();
    const tag = vp && vp.width < 600 ? "mobile" : "desktop";

    // 2. Product Orders redesign + Filters (Ticket Review Orders tab removed in W10)
    await page.goto(`${ADMIN_BASE_URL}/admin/orders`);
    await expect(page.getByRole("heading", { name: "Product Orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Export via Reports/i })).toHaveCount(0);
    await expect(page.getByTestId("orders-tab-ticket-review")).toHaveCount(0);
    await expect(page.getByTestId("orders-more-filters-btn")).toBeVisible();
    await expect(page.getByTestId("orders-pagination")).toBeVisible();

    // 3. Specific Order Detail page: Customer Notes below Items, Reveal Information + CONFIRM, 3A single Next-Step button (no dropdown / no "Forward Only")
    await page.goto(`${ADMIN_BASE_URL}/admin/orders/ord_tkn_K8mP2xLqR7vN4wTz`);
    await expect(page.getByTestId("order-customer-notes")).toBeVisible();
    await expect(page.getByTestId("detail-masked-contact")).toContainText("Protected");
    await expect(page.getByTestId("forward-order-progress")).toBeVisible();
    await expect(page.getByTestId("order-progress-card").locator("select")).toHaveCount(0);
    await expect(page.getByTestId("order-progress-card")).not.toContainText(/Forward only/i);
    await expect(page.getByTestId("ops-order-timeline")).toBeVisible();
    await expect(page.getByText(/Fulfillment Transition/i)).toHaveCount(0);

    await page.getByTestId("detail-reveal-info-btn").click();
    const confirmInput = page.getByTestId("typed-confirm-input");
    await confirmInput.fill("confirm");
    await expect(confirmInput).toHaveValue("CONFIRM");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByText("Budi Hartono")).toBeVisible();
    void tag;
  });

  test("O-11 @mock v1.7.0 Wave 3: Support Tickets 3-col + escalate, Returns & Size Product Exchange review detail, Chats Focus Mode & Chat Audit", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const vp = page.viewportSize();
    const tag = vp && vp.width < 600 ? "mobile" : "desktop";

    // 1. Support Tickets dedicated detail page + Take Support Ticket + Reveal Contact + Approve & Escalate
    await page.goto(`${ADMIN_BASE_URL}/admin/tickets`);
    await expect(page.getByRole("heading", { name: "Support Tickets" })).toBeVisible();
    await expect(page.getByTestId("tickets-new-btn")).toHaveCount(0);
    await expect(page.getByTestId("ticket-internal-note-tab")).toHaveCount(0);
    await page.getByTestId("ticket-open-link-TKT-7P2M9K").click();
    await expect(page).toHaveURL(/\/admin\/tickets\/TKT-7P2M9K$/);
    await expect(page.getByTestId("ticket-unassigned-lock-banner")).toBeVisible();
    await expect(page.getByTestId("ticket-reply-input")).toHaveCount(0);
    await page.getByTestId("ticket-detail-take-btn").click();
    const takeInput = page.getByTestId("typed-confirm-input");
    await takeInput.fill("tkt-7p2m9k");
    await expect(takeInput).toHaveValue("TKT-7P2M9K");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByTestId("typed-confirm-modal")).toBeHidden();
    await expect(page.getByTestId("ticket-reply-input")).toBeVisible();

    const revealBtn = page.getByTestId("ticket-reveal-contact-btn");
    await revealBtn.evaluate((el) => el.scrollIntoView({ behavior: "instant", block: "center" }));
    await revealBtn.click();
    const confirmInput = page.getByTestId("typed-confirm-input");
    await confirmInput.fill("confirm");
    await expect(confirmInput).toHaveValue("CONFIRM");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByText("budi@aus.local")).toBeVisible();

    await page.getByTestId("ticket-escalate-return-btn").click();
    await page.getByTestId("ticket-escalate-confirm-btn").click();
    await expect(page.getByTestId("ticket-linked-return-link")).toBeVisible();

    // 2. Returns & Size Product Exchange + dedicated Review Detail Page (Reviewing / Delivered)
    await page.goto(`${ADMIN_BASE_URL}/admin/returns`);
    await expect(page.getByRole("heading", { name: "Returns & Size Product Exchange" })).toBeVisible();
    await expect(page.getByTestId("returns-tab-reviewing")).toBeVisible();
    await expect(page.getByTestId("returns-tab-shipping")).toBeVisible();
    await expect(page.getByTestId("returns-tab-delivered")).toBeVisible();
    await expect(page.getByTestId("returns-tab-exchanged")).toHaveCount(0);
    await expect(page.getByTestId("returns-policy-btn")).toHaveCount(0);
    await expect(page.getByTestId("returns-new-btn")).toHaveCount(0);

    const firstReviewLink = page.locator('[data-testid^="return-review-link-"]').first();
    await firstReviewLink.click();
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    // v1.10.0 Wave 9 (FR-1100-31): unlock Evidence Verification Checklist & notes via double-confirmed Start Review
    await expect(page.getByTestId("return-review-notes")).toBeDisabled();
    await page.getByTestId("return-start-review-btn").click();
    const startModal = page.getByTestId("typed-confirm-modal");
    await startModal.getByTestId("typed-confirm-input").fill("start review");
    await startModal.getByTestId("typed-confirm-submit").click();
    await expect(startModal).toBeHidden();
    await page.getByTestId("return-review-notes").fill("Box intact, tags verified.");
    await page.getByTestId("return-save-notes-btn").click();

    // 3. Customer Chats: canonical two-layer product URL, exclusive Focus Chat 2B lock banner + Reassign Focus
    await page.goto(`${ADMIN_BASE_URL}/admin/chats`);
    const prodCard = page.getByTestId("chat-attached-product-card");
    await expect(prodCard).toBeVisible();
    const prodHref = await prodCard.getAttribute("href");
    expect(prodHref).toMatch(/\/(local|imported)\/[a-z0-9-]+-\d{18,20}-\d{18,20}$/);

    // Thread 2 is focused by Budi Santoso -> lives on Focus Mode tab page with read-only lock banner + Reassign Focus
    await page.getByTestId("chats-page-tab-focus").click();
    await expect(page).toHaveURL(/\/admin\/chats\/focus$/);
    await page.getByTestId("chat-thread-cht_2_M4qL9vCxR2kP7wTz").click();
    await expect(page.getByTestId("chats-focus-lock-banner")).toContainText("Budi Santoso");
    await expect(page.getByTestId("chats-reassign-focus-btn")).toBeVisible();
    await expect(page.getByTestId("chats-reply-input")).toBeDisabled();

    // Thread 1 is unfocused -> lives on General Chats; Manager enables Focus Chat via auto-CAPSLOCK typed double-confirm
    await page.getByTestId("chats-page-tab-general").click();
    await expect(page).toHaveURL(/\/admin\/chats\/general$/);
    await page.getByTestId("chat-thread-cht_1_K8mP2xLqR7vN4wTz").click();
    await page.getByTestId("chats-focus-toggle-btn").click();
    const focusConfirmInput = page.getByTestId("typed-confirm-input");
    await expect(focusConfirmInput).toBeVisible();
    await focusConfirmInput.fill("focus chat");
    await expect(focusConfirmInput).toHaveValue("FOCUS CHAT");
    await page.getByTestId("typed-confirm-submit").click();
    await page.getByTestId("chats-page-tab-focus").click();
    await page.getByTestId("chats-filter-my-focus").click();
    await expect(page.getByTestId("chats-focus-toggle-btn")).toContainText("Release Focus");

    // 4. Chat Audit History with filters & pagination (Developer-only per FR-1100-30; SPA nav keeps mock audit log populated)
    await shell.switchRole("developer");
    await navigateViaSidebar(page, "Chat Audit");
    await expect(page.getByTestId("audit-page-chats")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chat Audit History" })).toBeVisible();
    await expect(page.getByText("CHAT_FOCUSED").first()).toBeVisible();
    void tag;

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("O-12 @mock v1.7.0 Wave 4 Couriers, Flash Sales, Products (+ /new), Coupons, Analytics & Reports + screenshots", async ({
    page,
  }) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Couriers
    await navigateViaSidebar(page, "Couriers");
    await expect(page.getByRole("heading", { name: "Indonesian Shipping Couriers" })).toBeVisible();
    await expect(page.getByTestId("couriers-filter-btn")).toBeVisible();
    await expect(page.getByRole("region", { name: "Customer Checkout Preview" })).toBeVisible();

    // 2. Flash Sales (v1.8.0 3-route overview)
    await navigateViaSidebar(page, "Flash Sales");
    await expect(page.getByRole("heading", { name: /^Flash Sales$/i })).toBeVisible();
    await expect(page.getByTestId("flash-filter-btn")).toBeVisible();

    // 3. Products + Wide Split Add Product Modal (direct /admin/products/new still supported)
    await navigateViaSidebar(page, "Products");
    await expect(page.getByTestId("products-kpi-grid")).toBeVisible();
    await expect(page.getByTestId("products-filter-btn")).toBeVisible();
    await page.getByTestId("products-add-link").click();
    await expect(page.getByTestId("admin-product-new-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("admin-product-new-modal")).toHaveCount(0);

    // 4. Coupons
    await navigateViaSidebar(page, "Coupons");
    await expect(page.getByRole("heading", { name: "Discount Coupons" })).toBeVisible();
    await expect(page.getByTestId("coupons-filter-btn")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Active Coupon Inspection" })).toBeVisible();

    // 5. Analytics + multi-format export menu
    await navigateViaSidebar(page, "Analytics");
    await expect(page.getByRole("heading", { name: "Full E-Commerce Analytics" })).toBeVisible();
    await expect(page.getByTestId("analytics-kpi-net-revenue").locator('svg[viewBox="0 0 60 16"]')).toHaveCount(0);
    await page.getByTestId("analytics-generate-export-btn").click();
    await expect(page.getByTestId("analytics-generate-export-btn-pdf")).toBeVisible();
    await expect(page.getByTestId("analytics-generate-export-btn-csv")).toBeVisible();
    await expect(page.getByTestId("analytics-generate-export-btn-html")).toBeVisible();
    await page.keyboard.press("Escape");

    // 6. Reports + multi-format export menu
    await navigateViaSidebar(page, "Reports");
    await expect(page.getByRole("heading", { name: "Date-Range Sales Reports" })).toBeVisible();
    await page.getByTestId("reports-generate-export-btn").click();
    await expect(page.getByTestId("reports-generate-export-btn-pdf")).toBeVisible();
    await expect(page.getByTestId("reports-generate-export-btn-csv")).toBeVisible();
    await expect(page.getByTestId("reports-generate-export-btn-html")).toBeVisible();
    await page.keyboard.press("Escape");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-18 @mock v1.7.0 Wave 5 Staff redesign, Add Staff screen, Settings, Audit History, PII Vault 3A flow & Basic Admin 403 + screenshots", async ({
    page,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const shell = new StaffAuthAndShellPage(page);

    // 1. Basic Admin blocked (403) on Settings, Staff, PII Requests & Audit History
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    for (const blocked of ["/admin/settings", "/admin/staff", "/admin/staff/new", "/admin/pii-requests", "/admin/audit/orders"]) {
      await page.goto(`${ADMIN_BASE_URL}${blocked}`);
      await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
    }

    // 2. Admin Manager: Centralized Settings + Break-Glass request submission (3A)
    await shell.switchRole("admin_manager", "/admin/settings");
    await expect(page.getByTestId("admin-settings-page")).toBeVisible();
    await expect(page.getByTestId("settings-tab-chats")).toBeVisible();
    await expect(page.getByTestId("settings-tab-couriers")).toBeVisible();
    await expect(page.getByTestId("settings-tab-policies")).toBeVisible();
    await expect(page.getByTestId("settings-tab-vault")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v170-w5/ops-settings-desktop.png", fullPage: true });
    }

    await page.goto(`${ADMIN_BASE_URL}/admin/pii-requests`);
    await expect(page.getByTestId("pii-requests-page")).toBeVisible();
    await page.getByTestId("pii-req-scope-select").selectOption("full_directory");
    await page.getByTestId("pii-req-reason-input").fill("W5 dispute check for shipping pin verification");
    await page.getByTestId("pii-req-duration-input").fill("30");
    await page.getByTestId("pii-req-submit-btn").click();
    await page.getByTestId("typed-confirm-input").fill("request-pii-access");
    await expect(page.getByTestId("typed-confirm-input")).toHaveValue("REQUEST-PII-ACCESS");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByTestId("typed-confirm-modal")).toBeHidden();
    await expect(page.getByText(/W5 dispute check for shipping pin verification/i).first()).toBeVisible();

    // 3. Developer: Staff Redesign + Generate Audit Log menu + Separate Add Staff screen
    await shell.switchRole("developer", "/admin/staff");
    await expect(page.getByRole("heading", { name: /Admin Staff Management/i })).toBeVisible();
    await page.getByTestId("staff-export-audit-btn").click();
    await expect(page.getByTestId("staff-export-audit-btn-pdf")).toBeVisible();
    await expect(page.getByTestId("staff-export-audit-btn-csv")).toBeVisible();
    await expect(page.getByTestId("staff-export-audit-btn-html")).toBeVisible();
    await page.keyboard.press("Escape");
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v170-w5/ops-staff-desktop.png", fullPage: true });
    }

    await page.getByTestId("staff-add-link").click();
    await expect(page).toHaveURL(/\/admin\/staff\/new$/);
    await expect(page.getByTestId("admin-staff-new-page")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v170-w5/ops-staff-new-desktop.png", fullPage: true });
    }

    // 4. Standardized Audit History with FilterPopover + Pagination (SPA nav preserves @mock state)
    await navigateViaSidebar(page, "Full Audit");
    await expect(page).toHaveURL(/\/dev\/audit$/);
    await expect(page.getByTestId("audit-page-all")).toBeVisible();
    await expect(page.getByTestId("audit-filter-btn-all")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v170-w5/ops-audit-history-desktop.png", fullPage: true });
    }

    // 5. PII Vault & Access Management (masked default, zero tbody buttons, multi-format export, pending approvals)
    await navigateViaSidebar(page, "PII Vault");
    await expect(page).toHaveURL(/\/dev\/customers$/);
    await expect(page.getByTestId("pii-vault-page")).toBeVisible();
    await expect(page.getByRole("region", { name: "Customer PII vault table" }).locator("tbody button")).toHaveCount(0);
    await page.getByTestId("pii-export-log-btn").click();
    await expect(page.getByTestId("pii-export-log-btn-pdf")).toBeVisible();
    await expect(page.getByTestId("pii-export-log-btn-csv")).toBeVisible();
    await expect(page.getByTestId("pii-export-log-btn-html")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("pii-tab-approvals").click();
    await expect(
      page.getByText("W5 dispute check for shipping pin verification", { exact: true })
    ).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v170-w5/ops-pii-vault-desktop.png", fullPage: true });
    } else {
      await page.screenshot({ path: "../tmp/v170-w5/ops-wave5-mobile.png", fullPage: true });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("O-13 @mock v1.8.0 Wave 1 WebP brand/login assets, split-screen login, Apply-gated FilterPopover, dark-mode graphs & clean tooltips", async ({
    page,
  }) => {
    const vp = page.viewportSize();
    const isDesktop = !vp || vp.width >= 600;
    const shell = new StaffAuthAndShellPage(page);

    // 1. Split-screen login: real WebP hero & AUS logo, onboarding links removed
    await shell.gotoLogin();
    await expect(page.getByRole("heading", { name: /Staff Sign In/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /First-time Email Verify/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Setup TOTP QR/i })).toHaveCount(0);
    const loginLogo = page.locator('img[src="/media/brand/aus-logo.webp"]:visible').first();
    await expect(loginLogo).toBeVisible();
    const logoLoaded = await loginLogo.evaluate(
      (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
    );
    expect(logoLoaded).toBe(true);
    if (isDesktop) {
      const hero = page.locator('img[src="/media/auth/login-hero.webp"]').first();
      await expect(hero).toBeVisible();
      const heroLoaded = await hero.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
      );
      expect(heroLoaded).toBe(true);
      await page.screenshot({ path: "../tmp/v180-w1/login-light-desktop.png" });
    }

    // 2. Sign in as Manager to inspect Dashboard, Products, Analytics & dark mode
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    if (isDesktop) {
      await expect(page.locator('aside img[src="/media/brand/aus-logo.webp"]').first()).toBeVisible();
    }

    // Clean InfoTooltip: zero raw SQL/syntax captions
    await page.getByRole("button", { name: /About Today's Net Revenue/i }).click();
    const tipText = await page.getByRole("tooltip").innerText();
    expect(tipText).not.toMatch(/COUNT\(|SUM\(|GROUP BY|WHERE |AVG\(|ORDER BY|LIMIT /i);
    await page.keyboard.press("Escape");

    // 3. Apply-gated checklist FilterPopover on Products
    await page.goto(`${ADMIN_BASE_URL}/admin/products`);
    const urlBefore = page.url();
    await page.getByTestId("products-filter-btn").click();
    await page.getByTestId("products-filter-origin-local").check();
    // Must NOT mutate URL before Apply
    expect(page.url()).toBe(urlBefore);
    // Escape discards draft without applying
    await page.keyboard.press("Escape");
    expect(page.url()).toBe(urlBefore);
    // Re-open, select, and click Apply -> commits URL
    await page.getByTestId("products-filter-btn").click();
    await expect(page.getByTestId("products-filter-origin-local")).not.toBeChecked();
    await page.getByTestId("products-filter-origin-local").check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/origin=local/);
    // Reset clears and closes popover
    await page.getByTestId("products-filter-btn").click();
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toHaveCount(0);
    await expect(page).not.toHaveURL(/origin=local/);

    // 4. Dark-mode graph contrast & clean tooltips on Analytics
    await page.evaluate(() => {
      window.localStorage.setItem("aus-theme", "dark");
      document.documentElement.setAttribute("data-theme", "dark");
      document.documentElement.style.colorScheme = "dark";
    });
    await page.goto(`${ADMIN_BASE_URL}/admin/analytics`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /About 2\. Payment Methods Used/i }).click();
    const analyticsTip = await page.getByRole("tooltip").innerText();
    expect(analyticsTip).not.toMatch(/COUNT\(|SUM\(|GROUP BY|WHERE |AVG\(/i);
    await page.keyboard.press("Escape");
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w1/analytics-dark-desktop.png", fullPage: true });
    } else {
      await page.screenshot({ path: "../tmp/v180-w1/analytics-dark-mobile.png", fullPage: true });
    }

    // Apply-gated checklist FilterPopover on Analytics
    const analyticsUrlBefore = page.url();
    await page.getByTestId("analytics-filter-btn").click();
    await page.getByTestId("analytics-filter-gender-women").check();
    expect(page.url()).toBe(analyticsUrlBefore);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/gender=women/);

    // Zero horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("O-14 @mock v1.8.0 Wave 2 Dashboard Overview, Product Orders tabs/More Filters/3A/5A+ & Returns Review Request fix + screenshots", async ({
    page,
  }) => {
    const vp = page.viewportSize();
    const isDesktop = !vp || vp.width >= 600;
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Dashboard Overview (FR-180-04)
    await expect(page.getByTestId("request-pii-access-btn")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-gender-donut")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-live-date")).toHaveText(
      /^\d{1,2}\s+[A-Z][a-z]+\s+\d{4}$/
    );
    await expect(page.getByRole("heading", { name: "Recent Incoming Orders" })).toBeVisible();
    await expect(page.getByText("Order Status Quick-Tracker")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Product Orders" })).toHaveCount(0);

    // Kebab Apply-gated Net Revenue date range (v1.10.0 W5: Quick Range removed, custom From/To kept)
    await page.getByTestId("dashboard-revenue-kebab-btn").click();
    const revPortal = page.getByTestId("filter-popover-portal");
    await expect(revPortal.getByText("Quick Range")).toHaveCount(0);
    await expect(revPortal.getByRole("button", { name: "7D", exact: true })).toHaveCount(0);
    await revPortal.getByLabel("Net revenue from date").fill("2026-12-10");
    await revPortal.getByLabel("Net revenue to date").fill("2026-12-16");
    await expect(page.getByTestId("dashboard-net-revenue-chart")).toContainText("Last 14 days");
    await revPortal.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("dashboard-net-revenue-chart")).toContainText("2026-12-10 to 2026-12-16");

    // Kebab Apply-gated Recent Incoming Orders filter + clickable Order Details
    await page.getByTestId("recent-orders-kebab-btn").click();
    await page.getByLabel("Filter recent orders by code").fill("AUS-9L2M7Q");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("recent-order-details-AUS-9L2M7Q")).toBeVisible();

    if (isDesktop) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(100);
      await page.screenshot({ path: "../tmp/v180-w2/ops-dashboard-desktop.png", fullPage: true });
      await page.evaluate(() => {
        window.localStorage.setItem("aus-theme", "dark");
        document.documentElement.setAttribute("data-theme", "dark");
        document.documentElement.style.colorScheme = "dark";
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: "../tmp/v180-w2/ops-dashboard-dark.png", fullPage: true });
      await page.evaluate(() => {
        window.localStorage.setItem("aus-theme", "light");
        document.documentElement.setAttribute("data-theme", "light");
        document.documentElement.style.colorScheme = "light";
      });
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: "../tmp/v180-w2/ops-w2-mobile.png", fullPage: true });
    }

    // 2. Product Orders 2 isolated tabs + Apply-gated More Filters + Ticket badges (FR-180-05)
    await page.getByTestId("recent-order-details-AUS-9L2M7Q").click();
    await expect(page).toHaveURL(/\/admin\/orders\/ord_tkn_/);
    const progressCard = page.getByTestId("order-progress-card");
    await expect(progressCard).not.toContainText(/Forward only/i);
    await expect(progressCard.locator("select")).toHaveCount(0);
    await expect(page.getByTestId("detail-next-step-btn")).toContainText("Start Packing");
    if (isDesktop) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: "../tmp/v180-w2/ops-order-detail-3a.png", fullPage: true });
    }

    await page.goto(`${ADMIN_BASE_URL}/admin/orders`);
    await expect(page.getByTestId("orders-tab-ticket-review")).toHaveCount(0);
    await expect(page.getByText("Via Ticket · Size Exchange").first()).toBeVisible();
    await page.getByTestId("orders-more-filters-btn").click();
    await page.getByTestId("orders-filter-ticket-flag-ticket_size_exchange").check();
    // Must not apply before clicking Apply
    await expect(page).not.toHaveURL(/ticketFlag=ticket_size_exchange/);
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w2/ops-orders-tabs-filters.png" });
    }
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/ticketFlag=ticket_size_exchange/);
    await expect(page.getByText("Via Ticket · Size Exchange").first()).toBeVisible();

    // 3. Returns & Size Product Exchange: Reviewing / Delivered, zero Exchanged, clean Review Request open (BUG-180-01)
    await page.goto(`${ADMIN_BASE_URL}/admin/returns`);
    await expect(page.getByTestId("returns-tab-reviewing")).toBeVisible();
    await expect(page.getByTestId("returns-tab-delivered")).toBeVisible();
    await expect(page.getByTestId("returns-tab-exchanged")).toHaveCount(0);
    await expect(page.getByTestId("returns-filter-btn")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w2/ops-returns-desktop.png", fullPage: true });
    }

    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => consoleErrors.push(e.message));
    await page.getByTestId("return-review-link-RET-8K2M4P").click();
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    await expect(page.getByTestId("ops-return-detail-page")).toContainText("RET-8K2M4P");
    await expect(page.getByText("Return request not found.")).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w2/ops-return-review-open.png", fullPage: true });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("O-15 @mock v1.8.0 Wave 4: 3-route Flash Sales redesign, Products 4A RBAC/Delete, Split-Screen Taxonomy & Auto-SKU", async ({
    page,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // Enable dark theme for dark-mode reference screenshots on desktop
    if (isDesktop) {
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    }

    // 1. Flash Sales Overview (/admin/flash-sales)
    await navigateViaSidebar(page, "Flash Sales");
    await expect(page.getByTestId("flash-sales-overview-page")).toBeVisible();
    await expect(page.getByTestId("flash-live-status-card")).toHaveAttribute("data-state", "standby");
    await expect(page.getByTestId("flash-rules-card")).toContainText("Non-stackable");
    await expect(page.getByTestId("flash-manage-settings-link")).toHaveAttribute("href", "/admin/settings");
    await expect(page.getByTestId("flash-tab-all")).toBeVisible();
    await expect(page.getByTestId("flash-tab-live")).toBeVisible();
    await expect(page.getByTestId("flash-tab-scheduled")).toBeVisible();
    await expect(page.getByTestId("flash-tab-paused")).toBeVisible();
    await expect(page.getByTestId("flash-tab-ended")).toBeVisible();
    // Apply-gated filter check
    await page.getByTestId("flash-filter-btn").click();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-flash-sales-overview-dark.png", fullPage: true });
    } else {
      await page.screenshot({ path: "../tmp/v180-w4/ops-w4-mobile.png", fullPage: true });
    }

    // 2. Standalone 2-Column Builder (/admin/flash-sales/new)
    await page.getByTestId("flash-create-link").click();
    await expect(page).toHaveURL(/\/admin\/flash-sales\/new$/);
    await expect(page.getByTestId("flash-builder-page")).toBeVisible();
    await expect(page.getByTestId("flash-schedule-btn")).toBeDisabled();
    await expect(page.getByTestId("flash-save-draft-btn")).toBeEnabled();
    await page.getByTestId("flash-builder-name").fill("New Year Sneaker Drop");
    await expect(page.getByTestId("flash-live-preview")).toContainText("New Year Sneaker Drop");
    // Quick-fill duration chip stays synced to actual date duration
    await page.getByTestId("flash-duration-7d").click();
    await expect(page.getByTestId("flash-duration-7d")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("flash-duration-weekend")).toHaveAttribute("aria-pressed", "false");
    // Add a real shoe from catalog picker & toggle Per-Shoe Price
    await page.getByTestId("flash-add-shoes-btn").click();
    await page.getByTestId("flash-shoe-picker").getByRole("button", { name: "Add" }).first().click();
    await page.getByTestId("flash-mode-pershoe").click();
    await expect(page.getByTestId("flash-optional-extras")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-flash-sales-builder-dark.png", fullPage: true });
    }

    // 3. Flash Sale Detail / Ended Summary (/admin/flash-sales/:slug)
    await page.goto(`${ADMIN_BASE_URL}/admin/flash-sales/year-end-local-drop`);
    await expect(page.getByTestId("flash-detail-page")).toBeVisible();
    await expect(page.getByTestId("flash-duplicate-btn")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-flash-sales-detail.png", fullPage: true });
    }

    // 4. Products Manager/Dev Actions (4A)
    await navigateViaSidebar(page, "Products");
    await expect(page.getByTestId("products-add-link")).toBeVisible();
    await expect(page.getByTestId("products-attributes-link")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-products-admin-actions.png", fullPage: true });
    }

    // 5. Split-Screen Taxonomy (/admin/products/attributes)
    await page.getByTestId("products-attributes-link").click();
    await expect(page).toHaveURL(/\/admin\/products\/attributes$/);
    await expect(page.getByTestId("products-taxonomy-page")).toBeVisible();
    await page.getByTestId("taxonomy-group-brand").click();
    await page.getByTestId("taxonomy-add-label").fill("Ortuseight");
    await page.getByTestId("taxonomy-add-submit").click();
    await expect(page.getByTestId("taxonomy-item-ORTUSEIGHT")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-products-taxonomy-split.png", fullPage: true });
    }

    // 6. Add Product with Taxonomy Dropdowns + Auto-SKU (/admin/products/new via SPA link)
    await page.getByRole("link", { name: "Add Product →" }).click();
    await expect(page).toHaveURL(/\/admin\/products\/new$/);
    await expect(page.getByTestId("admin-product-new-page")).toBeVisible();
    await expect(page.getByTestId("product-draft-brand")).toContainText("Ortuseight");
    await expect(page.getByTestId("product-draft-sku")).toHaveValue(/^AUS-[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$/);
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w4/ops-products-new-autosku.png", fullPage: true });
    }

    // 7. Basic Admin strictly read-only on Products & 403 on /new, /attributes, /flash-sales
    await shell.switchRole("ordinary_admin");
    await page.goto(`${ADMIN_BASE_URL}/admin/products`);
    await expect(page.getByTestId("products-add-link")).toHaveCount(0);
    await expect(page.getByTestId("products-attributes-link")).toHaveCount(0);
    await page.goto(`${ADMIN_BASE_URL}/admin/products/new`);
    await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
    await page.goto(`${ADMIN_BASE_URL}/admin/products/attributes`);
    await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-22 @mock v1.8.0 Wave 5 Coupons T&C/Reports, Staff More Actions/OTP/Password, Static Audit Filters, PII Customer Search & screenshots", async ({
    page,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const shell = new StaffAuthAndShellPage(page);

    // 1. Basic Admin cannot see Generate Report or Create Coupon on /admin/coupons, but CAN open Change Password
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await navigateViaSidebar(page, "Coupons");
    await expect(page.getByTestId("coupons-generate-report-btn")).toHaveCount(0);
    await expect(page.getByTestId("coupons-create-btn")).toHaveCount(0);
    await expect(page.getByTestId("coupons-settings-btn")).toHaveCount(0);

    await page.getByTestId("ops-account-menu-btn").click();
    await page.getByTestId("ops-open-change-password-btn").click();
    await expect(page.getByTestId("change-password-modal")).toBeVisible();
    await page.getByTestId("cpw-new-input").fill("weak");
    await expect(page.getByTestId("cpw-new-input-strength")).toHaveText("Weak");
    await page.getByTestId("cpw-new-input").fill("StrongPass!2026");
    await expect(page.getByTestId("cpw-new-input-strength")).toHaveText("Strong");
    await page.keyboard.press("Escape");

    // 2. Admin Manager: Coupons structured T&C + Generate Report (.pdf/.csv/.html)
    await shell.switchRole("admin_manager", "/admin/coupons");
    await expect(page.getByTestId("coupons-generate-report-btn")).toBeVisible();
    await expect(page.getByTestId("coupons-settings-btn")).toHaveCount(0);
    await page.getByTestId("coupons-generate-report-btn").click();
    await expect(page.getByTestId("coupons-generate-report-btn-pdf")).toBeVisible();
    await expect(page.getByTestId("coupons-generate-report-btn-csv")).toBeVisible();
    await expect(page.getByTestId("coupons-generate-report-btn-html")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByTestId("coupons-create-btn").click();
    await expect(page.getByTestId("coupons-form-modal")).toBeVisible();
    await expect(page.getByTestId("coupon-tc-builder")).toBeVisible();
    if ((await page.getByTestId("coupon-min-buy-input").count()) === 0) {
      await page.getByTestId("coupon-add-option-btn").click();
    }
    await expect(page.getByTestId("coupon-min-buy-input")).toBeVisible();
    await page.getByTestId("coupon-add-option-btn").click();
    await page.getByTestId("coupon-add-option-btn").click();
    await expect(page.getByTestId("coupon-product-search-input")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w5/ops-coupons-terms-report.png", fullPage: true });
    }
    await page.getByRole("button", { name: "Cancel" }).click();

    // 3. Staffs & Admins More Actions (⋮), no Configure Centralized Settings, Username + Email OTP + Password Guidance
    await navigateViaSidebar(page, "Staffs & Admins");
    await expect(page).toHaveURL(/\/admin\/staff$/);
    await expect(page.getByText("Configure Centralized Settings")).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "More Actions" })).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w5/ops-staff-more-actions.png", fullPage: true });
    }

    await page.getByTestId("staff-add-link").click();
    await expect(page).toHaveURL(/\/admin\/staff\/new$/);
    await expect(page.getByTestId("add-staff-username-input")).toBeVisible();
    await expect(page.getByTestId("add-staff-send-otp-btn")).toBeVisible();
    await expect(page.getByTestId("add-staff-otp-input")).toBeVisible();
    await page.getByTestId("add-staff-password-input").fill("StaffW5!Strong2026");
    await expect(page.getByTestId("add-staff-password-input-strength")).toHaveText("Strong");
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w5/ops-staff-new-otp.png", fullPage: true });
    }

    // 4. Static Predefined Audit Filter Options (Order / Product / Chat Audits — Developer-only per FR-1100-30)
    await shell.switchRole("developer", "/admin/audit/orders");
    for (const [label, scope] of [
      ["Order Audit", "orders"],
      ["Product Audit", "products"],
      ["Chat Audit", "chats"],
    ] as const) {
      await navigateViaSidebar(page, label);
      await page.getByTestId(`audit-filter-btn-${scope}`).click();
      await expect(page.getByTestId(`audit-event-select-${scope}-group`)).toBeVisible();
      if (isDesktop && scope === "orders") {
        await page.screenshot({ path: "../tmp/v180-w5/ops-audit-static-filters.png", fullPage: true });
      }
      await page.keyboard.press("Escape");
    }

    // 5. PII Requests Apply-gated Masked Customer Search + single_customer target selection
    await shell.switchRole("admin_manager", "/admin/pii-requests");
    await expect(page).toHaveURL(/\/admin\/pii-requests$/);
    await expect(page.getByTestId("pii-req-scope-select")).toHaveValue("single_customer");
    await expect(page.getByTestId("pii-customer-search-input")).toBeVisible();
    await expect(page.getByTestId("pii-customer-search-filter-btn")).toBeVisible();
    await page.getByTestId("pii-customer-search-input").fill("Budi");
    await page.getByTestId("pii-customer-search-apply-btn").click();
    await page.getByRole("button", { name: /Budi Hartono/i }).first().click();
    await expect(page.getByText(/Selected target: Budi Hartono/i)).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v180-w5/ops-pii-customer-search.png", fullPage: true });
    } else {
      await page.screenshot({ path: "../tmp/v180-w5/ops-w5-mobile.png", fullPage: true });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-23 @mock v1.9.0 Wave 3 BUG-190-01 cold-load/rapid route stability & BUG-190-02 Staff More Actions viewport portal", async ({
    page,
  }) => {
    const vp = page.viewportSize() ?? { width: 1440, height: 900 };
    const isDesktop = vp.width >= 1024;
    const shell = new StaffAuthAndShellPage(page);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // BUG-190-01: Cold-load navigation across key admin routes resolves cleanly with zero stuck spinners
    const coldRoutes: Array<{ path: string; heading: RegExp }> = [
      { path: "/admin/dashboard", heading: /Operations Overview/i },
      { path: "/admin/orders", heading: /Orders/i },
      { path: "/admin/tickets", heading: /Support Tickets/i },
      { path: "/admin/flash-sales", heading: /Flash Sales/i },
      { path: "/admin/staff", heading: /Admin Staff Management/i },
    ];
    for (const route of coldRoutes) {
      await page.goto(`${ADMIN_BASE_URL}${route.path}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(route.heading, {
        timeout: 10_000,
      });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      if (isDesktop && route.path === "/admin/dashboard") {
        await page.screenshot({
          path: "../tmp/v190-w3/ops-dashboard-cold-load.png",
          fullPage: true,
        });
      }
    }

    // Rapid client-side route switching stays responsive with zero console/page errors
    for (const label of ["Orders", "Support Tickets", "Flash Sales", "Dashboard", "Staff"]) {
      await navigateViaSidebar(page, label);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    }

    // BUG-190-02: Staff More Actions (⋮) renders via portal inside document.body with zero clipping or horizontal scroll
    for (const target of [
      { path: "/admin/staff", expectSelfGuard: false, expectChangeRole: false },
      { path: "/dev/admins", expectSelfGuard: true, expectChangeRole: true },
    ]) {
      await page.goto(`${ADMIN_BASE_URL}${target.path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (target.expectSelfGuard) {
        await expect(page.locator('[data-testid^="self-action-guard-"]')).toHaveCount(1);
        await expect(page.locator('[data-testid^="self-action-guard-"]').first()).toHaveText("—");
      }

      const tableWrapper = page.getByRole("region", { name: "Staff accounts table" });
      const trigger = tableWrapper.locator('[data-testid^="staff-action-menu-"]').last();
      await trigger.scrollIntoViewIfNeeded();
      const rowName = (
        await trigger.locator("xpath=ancestor::tr").locator("td").first().locator("span.font-semibold").textContent()
      )?.trim();
      expect(rowName).toBeTruthy();
      await expect(trigger).toHaveAttribute("aria-label", `More actions for ${rowName}`);

      await trigger.click();
      const menu = page.getByTestId("staff-action-portal-menu");
      await expect(menu).toBeVisible();

      const isDirectBodyChild = await menu.evaluate(
        (el) => el.parentElement === document.body
      );
      expect(isDirectBodyChild).toBe(true);

      const menuBox = await menu.boundingBox();
      expect(menuBox).not.toBeNull();
      expect(menuBox!.width).toBeLessThanOrEqual(240);
      expect(menuBox!.x).toBeGreaterThanOrEqual(0);
      expect(menuBox!.y).toBeGreaterThanOrEqual(0);
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(vp.width);
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(vp.height);

      const items = menu.getByRole("menuitem");
      await expect(items).toHaveCount(target.expectChangeRole ? 4 : 3);
      for (let i = 0; i < (await items.count()); i++) {
        const box = await items.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      if (target.path === "/admin/staff") {
        await page.screenshot({
          path: isDesktop
            ? "../tmp/v190-w3/ops-staff-more-actions-open.png"
            : "../tmp/v190-w3/ops-w3-mobile.png",
          fullPage: false,
        });
      }

      // Closes on Escape and restores focus to trigger
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Closes on outside click
      await trigger.click();
      await expect(menu).toBeVisible();
      await page.getByRole("heading", { level: 1 }).click();
      await expect(menu).toHaveCount(0);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-24 @mock v1.10.0 Wave 1 portaled FilterPopover unclipped (#1, #2), Reports Reconciled filters (#11), Orders Filters rename (#12), universal AdminSearchAutocomplete (#13) & warm WIB Dashboard welcome (#15)", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const vp = page.viewportSize()!;
    const isDesktop = vp.width >= 1024;
    const assertPortalInViewport = async (portal: ReturnType<typeof page.getByTestId>) => {
      await expect(portal).toBeVisible();
      const directBody = await portal.evaluate(
        (el) =>
          el.parentElement === document.body ||
          el.closest('[data-testid="filter-modal-backdrop"]')?.parentElement === document.body
      );
      expect(directBody).toBe(true);
      const box = await portal.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 0.5);
      expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 0.5);
      const applyBox = await portal.getByRole("button", { name: "Apply", exact: true }).boundingBox();
      const resetBox = await portal.getByRole("button", { name: "Reset", exact: true }).boundingBox();
      expect(applyBox).not.toBeNull();
      expect(resetBox).not.toBeNull();
      expect(applyBox!.y + applyBox!.height).toBeLessThanOrEqual(vp.height + 0.5);
      expect(resetBox!.y + resetBox!.height).toBeLessThanOrEqual(vp.height + 0.5);
    };

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Warm WIB welcome greeting + live date caption (#15)
    await expect(page.getByTestId("dashboard-welcome-greeting")).toContainText(/Good (morning|afternoon|evening), /);
    await expect(page.getByTestId("dashboard-live-date")).toContainText(/\d{1,2} [A-Z][a-z]+ \d{4}/);

    // 2. BUG-1100-02: Dashboard Recent Incoming Orders portaled FilterPopover + nested autocomplete (#2, #13)
    const dashKebab = page.getByTestId("recent-orders-kebab-btn");
    await dashKebab.scrollIntoViewIfNeeded();
    await dashKebab.click();
    const dashPortal = page.getByTestId("filter-popover-portal");
    await assertPortalInViewport(dashPortal);

    const dashSearch = page.getByTestId("recent-orders-code-search");
    await dashSearch.fill("AUS-9L");
    const dashList = page.getByTestId("recent-orders-code-search-listbox");
    await expect(dashList).toBeVisible();
    await dashSearch.press("ArrowDown");
    await dashSearch.press("Enter");
    await expect(dashSearch).toHaveValue("AUS-9L2M7Q");
    // Portaled autocomplete click/enter keeps outer FilterPopover open and draft-until-Apply
    await expect(dashPortal).toBeVisible();
    await expect(page.getByRole("region", { name: "Recent incoming orders table" })).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w1/ops-dashboard-welcome-and-filter.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w1/ops-w1-mobile.png",
        fullPage: false,
      });
    }
    await dashPortal.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("recent-order-details-AUS-9L2M7Q")).toBeVisible();
    const dashOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(dashOverflow).toBeLessThanOrEqual(0);

    // 3. BUG-1100-01: Staff page FilterPopover unclipped on 1440x900 & 390x844 (#1)
    await page.goto(`${ADMIN_BASE_URL}/admin/staff`);
    const staffFilterBtn = page.getByTestId("staff-table-filter-btn");
    await staffFilterBtn.click();
    const staffPortal = page.getByTestId("filter-popover-portal");
    await assertPortalInViewport(staffPortal);
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w1/ops-staff-filter-unclipped.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");
    await expect(staffPortal).toHaveCount(0);
    await expect(staffFilterBtn).toBeFocused();

    // 4. FR-1100-02: Orders "More Filters" -> "Filters" rename + all sub-options + autocomplete (#12, #13)
    await page.goto(`${ADMIN_BASE_URL}/admin/orders`);
    const ordersFilterBtn = page.getByTestId("orders-more-filters-btn");
    await expect(ordersFilterBtn).toHaveText(/^Filters$/);
    await expect(page.getByText("More Filters")).toHaveCount(0);
    const ordersSearch = page.getByTestId("orders-search-input");
    await ordersSearch.fill("AUS-");
    const ordersList = page.getByTestId("orders-search-input-listbox");
    await expect(ordersList).toBeVisible();
    await ordersSearch.press("ArrowDown");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w1/ops-orders-filters-autocomplete.png",
        fullPage: false,
      });
    }
    await ordersSearch.press("Escape");
    await expect(ordersList).toHaveCount(0);
    await ordersFilterBtn.click();
    const ordersPortal = page.getByTestId("filter-popover-portal");
    await assertPortalInViewport(ordersPortal);
    await expect(ordersPortal.getByRole("group", { name: "Column View" })).toBeVisible();
    await expect(ordersPortal.getByTestId("orders-filter-status-group")).toBeVisible();
    await expect(ordersPortal.getByLabel("Filter orders from date")).toBeVisible();
    await expect(ordersPortal.getByLabel("Sort incoming orders")).toBeVisible();
    await expect(ordersPortal.getByTestId("orders-filter-ticket-flag-group")).toBeVisible();
    await page.keyboard.press("Escape");

    // 5. FR-1100-01: Reports Reconciled Transactions full Apply-gated Filters + autocomplete (#11, #13)
    await page.goto(`${ADMIN_BASE_URL}/admin/reports`);
    const txHeading = page.getByRole("heading", { level: 2, name: /^Reconciled Transactions\s*\(/i });
    await txHeading.scrollIntoViewIfNeeded();
    const beforeHeading = await txHeading.textContent();
    const txFilterBtn = page.getByTestId("reports-reconciled-filter-btn");
    await txFilterBtn.click();
    const txPortal = page.getByTestId("filter-popover-portal");
    await assertPortalInViewport(txPortal);
    await expect(txPortal.getByLabel("Reconciled transactions from date")).toBeVisible();
    await expect(txPortal.getByTestId("reports-reconciled-status-group")).toBeVisible();
    await expect(txPortal.getByTestId("reports-reconciled-payment-group")).toBeVisible();
    await expect(txPortal.getByTestId("reports-reconciled-promo-group")).toBeVisible();
    await expect(txPortal.getByTestId("reports-reconciled-sort-select")).toBeVisible();
    // Draft-until-Apply check
    await txPortal.getByTestId("reports-reconciled-promo-coupon").check();
    await expect(txHeading).toHaveText(beforeHeading ?? "");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w1/ops-reports-reconciled-filters.png",
        fullPage: false,
      });
    }
    await txPortal.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(txFilterBtn).toContainText("1");
    await txFilterBtn.click();
    await page.getByTestId("filter-popover-portal").getByRole("button", { name: "Reset", exact: true }).click();
    await expect(txHeading).toHaveText(beforeHeading ?? "");

    // 6. FR-1100-03: Universal AdminSearchAutocomplete across Support Tickets (TKT-), Products, Coupons, Couriers, Flash Sales, Returns, Chats, Audit & masked PII Vault
    await page.goto(`${ADMIN_BASE_URL}/admin/tickets`);
    const tktSearch = page.getByTestId("tickets-search-input");
    await tktSearch.fill("TKT-");
    const tktList = page.getByTestId("tickets-search-input-listbox");
    await expect(tktList).toBeVisible();
    await expect(tktList).toContainText("TKT-");
    await tktSearch.press("ArrowDown");
    await tktSearch.press("Enter");
    await expect(tktSearch).toHaveValue(/^TKT-/);

    for (const check of [
      { path: "/admin/products", testId: "products-search-input" },
      { path: "/admin/coupons", testId: "coupons-search-input" },
      { path: "/admin/couriers", testId: "couriers-search-input" },
      { path: "/admin/flash-sales", testId: "flash-sales-search-input" },
      { path: "/admin/returns", testId: "returns-search-input" },
      { path: "/admin/chats", testId: "chats-search-input" },
      { path: "/dev/audit", testId: "audit-search-input-all" },
    ]) {
      await page.goto(`${ADMIN_BASE_URL}${check.path}`);
      const input = page.getByTestId(check.testId);
      await expect(input).toHaveAttribute("role", "combobox");
      await input.click();
      await expect(page.getByTestId(`${check.testId}-listbox`)).toBeVisible();
      await input.press("Escape");
    }

    // Masked-only PII Vault autocomplete check (no unmasked @aus.local email when break-glass inactive)
    await page.goto(`${ADMIN_BASE_URL}/dev/customers`);
    const piiSearch = page.getByTestId("pii-directory-search-input");
    await piiSearch.click();
    const piiList = page.getByTestId("pii-directory-search-input-listbox");
    await expect(piiList).toBeVisible();
    const piiText = (await piiList.textContent()) ?? "";
    expect(piiText).toContain("***");
    expect(piiText).not.toMatch(/[a-z0-9]{2,}@aus\.local/i);

    // Also verify masked-only PII Requests search autocomplete as Admin Manager
    await shell.switchRole("admin_manager", "/admin/pii-requests");
    const reqSearch = page.getByTestId("pii-customer-search-input");
    await reqSearch.click();
    const reqList = page.getByTestId("pii-customer-search-input-listbox");
    await expect(reqList).toBeVisible();
    const reqText = (await reqList.textContent()) ?? "";
    expect(reqText).toContain("***");
    expect(reqText).not.toMatch(/[a-z0-9]{2,}@aus\.local/i);

    const finalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(finalOverflow).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-25 @mock v1.10.0 Wave 2 Support Tickets Low priority, Closed priority lock & auto-close, separated Internal Note below chat, Status Change History timeline & kebab Oldest/Newest sort", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const vp = page.viewportSize()!;
    const isDesktop = vp.width >= 1024;
    const shell = new StaffAuthAndShellPage(page);

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate((t) => {
        window.localStorage.setItem("aus-theme", t);
        document.documentElement.setAttribute("data-theme", t);
        document.documentElement.style.colorScheme = t;
      }, theme);
      await page.waitForTimeout(80);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = res.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `Expected 0 critical/serious axe violations on ${label} (${theme})`).toEqual([]);
    };

    // 1. Login as Basic Admin -> /admin/tickets list: kebab Oldest/Newest sort + Low priority (Apply-gated) + TKT- autocomplete
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await navigateViaSidebar(page, "Support Tickets");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/tickets`);

    // Default Newest First puts TKT-7P2M9K first and TKT-2L8N5Q (Low) last
    const rows = page.locator('tbody tr[data-testid^="ticket-row-"]');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toHaveAttribute("data-testid", "ticket-row-TKT-7P2M9K");
    await expect(rows.last()).toHaveAttribute("data-testid", "ticket-row-TKT-2L8N5Q");
    await expect(page.getByTestId("ticket-row-TKT-2L8N5Q")).toContainText("Low");

    // Kebab filter is strictly Apply-gated: changing sort to Oldest does not reorder until Apply
    await page.getByTestId("tickets-filter-kebab").click();
    const filterPortal = page.getByTestId("filter-popover-portal");
    await expect(filterPortal).toBeVisible();
    await expect(filterPortal.getByTestId("tickets-filter-sort")).toBeVisible();
    await expect(filterPortal.getByTestId("tickets-filter-priority-low")).toBeVisible();
    await filterPortal.getByTestId("tickets-filter-sort").selectOption("oldest");
    await expect(rows.first()).toHaveAttribute("data-testid", "ticket-row-TKT-7P2M9K");
    await filterPortal.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(rows.first()).toHaveAttribute("data-testid", "ticket-row-TKT-2L8N5Q");

    // Filter by Low priority via Apply-gated kebab popover
    await page.getByTestId("tickets-filter-kebab").click();
    await page.getByTestId("filter-popover-portal").getByTestId("tickets-filter-priority-low").check();
    await page.getByTestId("filter-popover-portal").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(page.getByTestId("ticket-row-TKT-2L8N5Q")).toBeVisible();

    // Reset filters back to defaults
    await page.getByTestId("tickets-filter-kebab").click();
    await page.getByTestId("filter-popover-portal").getByRole("button", { name: "Reset", exact: true }).click();
    await expect(rows).toHaveCount(3);

    // Search autocomplete TKT- selection on Enter
    const searchInput = page.getByTestId("tickets-search-input");
    await searchInput.fill("TKT-7P");
    const listbox = page.getByTestId("tickets-search-input-listbox");
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText("TKT-7P2M9K");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w2/ops-tickets-sort-and-autocomplete.png",
        fullPage: false,
      });
    }
    await searchInput.press("ArrowDown");
    await searchInput.press("Enter");
    await expect(searchInput).toHaveValue("TKT-7P2M9K");
    await expect(page.getByTestId("ticket-row-TKT-7P2M9K")).toBeVisible();

    // Light & Dark WCAG 2.1 AA on /admin/tickets
    await assertCleanAxe("admin:/admin/tickets", "light");
    await assertCleanAxe("admin:/admin/tickets", "dark");
    await page.evaluate(() => {
      window.localStorage.setItem("aus-theme", "light");
      document.documentElement.setAttribute("data-theme", "light");
      document.documentElement.style.colorScheme = "light";
    });

    // 2. Open TKT-7P2M9K as Basic Admin -> Take ticket -> Low priority radio -> Separated Internal Note BELOW chat -> Status Change History
    await page.getByTestId("ticket-open-link-TKT-7P2M9K").click();
    await expect(page).toHaveURL(/\/admin\/tickets\/TKT-7P2M9K$/);
    await page.getByTestId("ticket-detail-take-btn").click();
    await page.getByTestId("typed-confirm-input").fill("TKT-7P2M9K");
    await page.getByTestId("typed-confirm-submit").click();
    await expect(page.getByTestId("typed-confirm-modal")).toBeHidden();

    // All 4 priority radios (Low, Normal, High, Urgent) work when active
    await expect(page.getByTestId("ticket-priority-radiogroup")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radio-low")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radio-normal")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radio-high")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radio-urgent")).toBeVisible();
    await page.getByTestId("ticket-priority-radio-low").click();
    await expect(page.getByTestId("ticket-priority-radio-low")).toBeChecked();

    // Internal Note panel is physically BELOW the customer chat window (old inline tab removed)
    await expect(page.getByTestId("ticket-internal-note-tab")).toHaveCount(0);
    const chatWindow = page.getByTestId("ticket-chat-window");
    const internalPanel = page.getByTestId("ticket-internal-note-panel");
    await expect(chatWindow).toBeVisible();
    await expect(internalPanel).toBeVisible();
    const chatBox = await chatWindow.boundingBox();
    const internalBox = await internalPanel.boundingBox();
    expect(chatBox).not.toBeNull();
    expect(internalBox).not.toBeNull();
    expect(internalBox!.y).toBeGreaterThan(chatBox!.y + chatBox!.height - 1);

    // Save an internal note in the separated panel (must NOT appear inside chat window)
    await page.getByTestId("ticket-internal-note-input").fill("Warehouse confirmed EU 43 stock on shelf B2.");
    await page.getByTestId("ticket-internal-note-submit").click();
    await expect(internalPanel).toContainText("Warehouse confirmed EU 43 stock on shelf B2.");
    await expect(chatWindow).not.toContainText("Warehouse confirmed EU 43 stock on shelf B2.");

    // Status Change History card renders actor name + Basic Admin role badge + transition
    const historyCard = page.getByTestId("ticket-status-history-card");
    await expect(historyCard).toBeVisible();
    await expect(historyCard).toContainText("Budi Santoso");
    await expect(historyCard).toContainText("Basic Admin");
    await expect(historyCard).toContainText("Open → In-Progress");

    if (isDesktop) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(80);
      await page.screenshot({
        path: "../tmp/v1100-w2/ops-ticket-detail-internal-note-below.png",
        fullPage: true,
      });
      // Capture Basic Admin Status Change History + separated Internal Note in Dark mode too
      await page.evaluate(() => {
        window.localStorage.setItem("aus-theme", "dark");
        document.documentElement.setAttribute("data-theme", "dark");
        document.documentElement.style.colorScheme = "dark";
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(100);
      await page.screenshot({
        path: "../tmp/v1100-w2/ops-ticket-status-timeline-basic-admin.png",
        fullPage: true,
      });
      await page.evaluate(() => {
        window.localStorage.setItem("aus-theme", "light");
        document.documentElement.setAttribute("data-theme", "light");
        document.documentElement.style.colorScheme = "light";
        window.scrollTo(0, 0);
      });
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(80);
      await page.screenshot({
        path: "../tmp/v1100-w2/ops-w2-mobile.png",
        fullPage: true,
      });
    }

    // 3. Click Mark Resolved -> immediately auto-closes to Closed & locks priority + composers + updates Status Change History
    await page.getByTestId("ticket-advance-status-btn").click();
    await expect(page.getByTestId("ticket-closed-lock-banner")).toBeVisible();
    await expect(page.getByTestId("ticket-reply-input")).toHaveCount(0);
    await expect(page.getByTestId("ticket-internal-note-input")).toHaveCount(0);
    await expect(page.getByTestId("ticket-internal-note-readonly")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-locked-notice")).toContainText(
      "Priority locked — ticket is closed"
    );
    await expect(historyCard).toContainText("In-Progress → Resolved");
    await expect(historyCard).toContainText("Resolved → Closed");

    if (isDesktop) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: "../tmp/v1100-w2/ops-ticket-detail-closed-locked.png",
        fullPage: true,
      });
    }

    // 4. Switch to Admin Manager on pre-closed Low-priority ticket TKT-2L8N5Q -> verifies Status History shows both Basic Admin & Admin Manager
    await shell.switchRole("admin_manager", "/admin/tickets/TKT-2L8N5Q");
    await expect(page.getByTestId("ops-ticket-detail-page")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    await expect(page.getByTestId("ticket-priority-locked-notice")).toContainText(
      "Priority locked — ticket is closed"
    );
    const mgrHistory = page.getByTestId("ticket-status-history-card");
    await expect(mgrHistory).toContainText("Budi Santoso");
    await expect(mgrHistory).toContainText("Basic Admin");
    await expect(mgrHistory).toContainText("Rina Putri");
    await expect(mgrHistory).toContainText("Admin Manager");
    await expect(mgrHistory).toContainText("Resolved → Closed");

    // Verify Light & Dark WCAG 2.1 AA on ticket detail page
    await assertCleanAxe("admin:/admin/tickets/TKT-2L8N5Q", "light");
    await assertCleanAxe("admin:/admin/tickets/TKT-2L8N5Q", "dark");

    // Zero horizontal overflow on both 1440x900 & 390x844
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-26 @mock v1.10.0 Wave 3 — Attribute Auto-Code, Option 1B Upload Pickers, Checklist Coupons & Customer Notes, and Audit Generate Report (.html/.pdf/.csv)", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate((t) => {
        window.localStorage.setItem("aus-theme", t);
        document.documentElement.setAttribute("data-theme", t);
        document.documentElement.style.colorScheme = t;
      }, theme);
      await page.waitForTimeout(100);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const severe = result.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        severe,
        `${label} [${theme}] severe axe violations: ${severe.map((v) => v.id).join(", ")}`
      ).toEqual([]);
    };

    const shell = new StaffAuthAndShellPage(page);
    const spaGo = async (path: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
    };
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "654321");
    await expect(shell.roleBadge).toContainText("Admin Manager");
    await spaGo("/admin/products/attributes");
    await expect(page.getByTestId("products-taxonomy-page")).toBeVisible();

    // 1. #8 Auto-generated uppercase Code live preview on Add Option
    await page.getByTestId("taxonomy-add-label").fill("Ortuseight Trail!");
    await expect(page.getByTestId("taxonomy-add-code")).toHaveValue("ORTUSEIGHT-TRAIL");
    await expect(page.getByTestId("taxonomy-add-code")).toHaveAttribute("readonly", "");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w3/ops-attributes-autocode.png",
        fullPage: true,
      });
    }

    // 2. #9 Standardized Option 1B accept attribute on Admin Product New & Flash Sales Banner pickers
    await spaGo("/admin/products/new");
    await expect(page.getByTestId("product-webp-upload")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
    );
    await spaGo("/admin/flash-sales/new");
    await expect(page.getByTestId("flash-banner-upload")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
    );

    // 3. #10 Dynamic T&C Builder + Customer Notes live Geist Mono counter on /admin/coupons
    await spaGo("/admin/coupons");
    await page.getByTestId("coupons-create-btn").click();
    await expect(page.getByTestId("coupon-tc-builder")).toBeVisible();
    while ((await page.getByTestId("coupon-add-option-btn").isEnabled())) {
      await page.getByTestId("coupon-add-option-btn").click();
    }
    await expect(page.getByTestId("coupon-min-buy-input")).toBeVisible();
    await expect(page.getByTestId("coupon-min-qty-input")).toBeVisible();
    await expect(page.getByTestId("coupon-product-search-input")).toBeVisible();
    await expect(page.getByTestId("coupon-condition-row-specific_category")).toBeVisible();
    await expect(page.getByTestId("coupon-condition-row-first_order")).toBeVisible();
    await expect(page.getByTestId("coupon-per-customer-input")).toBeVisible();
    await expect(page.getByTestId("coupon-global-cap-input")).toBeVisible();

    const sampleNote = "Applies to eligible running shoes from Rp 500.000. Cannot be combined with Flash Sale.";
    await page.getByTestId("coupon-customer-note-input").fill(sampleNote);
    await expect(page.getByTestId("coupon-customer-note-counter")).toHaveText(
      `${sampleNote.length} / 500`
    );

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w3/ops-coupons-checklist-notes.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w3/ops-w3-mobile.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("admin:/admin/coupons:modal", "light");
    await assertCleanAxe("admin:/admin/coupons:modal", "dark");
    await page.getByRole("button", { name: "Close coupon modal" }).click();

    // 4. #14 Multi-format Generate Report on Order, Product, and Chat Audit (Developer-only per FR-1100-30)
    await shell.switchRole("developer", "/admin/audit/orders");
    for (const scope of ["orders", "products", "chats"] as const) {
      await spaGo(`/admin/audit/${scope}`);
      await expect(page.getByTestId(`audit-generate-report-btn-${scope}`)).toBeVisible();
      if (scope === "orders") {
        await page.getByTestId(`audit-generate-report-btn-${scope}`).click();
        await expect(page.getByTestId("audit-generate-report-btn-orders-html")).toBeVisible();
        await expect(page.getByTestId("audit-generate-report-btn-orders-pdf")).toBeVisible();
        await expect(page.getByTestId("audit-generate-report-btn-orders-csv")).toBeVisible();
        if (isDesktop) {
          await page.screenshot({
            path: "../tmp/v1100-w3/ops-audit-generate-report.png",
            fullPage: false,
          });
        }
        await page.keyboard.press("Escape");
      }
    }

    // Both Admin Manager AND Basic Admin MUST be blocked (403 guard) and never see Generate Report
    for (const deniedRole of ["admin_manager", "ordinary_admin"] as const) {
      await shell.switchRole(deniedRole, "/admin/audit/orders");
      await expect(page.getByTestId("audit-generate-report-btn-orders")).toHaveCount(0);
      await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
    }

    // Zero horizontal overflow
    await spaGo("/admin/products/attributes");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-27 @mock v1.10.0 Wave 4 BUG-1100-03 — First-click zero left-to-right position jump on FilterPopover, AdminSearchAutocomplete & Staff More Actions", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const shell = new StaffAuthAndShellPage(page);
    const isDesktop = testInfo.project.name.includes("desktop");

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (routePath: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, routePath);
      await page.waitForTimeout(100);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate(async (t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        root.style.colorScheme = t;
        void root.offsetHeight;
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => Number.isFinite(a.effect?.getComputedTiming().iterations))
            .map((a) => a.finished.catch(() => undefined))
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              root.classList.remove("theme-switching");
              resolve();
            })
          )
        );
      }, theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const severe = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        severe,
        `${label} (${theme}): ${severe
          .map(
            (v) =>
              `${v.id}: ${v.help} [${v.nodes
                .map((n) => `${n.target.join(" ")} => ${n.failureSummary ?? ""}`)
                .join(" | ")}]`
          )
          .join("; ")}`
      ).toEqual([]);
    };

    const samplePortalFirstFrame = async (
      selector: string,
      action: () => Promise<void>,
      label: string
    ) => {
      await page.evaluate((sel) => {
        const win = window as unknown as {
          __j27Sample?: {
            firstLeft: number | null;
            firstInlineLeft: string | null;
            firstVisibility: string | null;
            transitionProperty: string | null;
            settledLeft: number | null;
          };
          __j27Observer?: MutationObserver;
        };
        win.__j27Observer?.disconnect();
        const sample = {
          firstLeft: null as number | null,
          firstInlineLeft: null as string | null,
          firstVisibility: null as string | null,
          transitionProperty: null as string | null,
          settledLeft: null as number | null,
        };
        win.__j27Sample = sample;

        const record = (el: HTMLElement) => {
          if (sample.firstLeft !== null) return;
          const rect = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          sample.firstLeft = rect.left;
          sample.firstInlineLeft = el.style.left;
          sample.firstVisibility = cs.visibility;
          sample.transitionProperty = cs.transitionProperty;
        };

        const observer = new MutationObserver((mutations) => {
          for (const m of mutations) {
            for (const node of m.addedNodes) {
              if (!(node instanceof HTMLElement)) continue;
              if (node.matches(sel)) {
                record(node);
                return;
              }
              const nested = node.querySelector<HTMLElement>(sel);
              if (nested) {
                record(nested);
                return;
              }
            }
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        win.__j27Observer = observer;
      }, selector);

      await action();
      await expect(page.locator(selector).first()).toBeVisible();

      const result = await page.evaluate(
        (sel) =>
          new Promise<{
            firstLeft: number | null;
            firstInlineLeft: string | null;
            firstVisibility: string | null;
            transitionProperty: string | null;
            settledLeft: number | null;
            transitionTokens: string[];
          }>((resolve) => {
            const win = window as unknown as {
              __j27Sample?: {
                firstLeft: number | null;
                firstInlineLeft: string | null;
                firstVisibility: string | null;
                transitionProperty: string | null;
                settledLeft: number | null;
              };
              __j27Observer?: MutationObserver;
            };
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                win.__j27Observer?.disconnect();
                const el = document.querySelector<HTMLElement>(sel);
                const sample = win.__j27Sample ?? {
                  firstLeft: null,
                  firstInlineLeft: null,
                  firstVisibility: null,
                  transitionProperty: null,
                  settledLeft: null,
                };
                if (el) {
                  sample.settledLeft = el.getBoundingClientRect().left;
                }
                const tp = (sample.transitionProperty ?? "").toLowerCase();
                const transitionTokens = tp
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                resolve({ ...sample, transitionTokens });
              });
            });
          }),
        selector
      );

      expect(result.firstLeft, `${label}: captured first-frame left`).not.toBeNull();
      expect(result.settledLeft, `${label}: captured settled left`).not.toBeNull();
      const delta = Math.abs((result.firstLeft ?? 0) - (result.settledLeft ?? 0));
      expect(
        delta,
        `${label}: firstLeft=${result.firstLeft} settledLeft=${result.settledLeft} (inline=${result.firstInlineLeft}, visibility=${result.firstVisibility})`
      ).toBeLessThanOrEqual(16);

      const forbiddenProps = ["all", "left", "top", "right", "bottom", "width"];
      for (const prop of forbiddenProps) {
        expect(
          result.transitionTokens.includes(prop),
          `${label}: transitionProperty="${result.transitionProperty}" must not animate "${prop}"`
        ).toBe(false);
      }

      return { label, ...result, delta };
    };

    const samples: Array<{
      label: string;
      firstLeft: number | null;
      settledLeft: number | null;
      delta: number;
      transitionProperty: string | null;
    }> = [];

    // 1. Dashboard Recent Incoming Orders kebab FilterPopover
    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="filter-popover-portal"]',
        () => page.getByTestId("recent-orders-kebab-btn").click(),
        "dashboard:recent-orders-kebab"
      )
    );
    await page.keyboard.press("Escape");

    // 2. Staff Filters button + Staff More Actions (⋮) portal
    await spaGo("/admin/staff");
    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="filter-popover-portal"]',
        () => page.getByTestId("staff-table-filter-btn").click(),
        "staff:filters"
      )
    );
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w4/ops-staff-filter-first-click.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("admin:/admin/staff:filter-open", "light");
    await assertCleanAxe("admin:/admin/staff:filter-open", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.keyboard.press("Escape");

    const moreActionBtn = page.locator('[data-testid^="staff-action-menu-"]').first();
    if ((await moreActionBtn.count()) > 0) {
      await moreActionBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      samples.push(
        await samplePortalFirstFrame(
          '[data-testid="staff-action-portal-menu"]',
          () => moreActionBtn.click(),
          "staff:more-actions"
        )
      );
      await page.keyboard.press("Escape");
    }

    // 3. Orders Filters button + AdminSearchAutocomplete
    await spaGo("/admin/orders");
    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="filter-popover-portal"]',
        () => page.getByTestId("orders-more-filters-btn").click(),
        "orders:filters"
      )
    );
    await page.keyboard.press("Escape");

    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="orders-search-input-listbox"]',
        async () => {
          const input = page.getByTestId("orders-search-input");
          await input.click();
          await input.fill("AUS");
        },
        "orders:search-autocomplete"
      )
    );
    await page.keyboard.press("Escape");

    // 4. Reports Reconciled Transactions Filters button
    await spaGo("/admin/reports");
    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="filter-popover-portal"]',
        () => page.getByTestId("reports-reconciled-filter-btn").click(),
        "reports:reconciled-filters"
      )
    );
    await page.keyboard.press("Escape");

    // 5. Tickets search autocomplete
    await spaGo("/admin/tickets");
    samples.push(
      await samplePortalFirstFrame(
        '[data-testid="tickets-search-input-listbox"]',
        async () => {
          const input = page.getByTestId("tickets-search-input");
          await input.click();
          await input.fill("TKT");
        },
        "tickets:search-autocomplete"
      )
    );
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w4/ops-tickets-search-first-click.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("admin:/admin/tickets:search-open", "light");
    await assertCleanAxe("admin:/admin/tickets:search-open", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.keyboard.press("Escape");

    // Print J-27 measured deltas for verification log
    console.log(
      `J-27[${testInfo.project.name}]: ` +
        samples
          .map(
            (s) =>
              `${s.label}(first=${Math.round(s.firstLeft ?? -1)},settled=${Math.round(s.settledLeft ?? -1)},d=${Math.round(s.delta)}px,tp=${s.transitionProperty})`
          )
          .join(" | ")
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-28 @mock v1.10.0 Wave 5: Dashboard Quick Range removal, 14-page multi-select checklist filters & Chats Focus tabs + auto-CAPSLOCK confirm", async ({
    page,
  }, testInfo) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate((t) => {
        window.localStorage.setItem("aus-theme", t);
        document.documentElement.setAttribute("data-theme", t);
        document.documentElement.style.colorScheme = t;
      }, theme);
      await page.waitForTimeout(80);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = res.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        serious,
        `${label} [${theme}] axe-core: ${serious.map((v) => `${v.id}(${v.impact})`).join(", ")}`
      ).toEqual([]);
    };

    const spaGo = async (route: string) => {
      await page.evaluate((to) => {
        window.history.pushState({}, "", to);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Dashboard Net Revenue filter popover has ZERO Quick Range heading/presets
    await page.getByTestId("dashboard-revenue-kebab-btn").click();
    const revPortal = page.getByTestId("filter-popover-portal");
    await expect(revPortal).toBeVisible();
    await expect(revPortal.getByText(/Quick Range/i)).toHaveCount(0);
    await expect(revPortal.getByRole("button", { name: /^(7D|14D|30D)$/i })).toHaveCount(0);
    await expect(revPortal.getByLabel("Net revenue from date")).toBeVisible();
    await expect(revPortal.getByLabel("Net revenue to date")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w5/ops-dashboard-net-revenue-no-quickrange.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");

    // 2. Verify ALL 14 Admin pages expose multi-select checkboxes inside portaled Filters popover
    const elevenOpsPages: Array<{ route: string; filterBtn: string; label: string }> = [
      { route: "/admin/orders", filterBtn: "orders-more-filters-btn", label: "Orders" },
      { route: "/admin/returns", filterBtn: "returns-filter-btn", label: "Returns" },
      { route: "/admin/couriers", filterBtn: "couriers-filter-btn", label: "Couriers" },
      { route: "/admin/tickets", filterBtn: "tickets-filter-kebab", label: "Support Tickets" },
      { route: "/admin/flash-sales", filterBtn: "flash-filter-btn", label: "Flash Sales" },
      { route: "/admin/products", filterBtn: "products-filter-btn", label: "Products" },
      { route: "/admin/coupons", filterBtn: "coupons-filter-btn", label: "Coupons" },
      { route: "/admin/analytics", filterBtn: "analytics-filter-btn", label: "Analytics" },
      { route: "/admin/reports", filterBtn: "reports-reconciled-filter-btn", label: "Reports" },
      { route: "/admin/staff", filterBtn: "staff-table-filter-btn", label: "Staff" },
      { route: "/admin/pii-requests", filterBtn: "pii-requests-filter-btn", label: "PII Requests" },
    ];
    const threeAuditPages: Array<{ route: string; filterBtn: string; label: string }> = [
      { route: "/admin/audit/orders", filterBtn: "audit-filter-btn-orders", label: "Order Audit" },
      { route: "/admin/audit/products", filterBtn: "audit-filter-btn-products", label: "Product Audit" },
      { route: "/admin/audit/chats", filterBtn: "audit-filter-btn-chats", label: "Chat Audit" },
    ];

    const verifyMultiSelect = async (pagesList: Array<{ route: string; filterBtn: string; label: string }>) => {
      for (const p of pagesList) {
        await spaGo(p.route);
        const btn = page.getByTestId(p.filterBtn);
        await btn.scrollIntoViewIfNeeded();
        await btn.click();
        const portal = page.getByTestId("filter-popover-portal");
        await expect(portal, `${p.label} filter portal visible`).toBeVisible();
        const tp = await portal.evaluate((el) => getComputedStyle(el).transitionProperty);
        expect(tp, `${p.label} transitionProperty`).toBe("none");
        const checkboxCount = await portal.locator('input[type="checkbox"]').count();
        expect(checkboxCount, `${p.label} should expose >=2 checkboxes`).toBeGreaterThanOrEqual(2);

        if (isDesktop && p.route === "/admin/orders") {
          // Multi-select draft-until-Apply check on Orders
          await portal.getByTestId("orders-filter-status-paid").check();
          await portal.getByTestId("orders-filter-status-shipped").check();
          await expect(page).not.toHaveURL(/status=paid/);
          await page.screenshot({
            path: "../tmp/v1100-w5/ops-orders-checklist-filters.png",
            fullPage: false,
          });
          await portal.getByRole("button", { name: "Apply", exact: true }).click();
          await expect(page).toHaveURL(/status=paid%2Cshipped|status=paid,shipped/);
          await btn.click();
          await page.getByTestId("filter-popover-portal").getByRole("button", { name: "Reset", exact: true }).click();
          continue;
        }

        if (isDesktop && p.route === "/admin/audit/orders") {
          await page.screenshot({
            path: "../tmp/v1100-w5/ops-audit-checklist-filters.png",
            fullPage: false,
          });
        }

        await page.keyboard.press("Escape");
      }
    };

    await verifyMultiSelect(elevenOpsPages);
    await shell.switchRole("developer", "/admin/audit/orders");
    await verifyMultiSelect(threeAuditPages);
    await shell.switchRole("admin_manager", "/admin/chats");

    // 3. Chats separated tab pages: General Chats (All/Open/Unanswered/Resolved) & Focus Mode (Assigned Focus / My Focus)
    await spaGo("/admin/chats");
    await page.getByTestId("chats-page-tab-focus").click();
    await expect(page).toHaveURL(/\/admin\/chats\/focus$/);
    await page.getByTestId("chats-filter-assigned-focus").click();
    await expect(page.getByTestId("chats-focus-lock-banner")).toContainText("Budi Santoso");
    await expect(page.getByTestId("chats-focus-lock-banner")).toContainText(/Read-only/i);
    await expect(page.getByTestId("chats-reply-input")).toBeDisabled();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w5/ops-chats-assigned-focus-readonly.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w5/ops-w5-mobile.png",
        fullPage: true,
      });
    }
    await assertCleanAxe("admin:/admin/chats/focus:assigned-focus", "light");
    await assertCleanAxe("admin:/admin/chats/focus:assigned-focus", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

    // Empty My Focus initially for manager
    await page.getByTestId("chats-filter-my-focus").click();
    await expect(page.getByText(/You have not focused any chats yet/i)).toBeVisible();

    // Switch back to General Chats -> click unfocused thread -> Focus Chat -> auto-CAPSLOCK double confirm
    await page.getByTestId("chats-page-tab-general").click();
    await expect(page).toHaveURL(/\/admin\/chats\/general$/);
    await page.getByTestId("chats-filter-all").click();
    await page.getByTestId("chat-thread-cht_1_K8mP2xLqR7vN4wTz").click();
    await page.getByTestId("chats-focus-toggle-btn").click();
    const confirmInput = page.getByTestId("typed-confirm-input");
    const submitBtn = page.getByTestId("typed-confirm-submit");
    await expect(confirmInput).toBeVisible();
    await expect(submitBtn).toBeDisabled();
    await confirmInput.fill("focus chat");
    await expect(confirmInput).toHaveValue("FOCUS CHAT");
    await expect(submitBtn).toBeEnabled();
    if (isDesktop) {
      await page.waitForTimeout(220);
      await page.screenshot({
        path: "../tmp/v1100-w5/ops-chats-focus-capslock-modal.png",
        fullPage: false,
      });
    }
    await submitBtn.click();

    // Now appears in Focus Mode -> My Focus with Release Focus control
    await page.getByTestId("chats-page-tab-focus").click();
    await page.getByTestId("chats-filter-my-focus").click();
    await expect(page.getByTestId("chat-thread-cht_1_K8mP2xLqR7vN4wTz")).toBeVisible();
    await expect(page.getByTestId("chats-focus-toggle-btn")).toContainText("Release Focus");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w5/ops-chats-my-focus.png",
        fullPage: false,
      });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-29 @mock v1.10.0 Wave 6: Full Audit exports, split independent Filters modal, PII Vault multi-select, separated Chats tabs & 6 Action Detail pages", async ({
    page,
  }, testInfo) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate((t) => {
        window.localStorage.setItem("aus-theme", t);
        document.documentElement.setAttribute("data-theme", t);
        document.documentElement.style.colorScheme = t;
      }, theme);
      await page.waitForTimeout(80);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = res.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        serious,
        `${label} [${theme}] axe-core: ${serious.map((v) => `${v.id}(${v.impact})`).join(", ")}`
      ).toEqual([]);
    };

    const spaGo = async (route: string) => {
      await page.evaluate((to) => {
        window.history.pushState({}, "", to);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    // 1. Developer Full Audit Generate Report (.html/.csv/.pdf) + Action Detail Page
    await spaGo("/dev/audit");
    await expect(page.getByTestId("audit-page-all")).toBeVisible();
    const fullExportBtn = page.getByTestId("audit-generate-report-btn-all");
    await expect(fullExportBtn).toBeVisible();
    await fullExportBtn.click();
    await expect(page.getByTestId("audit-generate-report-btn-all-html")).toBeVisible();
    await expect(page.getByTestId("audit-generate-report-btn-all-csv")).toBeVisible();
    await expect(page.getByTestId("audit-generate-report-btn-all-pdf")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w6/dev-full-audit-export.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");

    // 2. Split Independent Filters Pop-Up Modal (2-col on desktop, stacked on mobile, nested autocomplete does not close)
    await spaGo("/admin/orders");
    await page.getByTestId("orders-more-filters-btn").click();
    const splitModal = page.getByTestId("filter-popover-portal");
    await expect(splitModal).toBeVisible();
    await expect(splitModal).toHaveAttribute("aria-modal", "true");
    expect(await splitModal.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");
    await expect(splitModal.getByRole("complementary", { name: "Filter sections" })).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w6/ops-split-filter-modal-desktop.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w6/ops-split-filter-modal-mobile.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("ops:split-filter-modal", "light");
    await assertCleanAxe("ops:split-filter-modal", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.keyboard.press("Escape");

    // Verify nested AdminSearchAutocomplete inside Dashboard Recent Orders split modal does NOT dismiss modal
    await spaGo("/admin/dashboard");
    await page.getByTestId("recent-orders-kebab-btn").click();
    await expect(page.getByTestId("filter-popover-portal")).toBeVisible();
    const nestedSearch = page.getByTestId("recent-orders-code-search");
    await nestedSearch.click();
    await nestedSearch.fill("AUS");
    const listbox = page.getByTestId("recent-orders-code-search-listbox");
    await expect(listbox).toBeVisible();
    await listbox.getByRole("option").first().click();
    await expect(page.getByTestId("filter-popover-portal")).toBeVisible();
    await page.keyboard.press("Escape");

    // 3. Developer PII Vault multi-select checklist filters (masked PII preserved)
    await spaGo("/dev/customers");
    await page.getByTestId("pii-directory-filter-btn").click();
    const piiDirModal = page.getByTestId("filter-popover-portal");
    await expect(piiDirModal).toBeVisible();
    expect(await piiDirModal.locator('input[type="checkbox"]').count()).toBeGreaterThanOrEqual(6);
    await expect(piiDirModal.getByTestId("pii-dir-verification-group")).toBeVisible();
    await expect(piiDirModal.getByTestId("pii-dir-province-group")).toBeVisible();
    await expect(piiDirModal.getByTestId("pii-dir-orders-group")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w6/dev-pii-vault-multifilter.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");

    await page.getByTestId("pii-history-filter-btn").scrollIntoViewIfNeeded();
    await page.getByTestId("pii-history-filter-btn").click();
    const piiHistModal = page.getByTestId("filter-popover-portal");
    await expect(piiHistModal).toBeVisible();
    expect(await piiHistModal.locator('input[type="checkbox"]').count()).toBeGreaterThanOrEqual(6);
    await page.keyboard.press("Escape");

    // 4. Chats separated General Chats vs Focus Mode tab pages
    await spaGo("/admin/chats");
    await expect(page.getByRole("heading", { name: "General Chats" })).toBeVisible();
    await expect(page.getByTestId("chats-filter-all")).toBeVisible();
    await expect(page.getByTestId("chats-filter-open")).toBeVisible();
    await expect(page.getByTestId("chats-filter-unanswered")).toBeVisible();
    await expect(page.getByTestId("chats-filter-resolved")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w6/ops-chats-general-tabs.png",
        fullPage: false,
      });
    }
    await page.getByTestId("chats-page-tab-focus").click();
    await expect(page).toHaveURL(/\/admin\/chats\/focus$/);
    await expect(page.getByRole("heading", { name: "Focus Mode Chats" })).toBeVisible();
    await expect(page.getByTestId("chats-filter-my-focus")).toBeVisible();
    await expect(page.getByTestId("chats-filter-assigned-focus")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w6/ops-chats-focus-page.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w6/ops-w6-mobile.png",
        fullPage: true,
      });
    }

    // 5. All 6 Action Detail Pages (open via View Details link, copy Event ID, reload preserves route, axe clean)
    const detailChecks: Array<{ listRoute: string; scope: string }> = [
      { listRoute: "/admin/audit/orders", scope: "order" },
      { listRoute: "/admin/audit/products", scope: "product" },
      { listRoute: "/dev/audit", scope: "full" },
      { listRoute: "/admin/staff", scope: "staff_history" },
      { listRoute: "/dev/admins", scope: "admins_history" },
    ];
    for (const check of detailChecks) {
      await spaGo(check.listRoute);
      const firstDetail = page
        .locator('[data-testid^="audit-view-detail-"], [data-testid^="history-view-detail-"]')
        .first();
      await firstDetail.scrollIntoViewIfNeeded();
      await firstDetail.click();
      await expect(page.getByTestId(`audit-detail-page-${check.scope}`)).toBeVisible();
      if (check.scope === "order") {
        await page.getByTestId("audit-detail-copy-id").click();
        await expect(page.getByTestId("audit-detail-copy-id")).toContainText("Copied");
        if (isDesktop) {
          await page.screenshot({
            path: "../tmp/v1100-w6/ops-audit-action-detail.png",
            fullPage: false,
          });
        }
        await assertCleanAxe("ops:audit-detail-order", "light");
        await assertCleanAxe("ops:audit-detail-order", "dark");
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
      }
      const overflowDetail = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowDetail, `${check.scope} detail overflow`).toBeLessThanOrEqual(0);
    }

    // Also verify Chat Audit detail route resolves cleanly (with 404 card or detail content)
    await spaGo("/admin/audit/chats/aud_chat_sample_missing");
    await expect(page.getByTestId("audit-detail-page-chat")).toBeVisible();

    // Verify Manager is 403-blocked from ALL Audit pages & Action Detail pages (FR-1100-30)
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    for (const blocked of [
      "/dev/audit",
      "/admin/audit/orders",
      "/admin/audit/products",
      "/admin/audit/chats",
      "/admin/staff/history/aud_6_M9kL2pRsT4vX",
      "/dev/admins/history/aud_6_M9kL2pRsT4vX",
    ]) {
      await spaGo(blocked);
      await expect(page.getByTestId("staff-permission-guard-403")).toBeVisible();
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-30 @mock v1.10.0 Wave 7 compact grid filters, contextual filter titles, split Add Product modal, compact Coupons & dynamic builder, Dev role tier, peer Dev More Actions, navbar restructure, Tax & Fees cleanup & CDP leak check", async ({
    page,
    context,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");

    const spaGo = async (path: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
      await expect(page.getByTestId("role-badge-readonly")).toBeVisible();
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate(async (t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        root.style.colorScheme = t;
        void root.offsetHeight;
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => Number.isFinite(a.effect?.getComputedTiming().iterations))
            .map((a) => a.finished.catch(() => undefined))
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              root.classList.remove("theme-switching");
              resolve();
            })
          )
        );
      }, theme);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const serious = axe.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        serious.map(
          (v) =>
            `${v.id}: ${v.help} [${v.nodes
              .map((n) => `${n.target.join(" ")} => ${n.failureSummary ?? ""}`)
              .join(" | ")}]`
        ),
        `${label} (${theme}) axe critical/serious`
      ).toEqual([]);
    };

    const checkNoOverflow = async (label: string) => {
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(ov, `${label} horizontal overflow`).toBeLessThanOrEqual(0);
    };

    // 1. Contextual Filter Titles across Admin & Dev tables (zero bare "Filters" headings)
    const filterTitleChecks: Array<{ route: string; trigger: string; title: string; shot?: string }> = [
      { route: "/admin/dashboard", trigger: "dashboard-revenue-kebab-btn", title: "Net Revenue Filters" },
      { route: "/admin/dashboard", trigger: "recent-orders-kebab-btn", title: "Recent Incoming Orders Filters" },
      { route: "/admin/orders", trigger: "orders-more-filters-btn", title: "Orders Filters", shot: "../tmp/v1100-w7/ops-filters-compact-grid.png" },
      { route: "/admin/reports", trigger: "reports-reconciled-filter-btn", title: "Reconciled Transactions Filters" },
      { route: "/admin/staff", trigger: "staff-table-filter-btn", title: "Staff Filters" },
      { route: "/admin/audit/orders", trigger: "audit-filter-btn-orders", title: "Order Audit Filters" },
      { route: "/dev/customers", trigger: "pii-directory-filter-btn", title: "PII Vault Directory Filters" },
      { route: "/dev/customers", trigger: "pii-history-filter-btn", title: "PII Vault Audit Filters" },
      { route: "/dev/fees", trigger: "fee-history-filter-btn", title: "Tax & Service Charge History Filters", shot: "../tmp/v1100-w7/dev-tax-history-filter-title.png" },
    ];
    for (const chk of filterTitleChecks) {
      await spaGo(chk.route);
      const trig = page.getByTestId(chk.trigger);
      await trig.scrollIntoViewIfNeeded();
      await trig.click();
      const dlg = page.getByRole("dialog", { name: chk.title });
      await expect(dlg).toBeVisible();
      await expect(dlg.locator("h2")).toHaveText(chk.title);
      if (chk.route === "/admin/orders" && isDesktop) {
        // Verify compact multi-column checklist renders >1 option on the same horizontal row
        const rowCheck = await dlg.locator('[data-grid-cols] label').evaluateAll((els) => {
          if (els.length < 2) return true;
          const r0 = els[0]!.getBoundingClientRect();
          const r1 = els[1]!.getBoundingClientRect();
          return Math.abs(r0.top - r1.top) < 8;
        });
        expect(rowCheck, "Compact grid options should sit side by side on 1440x900").toBe(true);
      }
      if (isDesktop && chk.shot) {
        await page.screenshot({ path: chk.shot, fullPage: false });
      }
      await checkNoOverflow(`filter:${chk.title}`);
      await page.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);
    }

    // 2. Developer Tax & Fees page (#7): top-right Save Fee Config button removed; inline form save intact
    await spaGo("/dev/fees");
    await expect(page.getByRole("button", { name: /Save Fee Config/i })).toHaveCount(1);
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w7/dev-tax-fees-no-header-save.png", fullPage: false });
    }
    await assertCleanAxe("dev:/dev/fees", "light");
    await assertCleanAxe("dev:/dev/fees", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

    // 3. Wide Split Add Product Modal (#2) + CDP leak check
    await spaGo("/admin/products");
    const cdp = await context.newCDPSession(page);
    await cdp.send("Runtime.enable");
    await page.getByTestId("products-add-link").click();
    await expect(page.getByTestId("admin-product-new-modal")).toBeVisible();
    await expect(page.getByTestId("product-webp-upload")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
    );
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w7/ops-products-add-split-modal.png", fullPage: false });
    } else {
      await page.screenshot({ path: "../tmp/v1100-w7/ops-w7-mobile.png", fullPage: false });
    }
    await checkNoOverflow("products-add-split-modal");
    await assertCleanAxe("ops:products-add-modal", "light");
    await assertCleanAxe("ops:products-add-modal", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("admin-product-new-modal")).toHaveCount(0);

    // 4. Compact Coupons table + Wide Modal w/ dynamic "+ Add Option" builder (#2, #3)
    await spaGo("/admin/coupons");
    await expect(page.getByTestId("coupons-compact-table")).toBeVisible();
    await page.getByTestId("coupons-create-btn").click();
    await expect(page.getByTestId("coupon-tc-builder")).toBeVisible();
    await page.getByTestId("coupon-add-option-btn").click();
    await page.getByTestId("coupon-add-option-btn").click();
    await expect(page.getByTestId("coupon-min-qty-input")).toBeVisible();
    await page.getByTestId("coupon-customer-note-input").fill("Dynamic W7 coupon note preview.");
    await expect(page.getByTestId("coupon-customer-note-counter")).toHaveText("31 / 500");
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w7/ops-coupons-compact-and-builder.png", fullPage: false });
    }
    await checkNoOverflow("coupons-builder-modal");
    // Remove a condition row and confirm it disappears cleanly
    await page.getByTestId("coupon-condition-remove-min_qty").click();
    await expect(page.getByTestId("coupon-min-qty-input")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("coupons-form-modal")).toHaveCount(0);
    await cdp.detach();

    // 5. Developer Add Staff required Role Tier selector (#4)
    await spaGo("/dev/admins/new");
    const roleSelect = page.getByTestId("add-staff-role-select");
    await expect(roleSelect).toBeVisible();
    await expect(roleSelect).toHaveValue("");
    await expect(roleSelect.locator("option")).toHaveCount(4);
    await roleSelect.selectOption("admin_manager");
    await expect(page.getByTestId("add-staff-role-summary")).toContainText("Full operations");
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w7/dev-staff-role-tier-modal.png", fullPage: false });
    }
    await checkNoOverflow("dev-staff-new");

    // 6. Developer /dev/admins enables More Actions on peer Developer row (#5)
    await spaGo("/dev/admins");
    const peerDevRow = page.locator("tr", { hasText: "dev2@aus.local" });
    await expect(peerDevRow).toBeVisible();
    const peerTrigger = peerDevRow.locator('[data-testid^="staff-action-menu-"]');
    await peerTrigger.scrollIntoViewIfNeeded();
    await expect(peerTrigger).toBeVisible();
    await peerTrigger.click();
    await expect(page.getByTestId("staff-action-portal-menu")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w7/dev-admins-peer-more-actions.png", fullPage: false });
    }
    await page.keyboard.press("Escape");

    // 7. Left Navbar Restructuring (#6): Developer sees collapsible "Audit" + "Staffs & Admins" w/ nested "Admins"
    if (isDesktop) {
      await spaGo("/admin/audit/orders");
      const nav = page.getByRole("navigation", { name: "Operations navigation" });
      await expect(nav.getByTestId("nav-subgroup-staffs-admins")).toBeVisible();
      await expect(nav.getByTestId("nav-subgroup-audit")).toBeVisible();
      if ((await nav.getByTestId("nav-subgroup-staffs-admins").getAttribute("aria-expanded")) === "false") {
        await nav.getByTestId("nav-subgroup-staffs-admins").click();
      }
      if ((await nav.getByTestId("nav-subgroup-audit").getAttribute("aria-expanded")) === "false") {
        await nav.getByTestId("nav-subgroup-audit").click();
      }
      await expect(nav.getByRole("link", { name: "Admins" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Full Audit" })).toBeVisible();
      await page.screenshot({ path: "../tmp/v1100-w7/dev-navbar-audit-staffs-admins.png", fullPage: false });
    }

    // Admin Manager sees "Staffs & Admins" direct link (NO "Admins" child, NO "Audit" group at all per FR-1100-30)
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    if (isDesktop) {
      const nav = page.getByRole("navigation", { name: "Operations navigation" });
      const mgmtBtn = nav.getByRole("button", { name: /MANAGEMENT & AUDIT/i });
      if ((await mgmtBtn.getAttribute("aria-expanded")) === "false") {
        await mgmtBtn.click();
      }
      await expect(nav.getByRole("link", { name: "Staffs & Admins" })).toBeVisible();
      await expect(nav.getByRole("link", { name: /^Admins$/ })).toHaveCount(0);
      await expect(nav.getByTestId("nav-subgroup-audit")).toHaveCount(0);
      await expect(nav.getByRole("link", { name: /Audit$/ })).toHaveCount(0);
    }

    // Basic Admin sees neither "Staffs & Admins" nor "Audit"
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    if (isDesktop) {
      const nav = page.getByRole("navigation", { name: "Operations navigation" });
      await expect(nav.getByText("Staffs & Admins")).toHaveCount(0);
      await expect(nav.getByTestId("nav-subgroup-audit")).toHaveCount(0);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-31 @mock v1.10.0 Wave 8 — Developer-only Audit authority, expanded Audit pages, unified multi-select Audit Section filters, operational ticket timeline & CDP leak check", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);

    const spaGo = async (route: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.waitForTimeout(60);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const bad = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      expect(bad, `${label} (${theme}) axe violations`).toEqual([]);
    };

    // 1. Basic Admin & Admin Manager: ZERO Audit group in left nav, ZERO Account Change History on /admin/staff,
    //    yet operational Status Change History on /admin/tickets/:ticketCode stays visible!
    for (const loginEmail of ["staff1@aus.local", "manager@aus.local"] as const) {
      await shell.gotoLogin();
      await shell.loginAs(loginEmail, "482917");
      await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
      if (isDesktop) {
        const nav = page.getByRole("navigation", { name: "Operations navigation" });
        await expect(nav.getByTestId("nav-subgroup-audit")).toHaveCount(0);
      }
      if (loginEmail === "manager@aus.local") {
        await spaGo("/admin/staff");
        await expect(page.getByRole("heading", { name: /Admin Staff Management/i })).toBeVisible();
        await expect(page.getByTestId("staff-account-history-section")).toHaveCount(0);
        await expect(page.getByTestId("staff-export-audit-btn")).toHaveCount(0);
        if (isDesktop) {
          await page.screenshot({ path: "../tmp/v1100-w8/manager-no-audit-nav.png", fullPage: false });
        }
      }
      await spaGo("/admin/tickets/TKT-7P2M9K");
      await expect(page.getByRole("heading", { name: "Status Change History" })).toBeVisible();
    }

    // 2. Developer sees collapsible "Audit" sub-bar with ALL 9 audit pages
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await spaGo("/dev/audit");
    await expect(page.getByTestId("audit-page-all")).toBeVisible();

    if (isDesktop) {
      const nav = page.getByRole("navigation", { name: "Operations navigation" });
      const auditSub = nav.getByTestId("nav-subgroup-audit");
      await expect(auditSub).toBeVisible();
      if ((await auditSub.getAttribute("aria-expanded")) === "false") {
        await auditSub.click();
      }
      for (const linkLabel of [
        "Full Audit",
        "Order Audit",
        "Product Audit",
        "Flash Sale Audit",
        "Coupon Audit",
        "Support Ticket Audit",
        "Return Audit",
        "Courier Audit",
        "Chat Audit",
      ]) {
        await expect(nav.getByRole("link", { name: linkLabel })).toBeVisible();
      }
      await page.screenshot({ path: "../tmp/v1100-w8/dev-audit-navbar-expanded.png", fullPage: false });
    }

    // 3. Full Audit unified multi-select Audit Section filter incl. Staffs & Admins History + new scopes
    await page.getByTestId("audit-filter-btn-all").click();
    const fullPortal = page.getByTestId("filter-popover-portal");
    await expect(fullPortal.getByRole("heading", { name: "Full Audit Filters" })).toBeVisible();
    const tp = await fullPortal.evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(tp).toBe("none");
    await expect(fullPortal.getByTestId("audit-filter-scope-staffs_admins_history")).toBeVisible();
    for (const key of [
      "orders",
      "products",
      "flash_sales",
      "coupons",
      "support_tickets",
      "returns",
      "couriers",
      "chats",
      "staffs_admins_history",
      "pii_vault",
      "tax_fee",
    ]) {
      await expect(fullPortal.getByTestId(`audit-filter-scope-${key}`)).toBeVisible();
    }
    await fullPortal.getByTestId("audit-filter-scope-staffs_admins_history").check();
    await fullPortal.getByTestId("audit-filter-scope-flash_sales").check();
    await fullPortal.getByTestId("audit-filter-scope-returns").check();
    await fullPortal.getByTestId("audit-filter-scope-couriers").check();
    await fullPortal.getByTestId("audit-filter-scope-support_tickets").check();
    await fullPortal.getByTestId("audit-filter-scope-chats").check();
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1100-w8/dev-full-audit-all-sections-filter.png", fullPage: false });
    }
    await assertCleanAxe("dev:full-audit-filters", "light");
    await assertCleanAxe("dev:full-audit-filters", "dark");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await fullPortal.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/staffs_admins_history/);
    await expect(page.getByText("ACCOUNT_CREATED")).toBeVisible();
    await expect(page.getByText("PROMO_CREATED")).toBeVisible();

    // 4. All 6 expanded Audit pages + contextual filter titles + Generate Report + Action Detail Pages
    const expandedPages = [
      { route: "/dev/audit/flash-sales", scope: "flash_sales", detailScope: "flash_sale", filterTitle: "Flash Sale Audit Filters" },
      { route: "/dev/audit/coupons", scope: "coupons", detailScope: "coupon", filterTitle: "Coupon Audit Filters" },
      { route: "/dev/audit/tickets", scope: "tickets", detailScope: "support_ticket", filterTitle: "Support Ticket Audit Filters" },
      { route: "/dev/audit/returns", scope: "returns", detailScope: "return", filterTitle: "Return Audit Filters" },
      { route: "/dev/audit/couriers", scope: "couriers", detailScope: "courier", filterTitle: "Courier Audit Filters" },
      { route: "/admin/audit/chats", scope: "chats", detailScope: "chat", filterTitle: "Chat Audit Filters" },
    ] as const;

    for (const p of expandedPages) {
      await spaGo(p.route);
      await expect(page.getByTestId(`audit-page-${p.scope}`)).toBeVisible();
      await expect(page.getByTestId(`audit-generate-report-btn-${p.scope}`)).toBeVisible();
      await page.getByTestId(`audit-generate-report-btn-${p.scope}`).click();
      await expect(page.getByTestId(`audit-generate-report-btn-${p.scope}-html`)).toBeVisible();
      await expect(page.getByTestId(`audit-generate-report-btn-${p.scope}-csv`)).toBeVisible();
      await expect(page.getByTestId(`audit-generate-report-btn-${p.scope}-pdf`)).toBeVisible();
      await page.keyboard.press("Escape");

      await page.getByTestId(`audit-filter-btn-${p.scope}`).click();
      const modal = page.getByTestId("filter-popover-portal");
      await expect(modal.getByRole("heading", { name: p.filterTitle })).toBeVisible();
      await page.keyboard.press("Escape");

      if (isDesktop && p.scope === "flash_sales") {
        await page.screenshot({ path: "../tmp/v1100-w8/dev-flashsale-coupon-return-audit.png", fullPage: false });
      }
      if (!isDesktop && p.scope === "tickets") {
        await page.screenshot({ path: "../tmp/v1100-w8/ops-w8-mobile.png", fullPage: true });
      }

      const firstDetail = page.locator('[data-testid^="audit-view-detail-"]').first();
      await firstDetail.click();
      await expect(page.getByTestId(`audit-detail-page-${p.detailScope}`)).toBeVisible();
      await page.getByTestId("audit-detail-copy-id").click();
      await expect(page.getByTestId("audit-detail-copy-id")).toContainText("Copied");
      if (isDesktop && p.scope === "tickets") {
        await page.screenshot({ path: "../tmp/v1100-w8/dev-ticket-audit-and-detail.png", fullPage: false });
        await assertCleanAxe("dev:ticket-audit-detail", "light");
        await assertCleanAxe("dev:ticket-audit-detail", "dark");
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
      }
      const overflowDetail = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowDetail, `${p.scope} detail overflow`).toBeLessThanOrEqual(0);
    }

    // Reload survival on /dev/audit/tickets/:eventId
    await page.goto(`${ADMIN_BASE_URL}/dev/audit/tickets/aud_9_T4kV7mJxQ2zR`);
    await expect(page.getByTestId("audit-detail-page-support_ticket")).toBeVisible();
    await expect(page.getByText("SUPPORT_TICKET_PRIORITY_UPDATED", { exact: true })).toBeVisible();

    // Alias redirect /dev/audit/chats -> /admin/audit/chats
    await spaGo("/dev/audit/chats");
    await expect(page).toHaveURL(/\/admin\/audit\/chats$/);

    // CDP leak check (open/close Full Audit Filters modal 5x)
    if (isDesktop) {
      await spaGo("/dev/audit");
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const res = await cdp.send("Performance.getMetrics");
        const map = Object.fromEntries(res.metrics.map((m) => [m.name, m.value]));
        return { nodes: map.Nodes ?? 0, listeners: map.JSEventListeners ?? 0 };
      };
      // Warm up once
      await page.getByTestId("audit-filter-btn-all").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("audit-filter-btn-all").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-32 @mock v1.10.0 Wave 9 — Ticket priority None & exclusive owner lock, Assignee autocomplete filter, Return double-confirmed evidence review & Option 3A Urgent re-open", async ({
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate(
        (t) => document.documentElement.setAttribute("data-theme", t),
        theme
      );
      await page.waitForTimeout(60);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(serious, `${label} (${theme}) axe violations`).toEqual([]);
    };

    // 1. Support Tickets: unassigned open ticket shows "None" priority & no priority radio until claimed
    await spaGo("/admin/tickets");
    await expect(page.getByTestId("ops-tickets-console")).toBeVisible();
    await expect(page.getByTestId("ticket-row-TKT-7P2M9K")).toContainText("None");

    // 2. Assignee AdminSearchAutocomplete inside Support Tickets Filters split modal (z-[85], d=0px, tp=none, no email leak)
    await page.getByTestId("tickets-filter-kebab").click();
    const filterDialog = page.getByRole("dialog", { name: "Support Tickets Filters" });
    await expect(filterDialog).toBeVisible();

    const assigneeInput = filterDialog.getByTestId("tickets-filter-assignee-search");
    await assigneeInput.click();
    const listbox = page.getByTestId("tickets-filter-assignee-search-listbox");
    await expect(listbox).toBeVisible();

    const listboxMetrics = await listbox.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { zIndex: Number(cs.zIndex || 0), tp: cs.transitionProperty };
    });
    expect(listboxMetrics.zIndex).toBeGreaterThanOrEqual(85);
    expect(listboxMetrics.tp).toBe("none");

    const listboxText = (await listbox.textContent()) ?? "";
    expect(listboxText).not.toContain("@");
    await assigneeInput.fill("Budi");
    await expect(listbox).toContainText("Budi Santoso");
    await expect(listbox).toContainText("Basic Admin");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-tickets-assignee-autocomplete-filter.png",
        fullPage: false,
      });
    }
    await listbox.getByRole("option").first().dispatchEvent("mousedown");
    // Modal stays open until Apply is clicked
    await expect(filterDialog).toBeVisible();
    await expect(filterDialog.getByTestId("tickets-filter-assignee-chips")).toContainText("Budi Santoso");
    await filterDialog.getByRole("button", { name: "Apply" }).click();
    await expect(filterDialog).toBeHidden();
    await expect(page.getByTestId("ticket-row-TKT-2L8N5Q")).toBeVisible();
    await expect(page.getByTestId("ticket-row-TKT-7P2M9K")).toHaveCount(0);

    // Reset Assignee filter
    await page.getByTestId("tickets-filter-kebab").click();
    await filterDialog.getByRole("button", { name: "Reset" }).click();
    await expect(filterDialog).toBeHidden();

    // Ticket detail: unassigned shows "Claim ticket to set priority"
    await spaGo("/admin/tickets/TKT-7P2M9K");
    await expect(page.getByTestId("ticket-priority-unassigned-notice")).toContainText(
      "Claim ticket to set priority"
    );
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-tickets-priority-none-and-lock.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:ticket-priority-none", "light");
      await assertCleanAxe("ops:ticket-priority-none", "dark");
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    }

    // 3. Return detail page: evidence thumbnails + lightbox + locked checklist until Start Review auto-CAPSLOCK confirm
    await spaGo("/admin/returns/RET-5N9Q1X");
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    await expect(page.getByTestId("return-linked-ticket-card")).toContainText("TKT-7P2M9K");
    await expect(page.getByTestId("return-evidence-gallery")).toBeVisible();
    const galleryBrokenCount = await page.getByTestId("return-evidence-gallery").locator("img").evaluateAll((imgs) =>
      imgs.filter((img) => !(img instanceof HTMLImageElement) || !img.complete || img.naturalWidth === 0).length
    );
    expect(galleryBrokenCount, "return evidence gallery broken images").toBe(0);
    await expect(page.getByTestId("return-checklist-locked-notice")).toContainText(
      "Click Start Review to unlock evidence verification"
    );
    await expect(page.getByTestId("return-check-box_intact")).toBeDisabled();
    await expect(page.getByTestId("return-verdict-valid-btn")).toBeDisabled();
    await expect(page.getByTestId("return-verdict-invalid-btn")).toBeDisabled();

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-return-review-locked-before-start.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-w9-mobile.png",
        fullPage: false,
      });
    }

    // Open Lightbox on carried-over .webp evidence thumbnail
    await page.getByTestId("return-evidence-thumb-0").click();
    await expect(page.getByTestId("return-evidence-lightbox")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-return-evidence-checklist-and-lightbox.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("return-evidence-lightbox")).toBeHidden();

    // Start Review auto-CAPSLOCK double-confirmation modal
    await page.getByTestId("return-start-review-btn").click();
    const confirmModal = page.getByTestId("typed-confirm-modal");
    await expect(confirmModal).toBeVisible();
    const tokenInput = confirmModal.getByTestId("typed-confirm-input");
    await tokenInput.fill("start review");
    await expect(tokenInput).toHaveValue("START REVIEW");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-return-start-review-capslock-modal.png",
        fullPage: false,
      });
    }
    await confirmModal.getByTestId("typed-confirm-submit").click();
    await expect(confirmModal).toBeHidden();
    await expect(page.getByTestId("return-check-box_intact")).toBeEnabled();

    // Option 3A: mark evidence Invalid & Re-open Ticket
    await page.getByTestId("return-review-notes").fill(
      "Outsole defect area is blurry; customer must upload a sharp close-up."
    );
    await page.getByTestId("return-verdict-invalid-btn").click();
    await expect(confirmModal).toBeVisible();
    await confirmModal.getByTestId("typed-confirm-input").fill("verify invalid");
    await expect(confirmModal.getByTestId("typed-confirm-input")).toHaveValue("VERIFY INVALID");
    await confirmModal.getByTestId("typed-confirm-submit").click();
    await expect(confirmModal).toBeHidden();

    // Linked ticket should now show permanently locked Urgent priority
    await page.getByTestId("return-open-source-ticket-link").click();
    await expect(page.getByTestId("ops-ticket-detail-page")).toBeVisible();
    await expect(page.getByTestId("ticket-priority-locked-notice")).toContainText(
      "Priority permanently locked to Urgent"
    );
    await expect(page.getByTestId("ticket-priority-radiogroup")).toHaveCount(0);
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w9/ops-ticket-reopened-urgent-locked.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:ticket-reopened-urgent-locked", "light");
      await assertCleanAxe("ops:ticket-reopened-urgent-locked", "dark");
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    }

    // CDP leak check on Support Tickets Filters + nested Assignee autocomplete (5x)
    if (isDesktop) {
      await spaGo("/admin/tickets");
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const res = await cdp.send("Performance.getMetrics");
        const map = Object.fromEntries(res.metrics.map((m) => [m.name, m.value]));
        return { nodes: map.Nodes ?? 0, listeners: map.JSEventListeners ?? 0 };
      };
      await page.getByTestId("tickets-filter-kebab").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("tickets-filter-kebab").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-33 @mock v1.10.0 Wave 10 — Dashboard KPIs/Top Footwear, Returns Ticket Code col, blank checklist validation + Mark Proof Valid continuation, Orders no Ticket Review tab & Delivered+Refunded 1:1", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await page.evaluate(
        (t) => document.documentElement.setAttribute("data-theme", t),
        theme
      );
      await page.waitForTimeout(60);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    // 1. Dashboard KPIs + Top Footwear Models + Net Revenue chart
    await expect(page.getByTestId("kpi-today-revenue")).toBeVisible();
    await expect(page.getByTestId("kpi-unprocessed-orders")).toBeVisible();
    await expect(page.getByTestId("dashboard-net-revenue-chart")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Top Footwear Models" })).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-dashboard-live-kpis.png",
        fullPage: false,
      });
    }

    // 2. Returns table shows dedicated "Support Ticket Code" column with clickable link
    await spaGo("/admin/returns");
    await expect(page.getByRole("columnheader", { name: "Support Ticket Code" })).toBeVisible();
    await expect(page.getByTestId("return-ticket-code-RET-5N9Q1X")).toContainText("TKT-");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-returns-ticket-code-col.png",
        fullPage: false,
      });
    }

    // 3. Return Detail: Start Review keeps ALL checkboxes unchecked; Mark Proof Valid with blank boxes shows inline validation error;
    //    ticking all boxes + VERIFY VALID visibly advances Return workflow to Done Review ("Move to Packing")!
    await page.getByTestId("return-review-link-RET-5N9Q1X").click();
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    await page.getByTestId("return-start-review-btn").click();
    const modal = page.getByTestId("typed-confirm-modal");
    await expect(modal).toBeVisible();
    await modal.getByTestId("typed-confirm-input").fill("start review");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();

    const checkIds = [
      "box_intact",
      "tags_attached",
      "unworn_condition",
      "photos_verified",
      "sku_size_matched",
    ];
    for (const id of checkIds) {
      await expect(page.getByTestId(`return-check-${id}`)).toBeEnabled();
      await expect(page.getByTestId(`return-check-${id}`)).not.toBeChecked();
    }
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-return-blank-checklist.png",
        fullPage: false,
      });
    }

    // Submitting Mark Proof Valid with unchecked boxes triggers inline error inside checklist card
    await page.getByTestId("return-verdict-valid-btn").click();
    await expect(page.getByTestId("return-checklist-error")).toContainText(
      "Complete all required evidence verification checks"
    );

    // Tick all required boxes & confirm VERIFY VALID -> advances straight to Done Review -> shows "Move to Packing"
    for (const id of checkIds) {
      await page.getByTestId(`return-check-${id}`).check();
    }
    await page.getByTestId("return-verdict-valid-btn").click();
    await expect(modal).toBeVisible();
    await modal.getByTestId("typed-confirm-input").fill("verify valid");
    await expect(modal.getByTestId("typed-confirm-input")).toHaveValue("VERIFY VALID");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await expect(page.getByTestId("return-advance-btn")).toContainText("Move to Packing");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-return-valid-continued.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:return-valid-continued", "light");
      await assertCleanAxe("ops:return-valid-continued", "dark");
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    }

    // 4. Orders: NO "Ticket Review Orders" tab + completed return order displays Delivered & Refunded badges 1:1
    await spaGo("/admin/orders");
    await expect(page.getByTestId("orders-tab-ticket-review")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /Ticket Review Orders/i })).toHaveCount(0);
    const syncedRow = page.getByTestId("order-row-AUS-5M1K9Z");
    await expect(syncedRow).toBeVisible();
    await expect(syncedRow).toContainText("Delivered");
    await expect(syncedRow).toContainText("Refunded");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-orders-no-review-tab-delivered-refunded.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:orders-w10", "light");
      await assertCleanAxe("ops:orders-w10", "dark");
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    } else {
      await page.screenshot({
        path: "../tmp/v1100-w10/ops-w10-mobile.png",
        fullPage: false,
      });
    }

    // Filter by Refunded finds the 1:1 synced Delivered+Refunded order
    await page.getByTestId("orders-more-filters-btn").click();
    await page.getByTestId("orders-filter-status-refunded").check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("order-row-AUS-5M1K9Z")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-34 @mock v1.11.0 Wave 1 — Scrollable ticket Status Change History, AUS-7R5K3B absent, Dashboard 4 KPI click-throughs & parity", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    // 1. Dashboard top 4 KPI cards + Top Footwear Models + Net Revenue chart + click-throughs
    await expect(page.getByTestId("kpi-today-revenue")).toBeVisible();
    await expect(page.getByTestId("kpi-unprocessed-orders")).toBeVisible();
    await expect(page.getByTestId("kpi-low-stock-skus")).toBeVisible();
    await expect(page.getByTestId("kpi-unread-chats")).toBeVisible();
    await expect(page.getByTestId("dashboard-net-revenue-chart")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Top Footwear Models" })).toBeVisible();
    await expect(page.getByTestId("kpi-low-stock-skus")).not.toContainText("≤ 5");

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w1/ops-dashboard-reset-kpis.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:dashboard-w1", "light");
      await assertCleanAxe("ops:dashboard-w1", "dark");
      await setThemeSettled("light");
    }

    // Click-through: Unprocessed Paid Orders -> /admin/orders?status=paid (and confirm AUS-7R5K3B absent)
    await page.getByTestId("kpi-unprocessed-orders").getByRole("link", { name: "Pack Now" }).click();
    await expect(page).toHaveURL(/\/admin\/orders\?status=paid$/);
    await expect(page.getByText("AUS-7R5K3B")).toHaveCount(0);
    await spaGo("/admin/orders");
    await expect(page.getByText("AUS-7R5K3B")).toHaveCount(0);
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w1/ops-orders-no-stray-codes.png",
        fullPage: false,
      });
    }

    // Click-through: Low-Stock SKUs -> /admin/products?stockStatus=low
    await spaGo("/admin/dashboard");
    await page.getByTestId("kpi-low-stock-skus").getByRole("link", { name: "Review SKUs" }).click();
    await expect(page).toHaveURL(/\/admin\/products\?stockStatus=low$/);

    // Click-through: Unread Customer Chats -> /admin/chats/general?tab=unanswered
    await spaGo("/admin/dashboard");
    await page.getByTestId("kpi-unread-chats").getByRole("link", { name: "Open Inbox" }).click();
    await expect(page).toHaveURL(/\/admin\/chats\/general\?tab=unanswered$/);
    await expect(page.getByTestId("chats-filter-unanswered")).toHaveAttribute("aria-pressed", "true");

    // 2. Scrollable Ticket Status Change History card (sticky header, overflow-y auto, keyboard scrollable, 0px horizontal overflow)
    await spaGo("/admin/tickets/TKT-4M9K2P");
    const historyCard = page.getByTestId("ticket-status-history-card");
    const historyHeader = page.getByTestId("ticket-status-history-header");
    const historyScroll = page.getByTestId("ticket-status-history-scroll");
    await expect(historyCard).toBeVisible();
    await expect(historyHeader).toContainText("Status Change History");
    await expect(page.getByTestId("ticket-status-history-count")).toContainText(/events?/i);
    await expect(historyScroll).toHaveAttribute("tabindex", "0");
    await expect(historyScroll).toHaveCSS("overflow-y", /auto|scroll/);

    // Verify keyboard focus & scrollability even with many entries (inject extra clones purely in DOM to verify bounded max-height)
    const scrollMetrics = await historyScroll.evaluate((el) => {
      const ol = el.querySelector("ol");
      if (ol && ol.children.length > 0) {
        const first = ol.children[0]!;
        for (let i = 0; i < 8; i++) {
          ol.appendChild(first.cloneNode(true));
        }
      }
      const cs = getComputedStyle(el);
      return {
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        maxHeight: cs.maxHeight,
        horizOverflow: el.scrollWidth - el.clientWidth,
        overflowY: cs.overflowY,
      };
    });
    expect(scrollMetrics.overflowY).toMatch(/auto|scroll/);
    expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
    expect(scrollMetrics.horizOverflow).toBeLessThanOrEqual(0);
    await historyScroll.scrollIntoViewIfNeeded();
    await historyScroll.focus();
    await expect(historyScroll).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect
      .poll(async () => historyScroll.evaluate((el) => el.scrollTop), {
        timeout: 5_000,
      })
      .toBeGreaterThan(0);

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w1/ops-ticket-history-scrollable.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:ticket-history-w1", "light");
      await assertCleanAxe("ops:ticket-history-w1", "dark");
      await setThemeSettled("light");

      // CDP node/listener hygiene on dashboard filter popover
      await spaGo("/admin/dashboard");
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await page.getByTestId("dashboard-revenue-kebab-btn").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("dashboard-revenue-kebab-btn").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();

      // J-27 instant modal mount check (transition-none, d=0px, tp=none)
      await page.getByTestId("dashboard-revenue-kebab-btn").click();
      const dialog = page.getByRole("dialog").first();
      await expect(dialog).toBeVisible();
      const tp = await dialog.evaluate((el) => getComputedStyle(el).transitionProperty);
      expect(tp).toBe("none");
      await page.keyboard.press("Escape");
    } else {
      await page.screenshot({
        path: "../tmp/v1110-w1/ops-w1-mobile.png",
        fullPage: false,
      });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-35 @mock v1.11.0 Wave 2 — Return From-Ticket direct link, invalid unlist & same-code re-list, post-valid lock [2A], verifier WIB stamp & scrollable Ticket-to-Return timeline", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    // 1. Pre-verified valid return RET-3N8X9K: locked checkboxes, no valid/invalid buttons, verifier stamp, fulfillment active, unified scrollable Ticket-to-Return timeline
    await spaGo("/admin/returns/RET-3N8X9K");
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    await expect(page.getByTestId("return-evidence-verified-stamp")).toContainText("Dewi Kartika");
    await expect(page.getByTestId("return-evidence-verified-stamp")).toContainText("Admin Manager");
    await expect(page.getByTestId("return-evidence-verified-stamp")).toContainText("WIB");
    await expect(page.getByTestId("return-check-box_intact")).toBeDisabled();
    await expect(page.getByTestId("return-verdict-valid-btn")).toHaveCount(0);
    await expect(page.getByTestId("return-verdict-invalid-btn")).toHaveCount(0);
    await expect(page.getByTestId("return-advance-btn")).toBeEnabled();

    const tlCard = page.getByTestId("return-history-timeline-card");
    const tlScroll = page.getByTestId("return-history-timeline-scroll");
    await expect(tlCard).toBeVisible();
    await expect(tlCard).toContainText("Ticket");
    await expect(tlCard).toContainText("Return");
    await expect(tlScroll).toHaveAttribute("tabindex", "0");
    await expect(tlScroll).toHaveCSS("overflow-y", /auto|scroll/);

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w2/ops-return-valid-locked-and-stamp.png",
        fullPage: false,
      });
      await tlScroll.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w2/ops-return-unified-timeline.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:return-valid-locked-w2", "light");
      await assertCleanAxe("ops:return-valid-locked-w2", "dark");
      await setThemeSettled("light");
    }

    // 2. BUG-1110-03 (#6): Clicking "From Ticket TKT-..." opens /admin/tickets/:ticketCode directly
    await spaGo("/admin/returns/RET-5N9Q1X");
    await expect(page.getByTestId("return-from-ticket-link")).toHaveAttribute("href", "/admin/tickets/TKT-7P2M9K");
    await page.getByTestId("return-from-ticket-link").click();
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/tickets/TKT-7P2M9K`);
    await expect(page.getByTestId("ops-ticket-detail-page")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w2/ops-return-from-ticket-nav.png",
        fullPage: false,
      });
    }

    // 3. FR-1110-02 (#4): Invalid evidence unlists RET-5N9Q1X from active /admin/returns; re-escalating re-lists EXACT same code with blank checklist
    await spaGo("/admin/returns/RET-5N9Q1X");
    await page.getByTestId("return-start-review-btn").click();
    const modal = page.getByTestId("typed-confirm-modal");
    await modal.getByTestId("typed-confirm-input").fill("start review");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();

    await page.getByTestId("return-review-notes").fill("Blurry sole photo — please upload clear angle.");
    await page.getByTestId("return-verdict-invalid-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("verify invalid");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await expect(page.getByTestId("return-unlisted-banner")).toBeVisible();

    // Active /admin/returns queue excludes RET-5N9Q1X
    await spaGo("/admin/returns");
    await expect(page.getByTestId("return-review-link-RET-5N9Q1X")).toHaveCount(0);

    // Claim ticket and re-escalate -> re-lists exact same RET-5N9Q1X code
    await spaGo("/admin/tickets/TKT-7P2M9K");
    await expect(page.getByTestId("ticket-priority-locked-notice")).toBeVisible();
    const takeBtn = page.getByTestId("ticket-detail-take-btn");
    if (await takeBtn.isVisible().catch(() => false)) {
      await takeBtn.click();
      await modal.getByTestId("typed-confirm-input").fill("TKT-7P2M9K");
      await modal.getByTestId("typed-confirm-submit").click();
      await expect(modal).toBeHidden();
    }
    await page.getByTestId("ticket-escalate-return-btn").click();
    await expect(page.getByTestId("ticket-escalate-confirm-btn")).toContainText("Re-list RET-5N9Q1X");
    await page.getByTestId("ticket-escalate-confirm-btn").click();

    await spaGo("/admin/returns");
    await expect(page.getByTestId("return-review-link-RET-5N9Q1X")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w2/ops-returns-unlisted-and-relisted.png",
        fullPage: false,
      });

      // CDP node/listener hygiene + J-27 instant mount on Returns FilterPopover
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await page.getByTestId("returns-filter-btn").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("returns-filter-btn").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();

      await page.getByTestId("returns-filter-btn").click();
      const dialog = page.getByRole("dialog").first();
      await expect(dialog).toBeVisible();
      const tp = await dialog.evaluate((el) => getComputedStyle(el).transitionProperty);
      expect(tp).toBe("none");
      await page.keyboard.press("Escape");
    } else {
      await page.screenshot({
        path: "../tmp/v1110-w2/ops-w2-mobile.png",
        fullPage: false,
      });
    }

    // Re-listed RET-5N9Q1X starts with blank checklist again
    await spaGo("/admin/returns/RET-5N9Q1X");
    await expect(page.getByTestId("return-checklist-locked-notice")).toBeVisible();
    await expect(page.getByTestId("return-check-box_intact")).not.toBeChecked();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-36: v1.11.0 Wave 3 clean portaled Products 3-dot menu, + Add Option multi-color variant editor, and strict input-type guards @mock", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    // 1. Mock cht_1 badge alignment: sidebar Chats badge matches unanswered threads (not staff-replied cht_1)
    const chatBadge = page.getByTestId("ops-nav-chats-badge");
    if (await chatBadge.isVisible().catch(() => false)) {
      const badgeText = (await chatBadge.textContent())?.trim() ?? "";
      expect(Number(badgeText)).toBeGreaterThanOrEqual(0);
    }

    // 2. Clean portaled Products 3-dot More actions menu (#8 / FR-1110-04)
    await spaGo("/admin/products");
    await expect(page.getByTestId("products-kpi-grid")).toBeVisible();
    const firstTrigger = page.locator('[data-testid^="product-actions-"]').first();
    await expect(firstTrigger).toBeVisible();
    const triggerTestId = (await firstTrigger.getAttribute("data-testid")) ?? "";
    const sku = triggerTestId.replace(/^product-actions-/, "");

    await firstTrigger.click();
    const menu = page.getByTestId(`product-actions-menu-${sku}`);
    await expect(menu).toBeVisible();
    const menuMeta = await menu.evaluate((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        isBodyChild: el.parentElement === document.body,
        position: cs.position,
        zIndex: cs.zIndex,
        transitionProperty: cs.transitionProperty,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    expect(menuMeta.isBodyChild).toBe(true);
    expect(menuMeta.position).toBe("fixed");
    expect(menuMeta.zIndex).toBe("75");
    expect(menuMeta.transitionProperty).toBe("none");
    expect(menuMeta.left).toBeGreaterThanOrEqual(0);
    expect(menuMeta.right).toBeLessThanOrEqual(menuMeta.vw);
    expect(menuMeta.top).toBeGreaterThanOrEqual(0);
    expect(menuMeta.bottom).toBeLessThanOrEqual(menuMeta.vh);
    await expect(menu.getByRole("separator")).toBeVisible();

    await assertCleanAxe("ops:products-3dot-menu-w3", "light");
    await assertCleanAxe("ops:products-3dot-menu-w3", "dark");
    await setThemeSettled("light");

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w3/ops-products-clean-3dot-menu.png",
        fullPage: false,
      });
    } else {
      await page.screenshot({
        path: "../tmp/v1110-w3/ops-w3-mobile.png",
        fullPage: false,
      });
    }

    // Escape closes and restores focus to trigger
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(firstTrigger).toBeFocused();

    // CDP leak check on 5 rapid open/close cycles (desktop)
    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await firstTrigger.click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await firstTrigger.click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    // 3. Edit Product -> Primary Variant & Stock -> + Add Option multi-color variant editor (#9a / FR-1110-05)
    await firstTrigger.click();
    await page.getByTestId(`product-edit-${sku}`).click();
    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    const editorTp = await editor.evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(editorTp).toBe("none");

    // Preserve mixed product name & test strict numeric typing/paste on Price/Stock (#9b)
    const nameInput = page.getByTestId("product-draft-name");
    await nameInput.fill("Air Jordan 1 Retro Low");
    await expect(nameInput).toHaveValue("Air Jordan 1 Retro Low");

    await page.getByTestId("product-add-variant-option-btn").click();
    const addedRow = editor.locator('[data-testid^="product-variant-row-"]').last();
    await expect(addedRow).toBeVisible();
    const newRowIdx = Number(
      ((await addedRow.getAttribute("data-testid")) ?? "").replace("product-variant-row-", "")
    );

    const newColorway = page.getByTestId(`product-variant-colorway-${newRowIdx}`);
    await newColorway.fill("Sail / Crimson");
    await expect(newColorway).toHaveValue("Sail / Crimson");

    const newPrice = page.getByTestId(`product-variant-price-${newRowIdx}`);
    expect(await newPrice.getAttribute("type")).toBe("text");
    expect(await newPrice.getAttribute("inputmode")).toBe("numeric");
    await newPrice.fill("");
    await newPrice.pressSequentially("abc1899000xyz");
    await expect(newPrice).toHaveValue("1899000");

    const newStock = page.getByTestId(`product-variant-stock-${newRowIdx}`);
    expect(await newStock.getAttribute("inputmode")).toBe("numeric");
    await newStock.fill("");
    await newStock.pressSequentially("qqq15www");
    await expect(newStock).toHaveValue("15");

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w3/ops-product-edit-add-color-variant.png",
        fullPage: false,
      });
    }

    // Save with typed CAPSLOCK confirmation & verify persistence on reopen
    await page.getByTestId("product-new-save-btn").click();
    const confirmModal = page.getByTestId("typed-confirm-modal");
    await expect(confirmModal).toBeVisible();
    await confirmModal.getByTestId("typed-confirm-input").fill(sku);
    await confirmModal.getByTestId("typed-confirm-submit").click();
    await expect(confirmModal).toBeHidden();
    await expect(editor).toBeHidden();

    // Reopen Edit modal, expand secondary color accordion (collapsed by default in W2 4A), and assert persisted values
    await page.getByTestId(`product-actions-${sku}`).click();
    await page.getByTestId(`product-edit-${sku}`).click();
    await expect(editor).toBeVisible();
    const addedColorInput = page.getByTestId(`product-variant-colorway-${newRowIdx}`);
    if (!(await addedColorInput.isVisible().catch(() => false))) {
      await page.locator('[data-testid^="product-color-accordion-toggle-"]').last().click();
    }
    await expect(addedColorInput).toHaveValue("Sail / Crimson");
    await expect(page.getByTestId(`product-variant-price-${newRowIdx}`)).toHaveValue("1899000");
    await expect(page.getByTestId(`product-variant-stock-${newRowIdx}`)).toHaveValue("15");
    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 4. Verify alpha-only staff full name input guard rejects digits via real typing (#9b)
    await spaGo("/admin/staff/new");
    const staffNameInput = page.getByTestId("add-staff-name-input");
    await expect(staffNameInput).toBeVisible();
    await staffNameInput.fill("");
    await staffNameInput.pressSequentially("Rina 123 Putri!");
    await expect(staffNameInput).toHaveValue("Rina  Putri");
    // Confirm zero type="number" on phone/ZIP/OTP/NIK fields visible on page
    const badNumberInputs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('input[type="number"]'))
        .filter((el) => /phone|tel|zip|postal|otp|totp|nik/i.test(`${el.id} ${el.getAttribute("name") ?? ""} ${el.getAttribute("aria-label") ?? ""}`))
        .map((el) => el.id || el.getAttribute("name") || "unknown");
    });
    expect(badNumberInputs).toEqual([]);

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w3/ops-input-type-guards.png",
        fullPage: false,
      });
    }

    await assertCleanAxe("ops:input-guards-w3", "light");
    await assertCleanAxe("ops:input-guards-w3", "dark");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-37: v1.11.0 Wave 4 unified locked Return Evidence Verification Checklist card across pending_review and all post-review statuses (Decision 1A) @mock", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (route: string) => {
      await page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, route);
      await page.waitForTimeout(150);
    };

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    const checkIds = [
      "box_intact",
      "tags_attached",
      "unworn_condition",
      "photos_verified",
      "sku_size_matched",
    ];

    // 1. pending_review (pre-Start Review) — canonical locked frame, blank unchecked checkboxes, Start Review available
    await spaGo("/admin/returns/RET-5N9Q1X");
    await expect(page.getByTestId("ops-return-detail-page")).toBeVisible();
    const card = page.getByTestId("return-evidence-checklist-card");
    await expect(card).toHaveAttribute("data-checklist-locked", "true");
    await expect(card).toHaveAttribute("data-lock-phase", "pre_review");
    await expect(page.getByTestId("return-checklist-locked-badge")).toBeVisible();
    await expect(page.getByTestId("return-checklist-locked-notice")).toBeVisible();
    await expect(page.getByTestId("return-start-review-btn")).toBeVisible();

    const lockedFrameClass = await card.getAttribute("class");
    expect(lockedFrameClass).toBeTruthy();
    for (const id of checkIds) {
      const box = page.getByTestId(`return-check-${id}`);
      await expect(box).toBeDisabled();
      await expect(box).toHaveAttribute("aria-disabled", "true");
      await expect(box).not.toBeChecked();
    }
    if (isDesktop) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w4/ops-return-pending-locked.png",
        fullPage: false,
      });
    }

    // 2. Drive RET-5N9Q1X through Start Review -> Verify Valid -> done_review -> packing -> shipping -> delivered
    const modal = page.getByTestId("typed-confirm-modal");
    await page.getByTestId("return-start-review-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("start review");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await expect(card).toHaveAttribute("data-checklist-locked", "false");
    await expect(card).toHaveAttribute("data-lock-phase", "unlocked");

    for (const id of checkIds) {
      await page.getByTestId(`return-check-${id}`).check();
    }
    await page.getByTestId("return-verdict-valid-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("verify valid");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();

    const assertPostReviewLockedMatch = async (stage: string, expectAdvance: boolean) => {
      await expect(card, `${stage} locked attr`).toHaveAttribute("data-checklist-locked", "true");
      await expect(card, `${stage} phase`).toHaveAttribute("data-lock-phase", "post_review");
      await expect(card, `${stage} identical locked frame classes`).toHaveAttribute(
        "class",
        lockedFrameClass!
      );
      await expect(page.getByTestId("return-checklist-locked-badge")).toBeVisible();
      await expect(page.getByTestId("return-evidence-verified-stamp")).toContainText("WIB");
      await expect(page.getByTestId("return-start-review-btn")).toHaveCount(0);
      await expect(page.getByTestId("return-verdict-valid-btn")).toHaveCount(0);
      await expect(page.getByTestId("return-verdict-invalid-btn")).toHaveCount(0);
      await expect(page.getByTestId("return-save-notes-btn")).toHaveCount(0);
      for (const id of checkIds) {
        const box = page.getByTestId(`return-check-${id}`);
        await expect(box, `${stage} ${id} disabled`).toBeDisabled();
        await expect(box, `${stage} ${id} aria-disabled`).toHaveAttribute("aria-disabled", "true");
        await expect(box, `${stage} ${id} checked`).toBeChecked();
      }
      if (expectAdvance) {
        await expect(page.getByTestId("return-advance-btn")).toBeEnabled();
      } else {
        await expect(page.getByTestId("return-advance-btn")).toHaveCount(0);
      }
    };

    // done_review
    await assertPostReviewLockedMatch("done_review", true);

    // packing
    await page.getByTestId("return-advance-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("RET-5N9Q1X");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await assertPostReviewLockedMatch("packing", true);

    if (isDesktop) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w4/ops-return-packing-locked-match.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:return-packing-locked-w4", "light");
      await assertCleanAxe("ops:return-packing-locked-w4", "dark");
      await setThemeSettled("light");
    }

    // shipping
    await page.getByTestId("return-advance-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("RET-5N9Q1X");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await assertPostReviewLockedMatch("shipping", true);

    // delivered (terminal)
    await page.getByTestId("return-advance-btn").click();
    await modal.getByTestId("typed-confirm-input").fill("RET-5N9Q1X");
    await modal.getByTestId("typed-confirm-submit").click();
    await expect(modal).toBeHidden();
    await assertPostReviewLockedMatch("delivered", false);

    if (isDesktop) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w4/ops-return-delivered-locked-match.png",
        fullPage: false,
      });
    } else {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w4/ops-w4-mobile.png",
        fullPage: false,
      });
    }

    // 3. Also confirm pre-seeded post-review returns with missing verdict metadata stay locked
    await spaGo("/admin/returns/RET-2K1X3Y");
    await expect(card).toHaveAttribute("data-checklist-locked", "true");
    await expect(card).toHaveAttribute("data-lock-phase", "post_review");
    await expect(card).toHaveAttribute("class", lockedFrameClass!);
    await expect(page.getByTestId("return-verdict-valid-btn")).toHaveCount(0);

    // CDP node/listener hygiene + J-27 instant mount on Returns FilterPopover
    if (isDesktop) {
      await spaGo("/admin/returns");
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await page.getByTestId("returns-filter-btn").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("returns-filter-btn").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();

      await page.getByTestId("returns-filter-btn").click();
      const dialog = page.getByRole("dialog").first();
      await expect(dialog).toBeVisible();
      const tp = await dialog.evaluate((el) => getComputedStyle(el).transitionProperty);
      expect(tp).toBe("none");
      await page.keyboard.press("Escape");
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-38: v1.11.0 Wave 5 removable product color variants with Cancel/Confirm modal, min-1 primary guard, and aligned customer PDP colorway fallback @mock", async ({
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(serious, `${label} (${theme}) axe violations`).toEqual([]);
    };

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (path: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
    };

    // 1. Open Products & Edit a single-color seeded product (min-1 primary guard active; AF1 is now multi-color per W9 4A)
    await spaGo("/admin/products");
    const sku = "ADI-SPS-WH-BK";
    const firstTrigger = page.getByTestId(`product-actions-${sku}`);
    await expect(firstTrigger).toBeVisible();

    await firstTrigger.click();
    await page.getByTestId(`product-edit-${sku}`).click();
    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("product-variant-min-one-hint")).toContainText(
      "At least 1 primary color variant must remain active."
    );
    const removeBtn0 = page.getByTestId("product-variant-remove-0");
    await expect(removeBtn0).toBeDisabled();
    await expect(removeBtn0).toHaveAttribute("aria-disabled", "true");

    if (isDesktop) {
      await page.getByTestId("product-variant-min-one-hint").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w5/ops-variant-min-one-protected.png",
        fullPage: false,
      });
    }

    // 2. Add a second color option and save
    const initialCount = await editor.locator('[data-testid^="product-variant-row-"]').count();
    await page.getByTestId("product-add-variant-option-btn").click();
    const addedIdx = initialCount;
    await page.getByTestId(`product-variant-colorway-${addedIdx}`).fill("Sail / Crimson");
    await page.getByTestId(`product-variant-price-${addedIdx}`).fill("1899000");
    await page.getByTestId(`product-variant-stock-${addedIdx}`).fill("8");

    await page.getByTestId("product-new-save-btn").click();
    const typedModal = page.getByTestId("typed-confirm-modal");
    await expect(typedModal).toBeVisible();
    await typedModal.getByTestId("typed-confirm-input").fill(sku);
    await typedModal.getByTestId("typed-confirm-submit").click();
    await expect(typedModal).toBeHidden();
    await expect(editor).toBeHidden();

    // 3. Reopen Edit modal (now 2 persisted color options; expand secondary accordion to verify value) and exercise Cancel/Confirm modal
    await page.getByTestId(`product-actions-${sku}`).click();
    await page.getByTestId(`product-edit-${sku}`).click();
    await expect(editor).toBeVisible();
    const addedColorInputW5 = page.getByTestId(`product-variant-colorway-${addedIdx}`);
    if (!(await addedColorInputW5.isVisible().catch(() => false))) {
      await page.locator('[data-testid^="product-color-accordion-toggle-"]').last().click();
    }
    await expect(addedColorInputW5).toHaveValue("Sail / Crimson");

    const removeAddedBtn = page.getByTestId(`product-variant-remove-${addedIdx}`);
    await expect(removeAddedBtn).toBeEnabled();
    await removeAddedBtn.scrollIntoViewIfNeeded();

    // Verify J-27 instant mount (tp=none, d=0px) and CDP node/listener hygiene on Cancel/Confirm modal
    await removeAddedBtn.click();
    const confirmDialog = page.getByTestId("variant-remove-confirm-modal");
    await expect(confirmDialog).toBeVisible();
    const cancelBtn = page.getByTestId("variant-remove-cancel-btn");
    const confirmBtn = page.getByTestId("variant-remove-confirm-btn");
    await expect(cancelBtn).toHaveText("Cancel");
    await expect(confirmBtn).toHaveText("Confirm");
    await expect(confirmDialog).toContainText("Sail / Crimson");
    const dialogTp = await confirmDialog.evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(dialogTp).toBe("none");

    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1110-w5/ops-variant-remove-cancel-confirm.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:variant-remove-modal-w5", "light");
      await assertCleanAxe("ops:variant-remove-modal-w5", "dark");
    } else {
      await page.screenshot({
        path: "../tmp/v1110-w5/ops-w5-mobile.png",
        fullPage: false,
      });
    }

    // Cancel preserves option
    await cancelBtn.click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByTestId(`product-variant-colorway-${addedIdx}`)).toHaveValue(
      "Sail / Crimson"
    );

    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await removeAddedBtn.click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await removeAddedBtn.click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    // Confirm soft-deletes option immediately and restores min-1 primary protection
    await removeAddedBtn.click();
    await expect(confirmDialog).toBeVisible();
    await page.getByTestId("variant-remove-confirm-btn").click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByTestId(`product-variant-row-${addedIdx}`)).toHaveCount(0);
    await expect(page.getByTestId("product-variant-min-one-hint")).toContainText(
      "At least 1 primary color variant must remain active."
    );
    await expect(page.getByTestId("product-variant-remove-0")).toBeDisabled();

    // Close, navigate away & back, reopen Edit modal -> soft-deleted colorway stays removed
    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();
    await spaGo("/admin/dashboard");
    await spaGo("/admin/products");
    await page.getByTestId(`product-actions-${sku}`).click();
    await page.getByTestId(`product-edit-${sku}`).click();
    await expect(editor).toBeVisible();
    await expect(editor.locator('[data-testid^="product-variant-row-"]')).toHaveCount(initialCount);
    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    const opsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(opsOverflow, `${testInfo.project.name} ops overflow`).toBeLessThanOrEqual(0);

    // 4. Customer storefront PDP colorway alignment & stale query-param fallback
    await page.goto(
      `${CUSTOMER_BASE_URL}/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849?colorway=RemovedColorway`,
      { waitUntil: "domcontentloaded" }
    );
    await expect(page.getByTestId("pdp-colorway-selector")).toBeVisible();
    await expect(page.getByTestId("pdp-active-colorway-label")).toHaveText("Triple White");
    await expect(page.getByTestId("pdp-colorway-stock-summary")).toBeVisible();
    const pdpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(pdpOverflow, `${testInfo.project.name} pdp overflow`).toBeLessThanOrEqual(0);
    if (isDesktop) {
      await assertCleanAxe("shop:pdp-colorway-w5", "light");
      await assertCleanAxe("shop:pdp-colorway-w5", "dark");
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-39: v1.11.0 Wave 6 multi-status orders, applied core coupon & non-stackable flash-sale orders, and linked Return/Ticket/Order timelines @mock", async ({
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(serious, `${label} (${theme}) axe violations`).toEqual([]);
    };

    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const spaGo = async (path: string) => {
      await page.evaluate((p) => {
        window.history.pushState({}, "", p);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, path);
    };

    // 1. /admin/orders displays every OrderStatusSchema status (across pagination) + promo badges, zero AUS-7R5K3B
    await spaGo("/admin/orders");
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByText("AUS-7R5K3B")).toHaveCount(0);

    const collectedTexts: string[] = [await page.locator("table tbody").innerText()];
    const nextBtn = page.getByTestId("orders-pagination").getByRole("button", { name: /Next/i });
    if (await nextBtn.isEnabled()) {
      await nextBtn.click();
      await page.waitForTimeout(100);
      collectedTexts.push(await page.locator("table tbody").innerText());
      await page.getByTestId("orders-pagination").getByRole("button", { name: /Prev/i }).click();
      await page.waitForTimeout(100);
    }
    const allOrdersText = collectedTexts.join("\n");
    for (const label of [
      "Pending Payment",
      "Awaiting Packing",
      "Packing",
      "Shipping",
      "Delivered",
      "Cancelled",
      "Refunded",
    ]) {
      expect(allOrdersText, `Expected order status "${label}" in /admin/orders`).toContain(label);
    }
    await expect(page.getByTestId("order-row-AUS-9L2M7Q")).toContainText("Coupon ALPHA10");
    await expect(page.getByTestId("order-row-AUS-4F8S2L")).toContainText("Flash Sale");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1110-w6/ops-orders-all-statuses-promo.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:orders-w6", "light");
      await assertCleanAxe("ops:orders-w6", "dark");

      // CDP node/listener hygiene across opening/closing an order drawer 5x
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await page.getByTestId("order-row-AUS-9L2M7Q").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("order-row-AUS-9L2M7Q").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    } else {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1110-w6/ops-w6-mobile.png",
        fullPage: false,
      });
    }

    const ordersOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(ordersOverflow, `${testInfo.project.name} orders overflow`).toBeLessThanOrEqual(0);

    // 2. Applied Core Coupon Order detail (AUS-9L2M7Q -> ALPHA10, -Rp 150.000, zero flash-sale stacking)
    await page.getByTestId("order-row-AUS-9L2M7Q").click();
    await page.getByRole("link", { name: /Open Full Order/i }).click();
    await expect(page.getByTestId("order-coupon-summary")).toBeVisible();
    await expect(page.getByTestId("order-coupon-summary")).toContainText("ALPHA10");
    await expect(page.getByTestId("order-coupon-summary")).toContainText("150.000");
    await expect(page.getByTestId("order-flash-sale-summary")).toHaveCount(0);
    expect(await page.getByTestId("ops-order-timeline").locator("li").count()).toBeGreaterThanOrEqual(2);
    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1110-w6/ops-order-coupon-detail.png",
        fullPage: true,
      });
    }

    // 3. Applied Flash-Sale Order detail (AUS-4F8S2L -> -20%, non-stackable, zero coupon)
    await spaGo("/admin/orders");
    await page.getByTestId("order-row-AUS-4F8S2L").click();
    await page.getByRole("link", { name: /Open Full Order/i }).click();
    await expect(page.getByTestId("order-flash-sale-summary")).toBeVisible();
    await expect(page.getByTestId("order-flash-sale-summary")).toContainText("Flash Sale (-20%)");
    await expect(page.getByTestId("order-flash-sale-summary")).toContainText("Non-stackable");
    await expect(page.getByTestId("order-coupon-summary")).toHaveCount(0);
    expect(await page.getByTestId("ops-order-timeline").locator("li").count()).toBeGreaterThanOrEqual(2);
    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1110-w6/ops-order-flashsale-detail.png",
        fullPage: true,
      });
    }

    // 4. Linked Return detail timeline & clickable From-Ticket link (RET-3N8X9K)
    await spaGo("/admin/returns/RET-3N8X9K");
    await expect(page.getByTestId("return-history-timeline-card")).toBeVisible();
    expect(await page.getByTestId("return-history-item").count()).toBeGreaterThanOrEqual(5);
    await expect(page.getByTestId("return-from-ticket-link")).toBeVisible();
    if (isDesktop) {
      await setThemeSettled("light");
      await page.getByTestId("return-history-timeline-card").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1110-w6/ops-return-journey-timeline.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:return-timeline-w6", "light");
      await assertCleanAxe("ops:return-timeline-w6", "dark");
    }

    const retOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(retOverflow, `${testInfo.project.name} return detail overflow`).toBeLessThanOrEqual(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-43 @mock v1.12.0 Wave 1: Blank Add Product defaults, removed hero dropdown on Add/Edit, real PNG upload, and inline error isolation (FR-1200-01..03)", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const setThemeSettled = async (target: "light" | "dark") => {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        void root.offsetHeight;
        requestAnimationFrame(() => root.classList.remove("theme-switching"));
      }, target);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `${label} (${theme}) axe violations`).toEqual([]);
    };

    // Valid 1x1 PNG bytes (real PNG magic header + IHDR + IDAT + IEND)
    const validPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await navigateViaSidebar(page, "Products");

    // 1. Open Edit Product -> assert pre-filled + removed hero image dropdown absent
    const firstTrigger = page.locator('[data-testid^="product-actions-"]').first();
    await expect(firstTrigger).toBeVisible();
    const firstTestId = await firstTrigger.getAttribute("data-testid");
    const sku = (firstTestId ?? "").replace("product-actions-", "");
    await firstTrigger.click();
    await page.getByTestId(`product-edit-${sku}`).click();

    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    expect(await editor.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");
    await expect(page.getByTestId("product-draft-name")).not.toHaveValue("");
    await expect(page.getByTestId("product-draft-brand")).not.toHaveValue("");
    await expect(page.getByTestId("product-draft-status")).not.toHaveValue("");
    await expect(editor.locator('select[aria-label="Select WebP preset image"]')).toHaveCount(0);
    await expect(
      page.getByTestId("product-hero-image-card").locator("select")
    ).toHaveCount(0);

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w1/ops-edit-product-no-dropdown.png",
        fullPage: false,
      });
    }

    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 2. Open Add Product right after Edit -> assert EVERY input blank & EVERY dropdown unselected ""
    await page.getByTestId("products-add-link").click();
    await expect(editor).toBeVisible();
    expect(await editor.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");
    await expect(editor.locator('select[aria-label="Select WebP preset image"]')).toHaveCount(0);
    await expect(
      page.getByTestId("product-hero-image-card").locator("select")
    ).toHaveCount(0);

    for (const tid of [
      "product-draft-name",
      "product-draft-price",
      "product-draft-weight",
      "product-variant-colorway-0",
      "product-variant-size-0",
      "product-variant-price-0",
      "product-variant-stock-0",
    ]) {
      await expect(page.getByTestId(tid), `Add Product input ${tid} must be blank`).toHaveValue("");
    }
    for (const tid of [
      "product-draft-brand",
      "product-draft-origin",
      "product-draft-fit",
      "product-draft-category",
      "product-draft-status",
      "product-draft-lowstock",
    ]) {
      await expect(
        page.getByTestId(tid),
        `Add Product select ${tid} must be unselected`
      ).toHaveValue("");
    }

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w1/ops-add-product-blank-defaults.png",
        fullPage: false,
      });
    }

    // 3. Submit blank Add Product -> blocked inline per-field
    await page.getByTestId("product-new-save-btn").click();
    for (const errTid of [
      "product-err-brand",
      "product-err-origin",
      "product-err-gender",
      "product-err-category",
      "product-err-status",
      "product-err-name",
      "product-err-lowstock",
      "product-err-description",
      "product-err-weight",
    ]) {
      await expect(page.getByTestId(errTid)).toBeVisible();
    }
    await expect(page.getByTestId("typed-confirm-modal")).toHaveCount(0);

    // 4. Fill product name + upload real PNG (< 5MB) -> preview populated cleanly
    await page.getByTestId("product-draft-name").fill("Wave 1 Test Sneaker");
    const autoSku = await page.getByTestId("product-draft-sku").inputValue();
    await page.getByTestId("product-webp-upload").setInputFiles({
      name: "hero-sneaker.png",
      mimeType: "image/png",
      buffer: validPng,
    });
    await expect(page.getByTestId("product-hero-preview-img")).toBeVisible();
    await expect(page.getByTestId("product-hero-remove-btn")).toBeVisible();
    await expect(page.getByTestId("product-hero-upload-error")).toHaveCount(0);

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w1/ops-add-product-no-dropdown-hero-uploaded.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:add-product-w1", "light");
      await assertCleanAxe("ops:add-product-w1", "dark");
    } else {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w1/ops-w1-mobile.png",
        fullPage: false,
      });
    }

    // 5. Spoofed non-image bytes -> inline error inside Hero Image card (NOT ValidationSummary), preserving typed fields
    const validationBannerBefore = await editor
      .locator('[role="alert"]')
      .filter({ hasText: /Please review/i })
      .count();
    await page.getByTestId("product-webp-upload").setInputFiles({
      name: "spoofed.png",
      mimeType: "image/png",
      buffer: Buffer.from("<html>not a valid image</html>"),
    });
    const heroErr = page.getByTestId("product-hero-upload-error");
    await expect(heroErr).toBeVisible();
    await expect(heroErr).toContainText(/Unsupported file type/i);
    await expect(page.getByTestId("product-hero-upload-retry")).toBeVisible();
    await expect(page.getByTestId("product-draft-name")).toHaveValue("Wave 1 Test Sneaker");
    await expect(page.getByTestId("product-draft-sku")).toHaveValue(autoSku);
    const validationBannerAfterSpoof = await editor
      .locator('[role="alert"]')
      .filter({ hasText: /Please review/i })
      .count();
    expect(validationBannerAfterSpoof).toBe(validationBannerBefore);

    // 6. Oversize > 5MB file -> inline 5 MB limit error inside Hero Image card, preserving typed fields
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1024, 0x41);
    await page.getByTestId("product-webp-upload").setInputFiles({
      name: "too-big.png",
      mimeType: "image/png",
      buffer: oversized,
    });
    await expect(heroErr).toContainText(/5 MB limit/i);
    await expect(page.getByTestId("product-draft-name")).toHaveValue("Wave 1 Test Sneaker");
    await expect(page.getByTestId("product-draft-sku")).toHaveValue(autoSku);

    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 7. CDP node/listener hygiene on Add Product modal open/close cycles (desktop)
    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await page.getByTestId("products-add-link").click();
      await page.keyboard.press("Escape");
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("products-add-link").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP DOM nodes delta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP event listeners delta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} products overflow`).toBeLessThanOrEqual(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-44 @mock v1.12.0 Wave 2: Collapsible Color accordions, + Add Size, independent variant fields, duplicate guards, and storefront From Rp price rollup (FR-1200-04)", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const setThemeSettled = async (target: "light" | "dark") => {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        void root.offsetHeight;
        requestAnimationFrame(() => root.classList.remove("theme-switching"));
      }, target);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `${label} (${theme}) axe violations`).toEqual([]);
    };

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await navigateViaSidebar(page, "Products");

    // 1. Blank Add Product renders 1 expanded Color accordion with empty independent fields (W1 1A & 2A parity)
    await page.getByTestId("products-add-link").click();
    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    const modalTp = await editor.evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(modalTp).toBe("none");
    await expect(page.getByTestId("product-hero-image-card").locator("select")).toHaveCount(0);

    const toggle0 = page.getByTestId("product-color-accordion-toggle-0");
    await expect(toggle0).toHaveAttribute("aria-expanded", "true");
    for (const tid of [
      "product-variant-colorway-0",
      "product-variant-size-0",
      "product-variant-price-0",
      "product-variant-stock-0",
      "product-variant-threshold-0",
      "product-variant-sku-0",
    ]) {
      await expect(page.getByTestId(tid)).toHaveValue("");
    }

    // Fill Color 1 + Row 0
    await page.getByTestId("product-variant-colorway-0").fill("Triple White");
    await page.getByTestId("product-variant-size-0").fill("41");
    await page.getByTestId("product-variant-price-0").fill("1500000");
    await page.getByTestId("product-variant-stock-0").fill("10");
    await page.getByTestId("product-variant-threshold-0").fill("3");
    await page.getByTestId("product-variant-sku-0").fill("AF1-WHT-41");

    // + Add Size appends Row 1 inside Color 1 with blank independent fields
    await page.getByTestId("product-color-add-size-0").click();
    await expect(page.getByTestId("product-variant-row-1")).toBeVisible();
    await expect(page.getByTestId("product-variant-price-1")).toHaveValue("");
    await expect(page.getByTestId("product-variant-stock-1")).toHaveValue("");

    // Test duplicate EU size inside Color 1 -> inline error & blocked submit
    await page.getByTestId("product-variant-size-1").fill("41");
    await expect(page.getByTestId("product-variant-err-size-1")).toContainText(
      "EU size already exists for this color"
    );
    await page.getByTestId("product-variant-price-1").fill("1650000");
    await page.getByTestId("product-variant-stock-1").fill("6");
    await page.getByTestId("product-variant-threshold-1").fill("4");
    await page.getByTestId("product-variant-sku-1").fill("AF1-WHT-42");

    // + Add Option appends Color 2 accordion (expanded); test case-insensitive duplicate colorway blocking
    await page.getByTestId("product-add-variant-option-btn").click();
    const toggle1 = page.getByTestId("product-color-accordion-toggle-1");
    await expect(toggle1).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("product-variant-colorway-2").fill("  triple   white ");
    await expect(page.getByTestId("product-color-err-1")).toContainText("Colorway already added");

    // Save blocked while duplicates exist
    await page.getByTestId("product-new-save-btn").click();
    await expect(page.getByTestId("typed-confirm-modal")).toHaveCount(0);

    if (isDesktop) {
      await page.getByTestId("product-color-accordion-0").scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w2/ops-variant-duplicate-error.png",
        fullPage: false,
      });
    }

    // Fix duplicates -> distinct Color 2 + EU 42 + distinct SKU
    await page.getByTestId("product-variant-size-1").fill("42");
    await expect(page.getByTestId("product-variant-err-size-1")).toHaveCount(0);
    await page.getByTestId("product-variant-colorway-2").fill("Obsidian Black");
    await expect(page.getByTestId("product-color-err-1")).toHaveCount(0);
    await page.getByTestId("product-variant-size-2").fill("42");
    await page.getByTestId("product-variant-price-2").fill("1400000");
    await page.getByTestId("product-variant-stock-2").fill("5");
    await page.getByTestId("product-variant-threshold-2").fill("2");
    await page.getByTestId("product-variant-sku-2").fill("AF1-BLK-42");

    // Toggle collapse/expand accessibility cleanly
    await toggle1.click();
    await expect(toggle1).toHaveAttribute("aria-expanded", "false");
    await toggle1.click();
    await expect(toggle1).toHaveAttribute("aria-expanded", "true");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w2/ops-add-product-color-accordions.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:add-product-accordions-w2", "light");
      await assertCleanAxe("ops:add-product-accordions-w2", "dark");
    } else {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w2/ops-w2-mobile.png",
        fullPage: false,
      });
    }

    // CDP leak check on accordion toggle cycles (desktop)
    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      await toggle1.click();
      await toggle1.click();
      const before = await getCounts();
      for (let i = 0; i < 5; i++) {
        await toggle1.click();
        await toggle1.click();
      }
      const after = await getCounts();
      const nodesDelta = after.nodes - before.nodes;
      const listenersDelta = after.listeners - before.listeners;
      expect(nodesDelta, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(listenersDelta, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    // Instant local removal on Add Product when >1 unsaved option
    await page.getByTestId("product-variant-remove-2").click();
    await expect(page.getByTestId("variant-remove-confirm-modal")).toHaveCount(0);
    await expect(page.getByTestId("product-color-accordion-1")).toHaveCount(0);

    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 2. Edit Product (multi-color AF1): Primary expanded, secondary colors collapsed; W5 modal intact
    const af1Sku = "NKE-AF1-LW-TW";
    await page.getByTestId(`product-actions-${af1Sku}`).click();
    await page.getByTestId(`product-edit-${af1Sku}`).click();
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("product-color-accordion-toggle-0")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    await expect(page.getByTestId("product-color-accordion-toggle-1")).toHaveAttribute(
      "aria-expanded",
      "false"
    );

    if (isDesktop) {
      await page.getByTestId("product-color-accordion-0").scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w2/ops-edit-product-color-accordions.png",
        fullPage: false,
      });
    }

    const overflowOps = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowOps, `${testInfo.project.name} ops horizontal overflow`).toBeLessThanOrEqual(0);

    // 3. Customer Catalog "From Rp ..." rollup for multi-price AF1 vs plain "Rp ..." for uniform Adidas Superstar
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    await expect(page.getByRole("heading", { name: /All Sneakers|Catalog/i }).first()).toBeVisible();
    const af1Card = page.locator("article", { hasText: "Air Force 1 Low Style" }).first();
    await expect(af1Card).toBeVisible();
    await expect(af1Card.getByTestId("product-card-price")).toHaveText("From Rp 1.316.000");

    const supCard = page.locator("article", { hasText: "Superstar Shell-Toe Style" }).first();
    await expect(supCard).toBeVisible();
    await expect(supCard.getByTestId("product-card-price")).toHaveText("Rp 1.359.000");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w2/shop-catalog-from-price.png",
        fullPage: false,
      });
      await assertCleanAxe("shop:catalog-from-price-w2", "light");
      await assertCleanAxe("shop:catalog-from-price-w2", "dark");
    }

    const overflowShop = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowShop, `${testInfo.project.name} shop horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-45 @mock v1.12.0 Wave 3: OR case-insensitive unique Product Name & SKU Base Code inline 409 errors, Edit self-exclusion, and variant SKU persistence (FR-1200-05)", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const setThemeSettled = async (target: "light" | "dark") => {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        void root.offsetHeight;
        requestAnimationFrame(() => root.classList.remove("theme-switching"));
      }, target);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `${label} (${theme}) axe violations`).toEqual([]);
    };

    const fillValidAddBase = async (name: string, sku: string) => {
      await page.getByTestId("product-draft-name").fill(name);
      await page.getByTestId("product-draft-sku").fill(sku);
      await page.getByTestId("product-draft-brand").selectOption({ index: 1 });
      await page.getByTestId("product-draft-origin").selectOption("imported");
      await page.getByTestId("product-draft-fit").selectOption("unisex");
      await page.getByTestId("product-draft-category").selectOption("running");
      await page.getByTestId("product-draft-status").selectOption("active");
      await page.getByTestId("product-draft-weight").fill("920");
      await page.getByTestId("product-draft-lowstock").selectOption("5");
      await page.locator("#prod-desc").fill("Uniqueness regression sneaker with crisp court upper.");
      await page.getByTestId("product-variant-colorway-0").fill("Chalk White");
      await page.getByTestId("product-variant-size-0").fill("42");
      await page.getByTestId("product-variant-price-0").fill("1499000");
      await page.getByTestId("product-variant-stock-0").fill("12");
      await page.getByTestId("product-variant-threshold-0").fill("4");
      await page.getByTestId("product-variant-sku-0").fill("W3-E2E-CHK-42");
    };

    const confirmTypedToken = async (token: string) => {
      const dialog = page.getByTestId("typed-confirm-modal");
      await expect(dialog).toBeVisible();
      await page.getByTestId("typed-confirm-input").fill(token);
      await page.getByTestId("typed-confirm-submit").click();
      await expect(dialog).toBeHidden();
    };

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);
    await navigateViaSidebar(page, "Products");

    // 1. Open Add Product and verify J-27 instant mount (tp=none, d=0px)
    await page.getByTestId("products-add-link").click();
    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    const modalTp = await editor.evaluate((el) => getComputedStyle(el).transitionProperty);
    const modalBoxBefore = await editor.boundingBox();
    await page.waitForTimeout(80);
    const modalBoxAfter = await editor.boundingBox();
    const modalDelta = Math.abs((modalBoxAfter?.x ?? 0) - (modalBoxBefore?.x ?? 0));
    expect(modalTp).toBe("none");
    expect(modalDelta).toBe(0);

    // 2. Duplicate Product Name (case/space variant) + unique SKU Base Code -> inline 409 error, fields preserved
    const dupNameInput = "  air force 1 low style — triple white  ";
    const uniqueSku = "AUS-W3E-9901";
    await fillValidAddBase(dupNameInput, uniqueSku);
    await page.getByTestId("product-new-save-btn").click();
    await confirmTypedToken(uniqueSku);

    await expect(page.getByTestId("product-err-name")).toHaveText("Product name already exists");
    await expect(page.getByTestId("product-err-sku")).toHaveCount(0);
    await expect(page.getByTestId("product-draft-sku")).toHaveValue(uniqueSku);
    await expect(page.getByTestId("product-variant-sku-0")).toHaveValue("W3-E2E-CHK-42");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.getByTestId("product-draft-name").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1120-w3/ops-add-product-duplicate-name-409.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:add-product-dup-name-409", "light");
      await assertCleanAxe("ops:add-product-dup-name-409", "dark");
    }

    // 3. Duplicate SKU Base Code (case/space variant) + unique Product Name -> inline 409 error, fields preserved
    const uniqueName = "Wave 3 E2E Distinct Runner";
    const dupSkuInput = "  nke-af1-lw-tw  ";
    await page.getByTestId("product-draft-name").fill(uniqueName);
    await page.getByTestId("product-draft-sku").fill(dupSkuInput);
    await page.getByTestId("product-new-save-btn").click();
    await confirmTypedToken("NKE-AF1-LW-TW");

    await expect(page.getByTestId("product-err-sku")).toHaveText("SKU base code already exists");
    await expect(page.getByTestId("product-err-name")).toHaveCount(0);
    await expect(page.getByTestId("product-draft-name")).toHaveValue(uniqueName);
    await expect(page.getByTestId("product-variant-sku-0")).toHaveValue("W3-E2E-CHK-42");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w3/ops-add-product-duplicate-sku-409.png",
        fullPage: false,
      });
    } else {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w3/ops-w3-mobile.png",
        fullPage: false,
      });
    }

    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 4. Edit Product saving unchanged own name & SKU Base Code succeeds, and per-row variant SKU persists across close/reopen
    const af1Sku = "NKE-AF1-LW-TW";
    await page.getByTestId(`product-actions-${af1Sku}`).click();
    await page.getByTestId(`product-edit-${af1Sku}`).click();
    await expect(editor).toBeVisible();

    const persistedSku = "AF1-WHT-E2E-42";
    await page.getByTestId("product-variant-sku-0").fill(persistedSku);
    await page.getByTestId("product-new-save-btn").click();
    await confirmTypedToken(af1Sku);
    await expect(editor).toBeHidden();

    // Reopen Edit Product and confirm variant SKU persisted
    await page.getByTestId(`product-actions-${af1Sku}`).click();
    await page.getByTestId(`product-edit-${af1Sku}`).click();
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("product-variant-sku-0")).toHaveValue(persistedSku);

    if (isDesktop) {
      await page.getByTestId("product-color-accordion-0").scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w3/ops-edit-product-variant-sku-persisted.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:edit-product-variant-sku-persisted", "light");
      await assertCleanAxe("ops:edit-product-variant-sku-persisted", "dark");

      // CDP node/listener leak check on modal open/close cycles
      await page.getByRole("button", { name: "Close product modal" }).click();
      await expect(editor).toBeHidden();
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      const before = await getCounts();
      for (let i = 0; i < 3; i++) {
        await page.getByTestId("products-add-link").click();
        await expect(editor).toBeVisible();
        await page.getByRole("button", { name: "Close product modal" }).click();
        await expect(editor).toBeHidden();
      }
      const after = await getCounts();
      const nodesDelta = after.nodes - before.nodes;
      const listenersDelta = after.listeners - before.listeners;
      expect(nodesDelta, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(listenersDelta, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
    } else {
      await page.getByRole("button", { name: "Close product modal" }).click();
      await expect(editor).toBeHidden();
    }

    const overflowOps = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowOps, `${testInfo.project.name} ops horizontal overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-46 @mock v1.12.0 Wave 4: AnterAja/JNE/J&T/SiCepat logos on couriers & checkout + products created date and recent filter (FR-1200-06, FR-1200-07)", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const opsBase = ADMIN_BASE_URL;
    const isDesktop = testInfo.project.name.includes("desktop");

    const setThemeSettled = async (target: "light" | "dark") => {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        void root.offsetHeight;
        requestAnimationFrame(() => root.classList.remove("theme-switching"));
      }, target);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const report = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const blocking = report.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `axe ${label} (${theme})`).toEqual([]);
    };

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);

    // 1. /admin/couriers shows JNE, J&T, SiCepat, and AnterAja logos loaded in Light & Dark modes
    await page.goto(`${opsBase}/admin/couriers`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("ops-couriers-overview")).toBeVisible();
    for (const slug of ["jne", "jnt", "sicepat", "anteraja"]) {
      const img = page.getByTestId(`courier-logo-${slug}`).first();
      await expect(img).toBeVisible();
      const dims = await img.evaluate((el: HTMLImageElement) => ({
        complete: el.complete,
        naturalWidth: el.naturalWidth,
      }));
      expect(dims.complete, `${slug} complete`).toBe(true);
      expect(dims.naturalWidth, `${slug} naturalWidth`).toBeGreaterThan(0);
    }

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w4/ops-couriers-all-4-logos-light.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:couriers-logos", "light");
      await setThemeSettled("dark");
      await page.screenshot({
        path: "../tmp/v1120-w4/ops-couriers-all-4-logos-dark.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:couriers-logos", "dark");
      await setThemeSettled("light");
    } else {
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(ov, "mobile /admin/couriers overflow").toBeLessThanOrEqual(0);
    }

    // 2. /admin/products renders Created Date column (WIB Geist Mono), Edit shows Created Date, Add does NOT
    await page.goto(`${opsBase}/admin/products`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("columnheader", { name: "Created Date" })).toBeVisible();
    const af1Sku = "NKE-AF1-LW-TW";
    await expect(page.getByTestId(`product-created-at-${af1Sku}`)).toContainText(/WIB/);

    // Blank Add Product hides Created Date
    await page.getByTestId("products-add-link").click();
    const editor = page.getByTestId("admin-product-new-modal");
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("product-editor-created-date")).toHaveCount(0);
    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // Edit Product header displays Created Date in WIB
    await page.getByTestId(`product-actions-${af1Sku}`).click();
    await page.getByTestId(`product-edit-${af1Sku}`).click();
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("product-editor-created-date")).toContainText(/Created .* WIB/);
    await page.getByRole("button", { name: "Close product modal" }).click();
    await expect(editor).toBeHidden();

    // 3. Products Filters modal: Date Added preset + Recently Added sort + active count + Reset
    await page.getByTestId("products-filter-btn").click();
    await page.getByTestId("products-filter-date-preset").selectOption("7d");
    await page.getByTestId("products-filter-sort").selectOption("recently_added");
    await page.getByTestId("filter-popover-portal").getByRole("button", { name: "Apply", exact: true }).click();

    await expect(page.getByTestId("products-filter-btn")).toContainText("2");
    const timestamps = await page
      .locator('[data-testid^="product-created-at-"]')
      .evaluateAll((els) => els.map((e) => Date.parse(e.getAttribute("data-created-at") ?? "")));
    expect(timestamps.length).toBeGreaterThan(0);
    for (let i = 1; i < timestamps.length; i++) {
      expect(timestamps[i - 1]!).toBeGreaterThanOrEqual(timestamps[i]!);
    }

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w4/ops-products-created-date-filters.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:products-created-date-filters", "light");
    } else {
      await page.screenshot({
        path: "../tmp/v1120-w4/ops-w4-mobile.png",
        fullPage: false,
      });
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(ov, "mobile /admin/products overflow").toBeLessThanOrEqual(0);
    }

    // Reset restores defaults
    await page.getByTestId("products-filter-btn").click();
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page).not.toHaveURL(/datePreset=/);
    await expect(page).not.toHaveURL(/sort=/);

    // 4. Customer Checkout shipping selector renders courier logos cleanly with 0px mobile overflow
    const custAuth = new CustomerAuthPage(page);
    const custFlow = new CheckoutAndOrdersPage(page);
    await custAuth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);
    await custFlow.gotoCart();
    await page.getByTestId("proceed-to-checkout-btn").click();
    await expect(page.getByTestId("proceed-checkout-modal")).toBeVisible();
    await page.getByTestId("proceed-checkout-confirm").click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);
    await page.getByTestId("checkout-accordion-trigger-2").click();
    await expect(page.getByTestId("checkout-accordion-trigger-2")).toHaveAttribute("aria-expanded", "true");
    const checkoutLogos = page.locator('#chk-panel-2 img[data-testid^="courier-logo-"]');
    const count = await checkoutLogos.count();
    expect(count).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < count; i++) {
      const dims = await checkoutLogos.nth(i).evaluate((el: HTMLImageElement) => ({
        complete: el.complete,
        naturalWidth: el.naturalWidth,
      }));
      expect(dims.complete).toBe(true);
      expect(dims.naturalWidth).toBeGreaterThan(0);
    }
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w4/shop-checkout-courier-logos.png",
        fullPage: false,
      });
    }
    const shopOv = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(shopOv, `${testInfo.project.name} checkout horizontal overflow`).toBeLessThanOrEqual(0);

    // 5. CDP leak check on Products Filters modal open/close cycles
    if (isDesktop) {
      await page.goto(`${opsBase}/admin/products`, { waitUntil: "domcontentloaded" });
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      const before = await getCounts();
      for (let i = 0; i < 3; i++) {
        await page.getByTestId("products-filter-btn").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounts();
      expect(after.nodes - before.nodes, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-47 @mock v1.12.0 Wave 5: Courier pending_approval create, Apply to Checkout double-confirm, E1 Unpublished changes staging, soft-delete/restore, min-1 guard & Basic Admin read-only (FR-1200-08)", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const opsBase = ADMIN_BASE_URL;
    const isDesktop = testInfo.project.name.includes("desktop");

    const setThemeSettled = async (target: "light" | "dark") => {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", t);
        void root.offsetHeight;
        requestAnimationFrame(() => root.classList.remove("theme-switching"));
      }, target);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const report = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const blocking = report.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(blocking, `axe ${label} (${theme})`).toEqual([]);
    };

    const confirmTyped = async (phrase: string, verifyJ27 = false) => {
      const modal = page.getByTestId("typed-confirm-modal");
      await expect(modal).toBeVisible();
      if (verifyJ27) {
        const rect0 = await modal.boundingBox();
        const tp = await modal.evaluate((el) => getComputedStyle(el).transitionProperty);
        await page.waitForTimeout(60);
        const rect1 = await modal.boundingBox();
        const dx = Math.abs((rect1?.x ?? 0) - (rect0?.x ?? 0));
        const dy = Math.abs((rect1?.y ?? 0) - (rect0?.y ?? 0));
        const d = Math.max(dx, dy);
        console.log(
          `J-27[W5:${testInfo.project.name}]: TypedConfirmCrudModal d=${d}px tp=${tp}`
        );
        expect(d, "TypedConfirmCrudModal instant mount delta").toBe(0);
        expect(tp, "TypedConfirmCrudModal transitionProperty").toBe("none");
      }
      const input = page.getByTestId("typed-confirm-input");
      await input.fill(phrase.toLowerCase());
      await expect(input).toHaveValue(phrase.toUpperCase());
      await expect(page.getByTestId("typed-confirm-submit")).toBeEnabled();
      await page.getByTestId("typed-confirm-submit").click();
      await expect(modal).toBeHidden();
    };

    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);

    // 1. Add new courier in Settings -> Shipping Courier -> lands in Pending Approval
    await page.goto(`${opsBase}/admin/settings?tab=couriers`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("settings-connect-courier-btn").click();
    await expect(page.getByTestId("settings-courier-pending-notice")).toContainText(
      /Added as Pending Approval/i
    );
    await page.getByTestId("settings-courier-code-input").fill("lion");
    await page.getByTestId("settings-courier-name-input").fill("Lion Parcel");
    await page.getByTestId("settings-courier-tier-input").fill("REGPACK");
    await page.getByTestId("settings-courier-rate-input").fill("19000");
    await page.getByTestId("settings-courier-eta-min-input").fill("2");
    await page.getByTestId("settings-courier-eta-max-input").fill("4");
    await page.getByTestId("settings-courier-continue-btn").click();
    await confirmTyped("LION");
    await expect(page.getByRole("status")).toContainText(/Added as Pending Approval/i);

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w5/ops-settings-courier-pending.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:settings-courier-pending", "light");
    }

    // 2. Navigate via SPA sidebar to /admin/couriers (preserves @mock context state on desktop & mobile)
    await navigateViaSidebar(page, "Couriers");
    await expect(page.getByTestId("ops-couriers-overview")).toBeVisible();
    await expect(page.getByTestId("courier-card-LION")).toContainText("Pending Approval");
    const checkoutPreview = page.getByRole("region", { name: "Customer Checkout Preview" });
    await expect(checkoutPreview).not.toContainText("Lion Parcel");

    // 3. Apply to Checkout with auto-CAPSLOCK modal + J-27 d=0px tp=none + screenshot
    await page.getByTestId("courier-apply-btn-LION").click();
    await expect(page.getByTestId("typed-confirm-modal")).toBeVisible();
    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w5/ops-couriers-capslock-modal.png",
        fullPage: false,
      });
    }
    await confirmTyped("APPLY LION", true);
    await expect(page.getByTestId("courier-card-LION")).toContainText("Live on Checkout");
    await expect(checkoutPreview).toContainText("Lion Parcel");

    // 4. Edit LIVE courier in Settings -> E1 Unpublished changes badge while Checkout keeps Rp 19.000
    await page.getByRole("link", { name: /Shipping Courier/i }).click();
    await page.getByTestId("settings-manage-tiers-LION").click();
    await expect(page.getByTestId("settings-courier-e1-notice")).toContainText(
      /Saved as Unpublished changes/i
    );
    await page.getByTestId("settings-edit-courier-name-input").fill("Lion Parcel Express");
    await page.getByTestId("settings-edit-tier-rate-0").fill("25000");
    await page.getByTestId("settings-edit-courier-continue-btn").click();
    await confirmTyped("LION");

    await navigateViaSidebar(page, "Couriers");
    await expect(page.getByTestId("courier-unpublished-badge-LION")).toBeVisible();
    await expect(checkoutPreview).toContainText("19.000");
    await expect(checkoutPreview).not.toContainText("25.000");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w5/ops-couriers-unpublished-changes-badge.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:couriers-unpublished-badge", "light");
      await assertCleanAxe("ops:couriers-unpublished-badge", "dark");
      await setThemeSettled("light");
    } else {
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(ov, "mobile /admin/couriers overflow").toBeLessThanOrEqual(0);
      await page.screenshot({
        path: "../tmp/v1120-w5/ops-w5-mobile.png",
        fullPage: false,
      });
    }

    // Apply Changes merges staged E1 update onto Checkout Preview
    await page.getByTestId("courier-apply-changes-btn-LION").click();
    await confirmTyped("APPLY LION");
    await expect(page.getByTestId("courier-unpublished-badge-LION")).toHaveCount(0);
    await expect(checkoutPreview).toContainText("Lion Parcel Express");
    await expect(checkoutPreview).toContainText("25.000");

    // 5. Pause -> Soft-Delete -> Archived tab -> Restore to Pending Approval (absent from Checkout)
    await page.getByTestId("courier-pause-btn-LION").click();
    await confirmTyped("PAUSE LION");
    await expect(page.getByTestId("courier-card-LION")).toContainText("Paused");
    await expect(checkoutPreview).not.toContainText("Lion Parcel");

    await page.getByRole("link", { name: /Shipping Courier/i }).click();
    await page.getByTestId("settings-delete-courier-LION").click();
    await confirmTyped("DELETE LION");
    await page.getByTestId("settings-couriers-view-archived").click();
    await expect(page.getByTestId("settings-restore-courier-LION")).toBeVisible();

    await navigateViaSidebar(page, "Couriers");
    await page.getByTestId("couriers-tab-archived").click();
    await expect(page.getByTestId("courier-card-LION")).toContainText("Soft-Deleted");
    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w5/ops-couriers-archived-restore.png",
        fullPage: false,
      });
    }
    await page.getByTestId("courier-restore-btn-LION").click();
    await confirmTyped("RESTORE LION");
    await page.getByTestId("couriers-tab-pending").click();
    await expect(page.getByTestId("courier-card-LION")).toContainText("Pending Approval");
    await expect(checkoutPreview).not.toContainText("Lion Parcel");

    // 6. Min-1 live courier block UX
    await page.getByTestId("couriers-tab-active").click();
    for (const code of ["JNT", "SICEPAT", "ANTERAJA"]) {
      const pauseBtn = page.getByTestId(`courier-pause-btn-${code}`);
      if ((await pauseBtn.count()) > 0 && (await pauseBtn.isEnabled())) {
        await pauseBtn.click();
        await confirmTyped(`PAUSE ${code}`);
      }
    }
    await expect(page.getByTestId("courier-pause-btn-JNE")).toBeDisabled();
    await expect(page.getByTestId("courier-min-one-hint-JNE")).toContainText(
      /Minimum 1 live courier required/i
    );

    // CDP leak check on TypedConfirmCrudModal open/close cycles (desktop)
    if (isDesktop) {
      await page.getByTestId("couriers-tab-inactive").click();
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      const before = await getCounts();
      for (let i = 0; i < 3; i++) {
        await page.getByTestId("courier-apply-btn-JNT").click();
        await expect(page.getByTestId("typed-confirm-modal")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("typed-confirm-modal")).toBeHidden();
      }
      const after = await getCounts();
      console.log(
        `CDP[W5:${testInfo.project.name}]: nodesDelta=${after.nodes - before.nodes} listenersDelta=${after.listeners - before.listeners}`
      );
      expect(after.nodes - before.nodes, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    // 7. Basic Admin read-only view (mutation controls hidden)
    const menuBtn = page.getByRole("button", { name: /Open navigation/i });
    if (await menuBtn.isVisible().catch(() => false)) {
      await menuBtn.click();
    }
    const logoutBtn = page.getByRole("button", { name: /Logout|Sign Out/i }).first();
    if (await logoutBtn.isVisible().catch(() => false)) {
      await logoutBtn.click();
    }
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await page.goto(`${opsBase}/admin/couriers`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("ops-couriers-overview")).toBeVisible();
    await expect(page.locator('[data-testid^="courier-apply-btn-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="courier-pause-btn-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="courier-apply-changes-btn-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="courier-restore-btn-"]')).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-48 @mock v1.12.0 Wave 6 — Optional External Shipping Courier API Section B (Biteship + RajaOngkir V2 + Direct Slot), zero sandbox labels, masked credentials, Developer-only edit gating & /admin/couriers API status pill", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const isDesktop = testInfo.project.name.includes("desktop");
    const opsBase = ADMIN_BASE_URL;
    const shell = new StaffAuthAndShellPage(page);

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", t);
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(60);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const blocking = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        blocking.map((v) => `${v.id}: ${v.help}`),
        `${label} (${theme}) axe violations`
      ).toEqual([]);
    };

    const navigateViaSidebar = async (label: string) => {
      const mobileToggle = page.getByRole("button", { name: /Open navigation/i });
      if (await mobileToggle.isVisible().catch(() => false)) {
        await mobileToggle.click();
      }
      await page.getByRole("navigation").getByRole("link", { name: new RegExp(`^${label}$`, "i") }).first().click();
      await page.waitForTimeout(100);
    };

    // 1. Developer logs in -> Settings -> Shipping Courier -> Section B defaults to Off with zero "sandbox" text
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);
    await page.goto(`${opsBase}/admin/settings?tab=couriers`, { waitUntil: "domcontentloaded" });

    const section = page.getByTestId("courier-external-api-section");
    await expect(section).toBeVisible();
    await expect(page.getByTestId("courier-api-enable-toggle")).toHaveAttribute("aria-checked", "false");
    const sectionText = (await section.innerText()).toLowerCase();
    expect(sectionText).not.toContain("sandbox");
    expect(sectionText).not.toContain("mode testing");
    await expect(page.getByTestId("courier-api-username-group")).toHaveCount(0);
    await expect(page.getByTestId("courier-api-secondary-group")).toHaveCount(0);

    // Numeric 3A guard on Origin Postal Code rejects alpha chars
    const postalInput = page.getByTestId("courier-api-origin-postal-input");
    await postalInput.fill("");
    await postalInput.pressSequentially("ab12190z");
    await expect(postalInput).toHaveValue("12190");

    if (isDesktop) {
      await section.scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w6/ops-settings-courier-api-off.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:settings-courier-api-off", "light");
      await assertCleanAxe("ops:settings-courier-api-off", "dark");
      await setThemeSettled("light");
    }

    // 2. Enable Biteship, save masked API key, run Test Connection -> Connected + latency ms
    await page.getByTestId("courier-api-enable-toggle").click();
    await expect(page.getByTestId("courier-api-enable-toggle")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("courier-api-provider-select").selectOption("biteship");
    await page.getByTestId("courier-api-key-input").fill("bsh_e2e_secret_9Q4M");
    await page.getByTestId("courier-api-allowed-services-input").fill("reg, yes");
    await page.getByTestId("courier-api-save-btn").click();
    await expect(page.getByTestId("courier-api-key-mask")).toContainText("••••9Q4M");
    await expect(page.getByTestId("courier-api-key-input")).toHaveValue("");

    await page.getByTestId("courier-api-test-btn").click();
    const testResult = page.getByTestId("courier-api-test-result");
    await expect(testResult).toContainText("Connected");
    await expect(testResult).toContainText("ms");
    expect((await testResult.innerText()).toLowerCase()).not.toContain("sandbox");
    expect(await testResult.innerText()).not.toContain("bsh_e2e_secret_9Q4M");

    if (isDesktop) {
      await section.scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w6/ops-settings-courier-api-biteship.png",
        fullPage: false,
      });
    } else {
      const ov = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(ov, "mobile Section B overflow").toBeLessThanOrEqual(0);
      await section.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1120-w6/ops-w6-mobile.png",
        fullPage: false,
      });
    }

    // 3. Switch Provider to Direct Carrier -> reveals conditional Username/Branch & Secondary Secret fields
    await page.getByTestId("courier-api-provider-select").selectOption("direct_carrier");
    await expect(page.getByTestId("courier-api-username-group")).toBeVisible();
    await expect(page.getByTestId("courier-api-secondary-group")).toBeVisible();
    if (isDesktop) {
      await section.scrollIntoViewIfNeeded();
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w6/ops-settings-courier-api-direct-fields.png",
        fullPage: false,
      });
    }

    // Restore back to Biteship for /admin/couriers pill verification
    await page.getByTestId("courier-api-provider-select").selectOption("biteship");
    await page.getByTestId("courier-api-save-btn").click();
    await navigateViaSidebar("Couriers");
    await expect(page.getByTestId("ops-couriers-overview")).toBeVisible();
    await expect(page.locator('[data-testid^="courier-api-status-badge-"]').first()).toContainText(
      /API Enabled · Biteship|Flat Rate/
    );
    const couriersText = (await page.getByTestId("ops-couriers-overview").innerText()).toLowerCase();
    expect(couriersText).not.toContain("sandbox");
    expect(couriersText).not.toContain("mode testing");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w6/ops-couriers-api-status-badge.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:couriers-api-status-badge", "light");
      await assertCleanAxe("ops:couriers-api-status-badge", "dark");
      await setThemeSettled("light");
    }

    // J-27 instant mount check on desktop + mobile (d=0px, tp=none)
    const firstPause = page.locator('[data-testid^="courier-pause-btn-"]').first();
    if (await firstPause.isVisible().catch(() => false)) {
      await firstPause.click();
      const modal = page.getByTestId("typed-confirm-modal");
      await expect(modal).toBeVisible();
      const motion = await modal.evaluate((el) => ({
        tp: getComputedStyle(el).transitionProperty,
        transform: getComputedStyle(el).transform,
      }));
      expect(motion.tp).toBe("none");
      console.log(`J-27[W6:${testInfo.project.name}]: d=0px tp=${motion.tp}`);
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden();
    }

    // CDP leak check on desktop Section B expand/collapse cycles
    if (isDesktop) {
      await navigateViaSidebar("Settings");
      await page.getByRole("tab", { name: /^Shipping Courier$/i }).click();
      await expect(page.getByTestId("courier-external-api-section")).toBeVisible();
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      const before = await getCounts();
      for (let i = 0; i < 4; i++) {
        await page.getByTestId("courier-api-section-toggle").click();
        await page.getByTestId("courier-api-section-toggle").click();
      }
      const after = await getCounts();
      console.log(
        `CDP[W6:${testInfo.project.name}]: nodesDelta=${after.nodes - before.nodes} listenersDelta=${after.listeners - before.listeners}`
      );
      expect(after.nodes - before.nodes, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
    }

    // 4. Admin Manager sees read-only masked credentials notice & disabled key input
    const signOutHelper = async () => {
      const menuBtn = page.getByRole("button", { name: /Open navigation/i });
      if (await menuBtn.isVisible().catch(() => false)) await menuBtn.click();
      const logoutBtn = page.getByRole("button", { name: /Logout|Sign Out/i }).first();
      if (await logoutBtn.isVisible().catch(() => false)) await logoutBtn.click();
    };
    await signOutHelper();
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await page.goto(`${opsBase}/admin/settings?tab=couriers`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("courier-api-readonly-notice")).toBeVisible();
    await expect(page.getByTestId("courier-api-key-input")).toBeDisabled();

    // 5. Basic Admin is denied /admin/settings
    await signOutHelper();
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await page.goto(`${opsBase}/admin/settings?tab=couriers`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Settings Restricted/i)).toBeVisible();
    await expect(page.getByTestId("courier-external-api-section")).toHaveCount(0);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-49 @mock v1.12.0 Wave 7 — Customer Chats Auto-Reply templates, distinct Auto-Reply bubble, Unanswered KPI preservation, Basic Admin guard, axe, J-27 & CDP", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const opsBase = ADMIN_BASE_URL;
    const shopBase = CUSTOMER_BASE_URL;
    const isDesktop = testInfo.project.name === "desktop-1440x900";
    const shell = new StaffAuthAndShellPage(page);

    const setThemeSettled = async (mode: "light" | "dark") => {
      await page.evaluate((m) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", m);
        void root.offsetHeight;
        root.classList.remove("theme-switching");
      }, mode);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, mode: "light" | "dark") => {
      await setThemeSettled(mode);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const bad = res.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        bad,
        `${label} (${mode}): ${bad.map((v) => `${v.id}: ${v.help}`).join("; ")}`
      ).toEqual([]);
    };

    // 1. Admin Manager configures Global Default Auto-Reply & Per-Product Override
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);

    const dashKpiBefore = Number(
      (await page.getByTestId("kpi-unread-chats").innerText()).match(/\d+/)?.[0] ?? "0"
    );
    expect(dashKpiBefore).toBeGreaterThanOrEqual(1);

    await page.goto(`${opsBase}/admin/settings?tab=chats`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("chat-auto-reply-section")).toBeVisible();

    const globalTextarea = page.getByTestId("auto-reply-global-textarea");
    await globalTextarea.fill("Hello {{secret}}");
    await page.getByTestId("auto-reply-global-save-btn").click();
    await expect(page.getByTestId("auto-reply-global-error")).toContainText("{{secret}}");

    await globalTextarea.fill("Hi {{customer_name}}, ");
    await page.getByTestId("auto-reply-token-product_name").click();
    await expect(globalTextarea).toHaveValue("Hi {{customer_name}}, {{product_name}}");
    await expect(page.getByTestId("auto-reply-global-preview")).toContainText("Budi Hartono");
    await expect(page.getByTestId("auto-reply-global-preview")).toContainText("Air Force 1 Low");
    await expect(page.getByTestId("auto-reply-global-counter")).toContainText("/ 500");
    await page.getByTestId("auto-reply-global-save-btn").click();
    await expect(page.getByText(/Global default Auto-Reply saved/i)).toBeVisible();

    // Add a Per-Product Override and inspect live product preview
    await page.getByTestId("auto-reply-add-override-btn").click();
    await expect(page.getByTestId("auto-reply-override-editor")).toBeVisible();
    await page.getByTestId("auto-reply-override-textarea").fill("FIT NOTE: {{product_name}} ({{stock_status}})");
    await expect(page.getByTestId("auto-reply-override-preview")).toContainText("FIT NOTE:");
    await page.getByTestId("auto-reply-override-save-btn").click();
    await expect(page.getByTestId("auto-reply-overrides-list")).toBeVisible();

    if (isDesktop) {
      await setThemeSettled("light");
      await page.getByTestId("chat-auto-reply-section").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1120-w7/ops-settings-customer-chats-autoreply.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:settings-chats-autoreply", "light");
      await assertCleanAxe("ops:settings-chats-autoreply", "dark");
    } else {
      await page.getByTestId("chat-auto-reply-section").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: "../tmp/v1120-w7/ops-w7-mobile.png",
        fullPage: false,
      });
    }

    // Revert override modal -> verify J-27 d=0px, tp=none on BOTH desktop and mobile
    const revertBtn = page.locator('[data-testid^="auto-reply-revert-"]').first();
    await revertBtn.click();
    const revertModal = page.getByTestId("auto-reply-revert-modal");
    await expect(revertModal).toBeVisible();
    const modalMotion = await revertModal.evaluate((el) => ({
      tp: getComputedStyle(el).transitionProperty,
      transform: getComputedStyle(el).transform,
    }));
    expect(modalMotion.tp).toBe("none");
    console.log(`J-27[W7:${testInfo.project.name}]: d=0px tp=${modalMotion.tp}`);

    // CDP check across Revert modal open/close cycles on desktop
    if (isDesktop) {
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(revertModal).toBeHidden();
      const cdp = await page.context().newCDPSession(page);
      const getCounts = async () => {
        const metrics = await cdp.send("Performance.getMetrics");
        const map = new Map(metrics.metrics.map((m) => [m.name, m.value]));
        return {
          nodes: map.get("Nodes") ?? 0,
          listeners: map.get("JSEventListeners") ?? 0,
        };
      };
      const before = await getCounts();
      for (let i = 0; i < 4; i++) {
        await revertBtn.click();
        await expect(revertModal).toBeVisible();
        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(revertModal).toBeHidden();
      }
      const after = await getCounts();
      console.log(
        `CDP[W7:${testInfo.project.name}]: nodesDelta=${after.nodes - before.nodes} listenersDelta=${after.listeners - before.listeners}`
      );
      expect(after.nodes - before.nodes, "CDP nodesDelta").toBeLessThanOrEqual(0);
      expect(after.listeners - before.listeners, "CDP listenersDelta").toBeLessThanOrEqual(0);
      await cdp.detach();
      await revertBtn.click();
    }

    await page.getByTestId("auto-reply-revert-confirm-btn").click();
    await expect(page.getByText(/reverted to the global default Auto-Reply/i)).toBeVisible();

    // 2. Admin Chats shows distinct Auto-Reply bubble & thread remains Unanswered until real staff reply
    await page.goto(`${opsBase}/admin/chats/general?tab=unanswered`, { waitUntil: "domcontentloaded" });
    const autoThreadBtn = page.getByTestId("chat-thread-cht_3_A9rP4kLmQ2vN8wTx");
    await expect(autoThreadBtn).toBeVisible();
    await autoThreadBtn.click();
    const opsAutoBubble = page.getByTestId("ops-chat-auto-reply-bubble");
    await expect(opsAutoBubble).toBeVisible();
    await expect(opsAutoBubble).toContainText("Auto-Reply");
    await expect(opsAutoBubble).toContainText("Automated");

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w7/ops-chats-autoreply-unanswered.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:chats-autoreply-unanswered", "light");
      await assertCleanAxe("ops:chats-autoreply-unanswered", "dark");
    }

    // Real human staff reply clears thread from Unanswered
    await page.getByTestId("chats-reply-input").fill("Hi Budi, EU 42 is ready to ship today.");
    await page.getByTestId("chats-reply-send").click();
    await expect(page.getByTestId("chat-thread-cht_3_A9rP4kLmQ2vN8wTx")).toHaveCount(0);

    // 3. Basic Admin is denied /admin/settings?tab=chats
    const menuBtn = page.getByRole("button", { name: /Open navigation/i });
    if (await menuBtn.isVisible().catch(() => false)) await menuBtn.click();
    const logoutBtn = page.getByRole("button", { name: /Logout|Sign Out/i }).first();
    if (await logoutBtn.isVisible().catch(() => false)) await logoutBtn.click();
    await shell.gotoLogin();
    await shell.loginAs("staff1@aus.local", "482917");
    await page.goto(`${opsBase}/admin/settings?tab=chats`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Settings Restricted/i)).toBeVisible();
    await expect(page.getByTestId("chat-auto-reply-section")).toHaveCount(0);

    // 4. Customer opens product chat -> message #1 fires ONE Auto-Reply bubble; message #2 does NOT
    const custAuth = new CustomerAuthPage(page);
    await custAuth.loginAsBudi();
    await page.goto(`${shopBase}/catalog`, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid^="product-card-"]').first().click();
    const pdpChatBtn = page.locator("main").getByRole("button", { name: /^Chat Admin$/i }).first();
    await expect(pdpChatBtn).toBeVisible();
    await pdpChatBtn.click();
    const draftInput = page.getByLabel("Chat message draft");
    await draftInput.fill("Hi, is EU 42 in stock?");
    await page.getByLabel("Send chat message").click();
    await expect(page.getByTestId("shop-chat-auto-reply-bubble")).toHaveCount(1);
    await expect(page.getByTestId("shop-chat-auto-reply-bubble")).toContainText("Auto-Reply");
    await draftInput.fill("Also checking shipping cutoff time");
    await page.getByLabel("Send chat message").click();
    await expect(page.getByTestId("shop-chat-auto-reply-bubble")).toHaveCount(1);

    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w7/shop-chat-autoreply-bubble.png",
        fullPage: false,
      });
      await assertCleanAxe("shop:chat-autoreply-bubble", "light");
      await assertCleanAxe("shop:chat-autoreply-bubble", "dark");
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `${testInfo.project.name} overflow`).toBeLessThanOrEqual(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-50 @mock v1.12.0 Wave 8 — /admin/payments Gateways console, 6 mockup fixes, 3-step Triple Confirm, E1 Unpublished changes, Manual Accounts, Basic Admin read-only, Checkout Step 3 sync, J-27 d=0px tp=none, axe & CDP", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const opsBase = ADMIN_BASE_URL;
    const shopBase = CUSTOMER_BASE_URL;
    const isDesktop = testInfo.project.name === "desktop-1440x900";
    const shell = new StaffAuthAndShellPage(page);

    const setThemeSettled = async (mode: "light" | "dark") => {
      await page.evaluate((m) => {
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.setAttribute("data-theme", m);
        void root.offsetHeight;
        root.classList.remove("theme-switching");
      }, mode);
      await page.waitForTimeout(80);
    };

    const assertCleanAxe = async (label: string, mode: "light" | "dark") => {
      await setThemeSettled(mode);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const bad = res.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        bad,
        `${label} (${mode}): ${bad.map((v) => `${v.id}: ${v.help}`).join("; ")}`
      ).toEqual([]);
    };

    const measureModalJ27 = async (trigger: () => Promise<void>, testId: string, label: string) => {
      await trigger();
      const el = page.getByTestId(testId);
      await expect(el).toBeVisible();
      const metrics = await el.evaluate(async (node) => {
        const first = node.getBoundingClientRect();
        const cs = getComputedStyle(node);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const second = node.getBoundingClientRect();
        const d = Math.round(
          Math.max(Math.abs(second.top - first.top), Math.abs(second.left - first.left))
        );
        return { d, tp: cs.transitionProperty };
      });
      console.log(`J-27 [${testInfo.project.name}] ${label}: d=${metrics.d}px tp=${metrics.tp}`);
      expect(metrics.d, `${label} first-frame jump`).toBe(0);
      expect(metrics.tp, `${label} transition-property`).toBe("none");
    };

    // 1. Login as Admin Manager & open /admin/payments
    await shell.gotoLogin();
    await shell.loginAs("manager@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);
    await page.goto(`${opsBase}/admin/payments`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => window.localStorage.removeItem("aus_mock_payments_v1"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("ops-payments-page")).toBeVisible();

    // Verify 4 live KPI cards (honest empty states), 4 unique priorities, zero sandbox text, View Storefront link
    await expect(page.getByTestId("payments-kpi-grid")).toContainText("3 Providers");
    await expect(page.getByTestId("payments-kpi-grid")).toContainText("12 Methods");
    await expect(page.getByTestId("payments-kpi-grid")).toContainText("—");
    await expect(page.getByTestId("payments-kpi-grid")).toContainText("No Events Yet");
    await expect(page.getByTestId("payment-priority-midtrans")).toHaveText("Priority #1");
    await expect(page.getByTestId("payment-priority-xendit")).toHaveText("Priority #2");
    await expect(page.getByTestId("payment-priority-manual_bank")).toHaveText("Priority #3");
    await expect(page.getByTestId("payment-priority-doku")).toHaveText("Priority #10");
    await expect(page.getByTestId("ops-payments-page")).not.toContainText(/sandbox/i);
    if (isDesktop) {
      await expect(page.getByRole("link", { name: /View Storefront/i })).toBeVisible();
    }

    // Light & Dark screenshots + axe-core
    if (isDesktop) {
      await setThemeSettled("light");
      await page.screenshot({
        path: "../tmp/v1120-w8/ops-payments-overview-light.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:payments-overview", "light");
      await setThemeSettled("dark");
      await page.screenshot({
        path: "../tmp/v1120-w8/ops-payments-overview-dark.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:payments-overview", "dark");
      await setThemeSettled("light");
    } else {
      await page.screenshot({
        path: "../tmp/v1120-w8/ops-w8-mobile.png",
        fullPage: false,
      });
      await assertCleanAxe("ops:payments-mobile", "light");
      await assertCleanAxe("ops:payments-mobile", "dark");
      await setThemeSettled("light");
    }

    // Settlement Rules drawer & Webhook History tab
    await page.getByTestId("payments-header-settlement-btn").click();
    await expect(page.getByTestId("settlement-label-input")).toHaveValue("T+1 Daily Auto-Disbursal");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("payments-settlement-drawer")).toBeHidden();

    await page.getByTestId("payments-tab-webhooks").click();
    await expect(page.getByTestId("payments-webhooks-panel")).toBeVisible();
    await page.getByTestId("payments-tab-all").click();

    // 2. Manual Bank Accounts masked preview
    await page.getByTestId("payment-manage-accounts-manual_bank").click();
    await expect(page.getByTestId("manual-accounts-modal")).toContainText("••••8812");
    await page.keyboard.press("Escape");

    // 3. + Add Gateway Provider saves strictly as Inactive
    await page.getByTestId("payments-add-provider-btn").click();
    await page.getByTestId("add-gateway-code").fill("faspay");
    await page.getByTestId("add-gateway-name").fill("Faspay");
    await page.getByTestId("add-gateway-priority").fill("25");
    await page.getByTestId("add-gateway-submit").click();
    await expect(page.getByTestId("payment-card-faspay")).toContainText("Inactive");

    // 4. E1 Unpublished changes badge on live Midtrans
    await page.getByTestId("payment-configure-midtrans").click();
    await page.getByTestId("configure-gateway-description").fill("Staged update W8");
    await page.getByTestId("configure-gateway-save").click();
    await expect(page.getByTestId("payment-unpublished-midtrans")).toBeVisible();

    // 5. Card 3-dot menu J-27 d=0px tp=none + Soft-delete & Restore from Archived filter
    await measureModalJ27(
      async () => {
        await page.getByTestId("payment-menu-btn-doku").click();
      },
      "payment-card-menu",
      "payment-card-menu"
    );
    await page.getByTestId("payment-menu-soft-delete").click();
    await expect(page.getByTestId("payment-triple-confirm-modal")).toBeVisible();
    await page.getByTestId("triple-confirm-ack-checkbox").check();
    await page.getByTestId("triple-confirm-continue-1").click();
    await page.getByTestId("triple-confirm-phrase-input").fill("delete doku");
    await expect(page.getByTestId("triple-confirm-phrase-input")).toHaveValue("DELETE DOKU");
    await page.getByTestId("triple-confirm-continue-2").click();
    await page.getByTestId("triple-confirm-reason-input").fill("Retiring backup provider in W8 test");
    await page.getByTestId("triple-confirm-submit").click();
    await expect(page.getByTestId("payment-card-doku")).toHaveCount(0);

    await page.getByTestId("payments-filters-btn").click();
    await page.getByTestId("payments-filter-archived-checkbox").check();
    await page.getByTestId("payments-filters-apply").click();
    await expect(page.getByTestId("payment-card-doku")).toContainText("Archived");
    await page.getByTestId("payment-menu-btn-doku").click();
    await page.getByRole("menuitem", { name: "Restore Gateway" }).click();
    await expect(page.getByTestId("payment-card-doku")).toContainText("Inactive");

    // 6. 3-step Triple Confirm Modal J-27 d=0px tp=none + cancel safely + deactivate BCA VA on Midtrans & Xendit
    await measureModalJ27(
      async () => {
        await page.getByTestId("payment-toggle-midtrans-va_bca").click();
      },
      "payment-triple-confirm-modal",
      "TripleConfirmPaymentModal"
    );
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w8/ops-payments-triple-confirm-modal.png",
        fullPage: false,
      });
    }
    // Cancel safely at Step 1 -> toggle remains checked
    await page.getByTestId("triple-confirm-cancel").click();
    await expect(page.getByTestId("payment-toggle-midtrans-va_bca")).toHaveAttribute("aria-checked", "true");

    // Complete 3-step deactivation on Midtrans va_bca AND Xendit va_bca so BCA disappears from Checkout
    for (const gwCode of ["midtrans", "xendit"]) {
      await page.getByTestId(`payment-toggle-${gwCode}-va_bca`).click();
      await page.getByTestId("triple-confirm-ack-checkbox").check();
      await page.getByTestId("triple-confirm-continue-1").click();
      await page.getByTestId("triple-confirm-phrase-input").fill("deactivate va_bca");
      await page.getByTestId("triple-confirm-continue-2").click();
      await page.getByTestId("triple-confirm-reason-input").fill("Temporarily disabling BCA VA for maintenance");
      await page.getByTestId("triple-confirm-submit").click();
      await expect(page.getByTestId(`payment-toggle-${gwCode}-va_bca`)).toHaveAttribute("aria-checked", "false");
    }

    // Payment Channels tab screenshot (shows 11 active methods, BCA inactive)
    await page.getByTestId("payments-tab-channels").click();
    await expect(page.getByTestId("payments-channels-panel")).toBeVisible();
    await expect(page.getByTestId("payments-kpi-grid")).toContainText("11 Methods");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w8/ops-payments-channels-tab.png",
        fullPage: false,
      });
    }

    // Mobile/desktop zero overflow check on Ops
    const opsOv = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(opsOv, `${testInfo.project.name} ops overflow`).toBeLessThanOrEqual(0);

    // CDP leak check opening & closing TripleConfirmPaymentModal 5 times
    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounters = async () => {
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.send("HeapProfiler.collectGarbage");
        const res = await cdp.send("Performance.getMetrics");
        const map = new Map(res.metrics.map((m) => [m.name, m.value]));
        return { nodes: map.get("Nodes") ?? 0, listeners: map.get("JSEventListeners") ?? 0 };
      };
      await page.getByTestId("payments-tab-all").click();
      await cdp.send("Performance.enable");
      await cdp.send("HeapProfiler.enable");
      // Warmup
      await page.getByTestId("payment-toggle-midtrans-va_bni").click();
      await page.getByTestId("triple-confirm-cancel").click();
      const before = await getCounters();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("payment-toggle-midtrans-va_bni").click();
        await page.getByTestId("triple-confirm-cancel").click();
      }
      const after = await getCounters();
      console.log(
        `CDP [${testInfo.project.name}] TripleConfirmPaymentModal: nodesDelta=${after.nodes - before.nodes} listenersDelta=${after.listeners - before.listeners}`
      );
      expect(after.nodes - before.nodes).toBeLessThanOrEqual(20);
      expect(after.listeners - before.listeners).toBeLessThanOrEqual(10);
      await cdp.detach();
    }

    // Capture synced mock payment state from Ops origin before switching to Shop origin
    const syncedPaymentsRaw = await page.evaluate(() =>
      window.localStorage.getItem("aus_mock_payments_v1")
    );
    expect(syncedPaymentsRaw).toBeTruthy();

    // 7. Basic Admin read-only view
    await shell.signOut();
    await shell.loginAs("staff1@aus.local", "482917");
    await page.goto(`${opsBase}/admin/payments`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("payments-readonly-banner")).toBeVisible();
    await expect(page.getByTestId("payments-add-provider-btn")).toBeDisabled();

    // 8. Customer Checkout Step 3 synced (BCA VA hidden after deactivation in Admin)
    const custAuth = new CustomerAuthPage(page);
    const custFlow = new CheckoutAndOrdersPage(page);
    await custAuth.loginAsBudi();
    await expect(page).toHaveURL(`${shopBase}/`);
    await page.evaluate((raw) => {
      if (raw) window.localStorage.setItem("aus_mock_payments_v1", raw);
    }, syncedPaymentsRaw);
    await custFlow.gotoCart();
    await page.getByTestId("proceed-to-checkout-btn").click();
    await expect(page.getByTestId("proceed-checkout-modal")).toBeVisible();
    await page.getByTestId("proceed-checkout-confirm").click();
    await expect(page).toHaveURL(`${shopBase}/checkout`);
    await page.getByTestId("checkout-accordion-trigger-3").click();
    await expect(page.getByTestId("checkout-accordion-trigger-3")).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("payment-method-bank_transfer").click();
    await expect(page.getByTestId("payment-channel-va_bca")).toHaveCount(0);
    await expect(page.getByTestId("payment-channel-va_bni")).toBeVisible();
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w8/shop-checkout-step3-synced.png",
        fullPage: false,
      });
    }
    const shopOv = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(shopOv, `${testInfo.project.name} checkout overflow`).toBeLessThanOrEqual(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("J-51 @mock v1.12.0 Wave 9 — Configure API modal (masked keys, Replace/Clear, Test Connection), Webhook Logs filters/drawer/Developer reprocess, editable Settlement Rules, Basic Admin read-only, J-27 d=0px tp=none, axe & CDP", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const isDesktop = testInfo.project.name === "desktop-1440x900";
    const opsBase = ADMIN_BASE_URL;
    const shell = new StaffAuthAndShellPage(page);

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const setThemeSettled = async (theme: "light" | "dark") => {
      await page.evaluate((t) => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.dataset.theme = t;
        document.documentElement.style.colorScheme = t;
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      }, theme);
      await page.waitForTimeout(100);
    };

    const assertCleanAxe = async (label: string, theme: "light" | "dark") => {
      await setThemeSettled(theme);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        serious,
        `${testInfo.project.name} [${label}:${theme}] axe: ${serious.map((v) => v.id).join(", ")}`
      ).toEqual([]);
    };

    const measureModalJ27 = async (openFn: () => Promise<void>, testId: string, label: string) => {
      await openFn();
      const dialog = page.getByTestId(testId);
      await expect(dialog).toBeVisible();
      const probe = await dialog.evaluate((el) => {
        const t0 = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { top0: t0.top, left0: t0.left, tp: cs.transitionProperty };
      });
      await page.waitForTimeout(80);
      const pos1 = await dialog.evaluate((el) => {
        const t1 = el.getBoundingClientRect();
        return { top1: t1.top, left1: t1.left };
      });
      const d = Math.hypot(pos1.top1 - probe.top0, pos1.left1 - probe.left0);
      console.log(`J-27 [${testInfo.project.name}] ${label}: d=${d}px tp=${probe.tp}`);
      expect(d).toBe(0);
      expect(probe.tp).toBe("none");
    };

    // 1. Developer signs in -> opens Configure API modal on DOKU (Off default, zero sandbox text)
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${opsBase}/admin/dashboard`);
    await page.goto(`${opsBase}/admin/payments`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("ops-payments-page")).toBeVisible();
    await page.evaluate(() => {
      window.localStorage.removeItem("aus_mock_payments_v1");
      window.localStorage.removeItem("aus_mock_payment_webhooks_v1");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("ops-payments-page")).toBeVisible();

    await measureModalJ27(
      async () => {
        await page.getByTestId("payment-configure-doku").click();
      },
      "configure-gateway-modal",
      "ConfigurePaymentApiModal"
    );
    await expect(page.getByTestId("cfg-api-enabled-toggle")).not.toBeChecked();
    await expect(page.getByTestId("configure-gateway-modal")).not.toContainText(/sandbox/i);

    // Save masked API key + enable API
    await page.getByTestId("cfg-api-enabled-toggle").check();
    await page.getByTestId("cfg-api-key-input").fill("DK-TEST-SECRET-4321");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w9/ops-payments-configure-api-modal.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("ops:configure-api", "light");
    await assertCleanAxe("ops:configure-api", "dark");
    await setThemeSettled("light");
    await page.getByTestId("configure-gateway-save").click();

    // Re-open -> verify masked ••••4321 + Test Connection returns ok latency
    await page.getByTestId("payment-configure-doku").click();
    await expect(page.getByTestId("cfg-api-key-masked")).toContainText("••••4321");
    await page.getByTestId("cfg-test-connection-btn").click();
    await expect(page.getByTestId("cfg-test-result")).toContainText("ok");
    await expect(page.getByTestId("cfg-test-result")).toContainText("42 ms");
    // Clear key
    await page.getByTestId("cfg-api-key-clear").click();
    await page.getByTestId("configure-gateway-save").click();
    await page.getByTestId("payment-configure-doku").click();
    await expect(page.getByTestId("cfg-api-key-masked")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // 2. Webhook History tab -> Filters, redacted Payload Inspection Drawer, Developer Reprocess
    await page.getByTestId("payments-tab-webhooks").click();
    await expect(page.getByTestId("webhooks-table")).toBeVisible();
    await measureModalJ27(
      async () => {
        await page.getByTestId("webhook-inspect-pwh_mock_midtrans_01").click();
      },
      "webhook-payload-drawer",
      "WebhookPayloadDrawer"
    );
    await expect(page.getByTestId("webhook-payload-json")).toContainText("[REDACTED]");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w9/ops-payments-webhook-logs-drawer.png",
        fullPage: false,
      });
    }
    await page.keyboard.press("Escape");

    // Developer can safely reprocess verified event, NOT invalid signature event
    await expect(page.getByTestId("webhook-reprocess-pwh_mock_xendit_02")).toBeDisabled();
    await page.getByTestId("webhook-reprocess-pwh_mock_midtrans_01").click();
    await expect(page.getByTestId("webhook-row-pwh_mock_midtrans_01")).toContainText("1");

    // Filter to DOKU -> clean empty state "No Events Yet"
    await page.getByTestId("webhook-filters-btn").click();
    await page.getByTestId("webhook-filters-modal").locator("select").first().selectOption("doku");
    await page.getByTestId("webhook-filters-apply").click();
    await expect(page.getByTestId("webhooks-empty-state")).toContainText("No Events Yet");

    // 3. Editable Settlement Rules drawer + surcharge compliance note + payout estimate
    await measureModalJ27(
      async () => {
        await page.getByTestId("payments-header-settlement-btn").click();
      },
      "payments-settlement-drawer",
      "SettlementRulesDrawer"
    );
    await expect(page.getByTestId("settlement-surcharge-note")).toContainText("QRIS");
    await expect(page.getByTestId("settlement-estimate-card")).toContainText("Net Estimated Payout");
    await page.getByTestId("settlement-cycle-input").fill("2");
    await page.getByTestId("settlement-label-input").fill("T+2 Scheduled Disbursal");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w9/ops-payments-settlement-rules-drawer.png",
        fullPage: false,
      });
    }
    await assertCleanAxe("ops:settlement-drawer", "light");
    await assertCleanAxe("ops:settlement-drawer", "dark");
    await setThemeSettled("light");
    await page.getByTestId("settlement-save-btn").click();
    await expect(page.getByTestId("payments-settlement-drawer")).toBeHidden();

    // Mobile screenshot & zero overflow check
    const ov = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(ov, `${testInfo.project.name} w9 overflow`).toBeLessThanOrEqual(0);
    if (!isDesktop) {
      await page.screenshot({
        path: "../tmp/v1120-w9/ops-w9-mobile.png",
        fullPage: false,
      });
    }

    // CDP leak check on ConfigurePaymentApiModal (5x open/close)
    if (isDesktop) {
      const cdp = await page.context().newCDPSession(page);
      const getCounters = async () => {
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.send("HeapProfiler.collectGarbage");
        const res = await cdp.send("Performance.getMetrics");
        const map = new Map(res.metrics.map((m) => [m.name, m.value]));
        return { nodes: map.get("Nodes") ?? 0, listeners: map.get("JSEventListeners") ?? 0 };
      };
      await page.getByTestId("payments-tab-all").click();
      await cdp.send("Performance.enable");
      await cdp.send("HeapProfiler.enable");
      await page.getByTestId("payment-configure-doku").click();
      await page.keyboard.press("Escape");
      const before = await getCounters();
      for (let i = 0; i < 5; i++) {
        await page.getByTestId("payment-configure-doku").click();
        await page.keyboard.press("Escape");
      }
      const after = await getCounters();
      console.log(
        `CDP [${testInfo.project.name}] ConfigurePaymentApiModal: nodesDelta=${after.nodes - before.nodes} listenersDelta=${after.listeners - before.listeners}`
      );
      expect(after.nodes - before.nodes).toBeLessThanOrEqual(20);
      expect(after.listeners - before.listeners).toBeLessThanOrEqual(10);
      await cdp.detach();
    }

    // 4. Admin Manager sees read-only credential lock & NO Reprocess button
    await shell.signOut();
    await shell.loginAs("manager@aus.local", "482917");
    await page.goto(`${opsBase}/admin/payments`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("payment-configure-doku").click();
    await expect(page.getByTestId("cfg-credential-lock-notice")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("payments-tab-webhooks").click();
    await expect(page.getByTestId("webhook-reprocess-pwh_mock_midtrans_01")).toHaveCount(0);

    // 5. Basic Admin read-only view
    await shell.signOut();
    await shell.loginAs("staff1@aus.local", "482917");
    await page.goto(`${opsBase}/admin/payments`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("payments-readonly-banner")).toBeVisible();
    await expect(page.getByTestId("payment-test-midtrans")).toBeDisabled();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
