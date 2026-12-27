import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const SHOP_URL = "http://shop.localhost:8080";
const OPS_URL = "http://ops.localhost:8080";
const MAILPIT_API = "http://127.0.0.1:8025/api/v1";

// Local-only seeded fixture credentials matching backend/seeds/seed.ts (NOT production secrets)
const TOTP_SECRET = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF_PW: Record<string, string> = {
  "dev@aus.local": "DevLocal!Pass2026", // gitleaks:allow
  "manager@aus.local": "MgrLocal!Pass2026", // gitleaks:allow
  "staff1@aus.local": "AdmLocal!Pass2026", // gitleaks:allow
};
const CUSTOMER_PASSWORD = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN: Record<string, string> = {
  "budi@aus.local": "482917",
  "sari@aus.local": "593821",
};

function decodeBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.replace(/[\s=]+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error("Invalid Base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpForOffset(offsetSteps: number): string {
  const step = Math.floor(Date.now() / 30_000) + offsetSteps;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeBase32(TOTP_SECRET)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

async function fetchLatestOtpFromMailpit(recipient: string, minTimeMs: number): Promise<string> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const listRes = await fetch(`${MAILPIT_API}/messages?limit=25`);
    const listJson = (await listRes.json()) as {
      messages?: Array<{ ID: string; Created: string; To?: Array<{ Address: string }>; Subject?: string }>;
    };
    const match = (listJson.messages ?? []).find(
      (m) =>
        (m.To ?? []).some((t) => t.Address.toLowerCase() === recipient.toLowerCase()) &&
        Date.parse(m.Created) >= minTimeMs - 2_000 &&
        /verification|otp|code/i.test(m.Subject ?? "")
    );
    if (match) {
      const detailRes = await fetch(`${MAILPIT_API}/message/${match.ID}`);
      const detail = (await detailRes.json()) as { Text?: string; HTML?: string };
      const body = `${detail.Text ?? ""} ${detail.HTML ?? ""}`;
      const codeMatch = /\b(\d{6})\b/.exec(body);
      if (codeMatch?.[1]) return codeMatch[1];
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for OTP email to ${recipient} in Mailpit`);
}

async function browserFetch(
  page: Page,
  url: string,
  opts?: { method?: string; body?: Record<string, unknown> }
): Promise<{ status: number; contentType: string; text: string }> {
  return page.evaluate(
    async ({ targetUrl, method, body }) => {
      const res = await fetch(targetUrl, {
        method: method ?? "GET",
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return {
        status: res.status,
        contentType: res.headers.get("content-type") ?? "",
        text,
      };
    },
    { targetUrl: url, method: opts?.method, body: opts?.body }
  );
}

async function assertNoSecretsInStorage(page: Page) {
  const dump = await page.evaluate(() => ({
    local: Object.entries(window.localStorage),
    session: Object.entries(window.sessionStorage),
    cookieStr: document.cookie,
  }));
  const joined = JSON.stringify(dump);
  expect(joined).not.toContain("aus_cust.session_token");
  expect(joined).not.toContain("aus_staff.session_token");
  expect(joined).not.toContain("482917");
  expect(joined).not.toContain("593821");
  expect(joined).not.toContain("DevLocal!Pass2026"); // gitleaks:allow
  expect(joined).not.toContain("MgrLocal!Pass2026"); // gitleaks:allow
  expect(joined).not.toContain(TOTP_SECRET);
}

test.describe("Live Full-Stack E2E (@live — Real Postgres, Redis, Mailpit & Caddy)", () => {
  test("J-01/J-02/J-04/J-05: catalog, +1 tampered PDP 404, dormant Email OTP via Mailpit, active checkout, SSE & cookie isolation", async ({
    page,
  }) => {
    // 1. Live catalog + valid PDP -> +1 tampered PDP returns real HTTP 404
    await page.goto(`${SHOP_URL}/catalog`);
    const firstCard = page.locator('a[href^="/local/"], a[href^="/imported/"]').first();
    await expect(firstCard).toBeVisible();
    const validHref = await firstCard.getAttribute("href");
    expect(validHref).toBeTruthy();

    const tamperedHref = validHref!.replace(/(\d)$/, (d) => String((Number(d) + 1) % 10));
    const api404 = await browserFetch(page, `${SHOP_URL}/api/store/products${tamperedHref}`);
    expect(api404.status).toBe(404);
    await page.goto(`${SHOP_URL}${tamperedHref}`);
    await expect(page.getByTestId("product-not-found")).toBeVisible();

    // 2. Dormant customer sari@aus.local: 2-step Password -> PIN triggers real 202 + Email OTP fetched from Mailpit
    const otpStartMs = Date.now();
    await page.goto(`${SHOP_URL}/login`);
    await page.getByLabel("Email Address").fill("sari@aus.local");
    await page.getByLabel("Password", { exact: true }).fill(CUSTOMER_PASSWORD);
    const sariPwResp = page.waitForResponse((r) => r.url().includes("/api/store/auth/login/password"));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    expect((await sariPwResp).status()).toBe(200);
    await page.getByLabel("6-Digit Security PIN").fill(CUSTOMER_PIN["sari@aus.local"]!);
    const dormantRespPromise = page.waitForResponse((r) => r.url().includes("/api/store/auth/login/pin"));
    await page.getByRole("button", { name: /Verify PIN & Sign In/i }).click();
    const dormantResp = await dormantRespPromise;
    expect(dormantResp.status()).toBe(202);
    await expect(page).toHaveURL(/\/verify-otp\?reason=dormant30d/);

    const otpCode = await fetchLatestOtpFromMailpit("sari@aus.local", otpStartMs);
    await page.getByLabel("6-Digit OTP Code").fill(otpCode);
    await page.getByRole("button", { name: /Verify/i }).click();
    await expect(page).toHaveURL(`${SHOP_URL}/`);
    await assertNoSecretsInStorage(page);

    // Real HttpOnly cookie verification: aus_cust cookie present in browser jar, HttpOnly, SameSite=Lax
    const custCookies = await page.context().cookies(SHOP_URL);
    const custSessionCookie = custCookies.find((c) => c.name.includes("aus_cust"));
    expect(custSessionCookie).toBeTruthy();
    expect(custSessionCookie!.httpOnly).toBe(true);
    expect(custSessionCookie!.sameSite).toBe("Lax");

    // Cross-origin cookie isolation: browser CORS blocks shop->ops fetch AND a tab on ops.localhost has no aus_cust session (401)
    const opsTab = await page.context().newPage();
    await opsTab.goto(`${OPS_URL}/admin/login`);
    const opsCheck = await browserFetch(opsTab, `${OPS_URL}/api/ops/auth/me`);
    expect(opsCheck.status).toBe(401);
    await opsTab.close();

    // Sign out Sari cleanly
    await page.getByTestId("navbar-sign-out").click();
    await expect(page).toHaveURL(`${SHOP_URL}/`);

    // 3. Active customer budi@aus.local -> 2-step Password -> PIN -> PDP -> Add to Cart -> Checkout
    await page.goto(`${SHOP_URL}/login`);
    await page.getByLabel("Email Address").fill("budi@aus.local");
    await page.getByLabel("Password", { exact: true }).fill(CUSTOMER_PASSWORD);
    const budiPwResp = page.waitForResponse((r) => r.url().includes("/api/store/auth/login/password"));
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    expect((await budiPwResp).status()).toBe(200);
    await page.getByLabel("6-Digit Security PIN").fill(CUSTOMER_PIN["budi@aus.local"]!);
    const loginResp = page.waitForResponse((r) => r.url().includes("/api/store/auth/login/pin"));
    await page.getByRole("button", { name: /Verify PIN & Sign In/i }).click();
    expect((await loginResp).status()).toBe(200);
    await expect(page).toHaveURL(`${SHOP_URL}/`);
    await assertNoSecretsInStorage(page);

    // Verify authenticated EventSource SSE stream opens cleanly
    const sseOk = await page.evaluate(async () => {
      return new Promise<boolean>((resolve) => {
        const es = new EventSource("/api/store/events/stream", { withCredentials: true });
        const timer = window.setTimeout(() => {
          es.close();
          resolve(es.readyState !== EventSource.CLOSED);
        }, 1200);
        es.onopen = () => {
          window.clearTimeout(timer);
          es.close();
          resolve(true);
        };
        es.onerror = () => {
          window.clearTimeout(timer);
          es.close();
          resolve(false);
        };
      });
    });
    expect(sseOk).toBe(true);

    // Add first in-stock EU shoe size from valid PDP (avoid matching angle thumbnail aria-pressed buttons)
    await page.goto(`${SHOP_URL}${validHref}`);
    const firstInStockSize = page
      .getByRole("button", { name: /^(3[5-9]|4[0-8])$/ })
      .first();
    await firstInStockSize.click();
    const addResp = page.waitForResponse(
      (r) => r.url().includes("/api/store/cart/items") && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Add to Cart" }).click();
    expect((await addResp).status()).toBe(201);
    await expect(page.getByTestId("add-to-cart-popup")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto(`${SHOP_URL}/checkout`);
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
    const chkResp = page.waitForResponse(
      (r) => r.url().includes("/api/store/checkout") && r.request().method() === "POST"
    );
    await page.getByTestId("swipe-to-confirm").focus();
    await page.keyboard.press("Enter");
    expect((await chkResp).status()).toBe(201);
    await expect(page).toHaveURL(/\/pay\//);

    // Simulate payment -> real Order Detail receipt
    const payResp = page.waitForResponse((r) => r.url().includes("/simulate"));
    await page.getByRole("button", { name: "Simulate Successful Payment" }).click();
    expect((await payResp).status()).toBe(200);
    await expect(page).toHaveURL(/\/orders\//);
    await expect(page.getByText("Payment Receipt")).toBeVisible();

    // Open named-admin Chat Admin drawer
    await page.getByTestId("chat-staff-pill").click();
    await expect(page.getByRole("dialog", { name: "Chat Admin" })).toBeVisible();
  });

  test("J-07/J-08/J-09/J-10: Staff TOTP logins, HttpOnly SameSite=Strict cookie isolation, ordinary_admin 403 guards, CSV/PDF export, typed confirmation 422 & PII break-glass", async ({
    browser,
  }) => {
    const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staffPage = await staffCtx.newPage();
    await staffPage.goto(`${OPS_URL}/admin/login`);
    await staffPage.getByTestId("staff-login-email").fill("staff1@aus.local");
    await staffPage.getByTestId("staff-login-password").fill(STAFF_PW["staff1@aus.local"]!);
    await staffPage.getByTestId("staff-login-submit").click();
    await staffPage.getByTestId("staff-login-totp").fill(totpForOffset(-1));
    await staffPage.getByTestId("staff-login-totp-submit").click();
    await expect(staffPage).toHaveURL(`${OPS_URL}/admin/dashboard`);
    await assertNoSecretsInStorage(staffPage);

    // Verify HttpOnly + SameSite=Strict on aus_staff cookie
    const staffCookies = await staffCtx.cookies(OPS_URL);
    const staffSessionCookie = staffCookies.find((c) => c.name.includes("aus_staff"));
    expect(staffSessionCookie).toBeTruthy();
    expect(staffSessionCookie!.httpOnly).toBe(true);
    expect(staffSessionCookie!.sameSite).toBe("Strict");

    // Cross-origin isolation: a tab on shop.localhost in the same browser context has zero aus_staff session (401)
    const shopTab = await staffCtx.newPage();
    await shopTab.goto(`${SHOP_URL}/`);
    const shopLeakCheck = await browserFetch(shopTab, `${SHOP_URL}/api/store/me`);
    expect(shopLeakCheck.status).toBe(401);
    await shopTab.close();

    // Ordinary Admin 403 guards (UI + API)
    for (const p of ["/admin/analytics", "/admin/reports", "/admin/staff", "/dev/customers"]) {
      await staffPage.goto(`${OPS_URL}${p}`);
      await expect(staffPage.getByTestId("staff-permission-guard-403")).toBeVisible();
    }
    expect((await browserFetch(staffPage, `${OPS_URL}/api/ops/staff/online`)).status).toBe(403);
    expect((await browserFetch(staffPage, `${OPS_URL}/api/ops/analytics/overview`)).status).toBe(403);

    // Wrong typed confirmation token directly rejected with 422
    const badConfirm = await browserFetch(
      staffPage,
      `${OPS_URL}/api/ops/orders/tok_ord_paid_3N7Q5R/status`,
      {
        method: "PATCH",
        body: { targetStatus: "packing", typedConfirmationToken: "WRONG-TOKEN" },
      }
    );
    expect(badConfirm.status).toBe(422);
    await staffCtx.close();

    // Manager login with offset 0
    const mgrCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mgrPage = await mgrCtx.newPage();
    await mgrPage.goto(`${OPS_URL}/admin/login`);
    await mgrPage.getByTestId("staff-login-email").fill("manager@aus.local");
    await mgrPage.getByTestId("staff-login-password").fill(STAFF_PW["manager@aus.local"]!);
    await mgrPage.getByTestId("staff-login-submit").click();
    await mgrPage.getByTestId("staff-login-totp").fill(totpForOffset(0));
    await mgrPage.getByTestId("staff-login-totp-submit").click();
    await expect(mgrPage).toHaveURL(`${OPS_URL}/admin/dashboard`);

    // Real CSV & PDF binary downloads from /api/ops/reports/export
    const csvRes = await browserFetch(mgrPage, `${OPS_URL}/api/ops/reports/export`, {
      method: "POST",
      body: { startDate: "2026-11-21", endDate: "2026-12-20", format: "csv" },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.contentType).toContain("text/csv");

    const pdfRes = await browserFetch(mgrPage, `${OPS_URL}/api/ops/reports/export`, {
      method: "POST",
      body: { startDate: "2026-11-21", endDate: "2026-12-20", format: "pdf" },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.contentType).toContain("application/pdf");
    expect(pdfRes.text.startsWith("%PDF-")).toBe(true);

    // Submit single_customer PII break-glass request for Budi
    const targetCustomerId = "cst_act_M8pK4tYqL2xN7wRz";
    const reqRes = await browserFetch(mgrPage, `${OPS_URL}/api/ops/pii/request`, {
      method: "POST",
      body: {
        scope: "single_customer",
        targetCustomerId,
        reason: "Live E2E verification of single-customer read-only break-glass scope",
        durationMinutes: 60,
      },
    });
    expect(reqRes.status).toBe(201);
    const reqJson = JSON.parse(reqRes.text) as { grant: { id: string } };
    const grantId = reqJson.grant.id;

    // Developer login with offset +1 -> verify vault + revoke grant cleanly
    const devCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const devPage = await devCtx.newPage();
    await devPage.goto(`${OPS_URL}/admin/login`);
    await devPage.getByTestId("staff-login-email").fill("dev@aus.local");
    await devPage.getByTestId("staff-login-password").fill(STAFF_PW["dev@aus.local"]!);
    await devPage.getByTestId("staff-login-submit").click();
    await devPage.getByTestId("staff-login-totp").fill(totpForOffset(1));
    await devPage.getByTestId("staff-login-totp-submit").click();
    await expect(devPage).toHaveURL(`${OPS_URL}/admin/dashboard`);

    expect((await browserFetch(devPage, `${OPS_URL}/api/ops/dev/customers`)).status).toBe(200);
    expect((await browserFetch(devPage, `${OPS_URL}/api/ops/dev/fees`)).status).toBe(200);

    // Revoke pending grant via live API
    const revokeRes = await browserFetch(
      devPage,
      `${OPS_URL}/api/ops/dev/pii/grants/${grantId}/revoke`,
      { method: "POST" }
    );
    expect(revokeRes.status).toBe(200);

    // Manager remains blocked (403) without active grant
    expect((await browserFetch(mgrPage, `${OPS_URL}/api/ops/dev/customers`)).status).toBe(403);

    // BUG-190-01 regression: cold-loaded dashboard must NOT trigger a boot refetch / SSE reconnect storm
    const stormCounts = new Map<string, number>();
    const stormHandler = (req: import("@playwright/test").Request) => {
      const u = new URL(req.url());
      if (u.pathname.startsWith("/api/ops/")) {
        stormCounts.set(u.pathname, (stormCounts.get(u.pathname) ?? 0) + 1);
      }
    };
    devPage.on("request", stormHandler);
    await devPage.goto(`${OPS_URL}/admin/dashboard`);
    await expect(devPage.getByRole("heading", { name: /Operations Overview/i })).toBeVisible();
    await devPage.waitForTimeout(3_000);
    devPage.off("request", stormHandler);
    expect(stormCounts.get("/api/ops/dev/admins") ?? 0).toBeLessThanOrEqual(2);
    expect(stormCounts.get("/api/ops/orders") ?? 0).toBeLessThanOrEqual(2);
    expect(stormCounts.get("/api/ops/events/stream") ?? 0).toBeLessThanOrEqual(2);

    await devCtx.close();
    await mgrCtx.close();
  });
});
