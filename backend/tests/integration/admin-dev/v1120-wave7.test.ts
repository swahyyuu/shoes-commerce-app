import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  generateNonSequentialId,
  runMigrations,
  type AppEnv,
} from "../../../src/common/index.js";
import {
  extractCookiePair,
  generateTotp,
  loadTestEnv,
  loginCustomerTwoStep,
  resetRedisAuthKeys,
} from "../../helpers/integration.js";

const SEEDED_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const DEV_EMAIL = "dev@aus.local";
const DEV_PASS = "DevLocal!Pass2026"; // gitleaks:allow
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const STAFF_EMAIL = "staff1@aus.local";
const STAFF_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const BUDI_EMAIL = "budi@aus.local";
const BUDI_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const BUDI_PIN = "482917";

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePair(header, "aus_staff.");

describe("v1.12.0 Wave 7: Migration 033, Customer Chats Product-Specific Auto-Reply Templates, Allowlisted Tokens, Unanswered KPI Preservation & RBAC (FR-1200-10)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerDb: Client;
  let opsDb: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;
  let devCookie = "";
  let managerCookie = "";
  let staffCookie = "";
  let budiCookie = "";

  let productA: { id: string; name: string };
  let productB: { id: string; name: string };
  let origGlobal: { id: string; enabled: boolean; body_template: string; updated_by_staff_id: string | null } | null =
    null;
  const createdThreadIds: string[] = [];
  const createdOverrideProductIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customerDb = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    opsDb = new Client({ connectionString: env.DATABASE_URL_OPS });
    await Promise.all([migrator.connect(), customerDb.connect(), opsDb.connect()]);
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

    // Clear chat rate limits for deterministic test runs
    const chatRl = await redis.keys("rl:chat:*");
    if (chatRl.length > 0) await redis.del(...chatRl);

    const gBackup = await migrator.query<{
      id: string;
      enabled: boolean;
      body_template: string;
      updated_by_staff_id: string | null;
    }>(
      "SELECT id, enabled, body_template, updated_by_staff_id FROM commerce.chat_auto_reply_templates WHERE scope = 'global' LIMIT 1"
    );
    origGlobal = gBackup.rows[0] ?? null;

    const prods = await migrator.query<{ id: string; name: string }>(
      `SELECT id, name FROM commerce.products
       WHERE archived_at IS NULL AND deleted_at IS NULL
       ORDER BY name ASC LIMIT 2`
    );
    expect(prods.rows.length).toBeGreaterThanOrEqual(2);
    productA = prods.rows[0]!;
    productB = prods.rows[1]!;

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = ANY($1::text[])",
      [[DEV_EMAIL, MANAGER_EMAIL, STAFF_EMAIL]]
    );

    const [devLogin, mgrLogin, stfLogin, budiLogin] = await Promise.all([
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email: DEV_EMAIL, password: DEV_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      }),
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email: MANAGER_EMAIL, password: MANAGER_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      }),
      opsCtx.app.inject({
        method: "POST",
        url: "/api/ops/auth/login",
        payload: { email: STAFF_EMAIL, password: STAFF_PASS, code: generateTotp(SEEDED_TOTP_BASE32, 0) },
      }),
      loginCustomerTwoStep(custCtx.app, {
        email: BUDI_EMAIL,
        password: BUDI_PASS,
        pin: BUDI_PIN,
      }),
    ]);

    expect(devLogin.statusCode).toBe(200);
    expect(mgrLogin.statusCode).toBe(200);
    expect(stfLogin.statusCode).toBe(200);
    expect(budiLogin.statusCode).toBe(200);
    devCookie = extractStaffCookie(devLogin.headers["set-cookie"]);
    managerCookie = extractStaffCookie(mgrLogin.headers["set-cookie"]);
    staffCookie = extractStaffCookie(stfLogin.headers["set-cookie"]);
    budiCookie = budiLogin.cookie;
  });

  afterAll(async () => {
    try {
      if (createdThreadIds.length > 0) {
        await migrator.query("DELETE FROM commerce.chat_messages WHERE thread_id = ANY($1::text[])", [
          createdThreadIds,
        ]);
        await migrator.query("DELETE FROM commerce.chat_threads WHERE id = ANY($1::text[])", [
          createdThreadIds,
        ]);
      }
      if (createdOverrideProductIds.length > 0) {
        await migrator.query(
          "DELETE FROM commerce.chat_auto_reply_templates WHERE scope = 'product' AND product_id = ANY($1::text[])",
          [createdOverrideProductIds]
        );
      }
      await migrator.query("DELETE FROM commerce.chat_auto_reply_templates WHERE scope = 'global'");
      if (origGlobal) {
        await migrator.query(
          `INSERT INTO commerce.chat_auto_reply_templates (
             id, scope, product_id, enabled, body_template, updated_by_staff_id
           ) VALUES ($1, 'global', NULL, $2, $3, $4)`,
          [origGlobal.id, origGlobal.enabled, origGlobal.body_template, origGlobal.updated_by_staff_id]
        );
      }
      await migrator.query(
        "DELETE FROM commerce.notifications WHERE title LIKE '%W7%' OR body LIKE '%W7-%'"
      );
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      const chatRl = await redis.keys("rl:chat:*");
      if (chatRl.length > 0) await redis.del(...chatRl);
    } finally {
      await Promise.allSettled([
        opsCtx?.close(),
        custCtx?.close(),
        migrator?.end(),
        customerDb?.end(),
        opsDb?.end(),
        redis?.quit(),
      ]);
    }
  });

  it("applies Migration 033 2x idempotently (count:33) and enforces least-privilege DB grants", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first).toContain("033_v1120_chat_auto_reply_templates.sql");
    expect(first.length).toBe(33);
    expect(second.length).toBe(33);

    // Customer role can SELECT but CANNOT INSERT/UPDATE/DELETE templates
    const custSelect = await customerDb.query(
      "SELECT COUNT(*)::int AS count FROM commerce.chat_auto_reply_templates"
    );
    expect(custSelect.rows[0]?.count).toBeGreaterThanOrEqual(0);
    await expect(
      customerDb.query(
        "INSERT INTO commerce.chat_auto_reply_templates (id, scope, body_template) VALUES ($1, 'global', 'hack')",
        [`cat_${generateNonSequentialId(16)}`]
      )
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("UPDATE commerce.chat_auto_reply_templates SET enabled = FALSE")
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      customerDb.query("DELETE FROM commerce.chat_auto_reply_templates WHERE id = 'nonexistent'")
    ).rejects.toMatchObject({ code: "42501" });

    // Ops role can SELECT/INSERT/UPDATE/DELETE templates (rolled back)
    await opsDb.query("BEGIN");
    const tmpId = `cat_ops_${generateNonSequentialId(16)}`;
    const ins = await opsDb.query(
      "INSERT INTO commerce.chat_auto_reply_templates (id, scope, product_id, enabled, body_template) VALUES ($1, 'product', $2, TRUE, 'Check')",
      [tmpId, productA.id]
    );
    expect(ins.rowCount).toBe(1);
    await opsDb.query("ROLLBACK");
  });

  it("enforces RBAC (Admin Manager + Developer allowed; Basic Admin 403) and writes ops.audit_logs", async () => {
    // Basic Admin denied on GET, PUT global, POST product, DELETE product
    for (const req of [
      { method: "GET" as const, url: "/api/ops/chats/auto-reply-templates" },
      {
        method: "PUT" as const,
        url: "/api/ops/chats/auto-reply-templates/global",
        payload: { enabled: true, bodyTemplate: "Hi {{customer_name}}" },
      },
      {
        method: "POST" as const,
        url: "/api/ops/chats/auto-reply-templates/products",
        payload: { productId: productA.id, enabled: true, bodyTemplate: "Override" },
      },
      {
        method: "DELETE" as const,
        url: `/api/ops/chats/auto-reply-templates/products/${productA.id}`,
      },
    ]) {
      const res = await opsCtx.app.inject({ ...req, headers: { cookie: staffCookie } });
      expect(res.statusCode).toBe(403);
    }

    // Admin Manager succeeds on global PUT
    const mgrPut = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: {
        enabled: true,
        bodyTemplate: "Hi {{customer_name}}, {{product_name}} ({{colorway}}) is {{stock_status}}.",
      },
    });
    expect(mgrPut.statusCode).toBe(200);

    // Developer succeeds on GET + product override POST + PUT + DELETE
    const devGet = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats/auto-reply-templates",
      headers: { cookie: devCookie },
    });
    expect(devGet.statusCode).toBe(200);

    const devPost = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats/auto-reply-templates/products",
      headers: { cookie: devCookie },
      payload: {
        productId: productA.id,
        enabled: true,
        bodyTemplate: "SPECIAL {{product_name}} ({{colorway}}): {{stock_status}}!",
      },
    });
    expect(devPost.statusCode).toBe(201);
    createdOverrideProductIds.push(productA.id);

    const devDel = await opsCtx.app.inject({
      method: "DELETE",
      url: `/api/ops/chats/auto-reply-templates/products/${productA.id}`,
      headers: { cookie: devCookie },
    });
    expect(devDel.statusCode).toBe(200);

    const auditRes = await migrator.query<{ event_type: string }>(
      `SELECT event_type FROM ops.audit_logs
       WHERE event_type IN ('CHAT_AUTO_REPLY_UPDATED', 'CHAT_AUTO_REPLY_DELETED')
       ORDER BY occurred_at DESC LIMIT 10`
    );
    const events = new Set(auditRes.rows.map((r) => r.event_type));
    expect(events.has("CHAT_AUTO_REPLY_UPDATED")).toBe(true);
    expect(events.has("CHAT_AUTO_REPLY_DELETED")).toBe(true);
  });

  it("rejects unknown {{secret}} token and > 500 chars with HTTP 422, and stores HTML literally as plain text", async () => {
    const unknownRes = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: "Hi {{customer_name}}, leak {{secret}}" },
    });
    expect(unknownRes.statusCode).toBe(422);
    expect(unknownRes.json<{ message: string }>().message).toContain("{{secret}}");

    const longRes = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: "x".repeat(501) },
    });
    expect(longRes.statusCode).toBe(422);

    const htmlBody = "<b>Hi</b> <script>alert(1)</script> {{product_name}} ({{colorway}}) {{stock_status}}";
    const htmlRes = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: htmlBody },
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.json<{ template: { bodyTemplate: string } }>().template.bodyTemplate).toBe(htmlBody);
  });

  it("fires global default once on message #1 (not #2), honors product override & disabled state, fires again on new thread after 30d closure, and preserves Unanswered + Dashboard KPI until human staff reply", async () => {
    const dashBefore = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: managerCookie },
    });
    expect(dashBefore.statusCode).toBe(200);
    const unreadBefore = dashBefore.json<{ summary: { unreadChatsCount: number } }>().summary.unreadChatsCount;

    // Set clean global template
    await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: {
        enabled: true,
        bodyTemplate: "GLOBAL {{customer_name}} | {{product_name}} | {{colorway}} | {{stock_status}}",
      },
    });

    // Set productA override
    const ovRes = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats/auto-reply-templates/products",
      headers: { cookie: managerCookie },
      payload: {
        productId: productA.id,
        enabled: true,
        bodyTemplate: "OVERRIDE {{product_name}} ({{stock_status}})",
      },
    });
    expect(ovRes.statusCode).toBe(201);
    createdOverrideProductIds.push(productA.id);

    // 1. Thread on productA -> receives OVERRIDE auto-reply, staff_id = NULL, is_auto_reply = TRUE
    const tARes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "product_inquiry", productId: productA.id, body: "W7-A message #1" },
    });
    expect(tARes.statusCode).toBe(201);
    const tAId = tARes.json<{ thread: { id: string } }>().thread.id;
    createdThreadIds.push(tAId);
    const tAAuto = tARes.json<{ autoReplyMessage: { senderType: string; isAutoReply: boolean; body: string } }>()
      .autoReplyMessage;
    expect(tAAuto).toBeTruthy();
    expect(tAAuto.senderType).toBe("auto_reply");
    expect(tAAuto.isAutoReply).toBe(true);
    expect(tAAuto.body).toContain(`OVERRIDE ${productA.name}`);

    // Confirm DB row has is_auto_reply = true, staff_id = NULL
    const dbAuto = await migrator.query<{ is_auto_reply: boolean; staff_id: string | null; sender_type: string }>(
      "SELECT is_auto_reply, staff_id, sender_type FROM commerce.chat_messages WHERE thread_id = $1 AND is_auto_reply = TRUE",
      [tAId]
    );
    expect(dbAuto.rows.length).toBe(1);
    expect(dbAuto.rows[0]).toMatchObject({
      is_auto_reply: true,
      staff_id: null,
      sender_type: "auto_reply",
    });

    // 2. Message #2 on same active thread does NOT fire a second Auto-Reply
    const msg2Res = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${tAId}/messages`,
      headers: { cookie: budiCookie },
      payload: { body: "W7-A follow-up message #2" },
    });
    expect(msg2Res.statusCode).toBe(201);
    const autoCountAfterMsg2 = await migrator.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM commerce.chat_messages WHERE thread_id = $1 AND is_auto_reply = TRUE",
      [tAId]
    );
    expect(autoCountAfterMsg2.rows[0]?.count).toBe(1);

    // 3. Thread STILL appears in /api/ops/chats Unanswered AND Dashboard Unread KPI incremented by +1
    const [unansweredAfterAuto, dashAfterAuto] = await Promise.all([
      opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/chats?scope=general&generalStatus=unanswered",
        headers: { cookie: managerCookie },
      }),
      opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/dashboard/overview",
        headers: { cookie: managerCookie },
      }),
    ]);
    expect(unansweredAfterAuto.statusCode).toBe(200);
    expect(
      unansweredAfterAuto.json<{ threads: Array<{ id: string }> }>().threads.some((t) => t.id === tAId)
    ).toBe(true);
    expect(dashAfterAuto.json<{ summary: { unreadChatsCount: number } }>().summary.unreadChatsCount).toBe(
      unreadBefore + 1
    );

    // 4. Real human staff reply clears Unanswered & decrements Dashboard Unread KPI back to baseline
    const staffReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${tAId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "Hi Budi, happy to help with sizing!" },
    });
    expect(staffReply.statusCode).toBe(201);
    const [unansweredAfterHuman, dashAfterHuman] = await Promise.all([
      opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/chats?scope=general&generalStatus=unanswered",
        headers: { cookie: managerCookie },
      }),
      opsCtx.app.inject({
        method: "GET",
        url: "/api/ops/dashboard/overview",
        headers: { cookie: managerCookie },
      }),
    ]);
    expect(
      unansweredAfterHuman.json<{ threads: Array<{ id: string }> }>().threads.some((t) => t.id === tAId)
    ).toBe(false);
    expect(dashAfterHuman.json<{ summary: { unreadChatsCount: number } }>().summary.unreadChatsCount).toBe(
      unreadBefore
    );

    // 5. Thread on productB falls back to GLOBAL default
    const tBRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "product_inquiry", productId: productB.id, body: "W7-B message #1" },
    });
    expect(tBRes.statusCode).toBe(201);
    createdThreadIds.push(tBRes.json<{ thread: { id: string } }>().thread.id);
    expect(tBRes.json<{ autoReplyMessage: { body: string } }>().autoReplyMessage.body).toContain(
      `GLOBAL Budi Hartono | ${productB.name}`
    );

    // 6. Disabled product override suppresses Auto-Reply even when global is enabled
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/chats/auto-reply-templates/products/${productA.id}`,
      headers: { cookie: managerCookie },
      payload: { enabled: false, bodyTemplate: "" },
    });
    const tDisabled = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "product_inquiry", productId: productA.id, body: "W7-disabled check" },
    });
    expect(tDisabled.statusCode).toBe(201);
    createdThreadIds.push(tDisabled.json<{ thread: { id: string } }>().thread.id);
    expect(tDisabled.json<{ autoReplyMessage: unknown }>().autoReplyMessage).toBeNull();

    // 7. Aging thread >= 30d closes with 410; starting a fresh thread on same product fires Auto-Reply again
    await migrator.query(
      "UPDATE commerce.chat_threads SET last_activity_at = NOW() - INTERVAL '31 days', last_message_at = NOW() - INTERVAL '31 days' WHERE id = $1",
      [tAId]
    );
    const closedCheck = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${tAId}/messages`,
      headers: { cookie: budiCookie },
      payload: { body: "Attempt after 31 days" },
    });
    expect(closedCheck.statusCode).toBe(410);
    expect(closedCheck.json<{ error: string }>().error).toBe("CHAT_CLOSED_INACTIVITY");

    // Re-enable override & open new thread for productA (reopen flow) -> fires Auto-Reply once again
    await opsCtx.app.inject({
      method: "PUT",
      url: `/api/ops/chats/auto-reply-templates/products/${productA.id}`,
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: "REOPENED {{product_name}}" },
    });
    const tReopen = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "product_inquiry", productId: productA.id, body: "W7-reopen message #1" },
    });
    expect(tReopen.statusCode).toBe(201);
    createdThreadIds.push(tReopen.json<{ thread: { id: string } }>().thread.id);
    expect(tReopen.json<{ autoReplyMessage: { body: string } }>().autoReplyMessage.body).toBe(
      `REOPENED ${productA.name}`
    );
  });
});
