import type { Locator, Page } from "@playwright/test";
import { CUSTOMER_BASE_URL } from "../urls";

export class CustomerAuthPage {
  readonly page: Page;
  readonly otpInput: Locator;
  readonly loginEmailInput: Locator;
  readonly loginPinInput: Locator;
  readonly loginSubmitButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.otpInput = this.page.getByLabel("6-digit OTP code");
    this.loginEmailInput = this.page.getByLabel("Email Address");
    this.loginPinInput = this.page.getByLabel("6-Digit Customer PIN");
    this.loginSubmitButton = this.page.getByRole("button", {
      name: "Sign In with PIN",
    });
  }

  async gotoRegister(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/register`);
  }

  async fillAndSubmitRegister(input: {
    fullName: string;
    email: string;
    phone: string;
    channel?: "email" | "sms" | "whatsapp";
    acceptTerms: boolean;
  }): Promise<void> {
    await this.page.getByLabel("Full Name").fill(input.fullName);
    await this.page.getByLabel("Email Address").fill(input.email);
    await this.page.getByLabel("Indonesian Mobile Number").fill(input.phone);
    if (input.channel) {
      const label =
        input.channel === "whatsapp" ? "WhatsApp" : input.channel.toUpperCase();
      await this.page.getByRole("button", { name: label, exact: true }).click();
    }
    const checkbox = this.page.getByRole("checkbox");
    if (input.acceptTerms) {
      await checkbox.check();
    } else {
      await checkbox.uncheck();
    }
    await this.page.getByRole("button", { name: "Send 6-Digit OTP" }).click();
  }

  async submitOtp(code: string): Promise<void> {
    await this.otpInput.fill(code);
    await this.page.getByRole("button", { name: /Verify & Continue/i }).click();
  }

  async gotoLogin(next?: string): Promise<void> {
    const qs = next ? `?next=${encodeURIComponent(next)}` : "";
    await this.page.goto(`${CUSTOMER_BASE_URL}/login${qs}`);
  }

  async submitPinLogin(input: {
    email: string;
    pin: string;
    forceDormant?: boolean;
  }): Promise<void> {
    await this.loginEmailInput.fill(input.email);
    await this.loginPinInput.fill(input.pin);
    if (input.forceDormant !== undefined) {
      const dormantBox = this.page.getByRole("checkbox");
      if (input.forceDormant) await dormantBox.check();
      else await dormantBox.uncheck();
    }
    await this.loginSubmitButton.click();
  }

  async loginAsBudi(next?: string): Promise<void> {
    await this.gotoLogin(next);
    await this.submitPinLogin({
      email: "budi@aus.local",
      pin: "482917",
    });
  }

  async gotoSettings(
    tab: "profile" | "addresses" | "appearance" | "security" | "privacy"
  ): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/settings/${tab}`);
  }

  async revokeOtherDevice(): Promise<void> {
    await this.page.getByRole("button", { name: "Revoke Device" }).first().click();
  }

  async triggerDataExport(format: "json" | "csv"): Promise<void> {
    const label = format === "json" ? /Export JSON/i : /Export CSV/i;
    await this.page.getByRole("button", { name: label }).click();
  }

  async attemptAccountDelete(phrase: string): Promise<void> {
    await this.page.getByLabel("Confirm account deletion phrase").fill(phrase);
    await this.page.getByRole("button", { name: "Delete Account" }).click();
  }
}
