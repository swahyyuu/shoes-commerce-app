import net from "node:net";
import { Redis } from "ioredis";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../../../src/common/env.js";
import { loadTestEnv } from "../../helpers/integration.js";

async function expectPgDenied(client: Client, sql: string, params?: unknown[]) {
  await expect(client.query(sql, params)).rejects.toMatchObject({ code: "42501" });
}

describe("Least-privilege PostgreSQL DB roles & Redis 7 auth (US-013)", () => {
  let env: AppEnv;
  let migrator: Client;
  let customer: Client;
  let ops: Client;
  let analyticsRo: Client;
  let worker: Client;

  beforeAll(async () => {
    env = loadTestEnv();
    migrator = new Client({ connectionString: env.DATABASE_URL_MIGRATOR });
    customer = new Client({ connectionString: env.DATABASE_URL_CUSTOMER });
    ops = new Client({ connectionString: env.DATABASE_URL_OPS });
    analyticsRo = new Client({ connectionString: env.DATABASE_URL_ANALYTICS_RO });
    worker = new Client({ connectionString: env.DATABASE_URL_WORKER });
    await Promise.all([
      migrator.connect(),
      customer.connect(),
      ops.connect(),
      analyticsRo.connect(),
      worker.connect(),
    ]);
  });

  afterAll(async () => {
    await Promise.allSettled([
      migrator?.end(),
      customer?.end(),
      ops?.end(),
      analyticsRo?.end(),
      worker?.end(),
    ]);
  });

  it("denies aus_customer_db_role access to auth_staff.*, audit_logs reads, and break-glass grants", async () => {
    const products = await customer.query("SELECT COUNT(*)::int AS count FROM commerce.products WHERE archived_at IS NULL");
    expect(products.rows[0]?.count).toBe(20);
    const fees = await customer.query("SELECT COUNT(*)::int AS count FROM ops.fee_configurations");
    expect(fees.rows[0]?.count).toBe(1);

    await expectPgDenied(customer, "SELECT * FROM auth_staff.staff_accounts LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM auth_staff.staff_sessions LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM ops.audit_logs LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM ops.pii_breakglass_grants LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM ops.pii_access_requests LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM ops.staff_verification_codes LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM ops.notifications LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM commerce.support_ticket_status_history LIMIT 1");
    await expectPgDenied(
      customer,
      `INSERT INTO commerce.support_ticket_status_history (
         id, ticket_id, from_status, to_status, actor_display_name, actor_role
       ) VALUES ('sth_deny_cust', 'tkt_sbx_01', NULL, 'open', 'Customer', 'Customer')`
    );
    await expectPgDenied(customer, "SELECT * FROM commerce.return_status_history LIMIT 1");
    await expectPgDenied(
      customer,
      `INSERT INTO commerce.return_status_history (
         id, return_request_id, from_status, to_status, event_type, actor_name, actor_role
       ) VALUES ('rsh_deny_cust', 'ret_deny', NULL, 'pending_review', 'created', 'Customer', 'Customer')`
    );
    await expectPgDenied(customer, "SELECT * FROM commerce.courier_api_configs LIMIT 1");
    await expectPgDenied(
      customer,
      "INSERT INTO commerce.courier_api_configs (courier_id) VALUES ('crr_jne_K4mP9xLqR2vN7wTz')"
    );
    // v1.12.0 Wave 7: customer role can SELECT chat_auto_reply_templates but CANNOT mutate them
    const autoTplRead = await customer.query("SELECT COUNT(*)::int AS count FROM commerce.chat_auto_reply_templates");
    expect(autoTplRead.rows[0]?.count).toBeGreaterThanOrEqual(0);
    await expectPgDenied(
      customer,
      `INSERT INTO commerce.chat_auto_reply_templates (id, scope, body_template)
       VALUES ('cat_deny_cust', 'global', 'tampered')`
    );
    await expectPgDenied(
      customer,
      "UPDATE commerce.chat_auto_reply_templates SET enabled = FALSE"
    );
    await expectPgDenied(
      customer,
      "DELETE FROM commerce.chat_auto_reply_templates WHERE id = 'cat_deny_cust'"
    );
    // v1.12.0 Wave 9: customer role has ZERO access to encrypted payment credentials, webhooks, settlement rules, or attempts
    await expectPgDenied(customer, "SELECT api_key_enc FROM commerce.payment_gateways LIMIT 1");
    await expectPgDenied(customer, "SELECT client_key_enc FROM commerce.payment_gateways LIMIT 1");
    await expectPgDenied(customer, "SELECT webhook_secret_enc FROM commerce.payment_gateways LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM commerce.payment_webhook_events LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM commerce.payment_settlement_rules LIMIT 1");
    await expectPgDenied(customer, "SELECT * FROM commerce.order_payment_attempts LIMIT 1");
    await expectPgDenied(
      customer,
      `INSERT INTO commerce.order_payment_attempts (
         id, order_id, order_code, provider_code, payment_channel_code, idempotency_key,
         attempt_status, expected_amount_idr
       ) VALUES ('pay_deny_cust', 'ord_anl_01', 'AUS-DENY', 'midtrans', 'qris', 'idem_deny', 'pending_payment', 1000)`
    );
    // v1.13.0 Wave 1 (FR-add-C12): customer role can SELECT/INSERT/UPDATE customer_notifications, NEVER DELETE
    const custNotifCount = await customer.query(
      "SELECT COUNT(*)::int AS count FROM commerce.customer_notifications"
    );
    expect(custNotifCount.rows[0]?.count).toBeGreaterThanOrEqual(0);
    await expectPgDenied(
      customer,
      "DELETE FROM commerce.customer_notifications WHERE id = 'cntf_nonexistent_0001'"
    );
  });

  it("keeps auth_customer.users strictly read-only for aus_ops_db_role", async () => {
    const users = await ops.query("SELECT COUNT(*)::int AS count FROM auth_customer.users");
    expect(users.rows[0]?.count).toBe(2);

    await expectPgDenied(ops, "UPDATE auth_customer.users SET full_name = 'Tampered'");
    await expectPgDenied(ops, "DELETE FROM auth_customer.users WHERE id = 'nonexistent'");
    await expectPgDenied(
      ops,
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, terms_version, terms_accepted_at
       ) VALUES ('usr_deny_test_01','X','e','h','m','p','ph','pm','v1.0',NOW())`
    );
  });

  it("restricts aus_worker_db_role to SELECT (id, email_enc, status) on auth_customer.users (003)", async () => {
    const allowed = await worker.query("SELECT id, email_enc, status FROM auth_customer.users LIMIT 2");
    expect(allowed.rows.length).toBeGreaterThanOrEqual(1);

    await expectPgDenied(worker, "SELECT full_name FROM auth_customer.users LIMIT 1");
    await expectPgDenied(worker, "SELECT email_hmac FROM auth_customer.users LIMIT 1");
    await expectPgDenied(worker, "SELECT phone_enc FROM auth_customer.users LIMIT 1");
    await expectPgDenied(worker, "SELECT * FROM auth_customer.users LIMIT 1");
    await expectPgDenied(worker, "SELECT * FROM auth_customer.pin_credentials LIMIT 1");
    await expectPgDenied(worker, "SELECT * FROM auth_customer.otp_challenges LIMIT 1");
    await expectPgDenied(worker, "SELECT * FROM auth_customer.sessions LIMIT 1");
    await expectPgDenied(worker, "SELECT * FROM auth_customer.passkeys LIMIT 1");
    await expectPgDenied(worker, "UPDATE auth_customer.users SET status = 'suspended'");
    await expectPgDenied(worker, "DELETE FROM auth_customer.users WHERE id = 'nonexistent'");
    await expectPgDenied(
      worker,
      `INSERT INTO auth_customer.users (
         id, full_name, email_enc, email_hmac, email_masked,
         phone_enc, phone_hmac, phone_masked, terms_version, terms_accepted_at
       ) VALUES ('usr_worker_deny','X','e','h','m','p','ph','pm','v1.0',NOW())`
    );
  });

  it("keeps aus_analytics_ro_role strictly SELECT-only on reporting tables", async () => {
    const orders = await analyticsRo.query("SELECT COUNT(*)::int AS count FROM commerce.orders");
    expect(orders.rows[0]?.count).toBeGreaterThanOrEqual(30);
    const imps = await analyticsRo.query(
      "SELECT COUNT(*)::int AS count FROM commerce.page_impressions"
    );
    expect(imps.rows[0]?.count).toBeGreaterThanOrEqual(30);

    await expectPgDenied(
      analyticsRo,
      "UPDATE commerce.orders SET shipping_province = 'Bali' WHERE id = 'ord_anl_01'"
    );
    await expectPgDenied(
      analyticsRo,
      "DELETE FROM commerce.orders WHERE id = 'ord_anl_01'"
    );
    await expectPgDenied(
      analyticsRo,
      `INSERT INTO commerce.page_impressions (id, surface, visitor_session_hash)
       VALUES ('imp_deny_01','home','hash')`
    );
    await expectPgDenied(analyticsRo, "SELECT * FROM auth_customer.users LIMIT 1");
    await expectPgDenied(analyticsRo, "SELECT * FROM auth_staff.staff_accounts LIMIT 1");
    await expectPgDenied(analyticsRo, "SELECT * FROM ops.notifications LIMIT 1");
    await expectPgDenied(analyticsRo, "SELECT * FROM ops.pii_access_requests LIMIT 1");
    await expectPgDenied(analyticsRo, "SELECT * FROM ops.staff_verification_codes LIMIT 1");
    await expectPgDenied(analyticsRo, "SELECT * FROM commerce.support_ticket_status_history LIMIT 1");
    await expectPgDenied(
      analyticsRo,
      `INSERT INTO commerce.support_ticket_status_history (
         id, ticket_id, from_status, to_status, actor_display_name, actor_role
       ) VALUES ('sth_deny_anl', 'tkt_sbx_01', NULL, 'open', 'Analytics', 'Analytics')`
    );
    await expectPgDenied(analyticsRo, "SELECT * FROM commerce.return_status_history LIMIT 1");
    await expectPgDenied(
      analyticsRo,
      `INSERT INTO commerce.return_status_history (
         id, return_request_id, from_status, to_status, event_type, actor_name, actor_role
       ) VALUES ('rsh_deny_anl', 'ret_deny', NULL, 'pending_review', 'created', 'Analytics', 'Analytics')`
    );
    await expectPgDenied(analyticsRo, "SELECT * FROM commerce.customer_notifications LIMIT 1");
  });

  it("enforces append-only ops.audit_logs against ALL app DB roles (UPDATE, DELETE, TRUNCATE)", async () => {
    const roles: Array<[string, Client]> = [
      ["aus_customer_db_role", customer],
      ["aus_ops_db_role", ops],
      ["aus_analytics_ro_role", analyticsRo],
      ["aus_worker_db_role", worker],
    ];

    for (const [_name, client] of roles) {
      await expectPgDenied(
        client,
        "UPDATE ops.audit_logs SET reason = 'tampered' WHERE id = 'aud_seed_init_01'"
      );
      await expectPgDenied(
        client,
        "DELETE FROM ops.audit_logs WHERE id = 'aud_seed_init_01'"
      );
      await expectPgDenied(client, "TRUNCATE ops.audit_logs");
    }

    // Confirm ops & worker CAN append (rolled back so seeded DB stays clean)
    await ops.query("BEGIN");
    const reqCheck = await ops.query(
      `INSERT INTO ops.pii_access_requests (
         id, requester_staff_id, scope, reason, duration_minutes, status
       ) VALUES ('preq_role_check_01', (SELECT id FROM auth_staff.staff_accounts LIMIT 1), 'full_directory', 'Least privilege check', 15, 'pending')`
    );
    expect(reqCheck.rowCount).toBe(1);
    const otpCheck = await ops.query(
      `INSERT INTO ops.staff_verification_codes (
         id, email_hmac, code_hash, purpose, attempts, expires_at
       ) VALUES ('svo_role_check_01', 'hmac_check', 'hash_check', 'staff_create', 0, NOW() + INTERVAL '10 minutes')`
    );
    expect(otpCheck.rowCount).toBe(1);
    const histRead = await ops.query(
      "SELECT COUNT(*)::int AS count FROM commerce.support_ticket_status_history"
    );
    expect(histRead.rows[0]?.count).toBeGreaterThanOrEqual(0);
    const histIns = await ops.query(
      `INSERT INTO commerce.support_ticket_status_history (
         id, ticket_id, from_status, to_status, actor_display_name, actor_role, note
       ) VALUES ('sth_role_check_01', 'tkt_sbx_01', 'open', 'in_progress', 'Role Check', 'Basic Admin', 'role check')`
    );
    expect(histIns.rowCount).toBe(1);
    await ops.query("ROLLBACK");
    await expectPgDenied(
      ops,
      "UPDATE commerce.support_ticket_status_history SET note = 'tampered' WHERE id = 'sth_role_check_01'"
    );
    await expectPgDenied(
      ops,
      "DELETE FROM commerce.support_ticket_status_history WHERE id = 'sth_role_check_01'"
    );
    const retHistRead = await ops.query(
      "SELECT COUNT(*)::int AS count FROM commerce.return_status_history"
    );
    expect(retHistRead.rows[0]?.count).toBeGreaterThanOrEqual(0);
    await expectPgDenied(
      ops,
      "UPDATE commerce.return_status_history SET note = 'tampered' WHERE id = 'rsh_role_check_01'"
    );
    await expectPgDenied(
      ops,
      "DELETE FROM commerce.return_status_history WHERE id = 'rsh_role_check_01'"
    );
    const existingRet = await migrator.query<{ id: string }>(
      "SELECT id FROM commerce.return_exchange_requests LIMIT 1"
    );
    if (existingRet.rows[0]) {
      await ops.query("BEGIN");
      const retHistIns = await ops.query(
        `INSERT INTO commerce.return_status_history (
           id, return_request_id, from_status, to_status, event_type, actor_name, actor_role, note
         ) VALUES ('rsh_role_check_01', $1, 'pending_review', 'reviewing', 'review_started', 'Role Check', 'Basic Admin', 'role check')`,
        [existingRet.rows[0].id]
      );
      expect(retHistIns.rowCount).toBe(1);
      await ops.query("ROLLBACK");
    }
    for (const [roleLabel, client] of [
      ["ops", ops],
      ["worker", worker],
    ] as const) {
      await client.query("BEGIN");
      const res = await client.query(
        `INSERT INTO ops.audit_logs (
           id, actor_id, actor_role, event_type, target_type, target_id, ip_summary
         ) VALUES ($1,'test','system','ROLE_APPEND_CHECK','system','test','127.0.0.1')`,
        [`aud_tmp_check_${roleLabel}`]
      );
      expect(res.rowCount).toBe(1);
      await client.query("ROLLBACK");
    }
  });

  it("contains idempotent baseline seed records including dormant customer and 30-day/10-province analytics", async () => {
    const staff = await migrator.query("SELECT COUNT(*)::int AS count FROM auth_staff.staff_accounts");
    const customers = await migrator.query("SELECT COUNT(*)::int AS count FROM auth_customer.users");
    const dormant = await migrator.query(
      "SELECT COUNT(*)::int AS count FROM auth_customer.users WHERE email_masked = 's***@aus.local' AND last_active_at <= NOW() - INTERVAL '30 days'"
    );
    const products = await migrator.query("SELECT COUNT(*)::int AS count FROM commerce.products WHERE archived_at IS NULL");
    const couriers = await migrator.query("SELECT COUNT(*)::int AS count FROM commerce.couriers");
    const coupons = await migrator.query("SELECT COUNT(*)::int AS count FROM commerce.coupons");
    const fees = await migrator.query("SELECT COUNT(*)::int AS count FROM ops.fee_configurations");
    const provinces = await migrator.query(
      "SELECT COUNT(DISTINCT shipping_province)::int AS count FROM commerce.orders"
    );
    const days = await migrator.query(
      "SELECT COUNT(DISTINCT (created_at AT TIME ZONE 'UTC')::date)::int AS count FROM commerce.orders WHERE id LIKE 'ord_anl_%'"
    );

    expect(staff.rows[0]?.count).toBe(6);
    expect(customers.rows[0]?.count).toBe(2);
    expect(dormant.rows[0]?.count).toBe(1);
    expect(products.rows[0]?.count).toBe(20);
    expect(couriers.rows[0]?.count).toBe(4);
    expect(coupons.rows[0]?.count).toBe(3);
    expect(fees.rows[0]?.count).toBe(1);
    expect(provinces.rows[0]?.count).toBe(10);
    expect(days.rows[0]?.count).toBe(30);
  });

  it("requires authentication on Redis 7 and enforces 64mb maxmemory cap", async () => {
    const parsed = new URL(env.REDIS_URL);
    const port = Number(parsed.port || 6379);
    const unauthReply = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: parsed.hostname, port }, () => {
        sock.write("PING\r\n");
      });
      sock.once("data", (buf) => {
        sock.destroy();
        resolve(buf.toString("utf8"));
      });
      sock.once("error", reject);
    });
    expect(unauthReply).toMatch(/^-NOAUTH/i);

    const auth = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    try {
      await auth.connect();
      expect(await auth.ping()).toBe("PONG");
      const maxmem = await auth.config("GET", "maxmemory");
      expect(maxmem).toEqual(["maxmemory", "67108864"]);
    } finally {
      auth.disconnect();
    }
  });
});
