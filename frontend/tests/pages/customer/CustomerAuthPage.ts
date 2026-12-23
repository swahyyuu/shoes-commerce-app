import type { Locator, Page } from "@playwright/test";
import { CUSTOMER_BASE_URL } from "../urls";

export class CustomerAuthPage {
  readonly page: Page;
  readonly otpInput: Locator;
  readonly loginEmailInput: Locator;
  readonly loginPasswordInput: Locator;
  readonly loginPinInput: Locator;
  readonly loginContinueButton: Locator;
  readonly loginSubmitButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.otpInput = this.page.getByLabel("6-Digit OTP Code");
    this.loginEmailInput = this.page.getByLabel("Email Address");
    this.loginPasswordInput = this.page.getByLabel("Password", { exact: true });
    this.loginPinInput = this.page.getByLabel("6-Digit Security PIN");
    this.loginContinueButton = this.page.getByRole("button", { name: "Continue", exact: true });
    this.loginSubmitButton = this.page.getByRole("button", { name: /Verify PIN & Sign In/i });
  }

  async gotoRegister(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/register`);
  }

  async registerStep1Email(email: string): Promise<void> {
    await this.page.getByLabel("Email Address").fill(email);
    await this.page.getByRole("button", { name: "Send Verification Code" }).click();
  }

  async registerStep2Otp(code: string): Promise<void> {
    await this.page.getByLabel("6-Digit Email Verification Code").fill(code);
    await this.page.getByRole("button", { name: "Verify Code" }).click();
  }

  async registerStep3Details(input: {
    fullName: string;
    password: string;
    confirmPassword: string;
    acceptTerms: boolean;
  }): Promise<void> {
    await this.page.getByLabel("Full Name").fill(input.fullName);
    await this.page.getByLabel("Password", { exact: true }).fill(input.password);
    await this.page.getByLabel("Confirm Password", { exact: true }).fill(input.confirmPassword);
    const checkbox = this.page.getByRole("checkbox");
    if (input.acceptTerms) await checkbox.check();
    else await checkbox.uncheck();
    await this.page.getByRole("button", { name: "Create Account" }).click();
  }

  async submitOtp(code: string): Promise<void> {
    await this.otpInput.fill(code);
    await this.page.getByRole("button", { name: /Verify & Continue/i }).click();
  }

  async gotoLogin(next?: string): Promise<void> {
    const qs = next ? `?next=${encodeURIComponent(next)}` : "";
    await this.page.goto(`${CUSTOMER_BASE_URL}/login${qs}`);
  }

  async submitPasswordStep(email: string, password = "CustLocal!Pass2026"): Promise<void> {
    await this.loginEmailInput.fill(email);
    await this.loginPasswordInput.fill(password);
    await this.loginContinueButton.click();
  }

  async submitPinStep(pin: string): Promise<void> {
    await this.loginPinInput.fill(pin);
    await this.loginSubmitButton.click();
  }

  async submitPinLogin(input: {
    email: string;
    password?: string;
    pin: string;
  }): Promise<void> {
    await this.loginPasswordInput.or(this.loginPinInput).first().waitFor({ state: "visible" });
    if (await this.loginPasswordInput.isVisible()) {
      await this.submitPasswordStep(input.email, input.password ?? "CustLocal!Pass2026");
    }
    await this.submitPinStep(input.pin);
  }

  async loginAsBudi(next?: string): Promise<void> {
    await this.gotoLogin(next);
    await this.submitPinLogin({
      email: "budi@aus.local",
      password: "CustLocal!Pass2026", // gitleaks:allow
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
