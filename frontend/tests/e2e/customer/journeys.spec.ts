import { expect, test } from "@playwright/test";
import { StorefrontPage } from "../../pages/customer/StorefrontPage";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CheckoutAndOrdersPage } from "../../pages/customer/CheckoutAndOrdersPage";
import {
  CUSTOMER_BASE_URL,
  assertZeroSensitiveStorage,
  stubExternalMapTiles,
} from "../../pages/urls";

const SLASH_DATE_PATTERN = /\b\d{1,2}\/\d{1,2}\/\d{4}\b/;
const DD_MON_YYYY_PATTERN = /\b\d{2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s\d{4}\b/;

test.describe("Customer Web Journeys (J-01 to J-06)", () => {
  test("J-01 @mock browse, quick search, URL-synced filters, valid PDP vs +1 tampered 404, and Help FAQ", async ({
    page,
  }) => {
    const storefront = new StorefrontPage(page);

    await storefront.gotoHome();
    await expect(
      page.getByRole("heading", { name: /Step up your everyday/i })
    ).toBeVisible();

    // Verify sticky header, pruned controls (no K badge, no Shop the Drop), and zero debug UI State bar
    const header = page.getByTestId("sticky-navbar");
    await expect(header).toHaveCSS("position", "sticky");
    await expect(header.getByText("⌘K")).toHaveCount(0);
    await expect(header.getByRole("link", { name: /Shop the Drop/i })).toHaveCount(0);
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);
    await expect(page.getByText(/Stay in the Drop/i)).toHaveCount(0);
    await expect(page.getByText(/Support: 09:00/i)).toHaveCount(0);

    // Verify automated promo carousel sits above FLASH SALE & controls work
    const carousel = page.getByTestId("promo-carousel");
    const flashBand = page.getByTestId("flash-sale-band");
    const carouselBox = await carousel.boundingBox();
    const flashBox = await flashBand.boundingBox();
    expect(carouselBox).toBeTruthy();
    expect(flashBox).toBeTruthy();
    expect(flashBox!.y).toBeGreaterThanOrEqual(carouselBox!.y + carouselBox!.height - 4);
    await expect(flashBand.getByRole("heading", { name: /Flash Sale/i })).toContainText("⚡");
    await carousel.getByTestId("carousel-dot-1").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Fresh Silhouettes Weekly/i);
    await carousel.getByTestId("carousel-next").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Built For Every Mile/i);
    await carousel.getByTestId("carousel-prev").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Fresh Silhouettes Weekly/i);

    // Verify category fanned accordion expansion
    const womenStrip = page.getByTestId("category-strip-women");
    await womenStrip.hover();
    await expect(womenStrip).toHaveAttribute("data-active", "true");

    // Verify white product-card image well polarity & tinted caption footer
    const firstWell = page.getByTestId("product-card-image-well").first();
    await expect(firstWell).toHaveCSS("background-color", "rgb(255, 255, 255)");

    // Verify Customer Experience heading & zero public customer cities/regions
    const reviewDeck = page.getByTestId("fanned-reviews-section");
    await expect(reviewDeck).toBeVisible();
    await expect(reviewDeck.getByRole("heading", { name: "Customer Experience" })).toBeVisible();
    const reviewText = await reviewDeck.innerText();
    expect(reviewText).not.toMatch(/Jakarta Selatan|Bandung|Surabaya|Yogyakarta|Medan/);
    const desktopFanCard = reviewDeck.locator(".review-fan-card").first();
    if (await desktopFanCard.isVisible()) {
      await desktopFanCard.hover();
      await expect(desktopFanCard).toHaveAttribute("data-active", "true");
    }

    // Verify crimson trust strip & centered copyright (no Bank Transfer / JNE pill row)
    await expect(page.getByTestId("footer-trust-strip")).toContainText(/7-DAY EASY EXCHANGE/i);
    await expect(page.locator("footer")).toContainText("© 2026 Alpha Universal Sneakers");
    await expect(page.locator("footer span", { hasText: /^JNE$/ })).toHaveCount(0);
    await expect(page.locator("footer span", { hasText: /^Bank Transfer$/ })).toHaveCount(0);

    // Verify Back-to-Top fades in after scrolling
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(page.getByTestId("back-to-top-button")).toHaveCSS("opacity", "1");
    await page.evaluate(() => window.scrollTo(0, 0));

    // Verify zero "sandbox" text on Home/Footer
    const homeMainText = await page.locator("main").innerText();
    const footerText = await page.locator("footer").innerText();
    expect(homeMainText.toLowerCase()).not.toContain("sandbox");
    expect(footerText.toLowerCase()).not.toContain("sandbox");

    // Verify zero broken images across homepage
    const brokenImgs = await page.evaluate(() =>
      Array.from(document.querySelectorAll("img"))
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.src)
    );
    expect(brokenImgs).toEqual([]);

    // Verify dedicated /support FAQ accordion toggle
    await page.goto(`${CUSTOMER_BASE_URL}/support`);
    await expect(page.getByRole("heading", { name: /Support & FAQ/i })).toBeVisible();
    const secondSummary = page.locator("details summary").nth(1);
    await secondSummary.click();
    await expect(page.locator("details").nth(1)).toHaveAttribute("open", "");
    await page.goto(`${CUSTOMER_BASE_URL}/`);

    await storefront.openQuickSearch("vans");
    await expect(page.getByText("Brand: Vans")).toBeVisible();

    await storefront.gotoCatalog();
    // Wave 2: 8 activity categories + Price Range Slider + "View Product" in list mode
    const categoryPills = page.getByTestId("activity-category-pills");
    await expect(categoryPills).toBeVisible();
    await expect(categoryPills.getByRole("button", { name: "Hiking & Trail" })).toBeVisible();
    await expect(categoryPills.getByRole("button", { name: "Boots" })).toBeVisible();
    await expect(categoryPills.getByRole("button", { name: "Slip-On, Clogs & Sandals" })).toBeVisible();
    const listViewBtn = page.getByRole("button", { name: "List view" });
    if (await listViewBtn.isVisible()) {
      await listViewBtn.click();
      await expect(page.getByRole("link", { name: "View Product" }).first()).toBeVisible();
      await page.getByRole("button", { name: "Grid view" }).click();
    }
    const minSlider = page.getByTestId("price-slider-min");
    if (await minSlider.isVisible()) {
      await minSlider.fill("1000000");
      await expect(page).toHaveURL(/priceMin=1000000/);
      await page.getByRole("button", { name: /Reset Filters/i }).click();
    }
    await storefront.filterCatalog({
      origin: "local",
      gender: "unisex",
      sizeEu: "42",
    });
    await expect(page).toHaveURL(/origin=local/);
    await expect(page).toHaveURL(/gender=unisex/);
    await expect(page).toHaveURL(/sizeEu=42/);

    // Filters persist across reload
    await page.reload();
    await expect(page.getByLabel("Filter by origin")).toHaveValue("local");
    await expect(page.getByLabel("Filter by gender")).toHaveValue("unisex");
    await expect(page.getByLabel("Filter by EU size")).toHaveValue("42");

    // Navigate to valid two-layer PDP via card link
    const firstCardLink = page.locator("article a").first();
    await firstCardLink.click();
    await expect(page).toHaveURL(/\/(local|imported)\/.+-\d+-\d+$/);
    await expect(page.getByText("Select Size (EU)")).toBeVisible();
    const validPdpUrl = new URL(page.url());
    const bodyText = await page.locator("main").innerText();
    expect(bodyText).toMatch(DD_MON_YYYY_PATTERN);
    expect(bodyText).not.toMatch(SLASH_DATE_PATTERN);

    // Verify PDP clean thumbnails (no visible angle caption text), WAI-ARIA tabs & Chat Admin CTA
    await expect(page.getByTestId("pdp-thumbnails")).not.toContainText(/Side View|Rear Angle|Top View/);
    await expect(page.getByRole("main").getByRole("button", { name: "Chat Admin" })).toBeVisible();
    await page.getByRole("tab", { name: "Product Details" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Specifications" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Share" })).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("pdp-copy-link").click();
    await expect(page.getByText("Link copied")).toBeVisible();

    // Verify flagship PDP Reviews breakdown, filters & 7/page pagination
    await storefront.gotoProductPath("/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849");
    await expect(page.getByRole("heading", { name: /^Reviews \(/ })).toBeVisible();
    await expect(page.getByTestId("pdp-review-card")).toHaveCount(7);
    await page.getByTestId("reviews-next-page").click();
    await expect(page.getByTestId("reviews-pagination")).toContainText("Page 2 of");
    await page.getByTestId("review-filter-photo").click();
    await expect(page.getByTestId("pdp-review-card").first()).toBeVisible();
    await page.getByTestId("review-reset-filters").click();
    await page.getByTestId("review-star-filter-1").click();
    await expect(page.getByTestId("pdp-review-card")).toHaveCount(1);
    await page.getByTestId("review-reset-filters").click();

    // Verify Add-to-Cart confirmation popup (signed in or redirect safely)
    await page.goto(`${CUSTOMER_BASE_URL}${validPdpUrl.pathname}`);
    await page.evaluate(() => window.localStorage.setItem("aus:customer:mock-session-id", "cst_act_M8pK4tYqL2xN7wRz"));
    await page.reload();
    await page.getByRole("button", { name: /^(3[5-9]|4[0-8])$/ }).first().click();
    await page.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page.getByTestId("add-to-cart-popup")).toBeVisible();
    await expect(page.getByTestId("add-to-cart-popup").getByRole("link", { name: "View Cart" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("add-to-cart-popup")).toBeHidden();
    await page.evaluate(() => window.localStorage.removeItem("aus:customer:mock-session-id"));

    // Increment trailing digit by +1 -> must render HTTP 404
    const tamperedPath = validPdpUrl.pathname.replace(/(\d)$/, (d) =>
      String((Number(d) + 1) % 10)
    );
    await storefront.gotoProductPath(tamperedPath);
    await expect(page.getByTestId("product-not-found")).toBeVisible();
    await expect(page.getByText(/HTTP 404/i)).toBeVisible();

    // Help & Support FAQ search & category filter
    await storefront.gotoHelp();
    await storefront.filterHelp("exchange", "returns_exchanges");
    await expect(page).toHaveURL(/category=returns_exchanges/);
    await expect(page.getByText(/7-day/i).first()).toBeVisible();
  });

  test("J-02 @mock v1.2.0 Wave 3 split-screen auth, 3-step email OTP register, 2-step Password-PIN login, 423 lockout & dormant OTP", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);

    // Register split-screen image, no SMS/WhatsApp, no Argon2id/sandbox copy, accessible progress steps
    await auth.gotoRegister();
    await expect(page.locator('img[src="/media/auth/register-hero.webp"]')).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Registration progress" })).toBeVisible();
    await expect(page.getByText(/WhatsApp|SMS|OTP Delivery Channel|Argon2id|sandbox mode/i)).toHaveCount(0);
    await expect(page.getByText("Example: name@example.com")).toBeVisible();

    // Google-only button renders honestly without faking login
    await expect(page.getByTestId("google-oauth-button")).toBeVisible();
    await page.getByTestId("google-oauth-button").click();
    await expect(page.getByTestId("google-oauth-unavailable")).toBeVisible();

    // Step 1: Email -> Step 2: 6-digit email OTP -> Step 3: Name + Password + Confirm + Terms/Privacy links
    await auth.registerStep1Email("dina@aus.local");
    await expect(page.getByLabel("6-Digit Email Verification Code")).toBeVisible();
    await auth.registerStep2Otp("482917");
    await expect(page.getByLabel("Full Name")).toBeVisible();
    await expect(page.getByRole("link", { name: "Terms & Conditions" })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");

    // Eye toggle aria-pressed works
    const showPwBtn = page.getByRole("button", { name: "Show password" });
    await showPwBtn.click();
    await expect(page.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");

    // Unchecked Terms blocks completion
    await auth.registerStep3Details({
      fullName: "Dina Wijaya",
      password: "StrongPassword1",
      confirmPassword: "StrongPassword1",
      acceptTerms: false,
    });
    await expect(page.getByRole("alert")).toContainText(/Terms/i);

    // Checked Terms succeeds -> redirects to /login?registered=1
    await auth.registerStep3Details({
      fullName: "Dina Wijaya",
      password: "StrongPassword1",
      confirmPassword: "StrongPassword1",
      acceptTerms: true,
    });
    await expect(page).toHaveURL(/\/login\?registered=1/);

    // Login split-screen assertions (#28, #32, #33, #34, #41)
    await expect(page.locator('img[src="/media/auth/login-hero.webp"]')).toBeVisible();
    await expect(page.getByText("Don't have an account?")).toBeVisible();
    await expect(page.getByText(/New shopper|Passkey|Argon2id|sandbox mode|verified reviews/i)).toHaveCount(0);
    await expect(auth.loginPinInput).toHaveCount(0); // Step 1 has ZERO PIN input

    // 2-step Password -> PIN with 5 consecutive failed attempts triggering HTTP 423 lockout
    await auth.submitPasswordStep("budi@aus.local", "CustLocal!Pass2026");
    await expect(auth.loginPinInput).toBeVisible();
    for (let i = 0; i < 5; i++) {
      await auth.submitPinStep("999999");
    }
    await expect(page.getByText(/Locked \(HTTP 423\)/i)).toBeVisible();
    await expect(auth.loginPinInput).toBeDisabled();
    await expect(
      page.getByRole("link", { name: /Recover locked PIN via Email OTP/i })
    ).toBeVisible();

    // Fresh load for 30-day dormant persona (sari@aus.local)
    await auth.gotoLogin();
    await auth.submitPasswordStep("sari@aus.local", "CustLocal!Pass2026");
    await auth.submitPinStep("482917");
    await expect(page).toHaveURL(/\/verify-otp\?reason=dormant30d/);
    await expect(
      page.getByRole("heading", { name: /30-Day Security Verification/i })
    ).toBeVisible();
    await auth.submitOtp("482917");
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);
    await assertZeroSensitiveStorage(page);

    // Terms & Privacy routes never 404
    await page.goto(`${CUSTOMER_BASE_URL}/terms`);
    await expect(page.getByRole("heading", { name: /Terms & Conditions/i })).toBeVisible();
    await page.goto(`${CUSTOMER_BASE_URL}/privacy`);
    await expect(page.getByRole("heading", { name: /Privacy Policy/i })).toBeVisible();
  });

  test("J-03 @mock theme persistence, notifications bell, device revoke, and privacy export/deletion guard", async ({
    page,
  }) => {
    const storefront = new StorefrontPage(page);
    const auth = new CustomerAuthPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    // Light -> Warm Obsidian Dark toggle persists across reload
    await storefront.toggleTheme();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Notification bell (desktop)
    const bellBtn = page.getByRole("button", { name: /Notifications \(/i });
    if (await bellBtn.isVisible()) {
      await bellBtn.click();
      const markAll = page.getByRole("button", { name: "Mark all read" });
      if (await markAll.isVisible()) {
        await markAll.click();
      }
      await bellBtn.click();
    }

    // Device revocation
    await auth.gotoSettings("security");
    await expect(page.getByText("Safari on iPhone")).toBeVisible();
    await auth.revokeOtherDevice();
    await expect(page.getByText("Safari on iPhone")).toHaveCount(0);

    // Privacy export cooldown & HTTP 409 active-order deletion guard
    await auth.gotoSettings("privacy");
    await auth.triggerDataExport("json");
    await expect(page.getByText(/Prepared JSON export/i)).toBeVisible();
    await auth.attemptAccountDelete("DELETE-MY-ACCOUNT");
    await expect(page.getByText(/Deletion blocked \(HTTP 409\)/i).first()).toBeVisible();
  });

  test("J-04 @mock wishlist, named-staff ChatDrawer draft persistence, and Help support ticket", async ({
    page,
  }) => {
    const storefront = new StorefrontPage(page);
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    // Wishlist route renders saved items
    await page.goto(`${CUSTOMER_BASE_URL}/wishlist`);
    await expect(
      page.getByRole("heading", { name: "Wishlist" })
    ).toBeVisible();

    // Named-staff ChatDrawer persists unsent draft across reload
    await flow.openChatDrawer();
    await expect(
      page.getByText(/Active: Budi Santoso, Rina Putri/i)
    ).toBeVisible();
    await flow.typeChatDraft("Does EU 42 fit wide feet?");
    await page.reload();
    await flow.openChatDrawer();
    await expect(flow.chatDraftInput).toHaveValue("Does EU 42 fit wide feet?");
    await flow.sendChat();
    await expect(page.getByText("Does EU 42 fit wide feet?")).toBeVisible();
    await flow.closeChatDrawer();

    // Help support inquiry ticket submission
    await storefront.gotoHelp();
    await storefront.submitSupportTicket({
      orderCode: "AUS-8K4P2M",
      subject: "Need exchange advice for EU 42",
      message: "Checking if I can swap to EU 43 within seven days.",
    });
    await expect(page.getByText(/Ticket TKT-.* submitted/i)).toBeVisible();
  });

  test("J-05 @mock cart single-coupon rule, hidden chat on checkout/pay, moved Leaflet pinCoords, and Confirm Order fallback", async ({
    page,
  }) => {
    await stubExternalMapTiles(page);
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    // Cart coupon validation & single non-stackable replacement
    await flow.gotoCart();
    await flow.applyCoupon("BADCODE");
    await expect(page.getByRole("alert")).toBeVisible();
    await flow.applyCoupon("LOCAL50K");
    await expect(page.getByText(/Applied 1 coupon:/i)).toBeVisible();
    await expect(page.getByText("LOCAL50K").first()).toBeVisible();

    // Client-side navigation to checkout keeps cart state
    await page.getByRole("link", { name: "Proceed to Checkout" }).click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);
    await expect(flow.chatPill).toBeHidden();

    // Move Leaflet pinCoords off default (-6.2297, 106.8091)
    const movedCoords = await flow.moveMapPin();
    expect(movedCoords).toMatch(/^-?\d+\.\d{4},\s*-?\d+\.\d{4}$/);
    expect(movedCoords).not.toBe("-6.2297, 106.8091");

    // Accessible button fallback Confirm Order
    await flow.confirmOrderFallback();
    await expect(page).toHaveURL(/\/pay\/ord_tkn_/);
    await expect(flow.chatPill).toBeHidden();

    // Complete sandbox payment & verify moved pinCoords survived
    await flow.simulatePaymentSuccess();
    await expect(page).toHaveURL(/\/orders\/ord_tkn_/);
    await expect(page.getByText(/^paid$/i).first()).toBeVisible();
    await expect(page.getByTestId("order-shipping-coords")).toHaveText(
      movedCoords
    );
    await assertZeroSensitiveStorage(page);
  });

  test("J-06 @mock orders tabs, cancel unpaid order, verified 5-star review, and 7-day size exchange", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    await flow.gotoOrders();
    await flow.selectOrderTab("On-Going");
    await expect(page.getByText("AUS-7N2Q8X")).toBeVisible();
    await flow.selectOrderTab("cancelled");
    await expect(page.getByText("AUS-5M1K9Z")).toBeVisible();

    // Cancel pending_payment order
    await flow.selectOrderTab("On-Going");
    await flow.openOrder("AUS-7N2Q8X");
    await flow.cancelPendingOrder();
    await expect(page.getByText(/^cancelled$/i).first()).toBeVisible();

    // Delivered order -> 5-star review & 7-day size exchange
    await page.getByRole("link", { name: /Back to Orders/i }).click();
    await flow.selectOrderTab("succeed");
    await flow.openOrder("AUS-3R9W5T");
    await flow.submitVerifiedReview(
      5,
      "Crisp leather finish, comfortable cushioning, double-boxed."
    );
    await expect(page.getByText(/5-Star Review Posted/i)).toBeVisible();

    await flow.submitReturnExchange(
      "Size Exchange",
      "Unworn pair feels slightly snug; requesting EU 43."
    );
    await expect(page.getByText(/Return RET-.* Submitted/i)).toBeVisible();
  });
});
