import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Redis } from "ioredis";
import { z } from "zod";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  MarkNotificationReadSchema,
  NonSequentialIdSchema,
} from "@aus/shared/contracts/common";
import {
  ACTIVE_RESPONDERS_REDIS_KEY,
  AppError,
  buildProductPath,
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

/** Strictly returns only displayName + public roleLabel (never emails, IDs, or internal role keys). */
async function readActiveResponders(
  redis: Redis
): Promise<Array<{ displayName: string; roleLabel: "Staff" | "Manager" }>> {
  try {
    const raw = await redis.hgetall(ACTIVE_RESPONDERS_REDIS_KEY);
    const out: Array<{ displayName: string; roleLabel: "Staff" | "Manager" }> = [];
    for (const val of Object.values(raw)) {
      const parsed = JSON.parse(val) as { displayName?: string; roleLabel?: string };
      if (parsed.displayName) {
        out.push({
          displayName: parsed.displayName,
          roleLabel: parsed.roleLabel === "Manager" ? "Manager" : "Staff",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function registerCustomerChatAndNotificationRoutes(
  app: FastifyInstance,
  deps: CustomerChatNotificationsDeps
): Promise<void> {
  // FR-15: Customer's own chat threads (enriched with linked product metadata)
  app.get("/api/store/chats", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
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
      created_at: Date;
    }>(
      `SELECT ct.id, ct.topic, ct.product_id, ct.order_lookup_code, ct.status,
              ct.last_message_at, ct.created_at,
              p.name AS product_name, p.brand_origin, p.seo_slug,
              p.public_id_a, p.public_id_b, p.images_json
       FROM commerce.chat_threads ct
       LEFT JOIN commerce.products p ON p.id = ct.product_id
       WHERE ct.user_id = $1
       ORDER BY ct.last_message_at DESC
       LIMIT 30`,
      [user.id]
    );
    const activeResponders = await readActiveResponders(deps.redis);
    return {
      activeResponders,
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
        lastMessageAt: new Date(t.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(t.last_message_at, true),
        createdAt: new Date(t.created_at).toISOString(),
      })),
    };
  });

  app.get<{ Params: { threadId: string } }>("/api/store/chats/:threadId", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const threadRes = await deps.pool.query<{
      id: string;
      topic: string;
      product_id: string | null;
      order_lookup_code: string | null;
      status: string;
      last_message_at: Date;
      created_at: Date;
    }>(
      `SELECT id, topic, product_id, order_lookup_code, status, last_message_at, created_at
       FROM commerce.chat_threads
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [req.params.threadId, user.id]
    );
    const thread = threadRes.rows[0];
    if (!thread) {
      throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
    }

    const msgRes = await deps.pool.query<{
      id: string;
      sender_type: "customer" | "staff";
      sender_display_name: string;
      sender_role_label: string | null;
      body: string;
      created_at: Date;
    }>(
      `SELECT id, sender_type, sender_display_name, sender_role_label, body, created_at
       FROM commerce.chat_messages
       WHERE thread_id = $1
       ORDER BY created_at ASC`,
      [thread.id]
    );
    const activeResponders = await readActiveResponders(deps.redis);

    return {
      activeResponders,
      thread: {
        id: thread.id,
        topic: thread.topic,
        productId: thread.product_id,
        orderLookupCode: thread.order_lookup_code,
        status: thread.status,
        lastMessageAt: new Date(thread.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(thread.last_message_at, true),
        createdAt: new Date(thread.created_at).toISOString(),
      },
      messages: msgRes.rows.map((m) => ({
        id: m.id,
        senderType: m.sender_type,
        senderDisplayName: m.sender_display_name,
        senderRoleLabel:
          m.sender_type === "staff"
            ? m.sender_role_label === "Manager"
              ? "Manager"
              : "Staff"
            : null,
        body: m.body,
        createdAt: new Date(m.created_at).toISOString(),
        createdAtWib: formatDateWib(m.created_at, true),
      })),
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

    const productCheck = await deps.pool.query<{ id: string; name: string }>(
      "SELECT id, name FROM commerce.products WHERE id = $1 AND archived_at IS NULL LIMIT 1",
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
    try {
      await client.query("BEGIN");
      const tIns = await client.query<{ created_at: Date }>(
        `INSERT INTO commerce.chat_threads (
           id, user_id, topic, product_id, order_lookup_code, status, last_message_at
         ) VALUES ($1,$2,'product_inquiry',$3,$4,'open',NOW())
         RETURNING created_at`,
        [threadId, user.id, linkedProduct.id, body.orderLookupCode ?? null]
      );
      createdAt = tIns.rows[0]!.created_at;

      await client.query(
        `INSERT INTO commerce.chat_messages (
           id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
         ) VALUES ($1,$2,'customer',$3,$4,NULL,$5)`,
        [msgId, threadId, user.id, user.full_name, body.body]
      );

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
      body: body.body,
      createdAt: createdAt.toISOString(),
      createdAtWib: formatDateWib(createdAt, true),
    };

    await Promise.all([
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
    ]).catch(() => undefined);

    return reply.status(201).send({
      thread: {
        id: threadId,
        topic: "product_inquiry",
        productId: linkedProduct.id,
        productName: linkedProduct.name,
        orderLookupCode: body.orderLookupCode ?? null,
        status: "open",
        lastMessageAt: createdAt.toISOString(),
        lastMessageAtWib: formatDateWib(createdAt, true),
      },
      message: messagePayload,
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

      const threadRes = await deps.pool.query<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM commerce.chat_threads WHERE id = $1 AND user_id = $2 LIMIT 1",
        [req.params.threadId, user.id]
      );
      if (!threadRes.rows[0]) {
        throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
      }

      const msgId = `chm_${generateNonSequentialId(16)}`;
      const notifId = `ntf_${generateNonSequentialId(16)}`;
      const client = await deps.pool.connect();
      let createdAt: Date;
      try {
        await client.query("BEGIN");
        const mIns = await client.query<{ created_at: Date }>(
          `INSERT INTO commerce.chat_messages (
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
           ) VALUES ($1,$2,'customer',$3,$4,NULL,$5)
           RETURNING created_at`,
          [msgId, req.params.threadId, user.id, user.full_name, body.body]
        );
        createdAt = mIns.rows[0]!.created_at;
        await client.query(
          "UPDATE commerce.chat_threads SET status = 'open', last_message_at = NOW() WHERE id = $1",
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
        await client.query("ROLLBACK");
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
