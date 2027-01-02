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
      `[J-53 AXE-FAIL] ${label} (${theme}):`,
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

test.describe("Customer Account Security Forgot / Reset PIN E2E (J-53 [FR-add-C8])", () => {
  test("J-53 @mock [FR-add-C8] guest guard, zero type=number on PIN/OTP inputs, password + Email OTP happy path + account_security alert, 409 replay & 429 lockout UI errors, 0px overflow & WCAG AA Light/Dark", async ({
    page,
  }, testInfo) => {
    const auth = new CustomerAuthPage(page);

    // 1. Guest guard on /settings/privacy
    await page.goto(`${CUSTOMER_BASE_URL}/settings/privacy`);
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fprivacy/);

    // 2. Authenticate as Budi -> lands on Settings & Privacy (Account Security)
    await auth.submitPinLogin({
      email: "budi@aus.local",
      password: MOCK_PASSWORD,
      pin: "482917",
    });
    await expect(page).toHaveURL(/\/settings\/privacy/);
    await expect(page.getByTestId("account-security-pin-section")).toBeVisible();
    await expect(page.getByTestId("customer-notification-badge")).toHaveText("6");

    // 3. Open Forgot / Reset PIN flow -> verify instant mount (transition-none)
    await page.getByTestId("open-reset-pin-btn").click();
    const panel = page.getByTestId("reset-pin-panel");
    await expect(panel).toBeVisible();
    const panelTp = await panel.evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(panelTp).toBe("none");

    // 4. Untouched password check: padded password must NOT match
    const pwInput = page.getByTestId("reset-pin-current-password");
    await pwInput.fill(` ${MOCK_PASSWORD} `);
    await page.getByTestId("reset-pin-request-btn").click();
    await expect(page.getByTestId("reset-pin-error")).toHaveAttribute(
      "data-error-code",
      "INVALID_PASSWORD"
    );

    // 5. Submit valid current password -> advances to Step 2 (OTP + New PIN + Confirm PIN)
    await pwInput.fill(MOCK_PASSWORD);
    await page.getByTestId("reset-pin-request-btn").click();

    const otpInput = page.getByTestId("reset-pin-otp-input");
    const newPinInput = page.getByTestId("reset-pin-new-pin-input");
    const confirmPinInput = page.getByTestId("reset-pin-confirm-pin-input");
    await expect(otpInput).toBeVisible();
    await expect(newPinInput).toBeVisible();
    await expect(confirmPinInput).toBeVisible();

    // 6. Confirm ZERO type="number" and strict inputMode="numeric" + maxLength="6" on OTP/PIN inputs
    for (const field of [otpInput, newPinInput, confirmPinInput]) {
      const attrs = await field.evaluate((el) => ({
        type: el.getAttribute("type"),
        inputMode: el.getAttribute("inputmode"),
        maxLength: el.getAttribute("maxlength"),
      }));
      expect(attrs.type).not.toBe("number");
      expect(attrs.inputMode).toBe("numeric");
      expect(attrs.maxLength).toBe("6");
    }

    // 7. Light & Dark WCAG 2.1 AA + 0px overflow on Step 2 form
    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(page, `Reset PIN Step 2 light (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Reset PIN Step 2 (${testInfo.project.name})`, "light");

    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(page, `Reset PIN Step 2 dark (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Reset PIN Step 2 (${testInfo.project.name})`, "dark");
    await setTheme(page, "light");

    // 8. Validation error on mismatched confirm PIN
    await otpInput.fill("739184");
    await newPinInput.fill("619482");
    await confirmPinInput.fill("619483");
    await page.getByTestId("reset-pin-confirm-btn").click();
    await expect(page.getByTestId("reset-pin-error")).toContainText("do not match");

    // 9. Happy path confirmation -> success state + account_security notification increments bell badge (6 -> 7)
    await confirmPinInput.fill("619482");
    await page.getByTestId("reset-pin-confirm-btn").click();
    await expect(page.getByTestId("reset-pin-success")).toBeVisible();
    await expect(page.getByTestId("customer-notification-badge")).toHaveText("7");

    // 10. 409 Conflict replay UI error: request fresh flow and submit previously-used OTP (739184)
    await page.getByTestId("reset-pin-again-btn").click();
    await page.getByTestId("reset-pin-current-password").fill(MOCK_PASSWORD);
    await page.getByTestId("reset-pin-request-btn").click();
    await expect(otpInput).toBeVisible();

    await otpInput.fill("739184");
    await newPinInput.fill("748291");
    await confirmPinInput.fill("748291");
    await page.getByTestId("reset-pin-confirm-btn").click();
    await expect(page.getByTestId("reset-pin-error")).toHaveAttribute(
      "data-error-code",
      "OTP_ALREADY_USED"
    );
    await expect(page.getByTestId("reset-pin-error")).toContainText("already been used");

    // 11. 429 Lockout UI error after 5 failed OTP attempts
    for (let attempt = 1; attempt <= 5; attempt++) {
      await otpInput.fill(`00000${attempt}`);
      await page.getByTestId("reset-pin-confirm-btn").click();
    }
    await expect(page.getByTestId("reset-pin-lockout-banner")).toBeVisible();
    await expect(page.getByTestId("reset-pin-lockout-banner")).toContainText("HTTP 429");
    await expect(page.getByTestId("reset-pin-lockout-timer")).toHaveText(/\d{2}:\d{2}/);
    await expect(page.getByTestId("reset-pin-confirm-btn")).toBeDisabled();

    // 12. Verify 0px overflow & WCAG AA in Light/Dark with lockout banner active
    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(page, `Reset PIN lockout light (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Reset PIN lockout (${testInfo.project.name})`, "light");

    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(page, `Reset PIN lockout dark (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Reset PIN lockout (${testInfo.project.name})`, "dark");
    await setTheme(page, "light");
  });
});
