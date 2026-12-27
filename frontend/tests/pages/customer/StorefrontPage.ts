import type { Locator, Page } from "@playwright/test";
import { CUSTOMER_BASE_URL } from "../urls";

export class StorefrontPage {
  readonly page: Page;
  readonly searchTrigger: Locator;
  readonly mobileMenuButton: Locator;
  readonly themeToggle: Locator;

  constructor(page: Page) {
    this.page = page;
    this.searchTrigger = this.page.getByTestId("navbar-search-trigger");
    this.mobileMenuButton = this.page.getByRole("button", {
      name: "Open navigation menu",
    });
    this.themeToggle = this.page.getByTestId("theme-toggle");
  }

  async gotoHome(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/`);
  }

  async gotoCatalog(query = ""): Promise<void> {
    const qs = query ? (query.startsWith("?") ? query : `?${query}`) : "";
    await this.page.goto(`${CUSTOMER_BASE_URL}/catalog${qs}`);
  }

  async gotoProductPath(productPath: string): Promise<void> {
    const clean = productPath.startsWith("/") ? productPath : `/${productPath}`;
    await this.page.goto(`${CUSTOMER_BASE_URL}${clean}`);
  }

  async openQuickSearch(term = ""): Promise<void> {
    const desktopInput = this.page.getByTestId("navbar-search-trigger");
    const mobileInput = this.page.getByLabel("Search sneakers mobile");
    const target = (await desktopInput.isVisible()) ? desktopInput : mobileInput;
    await target.click();
    await target.fill(term);
  }

  async filterCatalog(opts: {
    q?: string;
    origin?: string;
    gender?: string;
    sizeEu?: string;
  }): Promise<void> {
    if (opts.q !== undefined) {
      await this.page.getByLabel("Filter brand or model").fill(opts.q);
      await this.page.waitForURL(new RegExp(`q=${encodeURIComponent(opts.q)}`));
    }
    const originSelect = this.page.getByLabel("Filter by origin");
    const mobileFilterBtn = this.page.getByRole("button", { name: /^Filters/ });
    if (opts.origin !== undefined || opts.gender !== undefined || opts.sizeEu !== undefined) {
      await originSelect.or(mobileFilterBtn).first().waitFor({ state: "visible" });
    }
    const needDrawer =
      (opts.origin !== undefined || opts.gender !== undefined || opts.sizeEu !== undefined) &&
      (await mobileFilterBtn.isVisible());
    if (needDrawer) {
      await mobileFilterBtn.click();
    }
    if (opts.origin !== undefined) {
      await this.page.getByLabel("Filter by origin").selectOption(opts.origin);
    }
    if (opts.gender !== undefined) {
      await this.page.getByLabel("Filter by gender").selectOption(opts.gender);
    }
    if (opts.sizeEu !== undefined) {
      await this.page.getByLabel("Filter by EU size").selectOption(opts.sizeEu);
    }
    if (opts.origin !== undefined || opts.gender !== undefined || opts.sizeEu !== undefined) {
      await this.page.getByTestId("catalog-apply-filters").click();
      if (opts.origin !== undefined) {
        await this.page.waitForURL(new RegExp(`origin=${opts.origin}`));
      }
      if (opts.gender !== undefined) {
        await this.page.waitForURL(new RegExp(`gender=${opts.gender}`));
      }
      if (opts.sizeEu !== undefined) {
        await this.page.waitForURL(new RegExp(`sizeEu=${opts.sizeEu}`));
      }
    }
  }

  async toggleTheme(): Promise<void> {
    if (await this.themeToggle.first().isVisible()) {
      await this.themeToggle.first().click();
      return;
    }
    const prevUrl = this.page.url();
    await this.page.goto(`${CUSTOMER_BASE_URL}/settings/appearance`);
    await this.themeToggle.first().waitFor({ state: "visible" });
    await this.themeToggle.first().click();
    if (prevUrl.startsWith(CUSTOMER_BASE_URL)) {
      await this.page.goto(prevUrl);
    }
  }

  async gotoHelp(): Promise<void> {
    await this.page.goto(`${CUSTOMER_BASE_URL}/help`);
  }

  async filterHelp(query: string, category?: string): Promise<void> {
    const faqTab = this.page.getByTestId("support-tab-faq");
    await faqTab.waitFor({ state: "visible" });
    await faqTab.click();
    await this.page.getByLabel("Search FAQ").fill(query);
    if (category) {
      await this.page.getByLabel("Filter FAQ category").selectOption(category);
    }
  }

  async submitSupportTicket(input: {
    subject: string;
    message: string;
    orderCode?: string;
  }): Promise<void> {
    const targetUrl = input.orderCode
      ? `${CUSTOMER_BASE_URL}/account/support/new?orderCode=${encodeURIComponent(input.orderCode)}`
      : `${CUSTOMER_BASE_URL}/account/support/new`;
    await this.page.goto(targetUrl);
    await this.page.getByTestId("ticket-subject-input").fill(input.subject);
    await this.page.getByTestId("ticket-message-input").fill(input.message);
    await this.page.getByTestId("ticket-submit-btn").click();
  }
}
