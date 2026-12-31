import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { z } from "zod";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  computeChatStockStatus,
  renderChatAutoReplyTemplate,
  validateChatAutoReplyTemplate,
} from "@aus/shared/utils/chatAutoReply";
import {
  MarkNotificationReadSchema,
  NonSequentialIdSchema,
} from "@aus/shared/contracts/common";
import {
  ACTIVE_RESPONDERS_REDIS_KEY,
  AppError,
  buildProductPath,
  escapeLike,
  generateNonSequentialId,
  parseOrThrow,
  RealtimeChannels,
  streamSse,
  type IRateLimitStoreAdapter,
  type IRealtimeBrokerAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";

export interface CustomerChatNotificationsDeps {
  pool: Pool;
  redis: Redis;
  realm: CustomerAuthRealm;
  realtimeBroker: IRealtimeBrokerAdapter;
  allowedOrigins: string[];
  rateLimiter: IRateLimitStoreAdapter;
}

const ChatListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
});

// CHAT-120-04: New threads must always reference a valid active productId
const CreateThreadSchema = z.object({
  topic: z.enum(["product_inquiry", "order_support", "general_help"]).default("product_inquiry"),
  productId: NonSequentialIdSchema,
  orderLookupCode: z.string().trim().max(32).optional(),
  body: z.string().trim().min(1).max(1500),
});

const SendMessageSchema = z.object({
  body: z.string().trim().min(1).max(1500),
});

/** AUTHZ-140-03: Return ONLY the count of active admins (zero names, titles, or role keys). */
async function readActiveAdminCount(redis: Redis): Promise<number> {
  try {
    const count = await redis.hlen(ACTIVE_RESPONDERS_REDIS_KEY);
    return Number.isFinite(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

/** #7: Atomically close product chat threads permanently after 30 days of inactivity. */
async function closeInactiveThreads(pool: Pool, userId: string): Promise<void> {
  await pool.query(
    `UPDATE commerce.chat_threads
     SET status = 'closed',
         closed_reason = 'inactivity_30d',
         closed_at = COALESCE(closed_at, NOW())
     WHERE user_id = $1
       AND status <> 'closed'
       AND COALESCE(last_activity_at, last_message_at, created_at) <= NOW() - INTERVAL '30 days'`,
    [userId]
  );
}

export async function registerCustomerChatAndNotificationRoutes(
  app: FastifyInstance,
  deps: CustomerChatNotificationsDeps
): Promise<void> {
  // FR-15 / v1.4.0 W2 (#6, #7, #14, #15): Product Live Chat thread list + product-name filter
  app.get("/api/store/chats", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const query = parseOrThrow(ChatListQuerySchema, req.query ?? {});
    await closeInactiveThreads(deps.pool, user.id);

    const params: unknown[] = [user.id];
    const where = ["ct.user_id = $1"];
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(`COALESCE(p.name, '') ILIKE $${params.length} ESCAPE '\\'`);
    }

    const threadsRes = await deps.pool.query<{
      id: string;
      topic: string;
      product_id: string | null;
      product_name: string | null;
      brand_origin: "local" | "imported" | null;
      seo_slug: string | null;
      public_id_a: string | null;
      public_id_b: string | null;
      images_json: string[] | null;
      order_lookup_code: string | null;
      status: string;
      last_message_at: Date;
      last_activity_at: Date;
      closed_reason: string | null;
      closed_at: Date | null;
      created_at: Date;
    }>(
      `SELECT ct.id, ct.topic, ct.product_id, ct.order_lookup_code, ct.status,
              ct.last_message_at, ct.last_activity_at, ct.closed_reason, ct.closed_at, ct.created_at,
              p.name AS product_name, p.brand_origin, p.seo_slug,
              p.public_id_a, p.public_id_b, p.images_json
       FROM commerce.chat_threads ct
       LEFT JOIN commerce.products p ON p.id = ct.product_id
       WHERE ${where.join(" AND ")}
       ORDER BY ct.last_activity_at DESC
       LIMIT 50`,
      params
    );
    const activeAdminCount = await readActiveAdminCount(deps.redis);
    return {
      activeAdminCount,
      threads: threadsRes.rows.map((t) => ({
        id: t.id,
        topic: t.topic,
        productId: t.product_id,
        productName: t.product_name,
        productImage: Array.isArray(t.images_json) ? (t.images_json[0] ?? null) : null,
        productPath:
          t.brand_origin && t.seo_slug && t.public_id_a && t.public_id_b
            ? buildProductPath(t.brand_origin, t.seo_slug, t.public_id_a, t.public_id_b)
            : null,
        orderLookupCode: t.order_lookup_code,
        status: t.status,
        isClosed: t.status === "closed",
        closedReason: t.closed_reason,
        closedAt: t.closed_at ? new Date(t.closed_at).toISOString() : null,
        lastMessageAt: new Date(t.last_message_at).toISOString(),
        lastActivityAt: new Date(t.last_activity_at).toISOString(),
        lastMessageAtWib: formatDateWib(t.last_message_at, true),
        createdAt: new Date(t.created_at).toISOString(),
      })),
    };
  });

  app.get<{ Params: { threadId: string } }>("/api/store/chats/:threadId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    await closeInactiveThreads(deps.pool, user.id);

    const threadRes = await deps.pool.query<{
      id: string;
      topic: string;
      product_id: string | null;
      product_name: string | null;
      brand_origin: "local" | "imported" | null;
      seo_slug: string | null;
      public_id_a: string | null;
      public_id_b: string | null;
      images_json: string[] | null;
      order_lookup_code: string | null;
      status: string;
      last_message_at: Date;
      last_activity_at: Date;
      closed_reason: string | null;
      closed_at: Date | null;
      created_at: Date;
    }>(
      `SELECT ct.id, ct.topic, ct.product_id, ct.order_lookup_code, ct.status,
              ct.last_message_at, ct.last_activity_at, ct.closed_reason, ct.closed_at, ct.created_at,
              p.name AS product_name, p.brand_origin, p.seo_slug,
              p.public_id_a, p.public_id_b, p.images_json
       FROM commerce.chat_threads ct
       LEFT JOIN commerce.products p ON p.id = ct.product_id
       WHERE ct.id = $1 AND ct.user_id = $2
       LIMIT 1`,
      [req.params.threadId, user.id]
    );
    const thread = threadRes.rows[0];
    if (!thread) {
      throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
    }

    const msgRes = await deps.pool.query<{
      id: string;
      sender_type: "customer" | "staff" | "auto_reply";
      sender_display_name: string;
      sender_role_label: string | null;
      is_auto_reply: boolean;
      body: string;
      created_at: Date;
    }>(
      `SELECT id, sender_type, sender_display_name, sender_role_label, is_auto_reply, body, created_at
       FROM commerce.chat_messages
       WHERE thread_id = $1
       ORDER BY created_at ASC`,
      [thread.id]
    );
    const activeAdminCount = await readActiveAdminCount(deps.redis);

    return {
      activeAdminCount,
      thread: {
        id: thread.id,
        topic: thread.topic,
        productId: thread.product_id,
        productName: thread.product_name,
        productImage: Array.isArray(thread.images_json) ? (thread.images_json[0] ?? null) : null,
        productPath:
          thread.brand_origin && thread.seo_slug && thread.public_id_a && thread.public_id_b
            ? buildProductPath(thread.brand_origin, thread.seo_slug, thread.public_id_a, thread.public_id_b)
            : null,
        orderLookupCode: thread.order_lookup_code,
        status: thread.status,
        isClosed: thread.status === "closed",
        closedReason: thread.closed_reason,
        closedAt: thread.closed_at ? new Date(thread.closed_at).toISOString() : null,
        lastMessageAt: new Date(thread.last_message_at).toISOString(),
        lastActivityAt: new Date(thread.last_activity_at).toISOString(),
        lastMessageAtWib: formatDateWib(thread.last_message_at, true),
        createdAt: new Date(thread.created_at).toISOString(),
      },
      messages: msgRes.rows.map((m) => {
        const isAutoReply = Boolean(m.is_auto_reply || m.sender_type === "auto_reply");
        return {
          id: m.id,
          senderType: isAutoReply ? "auto_reply" : m.sender_type,
          senderDisplayName: isAutoReply ? "Auto-Reply" : m.sender_display_name,
          senderRoleLabel: isAutoReply
            ? "Automated"
            : m.sender_type === "staff"
              ? m.sender_role_label === "Manager"
                ? "Manager"
                : "Staff"
              : null,
          isAutoReply,
          body: m.body,
          createdAt: new Date(m.created_at).toISOString(),
          createdAtWib: formatDateWib(m.created_at, true),
        };
      }),
    };
  });

  app.post("/api/store/chats", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const limit = await deps.rateLimiter.consume(`rl:chat:new:${user.id}`, 10, 3600);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many new chat threads created this hour");
    }
    const body = parseOrThrow(CreateThreadSchema, req.body);

    const productCheck = await deps.pool.query<{
      id: string;
      name: string;
      brand_origin: "local" | "imported";
      seo_slug: string;
      public_id_a: string;
      public_id_b: string;
      images_json: string[] | null;
    }>(
      `SELECT id, name, brand_origin, seo_slug, public_id_a, public_id_b, images_json
       FROM commerce.products
       WHERE id = $1 AND archived_at IS NULL
       LIMIT 1`,
      [body.productId]
    );
    const linkedProduct = productCheck.rows[0];
    if (!linkedProduct) {
      throw new AppError(
        422,
        "INVALID_PRODUCT_ID",
        "New chat threads must reference an existing active product."
      );
    }

    const threadId = `cht_${generateNonSequentialId(16)}`;
    const msgId = `chm_${generateNonSequentialId(16)}`;
    const notifId = `ntf_${generateNonSequentialId(16)}`;

    const client = await deps.pool.connect();
    let createdAt: Date;
    let autoReplyPayload: {
      id: string;
      threadId: string;
      senderType: "auto_reply";
      senderDisplayName: "Auto-Reply";
      senderRoleLabel: "Automated";
      isAutoReply: true;
      body: string;
      createdAt: string;
      createdAtWib: string;
    } | null = null;
    try {
      await client.query("BEGIN");
      const tIns = await client.query<{ created_at: Date }>(
        `INSERT INTO commerce.chat_threads (
           id, user_id, topic, product_id, order_lookup_code, status, last_message_at, last_activity_at, unanswered_since
         ) VALUES ($1,$2,'product_inquiry',$3,$4,'open',NOW(),NOW(),NOW())
         RETURNING created_at`,
        [threadId, user.id, linkedProduct.id, body.orderLookupCode ?? null]
      );
      createdAt = tIns.rows[0]!.created_at;

      await client.query(
        `INSERT INTO commerce.chat_messages (
           id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label,
           is_auto_reply, staff_id, body, created_at
         ) VALUES ($1,$2,'customer',$3,$4,NULL,FALSE,NULL,$5,clock_timestamp())`,
        [msgId, threadId, user.id, user.full_name, body.body]
      );

      // v1.12.0 Wave 7 (FR-1200-10): Fire once-per-thread Auto-Reply (product override > global default).
      // Does NOT clear unanswered_since or impersonate human staff.
      const tplRes = await client.query<{
        scope: "global" | "product";
        enabled: boolean;
        body_template: string;
      }>(
        `SELECT scope, enabled, body_template
         FROM commerce.chat_auto_reply_templates
         WHERE (scope = 'product' AND product_id = $1) OR scope = 'global'
         ORDER BY CASE WHEN scope = 'product' THEN 0 ELSE 1 END
         LIMIT 1`,
        [linkedProduct.id]
      );
      const matchedTpl = tplRes.rows[0];
      if (matchedTpl && matchedTpl.enabled) {
        const validated = validateChatAutoReplyTemplate(matchedTpl.body_template, true);
        if (validated.ok) {
          const vRes = await client.query<{
            colorway: string;
            stock_available: number;
            low_stock_threshold: number;
            is_active: boolean;
          }>(
            `SELECT colorway, stock_available, low_stock_threshold, is_active
             FROM commerce.product_variants
             WHERE product_id = $1 AND is_active = TRUE
             ORDER BY id ASC`,
            [linkedProduct.id]
          );
          const stockStatus = computeChatStockStatus(
            vRes.rows.map((v) => ({
              stockAvailable: Number(v.stock_available),
              lowStockThreshold: Number(v.low_stock_threshold),
              isActive: v.is_active,
            }))
          );
          const rendered = renderChatAutoReplyTemplate(validated.normalized, {
            customerName: user.full_name,
            productName: linkedProduct.name,
            colorway: vRes.rows[0]?.colorway ?? null,
            stockStatus,
          });
          const autoMsgId = `chm_${generateNonSequentialId(16)}`;
          const aIns = await client.query<{ created_at: Date }>(
            `INSERT INTO commerce.chat_messages (
               id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label,
               is_auto_reply, staff_id, body, created_at
             ) VALUES ($1,$2,'auto_reply','system:auto_reply','Auto-Reply','Automated',TRUE,NULL,$3,clock_timestamp() + INTERVAL '1 millisecond')
             RETURNING created_at`,
            [autoMsgId, threadId, rendered]
          );
          const autoCreatedAt = aIns.rows[0]!.created_at;
          autoReplyPayload = {
            id: autoMsgId,
            threadId,
            senderType: "auto_reply",
            senderDisplayName: "Auto-Reply",
            senderRoleLabel: "Automated",
            isAutoReply: true,
            body: rendered,
            createdAt: autoCreatedAt.toISOString(),
            createdAtWib: formatDateWib(autoCreatedAt, true),
          };
        }
      }

      await client.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'staff','role:ops_staff','CHAT_NEW_MESSAGE',$2,$3,'/admin/chats')`,
        [notifId, `New chat from ${user.full_name}`, body.body.slice(0, 120)]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const messagePayload = {
      id: msgId,
      threadId,
      senderType: "customer",
      senderDisplayName: user.full_name,
      senderRoleLabel: null,
      isAutoReply: false,
      body: body.body,
      createdAt: createdAt.toISOString(),
      createdAtWib: formatDateWib(createdAt, true),
    };

    const publishJobs: Array<Promise<unknown>> = [
      deps.realtimeBroker.publish(RealtimeChannels.staffChatInbox(), {
        type: "chat_message",
        payload: { threadId, message: messagePayload },
        occurredAt: createdAt.toISOString(),
      }),
      deps.realtimeBroker.publish(RealtimeChannels.staffRoleNotifications("ops_staff"), {
        type: "notification",
        payload: {
          id: notifId,
          eventType: "CHAT_NEW_MESSAGE",
          title: `New chat from ${user.full_name}`,
          body: body.body.slice(0, 120),
          linkPath: "/admin/chats",
        },
        occurredAt: createdAt.toISOString(),
      }),
    ];
    if (autoReplyPayload) {
      publishJobs.push(
        deps.realtimeBroker.publish(RealtimeChannels.customerChat(user.id), {
          type: "chat_message",
          payload: { threadId, message: autoReplyPayload },
          occurredAt: autoReplyPayload.createdAt,
        }),
        deps.realtimeBroker.publish(RealtimeChannels.staffChatInbox(), {
          type: "chat_message",
          payload: { threadId, message: autoReplyPayload },
          occurredAt: autoReplyPayload.createdAt,
        })
      );
    }
    await Promise.all(publishJobs).catch(() => undefined);

    return reply.status(201).send({
      thread: {
        id: threadId,
        topic: "product_inquiry",
        productId: linkedProduct.id,
        productName: linkedProduct.name,
        productImage: Array.isArray(linkedProduct.images_json) ? (linkedProduct.images_json[0] ?? null) : null,
        productPath: buildProductPath(
          linkedProduct.brand_origin,
          linkedProduct.seo_slug,
          linkedProduct.public_id_a,
          linkedProduct.public_id_b
        ),
        orderLookupCode: body.orderLookupCode ?? null,
        status: "open",
        isClosed: false,
        closedReason: null,
        closedAt: null,
        lastMessageAt: createdAt.toISOString(),
        lastActivityAt: createdAt.toISOString(),
        lastMessageAtWib: formatDateWib(createdAt, true),
      },
      message: messagePayload,
      autoReplyMessage: autoReplyPayload,
    });
  });

  app.post<{ Params: { threadId: string } }>(
    "/api/store/chats/:threadId/messages",
    async (req, reply) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const limit = await deps.rateLimiter.consume(`rl:chat:msg:${user.id}`, 30, 60);
      if (!limit.allowed) {
        reply.header("Retry-After", String(limit.retryAfterSeconds));
        throw new AppError(429, "RATE_LIMITED", "Too many chat messages sent; please slow down");
      }
      const body = parseOrThrow(SendMessageSchema, req.body);

      const msgId = `chm_${generateNonSequentialId(16)}`;
      const notifId = `ntf_${generateNonSequentialId(16)}`;
      const client = await deps.pool.connect();
      let createdAt: Date;
      try {
        await client.query("BEGIN");
        const threadRes = await client.query<{
          id: string;
          user_id: string;
          status: string;
          is_expired: boolean;
        }>(
          `SELECT id, user_id, status,
                  COALESCE(last_activity_at, last_message_at, created_at) <= NOW() - INTERVAL '30 days' AS is_expired
           FROM commerce.chat_threads
           WHERE id = $1 AND user_id = $2
           FOR UPDATE`,
          [req.params.threadId, user.id]
        );
        const thread = threadRes.rows[0];
        if (!thread) {
          throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
        }
        if (thread.status === "closed" || thread.is_expired) {
          if (thread.status !== "closed") {
            await client.query(
              `UPDATE commerce.chat_threads
               SET status = 'closed',
                   closed_reason = 'inactivity_30d',
                   closed_at = COALESCE(closed_at, NOW())
               WHERE id = $1`,
              [thread.id]
            );
            await client.query("COMMIT");
          } else {
            await client.query("ROLLBACK");
          }
          throw new AppError(
            410,
            "CHAT_CLOSED_INACTIVITY",
            "This product chat was permanently closed after 30 days of inactivity. Open a new question from the product page."
          );
        }

        const mIns = await client.query<{ created_at: Date }>(
          `INSERT INTO commerce.chat_messages (
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
           ) VALUES ($1,$2,'customer',$3,$4,NULL,$5)
           RETURNING created_at`,
          [msgId, req.params.threadId, user.id, user.full_name, body.body]
        );
        createdAt = mIns.rows[0]!.created_at;
        await client.query(
          "UPDATE commerce.chat_threads SET status = 'open', last_message_at = NOW(), last_activity_at = NOW(), unanswered_since = COALESCE(unanswered_since, NOW()) WHERE id = $1",
          [req.params.threadId]
        );
        await client.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'staff','role:ops_staff','CHAT_NEW_MESSAGE',$2,$3,'/admin/chats')`,
          [notifId, `Customer reply from ${user.full_name}`, body.body.slice(0, 120)]
        );
        await client.query("COMMIT");
      } catch (err) {
        if (err instanceof AppError && err.code === "CHAT_CLOSED_INACTIVITY") {
          throw err;
        }
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      const messagePayload = {
        id: msgId,
        threadId: req.params.threadId,
        senderType: "customer",
        senderDisplayName: user.full_name,
        senderRoleLabel: null,
        body: body.body,
        createdAt: createdAt.toISOString(),
        createdAtWib: formatDateWib(createdAt, true),
      };

      await Promise.all([
        deps.realtimeBroker.publish(RealtimeChannels.staffChatInbox(), {
          type: "chat_message",
          payload: { threadId: req.params.threadId, message: messagePayload },
          occurredAt: createdAt.toISOString(),
        }),
        deps.realtimeBroker.publish(RealtimeChannels.staffRoleNotifications("ops_staff"), {
          type: "notification",
          payload: {
            id: notifId,
            eventType: "CHAT_NEW_MESSAGE",
            title: `Customer reply from ${user.full_name}`,
            body: body.body.slice(0, 120),
            linkPath: "/admin/chats",
          },
          occurredAt: createdAt.toISOString(),
        }),
      ]).catch(() => undefined);

      return reply.status(201).send({ message: messagePayload });
    }
  );

  // FR-26: Customer Notification Bell
  app.get("/api/store/notifications", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<{
      id: string;
      event_type: string;
      title: string;
      body: string;
      link_path: string | null;
      read_at: Date | null;
      created_at: Date;
    }>(
      `SELECT id, event_type, title, body, link_path, read_at, created_at
       FROM commerce.notifications
       WHERE recipient_type = 'customer' AND recipient_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [user.id]
    );

    const unreadCount = res.rows.filter((n) => !n.read_at).length;
    return {
      unreadCount,
      notifications: res.rows.map((n) => ({
        id: n.id,
        eventType: n.event_type,
        title: n.title,
        body: n.body,
        linkPath: n.link_path,
        isRead: Boolean(n.read_at),
        createdAt: new Date(n.created_at).toISOString(),
        createdAtWib: formatDateWib(n.created_at, true),
      })),
    };
  });

  app.patch("/api/store/notifications/read", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const body = parseOrThrow(MarkNotificationReadSchema, req.body);
    if (body.mode === "single") {
      await deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND recipient_type = 'customer' AND recipient_id = $2`,
        [body.notificationId, user.id]
      );
    } else {
      await deps.pool.query(
        `UPDATE commerce.notifications
         SET read_at = NOW()
         WHERE recipient_type = 'customer' AND recipient_id = $1 AND read_at IS NULL`,
        [user.id]
      );
    }
    return { updated: true };
  });

  // Strict customer-only SSE stream (never subscribes to staff channels)
  app.get("/api/store/events/stream", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    await streamSse({
      req,
      reply,
      broker: deps.realtimeBroker,
      allowedOrigins: deps.allowedOrigins,
      channels: [
        RealtimeChannels.customerNotifications(user.id),
        RealtimeChannels.customerChat(user.id),
      ],
    });
  });
}
