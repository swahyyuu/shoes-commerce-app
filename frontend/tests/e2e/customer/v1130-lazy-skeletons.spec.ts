import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { StaffAuthAndShellPage } from "../../pages/admin-dev/StaffAuthAndShellPage";
import { ADMIN_BASE_URL, CUSTOMER_BASE_URL } from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate(async (t) => {
    window.localStorage.setItem("aus-theme", t);
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.setAttribute("data-theme", t);
    root.style.colorScheme = t;
    void root.offsetHeight;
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

async function assertNoSeriousAxe(page: Page, label: string, theme: "light" | "dark") {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    blocking,
    `Expected 0 critical/serious axe violations on ${label} (${theme}): ${JSON.stringify(
      blocking.map((v) => ({ id: v.id, impact: v.impact }))
    )}`
  ).toEqual([]);
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(0);
}

test.describe("J-57 [FR-add-E1][FR-add-E6] Lazy Route Loading & Dimension-Matched Skeletons", () => {
  test("J-57 [FR-add-E1][FR-add-E6] lazy route chunk fetch, visible skeleton handoff with reserved height, reduced-motion pulse, and eager hero vs lazy below-the-fold images", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const chunkRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/assets/")) chunkRequests.push(req.url());
    });

    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await page.waitForLoadState("networkidle");
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:/`);

    // Verify CatalogPage chunk was NOT fetched eagerly on Home
    expect(
      chunkRequests.some((u) => /CatalogPage-.*\.js/i.test(u)),
      "CatalogPage chunk must not load eagerly on /"
    ).toBe(false);

    // Verify eager above-the-fold hero & slide 0 vs lazy below-the-fold images on /
    const imgAudit = await page.evaluate(() => {
      const heroPrimary = document.querySelector<HTMLImageElement>(
        '[data-testid="hero-bento-grid"] img'
      );
      const slideImgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('[data-testid="promo-carousel"] img')
      );
      const productImgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('[data-testid="product-card-image-well"] img')
      );
      const flashImgs = Array.from(
        document.querySelectorAll<HTMLImageElement>('[data-testid="flash-sale-card"] img')
      );
      return {
        heroLoading: heroPrimary?.getAttribute("loading"),
        heroPriority: heroPrimary?.getAttribute("fetchpriority"),
        slide0Loading: slideImgs[0]?.getAttribute("loading"),
        slide0Decoding: slideImgs[0]?.getAttribute("decoding"),
        otherSlidesLazy: slideImgs.slice(1).every((img) => img.getAttribute("loading") === "lazy"),
        otherSlidesAsync: slideImgs
          .slice(1)
          .every((img) => img.getAttribute("decoding") === "async"),
        productCount: productImgs.length,
        productsLazyAsync: productImgs.every(
          (img) => img.getAttribute("loading") === "lazy" && img.getAttribute("decoding") === "async"
        ),
        flashCount: flashImgs.length,
        flashLazyAsync: flashImgs.every(
          (img) => img.getAttribute("loading") === "lazy" && img.getAttribute("decoding") === "async"
        ),
      };
    });
    expect(imgAudit.heroLoading).toBe("eager");
    expect(imgAudit.heroPriority).toBe("high");
    expect(imgAudit.slide0Loading).toBe("eager");
    expect(imgAudit.slide0Decoding).toBe("async");
    expect(imgAudit.otherSlidesLazy).toBe(true);
    expect(imgAudit.otherSlidesAsync).toBe(true);
    expect(imgAudit.productCount).toBeGreaterThan(0);
    expect(imgAudit.productsLazyAsync).toBe(true);
    expect(imgAudit.flashCount).toBeGreaterThan(0);
    expect(imgAudit.flashLazyAsync).toBe(true);

    // Delay CatalogPage chunk to observe skeleton handoff
    let catalogChunkFetched = false;
    await page.route(/\/assets\/CatalogPage-.*\.js/, async (route) => {
      catalogChunkFetched = true;
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });

    // Trigger client-side navigation to /catalog via the hero View Catalog link
    await page.getByRole("link", { name: "View Catalog" }).first().click();

    const skeleton = page.getByTestId("route-skeleton");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("role", "status");
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toHaveAttribute("data-skeleton-variant", "catalog");
    const box = await skeleton.boundingBox();
    expect(box?.height ?? 0, "Catalog skeleton reserved height").toBeGreaterThanOrEqual(400);

    // Wait for lazy chunk to finish and catalog to render
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
    await expect(skeleton).toHaveCount(0);
    expect(catalogChunkFetched).toBe(true);
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:/catalog`);

    // Check PDP eager hero image vs lazy gallery thumbnails
    const pdpHref = await page.locator("article a").first().getAttribute("href");
    expect(pdpHref).toBeTruthy();
    await page.goto(`${CUSTOMER_BASE_URL}${pdpHref}`);
    await page.waitForLoadState("networkidle");
    const pdpImgAudit = await page.evaluate(() => {
      const hero = document.querySelector<HTMLImageElement>("main img[fetchpriority='high']");
      const thumbs = Array.from(
        document.querySelectorAll<HTMLImageElement>('[data-testid="pdp-thumbnails"] img')
      );
      return {
        heroLoading: hero?.getAttribute("loading"),
        heroPriority: hero?.getAttribute("fetchpriority"),
        thumbCount: thumbs.length,
        thumbsLazyAsync: thumbs.every(
          (img) => img.getAttribute("loading") === "lazy" && img.getAttribute("decoding") === "async"
        ),
      };
    });
    expect(pdpImgAudit.heroLoading).toBe("eager");
    expect(pdpImgAudit.heroPriority).toBe("high");
    expect(pdpImgAudit.thumbCount).toBeGreaterThan(0);
    expect(pdpImgAudit.thumbsLazyAsync).toBe(true);

    // Reduced-motion check disables skeleton-pulse animation
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reducedAnimName = await page.evaluate(() => {
      const el = document.createElement("div");
      el.className = "skeleton-pulse";
      document.body.appendChild(el);
      const name = getComputedStyle(el).animationName;
      el.remove();
      return name;
    });
    expect(reducedAnimName).toBe("none");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("J-57 [FR-add-E1][FR-add-E6] chunk-failure fallback renders accessible alert UI with Reload recovery and passes Light/Dark axe-core", async ({
    page,
  }, testInfo) => {
    let abortOnce = true;
    await page.route(/\/assets\/SupportPage-.*\.js/, async (route) => {
      if (abortOnce) {
        abortOnce = false;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.goto(`${CUSTOMER_BASE_URL}/support`);

    const fallback = page.getByTestId("chunk-error-fallback");
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute("role", "alert");
    await expect(page.getByTestId("chunk-error-retry")).toBeVisible();
    await expect(page.getByTestId("chunk-error-reload")).toBeVisible();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:chunk-error`);

    await setTheme(page, "light");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:chunk-error`, "light");
    await setTheme(page, "dark");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:chunk-error`, "dark");

    // Clicking Reload Page recovers cleanly once network succeeds
    await page.getByTestId("chunk-error-reload").click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
    await expect(fallback).toHaveCount(0);
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:/support-recovered`);
  });

  test("J-57 [FR-add-E1][FR-add-E6] admin-dev lazy chunk displays analytics skeleton handoff with reserved height", async ({
    page,
  }, testInfo) => {
    const shell = new StaffAuthAndShellPage(page);
    await shell.gotoLogin();
    await shell.loginAs("dev@aus.local", "482917");
    await expect(page).toHaveURL(`${ADMIN_BASE_URL}/admin/dashboard`);

    let analyticsFetched = false;
    await page.route(/\/assets\/AnalyticsPage-.*\.js/, async (route) => {
      analyticsFetched = true;
      await new Promise((r) => setTimeout(r, 450));
      await route.continue();
    });

    await page.evaluate(() => {
      window.history.pushState({}, "", "/admin/analytics");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    const skeleton = page.getByTestId("route-skeleton");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("role", "status");
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toHaveAttribute("data-skeleton-variant", "analytics");
    const box = await skeleton.boundingBox();
    expect(box?.height ?? 0, "Analytics skeleton reserved height").toBeGreaterThanOrEqual(400);

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
    await expect(skeleton).toHaveCount(0);
    expect(analyticsFetched).toBe(true);
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:/admin/analytics`);
  });
});
