import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCustomerApp, type CustomerAppInstance } from "../../../src/customer/app.js";
import { buildAdminDevApp, type AdminDevAppInstance } from "../../../src/admin-dev/app.js";
import { createRolePool } from "../../../src/common/db/pools.js";
import { createRedisClient } from "../../../src/common/redis.js";
import type { AppEnv } from "../../../src/common/env.js";
import { MailpitAndSandboxOtpAdapter } from "../../../src/common/adapters/notification-delivery.js";
import { RedisPubSubSseAdapter } from "../../../src/common/adapters/realtime-broker.js";
import { AdvisoryLockedCronAdapter } from "../../../src/common/adapters/job-scheduler.js";
import { generateNonSequentialId, sha256Hex } from "../../../src/common/crypto.js";
import { computeTotpAtStep, TOTP_PERIOD_SECONDS } from "../../../src/admin-dev/totp.js";
import { CUSTOMER_SESSION_COOKIE_BASE } from "../../../src/customer/auth-realm.js";
import { STAFF_SESSION_COOKIE_BASE } from "../../../src/admin-dev/auth-realm.js";
import { registerWorkerJobs, WORKER_LOCK_KEYS } from "../../../src/worker/jobs.js";
import { extractCookiePair, loadTestEnv, loginCustomerTwoStep } from "../../helpers/integration.js";

const DUMMY_TOTP_BASE32 = "JBSWY3DPEHPK3PXP"; // gitleaks:allow
const DUMMY_STAFF_PASSWORDS = {
  staff1: "AdmLocal!Pass2026", // gitleaks:allow
  manager: "MgrLocal!Pass2026", // gitleaks:allow
  dev: "DevLocal!Pass2026", // gitleaks:allow
};

function cookiePair(setCookie: string | string[] | undefined, namePrefix: string): string {
  const pair = extractCookiePair(setCookie, namePrefix);
  if (!pair) throw new Error(`Cookie ${namePrefix} not found in Set-Cookie`);
  return pair;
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
  return cookiePair(res.headers["set-cookie"], STAFF_SESSION_COOKIE_BASE);
}

async function openSseStream(
  url: string,
  cookie: string,
  connectTimeoutMs = 10_000
): Promise<{
  waitFor: (matchSubstring: string, timeoutMs?: number) => Promise<string>;
  cancel: () => void;
}> {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: { Cookie: cookie, Accept: "text/event-stream" },
    signal: controller.signal,
  });
  if (res.status !== 200 || !res.body) {
    controller.abort();
    throw new Error(`Unexpected SSE status ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let accumulated = "";
  let closedError: Error | null = null;
  const waiters = new Set<() => void>();
  const notify = () => {
    for (const w of [...waiters]) w();
  };

  void (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        notify();
      }
      closedError = new Error(`SSE stream closed. Got: ${accumulated}`);
    } catch (err) {
      closedError = err instanceof Error ? err : new Error(String(err));
    } finally {
      notify();
    }
  })();

  const waitFor = (matchSubstring: string, timeoutMs = 10_000): Promise<string> => {
    if (accumulated.includes(matchSubstring)) return Promise.resolve(accumulated);
    if (closedError) {
      return Promise.reject(
        new Error(`SSE stream closed before receiving "${matchSubstring}". Got: ${accumulated}`)
      );
    }
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check);
        controller.abort();
        reject(new Error(`Timed out waiting for SSE "${matchSubstring}". Got: ${accumulated}`));
      }, timeoutMs);
      const check = () => {
        if (accumulated.includes(matchSubstring)) {
          clearTimeout(timer);
          waiters.delete(check);
          resolve(accumulated);
        } else if (closedError) {
          clearTimeout(timer);
          waiters.delete(check);
          reject(
            new Error(`SSE stream closed before receiving "${matchSubstring}". Got: ${accumulated}`)
          );
        }
      };
      waiters.add(check);
    });
  };

  await waitFor(": connected", connectTimeoutMs);
  return {
    waitFor,
    cancel: () => {
      controller.abort();
    },
  };
}

describe("US-022: Realtime SSE, Named-Admin Chat, Notification Bell & Worker Crons", () => {
  let env: AppEnv;
  let migrator: Client;
  let customerApp: CustomerAppInstance;
  let opsApp: AdminDevAppInstance;
  let customerUrl: string;
  let opsUrl: string;

  let budiCookie: string;
  let budiId: string;
  let sariCookie: string;
  let sariId: string;
  let staff1Cookie: string;
  let staff1Id: string;
  let managerCookie: string;
  let managerId: string;
  let devCookie: string;
  let devId: string;

  const createdIds = {
    threads: [] as string[],
    orders: [] as string[],
    flashSales: [] as string[],
    grants: [] as string[],
    staffSessions: [] as string[],
    alerts: [] as string[],
    notificationsBefore: new Date(),
  };

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    await migrator.connect();

    customerApp = await buildCustomerApp({ env });
    opsApp = await buildAdminDevApp({ env });
    await customerApp.app.listen({ host: "127.0.0.1", port: 0 });
    await opsApp.app.listen({ host: "127.0.0.1", port: 0 });
    const cAddr = customerApp.app.server.address() as { port: number };
    const oAddr = opsApp.app.server.address() as { port: number };
    customerUrl = `http://127.0.0.1:${cAddr.port}`;
    opsUrl = `http://127.0.0.1:${oAddr.port}`;

    // Resolve seeded IDs
    const users = await migrator.query<{ id: string; email_masked: string }>(
      "SELECT id, email_masked FROM auth_customer.users"
    );
    budiId = users.rows.find((u) => u.email_masked === "b***@aus.local")!.id;
    sariId = users.rows.find((u) => u.email_masked === "s***@aus.local")!.id;

    const staff = await migrator.query<{ id: string; email: string }>(
      "SELECT id, email FROM auth_staff.staff_accounts"
    );
    staff1Id = staff.rows.find((s) => s.email === "staff1@aus.local")!.id;
    managerId = staff.rows.find((s) => s.email === "manager@aus.local")!.id;
    devId = staff.rows.find((s) => s.email === "dev@aus.local")!.id;

    // Issue customer sessions for Budi and Sari
    const budiLogin = await loginCustomerTwoStep(customerApp.app, {
      email: "budi@aus.local",
      password: "CustLocal!Pass2026", // gitleaks:allow
      pin: "482917",
    });
    expect(budiLogin.statusCode).toBe(200);
    budiCookie = budiLogin.cookie;

    // Issue Sari session directly (bypassing dormant gate for Anti-IDOR test)
    const sariRawToken = `tok_${generateNonSequentialId(24)}`;
    const sariSessId = `cs_${generateNonSequentialId(16)}`;
    await migrator.query(
      `INSERT INTO auth_customer.sessions (id, user_id, token_hash, device_label, ip_summary, expires_at)
       VALUES ($1,$2,$3,'Test Sari','127.0.0.1',NOW() + INTERVAL '7 days')`,
      [sariSessId, sariId, sha256Hex(sariRawToken)]
    );
    const { makeSignature } = await import("better-auth/crypto");
    const signedSari = `${sariRawToken}.${await makeSignature(sariRawToken, env.BETTER_AUTH_SECRET_CUSTOMER)}`;
    sariCookie = `${CUSTOMER_SESSION_COOKIE_BASE}=${encodeURIComponent(signedSari)}`;

    // Clear TOTP replay keys & reset last_totp_step for clean logins
    await migrator.query("UPDATE auth_staff.staff_accounts SET last_totp_step = NULL");
    const replayKeys = await opsApp.redis.keys("totp:*");
    if (replayKeys.length > 0) await opsApp.redis.del(...replayKeys);

    staff1Cookie = await loginStaff(opsApp, "staff1@aus.local", DUMMY_STAFF_PASSWORDS.staff1, 0);
    managerCookie = await loginStaff(opsApp, "manager@aus.local", DUMMY_STAFF_PASSWORDS.manager, 0);
    devCookie = await loginStaff(opsApp, "dev@aus.local", DUMMY_STAFF_PASSWORDS.dev, 0);
    createdIds.notificationsBefore = new Date();
  });

  afterAll(async () => {
    try {
      for (const tid of createdIds.threads) {
        await migrator.query("DELETE FROM commerce.chat_messages WHERE thread_id = $1", [tid]);
        await migrator.query("DELETE FROM commerce.chat_threads WHERE id = $1", [tid]);
      }
      for (const oid of createdIds.orders) {
        await migrator.query("DELETE FROM commerce.order_items WHERE order_id = $1", [oid]);
        await migrator.query("DELETE FROM commerce.orders WHERE id = $1", [oid]);
      }
      for (const fid of createdIds.flashSales) {
        await migrator.query("DELETE FROM commerce.flash_sales WHERE id = $1", [fid]);
      }
      for (const gid of createdIds.grants) {
        await migrator.query("DELETE FROM ops.pii_breakglass_grants WHERE id = $1", [gid]);
      }
      for (const sid of createdIds.staffSessions) {
        await migrator.query("DELETE FROM auth_staff.staff_sessions WHERE id = $1", [sid]);
      }
      for (const aid of createdIds.alerts) {
        await migrator.query("DELETE FROM commerce.back_in_stock_alerts WHERE id = $1", [aid]);
      }
      await migrator.query(
        "DELETE FROM commerce.notifications WHERE created_at >= $1",
        [createdIds.notificationsBefore.toISOString()]
      );
      // Clear chat rate-limit keys created by the burst test so repeated runs stay deterministic
      const chatRlKeys = await customerApp.redis.keys("rl:chat:*");
      if (chatRlKeys.length > 0) await customerApp.redis.del(...chatRlKeys);
      // Restore seeded staff presence
      await migrator.query(
        "UPDATE auth_staff.staff_accounts SET presence_status = 'online', last_seen_at = NOW() WHERE id = ANY($1::text[])",
        [[staff1Id, managerId, devId]]
      );
    } finally {
      await customerApp?.close();
      await opsApp?.close();
      await migrator?.end();
    }
  });

  it("enforces strict per-origin SSE auth scoping and cleans up listeners on disconnect", async () => {
    // Unauthenticated rejected
    const unauthCust = await customerApp.app.inject({ method: "GET", url: "/api/store/events/stream" });
    expect(unauthCust.statusCode).toBe(401);
    const unauthOps = await opsApp.app.inject({ method: "GET", url: "/api/ops/events/stream" });
    expect(unauthOps.statusCode).toBe(401);

    // Cross-origin cookie isolation: customer cookie cannot hit ops SSE; staff cookie cannot hit customer SSE
    const custOnOps = await opsApp.app.inject({
      method: "GET",
      url: "/api/ops/events/stream",
      headers: { cookie: budiCookie },
    });
    expect(custOnOps.statusCode).toBe(401);

    const staffOnCust = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/events/stream",
      headers: { cookie: staff1Cookie },
    });
    expect(staffOnCust.statusCode).toBe(401);

    // Clean disconnect listener check on RedisPubSubSseAdapter
    const brokerRedis = createRedisClient(env);
    const broker = new RedisPubSubSseAdapter(brokerRedis);
    try {
      const ch = `rt:test:${generateNonSequentialId(16)}`;
      expect(broker.activeSubscriptionCount()).toBe(0);
      const received: string[] = [];
      const unsub = await broker.subscribe(ch, (evt) => {
        received.push(String(evt.payload.msg));
      });
      expect(broker.activeSubscriptionCount()).toBe(1);
      await broker.publish(ch, { type: "ping", payload: { msg: "hello" }, occurredAt: new Date().toISOString() });
      await new Promise((r) => setTimeout(r, 150));
      expect(received).toEqual(["hello"]);
      await unsub();
      expect(broker.activeSubscriptionCount()).toBe(0);
    } finally {
      await broker.close();
      brokerRedis.disconnect();
    }
  });

  it("wires Named-Admin Chat (FR-15) with exact sender_display_name, Anti-IDOR, read-only Dev, and live SSE", async () => {
    const productRes = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.products LIMIT 1"
    );
    const productId = productRes.rows[0]!.id;

    // Customer opens SSE stream and confirms Redis subscription before staff reply
    let threadId = "";
    const customerSse = await openSseStream(`${customerUrl}/api/store/events/stream`, budiCookie);
    try {
      // 1. Budi creates chat thread
      const createRes = await customerApp.app.inject({
        method: "POST",
        url: "/api/store/chats",
        headers: { cookie: budiCookie },
        payload: {
          topic: "product_inquiry",
          productId,
          body: "Is EU 42 true to size?",
        },
      });
      expect(createRes.statusCode).toBe(201);
      threadId = createRes.json().thread.id as string;
      createdIds.threads.push(threadId);

      // 2. Anti-IDOR: Sari cannot read or message Budi's thread
      const sariRead = await customerApp.app.inject({
        method: "GET",
        url: `/api/store/chats/${threadId}`,
        headers: { cookie: sariCookie },
      });
      expect([403, 404]).toContain(sariRead.statusCode);
      const sariPost = await customerApp.app.inject({
        method: "POST",
        url: `/api/store/chats/${threadId}/messages`,
        headers: { cookie: sariCookie },
        payload: { body: "Trying to hijack thread" },
      });
      expect([403, 404]).toContain(sariPost.statusCode);

      // 3. Developer is read-only audit view on chat replies (403)
      const devReply = await opsApp.app.inject({
        method: "POST",
        url: `/api/ops/chats/${threadId}/messages`,
        headers: { cookie: devCookie },
        payload: { body: "Dev should not reply" },
      });
      expect(devReply.statusCode).toBe(403);

      // 4. Ordinary Admin (Budi Santoso) replies -> 'Staff'
      const staffReply = await opsApp.app.inject({
        method: "POST",
        url: `/api/ops/chats/${threadId}/messages`,
        headers: { cookie: staff1Cookie },
        payload: { body: "Yes, true to size for EU 42." },
      });
      expect(staffReply.statusCode).toBe(201);
      expect(staffReply.json().message.senderDisplayName).toBe("Budi Santoso");
      expect(staffReply.json().message.senderRoleLabel).toBe("Staff");

      // 5. Admin Manager (Rina Putri) replies -> 'Manager'
      const mgrReply = await opsApp.app.inject({
        method: "POST",
        url: `/api/ops/chats/${threadId}/messages`,
        headers: { cookie: managerCookie },
        payload: { body: "We also include free exchange within 7 days." },
      });
      expect(mgrReply.statusCode).toBe(201);
      expect(mgrReply.json().message.senderDisplayName).toBe("Rina Putri");
      expect(mgrReply.json().message.senderRoleLabel).toBe("Manager");

      // 6. SSE delivered Rina Putri's message live to Budi
      const sseRaw = await customerSse.waitFor("Rina Putri");
      expect(sseRaw).toContain("Rina Putri");
    } finally {
      customerSse.cancel();
    }

    // 7. Customer thread view persists exact attribution & leaks zero internal staff credentials/role keys
    const budiThread = await customerApp.app.inject({
      method: "GET",
      url: `/api/store/chats/${threadId}`,
      headers: { cookie: budiCookie },
    });
    expect(budiThread.statusCode).toBe(200);
    const jsonText = JSON.stringify(budiThread.json());
    expect(jsonText).toContain("Budi Santoso");
    expect(jsonText).toContain("Rina Putri");
    expect(jsonText).not.toContain("ordinary_admin");
    expect(jsonText).not.toContain("admin_manager");
    expect(jsonText).not.toContain("staff1@aus.local");
    expect(jsonText).not.toContain("manager@aus.local");

    // 8. Notification bell on customer-api received chat reply + mark read & Anti-IDOR
    const custNotifs = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications",
      headers: { cookie: budiCookie },
    });
    expect(custNotifs.statusCode).toBe(200);
    const notifList = custNotifs.json().notifications as Array<{ id: string; title: string; isRead: boolean }>;
    expect(notifList.length).toBeGreaterThanOrEqual(1);
    const firstNotifId = notifList[0]!.id;

    // Mark all read on Sari does NOT mark Budi's notification read
    await customerApp.app.inject({
      method: "PATCH",
      url: "/api/store/notifications/read",
      headers: { cookie: sariCookie },
      payload: { mode: "all" },
    });
    const checkStillUnread = await customerApp.app.inject({
      method: "GET",
      url: "/api/store/notifications",
      headers: { cookie: budiCookie },
    });
    const target = (checkStillUnread.json().notifications as Array<{ id: string; isRead: boolean }>).find(
      (n) => n.id === firstNotifId
    );
    expect(target?.isRead).toBe(false);

    // Budi marks single read
    const markRes = await customerApp.app.inject({
      method: "PATCH",
      url: "/api/store/notifications/read",
      headers: { cookie: budiCookie },
      payload: { mode: "single", notificationId: firstNotifId },
    });
    expect(markRes.statusCode).toBe(200);

    // Staff SSE confirms subscription before customer posts follow-up
    const opsSse = await openSseStream(`${opsUrl}/api/ops/events/stream`, staff1Cookie);
    try {
      const followUp = await customerApp.app.inject({
        method: "POST",
        url: `/api/store/chats/${threadId}/messages`,
        headers: { cookie: budiCookie },
        payload: { body: "Follow-up question about insole length" },
      });
      expect(followUp.statusCode).toBe(201);
      const opsSseRaw = await opsSse.waitFor("Follow-up question");
      expect(opsSseRaw).toContain("Follow-up question");
    } finally {
      opsSse.cancel();
    }
  });

  it("runs worker cron jobs under aus_worker_db_role with pg_try_advisory_lock safety", async () => {
    const workerPoolA = createRolePool("worker", env, { max: 3 });
    const workerPoolB = createRolePool("worker", env, { max: 3 });
    const workerRedis = createRedisClient(env);
    const workerBroker = new RedisPubSubSseAdapter(workerRedis);
    const workerNotifs = new MailpitAndSandboxOtpAdapter(env, workerPoolA);

    const schedulerA = new AdvisoryLockedCronAdapter(workerPoolA);
    const schedulerB = new AdvisoryLockedCronAdapter(workerPoolB);

    try {
      registerWorkerJobs({
        scheduler: schedulerA,
        env,
        pool: workerPoolA,
        realtimeBroker: workerBroker,
        notifications: workerNotifs,
      });

      // 1. Advisory lock safety: hold lock manually in workerPoolB and verify schedulerA skips cleanly
      const lockClient = await workerPoolB.connect();
      try {
        const locked = await lockClient.query<{ ok: boolean }>(
          "SELECT pg_try_advisory_lock($1) AS ok",
          [WORKER_LOCK_KEYS.expire_unpaid_orders]
        );
        expect(locked.rows[0]?.ok).toBe(true);
        const skipped = await schedulerA.runJobOnce("expire_unpaid_orders");
        expect(skipped.ran).toBe(false);
        expect(skipped.skippedLocked).toBe(true);
      } finally {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [WORKER_LOCK_KEYS.expire_unpaid_orders]);
        lockClient.release();
      }
      expect(schedulerB).toBeDefined();

      // 2. Seed an expired unpaid order + check stock restore
      const variantRes = await migrator.query<{
        id: string;
        product_id: string;
        colorway: string;
        size_eu: string;
        price_idr: string;
        stock_available: number;
        stock_reserved: number;
        product_name: string;
        brand: string;
        brand_origin: string;
        gender: string;
      }>(
        `SELECT pv.id, pv.product_id, pv.colorway, pv.size_eu, pv.price_idr,
                pv.stock_available, pv.stock_reserved,
                p.name AS product_name, p.brand, p.brand_origin, p.gender
         FROM commerce.product_variants pv
         JOIN commerce.products p ON p.id = pv.product_id
         WHERE pv.stock_available > 0
           AND NOT EXISTS (
             SELECT 1 FROM commerce.order_items oi
             JOIN commerce.orders o ON o.id = oi.order_id
             WHERE oi.variant_id = pv.id AND o.status = 'pending_payment'
           )
         LIMIT 1`
      );
      const variant = variantRes.rows[0]!;
      const beforeAvail = variant.stock_available;
      const beforeResv = variant.stock_reserved;

      await migrator.query(
        "UPDATE commerce.product_variants SET stock_available = stock_available - 1, stock_reserved = stock_reserved + 1 WHERE id = $1",
        [variant.id]
      );

      const expiredOrderId = `ord_exp_${generateNonSequentialId(16)}`;
      createdIds.orders.push(expiredOrderId);
      await migrator.query(
        `INSERT INTO commerce.orders (
           id, order_token, lookup_code, user_id, status, payment_channel, payment_status,
           payment_reference_code, payment_expires_at,
           merchandise_subtotal_idr, discount_amount_idr, net_merchandise_idr,
           shipping_fee_idr, service_charge_type_snapshot, service_charge_value_snapshot,
           service_charge_amount_idr, tax_mode_snapshot, tax_rate_percent_snapshot,
           tax_amount_idr, total_payment_idr, courier_name_snapshot, courier_tier_snapshot,
           shipping_province, shipping_snapshot_enc, idempotency_key
         ) VALUES (
           $1,$2,$3,$4,'pending_payment','qris','unpaid',
           'QRIS-TEST-EXP', NOW() - INTERVAL '35 minutes',
           100000,0,100000,15000,'flat_idr',2500,2500,'exclusive',11,11000,128500,
           'JNE','REG','DKI Jakarta','enc','idem_' || $1
         )`,
        [
          expiredOrderId,
          `tkn_${generateNonSequentialId(16)}`,
          `AUS-${generateNonSequentialId(16).slice(0, 6).toUpperCase()}`,
          budiId,
        ]
      );
      await migrator.query(
        `INSERT INTO commerce.order_items (
           id, order_id, product_id, variant_id, product_name_snapshot, brand_snapshot,
           brand_origin_snapshot, gender_snapshot, colorway_snapshot, size_eu_snapshot,
           unit_price_idr, quantity
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1)`,
        [
          `oit_${generateNonSequentialId(16)}`,
          expiredOrderId,
          variant.product_id,
          variant.id,
          variant.product_name,
          variant.brand,
          variant.brand_origin,
          variant.gender,
          variant.colorway,
          variant.size_eu,
          variant.price_idr,
        ]
      );

      const expJob = await schedulerA.runJobOnce("expire_unpaid_orders");
      expect(expJob.ran).toBe(true);
      const ordCheck = await migrator.query<{ status: string; payment_status: string }>(
        "SELECT status, payment_status FROM commerce.orders WHERE id = $1",
        [expiredOrderId]
      );
      expect(ordCheck.rows[0]).toEqual({ status: "cancelled", payment_status: "expired" });
      const varCheck = await migrator.query<{ stock_available: number; stock_reserved: number }>(
        "SELECT stock_available, stock_reserved FROM commerce.product_variants WHERE id = $1",
        [variant.id]
      );
      expect(varCheck.rows[0]).toEqual({ stock_available: beforeAvail, stock_reserved: beforeResv });

      // 3. Flash sale start/end activation sweep
      const fsStartId = `fls_st_${generateNonSequentialId(16)}`;
      const fsEndId = `fls_en_${generateNonSequentialId(16)}`;
      createdIds.flashSales.push(fsStartId, fsEndId);
      await migrator.query(
        `INSERT INTO commerce.flash_sales (id, title, banner_subtitle, discount_percent, starts_at, ends_at, status)
         VALUES
           ($1, 'Start Test', 'Now', 15, NOW() - INTERVAL '5 minutes', NOW() + INTERVAL '2 hours', 'scheduled'),
           ($2, 'End Test', 'Done', 15, NOW() - INTERVAL '3 hours', NOW() - INTERVAL '5 minutes', 'active')`,
        [fsStartId, fsEndId]
      );
      await schedulerA.runJobOnce("sweep_flash_sales");
      const fsCheck = await migrator.query<{ id: string; status: string }>(
        "SELECT id, status FROM commerce.flash_sales WHERE id = ANY($1::text[])",
        [[fsStartId, fsEndId]]
      );
      expect(fsCheck.rows.find((r) => r.id === fsStartId)?.status).toBe("active");
      expect(fsCheck.rows.find((r) => r.id === fsEndId)?.status).toBe("ended");

      // 4. Expired PII break-glass grant sweep
      const grantId = `pgr_exp_${generateNonSequentialId(16)}`;
      createdIds.grants.push(grantId);
      await migrator.query(
        `INSERT INTO ops.pii_breakglass_grants (
           id, requested_by_manager_id, approved_by_developer_id, scope, target_customer_id,
           reason, status, granted_at, expires_at
         ) VALUES ($1,$2,$3,'single_customer',$4,'Worker expiry test','active',NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 minute')`,
        [grantId, managerId, devId, budiId]
      );
      await schedulerA.runJobOnce("expire_pii_breakglass_grants");
      const grantCheck = await migrator.query<{ status: string }>(
        "SELECT status FROM ops.pii_breakglass_grants WHERE id = $1",
        [grantId]
      );
      expect(grantCheck.rows[0]?.status).toBe("expired");

      // 5. Idle staff session sweep (30m ordinary_admin, 15m developer)
      const idleAdminSess = `ss_adm_${generateNonSequentialId(16)}`;
      const idleDevSess = `ss_dev_${generateNonSequentialId(16)}`;
      createdIds.staffSessions.push(idleAdminSess, idleDevSess);
      await migrator.query(
        `INSERT INTO auth_staff.staff_sessions (id, staff_id, token_hash, totp_verified, last_activity_at, expires_at, ip_summary)
         VALUES
           ($1,$2,$3,TRUE,NOW() - INTERVAL '31 minutes',NOW() + INTERVAL '1 hour','127.0.0.1'),
           ($4,$5,$6,TRUE,NOW() - INTERVAL '16 minutes',NOW() + INTERVAL '1 hour','127.0.0.1')`,
        [
          idleAdminSess,
          staff1Id,
          sha256Hex(`idle_${idleAdminSess}`),
          idleDevSess,
          devId,
          sha256Hex(`idle_${idleDevSess}`),
        ]
      );
      await schedulerA.runJobOnce("sweep_idle_staff_sessions");
      const sessCheck = await migrator.query<{ id: string; revoked_reason: string | null }>(
        "SELECT id, revoked_reason FROM auth_staff.staff_sessions WHERE id = ANY($1::text[])",
        [[idleAdminSess, idleDevSess]]
      );
      expect(sessCheck.rows.find((r) => r.id === idleAdminSess)?.revoked_reason).toBe("idle_timeout");
      expect(sessCheck.rows.find((r) => r.id === idleDevSess)?.revoked_reason).toBe("idle_timeout");

      // 6. Back-in-stock wishlist alerts (in-app notification + Mailpit email delivery)
      const alertId = `bis_wk_${generateNonSequentialId(16)}`;
      createdIds.alerts.push(alertId);
      await migrator.query(
        `INSERT INTO commerce.back_in_stock_alerts (id, user_id, variant_id, notified_at)
         VALUES ($1,$2,$3,NULL)
         ON CONFLICT (user_id, variant_id) DO UPDATE SET notified_at = NULL
         RETURNING id`,
        [alertId, budiId, variant.id]
      );
      const alertRow = await migrator.query<{ id: string }>(
        "SELECT id FROM commerce.back_in_stock_alerts WHERE user_id = $1 AND variant_id = $2",
        [budiId, variant.id]
      );
      createdIds.alerts.push(alertRow.rows[0]!.id);

      await schedulerA.runJobOnce("dispatch_back_in_stock_alerts");
      const notifiedCheck = await migrator.query<{ notified_at: Date | null }>(
        "SELECT notified_at FROM commerce.back_in_stock_alerts WHERE id = $1",
        [alertRow.rows[0]!.id]
      );
      expect(notifiedCheck.rows[0]?.notified_at).not.toBeNull();

      // Verify Mailpit received back-in-stock email
      const mpRes = await fetch("http://127.0.0.1:8025/api/v1/messages?limit=15");
      expect(mpRes.ok).toBe(true);
      const mpBody = (await mpRes.json()) as { messages?: Array<{ Subject?: string }> };
      expect(
        (mpBody.messages ?? []).some((m) => (m.Subject ?? "").toLowerCase().includes("back in stock"))
      ).toBe(true);
    } finally {
      await schedulerA.stop();
      await schedulerB.stop();
      await workerBroker.close();
      workerRedis.disconnect();
      await Promise.all([workerPoolA.end(), workerPoolB.end()]);
    }
  });

  it("CHAT-120-04 rejects POST /api/store/chats without valid productId (422)", async () => {
    const missingRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "general_help", body: "General question without product" },
    });
    expect([400, 422]).toContain(missingRes.statusCode);

    const invalidRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: {
        topic: "product_inquiry",
        productId: "prd_nonexistent_0000000",
        body: "Question about missing product",
      },
    });
    expect([400, 404, 422]).toContain(invalidRes.statusCode);
  });

  it("rate-limits excessive customer chat thread creation (429 RATE_LIMITED)", async () => {
    const productRes = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.products WHERE archived_at IS NULL LIMIT 1"
    );
    const productId = productRes.rows[0]!.id;
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const res = await customerApp.app.inject({
        method: "POST",
        url: "/api/store/chats",
        headers: { cookie: sariCookie },
        payload: { topic: "product_inquiry", productId, body: `Rate limit probe #${i}` },
      });
      if (res.statusCode === 201) {
        createdIds.threads.push((res.json() as { thread: { id: string } }).thread.id);
      } else if (res.statusCode === 429) {
        hit429 = true;
        expect(res.headers["retry-after"]).toBeDefined();
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it("v1.4.0 W2 (#7, #15): activeAdminCount-only header (no names/titles), product-name filter & 30-day permanent close (410)", async () => {
    const prodRes = await migrator.query<{ id: string; name: string }>(
      "SELECT id, name FROM commerce.products WHERE archived_at IS NULL LIMIT 1"
    );
    const product = prodRes.rows[0]!;

    // Clear chat RL for clean thread creation
    const rlKeys = await customerApp.redis.keys("rl:chat:*");
    if (rlKeys.length > 0) await customerApp.redis.del(...rlKeys);

    // 1. Seed active responder entries into Redis & verify presence API exposes ONLY activeAdminCount
    const createRes = await customerApp.app.inject({
      method: "POST",
      url: "/api/store/chats",
      headers: { cookie: budiCookie },
      payload: { topic: "product_inquiry", productId: product.id, body: "Checking 30d lifecycle" },
    });
    expect(createRes.statusCode).toBe(201);
    const threadId = createRes.json().thread.id as string;
    createdIds.threads.push(threadId);

    const listRes = await customerApp.app.inject({
      method: "GET",
      url: `/api/store/chats?q=${encodeURIComponent(product.name.slice(0, 8))}`,
      headers: { cookie: budiCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      activeAdminCount: number;
      activeResponders?: unknown;
      threads: Array<{ id: string; productName: string; isClosed: boolean; productPath: string | null }>;
    };
    expect(typeof listBody.activeAdminCount).toBe("number");
    expect(listBody.activeResponders).toBeUndefined();
    expect(JSON.stringify(listBody)).not.toContain("Rina Putri");
    expect(JSON.stringify(listBody)).not.toContain("Manager");
    expect(listBody.threads.some((t) => t.id === threadId)).toBe(true);
    expect(listBody.threads.find((t) => t.id === threadId)?.productPath).toMatch(/^\/(local|imported)\//);

    // 2. Age thread past 30 days -> GET closes permanently, transcript stays readable, replies return 410
    await migrator.query(
      "UPDATE commerce.chat_threads SET last_activity_at = NOW() - INTERVAL '31 days', last_message_at = NOW() - INTERVAL '31 days' WHERE id = $1",
      [threadId]
    );
    const agedGet = await customerApp.app.inject({
      method: "GET",
      url: `/api/store/chats/${threadId}`,
      headers: { cookie: budiCookie },
    });
    expect(agedGet.statusCode).toBe(200);
    expect(agedGet.json().thread.status).toBe("closed");
    expect(agedGet.json().thread.isClosed).toBe(true);
    expect(agedGet.json().thread.closedReason).toBe("inactivity_30d");
    expect(agedGet.json().messages.length).toBeGreaterThanOrEqual(1);
    expect(agedGet.json().activeResponders).toBeUndefined();

    const blockedReply = await customerApp.app.inject({
      method: "POST",
      url: `/api/store/chats/${threadId}/messages`,
      headers: { cookie: budiCookie },
      payload: { body: "Should fail on closed thread" },
    });
    expect(blockedReply.statusCode).toBe(410);
    expect(blockedReply.json().error).toBe("CHAT_CLOSED_INACTIVITY");

    const blockedStaffReply = await opsApp.app.inject({
      method: "POST",
      url: `/api/ops/chats/${threadId}/messages`,
      headers: { cookie: staff1Cookie },
      payload: { body: "Staff reply should also fail" },
    });
    expect(blockedStaffReply.statusCode).toBe(410);
  });
});
