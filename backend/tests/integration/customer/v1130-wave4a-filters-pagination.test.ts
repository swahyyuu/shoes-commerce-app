import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateLookupCode,
  generateNonSequentialId,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtp,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const SARI = SEED_CUSTOMER_PERSONAS[1]!;
const BUDI_PIN = "482917"; // gitleaks:allow
const SARI_PIN = "593821"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow

describe("v1.13.0 Wave 4a [FR-add-C3][FR-add-C14][FR-add-C15][FR-add-C11]: Multi-select filters, catalog facets, and ticket pagination", () => {
  let env: AppEnv;
  let customerApp: CustomerAppInstance;
  let migrator: Client;
  let budiCookie = "";
  let sariCookie = "";
  let budiUserId = "";
  let sariUserId = "";
  const createdTicketIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    customerApp = await buildCustomerApp({ env });
    await resetRedisAuthKeys(customerApp.redis);

    const usersRes = await migrator.query<{ id: string; email_masked: string }>(
      `SELECT id, email_masked FROM auth_customer.users WHERE email_masked IN ('b***@aus.local', 's***@aus.local')`
    );
    budiUserId = usersRes.rows.find((r) => r.email_masked === "b***@aus.local")?.id ?? "";
    sariUserId = usersRes.rows.find((r) => r.email_masked === "s***@aus.local")?.id ?? "";
    expect(budiUserId).toBeTruthy();
    expect(sariUserId).toBeTruthy();

    const budiLogin = await loginCustomerTwoStep(customerApp.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(budiLogin.statusCode).toBe(200);
    budiCookie = budiLogin.cookie;

    const sariLogin = await loginCustomerTwoStep(customerApp.app, {
      email: SARI.email,
      password: CUST_PW,
      pin: SARI_PIN,
    });
    if (sariLogin.statusCode === 200) {
      sariCookie = sariLogin.cookie;
    } else {
      expect(sariLogin.statusCode).toBe(202);
      const challengeId = String(sariLogin.body.challengeId ?? "");
      const otp = await fetchLatestMailpitOtp(SARI.email);
      const verify = await customerApp.app.inject({
        method: "POST",
        url: "/api/store/auth/dormant/verify",
        payload: { challengeId, code: otp },
      });
      expect(verify.statusCode).toBe(200);
      sariCookie = extractCookiePair(verify.headers["set-cookie"], "aus_cust.session_token=");
    }
    expect(sariCookie).toBeTruthy();
  });

  afterAll(async () => {
    try {
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
      await clearRateLimits(customerApp.redis);
    } finally {
      await Promise.allSettled([customerApp?.close(), migrator?.end()]);
    }
  });

  it("[FR-add-C3] GET /api/store/catalog supports multi-select CSV filters, returns accurate faceted counts, and rejects invalid params with 422", async () => {
    const allRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/catalog?pageSize=48",
    });
    expect(allRes.statusCode).toBe(200);
    const allBody = allRes.json() as {
      items: Array<{ brandOrigin: string; gender: string; brand: string }>;
      facets: {
        origin: Record<string, number>;
        gender: Record<string, number>;
        activityCategory: Record<string, number>;
        brand: Record<string, number>;
        sizeEu: Record<string, number>;
      };
    };
    expect(allBody.items.length).toBeGreaterThan(0);
    expect(allBody.facets).toBeDefined();
    expect((allBody.facets.origin.local ?? 0) + (allBody.facets.origin.imported ?? 0)).toBe(
      allBody.items.length
    );

    // Multi-select origin=local,imported + gender=men,unisex
    const multiRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/catalog?origin=local,imported&gender=men,unisex&sizeEu=41,42&pageSize=48",
    });
    expect(multiRes.statusCode).toBe(200);
    const multiBody = multiRes.json() as {
      items: Array<{ brandOrigin: string; gender: string; variants: Array<{ sizeEu: number }> }>;
      facets: { origin: Record<string, number> };
    };
    expect(multiBody.items.length).toBeGreaterThan(0);
    for (const item of multiBody.items) {
      expect(["local", "imported"]).toContain(item.brandOrigin);
      expect(["men", "unisex"]).toContain(item.gender);
      expect(item.variants.some((v) => v.sizeEu === 41 || v.sizeEu === 42)).toBe(true);
    }

    // Invalid filter values must return 422
    const badOrigin = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/catalog?origin=local,invalid_origin",
    });
    expect(badOrigin.statusCode).toBe(422);

    const badSize = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/catalog?sizeEu=42,99",
    });
    expect(badSize.statusCode).toBe(422);
  });

  it("[FR-add-C14] GET /api/store/orders supports multi-select status and paymentMethod filters, enforces 401/owner scoping, and returns 422 on invalid status", async () => {
    const unauth = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/orders",
    });
    expect(unauth.statusCode).toBe(401);

    const invalidStatus = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/orders?status=delivered,not_a_real_status",
      headers: { cookie: budiCookie },
    });
    expect(invalidStatus.statusCode).toBe(422);

    const invalidPayment = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/orders?paymentMethod=bank_transfer,crypto_scam",
      headers: { cookie: budiCookie },
    });
    expect(invalidPayment.statusCode).toBe(422);

    const multiRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/orders?status=delivered,shipped&paymentMethod=bank_transfer,ewallet",
      headers: { cookie: budiCookie },
    });
    expect(multiRes.statusCode).toBe(200);
    const multiBody = multiRes.json() as {
      orders: Array<{ status: string; paymentMethod: string; lookupCode: string }>;
    };
    for (const ord of multiBody.orders) {
      expect(["delivered", "shipped"]).toContain(ord.status);
      expect(["bank_transfer", "ewallet"]).toContain(ord.paymentMethod);
    }

    // Owner scoping: Sari's order list must never contain Budi's orders
    const budiAll = (
      await customerApp.app.inject({
        method: "GET",
        url: "/api/store/orders?pageSize=50",
        headers: { cookie: budiCookie },
      })
    ).json() as { orders: Array<{ orderId: string }> };
    const sariAll = (
      await customerApp.app.inject({
        method: "GET",
        url: "/api/store/orders?pageSize=50",
        headers: { cookie: sariCookie },
      })
    ).json() as { orders: Array<{ orderId: string }> };
    const budiIds = new Set(budiAll.orders.map((o) => o.orderId));
    for (const sOrd of sariAll.orders) {
      expect(budiIds.has(sOrd.orderId)).toBe(false);
    }
  });

  it("[FR-add-C15][FR-add-C11] GET /api/store/tickets supports multi-select category & status, 422 invalid params, owner scoping, and 10/page pagination with safe clamping", async () => {
    const unauth = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets",
    });
    expect(unauth.statusCode).toBe(401);

    const badCat = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?category=sizing,bogus_category",
      headers: { cookie: budiCookie },
    });
    expect(badCat.statusCode).toBe(422);

    const badStatus = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?status=open,bogus_status",
      headers: { cookie: budiCookie },
    });
    expect(badStatus.statusCode).toBe(422);

    // Seed 12 temporary test tickets strictly for Budi (leaving seed-demo.ts baseline untouched)
    const testCats = ["size_exchange", "product_defect", "shipping_delivery", "sizing"];
    const testStatuses = ["open", "in_progress", "resolved"];
    for (let i = 0; i < 12; i++) {
      const id = `tkt_w4a_${generateNonSequentialId(16)}`;
      const code = generateLookupCode("TKT", 6);
      await migrator.query(
        `INSERT INTO commerce.support_tickets (
           id, ticket_code, user_id, category, priority, subject, message, status, created_at
         ) VALUES ($1,$2,$3,$4,'none',$5,$6,$7, NOW() - ($8::int * INTERVAL '1 minute'))`,
        [
          id,
          code,
          budiUserId,
          testCats[i % testCats.length],
          `Wave 4a Pagination Ticket #${i + 1}`,
          `Detailed test inquiry body for wave 4a pagination ticket number ${i + 1}.`,
          testStatuses[i % testStatuses.length],
          i,
        ]
      );
      createdTicketIds.push(id);
    }

    // Page 1 returns exactly 10 tickets
    const p1Res = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?page=1",
      headers: { cookie: budiCookie },
    });
    expect(p1Res.statusCode).toBe(200);
    const p1 = p1Res.json() as {
      tickets: Array<{ id: string; category: string; customerStatus: string }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(p1.tickets.length).toBe(10);
    expect(p1.pagination.page).toBe(1);
    expect(p1.pagination.pageSize).toBe(10);
    expect(p1.pagination.total).toBeGreaterThanOrEqual(12);
    expect(p1.pagination.totalPages).toBeGreaterThanOrEqual(2);

    // Page 2 returns remaining tickets
    const p2Res = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?page=2",
      headers: { cookie: budiCookie },
    });
    expect(p2Res.statusCode).toBe(200);
    const p2 = p2Res.json() as typeof p1;
    expect(p2.pagination.page).toBe(2);
    expect(p2.tickets.length).toBeGreaterThanOrEqual(2);
    const p1Ids = new Set(p1.tickets.map((t) => t.id));
    for (const t of p2.tickets) {
      expect(p1Ids.has(t.id)).toBe(false);
    }

    // Clamping: page=0 / page=abc -> 1, page=999 -> maxPage
    const clampLow = (
      await customerApp.app.inject({
        method: "GET",
        url: "/api/store/tickets?page=0",
        headers: { cookie: budiCookie },
      })
    ).json() as typeof p1;
    expect(clampLow.pagination.page).toBe(1);

    const clampNan = (
      await customerApp.app.inject({
        method: "GET",
        url: "/api/store/tickets?page=abc",
        headers: { cookie: budiCookie },
      })
    ).json() as typeof p1;
    expect(clampNan.pagination.page).toBe(1);

    const clampHigh = (
      await customerApp.app.inject({
        method: "GET",
        url: "/api/store/tickets?page=999",
        headers: { cookie: budiCookie },
      })
    ).json() as typeof p1;
    expect(clampHigh.pagination.page).toBe(p1.pagination.totalPages);

    // Multi-select category + status filter
    const filteredRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?category=size_exchange,product_defect&status=open,in_progress",
      headers: { cookie: budiCookie },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filtered = filteredRes.json() as typeof p1;
    expect(filtered.tickets.length).toBeGreaterThan(0);
    for (const t of filtered.tickets) {
      expect(["size_exchange", "product_defect"]).toContain(t.category);
      expect(["open", "in_progress"]).toContain(t.customerStatus);
    }

    // Owner scoping: Sari never sees Budi's 12 newly inserted tickets
    const sariRes = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/tickets?page=1&pageSize=50",
      headers: { cookie: sariCookie },
    });
    expect(sariRes.statusCode).toBe(200);
    const sariTickets = (sariRes.json() as typeof p1).tickets;
    const createdSet = new Set(createdTicketIds);
    for (const t of sariTickets) {
      expect(createdSet.has(t.id)).toBe(false);
    }
  });
});
