import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CUSTOMER_BASE_URL } from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const MOCK_PASSWORD = "CustLocal!Pass2026"; // gitleaks:allow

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
      `[J-55 AXE-FAIL] ${label} (${theme}):`,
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

test.describe("Customer Session Timeout Notice & Activity Keep-Alive E2E (J-55 [FR-add-C10])", () => {
  test("J-55 @mock [FR-add-C10] throttled heartbeat <= 1 refresh/5min, 2-min countdown modal (J-27 d=0px tp=none), Stay Signed In reset, 24h cap warning, expiry redirect + banner, open-redirect rejection, 0px overflow & WCAG AA Light/Dark", async ({
    page,
  }, testInfo) => {
    await page.clock.install();
    const auth = new CustomerAuthPage(page);

    // 1. Authenticate as Budi on protected route /orders
    await page.goto(`${CUSTOMER_BASE_URL}/orders`);
    await expect(page).toHaveURL(/\/login\?next=%2Forders/);
    await auth.submitPinLogin({
      email: "budi@aus.local",
      password: MOCK_PASSWORD,
      pin: "482917",
    });
    await expect(page).toHaveURL(/\/orders/);

    // 2. Throttled activity heartbeat (<= 1 refresh per 5 min):
    //    - At t = +6m (>= 5m throttle), one click refreshes idle TTL from 30m -> 36m.
    await page.clock.fastForward("06:00");
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await expect(page.getByTestId("session-timeout-modal")).toHaveCount(0);

    //    - At t = +8m (only 2m after last refresh, < 5m throttle), burst of click/pointerdown/keydown/scroll MUST be throttled.
    await page.clock.fastForward("02:00");
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      window.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      window.dispatchEvent(new Event("scroll"));
    });

    //    - Jump +26m to t = 34m (2m before 36m): modal MUST open immediately.
    //      If t=+6m had NOT refreshed, session would already have expired at t=30m.
    //      If t=+8m HAD refreshed again, expiresAt would be t=38m and modal would NOT be open at t=34m.
    await page.clock.fastForward("26:00");
    const modal = page.getByTestId("session-timeout-modal");
    await expect(modal).toBeVisible();

    // 3. Verify J-27 instant portal mount (d=0px, tp=none), role="alertdialog", Geist Mono tabular-nums countdown
    const modalMetrics = await modal.evaluate(async (el) => {
      const r1 = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const countdown = el.querySelector('[data-testid="session-timeout-countdown"]');
      const countdownStyle = countdown ? getComputedStyle(countdown) : null;
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      const r2 = el.getBoundingClientRect();
      return {
        role: el.getAttribute("role"),
        ariaModal: el.getAttribute("aria-modal"),
        tp: style.transitionProperty,
        d: Math.max(Math.abs(r2.left - r1.left), Math.abs(r2.top - r1.top)),
        fontVariantNumeric: countdownStyle?.fontVariantNumeric ?? "",
        fontFamily: countdownStyle?.fontFamily ?? "",
      };
    });
    console.log(
      `J-27[W3b:${testInfo.project.name}]: SessionTimeoutModal d=${modalMetrics.d}px tp=${modalMetrics.tp}`
    );
    expect(modalMetrics.role).toBe("alertdialog");
    expect(modalMetrics.ariaModal).toBe("true");
    expect(modalMetrics.tp).toBe("none");
    expect(modalMetrics.d).toBe(0);
    expect(modalMetrics.fontVariantNumeric).toContain("tabular-nums");
    expect(modalMetrics.fontFamily.toLowerCase()).toContain("geist mono");

    const countdownEl = page.getByTestId("session-timeout-countdown");
    await expect(countdownEl).toHaveText(/^0[12]:\d{2}$/);
    const beforeTick = (await countdownEl.textContent()) ?? "";
    await page.clock.fastForward("00:05");
    const afterTick = (await countdownEl.textContent()) ?? "";
    expect(afterTick).not.toBe(beforeTick);

    // 4. 0px horizontal overflow & WCAG 2.1 AA (Light + Dark) with modal open
    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(
      page,
      `SessionTimeoutModal light (${testInfo.project.name})`
    );
    await assertZeroSeriousAxe(page, `SessionTimeoutModal (${testInfo.project.name})`, "light");

    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(
      page,
      `SessionTimeoutModal dark (${testInfo.project.name})`
    );
    await assertZeroSeriousAxe(page, `SessionTimeoutModal (${testInfo.project.name})`, "dark");
    await setTheme(page, "light");

    // 5. Stay Signed In refreshes session and closes modal
    await page.getByTestId("session-timeout-stay-btn").click();
    await expect(modal).toHaveCount(0);
    await expect(page).toHaveURL(/\/orders/);

    // Verify timer actually reset (advancing 3 minutes stays authenticated without modal)
    await page.clock.fastForward("03:00");
    await expect(page).toHaveURL(/\/orders/);
    await expect(modal).toHaveCount(0);

    // 6. Idle expiry redirects once to /login?reason=session_expired&next=%2Forders + shows notice banner
    await page.clock.fastForward("25:05");
    await expect(modal).toBeVisible();
    await page.clock.fastForward("02:05");
    await expect(page).toHaveURL(/\/login\?reason=session_expired&next=%2Forders$/);

    const expiredBanner = page.getByTestId("login-session-expired-notice");
    await expect(expiredBanner).toBeVisible();
    await expect(expiredBanner).toContainText(/session expired/i);

    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(
      page,
      `Login session_expired light (${testInfo.project.name})`
    );
    await assertZeroSeriousAxe(
      page,
      `Login session_expired (${testInfo.project.name})`,
      "light"
    );
    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(
      page,
      `Login session_expired dark (${testInfo.project.name})`
    );
    await assertZeroSeriousAxe(
      page,
      `Login session_expired (${testInfo.project.name})`,
      "dark"
    );
    await setTheme(page, "light");

    // 7. Re-authenticating from session_expired login returns user to validated ?next=/orders
    await auth.submitPinLogin({
      email: "budi@aus.local",
      password: MOCK_PASSWORD,
      pin: "482917",
    });
    await expect(page).toHaveURL(/\/orders$/);

    // 8. Log Out button inside warning modal logs out cleanly without session_expired banner
    await page.clock.fastForward("28:05");
    await expect(modal).toBeVisible();
    await page.getByTestId("session-timeout-logout-btn").click();
    await expect(page).toHaveURL(/\/login(\?|$)/);
    expect(page.url()).not.toContain("reason=session_expired");
    await expect(page.getByTestId("login-session-expired-notice")).toHaveCount(0);

    // 9. Open-redirect rejection on ?next=https://evil.example -> falls back to safe "/"
    await page.goto(
      `${CUSTOMER_BASE_URL}/login?reason=session_expired&next=${encodeURIComponent("https://evil.example/phish")}`
    );
    await expect(page.getByTestId("login-session-expired-notice")).toBeVisible();
    await auth.submitPinLogin({
      email: "budi@aus.local",
      password: MOCK_PASSWORD,
      pin: "482917",
    });
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    // 10. 24-hour absolute cap warning: advance via periodic refreshes to 23h58m and verify Stay Signed In warns instead of falsely closing
    for (let i = 0; i < 57; i++) {
      await page.clock.fastForward("25:00");
      await page.evaluate(() => {
        window.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    }
    // 57 * 25m = 1425m = 23h 45m -> advance 13m30s to 23h 58m 30s (90s left before hard 24h cap)
    await page.clock.fastForward("13:30");
    await expect(modal).toBeVisible();
    await page.getByTestId("session-timeout-stay-btn").click();
    await expect(page.getByTestId("session-timeout-cap-warning")).toBeVisible();
    await expect(page.getByTestId("session-timeout-cap-warning")).toContainText("24-hour");
  });

  test("J-55 @mock [FR-add-C10] CDP listener hygiene confirms listenersDelta=0 across modal open/close cycles", async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({
      viewport:
        testInfo.project.name === "mobile-390x844"
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.clock.install();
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
      };
    };

    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    const cycleModal = async () => {
      await page.clock.fastForward("28:05");
      const modal = page.getByTestId("session-timeout-modal");
      await expect(modal).toBeVisible();
      await page.getByTestId("session-timeout-stay-btn").click();
      await expect(modal).toHaveCount(0);
    };

    // Warmup cycles
    for (let i = 0; i < 2; i++) {
      await cycleModal();
    }
    const before = await sample();

    // Measured cycles
    for (let i = 0; i < 6; i++) {
      await cycleModal();
    }
    const after = await sample();
    const nodesDelta = after.nodes - before.nodes;
    const listenersDelta = after.listeners - before.listeners;
    console.log(
      `[J-55 CDP:${testInfo.project.name}] nodesDelta=${nodesDelta} listenersDelta=${listenersDelta}`
    );

    expect(listenersDelta).toBe(0);
    expect(nodesDelta).toBeLessThanOrEqual(40);
    await context.close();
  });
});
