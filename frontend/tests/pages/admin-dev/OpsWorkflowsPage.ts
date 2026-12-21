import { expect, type Locator, type Page } from "@playwright/test";
import { ADMIN_BASE_URL } from "../urls";

export class OpsWorkflowsPage {
  readonly page: Page;
  readonly bucketDropdown: Locator;
  readonly onlineStaffPanel: Locator;
  readonly confirmInput: Locator;
  readonly confirmSubmit: Locator;

  constructor(page: Page) {
    this.page = page;
    this.bucketDropdown = this.page.getByTestId("dashboard-status-dropdown");
    this.onlineStaffPanel = this.page.getByTestId("online-staff-panel");
    this.confirmInput = this.page.getByTestId("typed-confirm-input");
    this.confirmSubmit = this.page.getByTestId("typed-confirm-submit");
  }

  async gotoDashboard(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/dashboard`);
  }

  async selectOrderBucket(bucket: string): Promise<void> {
    await this.bucketDropdown.selectOption(bucket);
  }

  async openKpiTooltip(title: string): Promise<Locator> {
    const btn = this.page.getByRole("button", { name: `About ${title}` });
    await btn.click();
    return this.page.getByRole("tooltip");
  }

  async gotoOrders(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/orders`);
  }

  async openOrderDrawer(lookupCode: string): Promise<void> {
    await this.page.getByTestId(`order-row-${lookupCode}`).click();
  }

  async openFullOrderFromDrawer(): Promise<void> {
    await this.page.getByRole("link", { name: /Open Full Order/i }).click();
  }

  async toggleShippingLabel(): Promise<void> {
    await this.page
      .getByRole("button", { name: /Shipping Label/i })
      .click();
  }

  async gotoProducts(): Promise<void> {
    await this.page.goto(`${ADMIN_BASE_URL}/admin/products`);
  }

  async openAddProductForm(): Promise<void> {
    await this.page.getByRole("button", { name: "Add Product" }).click();
  }

  async fillProductDraftName(name: string, sku?: string): Promise<void> {
    await this.page.getByTestId("product-draft-name").fill(name);
    if (sku !== undefined) {
      await this.page.getByLabel("SKU Base Code").fill(sku);
    }
  }

  async openBulkCsv(): Promise<void> {
    await this.page.getByRole("button", { name: "Bulk CSV Import" }).click();
  }

  async loadValidCsvSample(): Promise<void> {
    await this.page.getByRole("button", { name: "Load Valid Sample" }).click();
  }

  async loadMalformedCsvSample(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Load Malformed Sample" })
      .click();
  }

  async verifyTypedModalBlocksAndCommits(
    wrongToken: string,
    exactToken: string
  ): Promise<void> {
    await this.confirmInput.fill(wrongToken);
    await expect(this.confirmSubmit).toBeDisabled();
    await this.confirmInput.fill(exactToken);
    await expect(this.confirmSubmit).toBeEnabled();
    await this.confirmSubmit.click();
  }
}
