import { SEED_CUSTOMER_PERSONAS, SEED_PRODUCTS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeBlindIndex, type AppEnv } from "../../../src/common/index.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  clearRateLimits,
  extractCookiePair,
  fetchLatestMailpitOtp,
  loadTestEnv,
  loginCustomerTwoStep,
} from "../../helpers/integration.js";

const BUDI = SEED_CUSTOMER_PERSONAS[0]!;
const BUDI_PIN = "482917"; // gitleaks:allow

const extractCookieValue = (header: string | string[] | undefined): string =>
  extractCookiePair(header, "aus_cust.");

function incrementTrailingDigit(id: string): string {
  const last = Number(id.slice(-1));
  const next = (last + 1) % 10;
  return `${id.slice(0, -1)}${next}`;
}

describe("customer-api catalog, two-layer URLs, FTS search, impressions & wishlist (US-015)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let ctx: CustomerAppInstance;
  let budiCookie = "";
  let secondUserEmail = "";
  let secondUserCookie = "";
  let restoredVariantId: string | null = null;
  let restoredVariantStock: number | null = null;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await clearRateLimits(redis);

    ctx = await buildCustomerApp({ env });
    await ctx.app.ready();

    // Login Budi
    const budiLogin = await loginCustomerTwoStep(ctx.app, {
      email: BUDI.email,
      password: "CustLocal!Pass2026", // gitleaks:allow
      pin: BUDI_PIN,
    });
    expect(budiLogin.statusCode).toBe(200);
    budiCookie = budiLogin.cookie;
    expect(budiCookie).toContain("aus_cust.");

    // Register a second customer for Anti-IDOR checks
    secondUserEmail = `t22_wish_${Date.now()}@aus.local`;
    const reg = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Second Shopper",
        email: secondUserEmail,
        phone: `0817${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    const { challengeId } = reg.json() as { challengeId: string };
    const code = await fetchLatestMailpitOtp(secondUserEmail);
    const ver = await ctx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code },
    });
    secondUserCookie = extractCookieValue(ver.headers["set-cookie"]);
  });

  afterAll(async () => {
    try {
      if (restoredVariantId !== null && restoredVariantStock !== null) {
        await migrator.query(
          "UPDATE commerce.product_variants SET stock_available = $2 WHERE id = $1",
          [restoredVariantId, restoredVariantStock]
        );
      }
      await migrator.query("DELETE FROM commerce.wishlists WHERE user_id = $1", [BUDI.id]);
      await migrator.query("DELETE FROM commerce.back_in_stock_alerts WHERE user_id = $1", [BUDI.id]);
      await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [BUDI.id]);
      await migrator.query(
        "DELETE FROM commerce.page_impressions WHERE visitor_session_hash LIKE 't22_%' OR surface = 'product_detail' AND id NOT LIKE 'imp_anl_%'"
      );
      if (secondUserEmail) {
        const res = await migrator.query<{ id: string }>(
          "SELECT id FROM auth_customer.users WHERE email_hmac = $1",
          [computeBlindIndex(secondUserEmail, env.PII_HMAC_KEY_HEX)]
        );
        const id = res.rows[0]?.id;
        if (id) {
          await migrator.query("DELETE FROM commerce.wishlists WHERE user_id = $1", [id]);
          await migrator.query("DELETE FROM commerce.back_in_stock_alerts WHERE user_id = $1", [id]);
          await migrator.query("DELETE FROM auth_customer.otp_challenges WHERE user_id = $1", [id]);
          await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [id]);
          await migrator.query("DELETE FROM auth_customer.users WHERE id = $1", [id]);
        }
      }
      await clearRateLimits(redis);
    } finally {
      await ctx?.close();
      redis?.disconnect();
      await migrator?.end();
    }
  });

  it("FR-01 filters catalog with URL facets, sorts integer IDR prices, parses inStockOnly booleans, and rejects invalid queries (422)", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/store/catalog?origin=local&sizeEu=42&inStockOnly=true&sort=price_asc&page=1",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      items: Array<{
        brandOrigin: string;
        minPriceIdr: number;
        variants: Array<{ sizeEu: number; stockAvailable: number }>;
      }>;
      pagination: { page: number; total: number };
    };
    expect(body.items.length).toBeGreaterThan(0);
    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i]!;
      expect(item.brandOrigin).toBe("local");
      expect(Number.isInteger(item.minPriceIdr)).toBe(true);
      expect(item.variants.some((v) => v.sizeEu === 42 && v.stockAvailable > 0)).toBe(true);
      if (i > 0) {
        expect(item.minPriceIdr).toBeGreaterThanOrEqual(body.items[i - 1]!.minPriceIdr);
      }
    }

    // inStockOnly=false must NOT be coerced to true
    const allRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/catalog?inStockOnly=false&page=1",
    });
    expect(allRes.statusCode).toBe(200);
    expect((allRes.json() as { pagination: { total: number } }).pagination.total).toBe(20);

    // Invalid facets return 422
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/catalog?origin=mars" })).statusCode
    ).toBe(422);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/catalog?activityCategory=golf" })).statusCode
    ).toBe(422);

    // 8-category activity filter works independently from Fit (gender)
    const hikingRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/catalog?activityCategory=hiking_trail",
    });
    expect(hikingRes.statusCode).toBe(200);
    const hikingItems = (hikingRes.json() as { items: Array<{ seoSlug: string; activityCategory: string }> }).items;
    expect(hikingItems.length).toBeGreaterThanOrEqual(1);
    expect(hikingItems.every((i) => i.activityCategory === "hiking_trail")).toBe(true);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/catalog?sizeEu=99" })).statusCode
    ).toBe(422);
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/catalog?priceMin=500000&priceMax=100000" }))
        .statusCode
    ).toBe(422);
  });

  it("PRIV-120-01 / #23-#24 filters PDP reviews by rating/media/topic, paginates 7/page, and strips city/region publicly", async () => {
    const featuredRes = await ctx.app.inject({
      method: "GET",
      url: "/api/store/reviews/featured",
    });
    expect(featuredRes.statusCode).toBe(200);
    const featured = featuredRes.json() as { reviews: Array<Record<string, unknown>> };
    expect(featured.reviews.length).toBeGreaterThan(0);
    for (const r of featured.reviews) {
      expect(r).not.toHaveProperty("city");
      expect(r).not.toHaveProperty("region");
      expect(String(r.comment ?? "")).not.toMatch(/jakarta/i);
    }

    const flagship = SEED_PRODUCTS[0]!;
    const basePath = `/api/store/products/${flagship.brandOrigin}/${flagship.seoSlug}-${flagship.publicIds.idA}-${flagship.publicIds.idB}`;
    const p1Res = await ctx.app.inject({ method: "GET", url: `${basePath}?page=1&pageSize=7` });
    expect(p1Res.statusCode).toBe(200);
    const p1 = p1Res.json() as {
      reviewsBreakdown: { total: number; counts: Record<string, number> };
      reviewsPagination: { page: number; pageSize: number; total: number; totalPages: number };
      reviews: Array<Record<string, unknown>>;
    };
    expect(p1.reviewsBreakdown.total).toBeGreaterThanOrEqual(12);
    expect(p1.reviews).toHaveLength(7);
    expect(p1.reviewsPagination.totalPages).toBeGreaterThanOrEqual(2);
    for (const r of p1.reviews) {
      expect(r).not.toHaveProperty("city");
      expect(r).not.toHaveProperty("region");
    }

    const mediaRes = await ctx.app.inject({ method: "GET", url: `${basePath}?hasMedia=true&page=1&pageSize=7` });
    expect(mediaRes.statusCode).toBe(200);
    const mediaBody = mediaRes.json() as { reviews: Array<{ mediaUrls: string[] }> };
    expect(mediaBody.reviews.length).toBeGreaterThan(0);
    expect(mediaBody.reviews.every((r) => r.mediaUrls.length > 0)).toBe(true);

    const star1Res = await ctx.app.inject({ method: "GET", url: `${basePath}?rating=1&page=1&pageSize=7` });
    expect(star1Res.statusCode).toBe(200);
    const star1Body = star1Res.json() as { reviews: Array<{ rating: number }> };
    expect(star1Body.reviews.length).toBeGreaterThanOrEqual(1);
    expect(star1Body.reviews.every((r) => r.rating === 1)).toBe(true);

    const topicRes = await ctx.app.inject({ method: "GET", url: `${basePath}?topic=comfort&page=1&pageSize=7` });
    expect(topicRes.statusCode).toBe(200);
    const topicBody = topicRes.json() as { reviews: Array<{ topics: string[] }> };
    expect(topicBody.reviews.length).toBeGreaterThanOrEqual(1);
    expect(topicBody.reviews.every((r) => r.topics.includes("comfort"))).toBe(true);
  });

  it("FR-01 resolves valid two-layer product URLs, logs impressions, and returns 404 on +1 digit tampering, wrong origin/slug, or sequential IDs", async () => {
    const product = SEED_PRODUCTS[0]!;
    const { idA, idB } = product.publicIds;
    const validPath = `/api/store/products/${product.brandOrigin}/${product.seoSlug}-${idA}-${idB}`;

    const beforeCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.page_impressions WHERE product_id = $1",
      [product.id]
    );

    const ok = await ctx.app.inject({ method: "GET", url: validPath });
    expect(ok.statusCode).toBe(200);
    const body = ok.json() as { id: string; skuBaseCode: string; variants: unknown[]; reviews: unknown[] };
    expect(body.id).toBe(product.id);
    expect(body.skuBaseCode).toBe(product.skuBaseCode);
    expect(body.variants.length).toBeGreaterThan(0);

    const afterCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.page_impressions WHERE product_id = $1",
      [product.id]
    );
    expect(afterCount.rows[0]!.count).toBe(beforeCount.rows[0]!.count + 1);

    // +1 trailing-digit tampering on idB and idA -> 404, zero sibling leak
    const tamperB = await ctx.app.inject({
      method: "GET",
      url: `/api/store/products/${product.brandOrigin}/${product.seoSlug}-${idA}-${incrementTrailingDigit(idB)}`,
    });
    expect(tamperB.statusCode).toBe(404);
    expect(tamperB.body).not.toContain(product.skuBaseCode);

    const tamperA = await ctx.app.inject({
      method: "GET",
      url: `/api/store/products/${product.brandOrigin}/${product.seoSlug}-${incrementTrailingDigit(idA)}-${idB}`,
    });
    expect(tamperA.statusCode).toBe(404);

    // Wrong origin or wrong slug -> 404
    const wrongOrigin = product.brandOrigin === "local" ? "imported" : "local";
    expect(
      (
        await ctx.app.inject({
          method: "GET",
          url: `/api/store/products/${wrongOrigin}/${product.seoSlug}-${idA}-${idB}`,
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await ctx.app.inject({
          method: "GET",
          url: `/api/store/products/${product.brandOrigin}/wrong-slug-${idA}-${idB}`,
        })
      ).statusCode
    ).toBe(404);

    // Sequential numeric IDs -> 404
    expect(
      (await ctx.app.inject({ method: "GET", url: "/api/store/products/local/compass-gazelle-1-2" }))
        .statusCode
    ).toBe(404);
  });

  it("FR-02 provides FTS autocomplete suggestions, handles SQLi payloads safely, rejects >80 char queries, and logs impressions", async () => {
    const suggest = await ctx.app.inject({
      method: "GET",
      url: "/api/store/search/suggest?q=vans",
    });
    expect(suggest.statusCode).toBe(200);
    const body = suggest.json() as { products: Array<{ brand: string }>; brands: string[] };
    expect(body.products.length).toBeGreaterThan(0);
    expect(body.products.length).toBeLessThanOrEqual(8);
    expect(body.brands.some((b) => b.toLowerCase().includes("vans"))).toBe(true);

    // SQLi safety
    const sqli = await ctx.app.inject({
      method: "GET",
      url: `/api/store/search/suggest?q=${encodeURIComponent("' OR 1=1; DROP TABLE commerce.products;--")}`,
    });
    expect(sqli.statusCode).toBe(200);
    const countCheck = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.products WHERE archived_at IS NULL"
    );
    expect(countCheck.rows[0]?.count).toBe(20);

    // Overlong query -> 422
    const tooLong = await ctx.app.inject({
      method: "GET",
      url: `/api/store/search/suggest?q=${"a".repeat(81)}`,
    });
    expect(tooLong.statusCode).toBe(422);

    // Explicit impression logging
    const imp = await ctx.app.inject({
      method: "POST",
      url: "/api/store/impressions",
      payload: {
        surface: "catalog",
        genderCategory: "men",
        brandOrigin: "local",
        visitorSessionHash: `t22_sess_${Date.now()}`,
      },
    });
    expect(imp.statusCode).toBe(201);
  });

  it("FR-21 supports customer wishlist CRUD, back-in-stock alerts (only stock=0), and enforces Anti-IDOR (401/404)", async () => {
    const product = SEED_PRODUCTS[0]!;
    const variant = product.variants[0]!;

    // Unauthenticated rejected
    expect((await ctx.app.inject({ method: "GET", url: "/api/store/wishlist" })).statusCode).toBe(401);

    // Add to wishlist
    const add = await ctx.app.inject({
      method: "POST",
      url: "/api/store/wishlist",
      headers: { cookie: budiCookie },
      payload: { productId: product.id },
    });
    expect(add.statusCode).toBe(201);
    const wishId = (add.json() as { id: string }).id;

    // Cross-customer delete returns 404
    const idorDel = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/wishlist/${wishId}`,
      headers: { cookie: secondUserCookie },
    });
    expect(idorDel.statusCode).toBe(404);

    // Owner list & delete succeed
    const list = await ctx.app.inject({
      method: "GET",
      url: "/api/store/wishlist",
      headers: { cookie: budiCookie },
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { items: Array<{ id: string }> }).items.some((i) => i.id === wishId)).toBe(true);

    const delOk = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/wishlist/${wishId}`,
      headers: { cookie: budiCookie },
    });
    expect(delOk.statusCode).toBe(200);

    // Back-in-stock alert on in-stock variant rejected (422)
    const inStockAlert = await ctx.app.inject({
      method: "POST",
      url: "/api/store/alerts/back-in-stock",
      headers: { cookie: budiCookie },
      payload: { variantId: variant.id },
    });
    expect(inStockAlert.statusCode).toBe(422);

    // Temporarily set one variant to 0 stock, subscribe, verify Anti-IDOR, delete
    const dbVar = await migrator.query<{ stock_available: number }>(
      "SELECT stock_available FROM commerce.product_variants WHERE id = $1",
      [variant.id]
    );
    restoredVariantId = variant.id;
    restoredVariantStock = dbVar.rows[0]!.stock_available;
    await migrator.query(
      "UPDATE commerce.product_variants SET stock_available = 0 WHERE id = $1",
      [variant.id]
    );

    const sub = await ctx.app.inject({
      method: "POST",
      url: "/api/store/alerts/back-in-stock",
      headers: { cookie: budiCookie },
      payload: { variantId: variant.id },
    });
    expect(sub.statusCode).toBe(201);
    const alertId = (sub.json() as { id: string }).id;

    const alertIdor = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/alerts/back-in-stock/${alertId}`,
      headers: { cookie: secondUserCookie },
    });
    expect(alertIdor.statusCode).toBe(404);

    const alertDel = await ctx.app.inject({
      method: "DELETE",
      url: `/api/store/alerts/back-in-stock/${alertId}`,
      headers: { cookie: budiCookie },
    });
    expect(alertDel.statusCode).toBe(200);
  });

  it("rate-limits excessive requests with 429 Too Many Requests", async () => {
    const limitedCtx = await buildCustomerApp({
      env,
      rateLimits: { catalogPerMin: 2, searchPerMin: 2 },
    });
    await limitedCtx.app.ready();
    try {
      await clearRateLimits(redis);
      const r1 = await limitedCtx.app.inject({ method: "GET", url: "/api/store/search/suggest?q=nike" });
      const r2 = await limitedCtx.app.inject({ method: "GET", url: "/api/store/search/suggest?q=nike" });
      const r3 = await limitedCtx.app.inject({ method: "GET", url: "/api/store/search/suggest?q=nike" });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r3.statusCode).toBe(429);
      expect(r3.headers["retry-after"]).toBeTruthy();
    } finally {
      await limitedCtx.close();
      await clearRateLimits(redis);
    }
  });
});
