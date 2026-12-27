import { expect, type Locator, type Page } from "@playwright/test";
import { ADMIN_BASE_URL } from "../urls";

export class GovernanceAndAnalyticsPage {
  readonly page: Page;
  readonly piiModal: Locator;
  readonly piiTokenInput: Locator;
  readonly piiTotpInput: Locator;
  readonly piiGrantSubmit: Locator;
  readonly piiActiveBanner: Locator;
  readonly piiBannerRevoke: Locator;
  readonly confirmInput: Locator;
  readonly confirmSubmit: Locator;

  constructor(page: Page) {
    this.page = page;
    this.piiModal = this.page.getByTestId("pii-break-glass-modal");
    this.piiTokenInput = this.page.getByTestId("pii-token-input");
    this.piiTotpInput = this.page.getByTestId("pii-totp-input");
    this.piiGrantSubmit = this.page.getByTestId("pii-grant-submit");
    this.piiActiveBanner = this.page.getByTestId("pii-active-banner");
    this.piiBannerRevoke = this.page.getByTestId("pii-banner-revoke");
    this.confirmInput = this.page.getByTestId("typed-confirm-input");
    this.confirmSubmit = this.page.getByTestId("typed-confirm-submit");
  }

  async gotoAnalytics(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/analytics`);
  }

  async gotoReports(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/reports`);
  }

  async exportReport(format: "csv" | "pdf" | "html"): Promise<void> {
    await this.page.getByTestId("reports-generate-export-btn").click();
    await this.page.getByTestId(`reports-generate-export-btn-${format}`).click();
  }

  async gotoStaff(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/staff`);
  }

  async provisionOrdinaryAdmin(name: string, email: string): Promise<void> {
    await this.page.getByTestId("staff-add-link").click();
    await expect(this.page).toHaveURL(/\/admin\/staff\/new$/);
    await this.page.getByTestId("add-staff-name-input").fill(name);
    const derivedUser = email.split("@")[0]?.replace(/[^a-z0-9._-]/gi, "") || "newstaff";
    await this.page.getByTestId("add-staff-username-input").fill(derivedUser);
    await this.page.getByTestId("add-staff-email-input").fill(email);
    await this.page.getByTestId("add-staff-send-otp-btn").click();
    await this.page.getByTestId("add-staff-otp-input").fill("123456");
    await this.page.getByTestId("add-staff-password-input").fill("StaffW5!Strong2026");
    await this.page.getByTestId("add-staff-submit-btn").click();
    await this.confirmInput.fill("wrong@aus.local");
    await expect(this.confirmSubmit).toBeDisabled();
    await this.confirmInput.fill(email.toLowerCase());
    await expect(this.confirmSubmit).toBeEnabled();
    await this.confirmSubmit.click();
    await expect(this.page).toHaveURL(/\/admin\/staff$/);
  }

  async gotoAudit(scope: "orders" | "products" | "all"): Promise<void> {
    const target =
      scope === "all" ? "/dev/audit" : `/admin/audit/${scope}`;
    await this.page.goto(`${ADMIN_BASE_URL}${target}`);
  }

  async gotoDevFees(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/dev/fees`);
  }

  async updateServiceFee(
    value: string,
    wrongToken: string,
    exactToken: string
  ): Promise<void> {
    await this.page.getByLabel("Service Charge Value").fill(value);
    await this.page
      .getByRole("button", { name: /Save Fee Config/i })
      .first()
      .click();
    await this.confirmInput.fill(wrongToken);
    await expect(this.confirmSubmit).toBeDisabled();
    await this.confirmInput.fill(exactToken);
    await expect(this.confirmSubmit).toBeEnabled();
    await this.confirmSubmit.click();
  }

  async gotoDevCustomers(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/dev/customers`);
  }

  async grantPiiBreakGlass(opts: {
    fromPendingRequest: boolean;
    scope?: "Single Customer" | "Full Directory";
    token: string;
    totp: string;
  }): Promise<void> {
    if (opts.fromPendingRequest) {
      await this.page
        .getByRole("button", { name: /Review & 3-Step Unlock/i })
        .first()
        .click();
    } else {
      await this.page.getByTestId("open-pii-break-glass").click();
    }
    await expect(this.piiModal).toBeVisible();
    if (opts.scope) {
      await this.piiModal
        .getByRole("button", { name: new RegExp(opts.scope) })
        .click();
    }
    await this.piiModal
      .getByRole("button", { name: "Continue to Step 2" })
      .click();
    await this.piiTokenInput.fill("grant-pii-access");
    await expect(
      this.piiModal.getByRole("button", { name: "Continue to TOTP" })
    ).toBeDisabled();
    await this.piiTokenInput.fill(opts.token);
    await this.piiModal
      .getByRole("button", { name: "Continue to TOTP" })
      .click();
    await this.piiTotpInput.fill(opts.totp);
    await expect(this.piiGrantSubmit).toBeEnabled();
    await this.piiGrantSubmit.click();
  }

  async revokePiiFromBanner(): Promise<void> {
    await this.piiBannerRevoke.click();
  }
}
