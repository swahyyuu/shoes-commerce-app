import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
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

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

async function makeRealPngBuffer(width: number, height: number, noisy = false): Promise<Buffer> {
  const raw = noisy
    ? crypto.randomBytes(width * height * 3)
    : Buffer.alloc(width * height * 3, 180);
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: noisy ? 0 : 6 })
    .toBuffer();
}

describe("v1.12.0 Wave 1: Blank Add Product DTO Validation & PNG Hero Image Upload Fix (FR-1200-01..03)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let shopCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  const createdImageFiles: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    shopCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), shopCtx.app.ready()]);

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
  });

  afterAll(async () => {
    for (const filename of createdImageFiles) {
      await fs.unlink(path.resolve(env.UPLOAD_DIR, "products", filename)).catch(() => undefined);
    }
    await Promise.allSettled([
      opsCtx?.app.close(),
      shopCtx?.app.close(),
      redis?.quit(),
      migrator?.end(),
    ]);
  });

  it("rejects blank/unselected default POST /api/ops/products with HTTP 422 and field-level issues (FR-1200-01)", async () => {
    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products",
      headers: { cookie: managerCookie },
      payload: {
        skuBaseCode: "AUS-TEST-BLK-0001",
        name: "",
        brand: "",
        brandOrigin: "",
        gender: "",
        activityCategory: "",
        status: "",
        description: "",
        variants: [{ colorway: "", sizeEu: "", priceIdr: "", stockAvailable: "" }],
      },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json<{ error: string; issues?: Array<{ path: string; message: string }> }>();
    expect(body.error).toBe("VALIDATION_ERROR");
    expect(Array.isArray(body.issues)).toBe(true);
    const paths = (body.issues ?? []).map((i) => i.path);
    expect(paths).toContain("name");
    expect(paths).toContain("brand");
    expect(paths).toContain("brandOrigin");
    expect(paths).toContain("gender");
    expect(paths).toContain("activityCategory");
    expect(paths).toContain("status");
    expect(paths).toContain("description");
  });

  it("enforces 401 unauth, 403 Basic Admin, and 415 spoofed bytes on POST /api/ops/products/image (FR-1200-03)", async () => {
    const smallPng = await makeRealPngBuffer(64, 64);

    const unauth = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      payload: { filename: "hero.png", mimeType: "image/png", dataBase64: smallPng.toString("base64") },
    });
    expect(unauth.statusCode).toBe(401);

    const basic = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      headers: { cookie: staff1Cookie },
      payload: { filename: "hero.png", mimeType: "image/png", dataBase64: smallPng.toString("base64") },
    });
    expect(basic.statusCode).toBe(403);

    const spoof = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      headers: { cookie: managerCookie },
      payload: {
        filename: "spoof.png",
        mimeType: "image/png",
        dataBase64: Buffer.from("<html>not a real png</html>").toString("base64"),
      },
    });
    expect(spoof.statusCode).toBe(415);
  });

  it("uploads a real PNG (< 5MB) and serves verified EXIF-stripped image/webp on both store and ops routes (FR-1200-03)", async () => {
    const pngBuf = await makeRealPngBuffer(400, 400, true);
    expect(pngBuf.length).toBeGreaterThan(200_000);
    expect(pngBuf.length).toBeLessThan(5 * 1024 * 1024);

    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      headers: { cookie: managerCookie },
      payload: {
        filename: "sneaker-hero.png",
        mimeType: "image/png",
        dataBase64: `data:image/png;base64,${pngBuf.toString("base64")}`,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ filename: string; url: string; publicUrl: string; width: number; height: number }>();
    expect(body.filename).toMatch(/\.webp$/);
    createdImageFiles.push(body.filename);
    expect(body.url).toBe(`/api/ops/products/images/${body.filename}`);
    expect(body.publicUrl).toBe(`/api/store/products/images/${body.filename}`);
    expect(body.width).toBe(400);
    expect(body.height).toBe(400);

    // Ops preview endpoint serves image/webp for Manager/Dev
    const opsImg = await opsCtx.app.inject({
      method: "GET",
      url: body.url,
      headers: { cookie: managerCookie },
    });
    expect(opsImg.statusCode).toBe(200);
    expect(opsImg.headers["content-type"]).toBe("image/webp");
    expect(opsImg.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(opsImg.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");

    // Storefront public endpoint serves verified image/webp
    const storeImg = await shopCtx.app.inject({
      method: "GET",
      url: body.publicUrl,
    });
    expect(storeImg.statusCode).toBe(200);
    expect(storeImg.headers["content-type"]).toBe("image/webp");
    expect(storeImg.headers["x-content-type-options"]).toBe("nosniff");
    expect(storeImg.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(storeImg.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");
  });

  it("accepts a ~4.6 MB real PNG whose base64 JSON exceeds the old 6 MB Fastify bodyLimit (FR-1200-03)", async () => {
    const bigPng = await makeRealPngBuffer(1280, 1280, true);
    expect(bigPng.length).toBeGreaterThan(4_550_000);
    expect(bigPng.length).toBeLessThan(5 * 1024 * 1024);

    const payloadJson = JSON.stringify({
      filename: "large-hero.png",
      mimeType: "image/png",
      dataBase64: `data:image/png;base64,${bigPng.toString("base64")}`,
    });
    expect(Buffer.byteLength(payloadJson)).toBeGreaterThan(6 * 1024 * 1024);

    const res = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      headers: { cookie: managerCookie, "content-type": "application/json" },
      payload: payloadJson,
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ filename: string }>();
    expect(body.filename).toMatch(/\.webp$/);
    createdImageFiles.push(body.filename);
  });
});
