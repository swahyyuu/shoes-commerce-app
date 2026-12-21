import { expect, type Page } from "@playwright/test";

export const CUSTOMER_BASE_URL =
  process.env.AUS_CUSTOMER_URL ?? "http://127.0.0.1:4173";
export const ADMIN_BASE_URL =
  process.env.AUS_ADMIN_URL ?? "http://127.0.0.1:4174";

const TRANSPARENT_PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

const SENSITIVE_KEY_PATTERN =
  /(pin|otp|totp|password|passwd|token|cookie|secret|backup.?code|cvv|pan)/i;

const RAW_SANDBOX_SECRETS = ["482917", "AusStaff!2026", "AUS9-2K4M"] as const;

export async function stubExternalMapTiles(page: Page): Promise<void> {
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/png",
      body: TRANSPARENT_PNG_1X1,
    })
  );
}

export async function assertZeroSensitiveStorage(page: Page): Promise<void> {
  const snapshot = await page.evaluate(() => {
    const collect = (storage: Storage) => {
      const entries: Array<[string, string]> = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key !== null) {
          entries.push([key, storage.getItem(key) ?? ""]);
        }
      }
      return entries;
    };
    return {
      local: collect(window.localStorage),
      session: collect(window.sessionStorage),
    };
  });

  for (const [scope, entries] of Object.entries(snapshot)) {
    for (const [key, value] of entries) {
      expect(
        SENSITIVE_KEY_PATTERN.test(key),
        `Sensitive storage key found in ${scope}: ${key}`
      ).toBe(false);
      for (const secret of RAW_SANDBOX_SECRETS) {
        expect(
          value.includes(secret),
          `Raw sandbox secret leaked in ${scope} key "${key}"`
        ).toBe(false);
      }
    }
  }
}
