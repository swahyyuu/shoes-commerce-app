import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  AppError,
  escapeLike,
  generateNonSequentialId,
  parseOrThrow,
  readPrivateWebp,
  summarizeIp,
  type IStorageAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import type { StaffAuthRealm } from "../auth-realm.js";

const TicketStatusSchema = z.enum(["open", "in_progress", "resolved", "closed"]);
const TicketListQuerySchema = z.object({
  status: z.enum(["all", "open", "in_progress", "resolved", "closed"]).default("all"),
  q: z.string().trim().max(80).optional(),
});
const StaffReplySchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
const StatusPatchSchema = z.object({
  status: TicketStatusSchema,
});
const TicketCodeParamSchema = z.object({
  ticketCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TKT-[A-Z0-9]{6}$/, "Invalid ticket code"),
});

const ALLOWED_TICKET_TRANSITIONS: Record<z.infer<typeof TicketStatusSchema>, Array<z.infer<typeof TicketStatusSchema>>> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["closed"],
  closed: [],
};

interface OpsAttachmentRow {
  id: string;
  ticket_id: string;
  original_name_sanitized: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  created_at: Date;
}

function serializeOpsAttachment(ticketCode: string, a: OpsAttachmentRow) {
  return {
    id: a.id,
    originalName: a.original_name_sanitized,
    mimeType: a.mime_type,
    sizeBytes: a.size_bytes,
    width: a.width,
    height: a.height,
    url: `/api/ops/tickets/${encodeURIComponent(ticketCode)}/attachments/${encodeURIComponent(a.id)}`,
    createdAt: a.created_at.toISOString(),
  };
}

export async function registerOpsTicketRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    realm: StaffAuthRealm;
    storage: IStorageAdapter;
  }
): Promise<void> {
  // List/filter all customer tickets (ordinary_admin, admin_manager, developer read-only audit)
  app.get("/api/ops/tickets", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(TicketListQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status !== "all") {
      params.push(query.status);
      where.push(`st.status = $${params.length}`);
    }
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(st.ticket_code ILIKE $${params.length} ESCAPE '\\' OR st.subject ILIKE $${params.length} ESCAPE '\\' OR COALESCE(st.order_lookup_code, '') ILIKE $${params.length} ESCAPE '\\' OR u.full_name ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const res = await deps.pool.query<{
      id: string;
      ticket_code: string;
      category: string;
      order_id: string | null;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
      updated_at: Date;
      resolved_at: Date | null;
      customer_name: string;
      customer_email_masked: string;
      attachment_count: number;
      message_count: number;
    }>(
      `SELECT
         st.id, st.ticket_code, st.category, st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at, st.resolved_at,
         u.full_name AS customer_name, u.email_masked AS customer_email_masked,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_attachments a WHERE a.ticket_id = st.id) AS attachment_count,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_messages m WHERE m.ticket_id = st.id) AS message_count
       FROM commerce.support_tickets st
       JOIN auth_customer.users u ON u.id = st.user_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY st.created_at DESC
       LIMIT 100`,
      params
    );

    return {
      tickets: res.rows.map((r) => ({
        id: r.id,
        ticketCode: r.ticket_code,
        category: r.category,
        orderId: r.order_id,
        orderLookupCode: r.order_lookup_code,
        subject: r.subject,
        message: r.message,
        status: r.status,
        customerName: r.customer_name,
        customerEmailMasked: r.customer_email_masked,
        attachmentCount: r.attachment_count,
        messageCount: r.message_count,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
        resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
      })),
    };
  });

  app.get<{ Params: { ticketCode: string } }>("/api/ops/tickets/:ticketCode", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const paramParsed = TicketCodeParamSchema.safeParse(req.params);
    if (!paramParsed.success) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }

    const tRes = await deps.pool.query<{
      id: string;
      ticket_code: string;
      user_id: string;
      category: string;
      order_id: string | null;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
      updated_at: Date;
      resolved_at: Date | null;
      customer_name: string;
      customer_email_masked: string;
      customer_phone_masked: string;
      order_status: string | null;
      order_total_idr: string | null;
      order_delivered_at: Date | null;
      order_courier_name: string | null;
      order_awb: string | null;
      primary_product_name: string | null;
    }>(
      `SELECT
         st.id, st.ticket_code, st.user_id, st.category, st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at, st.resolved_at,
         u.full_name AS customer_name, u.email_masked AS customer_email_masked, u.phone_masked AS customer_phone_masked,
         o.status AS order_status, o.total_payment_idr AS order_total_idr,
         o.delivered_at AS order_delivered_at, o.courier_name_snapshot AS order_courier_name,
         o.awb_tracking_number AS order_awb,
         (SELECT oi.product_name_snapshot FROM commerce.order_items oi WHERE oi.order_id = o.id ORDER BY oi.id ASC LIMIT 1) AS primary_product_name
       FROM commerce.support_tickets st
       JOIN auth_customer.users u ON u.id = st.user_id
       LEFT JOIN commerce.orders o ON o.id = st.order_id
       WHERE st.ticket_code = $1
       LIMIT 1`,
      [paramParsed.data.ticketCode]
    );
    const row = tRes.rows[0];
    if (!row) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }

    const [msgRes, attRes] = await Promise.all([
      deps.pool.query<{
        id: string;
        sender_role: "customer" | "staff";
        sender_display_name: string;
        body: string;
        created_at: Date;
      }>(
        `SELECT id, sender_role, sender_display_name, body, created_at
         FROM commerce.support_ticket_messages
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [row.id]
      ),
      deps.pool.query<OpsAttachmentRow>(
        `SELECT id, ticket_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at
         FROM commerce.support_ticket_attachments
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [row.id]
      ),
    ]);

    return {
      ticket: {
        id: row.id,
        ticketCode: row.ticket_code,
        category: row.category,
        subject: row.subject,
        message: row.message,
        status: row.status,
        customer: {
          fullName: row.customer_name,
          emailMasked: row.customer_email_masked,
          phoneMasked: row.customer_phone_masked,
        },
        linkedOrder: row.order_lookup_code
          ? {
              id: row.order_id,
              lookupCode: row.order_lookup_code,
              status: row.order_status,
              totalPaymentIdr: row.order_total_idr ? Number(row.order_total_idr) : null,
              deliveredAt: row.order_delivered_at ? row.order_delivered_at.toISOString() : null,
              courierName: row.order_courier_name,
              awb: row.order_awb,
              primaryProductName: row.primary_product_name,
            }
          : null,
        messages: msgRes.rows.map((m) => ({
          id: m.id,
          senderRole: m.sender_role,
          senderDisplayName: m.sender_display_name,
          body: m.body,
          createdAt: m.created_at.toISOString(),
        })),
        attachments: attRes.rows.map((a) => serializeOpsAttachment(row.ticket_code, a)),
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
      },
    };
  });

  // Authenticated Ops streaming of private WebP evidence (UPLOAD-140-04)
  app.get<{ Params: { ticketCode: string; attachmentId: string } }>(
    "/api/ops/tickets/:ticketCode/attachments/:attachmentId",
    async (req, reply) => {
      await deps.realm.requireStaffSession(req, reply);
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success || !req.params.attachmentId) {
        throw new AppError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found");
      }

      const res = await deps.pool.query<{ storage_key: string; original_name_sanitized: string }>(
        `SELECT a.storage_key, a.original_name_sanitized
         FROM commerce.support_ticket_attachments a
         JOIN commerce.support_tickets t ON t.id = a.ticket_id
         WHERE t.ticket_code = $1 AND a.id = $2
         LIMIT 1`,
        [paramParsed.data.ticketCode, req.params.attachmentId]
      );
      const att = res.rows[0];
      if (!att) {
        throw new AppError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found");
      }

      const bytes = await readPrivateWebp(deps.storage, att.storage_key);
      return reply
        .header("Content-Type", "image/webp")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=300")
        .header("Content-Disposition", `inline; filename="${att.original_name_sanitized.replace(/"/g, "")}"`)
        .send(bytes);
    }
  );

  // Staff reply (Developer is read-only audit view -> 403)
  app.post<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/messages",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const body = parseOrThrow(StaffReplySchema, req.body);

      const tRes = await deps.pool.query<{
        id: string;
        ticket_code: string;
        user_id: string;
        status: string;
      }>(
        `SELECT id, ticket_code, user_id, status
         FROM commerce.support_tickets
         WHERE ticket_code = $1
         LIMIT 1`,
        [paramParsed.data.ticketCode]
      );
      const ticket = tRes.rows[0];
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (ticket.status === "closed") {
        throw new AppError(409, "TICKET_CLOSED", "Cannot reply to a closed ticket");
      }

      const msgId = `tkm_${generateNonSequentialId(16)}`;
      const notifId = `ntf_${generateNonSequentialId(16)}`;
      const nextStatus = ticket.status === "open" ? "in_progress" : ticket.status;

      const mIns = await deps.pool.query<{ created_at: Date }>(
        `INSERT INTO commerce.support_ticket_messages (
           id, ticket_id, sender_role, sender_id, sender_display_name, body
         ) VALUES ($1,$2,'staff',$3,$4,$5)
         RETURNING created_at`,
        [msgId, ticket.id, staff.id, staff.full_name, body.body]
      );
      await deps.pool.query(
        `UPDATE commerce.support_tickets
         SET status = $2, updated_at = NOW()
         WHERE id = $1`,
        [ticket.id, nextStatus]
      );
      await deps.pool.query(
        `INSERT INTO commerce.notifications (
           id, recipient_type, recipient_id, event_type, title, body, link_path
         ) VALUES ($1,'customer',$2,'SUPPORT_TICKET_REPLY',$3,$4,$5)`,
        [
          notifId,
          ticket.user_id,
          `Update on ticket ${ticket.ticket_code}`,
          body.body.slice(0, 120),
          `/help?ticket=${encodeURIComponent(ticket.ticket_code)}`,
        ]
      );

      return reply.status(201).send({
        status: nextStatus,
        message: {
          id: msgId,
          senderRole: "staff",
          senderDisplayName: staff.full_name,
          body: body.body,
          createdAt: mIns.rows[0]!.created_at.toISOString(),
        },
      });
    }
  );

  // Strict forward status transitions (open -> in_progress -> resolved -> closed), Developer -> 403
  app.patch<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/status",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const { status: nextStatus } = parseOrThrow(StatusPatchSchema, req.body);

      const tRes = await deps.pool.query<{
        id: string;
        ticket_code: string;
        status: z.infer<typeof TicketStatusSchema>;
      }>(
        `SELECT id, ticket_code, status
         FROM commerce.support_tickets
         WHERE ticket_code = $1
         LIMIT 1`,
        [paramParsed.data.ticketCode]
      );
      const ticket = tRes.rows[0];
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (ticket.status === nextStatus) {
        return { ticketCode: ticket.ticket_code, status: ticket.status };
      }
      if (!ALLOWED_TICKET_TRANSITIONS[ticket.status].includes(nextStatus)) {
        throw new AppError(
          409,
          "INVALID_STATUS_TRANSITION",
          `Cannot transition ticket from ${ticket.status} to ${nextStatus}`
        );
      }

      const upd = await deps.pool.query<{ updated_at: Date; resolved_at: Date | null }>(
        `UPDATE commerce.support_tickets
         SET status = $2,
             resolved_at = CASE WHEN $2 IN ('resolved', 'closed') THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING updated_at, resolved_at`,
        [ticket.id, nextStatus]
      );

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "SUPPORT_TICKET_STATUS_UPDATED",
        targetType: "support_ticket",
        targetId: ticket.ticket_code,
        beforeJson: { status: ticket.status },
        afterJson: { status: nextStatus },
        ipSummary: summarizeIp(req.ip),
        reason: `Staff updated support ticket status`,
      });

      return {
        ticketCode: ticket.ticket_code,
        status: nextStatus,
        updatedAt: upd.rows[0]!.updated_at.toISOString(),
        resolvedAt: upd.rows[0]!.resolved_at ? upd.rows[0]!.resolved_at.toISOString() : null,
      };
    }
  );
}
