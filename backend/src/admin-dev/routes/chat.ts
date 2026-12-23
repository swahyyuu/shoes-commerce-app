import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  AppError,
  escapeLike,
  generateNonSequentialId,
  parseOrThrow,
  RealtimeChannels,
  streamSse,
  type IRealtimeBrokerAdapter,
} from "../../common/index.js";
import type { StaffAuthRealm } from "../auth-realm.js";

export interface OpsChatRoutesDeps {
  pool: Pool;
  realm: StaffAuthRealm;
  realtimeBroker: IRealtimeBrokerAdapter;
  allowedOrigins: string[];
}

const ChatListQuerySchema = z.object({
  status: z.enum(["open", "waiting_customer", "resolved", "closed"]).optional(),
  topic: z.enum(["product_inquiry", "order_support", "general_help"]).optional(),
  q: z.string().trim().max(80).optional(),
});

const StaffReplySchema = z.object({
  body: z.string().trim().min(1).max(1500),
});

const PatchThreadSchema = z.object({
  status: z.enum(["open", "waiting_customer", "resolved", "closed"]).optional(),
  assignToSelf: z.boolean().optional(),
});

export async function registerOpsChatRoutes(
  app: FastifyInstance,
  deps: OpsChatRoutesDeps
): Promise<void> {
  // FR-15: Staff chat inbox (Developer has read-only audit view)
  app.get("/api/ops/chats", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(ChatListQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status) {
      params.push(query.status);
      where.push(`ct.status = $${params.length}`);
    }
    if (query.topic) {
      params.push(query.topic);
      where.push(`ct.topic = $${params.length}`);
    }
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(u.full_name ILIKE $${params.length} ESCAPE '\\' OR COALESCE(ct.order_lookup_code, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const res = await deps.pool.query<{
      id: string;
      user_id: string;
      customer_name: string;
      topic: string;
      product_id: string | null;
      order_lookup_code: string | null;
      assigned_staff_id: string | null;
      status: string;
      last_message_at: Date;
      created_at: Date;
      last_body: string | null;
      last_sender_name: string | null;
      last_sender_type: string | null;
    }>(
      `SELECT
         ct.id, ct.user_id, u.full_name AS customer_name, ct.topic,
         ct.product_id, ct.order_lookup_code, ct.assigned_staff_id, ct.status,
         ct.last_message_at, ct.created_at,
         lm.body AS last_body,
         lm.sender_display_name AS last_sender_name,
         lm.sender_type AS last_sender_type
       FROM commerce.chat_threads ct
       JOIN auth_customer.users u ON u.id = ct.user_id
       LEFT JOIN LATERAL (
         SELECT body, sender_display_name, sender_type
         FROM commerce.chat_messages
         WHERE thread_id = ct.id
         ORDER BY created_at DESC
         LIMIT 1
       ) lm ON TRUE
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ct.last_message_at DESC
       LIMIT 50`,
      params
    );

    return {
      threads: res.rows.map((r) => ({
        id: r.id,
        customerId: r.user_id,
        customerName: r.customer_name,
        topic: r.topic,
        productId: r.product_id,
        orderLookupCode: r.order_lookup_code,
        assignedStaffId: r.assigned_staff_id,
        status: r.status,
        lastMessage: r.last_body,
        lastSenderName: r.last_sender_name,
        lastSenderType: r.last_sender_type,
        lastMessageAt: new Date(r.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(r.last_message_at, true),
      })),
    };
  });

  app.get<{ Params: { threadId: string } }>("/api/ops/chats/:threadId", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const threadRes = await deps.pool.query<{
      id: string;
      user_id: string;
      customer_name: string;
      topic: string;
      product_id: string | null;
      order_lookup_code: string | null;
      assigned_staff_id: string | null;
      status: string;
      last_message_at: Date;
    }>(
      `SELECT ct.id, ct.user_id, u.full_name AS customer_name, ct.topic,
              ct.product_id, ct.order_lookup_code, ct.assigned_staff_id,
              ct.status, ct.last_message_at
       FROM commerce.chat_threads ct
       JOIN auth_customer.users u ON u.id = ct.user_id
       WHERE ct.id = $1
       LIMIT 1`,
      [req.params.threadId]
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

    return {
      thread: {
        id: thread.id,
        customerId: thread.user_id,
        customerName: thread.customer_name,
        topic: thread.topic,
        productId: thread.product_id,
        orderLookupCode: thread.order_lookup_code,
        assignedStaffId: thread.assigned_staff_id,
        status: thread.status,
        lastMessageAt: new Date(thread.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(thread.last_message_at, true),
      },
      messages: msgRes.rows.map((m) => ({
        id: m.id,
        senderType: m.sender_type,
        senderDisplayName: m.sender_display_name,
        senderRoleLabel: m.sender_role_label,
        body: m.body,
        createdAt: new Date(m.created_at).toISOString(),
        createdAtWib: formatDateWib(m.created_at, true),
      })),
    };
  });

  // FR-15: Named-admin reply (Developer is read-only audit view -> 403)
  app.post<{ Params: { threadId: string } }>(
    "/api/ops/chats/:threadId/messages",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const body = parseOrThrow(StaffReplySchema, req.body);

      const threadRes = await deps.pool.query<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM commerce.chat_threads WHERE id = $1 LIMIT 1",
        [req.params.threadId]
      );
      const thread = threadRes.rows[0];
      if (!thread) {
        throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
      }

      const roleLabel = staff.role === "admin_manager" ? "Manager" : "Staff";
      const msgId = `chm_${generateNonSequentialId(16)}`;
      const notifId = `ntf_${generateNonSequentialId(16)}`;

      const client = await deps.pool.connect();
      let createdAt: Date;
      try {
        await client.query("BEGIN");
        const threadCheck = await client.query<{
          id: string;
          user_id: string;
          status: string;
          is_expired: boolean;
        }>(
          `SELECT id, user_id, status,
                  COALESCE(last_activity_at, last_message_at, created_at) <= NOW() - INTERVAL '30 days' AS is_expired
           FROM commerce.chat_threads
           WHERE id = $1
           FOR UPDATE`,
          [thread.id]
        );
        const locked = threadCheck.rows[0];
        if (!locked) {
          throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
        }
        if (locked.status === "closed" || locked.is_expired) {
          if (locked.status !== "closed") {
            await client.query(
              `UPDATE commerce.chat_threads
               SET status = 'closed',
                   closed_reason = 'inactivity_30d',
                   closed_at = COALESCE(closed_at, NOW())
               WHERE id = $1`,
              [locked.id]
            );
            await client.query("COMMIT");
          } else {
            await client.query("ROLLBACK");
          }
          throw new AppError(
            410,
            "CHAT_CLOSED_INACTIVITY",
            "This product chat was permanently closed after 30 days of inactivity."
          );
        }

        const mIns = await client.query<{ created_at: Date }>(
          `INSERT INTO commerce.chat_messages (
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
           ) VALUES ($1,$2,'staff',$3,$4,$5,$6)
           RETURNING created_at`,
          [msgId, thread.id, staff.id, staff.full_name, roleLabel, body.body]
        );
        createdAt = mIns.rows[0]!.created_at;

        await client.query(
          `UPDATE commerce.chat_threads
           SET assigned_staff_id = $2, status = 'waiting_customer', last_message_at = NOW(), last_activity_at = NOW()
           WHERE id = $1`,
          [thread.id, staff.id]
        );

        await client.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'customer',$2,'CHAT_REPLY',$3,$4,'/chat')`,
          [
            notifId,
            thread.user_id,
            `Reply from ${staff.full_name} (${roleLabel})`,
            body.body.slice(0, 120),
          ]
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

      // Public customer-safe message payload: zero staff email, internal ID, or role key.
      const customerSafeMessage = {
        id: msgId,
        threadId: thread.id,
        senderType: "staff",
        senderDisplayName: staff.full_name,
        senderRoleLabel: roleLabel,
        body: body.body,
        createdAt: createdAt.toISOString(),
        createdAtWib: formatDateWib(createdAt, true),
      };

      await Promise.all([
        deps.realtimeBroker.publish(RealtimeChannels.customerChat(thread.user_id), {
          type: "chat_message",
          payload: { threadId: thread.id, message: customerSafeMessage },
          occurredAt: createdAt.toISOString(),
        }),
        deps.realtimeBroker.publish(RealtimeChannels.customerNotifications(thread.user_id), {
          type: "notification",
          payload: {
            id: notifId,
            eventType: "CHAT_REPLY",
            title: `Reply from ${staff.full_name} (${roleLabel})`,
            body: body.body.slice(0, 120),
            linkPath: "/chat",
          },
          occurredAt: createdAt.toISOString(),
        }),
        deps.realtimeBroker.publish(RealtimeChannels.staffChatInbox(), {
          type: "chat_message",
          payload: { threadId: thread.id, message: customerSafeMessage },
          occurredAt: createdAt.toISOString(),
        }),
      ]).catch(() => undefined);

      return reply.status(201).send({ message: customerSafeMessage });
    }
  );

  app.patch<{ Params: { threadId: string } }>("/api/ops/chats/:threadId", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    const body = parseOrThrow(PatchThreadSchema, req.body);
    const res = await deps.pool.query(
      `UPDATE commerce.chat_threads
       SET status = COALESCE($2, status),
           assigned_staff_id = CASE WHEN $3::boolean THEN $4 ELSE assigned_staff_id END
       WHERE id = $1
       RETURNING id, status, assigned_staff_id`,
      [req.params.threadId, body.status ?? null, Boolean(body.assignToSelf), staff.id]
    );
    if (!res.rows[0]) {
      throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
    }
    return { thread: res.rows[0] };
  });

  // Strict staff-only SSE stream (role-scoped notifications + inbox + manager/dev presence)
  app.get("/api/ops/events/stream", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const channels = [
      RealtimeChannels.staffNotifications(staff.id),
      RealtimeChannels.staffRoleNotifications(staff.role),
      RealtimeChannels.staffChatInbox(),
    ];
    if (staff.role !== "developer") {
      channels.push(RealtimeChannels.staffRoleNotifications("ops_staff"));
    } else {
      channels.push(RealtimeChannels.staffPresence());
    }
    if (staff.role === "admin_manager") {
      channels.push(RealtimeChannels.staffPresence());
    }

    await streamSse({
      req,
      reply,
      broker: deps.realtimeBroker,
      allowedOrigins: deps.allowedOrigins,
      channels,
    });
  });
}
