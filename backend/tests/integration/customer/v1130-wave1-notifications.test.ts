import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  emitCustomerNotification,
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const BUDI_PIN = "482917"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow

describe("v1.13.0 Wave 1 [FR-add-C12]: Migration 036 & Customer Notification Center API", () => {
  let env: AppEnv;
  let customerApp: CustomerAppInstance;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let analyticsRoDb: Client;
  let budiCookie = "";
  let budiUserId = "";
  let sariUserId = "";
  const createdNotificationIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    analyticsRoDb = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([
      migrator.connect(),
      customerDb.connect(),
      opsDb.connect(),
      analyticsRoDb.connect(),
    ]);

    customerApp = await buildCustomerApp({ env });
    await resetRedisAuthKeys(customerApp.redis);

    const usersRes = await migrator.query<{ id: string; email_masked: string }>(
      `SELECT id, email_masked FROM auth_customer.users WHERE email_masked IN ('b***@aus.local', 's***@aus.local')`
    );
    budiUserId = usersRes.rows.find((r) => r.email_masked === "b***@aus.local")?.id ?? "";
    sariUserId = usersRes.rows.find((r) => r.email_masked === "s***@aus.local")?.id ?? "";
    expect(budiUserId).toBeTruthy();
    expect(sariUserId).toBeTruthy();

    const login = await loginCustomerTwoStep(customerApp.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(login.statusCode).toBe(200);
    budiCookie = login.cookie;
    expect(budiCookie).toBeTruthy();
  });

  afterAll(async () => {
    try {
      if (createdNotificationIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.customer_notifications WHERE id = ANY($1::text[])",
          [createdNotificationIds]
        );
      }
      await clearRateLimits(customerApp.redis);
    } finally {
      await Promise.allSettled([
        customerApp?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        analyticsRoDb?.end(),
      ]);
    }
  });

  it("[FR-add-C12] applies Migration 036 2x idempotently (count:36) with composite indexes and least-privilege DB grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("036_v1130_customer_notifications.sql");
    expect(first.length).toBe(36);
    expect(second.length).toBe(36);

    const idxRes = await migrator.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'commerce' AND tablename = 'customer_notifications'`
    );
    const indexNames = idxRes.rows.map((r) => r.indexname);
    expect(indexNames).toContain("idx_customer_notifications_cust_read_created");
    expect(indexNames).toContain("idx_customer_notifications_cust_cat_created");

    // Customer DB role: SELECT/INSERT/UPDATE allowed, DELETE strictly denied
    await expect(
      customerDb.query("DELETE FROM commerce.customer_notifications WHERE id = 'cntf_deny_delete0001'")
    ).rejects.toMatchObject({ code: "42501" });

    // Ops DB role: SELECT/INSERT allowed, UPDATE/DELETE strictly denied
    await expect(
      opsDb.query("UPDATE commerce.customer_notifications SET is_read = TRUE WHERE id = 'cntf_deny_upd00001'")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      opsDb.query("DELETE FROM commerce.customer_notifications WHERE id = 'cntf_deny_del00001'")
    ).rejects.toMatchObject({ code: "42501" });

    // Analytics RO role: ZERO access
    await expect(
      analyticsRoDb.query("SELECT * FROM commerce.customer_notifications LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("[FR-add-C12] rejects unauthenticated notification requests with 401", async () => {
    const listRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications",
    });
    expect(listRes.statusCode).toBe(401);

    const oneRes = await customerApp.app.inject({
      method: "GET",
      url: `/api/store/notifications/cntf_${generateNonSequentialId(16)}`,
    });
    expect(oneRes.statusCode).toBe(401);

    const patchRes = await customerApp.app.inject({
      method: "PATCH",
      url: `/api/store/notifications/cntf_${generateNonSequentialId(16)}/read`,
      payload: { isRead: true },
    });
    expect(patchRes.statusCode).toBe(401);

    const allRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/notifications/read-all",
      payload: {},
    });
    expect(allRes.statusCode).toBe(401);
  });

  it("[FR-add-C12] returns 422 Zod validation errors for invalid category, page, or malformed opaque ID", async () => {
    const badCat = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications?category=invalid_bucket",
      headers: { cookie: budiCookie },
    });
    expect(badCat.statusCode).toBe(422);

    const badPageZero = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications?page=0",
      headers: { cookie: budiCookie },
    });
    expect(badPageZero.statusCode).toBe(422);

    const badPageAlpha = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications?page=abc",
      headers: { cookie: budiCookie },
    });
    expect(badPageAlpha.statusCode).toBe(422);

    const badIdGet = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications/123",
      headers: { cookie: budiCookie },
    });
    expect(badIdGet.statusCode).toBe(422);

    const badIdPatch = await customerApp.app.inject({
      method: "PATCH",
      url: "/api/store/notifications/short/read",
      headers: { cookie: budiCookie },
      payload: { isRead: true },
    });
    expect(badIdPatch.statusCode).toBe(422);
  });

  it("[FR-add-C12] emits plain-text notifications with opaque >=16 IDs, safe internal deep-links, multi-select filtering, pagination, and read/unread toggles", async () => {
    const n1 = await emitCustomerNotification(customerApp.pool, {
      customerId: budiUserId,
      category: "orders_shipping",
      title: "<b>Order AUS-TEST1 Shipped</b>",
      body: "<script>alert(1)</script>Dispatched with JNE REG.",
      deepLinkPath: "/account/orders/AUS-TEST1",
      entityRef: "AUS-TEST1",
    });
    const n2 = await emitCustomerNotification(customerApp.pool, {
      customerId: budiUserId,
      category: "account_security",
      title: "Security Check",
      body: "PIN verification alert test.",
      deepLinkPath: "https://evil.example/open-redirect",
      entityRef: null,
    });
    const n3 = await emitCustomerNotification(customerApp.pool, {
      customerId: budiUserId,
      category: "returns_refunds",
      title: "Return Update",
      body: "Return evidence approved.",
      deepLinkPath: "/admin/orders",
      entityRef: "RET-TEST1",
    });
    createdNotificationIds.push(n1.id, n2.id, n3.id);

    // Opaque ID length >= 16, HTML stripped, unsafe/cross-app deep-links neutralized
    expect(n1.id.length).toBeGreaterThanOrEqual(16);
    expect(n1.title).toBe("Order AUS-TEST1 Shipped");
    expect(n1.body).not.toContain("<script>");
    expect(n1.deepLinkPath).toBe("/account/orders/AUS-TEST1");
    expect(n2.deepLinkPath).toBeNull();
    expect(n3.deepLinkPath).toBeNull();

    // Multi-select category filter + limit clamping (200 -> 50)
    const filteredRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications?category=orders_shipping,account_security&limit=200&page=1",
      headers: { cookie: budiCookie },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filteredBody = filteredRes.json() as {
      items: Array<{ id: string; category: string }>;
      limit: number;
      unreadCount: number;
      unreadByCategory: Record<string, number>;
    };
    expect(filteredBody.limit).toBe(50);
    expect(filteredBody.items.some((i) => i.id === n1.id)).toBe(true);
    expect(filteredBody.items.some((i) => i.id === n2.id)).toBe(true);
    expect(filteredBody.items.some((i) => i.id === n3.id)).toBe(false);
    expect(
      filteredBody.items.every(
        (i) => i.category === "orders_shipping" || i.category === "account_security"
      )
    ).toBe(true);

    // Toggle single item read -> then unread
    const markRead = await customerApp.app.inject({
      method: "PATCH",
      url: `/api/store/notifications/${n1.id}/read`,
      headers: { cookie: budiCookie },
      payload: { isRead: true },
    });
    expect(markRead.statusCode).toBe(200);
    const markReadJson = markRead.json() as {
      notification: { id: string; isRead: boolean; readAt: string | null };
    };
    expect(markReadJson.notification.isRead).toBe(true);
    expect(markReadJson.notification.readAt).toBeTruthy();

    const markUnread = await customerApp.app.inject({
      method: "PATCH",
      url: `/api/store/notifications/${n1.id}/read`,
      headers: { cookie: budiCookie },
      payload: { isRead: false },
    });
    expect(markUnread.statusCode).toBe(200);
    const markUnreadJson = markUnread.json() as {
      notification: { id: string; isRead: boolean; readAt: string | null };
    };
    expect(markUnreadJson.notification.isRead).toBe(false);
    expect(markUnreadJson.notification.readAt).toBeNull();

    // Scoped mark-all-read for account_security only (leaves orders_shipping n1 unread)
    const scopedAll = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/notifications/read-all",
      headers: { cookie: budiCookie },
      payload: { category: "account_security" },
    });
    expect(scopedAll.statusCode).toBe(200);
    const scopedJson = scopedAll.json() as {
      updatedCount: number;
      unreadByCategory: Record<string, number>;
    };
    expect(scopedJson.updatedCount).toBeGreaterThanOrEqual(1);
    expect(scopedJson.unreadByCategory.account_security).toBe(0);
    expect(scopedJson.unreadByCategory.orders_shipping).toBeGreaterThanOrEqual(1);
  });

  it("[FR-add-C12] enforces strict cross-customer Anti-IDOR isolation (404 on another customer's notification)", async () => {
    const sariNotif = await emitCustomerNotification(migrator, {
      customerId: sariUserId,
      category: "account_security",
      title: "Private Security Alert",
      body: "Visible only to Sari.",
      deepLinkPath: "/settings/privacy",
    });
    createdNotificationIds.push(sariNotif.id);

    // Budi cannot read Sari's notification
    const getCross = await customerApp.app.inject({
      method: "GET",
      url: `/api/store/notifications/${sariNotif.id}`,
      headers: { cookie: budiCookie },
    });
    expect(getCross.statusCode).toBe(404);

    // Budi cannot mutate Sari's notification
    const patchCross = await customerApp.app.inject({
      method: "PATCH",
      url: `/api/store/notifications/${sariNotif.id}/read`,
      headers: { cookie: budiCookie },
      payload: { isRead: true },
    });
    expect(patchCross.statusCode).toBe(404);

    // Verify Sari's row remained untouched (is_read = false)
    const check = await migrator.query<{ is_read: boolean }>(
      "SELECT is_read FROM commerce.customer_notifications WHERE id = $1",
      [sariNotif.id]
    );
    expect(check.rows[0]?.is_read).toBe(false);
  });
});
