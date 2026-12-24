import { expect, type Locator, type Page } from "@playwright/test";
import { ADMIN_BASE_URL } from "../urls";

export class StaffAuthAndShellPage {
  readonly page: Page;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly totpInput: Locator;
  readonly submitButton: Locator;
  readonly roleBadge: Locator;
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
    this.roleBadge = this.page.getByTestId("role-badge-readonly");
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

  private totpSeq = 0;

  /**
   * R1: Client-side role dropdown removed — switching roles requires real sign-out + sign-in.
   * Uses a fresh 6-digit TOTP code each call so in-SPA TOTP replay protection remains enforced.
   */
  async switchRole(
    role: "ordinary_admin" | "admin_manager" | "developer",
    returnPath?: string
  ): Promise<void> {
    const emailByRole = {
      ordinary_admin: "staff1@aus.local",
      admin_manager: "manager@aus.local",
      developer: "dev@aus.local",
    } as const;
    this.totpSeq += 1;
    const freshTotp = String(510000 + this.totpSeq);
    await this.signOut();
    await expect(this.emailInput).toBeVisible();
    await this.loginAs(emailByRole[role], freshTotp);
    await expect(this.roleBadge).toBeVisible();
    if (returnPath) {
      await this.page.evaluate((path) => {
        window.history.pushState({}, "", path);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, returnPath);
    }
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
    const openNavBtn = this.page.getByRole("button", { name: "Open navigation" });
    if (await openNavBtn.isVisible()) {
      await openNavBtn.click();
    }
    const signOutBtn = this.page.getByTestId("staff-signout-btn");
    await signOutBtn.last().click();
  }
}
