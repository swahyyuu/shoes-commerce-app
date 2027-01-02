import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CustomerAuthPage } from "../../pages/customer/CustomerAuthPage";
import { CUSTOMER_BASE_URL } from "../../pages/urls";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const AF1_PDP_URL = `${CUSTOMER_BASE_URL}/imported/nike-air-force-1-low-9018273645102938475-5162738495016273849`;
const SUPERSTAR_PDP_URL = `${CUSTOMER_BASE_URL}/imported/adidas-superstar-6273849501928374652-2738495016273849503`;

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
      `[J-54 AXE-FAIL] ${label} (${theme}):`,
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

test.describe("Customer Product-Specific Auto-Chat Reply E2E (J-54 [BUG-C9])", () => {
  test("J-54 @mock [BUG-C9] forwards PDP productId + colorway, renders Auto-Reply instantly without reload, suppresses duplicate same-product within 24h, fires 2nd product override, 0px overflow & WCAG AA Light/Dark", async ({
    page,
  }, testInfo) => {
    const auth = new CustomerAuthPage(page);

    // 1. Guest clicking PDP Chat Admin is redirected to /login
    await page.goto(AF1_PDP_URL, { waitUntil: "domcontentloaded" });
    await page.getByTestId("pdp-chat-admin-btn").click();
    await expect(page).toHaveURL(/\/login\?next=/);

    // 2. Authenticate as Budi -> navigate to AF1 PDP & select Obsidian Black colorway
    await auth.loginAsBudi();
    await page.goto(AF1_PDP_URL, { waitUntil: "domcontentloaded" });
    await page.getByTestId("pdp-colorway-option-obsidian-black").click();
    await expect(page.getByTestId("pdp-active-colorway-label")).toHaveText("Obsidian Black");

    // 3. Click PDP "Chat Admin" -> drawer opens with forwarded product + selected colorway
    await page.getByTestId("pdp-chat-admin-btn").click();
    const drawer = page.getByRole("dialog", { name: "Chat Admin" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("chat-drawer-context-product")).toContainText(
      /Air Force 1 Low Style/i
    );
    await expect(drawer.getByTestId("chat-drawer-context-colorway")).toContainText(
      "Obsidian Black"
    );

    // 4. Send inquiry #1 -> Auto-Reply renders IMMEDIATELY without reload with product override & colorway
    const draftInput = drawer.getByLabel("Chat message draft");
    const sendBtn = drawer.getByRole("button", { name: "Send chat message" });
    await draftInput.fill("Is EU 42 available in Obsidian Black?");
    await sendBtn.click();

    const autoBubbles = drawer.getByTestId("shop-chat-auto-reply-bubble");
    await expect(autoBubbles).toHaveCount(1);
    await expect(autoBubbles.first()).toContainText("Auto-Reply");
    await expect(autoBubbles.first()).toContainText("Obsidian Black");
    await expect(autoBubbles.first()).toContainText(/flagship classic/i);

    // 5. Light & Dark WCAG 2.1 AA + 0px horizontal overflow on open Chat Drawer
    await setTheme(page, "light");
    await assertZeroHorizontalOverflow(page, `Chat Drawer light (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Chat Drawer (${testInfo.project.name})`, "light");

    await setTheme(page, "dark");
    await assertZeroHorizontalOverflow(page, `Chat Drawer dark (${testInfo.project.name})`);
    await assertZeroSeriousAxe(page, `Chat Drawer (${testInfo.project.name})`, "dark");
    await setTheme(page, "light");

    // 6. Follow-up message #2 for SAME product within 24h stays suppressed (count remains 1)
    await draftInput.fill("Also does it run true to size?");
    await sendBtn.click();
    await expect(drawer.getByText("Also does it run true to size?")).toBeVisible();
    await expect(autoBubbles).toHaveCount(1);

    // 7. Close drawer, switch to 2nd PDP (Adidas Superstar), click Chat Admin -> fires 2nd product override instantly
    await drawer.getByRole("button", { name: "Close chat drawer" }).click();
    await expect(drawer).toBeHidden();

    await page.goto(SUPERSTAR_PDP_URL, { waitUntil: "domcontentloaded" });
    await page.getByTestId("pdp-chat-admin-btn").click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("chat-drawer-context-product")).toContainText(/Superstar/i);
    await expect(drawer.getByTestId("chat-drawer-context-colorway")).toContainText(
      /Cloud White\/Core Black/i
    );

    await draftInput.fill("Does Superstar fit slightly wide?");
    await sendBtn.click();
    await expect(autoBubbles).toHaveCount(1);
    await expect(autoBubbles.first()).toContainText("Auto-Reply");
    await expect(autoBubbles.first()).toContainText(/Cloud White\/Core Black/i);
    await expect(autoBubbles.first()).toContainText(/Ships double-boxed from Jakarta/i);

    // 8. Close drawer -> reopen via floating pill -> verify Superstar thread & /chat via SPA link
    //    Confirms deduplicated single Auto-Reply persists across thread switches & /chat view
    await drawer.getByRole("button", { name: "Close chat drawer" }).click();
    await expect(drawer).toBeHidden();

    await page.getByTestId("chat-staff-pill").click();
    await expect(drawer.getByTestId("chat-drawer-open-list")).toBeVisible();
    await drawer
      .getByTestId("chat-drawer-open-list")
      .getByRole("button", { name: /Superstar/i })
      .first()
      .click();
    await expect(drawer.getByTestId("shop-chat-auto-reply-bubble")).toHaveCount(1);
    await expect(drawer.getByTestId("shop-chat-auto-reply-bubble")).toContainText(
      /Cloud White\/Core Black/i
    );

    await drawer.getByTestId("chat-drawer-back").click();
    await drawer.getByRole("link", { name: /Open Product Live Chat/i }).click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByTestId("chat-questions-list")).toBeVisible();
    await page
      .getByTestId("chat-questions-list")
      .getByRole("button", { name: /Superstar/i })
      .first()
      .click();
    await expect(page.getByTestId("shop-chat-auto-reply-bubble")).toHaveCount(1);
    await expect(page.getByTestId("shop-chat-auto-reply-bubble")).toContainText(
      /Ships double-boxed from Jakarta/i
    );
    await assertZeroHorizontalOverflow(page, `/chat thread light (${testInfo.project.name})`);
  });
});
