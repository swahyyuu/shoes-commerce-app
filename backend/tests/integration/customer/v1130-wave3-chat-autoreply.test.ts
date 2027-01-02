import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import {
  computeBlindIndex,
  encryptPii,
  generateNonSequentialId,
  hashSecret,
  maskEmail,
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
const MANAGER_EMAIL = "manager@aus.local";
const MANAGER_PASS = "MgrLocal!Pass2026"; // gitleaks:allow
const STAFF_EMAIL = "staff1@aus.local";
const STAFF_PASS = "AdmLocal!Pass2026"; // gitleaks:allow
const BUDI_EMAIL = "budi@aus.local";
const BUDI_PASS = "CustLocal!Pass2026"; // gitleaks:allow
const BUDI_PIN = "482917";

const extractStaffCookie = (header: string | string[] | undefined): string =>
  extractCookiePair(header, "aus_staff.");

describe("v1.13.0 Wave 3 [BUG-C9]: Product-Specific Auto-Chat Reply (C9A)", () => {
  let env: AppEnv;
  let migrator: Client;
  let redis: Redis;
  let opsCtx: AdminDevAppInstance;
  let custCtx: CustomerAppInstance;
  let managerCookie = "";
  let staffCookie = "";
  let budiCookie = "";
  let budiUserId = "";
  let peerUserId = "";
  let peerCookie = "";

  let productA: { id: string; name: string; seo_slug: string };
  let productB: { id: string; name: string; seo_slug: string };
  let productC: { id: string; name: string; seo_slug: string };
  let origGlobal: {
    id: string;
    enabled: boolean;
    body_template: string;
    updated_by_staff_id: string | null;
  } | null = null;

  const createdThreadIds: string[] = [];
  const createdOverrideProductIds: string[] = [];

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();
    redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    await resetRedisAuthKeys(redis);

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

    const prods = await migrator.query<{ id: string; name: string; seo_slug: string }>(
      `SELECT id, name, seo_slug FROM commerce.products
       WHERE archived_at IS NULL AND deleted_at IS NULL
       ORDER BY name ASC LIMIT 3`
    );
    expect(prods.rows.length).toBeGreaterThanOrEqual(3);
    productA = prods.rows[0]!;
    productB = prods.rows[1]!;
    productC = prods.rows[2]!;

    const budiRes = await migrator.query<{ id: string }>(
      "SELECT id FROM auth_customer.users WHERE email_masked = 'b***@aus.local' LIMIT 1"
    );
    budiUserId = budiRes.rows[0]?.id ?? "";
    expect(budiUserId).toBeTruthy();

    // Isolated second customer for Anti-IDOR cross-customer thread isolation
    peerUserId = `cst_${generateNonSequentialId(16)}`;
    const peerEmail = `w3_chat_peer_${Date.now()}@aus.local`;
    const peerPin = "639184";
    await migrator.query(
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, password_hash, pin_setup_required,
         email_verified, phone_verified, terms_version, terms_accepted_at, status, last_active_at
       ) VALUES ($1,$2,$3,$4,$5,NULL,NULL,NULL,$6,FALSE,TRUE,FALSE,'v1.2',NOW(),'active',NOW())`,
      [
        peerUserId,
        "Peer Chat Tester",
        encryptPii(peerEmail, env.PII_ENCRYPTION_KEY_HEX),
        computeBlindIndex(peerEmail, env.PII_HMAC_KEY_HEX),
        maskEmail(peerEmail),
        await hashSecret(BUDI_PASS),
      ]
    );
    await migrator.query(
      `INSERT INTO auth_customer.pin_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
       VALUES ($1,$2,0,NULL,NOW())`,
      [peerUserId, await hashSecret(peerPin)]
    );

    opsCtx = await buildAdminDevApp({ env });
    custCtx = await buildCustomerApp({ env });
    await Promise.all([opsCtx.app.ready(), custCtx.app.ready()]);

    await migrator.query(
      "UPDATE auth_staff.staff_accounts SET last_totp_step = NULL WHERE email = ANY($1::text[])",
      [[MANAGER_EMAIL, STAFF_EMAIL]]
    );

    const [mgrLogin, stfLogin, budiLogin, peerLogin] = await Promise.all([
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
      loginCustomerTwoStep(custCtx.app, { email: BUDI_EMAIL, password: BUDI_PASS, pin: BUDI_PIN }),
      loginCustomerTwoStep(custCtx.app, { email: peerEmail, password: BUDI_PASS, pin: peerPin }),
    ]);

    expect(mgrLogin.statusCode).toBe(200);
    expect(stfLogin.statusCode).toBe(200);
    expect(budiLogin.statusCode).toBe(200);
    expect(peerLogin.statusCode).toBe(200);
    managerCookie = extractStaffCookie(mgrLogin.headers["set-cookie"]);
    staffCookie = extractStaffCookie(stfLogin.headers["set-cookie"]);
    budiCookie = budiLogin.cookie;
    peerCookie = peerLogin.cookie;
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
        await migrator.query(
          "DELETE FROM commerce.customer_notifications WHERE entity_ref = ANY($1::text[])",
          [createdThreadIds]
        );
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
        "DELETE FROM commerce.notifications WHERE body LIKE '%W3-C9%'"
      );
      if (peerUserId) {
        await migrator.query("DELETE FROM auth_customer.sessions WHERE user_id = $1", [peerUserId]);
        await migrator.query("DELETE FROM auth_customer.pin_credentials WHERE user_id = $1", [peerUserId]);
        await migrator.query("DELETE FROM auth_customer.users WHERE id = $1", [peerUserId]);
      }
      await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
      const chatRl = await redis.keys("rl:chat:*");
      if (chatRl.length > 0) await redis.del(...chatRl);
    } finally {
      await Promise.allSettled([
        opsCtx?.close(),
        custCtx?.close(),
        migrator?.end(),
        redis?.quit(),
      ]);
    }
  });

  it("[BUG-C9] keeps Migration count at 37 (no new migration required) and preserves staff1@aus.local seeding", async () => {
    const first = await runMigrations(env);
    const second = await runMigrations(env);
    expect(first.length).toBe(37);
    expect(second.length).toBe(37);

    const staffCheck = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/chats",
      headers: { cookie: staffCookie },
    });
    expect(staffCheck.statusCode).toBe(200);
  });

  it("[BUG-C9] forwards PDP productId + colorway to product override > global fallback, fires on 2nd productId inside same open thread within 24h, and suppresses duplicate same productId within 24h", async () => {
    // Configure global default and productA + productB overrides (productC uses global fallback)
    const gRes = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: {
        enabled: true,
        bodyTemplate: "GLOBAL {{customer_name}} | {{product_name}} | {{colorway}} | {{stock_status}}",
      },
    });
    expect(gRes.statusCode).toBe(200);

    const ovA = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats/auto-reply-templates/products",
      headers: { cookie: managerCookie },
      payload: {
        productId: productA.id,
        enabled: true,
        bodyTemplate: "PROD-A {{customer_name}} -> {{product_name}} ({{colorway}}) [{{stock_status}}]",
      },
    });
    expect([200, 201]).toContain(ovA.statusCode);
    createdOverrideProductIds.push(productA.id);

    const ovB = await opsCtx.app.inject({
      method: "POST",
      url: "/api/ops/chats/auto-reply-templates/products",
      headers: { cookie: managerCookie },
      payload: {
        productId: productB.id,
        enabled: true,
        bodyTemplate: "PROD-B {{customer_name}} -> {{product_name}} ({{colorway}}) [{{stock_status}}]",
      },
    });
    expect([200, 201]).toContain(ovB.statusCode);
    createdOverrideProductIds.push(productB.id);

    const dashBefore = await opsCtx.app.inject({
      method: "GET",
      url: "/api/ops/dashboard/overview",
      headers: { cookie: managerCookie },
    });
    const unreadBefore = dashBefore.json<{ summary: { unreadChatsCount: number } }>().summary.unreadChatsCount;

    // 1. Open thread from PDP for productA with explicit selected colorway
    const createRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: {
        topic: "product_inquiry",
        productId: productA.id,
        colorway: "Midnight Obsidian",
        body: "W3-C9 asking about productA",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      thread: { id: string };
      message: { id: string };
      autoReplyMessage: { id: string; senderType: string; isAutoReply: boolean; body: string } | null;
    }>();
    const threadId = created.thread.id;
    createdThreadIds.push(threadId);
    expect(created.autoReplyMessage).toBeTruthy();
    expect(created.autoReplyMessage?.senderType).toBe("auto_reply");
    expect(created.autoReplyMessage?.isAutoReply).toBe(true);
    expect(created.autoReplyMessage?.body).toContain(`PROD-A Budi Hartono -> ${productA.name} (Midnight Obsidian)`);

    // 2. Duplicate inquiry for SAME productA in same thread within 24h stays suppressed
    const dupA = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${threadId}/messages`,
      headers: { cookie: budiCookie },
      payload: {
        productId: productA.id,
        colorway: "Midnight Obsidian",
        body: "W3-C9 second message for same productA",
      },
    });
    expect(dupA.statusCode).toBe(201);
    expect(dupA.json<{ autoReplyMessage: unknown }>().autoReplyMessage).toBeNull();

    // 3. Switching to 2nd productB inside the SAME open thread fires productB override within 24h
    const switchB = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${threadId}/messages`,
      headers: { cookie: budiCookie },
      payload: {
        productId: productB.id,
        colorway: "Cloud Cream",
        body: "W3-C9 now asking about productB in same thread",
      },
    });
    expect(switchB.statusCode).toBe(201);
    const autoB = switchB.json<{
      autoReplyMessage: { id: string; senderType: string; isAutoReply: boolean; body: string } | null;
    }>().autoReplyMessage;
    expect(autoB).toBeTruthy();
    expect(autoB?.senderType).toBe("auto_reply");
    expect(autoB?.isAutoReply).toBe(true);
    expect(autoB?.body).toContain(`PROD-B Budi Hartono -> ${productB.name} (Cloud Cream)`);

    // 4. Duplicate inquiry for productB within 24h is suppressed
    const dupB = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${threadId}/messages`,
      headers: { cookie: budiCookie },
      payload: {
        productId: productB.id,
        colorway: "Cloud Cream",
        body: "W3-C9 second message for productB",
      },
    });
    expect(dupB.statusCode).toBe(201);
    expect(dupB.json<{ autoReplyMessage: unknown }>().autoReplyMessage).toBeNull();

    // 5. Switching to productC (no product override, using seo_slug) falls back to global default
    const switchC = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${threadId}/messages`,
      headers: { cookie: budiCookie },
      payload: {
        productId: productC.seo_slug,
        colorway: "Solar Orange",
        body: "W3-C9 asking about productC via slug",
      },
    });
    expect(switchC.statusCode).toBe(201);
    const autoC = switchC.json<{
      autoReplyMessage: { id: string; body: string } | null;
    }>().autoReplyMessage;
    expect(autoC).toBeTruthy();
    expect(autoC?.body).toContain(`GLOBAL Budi Hartono | ${productC.name} | Solar Orange |`);

    // 6. T1A Unanswered & Dashboard Unread KPI preserved (all auto-replies have staff_id = NULL)
    const dbAutos = await migrator.query<{ is_auto_reply: boolean; staff_id: string | null; sender_type: string }>(
      "SELECT is_auto_reply, staff_id, sender_type FROM commerce.chat_messages WHERE thread_id = $1 AND is_auto_reply = TRUE",
      [threadId]
    );
    expect(dbAutos.rows).toHaveLength(3);
    for (const row of dbAutos.rows) {
      expect(row).toMatchObject({ is_auto_reply: true, staff_id: null, sender_type: "auto_reply" });
    }

    const [unansweredRes, dashAfterAuto] = await Promise.all([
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
      unansweredRes.json<{ threads: Array<{ id: string }> }>().threads.some((t) => t.id === threadId)
    ).toBe(true);
    expect(dashAfterAuto.json<{ summary: { unreadChatsCount: number } }>().summary.unreadChatsCount).toBe(
      unreadBefore + 1
    );

    // 7. Auto-replies do NOT create duplicate support_chat customer notifications; only real staff reply does
    const notifBeforeStaff = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM commerce.customer_notifications
       WHERE customer_id = $1 AND category = 'support_chat' AND entity_ref = $2`,
      [budiUserId, threadId]
    );
    expect(notifBeforeStaff.rows[0]?.count).toBe(0);

    const staffReply = await opsCtx.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: managerCookie },
      payload: { body: "W3-C9 human manager reply confirming sizing" },
    });
    expect(staffReply.statusCode).toBe(201);

    const notifAfterStaff = await migrator.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM commerce.customer_notifications
       WHERE customer_id = $1 AND category = 'support_chat' AND entity_ref = $2`,
      [budiUserId, threadId]
    );
    expect(notifAfterStaff.rows[0]?.count).toBe(1);
  });

  it("[BUG-C9] enforces T3A <= 500 chars plain-text & token allowlist, 401 guest guard, 422 invalid productId, and 404 cross-customer thread isolation", async () => {
    // Guest cannot create or post to chat
    const guestCreate = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      payload: { productId: productA.id, body: "W3-C9 guest attempt" },
    });
    expect(guestCreate.statusCode).toBe(401);

    const guestMsg = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats/cht_nonexistent_1234/messages",
      payload: { body: "W3-C9 guest msg attempt" },
    });
    expect(guestMsg.statusCode).toBe(401);

    // Invalid productId rejected with 422 on open thread
    const tRes = await custCtx.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { productId: productA.id, body: "W3-C9 owner thread" },
    });
    expect(tRes.statusCode).toBe(201);
    const ownerThreadId = tRes.json<{ thread: { id: string } }>().thread.id;
    createdThreadIds.push(ownerThreadId);

    const badProdRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${ownerThreadId}/messages`,
      headers: { cookie: budiCookie },
      payload: { productId: "prd_missing_99999999", body: "W3-C9 bad productId" },
    });
    expect(badProdRes.statusCode).toBe(422);

    // Cross-customer Anti-IDOR: peer customer cannot read or post into Budi's thread
    const peerGet = await custCtx.app.inject({
      method: "GET",
      url: `/api/store/chats/${ownerThreadId}`,
      headers: { cookie: peerCookie },
    });
    expect(peerGet.statusCode).toBe(404);

    const peerPost = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${ownerThreadId}/messages`,
      headers: { cookie: peerCookie },
      payload: { productId: productB.id, body: "W3-C9 cross-customer hijack" },
    });
    expect(peerPost.statusCode).toBe(404);

    // T3A: unknown token still rejected (422) and rendered output stays <= 500 chars plain text
    const badToken = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: "Leak {{user_email}}" },
    });
    expect(badToken.statusCode).toBe(422);

    const nearMaxBody = `${"A".repeat(465)} {{product_name}} ({{colorway}})`;
    expect(nearMaxBody.length).toBeLessThanOrEqual(500);
    const saveMax = await opsCtx.app.inject({
      method: "PUT",
      url: "/api/ops/chats/auto-reply-templates/global",
      headers: { cookie: managerCookie },
      payload: { enabled: true, bodyTemplate: nearMaxBody },
    });
    expect(saveMax.statusCode).toBe(200);

    const longColorRes = await custCtx.app.inject({
      method: "POST",
      url: `/api/store/chats/${ownerThreadId}/messages`,
      headers: { cookie: budiCookie },
      payload: {
        productId: productC.id,
        colorway: "Very Long Edition Colorway Name 2026 Limited",
        body: "W3-C9 length cap check",
      },
    });
    expect(longColorRes.statusCode).toBe(201);
    const cappedAuto = longColorRes.json<{ autoReplyMessage: { body: string } | null }>().autoReplyMessage;
    expect(cappedAuto).toBeTruthy();
    expect(cappedAuto!.body.length).toBeLessThanOrEqual(500);
  });
});
