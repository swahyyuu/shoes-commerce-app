import type { Pool, PoolClient } from "pg";
import {
  decryptPii,
  generateNonSequentialId,
  RealtimeChannels,
  type AppEnv,
  type IJobSchedulerAdapter,
  type INotificationDeliveryAdapter,
  type IRealtimeBrokerAdapter,
} from "../common/index.js";
import { restoreUnpaidOrderResources } from "../customer/routes/cart-checkout.js";
import { appendAuditLog } from "../admin-dev/audit.js";

/** Deterministic integer advisory lock keys per job (zero cross-instance double execution). */
export const WORKER_LOCK_KEYS = {
  expire_unpaid_orders: 901_001,
  sweep_flash_sales: 901_002,
  expire_pii_breakglass_grants: 901_003,
  sweep_idle_staff_sessions: 901_004,
  dispatch_back_in_stock_alerts: 901_005,
} as const;

export interface WorkerJobsDeps {
  scheduler: IJobSchedulerAdapter;
  env: AppEnv;
  pool: Pool;
  realtimeBroker: IRealtimeBrokerAdapter;
  notifications: INotificationDeliveryAdapter;
  logger?: { error: (obj: Record<string, unknown>) => void; info: (obj: Record<string, unknown>) => void };
}

async function expireUnpaidOrders(
  client: PoolClient,
  realtimeBroker: IRealtimeBrokerAdapter
): Promise<{ expiredCount: number }> {
  const expired: Array<{ id: string; userId: string; lookupCode: string }> = [];

  await client.query("BEGIN");
  try {
    const res = await client.query<{
      id: string;
      user_id: string;
      lookup_code: string;
      order_token: string;
      coupon_id: string | null;
    }>(
      `SELECT id, user_id, lookup_code, order_token, coupon_id
       FROM commerce.orders
       WHERE status = 'pending_payment' AND payment_expires_at <= NOW()
       ORDER BY created_at ASC
       LIMIT 100
       FOR UPDATE SKIP LOCKED`
    );

    for (const order of res.rows) {
      await client.query(
        `UPDATE commerce.orders
         SET status = 'cancelled',
             payment_status = 'expired',
             cancel_reason = 'Payment window expired (30m auto-cancel)',
             updated_at = NOW()
         WHERE id = $1`,
        [order.id]
      );
      await restoreUnpaidOrderResources(client, order.id, order.coupon_id);

      const notifId = `ntf_${generateNonSequentialId(16)}`;
      await client.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'customer',$2,'ORDER_EXPIRED',$3,$4,$5)`,
        [
          notifId,
          order.user_id,
          `Order ${order.lookup_code} expired`,
          "Unpaid order exceeded the 30-minute hold window. Reserved stock and coupon quota were restored.",
          `/orders/${order.order_token}`,
        ]
      );

      await appendAuditLog(client, {
        actorId: "worker",
        actorRole: "system",
        eventType: "ORDER_AUTO_CANCELLED",
        targetType: "order",
        targetId: order.id,
        beforeJson: { status: "pending_payment", paymentStatus: "unpaid" },
        afterJson: { status: "cancelled", paymentStatus: "expired" },
        ipSummary: "system",
        reason: "30m unpaid order expiry",
      });

      expired.push({ id: order.id, userId: order.user_id, lookupCode: order.lookup_code });
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  for (const item of expired) {
    await realtimeBroker
      .publish(RealtimeChannels.customerNotifications(item.userId), {
        type: "notification",
        payload: {
          eventType: "ORDER_EXPIRED",
          title: `Order ${item.lookupCode} expired`,
        },
        occurredAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  return { expiredCount: expired.length };
}

async function sweepFlashSales(
  client: PoolClient
): Promise<{ activatedCount: number; endedCount: number }> {
  await client.query("BEGIN");
  try {
    const activated = await client.query<{ id: string; title: string }>(
      `UPDATE commerce.flash_sales
       SET status = 'active'
       WHERE status = 'scheduled' AND starts_at <= NOW() AND ends_at > NOW()
       RETURNING id, title`
    );
    const ended = await client.query<{ id: string; title: string }>(
      `UPDATE commerce.flash_sales
       SET status = 'ended'
       WHERE status IN ('scheduled','active') AND ends_at <= NOW()
       RETURNING id, title`
    );

    for (const row of activated.rows) {
      await appendAuditLog(client, {
        actorId: "worker",
        actorRole: "system",
        eventType: "PROMO_STATUS_AUTO_CHANGED",
        targetType: "flash_sale",
        targetId: row.id,
        beforeJson: { status: "scheduled" },
        afterJson: { status: "active" },
        ipSummary: "system",
        reason: "Scheduled flash sale started",
      });
    }
    for (const row of ended.rows) {
      await appendAuditLog(client, {
        actorId: "worker",
        actorRole: "system",
        eventType: "PROMO_STATUS_AUTO_CHANGED",
        targetType: "flash_sale",
        targetId: row.id,
        beforeJson: { status: "active" },
        afterJson: { status: "ended" },
        ipSummary: "system",
        reason: "Scheduled flash sale ended",
      });
    }

    await client.query("COMMIT");
    return {
      activatedCount: activated.rowCount ?? 0,
      endedCount: ended.rowCount ?? 0,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function expirePiiBreakGlassGrants(
  client: PoolClient,
  realtimeBroker: IRealtimeBrokerAdapter
): Promise<{ expiredCount: number }> {
  let expiredRows: Array<{ id: string; requested_by_manager_id: string }> = [];
  await client.query("BEGIN");
  try {
    const res = await client.query<{ id: string; requested_by_manager_id: string }>(
      `UPDATE ops.pii_breakglass_grants
       SET status = 'expired'
       WHERE status = 'active' AND revoked_at IS NULL AND expires_at <= NOW()
       RETURNING id, requested_by_manager_id`
    );
    expiredRows = res.rows;

    for (const grant of expiredRows) {
      await appendAuditLog(client, {
        actorId: "worker",
        actorRole: "system",
        eventType: "PII_ACCESS_EXPIRED",
        targetType: "pii_breakglass_grant",
        targetId: grant.id,
        beforeJson: { status: "active" },
        afterJson: { status: "expired" },
        ipSummary: "system",
        reason: "Break-glass PII grant reached expires_at",
      });
      await client.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'staff','role:developer','PII_ACCESS_REVOKED',$2,$3,'/dev/customers')`,
        [
          `ntf_${generateNonSequentialId(16)}`,
          "PII break-glass grant auto-expired",
          `Grant ${grant.id} expired and read-only access was revoked.`,
        ]
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  if (expiredRows.length > 0) {
    await realtimeBroker
      .publish(RealtimeChannels.staffRoleNotifications("developer"), {
        type: "notification",
        payload: { eventType: "PII_ACCESS_REVOKED", expiredCount: expiredRows.length },
        occurredAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  return { expiredCount: expiredRows.length };
}

async function sweepIdleStaffSessions(
  client: PoolClient,
  realtimeBroker: IRealtimeBrokerAdapter
): Promise<{ revokedCount: number }> {
  const revokedStaffIds = new Set<string>();
  let revokedCount = 0;

  await client.query("BEGIN");
  try {
    const idleRes = await client.query<{
      session_id: string;
      staff_id: string;
      role: string;
    }>(
      `SELECT ss.id AS session_id, ss.staff_id, sa.role
       FROM auth_staff.staff_sessions ss
       JOIN auth_staff.staff_accounts sa ON sa.id = ss.staff_id
       WHERE ss.revoked_at IS NULL
         AND (
           (sa.role IN ('ordinary_admin','admin_manager') AND ss.last_activity_at <= NOW() - INTERVAL '30 minutes')
           OR (sa.role = 'developer' AND ss.last_activity_at <= NOW() - INTERVAL '15 minutes')
         )
       FOR UPDATE OF ss SKIP LOCKED`
    );

    for (const row of idleRes.rows) {
      await client.query(
        `UPDATE auth_staff.staff_sessions
         SET revoked_at = NOW(), revoked_reason = 'idle_timeout'
         WHERE id = $1`,
        [row.session_id]
      );
      await appendAuditLog(client, {
        actorId: row.staff_id,
        actorRole: "system",
        eventType: "SESSION_IDLE_TIMEOUT",
        targetType: "staff_session",
        targetId: row.session_id,
        beforeJson: { revoked: false, role: row.role },
        afterJson: { revoked: true, reason: "idle_timeout" },
        ipSummary: "system",
        reason:
          row.role === "developer"
            ? "Developer 15-minute idle timeout exceeded"
            : "Staff 30-minute idle timeout exceeded",
      });
      revokedStaffIds.add(row.staff_id);
      revokedCount += 1;
    }

    for (const staffId of revokedStaffIds) {
      const activeRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM auth_staff.staff_sessions
         WHERE staff_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
        [staffId]
      );
      if ((activeRes.rows[0]?.count ?? 0) === 0) {
        await client.query(
          "UPDATE auth_staff.staff_accounts SET presence_status = 'offline', updated_at = NOW() WHERE id = $1",
          [staffId]
        );
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  if (revokedStaffIds.size > 0) {
    await realtimeBroker
      .publish(RealtimeChannels.staffPresence(), {
        type: "presence",
        payload: { offlineStaffIds: [...revokedStaffIds] },
        occurredAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  return { revokedCount };
}

async function dispatchBackInStockAlerts(
  client: PoolClient,
  env: AppEnv,
  realtimeBroker: IRealtimeBrokerAdapter,
  notifications: INotificationDeliveryAdapter,
  logger?: WorkerJobsDeps["logger"]
): Promise<{ notifiedCount: number }> {
  const claimed: Array<{
    alertId: string;
    userId: string;
    emailEnc: string;
    productName: string;
    colorway: string;
    sizeEu: number;
    path: string;
  }> = [];

  await client.query("BEGIN");
  try {
    const res = await client.query<{
      alert_id: string;
      user_id: string;
      email_enc: string;
      product_name: string;
      brand_origin: string;
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      colorway: string;
      size_eu: string | number;
    }>(
      `SELECT
         a.id AS alert_id,
         a.user_id,
         u.email_enc,
         p.name AS product_name,
         p.brand_origin,
         p.seo_slug,
         p.public_id_a,
         p.public_id_b,
         pv.colorway,
         pv.size_eu
       FROM commerce.back_in_stock_alerts a
       JOIN commerce.product_variants pv ON pv.id = a.variant_id
       JOIN commerce.products p ON p.id = pv.product_id
       JOIN auth_customer.users u ON u.id = a.user_id
       WHERE a.notified_at IS NULL
         AND pv.is_active = TRUE
         AND pv.stock_available > 0
         AND p.archived_at IS NULL
         AND u.status = 'active'
       LIMIT 100
       FOR UPDATE OF a SKIP LOCKED`
    );

    for (const row of res.rows) {
      await client.query(
        "UPDATE commerce.back_in_stock_alerts SET notified_at = NOW() WHERE id = $1",
        [row.alert_id]
      );
      const sizeEu = Number(row.size_eu);
      const linkPath = `/${row.brand_origin}/${row.seo_slug}-${row.public_id_a}-${row.public_id_b}`;
      await client.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'customer',$2,'BACK_IN_STOCK',$3,$4,$5)`,
        [
          `ntf_${generateNonSequentialId(16)}`,
          row.user_id,
          `${row.product_name} (EU ${sizeEu}) is back in stock`,
          `Your saved size EU ${sizeEu} (${row.colorway}) is available again.`,
          linkPath,
        ]
      );
      claimed.push({
        alertId: row.alert_id,
        userId: row.user_id,
        emailEnc: row.email_enc,
        productName: row.product_name,
        colorway: row.colorway,
        sizeEu,
        path: linkPath,
      });
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  // Deliver emails & realtime pings strictly after commit so external IO never holds DB locks.
  for (const item of claimed) {
    try {
      const to = decryptPii(item.emailEnc, env.PII_ENCRYPTION_KEY_HEX);
      await notifications.sendEmail({
        to,
        subject: `Back in Stock: ${item.productName} (EU ${item.sizeEu})`,
        text: [
          `Good news! ${item.productName} (${item.colorway}) in size EU ${item.sizeEu} is back in stock.`,
          `Shop now: ${env.CORS_ORIGIN_SHOP}${item.path}`,
        ].join("\n"),
      });
    } catch (err) {
      logger?.error({
        event: "BACK_IN_STOCK_EMAIL_FAILED",
        alertId: item.alertId,
        errMsg: err instanceof Error ? err.message : String(err),
      });
    }

    await realtimeBroker
      .publish(RealtimeChannels.customerNotifications(item.userId), {
        type: "notification",
        payload: {
          eventType: "BACK_IN_STOCK",
          title: `${item.productName} (EU ${item.sizeEu}) is back in stock`,
          linkPath: item.path,
        },
        occurredAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  return { notifiedCount: claimed.length };
}

export function registerWorkerJobs(deps: WorkerJobsDeps): void {
  deps.scheduler.registerJob({
    name: "expire_unpaid_orders",
    lockKey: WORKER_LOCK_KEYS.expire_unpaid_orders,
    intervalMs: 60_000,
    handler: (client) => expireUnpaidOrders(client, deps.realtimeBroker),
  });

  deps.scheduler.registerJob({
    name: "sweep_flash_sales",
    lockKey: WORKER_LOCK_KEYS.sweep_flash_sales,
    intervalMs: 60_000,
    handler: (client) => sweepFlashSales(client),
  });

  deps.scheduler.registerJob({
    name: "expire_pii_breakglass_grants",
    lockKey: WORKER_LOCK_KEYS.expire_pii_breakglass_grants,
    intervalMs: 60_000,
    handler: (client) => expirePiiBreakGlassGrants(client, deps.realtimeBroker),
  });

  deps.scheduler.registerJob({
    name: "sweep_idle_staff_sessions",
    lockKey: WORKER_LOCK_KEYS.sweep_idle_staff_sessions,
    intervalMs: 60_000,
    handler: (client) => sweepIdleStaffSessions(client, deps.realtimeBroker),
  });

  deps.scheduler.registerJob({
    name: "dispatch_back_in_stock_alerts",
    lockKey: WORKER_LOCK_KEYS.dispatch_back_in_stock_alerts,
    intervalMs: 30_000,
    handler: (client) =>
      dispatchBackInStockAlerts(
        client,
        deps.env,
        deps.realtimeBroker,
        deps.notifications,
        deps.logger
      ),
  });
}
