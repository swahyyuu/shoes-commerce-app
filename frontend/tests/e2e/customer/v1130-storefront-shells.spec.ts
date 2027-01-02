import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CUSTOMER_BASE_URL } from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const AF1_PDP_PATH =
  "/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849";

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

test.describe("J-58 @mock v1.13.0 Wave 4c Storefront Shells (C1, C4, C5, C7)", () => {
  test("J-58 [FR-add-C5] TopBrandsStrip renders dual opposite unclickable active-coupon marquees, honors reduced motion, and auto-hides when 0 coupons are active", async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await page.waitForLoadState("networkidle");

    const strip = page.getByTestId("top-brands-strip");
    await expect(strip).toBeVisible();
    await expect(strip).toHaveAttribute("tabindex", "-1");
    await expect(strip).toHaveCSS("pointer-events", "none");

    // Strictly zero interactive elements inside the section
    expect(await strip.locator("a, button").count()).toBe(0);

    const topRibbon = page.getByTestId("coupon-marquee-top");
    const bottomRibbon = page.getByTestId("coupon-marquee-bottom");
    const brandsViewport = page.getByTestId("brand-marquee-viewport");

    await expect(topRibbon).toBeVisible();
    await expect(bottomRibbon).toBeVisible();
    await expect(topRibbon).toHaveAttribute("data-direction", "ltr");
    await expect(bottomRibbon).toHaveAttribute("data-direction", "rtl");
    await expect(topRibbon).toContainText(/ALPHA10 • 10% OFF •/i);
    await expect(bottomRibbon).toContainText(/LOCAL50K • Rp 50\.000 OFF •/i);

    // Duplicate tracks stay aria-hidden
    await expect(topRibbon.locator("ul[aria-hidden='true']")).toHaveCount(1);
    await expect(bottomRibbon.locator("ul[aria-hidden='true']")).toHaveCount(1);

    // Never leak internal coupon identifiers or usage counters
    const stripText = await strip.innerText();
    expect(stripText).not.toMatch(/cpn_|globalUsedCount|globalUsageLimit/i);

    // Vertical ordering: top coupon ribbon -> Top Brands -> bottom coupon ribbon
    const topBox = await topRibbon.boundingBox();
    const brandsBox = await brandsViewport.boundingBox();
    const bottomBox = await bottomRibbon.boundingBox();
    expect(topBox!.y).toBeLessThan(brandsBox!.y);
    expect(brandsBox!.y).toBeLessThan(bottomBox!.y);

    // Opposite CSS marquee directions
    const animNames = await page.evaluate(() => ({
      top: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-top"] .coupon-marquee-track')!
      ).animationName,
      bottom: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-bottom"] .coupon-marquee-track')!
      ).animationName,
    }));
    expect(animNames.top).toBe("aus-coupon-marquee-ltr");
    expect(animNames.bottom).toBe("aus-coupon-marquee-rtl");

    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:home-c5`);
    await setTheme(page, "light");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:home-c5`, "light");
    await setTheme(page, "dark");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:home-c5`, "dark");

    // Reduced-motion disables coupon marquee animations and hides duplicate tracks
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reduced = await page.evaluate(() => ({
      topAnim: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-top"] .coupon-marquee-track')!
      ).animationName,
      bottomAnim: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-bottom"] .coupon-marquee-track')!
      ).animationName,
      topCloneDisplay: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-top"] ul[aria-hidden="true"]')!
      ).display,
    }));
    expect(reduced.topAnim).toBe("none");
    expect(reduced.bottomAnim).toBe("none");
    expect(reduced.topCloneDisplay).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // Auto-hide both ribbons when 0 active coupons exist (all seed coupons expire in 2027)
    await page.clock.setFixedTime(new Date("2028-01-01T00:00:00.000Z"));
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("top-brands-strip")).toBeVisible();
    await expect(page.getByTestId("coupon-marquee-top")).toHaveCount(0);
    await expect(page.getByTestId("coupon-marquee-bottom")).toHaveCount(0);
    await expect(page.getByTestId("brand-marquee-track")).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("J-58 [FR-add-C4] Catalog mega-menu mounts instantly on desktop with taxonomy, top brands, View All & lazy promo inset, and renders collapsible taxonomy in mobile drawer", async ({
    page,
  }, testInfo) => {
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await page.waitForLoadState("networkidle");

    const isMobile = testInfo.project.name.includes("mobile");
    if (!isMobile) {
      const trigger = page.getByTestId("navbar-catalog-trigger");
      await trigger.click();

      const megaMenu = page.getByTestId("catalog-mega-menu");
      await expect(megaMenu).toBeVisible();
      await expect(megaMenu).toHaveCSS("transition-property", "none");
      await expect(megaMenu.getByTestId("mega-menu-view-all")).toBeVisible();
      await expect(megaMenu.getByTestId("mega-menu-top-brands")).toBeVisible();
      await expect(megaMenu.getByTestId("mega-menu-view-all-brands")).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Men", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Women", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Unisex", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Kids", exact: true })).toBeVisible();
      expect(await megaMenu.locator('[data-gsap="catalog-hover-highlight"]').count()).toBeGreaterThan(8);

      const promoImg = megaMenu.getByTestId("mega-menu-promo-card").locator("img");
      await expect(promoImg).toHaveAttribute("loading", "lazy");
      await expect(promoImg).toHaveAttribute("decoding", "async");

      await assertNoHorizontalOverflow(page, `${testInfo.project.name}:mega-menu`);
      await setTheme(page, "light");
      await assertNoSeriousAxe(page, `${testInfo.project.name}:mega-menu`, "light");
      await setTheme(page, "dark");
      await assertNoSeriousAxe(page, `${testInfo.project.name}:mega-menu`, "dark");

      // Escape closes cleanly and restores focus
      await page.keyboard.press("Escape");
      await expect(megaMenu).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Outside click closes cleanly
      await trigger.click();
      await expect(megaMenu).toBeVisible();
      await page.locator("main").click({ position: { x: 20, y: 20 } });
      await expect(megaMenu).toHaveCount(0);
    } else {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
      const accordion = page.getByTestId("mobile-catalog-accordion");
      await expect(accordion).toBeVisible();
      const taxonomy = page.getByTestId("mobile-catalog-taxonomy");
      await expect(taxonomy).toBeVisible();
      await expect(taxonomy.getByRole("link", { name: /View All Sneakers/i })).toBeVisible();
      const promoImg = taxonomy.getByTestId("mobile-catalog-promo-card").locator("img");
      await expect(promoImg).toHaveAttribute("loading", "lazy");
      await expect(promoImg).toHaveAttribute("decoding", "async");

      await assertNoHorizontalOverflow(page, `${testInfo.project.name}:mobile-taxonomy`);
      await setTheme(page, "light");
      await assertNoSeriousAxe(page, `${testInfo.project.name}:mobile-taxonomy`, "light");
      await setTheme(page, "dark");
      await assertNoSeriousAxe(page, `${testInfo.project.name}:mobile-taxonomy`, "dark");

      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Mobile Navigation" })).toHaveCount(0);
    }
  });

  test("J-58 [FR-add-C1][FR-add-C7] PDP review List/Cards snap carousel with auth-guarded helpful vote and accessible wishlist add/remove toast", async ({
    page,
  }, testInfo) => {
    // 1. Unauthenticated helpful vote redirects cleanly to /login (FR-add-C1 auth guard)
    await page.goto(`${CUSTOMER_BASE_URL}${AF1_PDP_PATH}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByTestId("review-layout-list")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("pdp-reviews-list")).toHaveAttribute("data-layout", "list");
    expect(await page.locator('[data-gsap="review-bars"]').count()).toBe(5);
    expect(await page.locator('[data-gsap="review-helpful"]').count()).toBeGreaterThan(0);

    const guestHelpful = page.locator('[data-testid^="review-helpful-"]').first();
    await guestHelpful.click();
    await expect(page).toHaveURL(/\/login\?/);

    // 2. Authenticated: switch to Cards horizontal snap carousel + helpful vote + wishlist toast
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}${AF1_PDP_PATH}`);
    await page.waitForLoadState("networkidle");

    // FR-add-C1: Cards snap carousel + Prev/Next + edge fade + 0px page overflow
    await page.getByTestId("review-layout-cards").click();
    await expect(page.getByTestId("review-layout-cards")).toHaveAttribute("aria-pressed", "true");
    const list = page.getByTestId("pdp-reviews-list");
    await expect(list).toHaveAttribute("data-layout", "cards");
    const snapStyle = await list.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        snapType: s.scrollSnapType,
        maskImage: s.maskImage || s.webkitMaskImage,
      };
    });
    expect(snapStyle.snapType).toContain("x mandatory");
    expect(snapStyle.maskImage).toContain("linear-gradient");

    await expect(page.getByTestId("review-carousel-prev")).toBeVisible();
    await expect(page.getByTestId("review-carousel-next")).toBeVisible();
    await page.getByTestId("review-carousel-next").click();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name}:pdp-cards`);

    // Auth helpful vote toggles 0 -> 1
    const firstHelpful = page.locator('[data-testid^="review-helpful-"]').first();
    await expect(firstHelpful).toContainText("Helpful (0)");
    await firstHelpful.click();
    await expect(firstHelpful).toContainText("Helpful (1)");
    await expect(firstHelpful).toHaveAttribute("aria-pressed", "true");

    // FR-add-C7: Wishlist add/remove toast + data-gsap="wishlist-heart"
    const wishlistBtn = page.locator('button[data-gsap="wishlist-heart"]').first();
    await expect(wishlistBtn).toBeVisible();
    const initialPressed = (await wishlistBtn.getAttribute("aria-pressed")) === "true";

    await wishlistBtn.click();
    const toast = page.getByTestId("wishlist-toast");
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute("role", "status");
    await expect(toast).toHaveAttribute("aria-live", "polite");
    await expect(toast).toContainText(
      initialPressed ? "Removed from Wishlist" : "Added to Wishlist"
    );

    await wishlistBtn.click();
    await expect(toast).toContainText(
      initialPressed ? "Added to Wishlist" : "Removed from Wishlist"
    );

    await setTheme(page, "light");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:pdp-w4c`, "light");
    await setTheme(page, "dark");
    await assertNoSeriousAxe(page, `${testInfo.project.name}:pdp-w4c`, "dark");

    await toast.getByRole("button", { name: /Dismiss wishlist notification/i }).click();
    await expect(toast).toHaveCount(0);
  });
});
