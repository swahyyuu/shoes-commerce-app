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

describe("v1.12.0 Wave 3: Migration 030, OR Case-Insensitive Unique Product Name/SKU Base Code & Variant SKU Persistence (FR-1200-05)", () => {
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
      await Promise.allSettled([
        opsCtx?.app.close(),
        redis?.quit(),
        migrator?.end(),
      ]);
    }
  });

  it("has non-partial unique indexes on commerce.products and nullable sku + partial unique index on commerce.product_variants", async () => {
    const idxRes = await migrator.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef
       FROM pg_indexes
       WHERE schemaname = 'commerce'
         AND indexname IN (
           'idx_products_name_lower_unique',
           'idx_products_sku_base_upper_unique',
           'idx_product_variants_sku_upper_unique'
         )
       ORDER BY indexname ASC`
    );
    expect(idxRes.rows.map((r) => r.indexname)).toEqual([
      "idx_product_variants_sku_upper_unique",
      "idx_products_name_lower_unique",
      "idx_products_sku_base_upper_unique",
    ]);
    const nameIdx = idxRes.rows.find((r) => r.indexname === "idx_products_name_lower_unique")!;
    const skuIdx = idxRes.rows.find((r) => r.indexname === "idx_products_sku_base_upper_unique")!;
    const varIdx = idxRes.rows.find((r) => r.indexname === "idx_product_variants_sku_upper_unique")!;
    expect(nameIdx.indexdef).not.toMatch(/WHERE/i);
    expect(skuIdx.indexdef).not.toMatch(/WHERE/i);
    expect(varIdx.indexdef).toMatch(/WHERE/i);
  });

  it("rejects duplicate name OR duplicate SKU base code (case/space insensitive), both together, and archived collisions with HTTP 409", async () => {
    const tag = randomTag();
    const skuA = `AUS-W3A-${tag}`;
    const nameA = `Wave 3 Unique Runner ${tag}`;
    const varSkuA1 = `W3-SKU-${tag}-41`;
    const varSkuA2 = `W3-SKU-${tag}-42`;
    createdSkus.push(skuA);

    const createA = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuA },
      payload: {
        skuBaseCode: skuA,
        name: nameA,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Baseline product for Wave 3 OR uniqueness and variant SKU persistence tests.",
        weightGrams: 920,
        status: "active",
        variants: [
          { colorway: "White", sizeEu: 41, priceIdr: 1500000, stockAvailable: 10, lowStockThreshold: 3, sku: varSkuA1 },
          { colorway: "White", sizeEu: 42, priceIdr: 1550000, stockAvailable: 8, lowStockThreshold: 3, sku: varSkuA2 },
        ],
      },
    });
    expect(createA.statusCode).toBe(201);
    const prodA = createA.json<{
      product: { id: string; skuBaseCode: string; name: string; variants: Array<{ id: string; sku?: string; sizeEu: number }> };
    }>().product;
    createdProductIds.push(prodA.id);
    expect(prodA.variants.find((v) => v.sizeEu === 41)?.sku).toBe(varSkuA1);
    expect(prodA.variants.find((v) => v.sizeEu === 42)?.sku).toBe(varSkuA2);

    // Confirm persisted in Postgres and returned on GET /api/ops/products
    const listRes = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/products?q=${encodeURIComponent(skuA)}`,
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listedA = listRes.json<{
      products: Array<{ id: string; variants: Array<{ id: string; sku?: string; sizeEu: number }> }>;
    }>().products.find((p) => p.id === prodA.id)!;
    expect(listedA.variants.find((v) => v.sizeEu === 41)?.sku).toBe(varSkuA1);
    expect(listedA.variants.find((v) => v.sizeEu === 42)?.sku).toBe(varSkuA2);

    // 1. Duplicate Product Name (different SKU Base Code, case & spaces) -> 409 targeting name
    const skuOther = `AUS-W3B-${tag}`;
    const dupNameRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuOther },
      payload: {
        skuBaseCode: skuOther,
        name: `  ${nameA.toUpperCase()}  `,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Should fail because normalized product name matches existing row.",
        weightGrams: 920,
        status: "active",
        variants: [{ colorway: "Black", sizeEu: 41, priceIdr: 1500000, stockAvailable: 5 }],
      },
    });
    expect(dupNameRes.statusCode).toBe(409);
    const dupNameBody = dupNameRes.json<{
      error: string;
      message: string;
      issues?: Array<{ path: string; code?: string; message: string }>;
    }>();
    expect(dupNameBody.error).toBe("DUPLICATE_PRODUCT_NAME");
    expect(dupNameBody.message).toBe("Product name already exists");
    expect(dupNameBody.issues?.some((i) => i.path === "name" && i.message === "Product name already exists")).toBe(true);

    // 2. Duplicate SKU Base Code (different Product Name, case & spaces) -> 409 targeting skuBaseCode
    const dupSkuRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuA },
      payload: {
        skuBaseCode: `  ${skuA.toLowerCase()}  `,
        name: `Completely Different Name ${tag}`,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Should fail because normalized SKU base code matches existing row.",
        weightGrams: 920,
        status: "active",
        variants: [{ colorway: "Black", sizeEu: 41, priceIdr: 1500000, stockAvailable: 5 }],
      },
    });
    expect(dupSkuRes.statusCode).toBe(409);
    const dupSkuBody = dupSkuRes.json<{
      error: string;
      message: string;
      issues?: Array<{ path: string; code?: string; message: string }>;
    }>();
    expect(dupSkuBody.error).toBe("DUPLICATE_SKU_BASE_CODE");
    expect(dupSkuBody.message).toBe("SKU base code already exists");
    expect(dupSkuBody.issues?.some((i) => i.path === "skuBaseCode" && i.message === "SKU base code already exists")).toBe(true);

    // 3. Both Product Name AND SKU Base Code collide -> 409 listing BOTH issues
    const dupBothRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuA },
      payload: {
        skuBaseCode: skuA.toLowerCase(),
        name: `  ${nameA.toLowerCase()}  `,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Should fail with both name and skuBaseCode field issues.",
        weightGrams: 920,
        status: "active",
        variants: [{ colorway: "Black", sizeEu: 41, priceIdr: 1500000, stockAvailable: 5 }],
      },
    });
    expect(dupBothRes.statusCode).toBe(409);
    const dupBothBody = dupBothRes.json<{
      issues?: Array<{ path: string; code?: string; message: string }>;
    }>();
    expect(dupBothBody.issues?.map((i) => i.path).sort()).toEqual(["name", "skuBaseCode"]);

    // 4. Cross-product duplicate variant SKU -> 409 DUPLICATE_VARIANT_SKU targeting variants.0.sku
    const skuC = `AUS-W3C-${tag}`;
    const dupVarSkuRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuC },
      payload: {
        skuBaseCode: skuC,
        name: `Cross Product Var SKU ${tag}`,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Should fail because variant SKU collides with another product's variant.",
        weightGrams: 920,
        status: "active",
        variants: [
          { colorway: "Grey", sizeEu: 40, priceIdr: 1400000, stockAvailable: 4, sku: `  ${varSkuA1.toLowerCase()} ` },
        ],
      },
    });
    expect(dupVarSkuRes.statusCode).toBe(409);
    const dupVarSkuBody = dupVarSkuRes.json<{
      error: string;
      issues?: Array<{ path: string; code?: string; message: string }>;
    }>();
    expect(dupVarSkuBody.error).toBe("DUPLICATE_VARIANT_SKU");
    expect(dupVarSkuBody.issues?.some((i) => i.path === "variants.0.sku")).toBe(true);

    // 5. Create Product B cleanly, then test Edit self-exclusion (200) vs colliding with A (409)
    const skuB = `AUS-W3B-${tag}`;
    const nameB = `Wave 3 Second Runner ${tag}`;
    createdSkus.push(skuB);
    const createB = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuB },
      payload: {
        skuBaseCode: skuB,
        name: nameB,
        brand: "Adidas",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Second product used to test Edit self-exclusion and cross-product collisions.",
        weightGrams: 900,
        status: "active",
        variants: [
          { colorway: "Black", sizeEu: 42, priceIdr: 1600000, stockAvailable: 7, sku: `W3-SKU-${tag}-B42` },
        ],
      },
    });
    expect(createB.statusCode).toBe(201);
    const prodB = createB.json<{
      product: { id: string; variants: Array<{ id: string; sku?: string }> };
    }>().product;
    createdProductIds.push(prodB.id);

    // Edit B saving its OWN name & SKU Base Code (different case/spaces) + updating variant SKU -> 200
    const updatedVarSkuB = `W3-SKU-${tag}-B42-UPD`;
    const selfPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${prodB.id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuB },
      payload: {
        name: nameB,
        skuBaseCode: skuB,
        variants: [
          {
            id: prodB.variants[0]!.id,
            colorway: "Black",
            sizeEu: 42,
            priceIdr: 1600000,
            stockAvailable: 9,
            lowStockThreshold: 5,
            sku: updatedVarSkuB,
          },
        ],
      },
    });
    expect(selfPatch.statusCode).toBe(200);
    expect(
      selfPatch.json<{ product: { variants: Array<{ sku?: string }> } }>().product.variants[0]?.sku
    ).toBe(updatedVarSkuB);

    // Partial PATCH omitting variant sku preserves saved sku (never wipes it to NULL)
    const preserveSkuPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${prodB.id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuB },
      payload: {
        variants: [
          {
            id: prodB.variants[0]!.id,
            colorway: "Black",
            sizeEu: 42,
            priceIdr: 1610000,
            stockAvailable: 9,
            lowStockThreshold: 5,
          },
        ],
      },
    });
    expect(preserveSkuPatch.statusCode).toBe(200);
    expect(
      preserveSkuPatch.json<{ product: { variants: Array<{ sku?: string }> } }>().product.variants[0]?.sku
    ).toBe(updatedVarSkuB);

    // Edit B changing name to A's name -> 409 DUPLICATE_PRODUCT_NAME
    const collideNamePatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${prodB.id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuB },
      payload: { name: `  ${nameA.toUpperCase()}  ` },
    });
    expect(collideNamePatch.statusCode).toBe(409);
    expect(collideNamePatch.json<{ error: string }>().error).toBe("DUPLICATE_PRODUCT_NAME");

    // Edit B changing SKU Base Code to A's SKU Base Code -> 409 DUPLICATE_SKU_BASE_CODE
    const collideSkuPatch = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${prodB.id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuB },
      payload: { skuBaseCode: skuA.toLowerCase() },
    });
    expect(collideSkuPatch.statusCode).toBe(409);
    expect(collideSkuPatch.json<{ error: string }>().error).toBe("DUPLICATE_SKU_BASE_CODE");

    // 6. Archive Product A -> archived row keeps Product Name AND SKU Base Code reserved (409)
    const archRes = await opsCtx.app.inject({
      method: "DELETE",
      url: `/api/ops/products/${prodA.id}`,
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuA },
    });
    expect(archRes.statusCode).toBe(200);

    const archNameRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": `AUS-W3D-${tag}` },
      payload: {
        skuBaseCode: `AUS-W3D-${tag}`,
        name: nameA,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Must be blocked because archived product reserves Product Name.",
        weightGrams: 920,
        status: "active",
        variants: [{ colorway: "Blue", sizeEu: 41, priceIdr: 1500000, stockAvailable: 3 }],
      },
    });
    expect(archNameRes.statusCode).toBe(409);
    expect(archNameRes.json<{ error: string }>().error).toBe("DUPLICATE_PRODUCT_NAME");

    const archSkuRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuA },
      payload: {
        skuBaseCode: skuA,
        name: `Fresh Name Against Archived SKU ${tag}`,
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "running",
        description: "Must be blocked because archived product reserves SKU Base Code.",
        weightGrams: 920,
        status: "active",
        variants: [{ colorway: "Blue", sizeEu: 41, priceIdr: 1500000, stockAvailable: 3 }],
      },
    });
    expect(archSkuRes.statusCode).toBe(409);
    expect(archSkuRes.json<{ error: string }>().error).toBe("DUPLICATE_SKU_BASE_CODE");

    // 7. Concurrent DB-level 23505 race guard: direct DB uniqueness enforces case/space invariants
    await expect(
      migrator.query(
        `INSERT INTO commerce.products (
           id, public_id_a, public_id_b, seo_slug, sku_base_code, name, brand,
           brand_origin, gender, description, weight_grams, images_json
         ) VALUES ($1,$2,$3,$4,$5,$6,'Nike','imported','unisex','Race check product description.',900,'[]'::jsonb)`,
        [`prd_race_${tag}`, `ra${tag}`, `rb${tag}`, `race-${tag.toLowerCase()}`, ` ${skuA.toLowerCase()} `, `Race Unique Name ${tag}`]
      )
    ).rejects.toMatchObject({ code: "23505" });

    // 8. Blank variant SKUs store as SQL NULL so multiple blank SKUs never collide
    const skuNullTest = `AUS-W3N-${tag}`;
    createdSkus.push(skuNullTest);
    const nullSkuRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie, "x-typed-confirmation-token": skuNullTest },
      payload: {
        skuBaseCode: skuNullTest,
        name: `Wave 3 Blank Variant SKUs ${tag}`,
        brand: "Vans",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "casual_lifestyle",
        description: "Verifies multiple blank variant SKUs persist as SQL NULL without unique collisions.",
        weightGrams: 850,
        status: "active",
        variants: [
          { colorway: "White", sizeEu: 40, priceIdr: 999000, stockAvailable: 5, sku: "   " },
          { colorway: "White", sizeEu: 41, priceIdr: 999000, stockAvailable: 5, sku: "" },
        ],
      },
    });
    expect(nullSkuRes.statusCode).toBe(201);
    const nullProdId = nullSkuRes.json<{ product: { id: string } }>().product.id;
    createdProductIds.push(nullProdId);
    const dbNullCheck = await migrator.query<{ sku: string | null }>(
      "SELECT sku FROM commerce.product_variants WHERE product_id = $1",
      [nullProdId]
    );
    expect(dbNullCheck.rows.every((r) => r.sku === null)).toBe(true);
  });
});
