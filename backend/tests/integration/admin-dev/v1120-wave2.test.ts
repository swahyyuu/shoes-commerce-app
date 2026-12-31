import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateNonSequentialId, type AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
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

describe("v1.12.0 Wave 2: Color Accordions, Independent Variant Fields, Duplicate 422 Guards & From Rp Price Rollup (FR-1200-04)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let shopCtx: CustomerAppInstance;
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
    shopCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), shopCtx.app.ready()]);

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
          "DELETE FROM commerce.page_impressions WHERE product_id = ANY($1::text[])",
          [createdProductIds]
        );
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
      await Promise.allSettled([
        opsCtx?.app.close(),
        shopCtx?.app.close(),
        redis?.quit(),
        migrator?.end(),
      ]);
    }
  });

  it("creates and edits 2 colors with 2+ EU sizes in Color 1, keeps independent price/stock/threshold, preserves variant IDs, and excludes soft-deleted cheaper variant from catalog minPriceIdr", async () => {
    const sku = `AUS-W2-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    createdSkus.push(sku);

    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        skuBaseCode: sku,
        name: "Wave 2 Accordion Test Runner",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Multi-color multi-size runner verifying independent variant fields and price rollup.",
        weightGrams: 920,
        lowStockThreshold: 5,
        status: "active",
        variants: [
          {
            colorway: "Triple White",
            sizeEu: 41,
            priceIdr: 1500000,
            stockAvailable: 12,
            lowStockThreshold: 3,
            sku: `${sku}-WHT-41`,
          },
          {
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1650000,
            stockAvailable: 8,
            lowStockThreshold: 7,
            sku: `${sku}-WHT-42`,
          },
          {
            colorway: "Obsidian Black",
            sizeEu: 42,
            priceIdr: 1200000,
            stockAvailable: 5,
            lowStockThreshold: 2,
            sku: `${sku}-BLK-42`,
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      product: {
        id: string;
        skuBaseCode: string;
        variants: Array<{
          id: string;
          colorway: string;
          sizeEu: number;
          priceIdr: number;
          stockAvailable: number;
          lowStockThreshold: number;
        }>;
      };
    }>().product;
    createdProductIds.push(created.id);
    expect(created.variants).toHaveLength(3);

    const w41 = created.variants.find((v) => v.colorway === "Triple White" && v.sizeEu === 41)!;
    const w42 = created.variants.find((v) => v.colorway === "Triple White" && v.sizeEu === 42)!;
    const b42 = created.variants.find((v) => v.colorway === "Obsidian Black" && v.sizeEu === 42)!;

    // Independent per-variant thresholds preserved (NOT overwritten by top-level lowStockThreshold=5)
    expect(w41.lowStockThreshold).toBe(3);
    expect(w42.lowStockThreshold).toBe(7);
    expect(b42.lowStockThreshold).toBe(2);
    expect(w41.priceIdr).toBe(1500000);
    expect(w42.priceIdr).toBe(1650000);
    expect(b42.priceIdr).toBe(1200000);

    // Edit preserves existing variant IDs while updating one row independently
    const patchRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}`,
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        variants: [
          {
            id: w41.id,
            colorway: "Triple White",
            sizeEu: 41,
            priceIdr: 1500000,
            stockAvailable: 14,
            lowStockThreshold: 4,
          },
          {
            id: w42.id,
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1700000,
            stockAvailable: 6,
            lowStockThreshold: 7,
          },
          {
            id: b42.id,
            colorway: "Obsidian Black",
            sizeEu: 42,
            priceIdr: 1200000,
            stockAvailable: 5,
            lowStockThreshold: 2,
          },
        ],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patchedVars = patchRes.json<{ product: { variants: typeof created.variants } }>().product.variants;
    expect(patchedVars.find((v) => v.id === w41.id)?.stockAvailable).toBe(14);
    expect(patchedVars.find((v) => v.id === w42.id)?.priceIdr).toBe(1700000);
    expect(patchedVars.find((v) => v.id === b42.id)?.id).toBe(b42.id);

    // Storefront catalog API returns minPriceIdr=1200000, maxPriceIdr=1700000, hasPriceRange=true
    const catBefore = await shopCtx.app.inject({
      method: "GET",
      url: `/api/store/catalog?q=${encodeURIComponent("Wave 2 Accordion Test Runner")}`,
    });
    expect(catBefore.statusCode).toBe(200);
    const beforeItem = catBefore.json<{
      items: Array<{ id: string; minPriceIdr: number; maxPriceIdr: number; hasPriceRange: boolean }>;
    }>().items.find((p) => p.id === created.id)!;
    expect(beforeItem.minPriceIdr).toBe(1200000);
    expect(beforeItem.maxPriceIdr).toBe(1700000);
    expect(beforeItem.hasPriceRange).toBe(true);

    // Soft-delete cheaper Obsidian Black colorway (is_active = false); verify catalog excludes it
    const deactRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}/variants/deactivate-colorway`,
      headers: { cookie: managerCookie },
      payload: { colorway: "Obsidian Black" },
    });
    expect(deactRes.statusCode).toBe(200);

    const catAfter = await shopCtx.app.inject({
      method: "GET",
      url: `/api/store/catalog?q=${encodeURIComponent("Wave 2 Accordion Test Runner")}`,
    });
    expect(catAfter.statusCode).toBe(200);
    const afterItem = catAfter.json<{
      items: Array<{ id: string; minPriceIdr: number; maxPriceIdr: number; hasPriceRange: boolean }>;
    }>().items.find((p) => p.id === created.id)!;
    expect(afterItem.minPriceIdr).toBe(1500000);
    expect(afterItem.maxPriceIdr).toBe(1700000);
    expect(afterItem.hasPriceRange).toBe(true);

    // Min-1 active primary color guard remains intact (409)
    const minOneRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}/variants/deactivate-colorway`,
      headers: { cookie: managerCookie },
      payload: { colorway: "Triple White" },
    });
    expect(minOneRes.statusCode).toBe(409);
  });

  it("rejects duplicate normalized (color, size_eu) and duplicate variant SKU inside payload with HTTP 422 and structured issues", async () => {
    const sku = `AUS-W2D-${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;

    const dupPairRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        skuBaseCode: sku,
        name: "Wave 2 Dup Pair Runner",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Testing duplicate normalized color and EU size blocking.",
        weightGrams: 900,
        status: "active",
        variants: [
          {
            colorway: "Sail  White",
            sizeEu: 42,
            priceIdr: 1500000,
            stockAvailable: 5,
            lowStockThreshold: 2,
          },
          {
            colorway: "sail white",
            sizeEu: 42,
            priceIdr: 1550000,
            stockAvailable: 3,
            lowStockThreshold: 2,
          },
        ],
      },
    });
    expect(dupPairRes.statusCode).toBe(422);
    const dupPairBody = dupPairRes.json<{
      error: string;
      issues?: Array<{ path: string; message: string }>;
    }>();
    expect(dupPairBody.error).toBe("VALIDATION_ERROR");
    expect(dupPairBody.issues?.some((i) => i.path === "variants.1.sizeEu")).toBe(true);

    const dupSkuRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        skuBaseCode: sku,
        name: "Wave 2 Dup SKU Runner",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Testing duplicate variant SKU blocking across rows.",
        weightGrams: 900,
        status: "active",
        variants: [
          {
            colorway: "White",
            sizeEu: 41,
            priceIdr: 1500000,
            stockAvailable: 5,
            sku: "AUS-DUP-01",
          },
          {
            colorway: "Black",
            sizeEu: 42,
            priceIdr: 1550000,
            stockAvailable: 3,
            sku: "aus-dup-01",
          },
        ],
      },
    });
    expect(dupSkuRes.statusCode).toBe(422);
    const dupSkuBody = dupSkuRes.json<{
      error: string;
      issues?: Array<{ path: string; message: string }>;
    }>();
    expect(dupSkuBody.error).toBe("VALIDATION_ERROR");
    expect(dupSkuBody.issues?.some((i) => i.path === "variants.1.sku")).toBe(true);
  });

  it("keeps Wave 1 blank Add Product payload rejected with HTTP 422", async () => {
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: "AUS-W2-BLANK",
        name: "",
        brand: "",
        brandOrigin: "",
        gender: "",
        activityCategory: "",
        status: "",
        description: "",
        variants: [{ colorway: "", sizeEu: "", priceIdr: "", stockAvailable: "", sku: "" }],
      },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json<{ error: string; issues?: Array<{ path: string; message: string }> }>();
    expect(body.error).toBe("VALIDATION_ERROR");
    expect(Array.isArray(body.issues)).toBe(true);
  });
});
