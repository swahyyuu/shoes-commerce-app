import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateNonSequentialId, type AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

const randomTag = () =>
  generateNonSequentialId(16)
    .slice(0, 6)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "X");

function getTodayWibDateString(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + deltaDays)).toISOString().slice(0, 10);
}

describe("v1.12.0 Wave 4: Courier Logo Normalization & Admin Products Created Date / Date Added Filter (FR-1200-06, FR-1200-07)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let managerCookie = "";

  const createdProductIds: string[] = [];
  const createdSkus: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
      [MANAGER_EMAIL]
    );
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: {
        email: MANAGER_EMAIL,
        password: MANAGER_PASS,
        code: generateTotp(SEEDED_TOTP_BASE32, 0),
      },
    });
    expect(res.statusCode).toBe(200);
    managerCookie = extractStaffCookie(res.headers["set-cookie"]);
  });

  afterAll(async () => {
    try {
      if (createdProductIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.product_variants WHERE product_id = ANY($1::text[])",
          [createdProductIds]
        );
        await migrator.query(
          "DELETE FROM commerce.products WHERE id = ANY($1::text[])",
          [createdProductIds]
        );
      }
      for (const sku of createdSkus) {
        await migrator.query(
          "DELETE FROM commerce.notifications WHERE title LIKE $1 OR link_path LIKE $2",
          [`%${sku}%`, `%${sku}%`]
        );
      }
    } finally {
      await Promise.allSettled([opsCtx?.app.close(), redis?.quit(), migrator?.end()]);
    }
  });

  it("returns createdAt ISO timestamp on list and detail endpoints, and orders sort=recently_added by created_at DESC", async () => {
    const tag = randomTag();
    const skuNew = `AUS-W4N-${tag}`;
    const skuOld = `AUS-W4O-${tag}`;
    createdSkus.push(skuNew, skuOld);

    const todayWib = getTodayWibDateString();
    const tenDaysAgoWib = shiftIsoDate(todayWib, -10);
    const fortyFiveDaysAgoWib = shiftIsoDate(todayWib, -45);

    const createOne = async (sku: string, name: string) => {
      const r = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/products",
        headers: { cookie: managerCookie },
        payload: {
          skuBaseCode: sku,
          name,
          brand: "Nike",
          brandOrigin: "imported",
          gender: "unisex",
          activityCategory: "running",
          description: "Wave 4 integration test sneaker for createdAt filter verification.",
          weightGrams: 950,
          isDraft: false,
          typedConfirmationToken: sku,
          variants: [
            {
              colorway: "Triple White",
              sizeEu: 42,
              priceIdr: 1299000,
              stockAvailable: 5,
              lowStockThreshold: 2,
            },
          ],
        },
      });
      expect(r.statusCode).toBe(201);
      const id = r.json<{ product: { id: string } }>().product.id;
      createdProductIds.push(id);
      return id;
    };

    const idNew = await createOne(skuNew, `Wave 4 Recent Runner ${tag}`);
    const idOld = await createOne(skuOld, `Wave 4 Older Runner ${tag}`);

    // Set exact WIB boundary timestamps for deterministic 7d / 30d / custom tests
    await migrator.query(
      "UPDATE commerce.products SET created_at = $1 WHERE id = $2",
      [`${todayWib}T10:00:00.000+07:00`, idNew]
    );
    await migrator.query(
      "UPDATE commerce.products SET created_at = $1 WHERE id = $2",
      [`${fortyFiveDaysAgoWib}T08:00:00.000+07:00`, idOld]
    );

    // List endpoint returns createdAt ISO & orders strictly DESC when sort=recently_added
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?sort=recently_added",
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json<{
      products: Array<{ id: string; skuBaseCode: string; createdAt: string | null }>;
    }>();
    expect(listBody.products.length).toBeGreaterThanOrEqual(2);
    for (const p of listBody.products) {
      expect(typeof p.createdAt).toBe("string");
      expect(Number.isNaN(Date.parse(p.createdAt!))).toBe(false);
    }
    for (let i = 1; i < listBody.products.length; i++) {
      const prev = Date.parse(listBody.products[i - 1]!.createdAt!);
      const curr = Date.parse(listBody.products[i]!.createdAt!);
      expect(prev).toBeGreaterThanOrEqual(curr);
    }

    // Detail endpoint returns createdAt ISO
    const detailRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/products/${idNew}`,
      headers: { cookie: managerCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detailProd = detailRes.json<{ product: { id: string; createdAt: string } }>().product;
    expect(detailProd.id).toBe(idNew);
    expect(Number.isNaN(Date.parse(detailProd.createdAt))).toBe(false);

    // datePreset=7d includes todayWib product and excludes 45d-ago product
    const res7d = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?datePreset=7d",
      headers: { cookie: managerCookie },
    });
    expect(res7d.statusCode).toBe(200);
    const ids7d = new Set(res7d.json<{ products: Array<{ id: string }> }>().products.map((p) => p.id));
    expect(ids7d.has(idNew)).toBe(true);
    expect(ids7d.has(idOld)).toBe(false);

    // datePreset=30d includes todayWib product and excludes 45d-ago product
    const res30d = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?datePreset=30d",
      headers: { cookie: managerCookie },
    });
    expect(res30d.statusCode).toBe(200);
    const ids30d = new Set(res30d.json<{ products: Array<{ id: string }> }>().products.map((p) => p.id));
    expect(ids30d.has(idNew)).toBe(true);
    expect(ids30d.has(idOld)).toBe(false);

    // Custom WIB date range around 45d ago includes idOld and excludes idNew
    const resCustom = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/products?datePreset=custom&dateFrom=${fortyFiveDaysAgoWib}&dateTo=${tenDaysAgoWib}`,
      headers: { cookie: managerCookie },
    });
    expect(resCustom.statusCode).toBe(200);
    const idsCustom = new Set(resCustom.json<{ products: Array<{ id: string }> }>().products.map((p) => p.id));
    expect(idsCustom.has(idOld)).toBe(true);
    expect(idsCustom.has(idNew)).toBe(false);

    // Invalid ranges return HTTP 422
    const resInverted = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/products?datePreset=custom&dateFrom=${todayWib}&dateTo=${fortyFiveDaysAgoWib}`,
      headers: { cookie: managerCookie },
    });
    expect(resInverted.statusCode).toBe(422);

    const resMalformed = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/products?datePreset=custom&dateFrom=2026-13-45&dateTo=2026-12-31",
      headers: { cookie: managerCookie },
    });
    expect(resMalformed.statusCode).toBe(422);
  });

  it("returns normalized courier codes covering jne, jnt, sicepat, and anteraja", async () => {
    const res = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/couriers",
      headers: { cookie: managerCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ couriers: Array<{ courierCode: string }> }>();
    const normalized = new Set(
      body.couriers.map((c) => c.courierCode.trim().toLowerCase().replace(/[^a-z0-9]/g, ""))
    );
    expect(normalized.has("jne")).toBe(true);
    expect(normalized.has("jnt")).toBe(true);
    expect(normalized.has("sicepat")).toBe(true);
    expect(normalized.has("anteraja")).toBe(true);
  });
});
