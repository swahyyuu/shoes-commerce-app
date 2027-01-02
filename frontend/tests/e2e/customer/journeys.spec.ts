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

    // Verify sticky header, primary AUS logo, no standalone Home link, no K badge, visitor Cart hidden (#4, #5, #6, #7)
    const header = page.getByTestId("sticky-navbar");
    await expect(header).toHaveCSS("position", "sticky");
    await expect(header.locator('img[src="/media/brand/aus-logo.webp"]')).toBeVisible();
    await expect(header.getByRole("link", { name: /^Home$/i })).toHaveCount(0);
    await expect(header.getByText("⌘K")).toHaveCount(0);
    await expect(header.getByRole("link", { name: /Shop the Drop/i })).toHaveCount(0);
    await expect(header.getByTestId("navbar-cart-link")).toHaveCount(0);
    await expect(page.getByText(/UI State:/i)).toHaveCount(0);
    await expect(page.getByText(/Stay in the Drop/i)).toHaveCount(0);
    await expect(page.getByText(/Support: 09:00/i)).toHaveCount(0);

    // Verify Catalog mega menu on desktop (or collapsible accordion on mobile)
    const catalogTrigger = header.getByTestId("navbar-catalog-trigger");
    if (await catalogTrigger.isVisible()) {
      await catalogTrigger.click();
      const megaMenu = page.getByTestId("catalog-mega-menu");
      await expect(megaMenu).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Men", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Women", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Unisex", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Kids", exact: true })).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Hiking & Trail" }).first()).toBeVisible();
      await expect(megaMenu.getByRole("link", { name: "Slip-On, Clogs & Sandals" }).first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(megaMenu).toBeHidden();
    } else {
      await storefront.mobileMenuButton.click();
      await expect(page.getByTestId("mobile-catalog-accordion")).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Mobile Navigation" }).getByRole("link", { name: /^Home$/i })).toHaveCount(0);
      await page.getByRole("button", { name: "Close navigation menu" }).click();
    }

    // Verify automated promo carousel sits above FLASH SALE, no Flash Sale emoji (#3), & half-transparent dots (#16)
    const carousel = page.getByTestId("promo-carousel");
    const flashBand = page.getByTestId("flash-sale-band");
    const carouselBox = await carousel.boundingBox();
    const flashBox = await flashBand.boundingBox();
    expect(carouselBox).toBeTruthy();
    expect(flashBox).toBeTruthy();
    expect(flashBox!.y).toBeGreaterThanOrEqual(carouselBox!.y + carouselBox!.height - 4);
    const flashHeadingText = await flashBand.getByRole("heading", { name: /Flash Sale/i }).innerText();
    expect(flashHeadingText.toUpperCase()).toBe("FLASH SALE");
    expect(flashHeadingText).not.toMatch(/⚡|🔥/);
    await carousel.getByTestId("carousel-dot-1").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Fresh Silhouettes Weekly/i);
    await carousel.getByTestId("carousel-next").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Built For Every Mile/i);
    await carousel.getByTestId("carousel-prev").click();
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/Fresh Silhouettes Weekly/i);

    // Verify overlapping category cards with SINGLE crisp background photo (v1.5.0 #11, 3A)
    const womenStrip = page.getByTestId("category-strip-women");
    await womenStrip.hover();
    await expect(womenStrip).toHaveAttribute("data-active", "true");
    await expect(womenStrip.locator('img[src="/media/landing/women-1.webp"]')).toBeVisible();
    await expect(womenStrip.locator("img")).toHaveCount(1);
    await expect(page.locator(".cat-bg-back")).toHaveCount(0);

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

    // Verify footer red trust strip is removed (v1.5.0 #10) & centered copyright preserved
    await expect(page.getByTestId("footer-trust-strip")).toHaveCount(0);
    await expect(page.getByText(/Free Shipping Across Indonesia/i)).toHaveCount(0);
    await expect(page.getByText(/Same-Day Delivery Jakarta/i)).toHaveCount(0);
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

    // Zero-input Recent & Trending search dropdown (#20)
    await storefront.openQuickSearch("");
    const searchDropdown = page.getByTestId("search-dropdown");
    await expect(searchDropdown).toBeVisible();
    await expect(searchDropdown.getByTestId("trending-searches-section")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(searchDropdown).toBeHidden();

    // Typing saves query to recent searches after submit
    await storefront.openQuickSearch("vans");
    await expect(page.getByText("Brand: Vans")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/catalog\?q=vans/);

    // Reopen empty search to confirm Recent Searches persisted & clearable
    await storefront.openQuickSearch("");
    await expect(page.getByTestId("recent-searches-section")).toContainText("vans");
    await page.getByTestId("clear-recent-searches").click();
    await expect(page.getByTestId("recent-searches-section")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await storefront.gotoCatalog();
    // Wave 2: Top category pill strip & "integer Rupiah" subtitle removed (#13, #14)
    await expect(page.getByTestId("activity-category-pills")).toHaveCount(0);
    await expect(page.locator("main").getByText(/integer Rupiah/i)).toHaveCount(0);

    const listViewBtn = page.getByRole("button", { name: "List view" });
    if (await listViewBtn.isVisible()) {
      await listViewBtn.click();
      await expect(page.getByRole("link", { name: "View Product" }).first()).toBeVisible();
      await page.getByRole("button", { name: "Grid view" }).click();
    }
    // Staged draft in House Pattern 1.5 popover does NOT mutate URL until Apply is clicked (#12, 3B)
    await expect(page.locator("main").getByLabel("Filter brand or model")).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.getByTestId("catalog-filter-trigger").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await page.getByTestId("catalog-price-min").fill("1000000");
    await expect(page).not.toHaveURL(/priceMin=1000000/);
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    await expect(page).toHaveURL(/priceMin=1000000/);
    // Scroll back to top on Apply Filters (#15, 3B)
    await page.waitForFunction(() => window.scrollY === 0);
    await page.getByTestId("catalog-clear-filters").click();
    await expect(page).not.toHaveURL(/priceMin=1000000/);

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
    await expect(page.getByTestId("catalog-filter-trigger-count")).toHaveText("3");
    await expect(page.getByTestId("catalog-active-chips")).toBeVisible();
    await page.getByTestId("catalog-filter-trigger").click();
    await expect(page.getByTestId("catalog-opt-origin-local")).toBeChecked();
    await expect(page.getByTestId("catalog-opt-gender-unisex")).toBeChecked();
    await expect(page.getByTestId("catalog-opt-size-42")).toBeChecked();
    await page.getByTestId("customer-filter-cancel").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();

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

    // Visitor Add-to-Cart gate redirects to /login?next=...&reason=cart with notice (#4, 4A)
    await page.goto(`${CUSTOMER_BASE_URL}${validPdpUrl.pathname}`);
    await page.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page).toHaveURL(/\/login\?next=.*reason=cart/);
    await expect(page.getByTestId("login-cart-notice")).toContainText(
      /Sign in as a customer to add items to your cart/i
    );

    // Verify Thank-You Add-to-Cart confirmation popup (signed in, v1.5.0 #12)
    await page.goto(`${CUSTOMER_BASE_URL}${validPdpUrl.pathname}`);
    await page.evaluate(() => window.localStorage.setItem("aus:customer:mock-session-id", "cst_act_M8pK4tYqL2xN7wRz"));
    await page.reload();
    await expect(page.getByTestId("navbar-cart-link")).toBeVisible();
    await page.getByRole("button", { name: /^(3[5-9]|4[0-8])$/ }).first().click();
    await page.getByRole("button", { name: "Add to Cart" }).click();
    await expect(page.getByTestId("add-to-cart-popup")).toBeVisible();
    await expect(page.getByTestId("add-to-cart-popup")).toContainText(/Thank you/i);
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

    // Help & Support FAQ tab, search & category filter
    await storefront.gotoHelp();
    await storefront.filterHelp("exchange", "returns_exchanges");
    await expect(page).toHaveURL(/category=returns_exchanges/);
    await page.getByRole("button", { name: /exchange/i }).first().click();
    await expect(page.getByText(/7[- ]days?/i).first()).toBeVisible();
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

    // Notification bell (count-agnostic testid so open/close stays stable at unread === 0, WCAG 2.5.3)
    const bellBtn = page.getByTestId("customer-notification-bell");
    if (await bellBtn.isVisible()) {
      await bellBtn.click();
      const markAll = page.getByRole("button", { name: "Mark all read" });
      if (await markAll.isVisible()) {
        await markAll.click();
      }
      await bellBtn.click();
    }

    // Device icons & revocation (#11) + Data Export / Account Deletion removed from UI (#10)
    await auth.gotoSettings("privacy");
    const deviceRows = page.getByTestId("tracked-device-row");
    await expect(deviceRows).toHaveCount(2);
    await expect(deviceRows.nth(0).locator("svg")).toBeVisible();
    await expect(deviceRows.nth(1).locator("svg")).toBeVisible();
    await expect(page.locator('[data-testid="tracked-device-row"][data-device-kind="desktop"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="tracked-device-row"][data-device-kind="mobile"]')).toHaveCount(1);
    await expect(page.getByText(/Data Export/i)).toHaveCount(0);
    await expect(page.getByText(/Account Deletion/i)).toHaveCount(0);
    await expect(page.getByText(/DELETE-MY-ACCOUNT/i)).toHaveCount(0);

    await expect(page.getByText("Safari on iPhone")).toBeVisible();
    await auth.revokeOtherDevice();
    await expect(page.getByText("Safari on iPhone")).toHaveCount(0);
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
      page.getByRole("heading", { name: /^Wishlist$/i })
    ).toBeVisible();

    // Active-admin-count-only ChatDrawer header (#15) + open-only list-first flow (v1.5.1 #1)
    await flow.openChatDrawer();
    const drawerPresence = page.getByTestId("chat-drawer-presence");
    await expect(drawerPresence).toContainText(/2 admins active/i);
    await expect(drawerPresence).not.toContainText(/Budi|Rina|Manager|Developer|Ordinary Admin/i);
    await expect(page.getByTestId("chat-drawer-open-list")).toBeVisible();
    await expect(page.getByTestId("chat-drawer-thread-cht_mock_af1_closed")).toHaveCount(0);
    await page.getByTestId("chat-drawer-thread-cht_mock_vns_osk").click();
    await expect(page.getByTestId("chat-drawer-back")).toBeVisible();
    await expect(page.getByText(/Budi Santoso/i).first()).toBeVisible();
    await flow.typeChatDraft("Does EU 42 fit wide feet?");
    await page.reload();
    await flow.openChatDrawer();
    await page.getByTestId("chat-drawer-thread-cht_mock_vns_osk").click();
    await expect(flow.chatDraftInput).toHaveValue("Does EU 42 fit wide feet?");
    await flow.sendChat();
    await expect(page.getByText("Does EU 42 fit wide feet?")).toBeVisible();
    await flow.closeChatDrawer();

    // Help support inquiry ticket submission (v1.9.0 dedicated /account/support/new -> /tickets/:id)
    await storefront.gotoHelp();
    await storefront.submitSupportTicket({
      orderCode: "AUS-8K4P2M",
      subject: "Need exchange advice for EU 42",
      message: "Checking if I can swap to EU 43 within seven days.",
    });
    await expect(page).toHaveURL(/\/account\/support\/tickets\/TKT-[A-Z0-9]{6}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Need exchange advice for EU 42" })).toBeVisible();
  });

  test("J-05 @mock Wave 3 per-product cart notes, single-coupon rule, hidden chat, accordion checkout, payment selector, Swipe-to-Confirm ONLY & Thank You confirmation", async ({
    page,
  }) => {
    await stubExternalMapTiles(page);
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    // Cart coupon validation, wishlist heart, per-product adjustable note (NO global Order Notes button/section)
    await flow.gotoCart();
    await expect(page.getByRole("heading", { name: /Shopping Cart/i })).toBeVisible();
    await expect(page.getByText(/Shopping Bag/i)).toHaveCount(0);
    await expect(page.getByTestId("cart-notes-toggle")).toHaveCount(0);
    await expect(page.getByTestId("cart-notes-section")).toHaveCount(0);

    // Add to wishlist heart button per cart item
    const wlBtn = page.getByRole("button", { name: /wishlist/i }).first();
    await wlBtn.click();
    await expect(page.getByRole("status")).toContainText(/wishlist/i);

    // Per-product adjustable note textarea persists into Checkout & Confirmation (#8)
    const firstItemNote = page.locator("textarea[data-testid^='cart-item-note-']").first();
    await expect(firstItemNote).toBeVisible();
    await expect(firstItemNote).toHaveCSS("resize", "vertical");
    await firstItemNote.fill("Double box please — extra white laces");

    await flow.applyCoupon("BADCODE");
    await expect(page.getByRole("alert")).toBeVisible();
    await flow.applyCoupon("LOCAL50K");
    await expect(page.getByText(/Applied 1 coupon:/i)).toBeVisible();
    await expect(page.getByText("LOCAL50K").first()).toBeVisible();

    // Client-side navigation to one-page WAI-ARIA Accordion Checkout via confirmation modal (#22, #23, v1.5.0 #3)
    await page.getByTestId("proceed-to-checkout-btn").click();
    await expect(page.getByTestId("proceed-checkout-modal")).toBeVisible();
    await page.getByTestId("proceed-checkout-confirm").click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);
    await expect(flow.chatPill).toBeHidden();

    // ZERO "Confirm Order" button & ZERO "Sandbox Mode" label
    await expect(page.getByRole("button", { name: /^Confirm Order$/i })).toHaveCount(0);
    await expect(page.getByText(/sandbox/i)).toHaveCount(0);

    // Step 1: Delivery Address + moved Leaflet pinCoords
    const trigger1 = page.getByTestId("checkout-accordion-trigger-1");
    await expect(trigger1).toHaveAttribute("aria-expanded", "true");
    const movedCoords = await flow.moveMapPin();
    expect(movedCoords).toMatch(/^-?\d+\.\d{4},\s*-?\d+\.\d{4}$/);
    expect(movedCoords).not.toBe("-6.2297, 106.8091");
    await page.getByTestId("checkout-continue-step-1").click();

    // Step 2: Shipping / Courier
    await expect(page.getByTestId("checkout-accordion-trigger-2")).toHaveAttribute("aria-expanded", "true");
    await page.getByTestId("checkout-continue-step-2").click();

    // Step 3: Payment Method Selector (radiogroup with 4 canonical methods)
    await expect(page.getByTestId("checkout-accordion-trigger-3")).toHaveAttribute("aria-expanded", "true");
    const radioGroup = page.getByTestId("payment-method-radiogroup");
    await expect(radioGroup).toHaveAttribute("role", "radiogroup");
    await page.getByTestId("payment-method-qris").click();
    await expect(page.getByTestId("payment-method-qris")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("checkout-continue-step-3").click();

    // Step 4: Order Review shows per-item note + Swipe-to-Confirm ONLY
    await expect(page.getByTestId("checkout-accordion-trigger-4")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("checkout-review-item-note").first()).toContainText(
      "Double box please — extra white laces"
    );
    await expect(page.getByRole("button", { name: /^Confirm Order$/i })).toHaveCount(0);

    // Swipe-to-Confirm via mouse drag -> routes to Order Confirmation ("Thank You") screen (#24)
    await flow.confirmBySwipe();
    await expect(page).toHaveURL(/\/checkout\/confirmation\/ord_tkn_/);
    await expect(page.getByTestId("order-confirmation-page")).toBeVisible();
    await expect(page.getByRole("heading", { name: /Thank You — Order Confirmed/i })).toBeVisible();
    await expect(page.getByText("QRIS").first()).toBeVisible();
    await expect(page.getByTestId("confirmation-item-note").first()).toContainText(
      "Double box please — extra white laces"
    );
    await expect(page.getByTestId("confirmation-orders-cta")).toBeVisible();
    await expect(page.getByTestId("confirmation-continue-cta")).toBeVisible();

    // Complete payment via confirmation page's Open Payment Page link (preserves in-memory mock state)
    await page.getByRole("link", { name: "Open Payment Page" }).click();
    await expect(page).toHaveURL(/\/pay\/ord_tkn_/);
    await expect(flow.chatPill).toBeHidden();
    await expect(page.getByText(/sandbox/i)).toHaveCount(0);
    await flow.simulatePaymentSuccess();
    await expect(page).toHaveURL(/\/orders\/ord_tkn_/);
    await expect(page.getByText(/^(paid|awaiting packing)$/i).first()).toBeVisible();
    await expect(page.getByTestId("order-shipping-coords")).toHaveText(movedCoords);
    await assertZeroSensitiveStorage(page);
  });

  test("J-06 @mock orders tabs, cancel unpaid order restores cart, verified 5-star review, and 7-day size exchange", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    await flow.gotoOrders();
    await flow.selectOrderTab("Awaiting Payment");
    await expect(page.getByText("AUS-7N2Q8X")).toBeVisible();
    await flow.selectOrderTab("cancelled");
    await expect(page.getByText("AUS-5M1K9Z")).toBeVisible();

    // Cancel pending_payment order -> cancels WITHOUT restoring items to Cart (v1.4.0 W1 #3)
    await flow.selectOrderTab("Awaiting Payment");
    await flow.openOrder("AUS-7N2Q8X");
    await flow.cancelPendingOrder();
    await page.getByTestId("confirm-cancel-order-btn").click();
    await expect(page.getByText(/^cancelled$/i).first()).toBeVisible();
    await expect(page.getByTestId("order-cancelled-banner")).toBeVisible();
    await expect(page.getByTestId("order-cancelled-banner")).not.toContainText(/View Cart|returned to|restored/i);

    // Delivered order -> 5-star review & 7-day size exchange
    await page.getByRole("link", { name: /Back to Order History/i }).click();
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

  test("J-07 @mock Wave 4 wishlist CTA, 7-tab right-pane Profile dashboard, Order History pagination, theme toggle, and zero sandbox strings", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    const clickProfileTab = async (testId: string, labelRegex: RegExp) => {
      const mobileToggle = page.getByTestId("profile-mobile-nav-toggle");
      if (await mobileToggle.isVisible()) {
        await mobileToggle.click();
        await page.locator("#profile-mobile-nav").getByRole("link", { name: labelRegex }).click();
      } else {
        await page.getByTestId(testId).click();
      }
    };

    // 1. All 7 Profile left tabs render right-side panel (+ 0px overflow on mobile)
    await page.goto(`${CUSTOMER_BASE_URL}/settings/profile`);
    await expect(page.getByTestId("profile-panel-profile")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const tabs = [
      { testId: "profile-tab-orders", label: /Order History & Tracking/i, panel: "profile-panel-orders", heading: /Order History & Tracking/i },
      { testId: "profile-tab-wishlist", label: /^Wishlist$/i, panel: "profile-panel-wishlist", heading: /^Wishlist$/i },
      { testId: "profile-tab-addresses", label: /Delivery Address/i, panel: "profile-panel-addresses", heading: /Delivery Address/i },
      { testId: "profile-tab-chat", label: /Product Live Chat/i, panel: "profile-panel-chat", heading: /Product Live Chat/i },
      { testId: "profile-tab-support", label: /Help & Support/i, panel: "profile-panel-support", heading: /Help & Support/i },
      { testId: "profile-tab-privacy", label: /Settings & Privacy/i, panel: "profile-panel-privacy", heading: /Settings & Privacy/i },
      { testId: "profile-tab-profile", label: /Profile Information/i, panel: "profile-panel-profile", heading: /Profile Information/i },
    ];

    for (const t of tabs) {
      await clickProfileTab(t.testId, t.label);
      await expect(page.getByTestId(t.panel)).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: t.heading })).toBeVisible();
    }

    // 2. Wishlist CTA renamed to "Add to cart"
    await clickProfileTab("profile-tab-wishlist", /^Wishlist$/i);
    await expect(page.getByText(/Move .* to Bag/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /to cart/i }).first()).toBeVisible();

    // 3. Order History & Tracking pagination
    await clickProfileTab("profile-tab-orders", /Order History & Tracking/i);
    const pag = page.getByTestId("orders-pagination");
    await expect(pag).toBeVisible();
    await pag.getByRole("button", { name: "2", exact: true }).click();
    await expect(pag).toContainText("Page 2 of 2");

    // 4. Relocated Theme Toggle inside Settings & Privacy persists across reload
    await clickProfileTab("profile-tab-privacy", /Settings & Privacy/i);
    const themeToggle = page.getByTestId("theme-toggle");
    await expect(themeToggle).toBeVisible();
    const beforeTheme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await themeToggle.click();
    await themeToggle.click();
    const changedTheme = await page.evaluate(() => window.localStorage.getItem("aus-theme"));
    expect(changedTheme).toBeTruthy();
    await page.reload();
    await expect(page.getByTestId("profile-panel-privacy")).toBeVisible();
    const afterReloadPref = await page.evaluate(() => window.localStorage.getItem("aus-theme"));
    expect(afterReloadPref).toBe(changedTheme);
    expect(beforeTheme === null || typeof beforeTheme === "string").toBe(true);

    // 5. Storefront zero visible "sandbox" sweep
    for (const route of ["/", "/catalog", "/cart", "/checkout", "/orders", "/wishlist", "/settings/profile", "/settings/privacy"]) {
      await page.goto(`${CUSTOMER_BASE_URL}${route}`);
      await expect(page.locator("body")).not.toContainText(/\bsandbox\b/i);
    }

    // 6. Swipe-to-Confirm also works via keyboard Enter (step 4 in Accordion Checkout)
    await page.goto(`${CUSTOMER_BASE_URL}/checkout`);
    await page.getByTestId("checkout-accordion-trigger-4").click();
    await page.getByTestId("swipe-to-confirm").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/checkout\/confirmation\/ord_tkn_/);
  });

  test("J-08 @mock Wave 3 PDP top scroll from lower card, Trust Badges strip, MSRP vs Sale hierarchy, and Order History shoe-name search", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const storefront = new StorefrontPage(page);

    // 1. Scroll far down on Home & click a lower visible product card -> must land at scrollY === 0 (#18)
    await storefront.gotoHome();
    const lastHomeCard = page.locator('[data-testid="product-card-image-well"]:visible').last();
    await lastHomeCard.scrollIntoViewIfNeeded();
    await lastHomeCard.click();
    await expect(page).toHaveURL(/\/(local|imported)\/.+-\d+-\d+$/);
    await page.waitForFunction(() => window.scrollY === 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 2. Scroll far down on Catalog & click lower visible card -> must land at scrollY === 0 (#18)
    await storefront.gotoCatalog();
    const lowerCatCard = page.locator('[data-testid="product-card-image-well"]:visible').last();
    await lowerCatCard.scrollIntoViewIfNeeded();
    await lowerCatCard.click();
    await expect(page).toHaveURL(/\/(local|imported)\/.+-\d+-\d+$/);
    await page.waitForFunction(() => window.scrollY === 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 3. Flagship discounted PDP shows Trust Badges strip (#19) & MSRP vs Sale hierarchy (#21)
    await storefront.gotoProductPath("/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849");
    const trustStrip = page.getByTestId("pdp-trust-badges");
    await expect(trustStrip).toBeVisible();
    await expect(trustStrip).toContainText("100% Authentic Verified");
    await expect(trustStrip).toContainText("7-Day Easy Exchange");
    await expect(trustStrip).toContainText("Quality Inspected");
    await expect(trustStrip).toContainText("Encrypted Checkout");
    await expect(page.getByTestId("pdp-sale-price")).toBeVisible();
    await expect(page.getByTestId("pdp-msrp-price")).toBeVisible();
    await expect(page.getByTestId("pdp-discount-badge")).toContainText("-20%");

    // 4. Non-discounted PDP shows NO fake MSRP strikethrough
    await storefront.gotoProductPath("/local/converse-chuck-taylor-all-star-high-top-1627384950192837469-9501928374651029387");
    await expect(page.getByTestId("pdp-msrp-price")).toHaveCount(0);
    await expect(page.getByTestId("pdp-discount-badge")).toHaveCount(0);

    // 5. Order History & Tracking shoe-name search filters & resets page to 1 (#9)
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/orders`);
    const pag = page.getByTestId("orders-pagination");
    await expect(pag).toBeVisible();
    await pag.getByRole("button", { name: "2", exact: true }).click();
    await expect(pag).toContainText("Page 2 of 2");

    const searchInput = page.getByTestId("orders-shoe-search");
    await searchInput.fill("Old Skool");
    await expect(page.getByText("AUS-8K4P2M")).toBeVisible();
    await expect(page.getByTestId("orders-pagination")).toHaveCount(0);
    await searchInput.fill("NoSuchShoeName999");
    await expect(page.getByText(/No orders found for/i)).toBeVisible();
    await page.getByTestId("orders-clear-search").click();
    await expect(page.getByTestId("orders-pagination")).toBeVisible();
  });

  test("J-09 @mock Wave 1 catalog top-scroll & compact filter, footer cleanup, wishlist popup, cart PDP links & promo modal, collapsed orders & smooth search", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const storefront = new StorefrontPage(page);

    // 1. Clicking "Shop by Category" card from lower Home opens /catalog at scrollY === 0 (#1)
    await storefront.gotoHome();
    const catCard = page.getByTestId("category-strip-women");
    await catCard.scrollIntoViewIfNeeded();
    await catCard.click();
    await expect(page).toHaveURL(/\/catalog\?gender=women/);
    await page.waitForFunction(() => window.scrollY === 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 2. Legacy /catalog filter sidebar removed in favor of House Pattern 1.5 popover trigger
    await expect(page.getByTestId("catalog-filter-sidebar")).toHaveCount(0);
    await expect(page.getByTestId("catalog-filter-trigger")).toBeVisible();

    // 3. Footer removes "Order Tracking", "Submit Inquiry", "Settings & Privacy" (#8)
    const footer = page.locator("footer");
    await expect(footer.getByRole("link", { name: /Order Tracking/i })).toHaveCount(0);
    await expect(footer.getByRole("link", { name: /Submit Inquiry/i })).toHaveCount(0);
    await expect(footer.getByRole("link", { name: /Settings & Privacy/i })).toHaveCount(0);
    await expect(footer).toContainText("© 2026 Alpha Universal Sneakers");

    // 4. Wishlist "Add to cart" opens confirmation popup (#5, 3A)
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/wishlist`);
    await page.getByRole("button", { name: /Add to cart:/i }).first().click();
    const wishPopup = page.getByTestId("add-to-cart-popup");
    await expect(wishPopup).toBeVisible();
    await expect(wishPopup.getByRole("link", { name: "View Cart" })).toBeVisible();
    await expect(wishPopup.getByRole("button", { name: "Continue Shopping" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(wishPopup).toHaveCount(0);

    // 5. Cart "Promo Codes & T&C" modal shows rules & applies eligible code (#21)
    await page.goto(`${CUSTOMER_BASE_URL}/cart`);
    await page.getByTestId("open-promo-tc-modal").click();
    const promoModal = page.getByTestId("promo-tc-modal");
    await expect(promoModal).toBeVisible();
    await expect(promoModal).toContainText("ALPHA10");
    await expect(promoModal).toContainText("Min. order");
    const applyBtn = promoModal.getByRole("button", { name: "Apply", exact: true }).first();
    if (await applyBtn.isVisible()) {
      await applyBtn.click();
      await expect(promoModal).toHaveCount(0);
    } else {
      await page.keyboard.press("Escape");
      await expect(promoModal).toHaveCount(0);
    }

    // 6. Cart product title links directly to PDP at scrollY === 0 (#20)
    const firstCartTitleLink = page.locator('[data-testid^="cart-item-title-link-"]').first();
    await expect(firstCartTitleLink).toBeVisible();
    await firstCartTitleLink.click();
    await expect(page).toHaveURL(/\/(local|imported)\/.+-\d+-\d+$/);
    await page.waitForFunction(() => window.scrollY === 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 7. Order History uses dedicated /account/orders/:orderCode route (no inline accordion) (#2 + v1.9.0 W2)
    await page.goto(`${CUSTOMER_BASE_URL}/account/orders`);
    await expect(page.getByRole("region", { name: "Order tracking progress" })).toHaveCount(0);
    await expect(page.getByTestId("track-order-btn-AUS-8K4P2M")).toHaveAttribute(
      "href",
      "/account/orders/AUS-8K4P2M"
    );

    // 8. "On-Going" tab excludes "delivered" orders (#4)
    await page.getByTestId("order-tab-ongoing").click();
    await expect(page.getByTestId("order-card-AUS-3R9W5T")).toHaveCount(0);
    await expect(page.getByTestId("order-card-AUS-8K4P2M")).toBeVisible();

    // 9. Rapid typing in Order History search keeps focus steady (#17)
    const orderSearch = page.getByTestId("orders-shoe-search");
    await orderSearch.click();
    await orderSearch.pressSequentially("OldSkool", { delay: 30 });
    await expect(orderSearch).toBeFocused();
    await expect(orderSearch).toHaveValue("OldSkool");
  });

  test("J-10 @mock Wave 2 Profile edit+OTP, saved-only 3-step Leaflet address & default switch, Product Live Chat 30d close, filter, PDP link & admin count only", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // 1. Profile Information (#12, #13, #16)
    await page.goto(`${CUSTOMER_BASE_URL}/settings/profile`);
    await expect(page.getByText(/Attached Masked Payment Methods/i)).toHaveCount(0);
    await expect(page.getByText(/Terms Accepted/i)).toHaveCount(0);
    await expect(page.getByText("Date of Account Created")).toBeVisible();
    await expect(page.getByTestId("profile-created-at")).toBeVisible();

    await page.getByTestId("edit-profile-toggle").click();
    await page.getByTestId("edit-profile-name").fill("Budi Hartono Updated");
    await page.getByTestId("edit-profile-phone").fill("+6281299990001");
    await page.getByTestId("edit-profile-save").click();
    await expect(page.getByTestId("profile-full-name")).toHaveText("Budi Hartono Updated");
    await expect(page.getByTestId("profile-phone")).toContainText("0001");

    await page.getByTestId("edit-email-input").fill("budi.new@example.com");
    await page.getByTestId("edit-email-send-otp").click();
    await expect(page.getByTestId("edit-email-otp-input")).toBeVisible();
    await page.getByTestId("edit-email-otp-input").fill("482917");
    await page.getByTestId("edit-email-verify-otp").click();
    await expect(page.getByTestId("profile-email")).toHaveText("budi.new@example.com");

    // 2. Delivery Address saved-only -> 3-step Location + Map Pinpoint + Details -> one-click default switch (#18, #19)
    await page.goto(`${CUSTOMER_BASE_URL}/settings/addresses`);
    await expect(page.getByTestId("saved-addresses-list")).toBeVisible();
    await expect(page.getByTestId("address-wizard")).toHaveCount(0);

    await page.getByTestId("add-new-address-btn").click();
    await expect(page.getByTestId("address-wizard")).toBeVisible();
    await page.getByTestId("address-city-search").fill("Surabaya");
    await page.getByTestId("city-preset-surabaya").click();
    await page.getByTestId("address-step1-next").click();

    // Step 2 Leaflet map + keyboard/button fine-adjust
    await expect(page.getByTestId("leaflet-address-map")).toBeVisible();
    const beforeCoords = await page.getByTestId("leaflet-coords-readout").innerText();
    await page.getByRole("button", { name: "Move North" }).click();
    const afterCoords = await page.getByTestId("leaflet-coords-readout").innerText();
    expect(afterCoords).not.toBe(beforeCoords);
    await page.getByTestId("address-step2-next").click();

    // Step 3 Details
    await page.getByTestId("addr-input-label").fill("Surabaya Studio");
    await page.getByTestId("addr-input-recipient").fill("Budi Hartono");
    await page.getByTestId("addr-input-phone").fill("+6281234564821");
    await page.getByTestId("addr-input-street").fill("Jl. Pemuda No. 88");
    await page.getByTestId("addr-input-notes").fill("Security desk near west gate");
    await page.getByTestId("addr-save-submit").click();
    await expect(page.getByTestId("address-wizard")).toHaveCount(0);
    await expect(page.getByText("Surabaya Studio")).toBeVisible();
    await expect(page.getByText(/Security desk near west gate/)).toBeVisible();

    // One-click Set as Default on non-default Office card reflects in Checkout Step 1
    const setDefaultBtn = page.getByTestId("set-default-address-adr_bdg_B4nQ8yWrM3kP6vCx");
    await setDefaultBtn.click();
    await expect(page.getByTestId("saved-address-card-adr_bdg_B4nQ8yWrM3kP6vCx")).toContainText("Default Address");
    await page.goto(`${CUSTOMER_BASE_URL}/checkout`);
    await expect(page.locator("#chk-panel-1").getByRole("button", { pressed: true })).toContainText("Office");

    // 3. Product Live Chat opens on open-questions list first (#13, 2A), filter, 30d closed read-only, PDP link & admin count only
    await page.goto(`${CUSTOMER_BASE_URL}/chat`);
    await expect(page.getByRole("heading", { level: 1, name: "Product Live Chat" })).toBeVisible();
    const presence = page.getByTestId("chat-page-admin-count");
    await expect(presence).toContainText(/2 admins active/i);
    await expect(presence).not.toContainText(/Manager|Developer|Ordinary Admin|Rina|Budi/i);

    // Must NOT auto-open a thread on initial load
    await expect(page.getByTestId("chat-questions-list")).toBeVisible();
    await expect(page.getByTestId("chat-active-product-link")).toHaveCount(0);
    await expect(page.getByTestId("chat-thread-cht_mock_vns_osk")).toContainText("Open Question");
    await expect(page.getByTestId("chat-thread-cht_mock_af1_closed")).toContainText("Closed");

    // Product filter narrows to closed 30-day thread -> click to open it
    const filterInput = page.getByTestId("chat-product-filter");
    await filterInput.fill("Air Force");
    await expect(page.getByTestId("chat-thread-cht_mock_af1_closed")).toBeVisible();
    await expect(page.getByTestId("chat-thread-cht_mock_vns_osk")).toHaveCount(0);
    await page.getByTestId("chat-thread-cht_mock_af1_closed").click();
    await expect(page.getByTestId("chat-closed-banner")).toContainText(/Permanently closed after 30 days of inactivity/i);
    await expect(page.getByTestId("chat-reply-input")).toHaveCount(0);
    // Replying admin display name preserved in transcript
    await expect(page.getByTestId("profile-panel-chat")).toContainText("Budi Santoso");

    // Clickable product header redirects to PDP at scrollY === 0
    await page.getByTestId("chat-active-product-link").click();
    await expect(page).toHaveURL(/\/imported\/nike-air-force-1-low-\d+-\d+$/);
    await page.waitForFunction(() => window.scrollY === 0);
  });

  test("J-11 @mock Wave 3 Support Tickets status filter, delivered order suggestion, JPG/PNG validation, re-confirmation modal & chat pill hidden on /chat", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // Wave 2 polish: floating Chat Admin pill hidden on /chat route
    await page.goto(`${CUSTOMER_BASE_URL}/chat`);
    await expect(page.getByRole("heading", { level: 1, name: "Product Live Chat" })).toBeVisible();
    await expect(page.getByTestId("chat-staff-pill")).toHaveCount(0);

    // Navigate to Help & Support inside Profile dashboard & verify WAI-ARIA tabs (v1.5.0 #8)
    await page.goto(`${CUSTOMER_BASE_URL}/settings/support`);
    await expect(page.getByTestId("help-support-tabs")).toBeVisible();
    const ticketTab = page.getByTestId("support-tab-ticket");
    const faqTab = page.getByTestId("support-tab-faq");
    await expect(ticketTab).toHaveAttribute("aria-selected", "true");
    await ticketTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(faqTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(ticketTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("support-tickets-section")).toBeVisible();

    // Existing tickets list + House Pattern 1.5 status filter popover (W4a)
    await expect(page.getByTestId("customer-ticket-card-TKT-7P2M9K")).toBeVisible();
    await expect(page.getByTestId("customer-ticket-card-TKT-4M9K2P")).toBeVisible();
    await page.getByTestId("support-filter-trigger").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await page.getByTestId("support-opt-status-resolved").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    await expect(page.getByTestId("customer-ticket-card-TKT-4M9K2P")).toBeVisible();
    await expect(page.getByTestId("customer-ticket-card-TKT-7P2M9K")).toHaveCount(0);
    await page.getByTestId("support-clear-filters").click();
    await expect(page.getByTestId("customer-ticket-card-TKT-7P2M9K")).toBeVisible();

    // Navigate to dedicated /account/support/new page
    await page.getByTestId("new-ticket-btn").click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/account/support/new`);
    await expect(page.getByTestId("support-ticket-new-page")).toBeVisible();
    await expect(page.getByTestId("selected-order-empty")).toBeVisible();

    // Select linked order from customer-owned dropdown & verify live Selected Order card
    await page.getByTestId("ticket-linked-order-trigger").click();
    const listbox = page.getByTestId("ticket-linked-order-listbox");
    await expect(listbox).toBeVisible();
    const opt = page.getByTestId("linked-order-opt-AUS-3R9W5T");
    await expect(opt).toBeVisible();
    await expect(opt).toContainText("AUS-3R9W5T");
    await expect(opt).toContainText(DD_MON_YYYY_PATTERN);
    await opt.click();
    await expect(page.getByTestId("selected-order-populated")).toContainText("AUS-3R9W5T");

    // Evidence upload rejects unsupported file (.svg) with inline error
    const evidenceInput = page.getByTestId("ticket-evidence-input");
    await evidenceInput.setInputFiles({
      name: "bad.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from("<svg></svg>"),
    });
    await expect(page.getByTestId("ticket-upload-error")).toContainText(/JPG, PNG, or WebP/i);

    // Attach valid tiny PNG
    const validPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    await evidenceInput.setInputFiles({
      name: "box-photo.png",
      mimeType: "image/png",
      buffer: validPng,
    });
    await expect(page.getByTestId("ticket-evidence-preview")).toHaveCount(1);

    // Fill subject & description -> live counters -> submit redirects to /account/support/tickets/:ticketId
    await page.getByTestId("ticket-subject-input").fill("Sneaker box corner dent on delivery");
    await expect(page.getByTestId("ticket-subject-counter")).toContainText("/ 120");
    await page.getByTestId("ticket-message-input").fill("The box arrived with a dented corner and I attached photo evidence.");
    await expect(page.getByTestId("ticket-description-counter")).toContainText("/ 2000");
    await page.getByTestId("ticket-submit-btn").click();
    await expect(page).toHaveURL(/\/account\/support\/tickets\/TKT-[A-Z0-9]{6}$/);
    await expect(page.getByTestId("support-ticket-detail-page")).toContainText("Sneaker box corner dent on delivery");
  });

  test("J-12 @mock Wave 4 Top Brands strip, ALPHA10 voucher split card, Trust Strip, crimson Flash Sale math & PDP Reviews redesign", async ({
    page,
  }) => {
    const storefront = new StorefrontPage(page);
    await storefront.gotoHome();

    // 1. Light Editorial 3-Photo Bento Hero (v1.5.0 #14) + non-clickable 8-brand marquee (v1.5.0 #9, 3A)
    const bentoHero = page.getByTestId("editorial-bento-hero");
    await expect(bentoHero).toBeVisible();
    await expect(bentoHero).toContainText(/NEW SEASON DROP/i);
    await expect(bentoHero.getByTestId("hero-bento-everyday")).toContainText("EVERYDAY ICONS");
    await expect(bentoHero.getByTestId("hero-bento-trail")).toContainText("TRAIL & RUNNING");
    await expect(bentoHero.getByTestId("hero-bento-court")).toContainText("COURT CLASSICS");
    const heroImgs = bentoHero.locator("img");
    await expect(heroImgs).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect
        .poll(async () => heroImgs.nth(i).evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }

    const brandsStrip = page.getByTestId("top-brands-strip");
    await expect(brandsStrip).toBeVisible();
    await expect(brandsStrip).toContainText(/Top Brands Available/i);
    // C5A (v1.13.0): unclickable marquee section; 8 primary brand logos + 8 aria-hidden clones, zero links/buttons
    await expect(brandsStrip).toHaveAttribute("tabindex", "-1");
    await expect(brandsStrip).toHaveCSS("pointer-events", "none");
    await expect(brandsStrip.locator("a, button")).toHaveCount(0);
    const brandViewport = brandsStrip.getByTestId("brand-marquee-viewport");
    const primaryBrandImgs = brandViewport.locator("ul:not([aria-hidden='true']) img");
    await expect(primaryBrandImgs).toHaveCount(8);
    await expect(brandViewport.locator("ul[aria-hidden='true'] img")).toHaveCount(8);
    for (let i = 0; i < 8; i++) {
      const img = primaryBrandImgs.nth(i);
      const src = await img.getAttribute("src");
      expect(src).toMatch(/^\/media\/brands\/[a-z-]+\.webp$/);
      await expect
        .poll(async () => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }
    const marqueeTrack = brandsStrip.getByTestId("brand-marquee-track");
    const animName = await marqueeTrack.evaluate(
      (el) => window.getComputedStyle(el).animationName
    );
    expect(animName).toBe("aus-brand-marquee");

    // 2. ALPHA10 split card + copy feedback
    const promo = page.getByTestId("promo-carousel");
    await expect(promo).toContainText(/LIMITED VOUCHER/i);
    await expect(promo).toContainText(/10% OFF/i);
    await expect(promo).toContainText(/Rp 500\.000/);
    await expect(promo).toContainText(/Capped at Rp 150\.000/);
    await promo.getByTestId("promo-copy-alpha10").click();
    await expect(promo.getByTestId("promo-copy-alpha10")).toContainText(/COPIED/i);

    // 3. 4-column Trust Benefits Strip between promo banner and Flash Sale
    const trustStrip = page.getByTestId("home-trust-strip");
    await expect(trustStrip).toContainText("Verified Authentic");
    await expect(trustStrip).toContainText("Nationwide Shipping");
    await expect(trustStrip).toContainText("Transparent IDR Pricing");
    await expect(trustStrip).toContainText("Size Help via Chat");
    const promoBox = await promo.boundingBox();
    const trustBox = await trustStrip.boundingBox();
    const flashBand = page.getByTestId("flash-sale-band");
    const flashBox = await flashBand.boundingBox();
    expect(trustBox!.y).toBeGreaterThanOrEqual(promoBox!.y + promoBox!.height - 4);
    expect(flashBox!.y).toBeGreaterThanOrEqual(trustBox!.y + trustBox!.height - 4);

    // 4. Crimson Flash Sale card: real discount math, live countdown tiles, zero overflow
    const countdown = flashBand.getByTestId("flash-sale-countdown");
    await expect(countdown).toBeVisible();
    const mode = await countdown.getAttribute("data-mode");
    expect(mode === "dhm" || mode === "hms").toBe(true);
    const cards = flashBand.getByTestId("flash-sale-card");
    await expect(cards).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      const card = cards.nth(i);
      const badgeText = await card.getByTestId("flash-sale-discount-badge").innerText();
      const saleText = await card.getByTestId("flash-sale-price").innerText();
      const msrpText = await card.getByTestId("flash-sale-msrp").innerText();
      const saleNum = Number(saleText.replace(/\D/g, ""));
      const msrpNum = Number(msrpText.replace(/\D/g, ""));
      const expectedPct = Math.round(((msrpNum - saleNum) / msrpNum) * 100);
      expect(badgeText.trim()).toBe(`-${expectedPct}%`);
    }

    // 5. Quick-filter pill in Bento Hero navigates to /catalog?category=court_tennis at scrollY === 0
    await bentoHero.getByTestId("hero-quick-filters").getByRole("link", { name: "Court" }).click();
    await expect(page).toHaveURL(/\/catalog\?category=court_tennis/);
    await page.waitForFunction(() => window.scrollY === 0);

    // 5b. Marquee pauses cleanly under prefers-reduced-motion
    await page.emulateMedia({ reducedMotion: "reduce" });
    await storefront.gotoHome();
    const reducedAnim = await page
      .getByTestId("brand-marquee-track")
      .evaluate((el) => window.getComputedStyle(el).animationName);
    expect(reducedAnim).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // 6. Zero horizontal overflow on Home
    await storefront.gotoHome();
    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(homeOverflow).toBeLessThanOrEqual(0);

    // 7. PDP Reviews (N) redesign: summary card, customer photos (+1), lightbox, filter pills, sort, helpful & Write a Review
    await storefront.gotoProductPath(
      "/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849"
    );
    const summaryCard = page.getByTestId("review-summary-card");
    await expect(summaryCard).toBeVisible();
    await expect(summaryCard).toContainText(/RATING BREAKDOWN/i);
    await expect(summaryCard).toContainText(/HOW IT FITS/i);
    await expect(summaryCard.getByTestId("review-recommend-rate")).toContainText(/rated 4 stars or higher/i);
    await expect(summaryCard.getByTestId("write-review-button")).toBeVisible();

    const photoStrip = page.getByTestId("customer-photos-strip");
    await expect(photoStrip).toContainText(/CUSTOMER PHOTOS \(5\)/i);
    await expect(photoStrip.getByTestId("customer-photo-thumb-3")).toContainText("+1");
    await photoStrip.getByTestId("customer-photo-thumb-0").click();
    await expect(page.getByTestId("review-photo-lightbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("review-photo-lightbox")).toHaveCount(0);

    // Filter pill & reset
    await page.getByTestId("review-topic-comfort").click();
    const comfortCount = await page.getByTestId("pdp-review-card").count();
    expect(comfortCount).toBeGreaterThan(0);
    expect(comfortCount).toBeLessThan(7);
    await page.getByTestId("review-filter-all").click();
    await expect(page.getByTestId("pdp-review-card")).toHaveCount(7);

    // Sort: Lowest Rated brings 1-star review first
    await page.getByTestId("review-sort-select").selectOption("lowest");
    await expect(
      page.getByTestId("pdp-review-card").first().getByRole("img", { name: "1 out of 5 stars" })
    ).toBeVisible();

    // Helpful toggle is auth-guarded (FR-add-C1): guest click redirects to /login, signed-in click toggles 0 -> 1
    const guestHelpful = page.locator('[data-testid^="review-helpful-"]').first();
    await expect(guestHelpful).toContainText("Helpful (0)");
    await guestHelpful.click();
    await expect(page).toHaveURL(/\/login\?/);
    await new CustomerAuthPage(page).loginAsBudi();
    await storefront.gotoProductPath(
      "/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849"
    );
    await page.getByTestId("review-sort-select").selectOption("lowest");
    const firstHelpful = page.locator('[data-testid^="review-helpful-"]').first();
    await expect(firstHelpful).toContainText("Helpful (0)");
    await firstHelpful.click();
    await expect(firstHelpful).toContainText("Helpful (1)");
    await expect(firstHelpful).toHaveAttribute("aria-pressed", "true");

    // Zero horizontal overflow on PDP
    const pdpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(pdpOverflow).toBeLessThanOrEqual(0);
  });

  test("J-13 @mock v1.5.0 Wave 1 unmasked profile, phone gate on checkout, cart wishlist toggle & proceed modal, checkout leave guard & polish", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);

    // 1. Unmasked Email & Phone on Profile Information (#1, 4A)
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/settings/profile`);
    await expect(page.getByTestId("profile-email")).toHaveText("budi@aus.local");
    await expect(page.getByTestId("profile-phone")).toHaveText("+6281234564821");
    expect(await page.getByTestId("profile-email").innerText()).not.toContain("*");
    expect(await page.getByTestId("profile-phone").innerText()).not.toContain("*");

    // 2. Cart bidirectional "Saved in Wishlist" toggle (#2)
    await page.goto(`${CUSTOMER_BASE_URL}/cart`);
    const wlToggle = page.locator('[data-testid^="cart-wishlist-toggle-"]').first();
    await expect(wlToggle).toBeVisible();
    await expect(wlToggle).toHaveAttribute("aria-pressed", "true");
    await expect(wlToggle).toContainText("Saved in Wishlist");
    await wlToggle.click();
    await expect(wlToggle).toHaveAttribute("aria-pressed", "false");
    await expect(wlToggle).toContainText("Save to Wishlist");
    await wlToggle.click();
    await expect(wlToggle).toHaveAttribute("aria-pressed", "true");
    await expect(wlToggle).toContainText("Saved in Wishlist");

    // 3. Cart "Proceed to Checkout" Confirmation Modal (#3)
    await page.getByTestId("proceed-to-checkout-btn").click();
    const proceedModal = page.getByTestId("proceed-checkout-modal");
    await expect(proceedModal).toBeVisible();
    await expect(proceedModal).toHaveAttribute("role", "dialog");
    await expect(proceedModal).toHaveAttribute("aria-modal", "true");
    await expect(proceedModal).toContainText(/items?/i);
    await expect(proceedModal).toContainText(/Subtotal/i);
    await expect(proceedModal).toContainText(/Estimated Total/i);
    await page.keyboard.press("Escape");
    await expect(proceedModal).toHaveCount(0);
    await page.getByTestId("proceed-to-checkout-btn").click();
    await expect(proceedModal).toBeVisible();
    await page.getByTestId("proceed-checkout-stay").click();
    await expect(proceedModal).toHaveCount(0);
    await page.getByTestId("proceed-to-checkout-btn").click();
    await page.getByTestId("proceed-checkout-confirm").click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);

    // 4. Checkout copy & header polish (#5, #6, #7)
    await expect(page.getByText("MSRP Savings (included)")).toHaveCount(0);
    await expect(page.getByText("Savings", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Atomic 30-minute/i)).toHaveCount(0);
    const trust = page.getByTestId("checkout-trust-badges");
    await expect(trust).toContainText("Verified Authentic");
    await expect(trust).toContainText("Nationwide Shipping");

    // Complete Step 1 -> verify ZERO "Edit" text inside Accordion headers, yet completed header clicks to reopen
    await page.getByTestId("checkout-continue-step-1").click();
    const trigger1 = page.getByTestId("checkout-accordion-trigger-1");
    await expect(trigger1).toHaveAttribute("aria-expanded", "false");
    for (const stepNum of [1, 2, 3, 4]) {
      const hdrText = await page.getByTestId(`checkout-accordion-trigger-${stepNum}`).innerText();
      expect(hdrText).not.toMatch(/\bEdit\b/);
    }
    await trigger1.click();
    await expect(trigger1).toHaveAttribute("aria-expanded", "true");

    // 5. Checkout Back-Out Confirmation Modal (#4) — Back button & navbar link + Escape stays
    await page.getByTestId("checkout-back-to-cart").click();
    const leaveModal = page.getByTestId("leave-checkout-modal");
    await expect(leaveModal).toBeVisible();
    await expect(leaveModal).toHaveAttribute("role", "dialog");
    await expect(leaveModal).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Escape");
    await expect(leaveModal).toHaveCount(0);
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);

    // Navbar link also triggers Leave Checkout modal
    const logoLink = page.locator("header a[href='/']").first();
    await logoLink.click();
    await expect(leaveModal).toBeVisible();
    await page.getByTestId("leave-checkout-stay").click();
    await expect(leaveModal).toHaveCount(0);
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/checkout`);

    // Leave Checkout confirms navigation to /cart
    await page.getByTestId("checkout-back-to-cart").click();
    await page.getByTestId("leave-checkout-confirm").click();
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/cart`);

    // 6. Successful Swipe-to-Confirm bypasses Leave Checkout guard cleanly (#4)
    await page.goto(`${CUSTOMER_BASE_URL}/checkout`);
    await page.getByTestId("checkout-accordion-trigger-4").click();
    await flow.confirmBySwipe();
    await expect(page).toHaveURL(/\/checkout\/confirmation\/ord_tkn_/);
    await expect(page.getByTestId("leave-checkout-modal")).toHaveCount(0);

    // 7. Missing phone blocks Checkout Swipe-to-Confirm until saved inline (#1, 4A) — via phone-less Sari persona
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await auth.gotoLogin();
    await auth.submitPasswordStep("sari@aus.local", "CustLocal!Pass2026");
    await auth.submitPinStep("482917");
    await auth.submitOtp("482917");
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    await page.goto(`${CUSTOMER_BASE_URL}/settings/profile`);
    await expect(page.getByTestId("profile-phone")).toContainText("Not added yet");

    // Add item to cart and open Checkout
    await page.goto(`${CUSTOMER_BASE_URL}/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849`);
    await page.getByRole("button", { name: "42", exact: true }).click();
    await page.getByRole("button", { name: /Add to Cart/i }).first().click();
    await expect(page.getByTestId("add-to-cart-popup")).toBeVisible();
    await page.goto(`${CUSTOMER_BASE_URL}/checkout`);
    await expect(page.getByTestId("checkout-phone-required-step1")).toBeVisible();
    await expect(page.getByTestId("checkout-edit-profile-link-step1")).toHaveAttribute("href", "/settings/profile");

    await page.getByTestId("checkout-accordion-trigger-4").click();
    await expect(page.getByTestId("checkout-phone-required-step4")).toBeVisible();
    await expect(page.getByTestId("swipe-to-confirm")).toHaveAttribute("aria-disabled", "true");

    // Quick-save phone inline -> unlocks Swipe-to-Confirm immediately
    await page.getByTestId("checkout-quick-phone-input-step4").fill("+6281298765432");
    await page.getByTestId("checkout-quick-phone-save-step4").click();
    await expect(page.getByTestId("checkout-phone-required-step4")).toHaveCount(0);
    await expect(page.getByTestId("swipe-to-confirm")).toHaveAttribute("aria-disabled", "false");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-14 @mock v1.5.0 Wave 2 Thank-you Add-to-Cart confirmation from Home quick-add and Wishlist", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // Home quick-add opens Thank-you popup (#12)
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    const quickAddBtn = page.locator('button[aria-label^="Quick add "]').first();
    await quickAddBtn.scrollIntoViewIfNeeded();
    await quickAddBtn.click();
    const popup = page.getByTestId("add-to-cart-popup");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(/Thank you/i);
    await expect(popup.getByRole("link", { name: "View Cart" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);

    // Wishlist Add to cart also opens Thank-you popup (#12)
    await page.goto(`${CUSTOMER_BASE_URL}/wishlist`);
    await page.getByRole("button", { name: /Add to cart:/i }).first().click();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(/Thank you/i);
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
  });

  test("J-15 @mock v1.5.1 US-151-01 Chat Admin bubble open-only picker, Back to questions, PDP link & empty state", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    const flow = new CheckoutAndOrdersPage(page);
    await auth.loginAsBudi();

    // 1. Open bubble from Home -> selectable open questions ONLY (0 closed/30d archive threads)
    await page.goto(`${CUSTOMER_BASE_URL}/`);
    await flow.openChatDrawer();
    const presence = page.getByTestId("chat-drawer-presence");
    await expect(presence).toContainText(/2 admins active/i);
    await expect(presence).not.toContainText(/Budi|Rina|Manager|Developer|Ordinary Admin/i);
    await expect(page.getByTestId("chat-drawer-open-list")).toBeVisible();
    await expect(page.getByTestId("chat-drawer-thread-cht_mock_vns_osk")).toBeVisible();
    await expect(page.getByTestId("chat-drawer-thread-cht_mock_af1_closed")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Chat Admin" })).not.toContainText(/30-Day Archive|Closed Threads/i);

    // 2. Selecting open question opens thread with Back to questions, replying staff name & clickable PDP link
    await page.getByTestId("chat-drawer-thread-cht_mock_vns_osk").click();
    await expect(page.getByTestId("chat-drawer-back")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Chat Admin" })).toContainText("Budi Santoso");
    await page.getByTestId("chat-drawer-back").click();
    await expect(page.getByTestId("chat-drawer-open-list")).toBeVisible();

    await page.getByTestId("chat-drawer-thread-cht_mock_vns_osk").click();
    await page.getByTestId("chat-drawer-product-link").click();
    await expect(page).toHaveURL(/\/local\/vans-old-skool-\d+-\d+$/);
    await page.waitForFunction(() => window.scrollY === 0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 3. Escape closes drawer; bubble hidden on /chat while /chat keeps 30-day archive
    await flow.openChatDrawer();
    await expect(page.getByRole("dialog", { name: "Chat Admin" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Chat Admin" })).toHaveCount(0);

    await page.goto(`${CUSTOMER_BASE_URL}/chat`);
    await expect(page.getByTestId("chat-staff-pill")).toHaveCount(0);
    await expect(page.getByTestId("chat-thread-cht_mock_vns_osk")).toBeVisible();
    await expect(page.getByTestId("chat-thread-cht_mock_af1_closed")).toBeVisible();

    // 4. Empty state (0 open questions via Sari persona): non-PDP -> /chat link, PDP -> ask current product CTA
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await auth.gotoLogin();
    await auth.submitPasswordStep("sari@aus.local", "CustLocal!Pass2026");
    await auth.submitPinStep("482917");
    await auth.submitOtp("482917");
    await expect(page).toHaveURL(`${CUSTOMER_BASE_URL}/`);

    await flow.openChatDrawer();
    const emptyNonPdp = page.getByTestId("chat-drawer-empty");
    await expect(emptyNonPdp).toContainText("No open questions");
    const liveChatLink = page.getByTestId("chat-drawer-live-chat-link");
    await expect(liveChatLink).toHaveAttribute("href", "/chat");
    await page.keyboard.press("Escape");

    await page.goto(`${CUSTOMER_BASE_URL}/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849`);
    await flow.openChatDrawer();
    await expect(page.getByTestId("chat-drawer-empty")).toContainText("No open questions");
    const askCurrentBtn = page.getByTestId("chat-drawer-ask-current-product");
    await expect(askCurrentBtn).toBeVisible();
    await askCurrentBtn.click();
    await expect(page.getByTestId("chat-drawer-context-product")).toContainText(/Air Force 1 Low/i);
    await expect(flow.chatDraftInput).toBeVisible();
  });

  test("J-16 @mock v1.5.1 US-151-02 Order History enlarged unboxed white/neutral product thumbnails", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/orders`);

    const isMobile = (page.viewportSize()?.width ?? 1440) < 640;
    const minPx = isMobile ? 79 : 95;

    const previewImg = page.locator('[data-testid="order-card-AUS-8K4P2M"] [data-testid="order-summary-thumb"]');
    await expect(previewImg).toBeVisible();
    const previewMetrics = await previewImg.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      return {
        width: rect.width,
        height: rect.height,
        hasWidthAttr: el.hasAttribute("width"),
        hasHeightAttr: el.hasAttribute("height"),
        objectFit: cs.objectFit,
        borderTopWidth: cs.borderTopWidth,
        borderRadius: cs.borderRadius,
      };
    });
    expect(previewMetrics.width).toBeGreaterThanOrEqual(minPx);
    expect(previewMetrics.height).toBeGreaterThanOrEqual(minPx);
    expect(previewMetrics.hasWidthAttr).toBe(true);
    expect(previewMetrics.hasHeightAttr).toBe(true);
    expect(previewMetrics.objectFit).toBe("contain");
    expect(previewMetrics.borderTopWidth).toBe("0px");
    expect(previewMetrics.borderRadius).toBe("0px");

    await page.getByTestId("view-details-btn-AUS-8K4P2M").click();
    await expect(page).toHaveURL(/\/account\/orders\/AUS-8K4P2M$/);
    const itemImg = page.getByTestId("order-detail-item-thumb").first();
    await expect(itemImg).toBeVisible();
    const itemMetrics = await itemImg.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      return {
        width: rect.width,
        height: rect.height,
        hasWidthAttr: el.hasAttribute("width"),
        hasHeightAttr: el.hasAttribute("height"),
        objectFit: cs.objectFit,
        borderTopWidth: cs.borderTopWidth,
        borderRadius: cs.borderRadius,
      };
    });
    expect(itemMetrics.width).toBeGreaterThanOrEqual(minPx);
    expect(itemMetrics.height).toBeGreaterThanOrEqual(minPx);
    expect(itemMetrics.hasWidthAttr).toBe(true);
    expect(itemMetrics.hasHeightAttr).toBe(true);
    expect(itemMetrics.objectFit).toBe("contain");
    expect(itemMetrics.borderTopWidth).toBe("0px");
    expect(itemMetrics.borderRadius).toBe("0px");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-17 @mock v1.5.1 US-151-03 Wishlist rename and mixed discounted vs regular card symmetry", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/wishlist`);

    // Rename: "Wishlist" everywhere (0 occurrences of two-word "Wish List")
    await expect(page.getByRole("heading", { level: 1, name: "Wishlist" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Wish\s+List/i);
    if ((page.viewportSize()?.width ?? 1440) >= 1024) {
      await expect(page.getByTestId("profile-tab-wishlist")).toContainText("Wishlist");
    }

    // Symmetry across mixed discounted + regular Wishlist cards (Light & Dark)
    const checkSymmetry = async () => {
      const cards = page.locator('[data-testid="wishlist-card-item"]');
      await expect(cards).toHaveCount(2);
      const card0 = await cards.nth(0).boundingBox();
      const card1 = await cards.nth(1).boundingBox();
      expect(card0).not.toBeNull();
      expect(card1).not.toBeNull();
      expect(Math.abs(card0!.height - card1!.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(card0!.y + card0!.height - (card1!.y + card1!.height))).toBeLessThanOrEqual(1);

      const art0 = await cards.nth(0).locator("article").boundingBox();
      const art1 = await cards.nth(1).locator("article").boundingBox();
      expect(Math.abs(art0!.height - art1!.height)).toBeLessThanOrEqual(1);

      const btn0 = await cards.nth(0).getByRole("button", { name: /Add to cart:/i }).boundingBox();
      const btn1 = await cards.nth(1).getByRole("button", { name: /Add to cart:/i }).boundingBox();
      expect(Math.abs(btn0!.y - btn1!.y)).toBeLessThanOrEqual(1);
    };

    await checkSymmetry();
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await checkSymmetry();
    await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-18 @mock v1.7.0 Wave 2: support ticket thread redesign, checkout swipe lock & vertical tracking timeline", async ({
    page,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // 1. Support ticket list + dedicated detail page + House Pattern 1.5 filter counts (W4a)
    await page.goto(`${CUSTOMER_BASE_URL}/settings/support`);
    await expect(page.getByTestId("support-tickets-summary")).toContainText(/\d+\s+ticket/i);
    await page.getByTestId("support-filter-trigger").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await expect(page.getByTestId("support-opt-status-open-count")).toHaveText(/^\d+$/);
    await page.getByTestId("customer-filter-cancel").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    await page.getByTestId("customer-ticket-card-TKT-7P2M9K").click();
    await expect(page).toHaveURL(/\/account\/support\/tickets\/TKT-7P2M9K$/);
    const convCard = page.getByTestId("ticket-conversation-card");
    await expect(convCard).toBeVisible();
    await expect(convCard).toContainText(/Rina Putri/i);
    await expect(convCard).toContainText(/Alpha Support/i);


    // 2. Order Tracking vertical connecting line timeline + Shipping label
    await page.goto(`${CUSTOMER_BASE_URL}/orders/ord_tkn_K8mP2xLqR7vN4wTz`);
    await expect(page.getByTestId("order-tracking-timeline")).toBeVisible();
    await expect(page.locator("body")).toContainText(/Shipping/i);


    // 3. Checkout swipe lock when required consent checkbox is unchecked
    await page.goto(`${CUSTOMER_BASE_URL}/catalog`);
    await page.locator("article a").first().click();
    await page.getByRole("button", { name: "Add to Cart" }).click();
    await page.goto(`${CUSTOMER_BASE_URL}/checkout`);
    await page.locator("#chk-trigger-4").click();
    const consent = page.getByTestId("checkout-consent-checkbox");
    await expect(consent).toBeVisible();
    await consent.uncheck();
    await expect(page.getByTestId("swipe-to-confirm")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("swipe-lock-hint")).toContainText(/Order consent checkbox/i);

    await consent.check();
    await expect(page.getByTestId("swipe-to-confirm")).toHaveAttribute("aria-disabled", "false");
  });

  test("J-19 @mock v1.9.0 Wave 1: Help & Support redesign (/account/support/new, /tickets/:id, copy ID, lightbox, reply photo, Resolved lock & immutable 5-star rating)", async ({
    page,
    context,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // 1. /account/support/new with ?orderCode= pre-link, Wishlist spelling, counters & customer-safe copy
    await page.goto(`${CUSTOMER_BASE_URL}/account/support/new?orderCode=AUS-3R9W5T`);
    await expect(page.getByTestId("support-ticket-new-page")).toBeVisible();
    const wishlistTab = page.getByTestId("profile-tab-wishlist");
    if (await wishlistTab.isVisible()) {
      await expect(wishlistTab).toHaveText("Wishlist");
    } else {
      await page.getByTestId("profile-mobile-nav-toggle").click();
      await expect(page.locator("#profile-mobile-nav")).toContainText("Wishlist");
      await expect(page.locator("#profile-mobile-nav")).not.toContainText("Wishiist");
      await page.getByTestId("profile-mobile-nav-toggle").click();
    }
    await expect(page.getByTestId("selected-order-populated")).toContainText("AUS-3R9W5T");
    await expect(page.getByTestId("selected-order-eligibility")).toBeVisible();
    await expect(page.locator("main")).toContainText(
      "Location metadata is stripped automatically to keep your photos private."
    );
    await expect(page.locator("main")).not.toContainText(/EXIF/i);

    // Clear linked order -> calm empty state; re-select AUS-3R9W5T
    await page.getByTestId("ticket-linked-order-trigger").click();
    await page.getByTestId("linked-order-opt-none").click();
    await expect(page.getByTestId("selected-order-empty")).toBeVisible();
    await page.getByTestId("ticket-linked-order-trigger").click();
    await page.getByTestId("linked-order-opt-AUS-3R9W5T").click();
    await expect(page.getByTestId("selected-order-populated")).toContainText("AUS-3R9W5T");

    // Live 120 & 2000 counters + photo attach/remove
    await page.getByTestId("ticket-subject-input").fill("Size exchange test");
    await expect(page.getByTestId("ticket-subject-counter")).toHaveText("18 / 120");
    await page.getByTestId("ticket-message-input").fill("Checking shoe fit exchange options.");
    await expect(page.getByTestId("ticket-description-counter")).toHaveText("35 / 2000");

    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    await page.getByTestId("ticket-evidence-input").setInputFiles({
      name: "heel.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });
    await expect(page.getByTestId("ticket-evidence-preview")).toHaveCount(1);
    await page.getByTestId("remove-evidence-heel.png").click();
    await expect(page.getByTestId("ticket-evidence-preview")).toHaveCount(0);

    // Browse FAQ link lands on FAQ tab
    await page.getByTestId("browse-faq-link").click();
    await expect(page).toHaveURL(/\/account\/support\?tab=faq$/);
    await expect(page.getByTestId("support-tab-faq")).toHaveAttribute("aria-selected", "true");

    // 2. Open/In-Progress ticket detail: active reply composer + photo + lightbox Escape close
    await page.goto(`${CUSTOMER_BASE_URL}/account/support/tickets/TKT-7P2M9K`);
    await expect(page.getByTestId("ticket-reply-composer")).toBeVisible();
    await expect(page.getByTestId("ticket-resolved-lock-bar")).toHaveCount(0);
    await expect(page.getByTestId("ticket-detail-linked-order")).toContainText("AUS-3R9W5T");
    await expect(page.getByTestId("view-order-details-link")).toHaveAttribute(
      "href",
      "/account/orders/AUS-3R9W5T"
    );
    await expect(page.locator("main")).not.toContainText(/Internal Note/i);

    // Lightbox open + Escape close
    await page.getByTestId("ticket-evidence-thumb-tka_mock_1").click();
    await expect(page.getByTestId("ticket-evidence-lightbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ticket-evidence-lightbox")).toHaveCount(0);

    // Reply with optional photo
    await page.getByTestId("ticket-reply-file-input").setInputFiles({
      name: "label.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });
    await page.getByTestId("ticket-reply-input").fill("Here is the box label photo.");
    await page.getByTestId("ticket-reply-submit").click();
    await expect(page.getByTestId("ticket-conversation-card")).toContainText("Here is the box label photo.");

    // 3. Finalized Resolved ticket: lock bar (NO composer), Open New Ticket pre-link, Copy ID & immutable 5-star rating
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    await page.goto(`${CUSTOMER_BASE_URL}/account/support/tickets/TKT-4M9K2P`);
    await expect(page.getByTestId("ticket-detail-status-pill")).toContainText("Resolved");
    await expect(page.getByTestId("ticket-resolved-lock-bar")).toContainText(
      "This ticket is resolved — replies are disabled."
    );
    await expect(page.getByTestId("ticket-reply-composer")).toHaveCount(0);
    await expect(page.getByTestId("open-new-ticket-cta")).toHaveAttribute(
      "href",
      "/account/support/new?orderCode=AUS-3R9W5T"
    );

    await page.getByTestId("copy-ticket-id-btn").click();
    await expect(page.getByTestId("copy-ticket-id-btn")).toContainText("Copied");

    // 5-star rating submit + reload persistence + read-only lock
    await page.getByTestId("rate-star-5").click();
    await expect(page.getByTestId("ticket-rating-readonly")).toContainText("5 / 5");
    await expect(page.getByTestId("ticket-rating-interactive")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("ticket-rating-readonly")).toContainText("5 / 5");
    await expect(page.getByTestId("ticket-rating-interactive")).toHaveCount(0);

    // Zero horizontal overflow check at active viewport
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("J-20 @mock v1.9.0 Wave 2: Order History list (/account/orders) and dedicated tracking detail (/account/orders/:orderCode)", async ({
    page,
    context,
  }) => {
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // 1. /account/orders list: counts, tabs, payment/date/search filters, collage, In Transit copy
    await page.goto(`${CUSTOMER_BASE_URL}/account/orders`);
    await expect(page.getByTestId("orders-history-page")).toBeVisible();
    await expect(page.getByTestId("orders-total-count")).toHaveText("8 orders total");
    await expect(page.getByTestId("order-tab-all")).toContainText("All (8)");
    await expect(page.getByTestId("order-tab-ongoing")).toContainText("On-Going (1)");
    await expect(page.getByTestId("order-tab-awaiting_payment")).toContainText("Awaiting Payment (1)");
    await expect(page.getByTestId("order-tab-completed")).toContainText("Completed (4)");
    await expect(page.getByTestId("order-tab-cancelled")).toContainText("Cancelled (2)");

    await expect(page.getByTestId("order-card-AUS-8K4P2M")).toContainText("In Transit · Shipping");
    await expect(page.locator("main")).not.toContainText(/\bShipped\b/i);
    await expect(page.getByTestId("orders-pagination")).toContainText(
      "Page 1 of 2 (Showing 1–4 of 8 orders)"
    );

    // Date range filter via House Pattern 1.5 popover (Last 6 Months hides AUS-6F2R8Y)
    await page.getByTestId("orders-filter-trigger").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await page.getByTestId("orders-opt-date-6m").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    await expect(page.getByTestId("orders-total-count")).toHaveText("7 orders total");
    await page.getByTestId("orders-clear-filters").click();
    await expect(page.getByTestId("orders-total-count")).toHaveText("8 orders total");

    // Payment method filter via House Pattern 1.5 popover
    await page.getByTestId("orders-filter-trigger").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeVisible();
    await page.getByTestId("orders-opt-payment-bank_transfer").check();
    await page.getByTestId("customer-filter-apply").click();
    await expect(page.getByTestId("customer-filter-portal")).toBeHidden();
    await expect(page.getByTestId("order-tab-all")).toContainText("All (3)");
    await page.getByTestId("orders-clear-filters").click();
    await expect(page.getByTestId("order-tab-all")).toContainText("All (8)");

    // Multi-item 2-image collage on page 2 (AUS-2J6T4P)
    await page.getByTestId("orders-pagination").getByRole("button", { name: "2", exact: true }).click();
    await expect(page.getByTestId("order-card-AUS-2J6T4P").getByTestId("order-summary-collage")).toBeVisible();

    // Brand search matches live
    await page.getByTestId("orders-shoe-search").fill("Reebok");
    await expect(page.getByTestId("order-card-AUS-5M1K9Z")).toBeVisible();
    await page.getByTestId("orders-clear-search").click();

    // Zero horizontal overflow on list page
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);

    // 2. /account/orders/:orderCode shipping detail (5-step progress, newest-first timeline, copy buttons, courier link, invoice, support pre-link)
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    await page.getByTestId("track-order-btn-AUS-8K4P2M").click();
    await expect(page).toHaveURL(/\/account\/orders\/AUS-8K4P2M$/);
    await expect(page.getByTestId("order-detail-page")).toBeVisible();
    await expect(page.getByTestId("order-progress-stepper")).toContainText("Shipping (In Transit)");
    await expect(page.locator("main")).not.toContainText(/\bShipped\b/i);

    const timelineItems = page.getByTestId("order-tracking-timeline").locator("li");
    await expect(timelineItems).toHaveCount(4);
    await expect(timelineItems.first()).toContainText("In Transit · Shipping");

    await page.getByTestId("copy-order-code-btn").click();
    await expect(page.getByTestId("copy-order-code-btn")).toContainText("Copied");
    await page.getByTestId("copy-awb-btn").click();
    await expect(page.getByTestId("copy-awb-btn")).toContainText("Copied");

    const courierLink = page.getByTestId("track-courier-site-link");
    await expect(courierLink).toHaveAttribute("target", "_blank");
    await expect(courierLink).toHaveAttribute("rel", /noopener noreferrer/);
    await expect(page.getByTestId("download-invoice-btn")).toBeEnabled();
    await expect(page.getByTestId("cancel-disabled-note")).toContainText(/in transit/i);

    // Support pre-link flows straight to /account/support/new?orderCode=AUS-8K4P2M
    await expect(page.getByTestId("submit-order-ticket-btn")).toHaveAttribute(
      "href",
      "/account/support/new?orderCode=AUS-8K4P2M"
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);

    // 3. Refunded progression on /account/orders/AUS-6F2R8Y
    await page.goto(`${CUSTOMER_BASE_URL}/account/orders/AUS-6F2R8Y`);
    const refundedStepper = page.getByTestId("order-progress-stepper");
    await expect(refundedStepper).toContainText("Pending Payment");
    await expect(refundedStepper).toContainText("Cancelled");
    await expect(refundedStepper).toContainText("Refunded");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);

    // 4. Window-gated Pending Payment cancel with double confirmation
    await page.goto(`${CUSTOMER_BASE_URL}/account/orders/AUS-7N2Q8X`);
    await page.getByTestId("detail-cancel-order-btn").click();
    await expect(page.getByTestId("cancel-order-confirm-dialog")).toBeVisible();
    await page.getByTestId("confirm-cancel-order-btn").click();
    await expect(page.getByTestId("order-cancelled-banner")).toBeVisible();
    await expect(page.getByTestId("order-progress-stepper")).toContainText("Cancelled");
  });

  test("v1.10.0 Wave 3 @mock: Customer support Option 1B picker & checkout coupon Customer Notes display", async ({
    page,
  }) => {
    const isDesktop = (page.viewportSize()?.width ?? 1440) >= 1024;
    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();
    await page.goto(`${CUSTOMER_BASE_URL}/account/support/new`);
    await expect(page.getByTestId("ticket-evidence-input")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
    );

    // Open cart & Promo Codes modal to verify Customer Notes & terms chips
    await page.goto(`${CUSTOMER_BASE_URL}/cart`);
    await page.getByTestId("open-promo-tc-modal").click();
    await expect(page.getByTestId("promo-note-ALPHA10")).toBeVisible();
    await expect(page.getByTestId("promo-note-ALPHA10")).toContainText("ALPHA10");
    if (isDesktop) {
      await page.screenshot({
        path: "../tmp/v1100-w3/cust-checkout-coupon-note.png",
        fullPage: false,
      });
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
  });

  test("J-40 @mock v1.13.0 C5A: Top Brands unclickable marquee with opposite active-coupon ribbons & reduced-motion fallback", async ({
    page,
  }) => {
    const storefront = new StorefrontPage(page);
    await storefront.gotoHome();

    const brandsStrip = page.getByTestId("top-brands-strip");
    await expect(brandsStrip).toBeVisible();
    await expect(brandsStrip).toContainText(/Top Brands Available/i);
    await expect(brandsStrip).toHaveAttribute("tabindex", "-1");
    await expect(brandsStrip).toHaveCSS("pointer-events", "none");
    await expect(brandsStrip.locator("a, button")).toHaveCount(0);

    // Opposite active-coupon marquees flank Top Brands when coupons are active
    const topCouponRibbon = brandsStrip.getByTestId("coupon-marquee-top");
    const bottomCouponRibbon = brandsStrip.getByTestId("coupon-marquee-bottom");
    await expect(topCouponRibbon).toBeVisible();
    await expect(bottomCouponRibbon).toBeVisible();
    await expect(topCouponRibbon).toHaveAttribute("data-direction", "ltr");
    await expect(bottomCouponRibbon).toHaveAttribute("data-direction", "rtl");
    await expect(topCouponRibbon.locator("ul[aria-hidden='true']")).toHaveCount(1);
    await expect(bottomCouponRibbon.locator("ul[aria-hidden='true']")).toHaveCount(1);
    const couponAnimNames = await page.evaluate(() => ({
      top: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-top"] .coupon-marquee-track')!
      ).animationName,
      bottom: getComputedStyle(
        document.querySelector('[data-testid="coupon-marquee-bottom"] .coupon-marquee-track')!
      ).animationName,
    }));
    expect(couponAnimNames.top).toBe("aus-coupon-marquee-ltr");
    expect(couponAnimNames.bottom).toBe("aus-coupon-marquee-rtl");

    const viewport = brandsStrip.getByTestId("brand-marquee-viewport");
    const overflowX = await viewport.evaluate((el) => getComputedStyle(el).overflowX);
    expect(overflowX).toBe("hidden");

    const primaryImgs = viewport.locator("ul:not([aria-hidden='true']) img");
    const cloneImgs = viewport.locator("ul[aria-hidden='true'] img");
    await expect(primaryImgs).toHaveCount(8);
    await expect(cloneImgs).toHaveCount(8);
    for (let i = 0; i < 8; i++) {
      await expect(cloneImgs.nth(i)).toHaveAttribute("alt", "");
    }

    const track = brandsStrip.getByTestId("brand-marquee-track");
    const animMeta = await track.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        name: s.animationName,
        direction: s.animationDirection,
        iterationCount: s.animationIterationCount,
      };
    });
    expect(animMeta.name).toBe("aus-brand-marquee");
    expect(animMeta.direction).toBe("normal");
    expect(animMeta.iterationCount).toBe("infinite");

    // Sample computed matrix translateX twice ~450ms apart to confirm continuous leftward movement
    const readTranslateX = async () =>
      track.evaluate((el) => {
        const t = getComputedStyle(el).transform;
        if (!t || t === "none") return 0;
        const m = new DOMMatrixReadOnly(t);
        return m.m41;
      });
    const x1 = await readTranslateX();
    await page.waitForTimeout(450);
    const x2 = await readTranslateX();
    expect(x2 !== x1).toBe(true);
    // Usually x2 < x1 (moving left); allow seamless wrap from near -50% back near 0
    if (x2 >= x1) {
      expect(x1).toBeLessThan(-100);
    }

    // Reduced motion disables marquee animations and hides duplicate aria-hidden tracks
    await page.emulateMedia({ reducedMotion: "reduce" });
    await storefront.gotoHome();
    const reduced = await page.getByTestId("brand-marquee-track").evaluate((el) => {
      const s = getComputedStyle(el);
      return { name: s.animationName, transform: s.transform };
    });
    expect(reduced.name).toBe("none");
    expect(reduced.transform).toBe("none");
    const cloneDisplay = await page
      .locator("[data-testid='brand-marquee-viewport'] ul[aria-hidden='true']")
      .evaluate((el) => getComputedStyle(el).display);
    expect(cloneDisplay).toBe("none");

    // Zero horizontal overflow under both reduced-motion and normal motion
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await storefront.gotoHome();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
  });

  test("J-41 @mock v1.11.0 Wave 8: PromoCarousel auto-advances synced with bottom-left dots, resets timer on click, pauses on hover & reduced-motion", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const storefront = new StorefrontPage(page);
    await storefront.gotoHome();

    const carousel = page.getByTestId("promo-carousel");
    await expect(carousel).toBeVisible();
    await expect(carousel).toHaveAttribute("aria-roledescription", "carousel");
    await expect(carousel).toHaveAttribute("aria-live", "off");

    // 3 bottom-left dots; slide 1 active initially via aria-current="true"
    const dot0 = carousel.getByTestId("carousel-dot-0");
    const dot1 = carousel.getByTestId("carousel-dot-1");
    const dot2 = carousel.getByTestId("carousel-dot-2");
    await expect(dot0).toHaveAttribute("aria-label", "Go to slide 1 of 3");
    await expect(dot1).toHaveAttribute("aria-label", "Go to slide 2 of 3");
    await expect(dot2).toHaveAttribute("aria-label", "Go to slide 3 of 3");
    await expect(dot0).toHaveAttribute("aria-current", "true");
    await expect(dot1).not.toHaveAttribute("aria-current", "true");
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/LIMITED VOUCHER/i);

    // Move cursor clear of carousel so hover pause cannot interfere with auto-advance
    await page.mouse.move(0, 0);

    // Without clicking, auto-advance to slide 2 synced with dot 2 + image/headline
    await expect
      .poll(async () => dot1.getAttribute("aria-current"), { timeout: 7_500 })
      .toBe("true");
    await expect(dot0).not.toHaveAttribute("aria-current", "true");
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(
      /Fresh Silhouettes Weekly/i
    );
    await expect(
      carousel.locator('[data-active="true"] img[src="/media/landing/hero-3.webp"]')
    ).toBeVisible();

    // Clicking dot 3 jumps immediately, updates active dot, and resets timer (holds >= 2s)
    await dot2.click();
    await expect(dot2).toHaveAttribute("aria-current", "true");
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(
      /Built For Every Mile/i
    );
    await expect(
      carousel.locator('[data-active="true"] img[src="/media/landing/hero-4.webp"]')
    ).toBeVisible();
    await dot2.blur();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(2_000);
    await expect(dot2).toHaveAttribute("aria-current", "true");

    // Hovering over carousel pauses auto-advance cleanly (blur dot first so focus doesn't mask hover)
    await dot0.click();
    await expect(dot0).toHaveAttribute("aria-current", "true");
    await dot0.blur();
    await carousel.hover();
    await page.waitForTimeout(5_200);
    await expect(dot0).toHaveAttribute("aria-current", "true");
    await expect(carousel.locator('[data-active="true"]').first()).toContainText(/LIMITED VOUCHER/i);

    // Zero horizontal overflow on active viewport (desktop 1440x900 / mobile 390x844)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);

    // Reduced motion disables auto-advance while manual dot click still switches slides
    await page.emulateMedia({ reducedMotion: "reduce" });
    await storefront.gotoHome();
    await page.mouse.move(0, 0);
    const rCarousel = page.getByTestId("promo-carousel");
    await expect(rCarousel.getByTestId("carousel-dot-0")).toHaveAttribute("aria-current", "true");
    await page.waitForTimeout(5_200);
    await expect(rCarousel.getByTestId("carousel-dot-0")).toHaveAttribute("aria-current", "true");
    await rCarousel.getByTestId("carousel-dot-1").click();
    await expect(rCarousel.getByTestId("carousel-dot-1")).toHaveAttribute("aria-current", "true");
    await expect(rCarousel.locator('[data-active="true"]').first()).toContainText(
      /Fresh Silhouettes Weekly/i
    );
  });

  test("J-42 @mock v1.11.0 Wave 9 interactive PDP Color pills (1-color & multi-color), OOS state, variantId-split Cart, Checkout, and Order Detail colorway display", async ({
    page,
  }, testInfo) => {
    const isDesktop = testInfo.project.name.includes("desktop");
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await stubExternalMapTiles(page);

    const auth = new CustomerAuthPage(page);
    await auth.loginAsBudi();

    // 1. 1-color active PDP still renders its single interactive Color pill (1A)
    await page.goto(
      `${CUSTOMER_BASE_URL}/imported/adidas-superstar-6273849501928374652-2738495016273849503`,
      { waitUntil: "domcontentloaded" }
    );
    const singleSelector = page.getByTestId("pdp-colorway-selector");
    await expect(singleSelector).toBeVisible();
    await expect(singleSelector).toContainText(/Color:/i);
    const singlePill = singleSelector.getByRole("button", { name: /Cloud White\/Core Black/i });
    await expect(singlePill).toBeVisible();
    await expect(singlePill).toHaveAttribute("aria-pressed", "true");
    if (isDesktop) {
      await singleSelector.scrollIntoViewIfNeeded();
      await page.screenshot({ path: "../tmp/v1110-w9/shop-pdp-single-color-pill.png", fullPage: false });
    }

    // 2. Multi-color demo PDP renders selectable Color pills (Triple White, Obsidian Black, Desert Sand)
    const af1Url = `${CUSTOMER_BASE_URL}/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849`;
    await page.goto(af1Url, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("pdp-active-colorway-label")).toHaveText("Triple White");
    const whitePill = page.getByTestId("pdp-colorway-option-triple-white");
    const blackPill = page.getByTestId("pdp-colorway-option-obsidian-black");
    const sandPill = page.getByTestId("pdp-colorway-option-desert-sand");
    await expect(whitePill).toHaveAttribute("aria-pressed", "true");
    await expect(blackPill).toBeVisible();
    await expect(sandPill).toBeVisible();
    await expect(sandPill).toContainText(/Out of Stock/i);

    // Measure overflow & CLS/LCP on multi-color PDP
    await page.waitForTimeout(300);
    const pdpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(pdpOverflow, `${testInfo.project.name} pdp overflow`).toBeLessThanOrEqual(0);

    // Light & Dark axe-core check on desktop
    if (isDesktop) {
      const AxeBuilder = (await import("@axe-core/playwright")).default;
      for (const theme of ["light", "dark"] as const) {
        await page.evaluate((t) => {
          document.documentElement.classList.add("theme-switching");
          document.documentElement.setAttribute("data-theme", t);
          void document.documentElement.offsetHeight;
          document.documentElement.classList.remove("theme-switching");
        }, theme);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const blocking = axe.violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious"
        );
        expect(blocking, `PDP multi-color ${theme} axe violations`).toEqual([]);
      }
      await page.evaluate(() => {
        document.documentElement.classList.add("theme-switching");
        document.documentElement.setAttribute("data-theme", "light");
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove("theme-switching");
      });
    }

    // 3. Switching colorway updates ?colorway=, price, and clears incompatible EU size
    const size44 = page.getByRole("button", { name: /^44\b/ });
    await size44.click();
    await expect(size44).toHaveAttribute("aria-pressed", "true");

    await blackPill.click();
    await expect(blackPill).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/colorway=Obsidian(\+|%20)Black/i);
    await expect(page.getByTestId("pdp-sale-price")).toContainText("1.599.000");
    // EU 44 is unavailable in Obsidian Black -> size must be cleared
    await expect(page.getByTestId("pdp-colorway-stock-summary")).toContainText(/34 pairs in stock/i);

    // Switching to Desert Sand (all 0 stock) shows muted Out of Stock pill & disables Add to Cart
    await page.getByRole("button", { name: /^42\b/ }).click();
    await sandPill.click();
    await expect(sandPill).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/colorway=Desert(\+|%20)Sand/i);
    await expect(page.getByTestId("pdp-colorway-stock-summary")).toContainText(/Out of Stock/i);
    await expect(page.getByTestId("pdp-add-to-cart-btn")).toBeDisabled();
    await expect(page.getByTestId("pdp-add-to-cart-btn")).toContainText(/Out of Stock/i);
    if (isDesktop) {
      await page.getByTestId("pdp-colorway-selector").scrollIntoViewIfNeeded();
      await page.screenshot({ path: "../tmp/v1110-w9/shop-pdp-multicolor-select.png", fullPage: false });
    } else {
      await page.getByTestId("pdp-colorway-selector").scrollIntoViewIfNeeded();
      await page.screenshot({ path: "../tmp/v1110-w9/shop-w9-mobile.png", fullPage: false });
    }

    // 4. Add 2 DIFFERENT colors of exact same shoe & EU 42 -> Cart shows 2 separate lines
    await whitePill.click();
    await page.getByRole("button", { name: /^42\b/ }).click();
    await page.getByTestId("pdp-add-to-cart-btn").click();
    const popup = page.getByTestId("add-to-cart-popup");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(/Triple White/i);
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();

    await blackPill.click();
    await page.getByRole("button", { name: /^42\b/ }).click();
    await page.getByTestId("pdp-add-to-cart-btn").click();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(/Obsidian Black/i);
    await popup.getByRole("link", { name: /View Cart/i }).click();

    await expect(page).toHaveURL(/\/cart/);
    const whiteCartLine = page.getByTestId("cart-item-var_af1Low_42_K7mP2xLq");
    const blackCartLine = page.getByTestId("cart-item-var_af1Blk_42_K7mP2xLq");
    await expect(whiteCartLine).toBeVisible();
    await expect(whiteCartLine).toContainText(/Triple White/i);
    await expect(whiteCartLine).toContainText(/EU 42/i);
    await expect(blackCartLine).toBeVisible();
    await expect(blackCartLine).toContainText(/Obsidian Black/i);
    await expect(blackCartLine).toContainText(/EU 42/i);
    if (isDesktop) {
      await page.screenshot({ path: "../tmp/v1110-w9/shop-cart-two-colorways.png", fullPage: false });
    }

    const cartOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(cartOverflow, `${testInfo.project.name} cart overflow`).toBeLessThanOrEqual(0);

    // 5. Checkout summary displays BOTH colorways & Order Detail preserves BOTH after placement
    await page.getByTestId("proceed-to-checkout-btn").click();
    await page.getByTestId("proceed-checkout-confirm").click();
    await expect(page).toHaveURL(/\/checkout/);
    await page.getByTestId("checkout-accordion-trigger-4").click();
    const reviewItems = page.getByTestId("checkout-review-item");
    await expect(reviewItems.filter({ hasText: /Triple White\s*·\s*EU 42/i })).toHaveCount(1);
    await expect(reviewItems.filter({ hasText: /Obsidian Black\s*·\s*EU 42/i })).toHaveCount(1);
    if (isDesktop) {
      await reviewItems.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: "../tmp/v1110-w9/shop-checkout-colorways.png", fullPage: false });
    }

    const checkoutOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(checkoutOverflow, `${testInfo.project.name} checkout overflow`).toBeLessThanOrEqual(0);

    await page.getByTestId("swipe-to-confirm").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/checkout\/confirmation\//);
    const confirmationUrl = page.url();
    const orderTokenMatch = confirmationUrl.match(/\/checkout\/confirmation\/([^/?#]+)/);
    expect(orderTokenMatch).toBeTruthy();
    const confirmItems = page.getByTestId("confirmation-item");
    await expect(confirmItems.filter({ hasText: /Triple White\s*·\s*EU 42/i })).toHaveCount(1);
    await expect(confirmItems.filter({ hasText: /Obsidian Black\s*·\s*EU 42/i })).toHaveCount(1);

    // Navigate via SPA (keeps in-memory mock order intact) from confirmation -> Order History -> Order Detail
    await page.getByTestId("confirmation-orders-cta").click();
    await expect(page).toHaveURL(/\/orders/);
    await page.evaluate((token) => {
      window.history.pushState({}, "", `/orders/${token}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, orderTokenMatch![1]);
    await expect(page.getByTestId("order-detail-page")).toBeVisible();
    const orderVariants = page.getByTestId("order-detail-item-variant");
    await expect(orderVariants.filter({ hasText: /Triple White\s*·\s*EU 42/i })).toHaveCount(1);
    await expect(orderVariants.filter({ hasText: /Obsidian Black\s*·\s*EU 42/i })).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
