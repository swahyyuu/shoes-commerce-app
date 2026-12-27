import type { Locator, Page } from "@playwright/test";
import { CUSTOMER_BASE_URL } from "../urls";

export class CheckoutAndOrdersPage {
  readonly page: Page;
  readonly chatPill: Locator;
  readonly chatDraftInput: Locator;
  readonly chatSendButton: Locator;
  readonly mapContainer: Locator;
  readonly swipeToConfirmSlider: Locator;

  constructor(page: Page) {
    this.page = page;
    this.chatPill = this.page.getByTestId("chat-staff-pill");
    this.chatDraftInput = this.page.getByLabel("Chat message draft");
    this.chatSendButton = this.page.getByLabel("Send chat message");
    this.mapContainer = this.page.getByTestId("leaflet-address-map");
    this.swipeToConfirmSlider = this.page.getByTestId("swipe-to-confirm");
  }

  async openChatDrawer(): Promise<void> {
    await this.chatPill.click();
  }

  async typeChatDraft(text: string): Promise<void> {
    await this.chatDraftInput.fill(text);
  }

  async sendChat(): Promise<void> {
    await this.chatSendButton.click();
  }

  async closeChatDrawer(): Promise<void> {
    await this.page.getByRole("button", { name: "Close chat drawer" }).click();
  }

  async gotoCart(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/cart`);
  }

  async applyCoupon(code: string): Promise<void> {
    await this.page.getByLabel("Coupon code").fill(code);
    await this.page.getByRole("button", { name: "Apply", exact: true }).click();
  }

  async gotoCheckout(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/checkout`);
  }

  async moveMapPin(): Promise<string> {
    await this.mapContainer.scrollIntoViewIfNeeded();
    await this.mapContainer.waitFor({ state: "visible" });
    const box = await this.mapContainer.boundingBox();
    if (!box) throw new Error("Leaflet map container boundingBox is null");
    await this.page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.32);
    const coordsLocator = this.mapContainer
      .locator("..")
      .locator("span.font-mono-num");
    return (await coordsLocator.textContent())?.trim() ?? "";
  }

  async confirmByKeyboard(): Promise<void> {
    await this.swipeToConfirmSlider.focus();
    await this.page.keyboard.press("Enter");
  }

  async confirmBySwipe(): Promise<void> {
    await this.swipeToConfirmSlider.scrollIntoViewIfNeeded();
    const box = await this.swipeToConfirmSlider.boundingBox();
    if (!box) throw new Error("Swipe-to-Confirm slider boundingBox is null");
    const y = box.y + box.height / 2;
    await this.page.mouse.move(box.x + 24, y);
    await this.page.mouse.down();
    await this.page.mouse.move(box.x + box.width - 10, y, { steps: 12 });
    await this.page.mouse.up();
  }

  async simulatePaymentSuccess(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Simulate Successful Payment" })
      .click();
  }

  async gotoOrders(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/orders`);
  }

  async selectOrderTab(
    tab: "all" | "On-Going" | "Awaiting Payment" | "Completed" | "succeed" | "cancelled"
  ): Promise<void> {
    const label = tab === "succeed" ? "Completed" : tab;
    await this.page
      .getByRole("button", { name: new RegExp(`^${label}(\\s*\\(\\d+\\))?$`, "i") })
      .click();
  }

  async openOrder(lookupCode: string): Promise<void> {
    await this.page.getByRole("link", { name: new RegExp(lookupCode) }).click();
  }

  async cancelPendingOrder(): Promise<void> {
    await this.page.getByRole("button", { name: "Cancel Order" }).click();
  }

  async submitVerifiedReview(stars: number, comment: string): Promise<void> {
    await this.page
      .getByRole("button", { name: "Write Verified Review" })
      .click();
    await this.page
      .getByRole("dialog", { name: "Write verified review" })
      .getByRole("button", { name: `${stars} stars` })
      .click();
    await this.page
      .getByPlaceholder("Share fit, comfort, and box condition...")
      .fill(comment);
    await this.page.getByRole("button", { name: "Submit Review" }).click();
  }

  async submitReturnExchange(
    type: "Size Exchange" | "Refund",
    reason: string
  ): Promise<void> {
    await this.page
      .getByRole("button", { name: /Request 7-Day Return/i })
      .click();
    const dlg = this.page.getByRole("dialog", {
      name: "Request return or size exchange",
    });
    await dlg.getByRole("button", { name: type }).click();
    await dlg
      .getByPlaceholder(/Describe why you are requesting/i)
      .fill(reason);
    await dlg.getByRole("button", { name: "Submit Request" }).click();
  }
}
