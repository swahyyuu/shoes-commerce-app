import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AddressSchema,
  CustomerProfileUpdateSchema,
  CustomerRegisterSchema,
} from "@aus/shared/contracts";
import { generateNonSequentialId, type AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

describe("v1.11.0 Wave 3: Multi-Color Variant Add/Update (#9a) & Server Zod Input-Class Parity (#9b)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";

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

    const loginStaff = async (email: string, password: string) => {
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1",
        [email]
      );
      const res = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      });
      expect(res.statusCode).toBe(200);
      return extractStaffCookie(res.headers["set-cookie"]);
    };

    staff1Cookie = await loginStaff(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaff(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaff(DEV_EMAIL, DEV_PASS);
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
      if (createdSkus.length > 0) {
        for (const sku of createdSkus) {
          await migrator.query(
            "DELETE FROM commerce.notifications WHERE title LIKE $1 OR link_path LIKE $2",
            [`%${sku}%`, `%${sku}%`]
          );
        }
      }
    } finally {
      await opsCtx?.close();
      await redis?.quit();
      await migrator?.end();
    }
  });

  it("creates a mixed-name product, preserves primary variant ID when adding a second color option, blocks duplicate variant (409), blocks Basic Admin (403), and writes audit log", async () => {
    const sku = `AUS-W3-${generateNonSequentialId(16).slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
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
        name: "Air Jordan 1 Low W3 Test",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        activityCategory: "basketball_hightop",
        description: "Mixed name product created for multi-color variant integration test.",
        weightGrams: 950,
        isDraft: false,
        variants: [
          {
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1799000,
            stockAvailable: 12,
            lowStockThreshold: 5,
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      product: { id: string; skuBaseCode: string; variants: Array<{ id: string; colorway: string; priceIdr: number; stockAvailable: number }> };
    }>().product;
    createdProductIds.push(created.id);
    const primaryVarId = created.variants[0]!.id;
    expect(primaryVarId).toMatch(/^var_/);

    // Basic Admin is forbidden (403)
    const forbiddenRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}`,
      headers: {
        cookie: staff1Cookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        variants: [
          { id: primaryVarId, colorway: "Triple White", sizeEu: 42, priceIdr: 1799000, stockAvailable: 10 },
        ],
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Manager updates existing primary variant (keeping ID) AND adds a second color option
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
            id: primaryVarId,
            colorway: "Triple White",
            sizeEu: 42,
            priceIdr: 1849000,
            stockAvailable: 9,
            lowStockThreshold: 5,
          },
          {
            colorway: "Sail / Crimson",
            sizeEu: 42,
            priceIdr: 1899000,
            stockAvailable: 7,
            lowStockThreshold: 5,
          },
        ],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json<{
      product: { variants: Array<{ id: string; colorway: string; priceIdr: number; stockAvailable: number }> };
    }>().product;
    expect(updated.variants).toHaveLength(2);
    const white = updated.variants.find((v) => v.colorway === "Triple White")!;
    const sail = updated.variants.find((v) => v.colorway === "Sail / Crimson")!;
    expect(white.id).toBe(primaryVarId);
    expect(white.priceIdr).toBe(1849000);
    expect(white.stockAvailable).toBe(9);
    expect(sail.id).toMatch(/^var_/);
    expect(sail.id).not.toBe(primaryVarId);
    expect(sail.priceIdr).toBe(1899000);
    expect(sail.stockAvailable).toBe(7);

    // Duplicate variant option rejected cleanly with 409
    const dupRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/products/${created.id}`,
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": sku,
      },
      payload: {
        variants: [
          {
            colorway: "Sail / Crimson",
            sizeEu: 42,
            priceIdr: 1999000,
            stockAvailable: 3,
          },
        ],
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // Audit log recorded
    const audRes = await migrator.query<{ event_type: string }>(
      "SELECT event_type FROM ops.audit_logs WHERE target_type = 'product' AND target_id = $1 AND event_type = 'PRODUCT_UPDATED' LIMIT 1",
      [sku]
    );
    expect(audRes.rows[0]?.event_type).toBe("PRODUCT_UPDATED");
  });

  it("enforces server Zod input-class parity: rejects letters in numeric-only fields and digits in alpha-only fields with 422 while preserving mixed & password fields", async () => {
    // 1. Product numeric fields reject alphabetic strings (422)
    const badProd = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": "BADNUM1",
      },
      payload: {
        skuBaseCode: "BADNUM1",
        name: "Air Jordan 1 Bad Numeric",
        brand: "Nike",
        brandOrigin: "imported",
        gender: "unisex",
        description: "Testing strict server numeric validation rejection.",
        weightGrams: "abc",
        variants: [
          {
            colorway: "Black",
            sizeEu: 42,
            priceIdr: "abc",
            stockAvailable: "xyz",
          },
        ],
      },
    });
    expect(badProd.statusCode).toBe(422);

    // 2. Coupon numeric fields reject alphabetic strings (422)
    const badCoupon = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: {
        cookie: managerCookie,
        "x-typed-confirmation-token": "BADCPN3",
      },
      payload: {
        code: "BADCPN3",
        discountType: "fixed_idr",
        discountValue: "fifty",
        minBuyIdr: "abc",
        usageLimit: 10,
        startsAt: "2026-12-01T00:00:00.000Z",
        expiresAt: "2027-01-01T00:00:00.000Z",
      },
    });
    expect(badCoupon.statusCode).toBe(422);

    // 3. Staff fullName rejects digits (422)
    const badStaff = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/staff",
      headers: {
        cookie: devCookie,
        "x-typed-confirmation-token": "CREATE-STAFF",
      },
      payload: {
        fullName: "Rina 123",
        username: "rina.badnum",
        email: "rina.badnum@aus.local",
        role: "ordinary_admin",
      },
    });
    expect(badStaff.statusCode).toBe(422);

    // 4. Shared customer schemas enforce alpha-only names & numeric-only phone/postal
    expect(
      CustomerProfileUpdateSchema.safeParse({ fullName: "Budi 99" }).success
    ).toBe(false);
    expect(
      CustomerProfileUpdateSchema.safeParse({ fullName: "Budi Hartono" }).success
    ).toBe(true);
    expect(
      AddressSchema.safeParse({
        label: "Home",
        recipientName: "Sari 42",
        recipientPhone: "081234567890",
        province: "Jawa Barat",
        city: "Bandung",
        district: "Coblong",
        postalCode: "40132",
        streetAddress: "Jl. Sudirman No. 10",
        latitude: -6.9,
        longitude: 107.6,
        isDefault: true,
      }).success
    ).toBe(false);
    expect(
      AddressSchema.safeParse({
        label: "Home",
        recipientName: "Sari Kusuma",
        recipientPhone: "0812abc67890",
        province: "Jawa Barat",
        city: "Bandung",
        district: "Coblong",
        postalCode: "40132",
        streetAddress: "Jl. Sudirman No. 10",
        latitude: -6.9,
        longitude: 107.6,
        isDefault: true,
      }).success
    ).toBe(false);
    expect(
      AddressSchema.safeParse({
        label: "Home",
        recipientName: "Sari Kusuma",
        recipientPhone: "081234567890",
        province: "Jawa Barat",
        city: "Bandung",
        district: "Coblong",
        postalCode: "40132",
        streetAddress: "Jl. Sudirman No. 10",
        latitude: -6.9,
        longitude: 107.6,
        isDefault: true,
      }).success
    ).toBe(true);
    // Password untouched / mixed allowed
    expect(
      CustomerRegisterSchema.safeParse({
        fullName: "Budi Hartono",
        email: "budi.w3@aus.local",
        password: "Mixed!Pass2026#9",
        acceptedTerms: true,
      }).success
    ).toBe(true);
  });
});
