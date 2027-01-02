import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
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
      `[J-56 AXE-FAIL] ${label} (${theme}):`,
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

async function assertInstantPortalMount(
  portal: Locator,
  label: string
): Promise<{ d: number; tp: string }> {
  await expect(portal).toBeVisible();
  const metrics = await portal.evaluate(async (el) => {
    const r0 = el.getBoundingClientRect();
    const tp = getComputedStyle(el).transitionProperty;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const r1 = el.getBoundingClientRect();
    const d = Math.round(Math.abs(r1.left - r0.left) + Math.abs(r1.top - r0.top));
    return { d, tp };
  });
  console.log(`J-27[${label}]: d=${metrics.d}px tp=${metrics.tp}`);
  expect(metrics.d, `${label} must mount with 0px shift`).toBe(0);
  expect(metrics.tp, `${label} must have transition-property: none`).toBe("none");
  return metrics;
}

function buildTwelveTestTickets() {
  const categories = [
    "size_exchange",
    "product_defect",
    "shipping_delivery",
    "sizing",
    "payments_coupons",
    "order_problem",
  ];
  const statuses: Array<"open" | "in_progress" | "resolved"> = [
    "open",
    "in_progress",
    "resolved",
  ];
  return Array.from({ length: 12 }, (_, idx) => {
    const st = statuses[idx % statuses.length]!;
    const cat = categories[idx % categories.length]!;
    const num = String(idx + 1).padStart(2, "0");
    return {
      id: `tkt_j56_fixture_${num}`,
      ticketCode: `TKT-J56${num}A`,
      category: cat,
      orderId: "ord_tkn_B4nQ8yWrM3kP6vCx",
      orderLookupCode: "AUS-3R9W5T",
      subject: `J-56 Support Fixture #${num} (${cat})`,
      message: `Fixture support inquiry body for J-56 pagination and multi-select testing #${num}.`,
      status: st === "resolved" ? "closed" : st,
      customerStatus: st,
      isFinalized: st === "resolved",
      repliesAllowed: st !== "resolved",
      handledByName: st === "open" ? null : "Rina Putri",
      ratingScore: null,
      ratedAt: null,
      attachmentCount: 0,
      messageCount: 0,
      initialAttachments: [],
      attachments: [],
      messages: [],
      linkedOrder: null,
      createdAt: new Date(Date.UTC(2026, 11, 20 - idx, 8, 0, 0)).toISOString(),
      inProgressAt: st === "open" ? null : new Date(Date.UTC(2026, 11, 20 - idx, 9, 0, 0)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 11, 20 - idx, 10, 0, 0)).toISOString(),
      resolvedAt: st === "resolved" ? new Date(Date.UTC(2026, 11, 20 - idx, 11, 0, 0)).toISOString() : null,
      closedAt: st === "resolved" ? new Date(Date.UTC(2026, 11, 20 - idx, 12, 0, 0)).toISOString() : null,
    };
  });
}

test.describe("v1.13.0 Wave 4a Filters, Badges & Pagination E2E (J-56)", () => {
  test("J-56 @mock [FR-add-E3][FR-add-C3][FR-add-C13][FR-add-C14][FR-add-C15][FR-add-C11] Catalog faceted multi-select & sort-row cleanup, Order History & Support multi-select filters, 10/page ticket pagination, Admin E3 badge parity, 0px overflow & WCAG AA Light/Dark", async ({
    page,
  }, testInfo) => {
    const project = testInfo.project.name;
    const isMobile = project.includes("mobile");

    // ------------------------------------------------------------------
    // 1. [FR-add-C13] & [FR-add-C3] & [FR-add-E3] Catalog Page
    // ------------------------------------------------------------------
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    await expect(page.getByTestId("catalog-toolbar")).toBeVisible();

    // [FR-add-C13] Zero inline search input beside "Sort: Newest"
    await expect(page.locator("main").getByLabel("Filter brand or model")).toHaveCount(0);
    await expect(page.getByTestId("catalog-toolbar").locator('input[type="search"]')).toHaveCount(0);
    await expect(page.getByTestId("catalog-sort-select")).toBeVisible();
    await assertZeroHorizontalOverflow(page, `Catalog initial (${project})`);

    // Top navbar search remains functional and drives ?q= + removable search chip
    const desktopSearch = page.getByTestId("navbar-search-trigger");
    const mobileSearch = page.getByLabel("Search sneakers mobile");
    const navSearch = (await desktopSearch.isVisible()) ? desktopSearch : mobileSearch;
    await navSearch.click();
    await navSearch.fill("Nike");
    await navSearch.press("Enter");
    await expect(page).toHaveURL(/\/catalog\?q=Nike/);
    await expect(page.getByTestId("catalog-active-chips")).toContainText('Search: "Nike"');
    await page.getByTestId("catalog-clear-filters").click();
    await expect(page).not.toHaveURL(/q=Nike/);

    // [FR-add-C3] Open House Pattern 1.5 multi-select Catalog Filters popover
    const catalogTrigger = page.getByTestId("catalog-filter-trigger");
    await expect(page.getByTestId("catalog-filter-trigger-count")).toHaveCount(0);
    await catalogTrigger.click();
    const catalogPortal = page.getByTestId("customer-filter-portal");
    await assertInstantPortalMount(catalogPortal, `CatalogFilterPopover:${project}`);
    await assertZeroHorizontalOverflow(page, `Catalog popover open (${project})`);

    // Verify 2-column mobile grid / 2-3 column desktop grid and live faceted counts
    const localCountText = await page.getByTestId("catalog-opt-origin-local-count").innerText();
    const importedCountText = await page.getByTestId("catalog-opt-origin-imported-count").innerText();
    expect(Number(localCountText)).toBeGreaterThan(0);
    expect(Number(importedCountText)).toBeGreaterThan(0);

    const colCount = await page
      .locator('[data-testid="filter-group-brand"] [data-grid-cols]')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    if (isMobile) {
      expect(colCount).toBe(2);
    } else {
      expect(colCount).toBeGreaterThanOrEqual(2);
      expect(colCount).toBeLessThanOrEqual(3);
    }

    // Multi-select Origin (Local) + Fit (Unisex) + Size (EU 42)
    await page.getByTestId("catalog-opt-origin-local").check();
    await page.getByTestId("catalog-opt-gender-unisex").check();
    await page.getByTestId("catalog-opt-size-42").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(catalogPortal).toBeHidden();

    // [FR-add-E3] Active count badge shows 3, chips sync live on single removal & Clear all
    await expect(page).toHaveURL(/origin=local/);
    await expect(page).toHaveURL(/gender=unisex/);
    await expect(page).toHaveURL(/sizeEu=42/);
    await expect(page.getByTestId("catalog-filter-trigger-count")).toHaveText("3");
    await expect(page.getByTestId("catalog-active-chips")).toBeVisible();

    await page.getByTestId("remove-chip-size-42").click();
    await expect(page.getByTestId("catalog-filter-trigger-count")).toHaveText("2");

    await page.getByTestId("catalog-clear-filters").click();
    await expect(page.getByTestId("catalog-filter-trigger-count")).toHaveCount(0);
    await expect(page.getByTestId("catalog-active-chips")).toHaveCount(0);

    // Empty-result state + Clear filters CTA
    await catalogTrigger.click();
    await page.getByTestId("catalog-opt-origin-local").check();
    await page.getByTestId("catalog-opt-brand-Nike").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("catalog-empty-state")).toBeVisible();
    await page.getByTestId("catalog-empty-clear-filters").click();
    await expect(page.getByTestId("catalog-product-grid")).toBeVisible();

    // WCAG 2.1 AA Light & Dark on Catalog
    await setTheme(page, "light");
    await assertZeroSeriousAxe(page, `Catalog (${project})`, "light");
    await setTheme(page, "dark");
    await assertZeroSeriousAxe(page, `Catalog (${project})`, "dark");
    await setTheme(page, "light");

    // ------------------------------------------------------------------
    // 2. [FR-add-C14] & [FR-add-E3] Order History & Tracking Page
    // ------------------------------------------------------------------
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    await page.goto(`${CUSTOMER_BASE_URL}/account/orders`);
    await expect(page.getByTestId("orders-history-page")).toBeVisible();
    // Legacy dropdown filters replaced by House Pattern 1.5 popover
    await expect(page.getByTestId("orders-payment-filter")).toHaveCount(0);
    await expect(page.getByTestId("orders-date-filter")).toHaveCount(0);
    await assertZeroHorizontalOverflow(page, `Orders initial (${project})`);

    const ordersTrigger = page.getByTestId("orders-filter-trigger");
    await expect(page.getByTestId("orders-filter-trigger-count")).toHaveCount(0);
    await ordersTrigger.click();
    const ordersPortal = page.getByTestId("customer-filter-portal");
    await assertInstantPortalMount(ordersPortal, `OrdersFilterPopover:${project}`);

    await page.getByTestId("orders-opt-status-delivered").check();
    await page.getByTestId("orders-opt-status-shipped").check();
    await page.getByTestId("orders-opt-payment-bank_transfer").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(ordersPortal).toBeHidden();

    // [FR-add-E3] Active count badge = 3 -> remove 1 chip -> 2 -> Clear all -> hidden
    await expect(page.getByTestId("orders-filter-trigger-count")).toHaveText("3");
    await expect(page.getByTestId("orders-active-chips")).toBeVisible();
    await page.getByTestId("remove-chip-payment-bank_transfer").click();
    await expect(page.getByTestId("orders-filter-trigger-count")).toHaveText("2");
    await page.getByTestId("orders-clear-filters").click();
    await expect(page.getByTestId("orders-filter-trigger-count")).toHaveCount(0);

    // Existing Track Order / Detail navigation preserved
    await expect(page.getByTestId("track-order-btn-AUS-8K4P2M")).toBeVisible();

    // WCAG 2.1 AA Light & Dark on Orders
    await setTheme(page, "light");
    await assertZeroSeriousAxe(page, `Orders (${project})`, "light");
    await setTheme(page, "dark");
    await assertZeroSeriousAxe(page, `Orders (${project})`, "dark");
    await setTheme(page, "light");

    // ------------------------------------------------------------------
    // 3. [FR-add-C15] & [FR-add-C11] & [FR-add-E3] Help & Support Page
    // ------------------------------------------------------------------
    const twelveTickets = buildTwelveTestTickets();
    await page.evaluate((fixtures) => {
      window.localStorage.setItem("aus:customer:mock-tickets", JSON.stringify(fixtures));
    }, twelveTickets);

    await page.goto(`${CUSTOMER_BASE_URL}/account/support`);
    await expect(page.getByTestId("support-tickets-section")).toBeVisible();
    await assertZeroHorizontalOverflow(page, `Support initial (${project})`);

    // [FR-add-C11] 10 tickets per page -> Page 1 of 2 -> Page 2 of 2
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 1 of 2");
    await expect(page.locator('[data-testid^="customer-ticket-card-"]')).toHaveCount(10);

    await page.getByTestId("support-next-page").click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 2 of 2");
    await expect(page.locator('[data-testid^="customer-ticket-card-"]')).toHaveCount(2);

    // URL clamping: > maxPage -> page 2; < 1 or invalid -> page 1
    await page.goto(`${CUSTOMER_BASE_URL}/account/support?page=999`);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 2 of 2");
    await page.goto(`${CUSTOMER_BASE_URL}/account/support?page=0`);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 1 of 2");
    await page.goto(`${CUSTOMER_BASE_URL}/account/support?page=abc`);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 1 of 2");

    // [FR-add-C15] Multi-select Category + Status filter from page 2 resets to ?page=1
    await page.goto(`${CUSTOMER_BASE_URL}/account/support?page=2`);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 2 of 2");

    const supportTrigger = page.getByTestId("support-filter-trigger");
    await expect(page.getByTestId("support-filter-trigger-count")).toHaveCount(0);
    await supportTrigger.click();
    const supportPortal = page.getByTestId("customer-filter-portal");
    await assertInstantPortalMount(supportPortal, `SupportFilterPopover:${project}`);

    await page.getByTestId("support-opt-cat-size_exchange").check();
    await page.getByTestId("support-opt-cat-product_defect").check();
    await page.getByTestId("support-opt-status-open").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(supportPortal).toBeHidden();

    // URL resets off page=2, badge = 3, chips sync live
    await expect(page).not.toHaveURL(/page=2/);
    await expect(page.getByTestId("support-filter-trigger-count")).toHaveText("3");
    await expect(page.getByTestId("support-active-chips")).toBeVisible();

    await page.getByTestId("remove-chip-status-open").click();
    await expect(page.getByTestId("support-filter-trigger-count")).toHaveText("2");

    await page.getByTestId("support-clear-filters").click();
    await expect(page.getByTestId("support-filter-trigger-count")).toHaveCount(0);
    await expect(page.getByTestId("support-page-indicator")).toHaveText("Page 1 of 2");

    // Empty-filter state + Clear filters action
    await supportTrigger.click();
    await page.getByTestId("support-opt-cat-other").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("support-tickets-empty")).toBeVisible();
    await page.getByTestId("support-empty-clear-filters").click();
    await expect(page.locator('[data-testid^="customer-ticket-card-"]')).toHaveCount(10);

    // WCAG 2.1 AA Light & Dark on Support
    await setTheme(page, "light");
    await assertZeroSeriousAxe(page, `Support (${project})`, "light");
    await setTheme(page, "dark");
    await assertZeroSeriousAxe(page, `Support (${project})`, "dark");
    await setTheme(page, "light");

    // ------------------------------------------------------------------
    // 4. [FR-add-E3] Admin FilterPopover numeric active-count badge parity
    // ------------------------------------------------------------------
    const staff = new StaffAuthAndShellPage(page);
    await staff.gotoLogin("/admin/tickets");
    await staff.loginAs("manager@aus.local", "491820");
    await expect(page.getByTestId("tickets-filter-kebab")).toBeVisible();
    await expect(page.getByTestId("tickets-filter-kebab-count")).toHaveCount(0);
    await page.getByTestId("tickets-filter-kebab").click();
    const adminPortal = page.getByTestId("filter-popover-portal");
    await assertInstantPortalMount(adminPortal, `AdminTicketsFilterPopover:${project}`);
    await adminPortal.locator('input[type="checkbox"]').first().check();
    await adminPortal.getByRole("button", { name: "Apply" }).click();
    await expect(adminPortal).toBeHidden();
    await expect(page.getByTestId("tickets-filter-kebab-count")).toHaveText("1");
    await assertZeroHorizontalOverflow(page, `Admin tickets filter badge (${project})`);
  });

  test("J-56 @mock [FR-add-C3][FR-add-E3] CDP DOM node & listener hygiene confirms nodesDelta<=0 and listenersDelta=0 across CustomerFilterPopover cycles", async ({
    page,
    context,
  }, testInfo) => {
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    await expect(page.getByTestId("catalog-filter-trigger")).toBeVisible();

    const trigger = page.getByTestId("catalog-filter-trigger");
    // Warm up one cycle so React/browser lazy allocations settle
    await trigger.click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await page.getByTestId("customer-filter-cancel").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();

    const cdp = await context.newCDPSession(page);
    const readCounters = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
      return { nodes, listeners: jsEventListeners };
    };

    const before = await readCounters();
    for (let i = 0; i < 4; i++) {
      await trigger.click();
      await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
      await page.getByTestId("catalog-opt-origin-local").check();
      await page.getByTestId("customer-filter-cancel").click();
      await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    }
    const after = await readCounters();

    const nodesDelta = after.nodes - before.nodes;
    const listenersDelta = after.listeners - before.listeners;
    console.log(
      `[J-56 CDP:${testInfo.project.name}] nodesDelta=${nodesDelta} listenersDelta=${listenersDelta}`
    );
    expect(nodesDelta, "CDP nodesDelta must be <= 0").toBeLessThanOrEqual(0);
    expect(listenersDelta, "CDP listenersDelta must be 0").toBe(0);
  });
});
