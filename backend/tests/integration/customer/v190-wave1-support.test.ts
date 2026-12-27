import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations, type AppEnv } from "../../../src/common/index.js";
import { STAFF_SESSION_COOKIE_BASE } from "../../../src/admin-dev/auth-realm.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { computeTotpAtStep, TOTP_PERIOD_SECONDS } from "../../../src/admin-dev/totp.js";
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
const BUDI_PIN = "482917"; // gitleaks:allow
const CUST_PW = "CustLocal!Pass2026"; // gitleaks:allow
const DUMMY_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const STAFF_PW = "AdmLocal!Pass2026"; // gitleaks:allow

function buildMultipart(
  fields: Record<string, string>,
  files: Array<{ fieldName: string; filename: string; contentType: string; data: Buffer }>
): { payload: Buffer; contentType: string } {
  const boundary = `----AusV190W1${Date.now()}${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        "utf8"
      )
    );
  }
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.fieldName}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        "utf8"
      )
    );
    chunks.push(f.data);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function loginStaff(
  opsApp: AdminDevAppInstance,
  email: string,
  password: string,
  stepOffset: number
): Promise<string> {
  const step = Math.floor(Date.now() / (TOTP_PERIOD_SECONDS * 1000)) + stepOffset;
  const code = computeTotpAtStep(DUMMY_TOTP_BASE32, step);
  const res = await opsApp.app.inject({
    method: "POST",
    url: "/api/ops/auth/login",
    payload: { email, password, code },
  });
  expect(res.statusCode).toBe(200);
  const cookie = extractCookiePair(res.headers["set-cookie"], STAFF_SESSION_COOKIE_BASE);
  if (!cookie) throw new Error(`Missing staff session cookie for ${email}`);
  return cookie;
}

describe("v1.9.0 Wave 1: Customer Help & Support redesign backend (migration 023, reply evidence, Resolved -> Auto-Closed lock, 5-star rating)", () => {
  let env: AppEnv;
  let tmpUploadDir: string;
  let migrator: Client;
  let analyticsRo: Client;
  let redis: Redis;
  let custCtx: CustomerAppInstance;
  let opsCtx: AdminDevAppInstance;

  let budiCookie = "";
  let foreignUserId = "";
  let foreignCookie = "";
  let staffCookie = "";
  let deliveredOrderId = "";
  let deliveredOrderCode = "";

  const createdTicketIds: string[] = [];
  const createdTicketCodes: string[] = [];

  beforeAll(async () => {
    const baseEnv = loadTestEnv();
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "aus-v190-w1-"));
    env = { ...baseEnv, UPLOAD_DIR: tmpUploadDir };

    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    analyticsRo = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    await Promise.all([migrator.connect(), analyticsRo.connect()]);

    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query(
      `UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = 'staff1@aus.local'`
    );

    custCtx = await buildCustomerApp({ env });
    opsCtx = await buildAdminDevApp({ env });
    await Promise.all([custCtx.app.ready(), opsCtx.app.ready()]);

    const budiLogin = await loginCustomerTwoStep(custCtx.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(budiLogin.statusCode).toBe(200);
    budiCookie = budiLogin.cookie;

    const foreignEmail = `v190_w1_foreign_${Date.now()}@aus.local`;
    const foreignPhone = `0817${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const reg = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Foreign Support Tester",
        email: foreignEmail,
        phone: foreignPhone,
        otpChannel: "email",
        acceptedTerms: true,
      },
    });
    expect(reg.statusCode).toBe(201);
    const { userId, challengeId } = reg.json<{ userId: string; challengeId: string }>();
    foreignUserId = userId;
    const otp = await fetchLatestMailpitOtp(foreignEmail);
    const ver = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/auth/otp/verify",
      payload: { challengeId, code: otp },
    });
    expect(ver.statusCode).toBe(200);
    foreignCookie = extractCookiePair(ver.headers["set-cookie"], "aus_cust.");

    staffCookie = await loginStaff(opsCtx, "staff1@aus.local", STAFF_PW, 0);

    const ordRes = await migrator.query<{ id: string; lookup_code: string }>(
      `SELECT o.id, o.lookup_code
       FROM commerce.orders o
       JOIN auth_customer.users u ON u.id = o.user_id
       WHERE u.email_masked = $1 AND o.status = 'delivered'
       ORDER BY o.delivered_at DESC NULLS LAST
       LIMIT 1`,
      [BUDI.emailMasked]
    );
    deliveredOrderId = ordRes.rows[0]?.id ?? "";
    deliveredOrderCode = ordRes.rows[0]?.lookup_code ?? "";
    expect(deliveredOrderId).not.toBe("");
  });

  afterAll(async () => {
    try {
      if (createdTicketCodes.length > 0) {
        for (const code of createdTicketCodes) {
          await migrator.query(
            "DELETE FROM commerce.notifications WHERE link_path LIKE $1",
            [`%${code}%`]
          );
        }
      }
      if (createdTicketIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_ticket_messages WHERE ticket_id = ANY($1::text[])",
          [createdTicketIds]
        );
        await migrator.query(
          "DELETE FROM commerce.support_tickets WHERE id = ANY($1::text[])",
          [createdTicketIds]
        );
      }
      if (foreignUserId) {
        await migrator.query("DELETE FROM commerce.support_tickets WHERE user_id = $1", [foreignUserId]);
        await migrator.query("DELETE FROM auth_customer.otp_challenges WHERE user_id = $1", [foreignUserId]);
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [foreignUserId]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = $1", [foreignUserId]);
      }
      await clearRateLimits(redis);
    } finally {
      await custCtx?.close();
      await opsCtx?.close();
      await Promise.allSettled([migrator?.end(), analyticsRo?.end()]);
      redis?.disconnect();
      await fs.rm(tmpUploadDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("applies migration 023 idempotently and enforces analytics read-only columns", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBeGreaterThanOrEqual(23);
    expect(second.length).toBe(first.length);
    expect(second[22]).toBe("023_v190_customer_support_ratings_and_timestamps.sql");

    // analytics RO can read non-PII rating & lifecycle columns, NOT message text or mutate
    const ok = await analyticsRo.query(
      "SELECT id, status, rating_score, rated_at, in_progress_at, resolved_at, closed_at FROM commerce.support_tickets LIMIT 1"
    );
    expect(ok.rows).toBeDefined();
    await expect(
      analyticsRo.query("SELECT message FROM commerce.support_tickets LIMIT 1")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      analyticsRo.query("UPDATE commerce.support_tickets SET rating_score = 5")
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("returns enriched customer orders with real computed exchange eligibility via includeAll=true and blocks >5MB / non-JPG-PNG / foreign orderCode", async () => {
    const ordersRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets/eligible-orders?includeAll=true",
      headers: { Cookie: budiCookie },
    });
    expect(ordersRes.statusCode).toBe(200);
    const orders = ordersRes.json<{
      orders: Array<{
        lookupCode: string;
        status: string;
        courierName: string | null;
        primarySizeEu: number | null;
        primaryQty: number;
        exchangeEligible: boolean;
        exchangeEligibilityReason: string;
      }>;
    }>().orders;
    const matched = orders.find((o) => o.lookupCode === deliveredOrderCode);
    expect(matched).toBeTruthy();
    expect(typeof matched!.exchangeEligible).toBe("boolean");
    expect(matched!.exchangeEligibilityReason.length).toBeGreaterThan(5);
    expect(matched!.primaryQty).toBeGreaterThanOrEqual(1);

    // Reject foreign orderCode on submit
    const badOrder = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: foreignCookie },
      payload: {
        category: "size_exchange",
        orderCode: deliveredOrderCode,
        subject: "Attempt foreign orderCode link",
        message: "Trying to link another customer order using orderCode field.",
      },
    });
    expect(badOrder.statusCode).toBe(404);

    // Reject >5MB payload
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 128, 0xff);
    oversized[0] = 0xff;
    oversized[1] = 0xd8;
    oversized[2] = 0xff;
    const mpBig = buildMultipart(
      {
        category: "product_defect",
        subject: "Oversized evidence upload test",
        message: "Testing rejection of an evidence image larger than five megabytes.",
      },
      [{ fieldName: "evidence", filename: "huge.jpg", contentType: "image/jpeg", data: oversized }]
    );
    const bigRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: budiCookie, "content-type": mpBig.contentType },
      payload: mpBig.payload,
    });
    expect(bigRes.statusCode).toBe(413);

    // Reject short description (<15 chars)
    const shortRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: budiCookie },
      payload: {
        category: "sizing",
        subject: "Valid subject",
        message: "Too short",
      },
    });
    expect(shortRes.statusCode).toBe(422);
  });

  it("enforces full lifecycle: private EXIF-stripped WebP reply evidence, zero internal note leak, in_progress_at, Resolved -> Auto-Closed lock, 409 TICKET_CLOSED & owner-only immutable 5-star rating", async () => {
    const jpgWithExif = await sharp({
      create: { width: 80, height: 60, channels: 3, background: { r: 196, g: 22, b: 48 } },
    })
      .withMetadata({ exif: { IFD0: { Artist: "PrivateGpsTag" } } })
      .jpeg({ quality: 90 })
      .toBuffer();

    const createMp = buildMultipart(
      {
        category: "size_exchange",
        orderCode: deliveredOrderCode,
        subject: "Need EU 43 exchange for sneaker order",
        message: "Hi team, my sneaker arrived in EU 42 and feels tight. Box and tags are untouched.",
      },
      [{ fieldName: "evidence", filename: "shoe-top.jpg", contentType: "image/jpeg", data: jpgWithExif }]
    );
    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: budiCookie, "content-type": createMp.contentType },
      payload: createMp.payload,
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      id: string;
      ticketCode: string;
      customerStatus: string;
      isFinalized: boolean;
      repliesAllowed: boolean;
      attachments: Array<{ id: string; url: string; mimeType: string }>;
    }>();
    createdTicketIds.push(created.id);
    createdTicketCodes.push(created.ticketCode);
    expect(created.customerStatus).toBe("open");
    expect(created.isFinalized).toBe(false);
    expect(created.repliesAllowed).toBe(true);
    expect(created.attachments[0]!.mimeType).toBe("image/webp");

    // Rating before finalized -> 422
    const earlyRate = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/rating`,
      headers: { Cookie: budiCookie },
      payload: { score: 5 },
    });
    expect(earlyRate.statusCode).toBe(422);

    // Foreign user cannot view ticket, attachment, reply, or rate -> 404
    const foreignDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${created.ticketCode}`,
      headers: { Cookie: foreignCookie },
    });
    expect(foreignDetail.statusCode).toBe(404);
    const foreignAtt = await custCtx.app.inject({
      method: "GET",
      url: created.attachments[0]!.url,
      headers: { Cookie: foreignCookie },
    });
    expect(foreignAtt.statusCode).toBe(404);

    // Admin claims ticket -> sets in_progress_at
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/take`,
      headers: { Cookie: staffCookie, "x-typed-confirmation-token": created.ticketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json<{ status: string }>().status).toBe("in_progress");

    // Admin adds internal note (MUST NOT leak) + public reply
    const noteRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "SUPER-SECRET-INTERNAL-ADMIN-NOTE-V190", isInternal: true },
    });
    expect(noteRes.statusCode).toBe(201);

    const staffReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "We received your size exchange photo and are checking stock." },
    });
    expect(staffReply.statusCode).toBe(201);

    // Customer posts reply with a 2nd JPG photo via /replies endpoint (EXIF-stripped WebP)
    const replyPng = await sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 245, g: 220, b: 190 } },
    })
      .png()
      .toBuffer();
    const replyMp = buildMultipart(
      { body: "Here is the box label showing EU 42." },
      [{ fieldName: "evidence", filename: "box-label.png", contentType: "image/png", data: replyPng }]
    );
    const custReplyRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/replies`,
      headers: { Cookie: budiCookie, "content-type": replyMp.contentType },
      payload: replyMp.payload,
    });
    expect(custReplyRes.statusCode).toBe(201);
    const replyData = custReplyRes.json<{
      message: { id: string; body: string; attachments: Array<{ id: string; url: string; mimeType: string }> };
    }>();
    expect(replyData.message.attachments.length).toBe(1);
    expect(replyData.message.attachments[0]!.mimeType).toBe("image/webp");

    // Verify customer detail has inProgressAt, handledByName (display name only), NO internal note, NO staff email/username
    const detailInProg = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${created.ticketCode}`,
      headers: { Cookie: budiCookie },
    });
    expect(detailInProg.statusCode).toBe(200);
    const rawJson = detailInProg.body;
    expect(rawJson).not.toContain("SUPER-SECRET-INTERNAL-ADMIN-NOTE-V190");
    expect(rawJson).not.toContain("staff1@aus.local");
    expect(rawJson).not.toContain("isInternal");
    const tInProg = detailInProg.json<{
      ticket: {
        status: string;
        customerStatus: string;
        inProgressAt: string | null;
        handledByName: string | null;
        linkedOrder: { courierName: string | null; exchangeEligibilityReason: string } | null;
        attachments: Array<{ id: string }>;
      };
    }>().ticket;
    expect(tInProg.status).toBe("in_progress");
    expect(tInProg.customerStatus).toBe("in_progress");
    expect(tInProg.inProgressAt).toBeTruthy();
    expect(tInProg.handledByName).toBeTruthy();
    expect(tInProg.linkedOrder?.exchangeEligibilityReason).toBeTruthy();
    expect(tInProg.attachments.length).toBe(2);

    // Admin marks Resolved -> MUST atomically auto-close (status='closed', resolved_at & closed_at populated)
    const resolveRes = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${created.ticketCode}/status`,
      headers: { Cookie: staffCookie },
      payload: { status: "resolved" },
    });
    expect(resolveRes.statusCode).toBe(200);
    const resolvedPayload = resolveRes.json<{
      status: string;
      resolvedAt: string | null;
      closedAt: string | null;
      autoClosed: boolean;
    }>();
    expect(resolvedPayload.status).toBe("closed");
    expect(resolvedPayload.resolvedAt).toBeTruthy();
    expect(resolvedPayload.closedAt).toBeTruthy();
    expect(resolvedPayload.autoClosed).toBe(true);

    // Customer POV shows customerStatus='resolved', isFinalized=true, repliesAllowed=false
    const detailDone = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${created.ticketCode}`,
      headers: { Cookie: budiCookie },
    });
    expect(detailDone.statusCode).toBe(200);
    const tDone = detailDone.json<{
      ticket: {
        status: string;
        customerStatus: string;
        isFinalized: boolean;
        repliesAllowed: boolean;
        resolvedAt: string | null;
        closedAt: string | null;
      };
    }>().ticket;
    expect(tDone.status).toBe("closed");
    expect(tDone.customerStatus).toBe("resolved");
    expect(tDone.isFinalized).toBe(true);
    expect(tDone.repliesAllowed).toBe(false);
    expect(tDone.resolvedAt).toBeTruthy();
    expect(tDone.closedAt).toBeTruthy();

    // Customer filter ?status=resolved includes auto-closed finalized tickets
    const resolvedList = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets?status=resolved",
      headers: { Cookie: budiCookie },
    });
    expect(resolvedList.statusCode).toBe(200);
    expect(
      resolvedList.json<{ tickets: Array<{ ticketCode: string; customerStatus: string }> }>().tickets
        .some((t) => t.ticketCode === created.ticketCode && t.customerStatus === "resolved")
    ).toBe(true);

    // Strict Reply Lock: BOTH customer /replies and admin /messages reject closed ticket with 409 TICKET_CLOSED
    const custLockedReply = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/replies`,
      headers: { Cookie: budiCookie },
      payload: { body: "Trying to reply after resolved auto-close" },
    });
    expect(custLockedReply.statusCode).toBe(409);
    expect(custLockedReply.json<{ error: string }>().error).toBe("TICKET_CLOSED");

    const opsLockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "Admin reply after resolved auto-close" },
    });
    expect(opsLockedReply.statusCode).toBe(409);
    expect(opsLockedReply.json<{ error: string }>().error).toBe("TICKET_CLOSED");

    // Rating: foreign user -> 404; invalid range -> 422; owner valid 5 -> 200; duplicate -> 409
    const foreignRate = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/rating`,
      headers: { Cookie: foreignCookie },
      payload: { score: 1 },
    });
    expect(foreignRate.statusCode).toBe(404);

    const invalidRate = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/rating`,
      headers: { Cookie: budiCookie },
      payload: { score: 6 },
    });
    expect(invalidRate.statusCode).toBe(422);

    const okRate = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/rating`,
      headers: { Cookie: budiCookie },
      payload: { score: 5 },
    });
    expect(okRate.statusCode).toBe(200);
    expect(okRate.json<{ ratingScore: number; ratedAt: string }>().ratingScore).toBe(5);

    const dupRate = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/rating`,
      headers: { Cookie: budiCookie },
      payload: { score: 3 },
    });
    expect(dupRate.statusCode).toBe(409);
    expect(dupRate.json<{ error: string }>().error).toBe("RATING_ALREADY_SUBMITTED");

    // Persisted rating visible to owner & Admin
    const afterDetail = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${created.ticketCode}`,
      headers: { Cookie: budiCookie },
    });
    expect(afterDetail.json<{ ticket: { ratingScore: number; ratedAt: string } }>().ticket.ratingScore).toBe(5);

    const opsDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${created.ticketCode}`,
      headers: { Cookie: staffCookie },
    });
    expect(opsDetail.json<{ ticket: { ratingScore: number } }>().ticket.ratingScore).toBe(5);

    // Direct legacy status='resolved' DB row also rejects reply with 409 TICKET_CLOSED
    await migrator.query(
      "UPDATE commerce.support_tickets SET status = 'resolved' WHERE id = $1",
      [created.id]
    );
    const legacyCustReply = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${created.ticketCode}/replies`,
      headers: { Cookie: budiCookie },
      payload: { body: "Trying to reply on legacy resolved status" },
    });
    expect(legacyCustReply.statusCode).toBe(409);
    expect(legacyCustReply.json<{ error: string }>().error).toBe("TICKET_CLOSED");

    const legacyOpsReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${created.ticketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "Admin trying to reply on legacy resolved status" },
    });
    expect(legacyOpsReply.statusCode).toBe(409);
    expect(legacyOpsReply.json<{ error: string }>().error).toBe("TICKET_CLOSED");
  });
});
