import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  extractCookiePair as extractCookiePairWithPrefix,
  generateTotp,
  loadTestEnv,
  loginCustomerTwoStep,
  REPO_ROOT,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF1_EMAIL = "staff1@aus.local";
const STAFF1_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_EMAIL = "budi@aus.local";
const CUSTOMER_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const CUSTOMER_PIN = "482917"; // gitleaks:allow

const TEST_UPLOAD_DIR = path.join(REPO_ROOT, "tmp", `test-w3-uploads-${Date.now()}`);

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePairWithPrefix(header, "aus_staff.");

function buildMultipart(
  fields: Record<string, string>,
  files: Array<{ fieldName: string; filename: string; contentType: string; content: Buffer }>
): { payload: Buffer; contentType: string } {
  const boundary = `----ausW3Boundary${Date.now()}`;
  const chunks: Buffer[] = [];
  for (const [key, val] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`
      )
    );
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.fieldName}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`
      )
    );
    chunks.push(f.content);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("v1.10.0 Wave 3: Attribute Auto-Code, Universal 1B WebP Uploads, Checklist Coupons & Audit Exports", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let analyticsRoDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;

  let staff1Cookie = "";
  let managerCookie = "";
  let devCookie = "";
  let customerCookie = "";

  const createdAttrIds: string[] = [];
  const createdCouponIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdAuditIds: string[] = [];
  let realJpgExif: Buffer;
  let realPng: Buffer;
  let realWebp: Buffer;

  async function loginStaff(email: string, password: string): Promise<string> {
    const loginRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/auth/login",
      payload: { email, password, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
    });
    expect(loginRes.statusCode).toBe(200);
    return extractStaffCookie(loginRes.headers["set-cookie"]);
  }

  beforeAll(async () => {
    await fs.mkdir(TEST_UPLOAD_DIR, { recursive: true });
    realJpgExif = await sharp({
      create: { width: 32, height: 24, channels: 3, background: { r: 185, g: 28, b: 46 } },
    })
      .withExif({ IFD0: { Make: "AlphaCam", Artist: "GPS-EXIF-SECRET-LOC" } })
      .jpeg({ quality: 90 })
      .toBuffer();
    realPng = await sharp({
      create: { width: 32, height: 24, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 1 } },
    })
      .png()
      .toBuffer();
    realWebp = await sharp({
      create: { width: 32, height: 24, channels: 3, background: { r: 40, g: 160, b: 80 } },
    })
      .webp({ quality: 85 })
      .toBuffer();

    env = loadTestEnv({ UPLOAD_DIR: TEST_UPLOAD_DIR });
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

    redis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
    await redis.connect();
    await resetRedisAuthKeys(redis);

    // Clear stale Redis keys & TOTP step cleanly
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    await resetRedisAuthKeys(redis);

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

    const loginStaffReset = async (email: string, password: string): Promise<string> => {
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = $1", [email]);
      return loginStaff(email, password);
    };
    staff1Cookie = await loginStaffReset(STAFF1_EMAIL, STAFF1_PASS);
    managerCookie = await loginStaffReset(MANAGER_EMAIL, MANAGER_PASS);
    devCookie = await loginStaffReset(DEV_EMAIL, DEV_PASS);
    const custLogin = await loginCustomerTwoStep(custCtx.app, {
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASS,
      pin: CUSTOMER_PIN,
    });
    expect(custLogin.statusCode).toBe(200);
    customerCookie = custLogin.cookie;
  });

  afterAll(async () => {
    try {
      await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: customerCookie } }).catch(() => undefined);
      if (createdTicketIds.length > 0) {
        await migrator.query("DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_ticket_status_history WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])", [createdTicketIds]);
        await migrator.query("DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])", [createdTicketIds]);
      }
      if (createdCouponIds.length > 0) {
        await migrator.query("DELETE FROM commerce.coupons WHERE id = ANY($1::text[])", [createdCouponIds]);
      }
      if (createdAttrIds.length > 0) {
        await migrator.query("DELETE FROM commerce.catalog_attributes WHERE id = ANY($1::text[])", [createdAttrIds]);
      }
      if (createdAuditIds.length > 0) {
        await migrator.query("DELETE FROM ops.audit_logs WHERE id = ANY($1::text[])", [createdAuditIds]).catch(() => undefined);
      }
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL").catch(() => undefined);
      await resetRedisAuthKeys(redis).catch(() => undefined);
    } finally {
      await Promise.allSettled([
        opsCtx?.close(),
        custCtx?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        analyticsRoDb?.end(),
        redis?.quit(),
      ]);
      await fs.rm(TEST_UPLOAD_DIR, { recursive: true, force: true });
    }
  });

  it("Migration 025 applies 2x idempotently (count:25) and preserves least-privilege coupon DB grants", async () => {
    const run1 = await runMigrations(env);
    const run2 = await runMigrations(env);
    expect(run1.length).toBeGreaterThanOrEqual(25);
    expect(run2.length).toBe(run1.length);
    expect(run2).toContain("025_v1100_coupon_checklist_terms_and_customer_note.sql");

    const cols = await migrator.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'commerce' AND table_name = 'coupons'
         AND column_name = ANY($1::text[])`,
      [["min_qty", "applicable_categories", "first_order_only", "max_uses_per_customer", "customer_note"]]
    );
    expect(cols.rows.map((r) => r.column_name).sort()).toEqual([
      "applicable_categories",
      "customer_note",
      "first_order_only",
      "max_uses_per_customer",
      "min_qty",
    ]);

    // customer & analytics RO inherit existing table-level grants on commerce.coupons:
    // customer may SELECT/UPDATE (for checkout quota increment) but NOT INSERT or DELETE;
    // analytics RO is strictly SELECT-only.
    expect((await customerDb.query("SELECT min_qty, customer_note FROM commerce.coupons LIMIT 1")).rowCount).toBe(1);
    await expect(
      customerDb.query("DELETE FROM commerce.coupons WHERE code = 'NOPE'")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      analyticsRoDb.query("UPDATE commerce.coupons SET customer_note = 'tampered'")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      analyticsRoDb.query("DELETE FROM commerce.coupons WHERE code = 'NOPE'")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("#8: auto-generates uppercase URL/SKU-safe attribute codes, handles collisions without 500, and denies Basic Admin (403)", async () => {
    const uniqueTag = generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "K");
    const label = `W3 Trail & Pace ${uniqueTag}!`;

    const basicRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: staff1Cookie },
      payload: { kind: "brand", label },
    });
    expect(basicRes.statusCode).toBe(403);

    const first = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: managerCookie },
      payload: { kind: "brand", label },
    });
    expect(first.statusCode).toBe(201);
    const attr1 = (first.json() as { attribute: { id: string; code: string } }).attribute;
    createdAttrIds.push(attr1.id);
    expect(attr1.code).toMatch(/^[A-Z0-9-]+$/);
    expect(attr1.code).toContain("W3-TRAIL-PACE");

    // Duplicate label omits code -> server appends -2 collision suffix cleanly (201, no 500)
    const second = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: devCookie },
      payload: { kind: "brand", label },
    });
    expect(second.statusCode).toBe(201);
    const attr2 = (second.json() as { attribute: { id: string; code: string } }).attribute;
    createdAttrIds.push(attr2.id);
    expect(attr2.code).toBe(`${attr1.code}-2`);

    // Low stock threshold numeric auto-code
    const thr = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/catalog-attributes",
      headers: { cookie: managerCookie },
      payload: { kind: "low_stock_threshold", label: `Threshold ${uniqueTag} 37 pairs`, numericValue: 37 },
    });
    expect(thr.statusCode).toBe(201);
    const attr3 = (thr.json() as { attribute: { id: string; code: string } }).attribute;
    createdAttrIds.push(attr3.id);
    expect(attr3.code).toMatch(/^LOW-STOCK-37/);
  });

  it("#9: enforces Option 1B JPG/PNG/WebP -> EXIF-stripped .webp across support, product, and banner uploads and rejects SVG/GIF/spoofed files", async () => {
    const spoofPayloads = [
      { filename: "xss.svg", mimeType: "image/svg+xml", buf: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>") },
      { filename: "anim.gif", mimeType: "image/gif", buf: Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;") },
      { filename: "fake.jpg", mimeType: "image/jpeg", buf: Buffer.from("<html>not an image</html>") },
    ];

    // 1. Admin Product Image upload: Basic Admin 403, spoofed 415, JPG/PNG/WebP -> clean EXIF-stripped .webp
    const basicProdImg = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/products/image",
      headers: { cookie: staff1Cookie },
      payload: { filename: "shoe.jpg", mimeType: "image/jpeg", dataBase64: realJpgExif.toString("base64") },
    });
    expect(basicProdImg.statusCode).toBe(403);

    for (const s of spoofPayloads) {
      const bad = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/products/image",
        headers: { cookie: managerCookie },
        payload: { filename: s.filename, mimeType: s.mimeType, dataBase64: s.buf.toString("base64") },
      });
      expect(bad.statusCode).toBe(415);
    }

    for (const good of [
      { filename: "shoe.jpg", mimeType: "image/jpeg", buf: realJpgExif },
      { filename: "shoe.png", mimeType: "image/png", buf: realPng },
      { filename: "shoe.webp", mimeType: "image/webp", buf: realWebp },
    ]) {
      const ok = await opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/products/image",
        headers: { cookie: managerCookie },
        payload: { filename: good.filename, mimeType: good.mimeType, dataBase64: good.buf.toString("base64") },
      });
      expect(ok.statusCode).toBe(201);
      const body = ok.json() as { filename: string; publicUrl: string };
      expect(body.filename).toMatch(/\.webp$/);

      const streamRes = await custCtx.app.inject({ method: "GET", url: body.publicUrl });
      expect(streamRes.statusCode).toBe(200);
      expect(streamRes.headers["content-type"]).toBe("image/webp");
      expect(streamRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(streamRes.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(streamRes.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");
      const meta = await sharp(streamRes.rawPayload).metadata();
      expect(meta.exif).toBeUndefined();
    }

    // 2. Admin Flash Sale Banner upload: spoofed 415, JPG & PNG accepted and converted to EXIF-stripped .webp
    const badBanner = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales/banner",
      headers: { cookie: managerCookie },
      payload: { filename: "bad.svg", mimeType: "image/svg+xml", dataBase64: Buffer.from("<svg/>").toString("base64") },
    });
    expect(badBanner.statusCode).toBe(415);

    const jpgBanner = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/flash-sales/banner",
      headers: { cookie: managerCookie },
      payload: { filename: "hero.jpg", mimeType: "image/jpeg", dataBase64: realJpgExif.toString("base64") },
    });
    expect(jpgBanner.statusCode).toBe(201);
    const bannerBody = jpgBanner.json() as { filename: string; publicUrl: string };
    expect(bannerBody.filename).toMatch(/\.webp$/);
    const bannerBytes = await custCtx.app.inject({ method: "GET", url: bannerBody.publicUrl });
    expect(bannerBytes.statusCode).toBe(200);
    expect(bannerBytes.headers["content-type"]).toBe("image/webp");
    expect(bannerBytes.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(bannerBytes.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect((await sharp(bannerBytes.rawPayload).metadata()).exif).toBeUndefined();

    // 3. Customer Support Ticket Evidence (multipart /api/store/tickets): accepts JPG, PNG, and WebP -> EXIF-stripped .webp; rejects SVG
    const badMp = buildMultipart(
      { category: "other", subject: "Invalid SVG evidence check", message: "Testing SVG rejection on support ticket creation." },
      [{ fieldName: "files", filename: "evil.svg", contentType: "image/svg+xml", content: Buffer.from("<svg/>") }]
    );
    const badTicket = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { cookie: customerCookie, "content-type": badMp.contentType },
      payload: badMp.payload,
    });
    expect(badTicket.statusCode).toBe(415);

    const okMp = buildMultipart(
      { category: "other", subject: "Option 1B JPG PNG WebP test", message: "Attaching one JPG with EXIF, one PNG, and one WebP photo." },
      [
        { fieldName: "files", filename: "sole.jpg", contentType: "image/jpeg", content: realJpgExif },
        { fieldName: "files", filename: "box.png", contentType: "image/png", content: realPng },
        { fieldName: "files", filename: "heel.webp", contentType: "image/webp", content: realWebp },
      ]
    );
    const okTicket = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { cookie: customerCookie, "content-type": okMp.contentType },
      payload: okMp.payload,
    });
    expect(okTicket.statusCode).toBe(201);
    const rawTicketBody = okTicket.json() as { id?: string; ticket?: { id: string; attachments: Array<{ mimeType: string; url: string }> }; attachments?: Array<{ mimeType: string; url: string }> };
    const ticketId = rawTicketBody.ticket?.id ?? rawTicketBody.id!;
    const ticketAttachments = rawTicketBody.ticket?.attachments ?? rawTicketBody.attachments ?? [];
    createdTicketIds.push(ticketId);
    expect(ticketAttachments).toHaveLength(3);
    for (const att of ticketAttachments) {
      expect(att.mimeType).toBe("image/webp");
      const fileRes = await custCtx.app.inject({
        method: "GET",
        url: att.url,
        headers: { cookie: customerCookie },
      });
      expect(fileRes.statusCode).toBe(200);
      expect(fileRes.headers["content-type"]).toBe("image/webp");
      expect(fileRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(fileRes.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(fileRes.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");
      expect((await sharp(fileRes.rawPayload).metadata()).exif).toBeUndefined();
    }
  });

  it("#10: enforces checklist coupon T&C rules server-side and exposes customerNote on storefront payloads", async () => {
    // Load two non-flash products (one running, one non-running if available)
    const prodRes = await migrator.query<{ id: string; activity_category: string; variant_id: string; price_idr: string }>(
      `SELECT p.id, p.activity_category, pv.id AS variant_id, pv.price_idr::text
       FROM commerce.products p
       JOIN LATERAL (
         SELECT id, price_idr FROM commerce.product_variants
         WHERE product_id = p.id AND stock_available >= 3
         ORDER BY price_idr ASC LIMIT 1
       ) pv ON TRUE
       WHERE p.archived_at IS NULL
         AND p.id NOT IN (
           SELECT unnest(ARRAY(SELECT jsonb_array_elements_text(target_product_ids_json)))
           FROM commerce.flash_sales WHERE status = 'active' AND paused_at IS NULL
         )
       ORDER BY p.activity_category ASC, p.id ASC`
    );
    const runningProd = prodRes.rows.find((p) => p.activity_category === "running") ?? prodRes.rows[0]!;
    const otherProd = prodRes.rows.find((p) => p.id !== runningProd.id && p.activity_category !== runningProd.activity_category) ?? prodRes.rows[1]!;

    const code = `W3CHK${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "C")}`;
    const noteText = "Buy at least 2 running pairs totaling Rp 500.000 to unlock Rp 75.000 off.";

    // Basic Admin 403
    const basicCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: staff1Cookie },
      payload: {
        code,
        discountType: "fixed_idr",
        discountValue: 75000,
        usageLimit: 50,
        startsAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2028-01-01T00:00:00.000Z",
        typedConfirmationToken: code,
      },
    });
    expect(basicCreate.statusCode).toBe(403);

    // Manager creates checklist coupon
    const createRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: managerCookie },
      payload: {
        code,
        discountType: "fixed_idr",
        discountValue: 75000,
        minBuyIdr: 500000,
        minQty: 2,
        applicableProductIds: [runningProd.id],
        applicableCategories: [runningProd.activity_category],
        firstOrderOnly: false,
        maxUsesPerCustomer: 1,
        usageLimit: 50,
        customerNote: noteText,
        startsAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2028-01-01T00:00:00.000Z",
        isActive: true,
        isDraft: false,
        typedConfirmationToken: code,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdCoupon = (createRes.json() as { coupon: { id: string; customerNote: string; minQty: number; applicableCategories: string[]; termsSummaryList: string[] } }).coupon;
    createdCouponIds.push(createdCoupon.id);
    expect(createdCoupon.customerNote).toBe(noteText);
    expect(createdCoupon.minQty).toBe(2);
    expect(createdCoupon.applicableCategories).toEqual([runningProd.activity_category]);

    // Storefront public coupons exposes customerNote + termsSummaryList
    const pubList = await custCtx.app.inject({ method: "GET", url: "/api/store/coupons" });
    expect(pubList.statusCode).toBe(200);
    const pubMatch = (pubList.json() as { coupons: Array<{ code: string; customerNote?: string; termsSummaryList?: string[] }> }).coupons.find(
      (c) => c.code === code
    );
    expect(pubMatch?.customerNote).toBe(noteText);
    expect(pubMatch?.termsSummaryList?.join(" ")).toContain("Min. 2 items");

    // Wrong product/category -> 422
    await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: customerCookie } });
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: customerCookie },
      payload: { variantId: otherProd.variant_id, quantity: 2 },
    });
    const wrongScope = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: customerCookie },
      payload: { couponCode: code },
    });
    expect(wrongScope.statusCode).toBe(422);

    // Matching product, qty=1 (below minQty=2) -> 422
    await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: customerCookie } });
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: customerCookie },
      payload: { variantId: runningProd.variant_id, quantity: 1 },
    });
    const lowQty = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: customerCookie },
      payload: { couponCode: code },
    });
    expect(lowQty.statusCode).toBe(422);
    expect(lowQty.body).toMatch(/at least 2 eligible item/i);

    // Matching product, qty=2 -> 200 valid with customerNote
    await custCtx.app.inject({ method: "DELETE", url: "/api/store/cart", headers: { cookie: customerCookie } });
    await custCtx.app.inject({
      method: "POST",
      url: "/api/store/cart/items",
      headers: { cookie: customerCookie },
      payload: { variantId: runningProd.variant_id, quantity: 2 },
    });
    const validRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: customerCookie },
      payload: { couponCode: code },
    });
    expect(validRes.statusCode).toBe(200);
    const validBody = validRes.json() as { valid: boolean; discountAmountIdr: number; customerNote: string };
    expect(validBody.valid).toBe(true);
    expect(validBody.discountAmountIdr).toBe(75000);
    expect(validBody.customerNote).toBe(noteText);

    // First-order-only check rejects customer with existing non-cancelled orders
    const foCode = `W3FO${generateNonSequentialId(16).slice(0, 5).toUpperCase().replace(/[^A-Z0-9]/g, "F")}`;
    const foCreate = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/coupons",
      headers: { cookie: devCookie },
      payload: {
        code: foCode,
        discountType: "fixed_idr",
        discountValue: 25000,
        firstOrderOnly: true,
        usageLimit: 10,
        startsAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2028-01-01T00:00:00.000Z",
        isActive: true,
        typedConfirmationToken: foCode,
      },
    });
    expect(foCreate.statusCode).toBe(201);
    createdCouponIds.push((foCreate.json() as { coupon: { id: string } }).coupon.id);

    const priorCount = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.orders o JOIN auth_customer.users u ON u.id = o.user_id WHERE u.email_masked = 'b***@aus.local' AND o.status NOT IN ('cancelled','refunded')"
    );
    const foCheck = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/coupons/validate",
      headers: { cookie: customerCookie },
      payload: { couponCode: foCode },
    });
    if ((priorCount.rows[0]?.count ?? 0) > 0) {
      expect(foCheck.statusCode).toBe(422);
      expect(foCheck.body).toMatch(/first-time/i);
    } else {
      expect(foCheck.statusCode).toBe(200);
    }
  });

  it("#14: exports Order, Product, and Chat Audit reports in .html, .pdf, and .csv (Basic Admin 403, nosniff, XSS-escaped, formula-neutralized, bell notif)", async () => {
    const markerId = `ord_w3exp_${generateNonSequentialId(16)}`;
    const xssReason = "=SUM(1,2) <script>alert('xss')</script> contact budi@aus.local";
    const audId = `aud_w3exp_${generateNonSequentialId(16)}`;
    await migrator.query(
      `INSERT INTO ops.audit_logs (
         id, actor_id, actor_role, event_type, target_type, target_id, after_json, ip_summary, reason
       ) VALUES ($1,'test_mgr','admin_manager','ORDER_STATUS_UPDATED','order',$2,$3::jsonb,'127.0.0.1',$4)`,
      [
        audId,
        markerId,
        JSON.stringify({ email: "secret-leak@aus.local", passwordHash: "should-never-leak" }),
        xssReason,
      ]
    );
    createdAuditIds.push(audId);

    for (const scope of ["order", "product", "chat"] as const) {
      for (const deniedCookie of [staff1Cookie, managerCookie]) {
        const denied = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}/export?format=csv`,
          headers: { cookie: deniedCookie },
        });
        expect(denied.statusCode).toBe(403);
      }

      for (const fmt of ["html", "pdf", "csv"] as const) {
        const qs = scope === "order" ? `format=${fmt}&q=${encodeURIComponent(markerId)}` : `format=${fmt}`;
        const res = await opsCtx.app.inject({
          method: "GET",
          url: `/api/ops/audit/${scope}/export?${qs}`,
          headers: { cookie: devCookie },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(String(res.headers["content-disposition"])).toContain("attachment;");
        expect(res.body).not.toContain("secret-leak@aus.local");
        expect(res.body).not.toContain("should-never-leak");
        expect(res.body).not.toContain("budi@aus.local");
        if (fmt === "html") {
          expect(res.body.toLowerCase()).not.toContain("<script");
          if (scope === "order") {
            expect(res.body).toContain("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;");
          }
        }
        if (fmt === "pdf") {
          expect(res.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
        }
        if (fmt === "csv" && scope === "order") {
          expect(res.body).toContain("'=SUM(1,2)");
        }
      }
    }

    const notifRes = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ops.notifications
       WHERE category = 'reports' AND event_type = 'REPORT_GENERATED'
         AND title LIKE 'Audit Export Downloaded%'`
    );
    expect(notifRes.rows[0]?.count ?? 0).toBeGreaterThanOrEqual(9);
  });
});
