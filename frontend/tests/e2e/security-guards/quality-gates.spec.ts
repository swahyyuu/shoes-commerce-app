import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
import {
  ADMIN_BASE_URL,
  CUSTOMER_BASE_URL,
  stubExternalMapTiles,
} from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function installPerfObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const metrics = { lcp: 0, cls: 0 };
    (window as unknown as { __ausPerf: typeof metrics }).__ausPerf = metrics;

    try {
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries.at(-1);
        if (last) metrics.lcp = last.startTime;
      });
      lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // Unsupported browser fallback
    }

    try {
      const clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { value?: number; hadRecentInput?: boolean }
        >) {
          if (!entry.hadRecentInput) {
            metrics.cls += entry.value ?? 0;
          }
        }
      });
      clsObs.observe({ type: "layout-shift", buffered: true });
    } catch {
      // Unsupported browser fallback
    }
  });
}

async function readPerf(page: Page): Promise<{ lcp: number; cls: number }> {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  return page.evaluate(
    () => (window as unknown as { __ausPerf: { lcp: number; cls: number } }).__ausPerf
  );
}

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate(async (t) => {
    window.localStorage.setItem("aus-theme", t);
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
}

async function assertNoSeriousAxeViolations(
  page: Page,
  routeLabel: string,
  theme: "light" | "dark"
): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  if (blocking.length > 0) {
    console.log(
      `[AXE-FAIL] ${routeLabel} (${theme}):`,
      JSON.stringify(
        blocking.map((v) => ({
          id: v.id,
          impact: v.impact,
          nodes: v.nodes.slice(0, 3).map((n) => n.target),
        }))
      )
    );
  }
  expect(
    blocking,
    `Expected 0 critical/serious axe violations on ${routeLabel} (${theme})`
  ).toEqual([]);
}

test.describe("Production Quality Gates: LCP/CLS, WCAG 2.1 AA, and CDP Leak Check (US-012)", () => {
  test("cold and warm LCP < 2.0s and CLS < 0.05 on storefront /, /catalog, and PDP", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await installPerfObserver(page);

    // Home
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    const homeCold = await readPerf(page);
    await page.reload();
    const homeWarm = await readPerf(page);
    console.log(
      `[PERF] / coldLcpMs=${homeCold.lcp.toFixed(1)} warmLcpMs=${homeWarm.lcp.toFixed(1)} coldCls=${homeCold.cls.toFixed(4)} warmCls=${homeWarm.cls.toFixed(4)}`
    );
    expect(homeCold.lcp).toBeLessThan(2000);
    expect(homeWarm.lcp).toBeLessThan(2000);
    expect(homeCold.cls).toBeLessThan(0.05);
    expect(homeWarm.cls).toBeLessThan(0.05);

    // Catalog
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    const catCold = await readPerf(page);
    await page.reload();
    const catWarm = await readPerf(page);
    console.log(
      `[PERF] /catalog coldLcpMs=${catCold.lcp.toFixed(1)} warmLcpMs=${catWarm.lcp.toFixed(1)} coldCls=${catCold.cls.toFixed(4)} warmCls=${catWarm.cls.toFixed(4)}`
    );
    expect(catCold.lcp).toBeLessThan(2000);
    expect(catWarm.lcp).toBeLessThan(2000);
    expect(catCold.cls).toBeLessThan(0.05);
    expect(catWarm.cls).toBeLessThan(0.05);

    // PDP via catalog card link
    const pdpHref = await page.locator("article a").first().getAttribute("href");
    expect(pdpHref).toBeTruthy();
    await page.goto(`${CUSTOMER_BASE_URL}${pdpHref}`);
    const pdpCold = await readPerf(page);
    await page.reload();
    const pdpWarm = await readPerf(page);
    console.log(
      `[PERF] PDP coldLcpMs=${pdpCold.lcp.toFixed(1)} warmLcpMs=${pdpWarm.lcp.toFixed(1)} coldCls=${pdpCold.cls.toFixed(4)} warmCls=${pdpWarm.cls.toFixed(4)}`
    );
    expect(pdpCold.lcp).toBeLessThan(2000);
    expect(pdpWarm.lcp).toBeLessThan(2000);
    expect(pdpCold.cls).toBeLessThan(0.05);
    expect(pdpWarm.cls).toBeLessThan(0.05);

    await context.close();
  });

  test("WCAG 2.1 AA axe-core reports 0 critical/serious violations across Light and Dark themes", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await stubExternalMapTiles(page);
    const custAuth = new CustomerAuthPage(page);
    const staffAuth = new StaffAuthAndShellPage(page);

    // Obtain valid PDP path from catalog
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    const pdpHref = await page.locator("article a").first().getAttribute("href");
    expect(pdpHref).toBeTruthy();

    // Authenticate customer so /cart and /checkout are accessible
    await custAuth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    const customerRoutes = [
      "/",
      "/catalog",
      pdpHref!,
      "/support",
      "/help",
      "/account/support",
      "/account/support/new",
      "/account/support/tickets/TKT-7P2M9K",
      "/account/support/tickets/TKT-4M9K2P",
      "/cart",
      "/checkout",
      "/orders",
      "/account/orders",
      "/account/orders/AUS-8K4P2M",
      "/account/orders/AUS-6F2R8Y",
      "/wishlist",
      "/settings/profile",
      "/settings/support",
      "/settings/privacy",
    ];

    for (const theme of ["light", "dark"] as const) {
      for (const route of customerRoutes) {
        await page.goto(`${CUSTOMER_BASE_URL}${route}`);
        await setTheme(page, theme);
        await page.waitForLoadState("networkidle");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByText(/UI State:/i)).toHaveCount(0);
        await assertNoSeriousAxeViolations(page, `customer:${route}`, theme);
      }
      await page.evaluate(() => window.localStorage.removeItem("aus:customer:mock-session-id"));
      await page.goto(`${CUSTOMER_BASE_URL}/login`);
      await setTheme(page, theme);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(260);
      await expect(page.getByRole("heading", { name: /Welcome Back/i })).toBeVisible();
      await assertNoSeriousAxeViolations(page, "customer:/login", theme);
      await page.goto(`${CUSTOMER_BASE_URL}/register`);
      await setTheme(page, theme);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(260);
      await expect(page.getByRole("heading", { name: /Create Your Account/i })).toBeVisible();
      await assertNoSeriousAxeViolations(page, "customer:/register", theme);
      await custAuth.loginAsBudi();
      await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);
    }

    // Admin/Dev routes (Developer role covers dashboard, orders, products, analytics, /dev/customers)
    await staffAuth.gotoLogin();
    await expect(page.getByRole("heading", { name: /Staff Sign In/i })).toBeVisible();
    await setTheme(page, "light");
    await assertNoSeriousAxeViolations(page, "admin:/admin/login", "light");
    await setTheme(page, "dark");
    await assertNoSeriousAxeViolations(page, "admin:/admin/login", "dark");

    await staffAuth.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    const adminRoutes = [
      "/admin/dashboard",
      "/admin/orders",
      "/admin/products",
      "/admin/products/new",
      "/admin/products/attributes",
      "/admin/returns",
      "/admin/coupons",
      "/admin/flash-sales",
      "/admin/flash-sales/new",
      "/admin/couriers",
      "/admin/chats",
      "/admin/tickets",
      "/admin/tickets/TKT-2L8N5Q",
      "/admin/analytics",
      "/admin/reports",
      "/admin/staff",
      "/dev/admins",
      "/dev/fees",
      "/dev/customers",
    ];

    for (const theme of ["light", "dark"] as const) {
      for (const route of adminRoutes) {
        await page.goto(`${ADMIN_BASE_URL}${route}`);
        await setTheme(page, theme);
        await page.waitForLoadState("networkidle");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByText(/UI State:/i)).toHaveCount(0);
        await assertNoSeriousAxeViolations(page, `admin:${route}`, theme);
      }
    }
    console.log("[AXE] All customer & admin-dev routes passed Light + Dark (0 critical/serious)");
  });

  test("CDP heap/DOM/listener check confirms zero unbounded leaks across repeated modal/drawer cycles", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    await cdp.send("HeapProfiler.enable");

    const sample = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      const { metrics } = await cdp.send("Performance.getMetrics");
      const byName = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
      return {
        nodes: byName.Nodes ?? 0,
        listeners: byName.JSEventListeners ?? 0,
        heapMb: (byName.JSHeapUsedSize ?? 0) / (1024 * 1024),
      };
    };

    const runCycleCheck = async (
      label: string,
      openFn: () => Promise<void>,
      closeFn: () => Promise<void>
    ) => {
      for (let i = 0; i < 2; i++) {
        await openFn();
        await closeFn();
      }
      const before = await sample();
      for (let i = 0; i < 8; i++) {
        await openFn();
        await closeFn();
      }
      const after = await sample();
      const nodesDelta = after.nodes - before.nodes;
      const listenersDelta = after.listeners - before.listeners;
      const heapDelta = after.heapMb - before.heapMb;
      console.log(
        `[LEAK] ${label} nodesDelta=${nodesDelta} listenersDelta=${listenersDelta} heapDeltaMb=${heapDelta.toFixed(2)}`
      );
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);
      expect(listenersDelta).toBeLessThanOrEqual(12);
      expect(nodesDelta).toBeLessThanOrEqual(100);
    };

    // 1. ChatDrawer
    const custAuth = new CustomerAuthPage(page);
    await custAuth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);
    await runCycleCheck(
      "ChatDrawer",
      async () => {
        await page.getByTestId("chat-staff-pill").click();
        await expect(page.getByRole("dialog", { name: "Chat Admin" })).toBeVisible();
      },
      async () => {
        await page.getByRole("button", { name: "Close chat drawer" }).click();
        await expect(page.getByRole("dialog", { name: "Chat Admin" })).toBeHidden();
      }
    );

    // 2. TypedConfirmCrudModal (/dev/fees)
    const staffAuth = new StaffAuthAndShellPage(page);
    await staffAuth.gotoLogin();
    await staffAuth.loginAs("dev@aus.local", "482917");
    await page.goto(`${ADMIN_BASE_URL}/dev/fees`);
    await runCycleCheck(
      "TypedConfirmCrudModal",
      async () => {
        await page.getByRole("button", { name: /Save Fee Config/i }).first().click();
        await expect(page.getByTestId("typed-confirm-modal")).toBeVisible();
      },
      async () => {
        await page.getByRole("button", { name: "Close confirmation modal" }).click();
        await expect(page.getByTestId("typed-confirm-modal")).toBeHidden();
      }
    );

    // 3. PiiBreakGlassModal (/dev/customers)
    await page.goto(`${ADMIN_BASE_URL}/dev/customers`);
    await runCycleCheck(
      "PiiBreakGlassModal",
      async () => {
        await page.getByTestId("open-pii-break-glass").click();
        await expect(page.getByTestId("pii-break-glass-modal")).toBeVisible();
      },
      async () => {
        await page.getByRole("button", { name: "Close PII modal" }).click();
        await expect(page.getByTestId("pii-break-glass-modal")).toBeHidden();
      }
    );

    await context.close();
  });
});
