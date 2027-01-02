import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CUSTOMER_BASE_URL } from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate((t) => {
    window.localStorage.setItem("aus-theme", t);
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.setAttribute("data-theme", t);
    root.style.colorScheme = t;
    void root.offsetHeight;
    root.classList.remove("theme-switching");
  }, theme);
}

async function assertZeroSeriousAxe(
  page: Page,
  label: string,
  theme: "light" | "dark"
): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (blocking.length > 0) {
    console.log(
      `[J-52 AXE-FAIL] ${label} (${theme}):`,
      JSON.stringify(
        blocking.map((v) => ({
          id: v.id,
          impact: v.impact,
          nodes: v.nodes.slice(0, 3).map((n) => n.target),
        }))
      )
    );
  }
  expect(blocking, `${label} (${theme}) has critical/serious axe violations`).toEqual([]);
}

async function assertZeroHorizontalOverflow(page: Page, label: string): Promise<void> {
  const delta = await page.evaluate(
    () => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
  );
  expect(delta, `${label} horizontal overflow must be 0px`).toBe(0);
}

test.describe("Customer Notification Center E2E (J-52 [FR-add-C12])", () => {
  test("J-52 @mock [FR-add-C12] guest hidden bell, auth bell + 99+ cap, dropdown tabs & read toggles, /account/notifications House Pattern 1.5 filters/chips/pagination/deep-link, 0px overflow & WCAG AA Light/Dark", async ({
    page,
  }, testInfo) => {
    const auth = new CustomerAuthPage(page);

    // 1. Guest state: Ring Bell completely hidden & /account/notifications guarded
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await expect(page.getByTestId("sticky-navbar")).toBeVisible();
    await expect(page.getByTestId("customer-notification-bell")).toHaveCount(0);

    await page.goto(`${CUSTOMER_BASE_URL}/account/notifications`);
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Fnotifications/);
    await expect(page.getByTestId("customer-notification-bell")).toHaveCount(0);

    // 2. Authenticate as Budi -> bell visible with initial unread count (6)
    await auth.submitPinLogin({
      email: "budi@aus.local",
      password: "CustLocal!Pass2026", // gitleaks:allow
      pin: "482917",
    });
    await expect(page).toHaveURL(/\/account\/notifications/);
    const bell = page.getByTestId("customer-notification-bell");
    await expect(bell).toBeVisible();
    const badge = page.getByTestId("customer-notification-badge");
    await expect(badge).toHaveText("6");

    // 3. Bell dropdown: category tabs, mark single read/unread, scoped mark-all-read, View All
    await bell.click();
    const dropdown = page.getByTestId("customer-notification-dropdown");
    await expect(dropdown).toBeVisible();
    await assertZeroHorizontalOverflow(page, `Bell dropdown (${testInfo.project.name})`);

    await dropdown.getByTestId("bell-tab-account_security").click();
    await expect(dropdown.getByTestId("bell-item-cntf_mock_04_S5xL9nPqV4")).toBeVisible();

    // Mark single item read -> unread count drops from 6 to 5 -> mark unread -> back to 6
    await dropdown.getByTestId("bell-toggle-read-cntf_mock_04_S5xL9nPqV4").click();
    await expect(badge).toHaveText("5");
    await dropdown.getByTestId("bell-toggle-read-cntf_mock_04_S5xL9nPqV4").click();
    await expect(badge).toHaveText("6");

    // Scoped mark-all-read on Account & Security tab -> drops from 6 to 5
    await dropdown.getByTestId("bell-mark-all-read").click();
    await expect(badge).toHaveText("5");

    // Switch back to All tab and navigate via View All
    await dropdown.getByTestId("bell-tab-all").click();
    await dropdown.getByTestId("bell-view-all-link").click();
    await expect(dropdown).toBeHidden();
    await expect(page).toHaveURL(/\/account\/notifications/);

    // 4. URL-synced pagination on /account/notifications (12 mock items -> 2 pages)
    await expect(page.getByTestId("notifications-page-indicator")).toHaveText("Page 1 of 2");
    await page.getByTestId("notifications-next-page").click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByTestId("notifications-page-indicator")).toHaveText("Page 2 of 2");
    await page.reload();
    await expect(page.getByTestId("notifications-page-indicator")).toHaveText("Page 2 of 2");
    await page.getByTestId("notifications-prev-page").click();
    await expect(page.getByTestId("notifications-page-indicator")).toHaveText("Page 1 of 2");

    // 5. House Pattern 1.5 Multi-Select Category Filters popover (instant portal mount + 2-col grid + active count + chips + Clear all)
    const filterTrigger = page.getByTestId("notifications-filter-trigger");
    await filterTrigger.click();
    const portal = page.getByTestId("customer-filter-portal");
    await expect(portal).toBeVisible();

    const portalMetrics = await portal.evaluate((el) => {
      const style = getComputedStyle(el);
      const box1 = el.getBoundingClientRect();
      return { tp: style.transitionProperty, x1: box1.x };
    });
    expect(portalMetrics.tp).toBe("none");
    await expect(portal.locator('[data-grid-cols="2"]')).toBeVisible();

    await portal.getByTestId("notif-cat-orders_shipping").check();
    await portal.getByTestId("notif-cat-returns_refunds").check();
    await portal.getByTestId("customer-filter-apply").click();
    await expect(portal).toBeHidden();

    await expect(page).toHaveURL(/category=orders_shipping%2Creturns_refunds/);
    await expect(page.getByTestId("notifications-filter-trigger-count")).toHaveText("2");
    await expect(page.getByTestId("filter-chip-orders_shipping")).toBeVisible();
    await expect(page.getByTestId("filter-chip-returns_refunds")).toBeVisible();

    // Every visible row belongs strictly to selected categories
    const visibleCategories = await page
      .locator('[data-testid^="notification-row-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-category")));
    expect(visibleCategories.length).toBeGreaterThan(0);
    expect(
      visibleCategories.every((c) => c === "orders_shipping" || c === "returns_refunds")
    ).toBe(true);

    // Remove one chip -> active count updates to 1
    await page.getByTestId("remove-chip-returns_refunds").click();
    await expect(page.getByTestId("notifications-filter-trigger-count")).toHaveText("1");
    await expect(page).toHaveURL(/category=orders_shipping/);

    // Clear all chips -> restores full feed
    await page.getByTestId("notifications-clear-filters").click();
    await expect(page.getByTestId("notifications-active-chips")).toHaveCount(0);
    await expect(page.getByTestId("notifications-filter-trigger-count")).toHaveCount(0);

    // 6. Toggle single notification read/unread on page
    const firstRowToggle = page.getByTestId("notification-toggle-read-cntf_mock_01_K8mP2xLqR7");
    await firstRowToggle.click();
    await expect(badge).toHaveText("4");
    await firstRowToggle.click();
    await expect(badge).toHaveText("5");

    // 7. Zero horizontal overflow + WCAG 2.1 AA axe-core in Light & Dark modes
    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(page, `/account/notifications light (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `/account/notifications (${testInfo.project.name})`, "light");

    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(page, `/account/notifications dark (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `/account/notifications (${testInfo.project.name})`, "dark");
    await setTheme(page, "light");

    // 8. Safe internal deep-link navigation (and neutralize unsafe external URL if injected)
    await page.getByTestId("notification-open-cntf_mock_02_B4nQ8yWrM3").click();
    await expect(page).toHaveURL(/\/chat$/);

    // 9. Verify 99+ unread badge cap cleanly via 105 unread notifications in mock draft storage
    await page.evaluate(() => {
      const bulk = Array.from({ length: 105 }, (_, i) => ({
        id: `cntf_bulk_${String(i).padStart(4, "0")}_AbCdEfGh`,
        category: "orders_shipping",
        title: `Bulk Order Alert ${i + 1}`,
        body: "Automated bulk unread badge cap verification item.",
        at: "2026-12-20T12:00:00.000Z",
        unread: true,
        readAt: null,
        href: i === 0 ? "https://evil.example/open-redirect" : "/account/orders",
        entityRef: null,
      }));
      window.localStorage.setItem("aus:customer:draft:notifications", JSON.stringify(bulk));
    });
    await page.goto(`${CUSTOMER_BASE_URL}/account/notifications`);
    await expect(page.getByTestId("customer-notification-badge")).toHaveText("99+");
    // First item has external URL -> View deep-link button MUST NOT render (open-redirect blocked)
    await expect(page.getByTestId("notification-open-cntf_bulk_0000_AbCdEfGh")).toHaveCount(0);
    // Second item has safe internal path -> View deep-link button renders
    await expect(page.getByTestId("notification-open-cntf_bulk_0001_AbCdEfGh")).toBeVisible();
  });
});
