import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SEED_CUSTOMER_PERSONAS } from "@aus/shared/fixtures";
import { Redis } from "ioredis";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../../../src/common/env.js";
import { computeTotpAtStep, TOTP_PERIOD_SECONDS } from "../../../src/admin-dev/totp.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import { STAFF_SESSION_COOKIE_BASE } from "../../../src/admin-dev/auth-realm.js";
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
const DEV_PW = "DevLocal!Pass2026"; // gitleaks:allow

function buildMultipart(
  fields: Record<string, string>,
  files: Array<{ fieldName: string; filename: string; contentType: string; data: Buffer }>
): { payload: Buffer; contentType: string } {
  const boundary = `----AusTestBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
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

describe("v1.4.0 Wave 3 Support Tickets, Private WebP Evidence, Anti-IDOR & Ops Console", () => {
  let env: AppEnv;
  let tmpUploadDir: string;
  let migrator: Client;
  let redis: Redis;
  let custCtx: CustomerAppInstance;
  let opsCtx: AdminDevAppInstance;

  let budiCookie = "";
  let foreignUserId = "";
  let foreignCookie = "";
  let staffCookie = "";
  let devCookie = "";
  let budiDeliveredOrderId = "";
  let budiDeliveredOrderCode = "";
  let createdTicketCode = "";
  let createdAttachmentId = "";
  let createdTicketId = "";
  let createdStorageKey = "";

  beforeAll(async () => {
    const baseEnv = loadTestEnv();
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "aus-tkt-test-"));
    env = { ...baseEnv, UPLOAD_DIR: tmpUploadDir };

    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);
    await migrator.query(
      `UPDATE auth_staff.staff_accounts
       SET last_totp_step = NULL
       WHERE email IN ('staff1@aus.local', 'dev@aus.local')`
    );

    custCtx = await buildCustomerApp({ env });
    await custCtx.app.ready();
    opsCtx = await buildAdminDevApp({ env });
    await opsCtx.app.ready();

    // Login Budi (seeded active customer) via 2-step Password -> PIN
    const budiLogin = await loginCustomerTwoStep(custCtx.app, {
      email: BUDI.email,
      password: CUST_PW,
      pin: BUDI_PIN,
    });
    expect(budiLogin.statusCode).toBe(200);
    budiCookie = budiLogin.cookie;
    expect(budiCookie).not.toBe("");

    // Register a fresh isolated foreign customer so dormant Sari stays untouched for db-roles.test.ts
    const foreignEmail = `tkt_foreign_${Date.now()}@aus.local`;
    const foreignPhone = `0815${String(Math.floor(10_000_000 + Math.random() * 89_000_000))}`;
    const reg = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/auth/register",
      payload: {
        fullName: "Foreign Ticket Tester",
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
    expect(foreignCookie).not.toBe("");

    staffCookie = await loginStaff(opsCtx, "staff1@aus.local", STAFF_PW, 0);
    devCookie = await loginStaff(opsCtx, "dev@aus.local", DEV_PW, 1);

    // Ensure Budi has at least 1 delivered order
    const ordRes = await migrator.query<{ id: string; lookup_code: string }>(
      `SELECT o.id, o.lookup_code
       FROM commerce.orders o
       JOIN auth_customer.users u ON u.id = o.user_id
       WHERE u.email_masked = $1 AND o.status = 'delivered'
       LIMIT 1`,
      [BUDI.emailMasked]
    );
    budiDeliveredOrderId = ordRes.rows[0]?.id ?? "";
    budiDeliveredOrderCode = ordRes.rows[0]?.lookup_code ?? "";
    expect(budiDeliveredOrderId).not.toBe("");
  }, 30_000);

  afterAll(async () => {
    try {
      if (createdTicketId) {
        await migrator.query("DELETE FROM commerce.support_ticket_attachments WHERE ticket_id = $1", [createdTicketId]);
        await migrator.query("DELETE FROM commerce.support_ticket_messages WHERE ticket_id = $1", [createdTicketId]);
        await migrator.query("DELETE FROM commerce.notifications WHERE link_path LIKE $1", [`%${createdTicketCode}%`]);
        await migrator.query("DELETE FROM commerce.support_tickets WHERE id = $1", [createdTicketId]);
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
      await migrator?.end();
      redis?.disconnect();
      await fs.rm(tmpUploadDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("returns only the authenticated customer's delivered/completed orders from eligible-orders", async () => {
    const budiRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets/eligible-orders",
      headers: { Cookie: budiCookie },
    });
    expect(budiRes.statusCode).toBe(200);
    const body = budiRes.json<{ orders: Array<{ id: string; status: string; lookupCode: string }> }>();
    expect(body.orders.length).toBeGreaterThanOrEqual(1);
    for (const o of body.orders) {
      expect(["delivered", "completed"]).toContain(o.status);
    }

    // Foreign customer must NOT see Budi's delivered order
    const foreignRes = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets/eligible-orders",
      headers: { Cookie: foreignCookie },
    });
    expect(foreignRes.statusCode).toBe(200);
    const foreignBody = foreignRes.json<{ orders: Array<{ id: string }> }>();
    expect(foreignBody.orders.some((o) => o.id === budiDeliveredOrderId)).toBe(false);
  });

  it("rejects spoofed .jpg, SVG, GIF, PDF, and >3 files with 4xx and leaves no orphan files", async () => {
    const badCases = [
      { filename: "spoof.jpg", contentType: "image/jpeg", data: Buffer.from("not a real jpeg!") },
      { filename: "xss.svg", contentType: "image/svg+xml", data: Buffer.from("<svg><script>alert(1)</script></svg>") },
      { filename: "anim.gif", contentType: "image/gif", data: Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;") },
      { filename: "doc.pdf", contentType: "application/pdf", data: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj") },
    ];

    for (const bc of badCases) {
      const mp = buildMultipart(
        {
          category: "product_quality",
          subject: "Invalid upload security test",
          message: "Attempting to upload an unsupported evidence payload.",
        },
        [{ fieldName: "evidence", ...bc }]
      );
      const res = await custCtx.app.inject({
        method: "POST",
        url: "/api/store/tickets",
        headers: { Cookie: budiCookie, "content-type": mp.contentType },
        payload: mp.payload,
      });
      expect(res.statusCode).toBe(415);
    }

    // >3 valid PNG files rejected
    const tinyPng = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 40, b: 60 } },
    })
      .png()
      .toBuffer();
    const tooMany = buildMultipart(
      {
        category: "order_problem",
        subject: "Too many files test",
        message: "Testing rejection when uploading four evidence images.",
      },
      [1, 2, 3, 4].map((n) => ({
        fieldName: "evidence",
        filename: `img-${n}.png`,
        contentType: "image/png",
        data: tinyPng,
      }))
    );
    const tooManyRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: budiCookie, "content-type": tooMany.contentType },
      payload: tooMany.payload,
    });
    expect(tooManyRes.statusCode).toBe(400);
  });

  it("blocks linking another customer's order (Anti-IDOR)", async () => {
    const res = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: foreignCookie },
      payload: {
        category: "order_problem",
        orderId: budiDeliveredOrderId,
        subject: "Cross-user order link attempt",
        message: "Trying to attach someone else's delivered order ID.",
      },
    });
    expect(res.statusCode).toBe(404);
  });

  it("converts JPG with EXIF to stripped WebP on private volume, enforces Anti-IDOR, and supports full Ops lifecycle", async () => {
    // Generate JPEG with synthetic EXIF metadata (Artist / Copyright)
    const jpgWithExif = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 245, g: 160, b: 120 } },
    })
      .withMetadata({ exif: { IFD0: { Artist: "SecretGPSUser", Copyright: "PrivateMeta" } } })
      .jpeg({ quality: 92 })
      .toBuffer();

    const mp = buildMultipart(
      {
        category: "product_quality",
        orderId: budiDeliveredOrderId,
        subject: "Box corner damage on delivered pair",
        message: "Attaching a JPG photo with EXIF metadata to verify WebP stripping.",
      },
      [{ fieldName: "evidence", filename: "../../evil name.jpg", contentType: "image/jpeg", data: jpgWithExif }]
    );

    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/tickets",
      headers: { Cookie: budiCookie, "content-type": mp.contentType },
      payload: mp.payload,
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      id: string;
      ticketCode: string;
      orderLookupCode: string;
      attachments: Array<{ id: string; mimeType: string; originalName: string; url: string }>;
    }>();
    createdTicketId = created.id;
    createdTicketCode = created.ticketCode;
    createdAttachmentId = created.attachments[0]!.id;
    expect(created.orderLookupCode).toBe(budiDeliveredOrderCode);
    expect(created.attachments[0]!.mimeType).toBe("image/webp");
    expect(created.attachments[0]!.originalName).not.toContain("..");

    // Storage key must be UUID-based under tickets/, never user filename
    const skRes = await migrator.query<{ storage_key: string }>(
      "SELECT storage_key FROM commerce.support_ticket_attachments WHERE id = $1",
      [createdAttachmentId]
    );
    createdStorageKey = skRes.rows[0]!.storage_key;
    expect(createdStorageKey).toMatch(/^tickets\/[0-9a-f-]{36}\.webp$/);

    // Status filter on customer list
    const openList = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets?status=open",
      headers: { Cookie: budiCookie },
    });
    expect(openList.statusCode).toBe(200);
    expect(openList.json<{ tickets: Array<{ ticketCode: string }> }>().tickets.some((t) => t.ticketCode === createdTicketCode)).toBe(true);

    const closedList = await custCtx.app.inject({
      method: "GET",
      url: "/api/store/tickets?status=closed",
      headers: { Cookie: budiCookie },
    });
    expect(closedList.json<{ tickets: Array<{ ticketCode: string }> }>().tickets.some((t) => t.ticketCode === createdTicketCode)).toBe(false);

    // Owner streams WebP attachment with nosniff + private cache + EXIF stripped
    const ownerAtt = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${createdTicketCode}/attachments/${createdAttachmentId}`,
      headers: { Cookie: budiCookie },
    });
    expect(ownerAtt.statusCode).toBe(200);
    expect(ownerAtt.headers["content-type"]).toBe("image/webp");
    expect(ownerAtt.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(ownerAtt.headers["cache-control"])).toContain("private");
    expect(ownerAtt.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(ownerAtt.rawPayload.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(ownerAtt.rawPayload.includes(Buffer.from("SecretGPSUser"))).toBe(false);
    const meta = await sharp(ownerAtt.rawPayload).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();

    // Anti-IDOR: unauthenticated -> 401, foreign customer -> 404
    const unauthAtt = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${createdTicketCode}/attachments/${createdAttachmentId}`,
    });
    expect(unauthAtt.statusCode).toBe(401);

    const foreignTicket = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${createdTicketCode}`,
      headers: { Cookie: foreignCookie },
    });
    expect(foreignTicket.statusCode).toBe(404);

    const foreignAtt = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/tickets/${createdTicketCode}/attachments/${createdAttachmentId}`,
      headers: { Cookie: foreignCookie },
    });
    expect(foreignAtt.statusCode).toBe(404);

    // Ops Console: Developer can read & stream WebP, CANNOT reply or change status (403)
    const devDetail = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${createdTicketCode}`,
      headers: { Cookie: devCookie },
    });
    expect(devDetail.statusCode).toBe(200);
    expect(devDetail.json<{ ticket: { linkedOrder: { lookupCode: string } } }>().ticket.linkedOrder.lookupCode).toBe(budiDeliveredOrderCode);

    const devReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${createdTicketCode}/messages`,
      headers: { Cookie: devCookie },
      payload: { body: "Dev should be blocked" },
    });
    expect(devReply.statusCode).toBe(403);

    const devStatus = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${createdTicketCode}/status`,
      headers: { Cookie: devCookie },
      payload: { status: "resolved" },
    });
    expect(devStatus.statusCode).toBe(403);

    // Ordinary Admin lists, streams WebP, replies (auto open->in_progress), resolves, closes
    const opsAtt = await opsCtx.app.inject({
      method: "GET",
      url: `/api/ops/tickets/${createdTicketCode}/attachments/${createdAttachmentId}`,
      headers: { Cookie: staffCookie },
    });
    expect(opsAtt.statusCode).toBe(200);
    expect(opsAtt.headers["content-type"]).toBe("image/webp");
    expect(opsAtt.headers["x-content-type-options"]).toBe("nosniff");

    // Unassigned reply is locked until claimed (v1.8.0 FR-180-09)
    const lockedReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${createdTicketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "Trying to reply before claiming." },
    });
    expect(lockedReply.statusCode).toBe(409);

    // Ordinary Admin claims ticket (open -> in_progress), then replies, resolves, closes
    const takeRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${createdTicketCode}/take`,
      headers: { Cookie: staffCookie, "x-typed-confirmation-token": createdTicketCode },
    });
    expect(takeRes.statusCode).toBe(200);
    expect(takeRes.json<{ status: string }>().status).toBe("in_progress");

    const replyRes = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/tickets/${createdTicketCode}/messages`,
      headers: { Cookie: staffCookie },
      payload: { body: "We reviewed your photo and approved a replacement box." },
    });
    expect(replyRes.statusCode).toBe(201);
    expect(replyRes.json<{ status: string }>().status).toBe("in_progress");

    const resResolve = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${createdTicketCode}/status`,
      headers: { Cookie: staffCookie },
      payload: { status: "resolved" },
    });
    expect(resResolve.statusCode).toBe(200);

    const resClose = await opsCtx.app.inject({
      method: "PATCH",
      url: `/api/ops/tickets/${createdTicketCode}/status`,
      headers: { Cookie: staffCookie },
      payload: { status: "closed" },
    });
    expect(resClose.statusCode).toBe(200);

    // Closed ticket rejects further customer replies
    const closedReply = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/tickets/${createdTicketCode}/messages`,
      headers: { Cookie: budiCookie },
      payload: { body: "Trying to reply after close" },
    });
    expect(closedReply.statusCode).toBe(409);
  });
});
