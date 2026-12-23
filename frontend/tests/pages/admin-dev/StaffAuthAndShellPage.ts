import type { Locator, Page } from "@playwright/test";
import { ADMIN_BASE_URL } from "../urls";

export class StaffAuthAndShellPage {
  readonly page: Page;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly totpInput: Locator;
  readonly submitButton: Locator;
  readonly roleSelect: Locator;
  readonly idleTrigger: Locator;
  readonly staySignedInButton: Locator;
  readonly expireSessionButton: Locator;
  readonly themeToggle: Locator;

  constructor(page: Page) {
    this.page = page;
    this.emailInput = this.page.getByTestId("staff-login-email");
    this.passwordInput = this.page.getByTestId("staff-login-password");
    this.totpInput = this.page.getByTestId("staff-login-totp");
    this.submitButton = this.page.getByTestId("staff-login-submit");
    this.roleSelect = this.page.getByTestId("role-preview-select");
    this.idleTrigger = this.page.getByTestId("simulate-idle-warning");
    this.staySignedInButton = this.page.getByTestId("idle-stay-signed-in");
    this.expireSessionButton = this.page.getByTestId("idle-expire-now");
    this.themeToggle = this.page.getByTestId("theme-toggle");
  }

  async gotoLogin(next?: string): Promise<void> {
    const qs = next ? `?next=${encodeURIComponent(next)}` : "";
    await this.page.goto(`${ADMIN_BASE_URL}/admin/login${qs}`);
  }

  async loginAs(
    email: string,
    totp?: string,
    password = "AusStaff!2026"
  ): Promise<void> {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
    if (totp) {
      await this.totpInput.waitFor({ state: "visible" });
      await this.totpInput.fill(totp);
      await this.page.getByTestId("staff-login-totp-submit").click();
    }
  }

  async switchRole(
    role: "ordinary_admin" | "admin_manager" | "developer"
  ): Promise<void> {
    await this.roleSelect.selectOption(role);
  }

  async triggerIdleWarning(): Promise<void> {
    await this.idleTrigger.click();
  }

  async staySignedIn(): Promise<void> {
    await this.staySignedInButton.click();
  }

  async expireSessionNow(): Promise<void> {
    await this.expireSessionButton.click();
  }

  async toggleTheme(): Promise<void> {
    await this.themeToggle.first().click();
  }

  async signOut(): Promise<void> {
    const signOutBtn = this.page.getByTestId("staff-signout-btn");
    if (!(await signOutBtn.first().isVisible())) {
      await this.page.getByRole("button", { name: "Open navigation" }).click();
    }
    await signOutBtn.last().click();
  }
}
