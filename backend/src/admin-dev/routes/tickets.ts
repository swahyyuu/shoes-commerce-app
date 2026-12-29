import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  AppError,
  decryptPii,
  escapeLike,
  generateLookupCode,
  generateNonSequentialId,
  multiQueryEnumSchema,
  parseOrThrow,
  readPrivateWebp,
  summarizeIp,
  type AppEnv,
  type IStorageAdapter,
} from "../../common/index.js";
import {
  isTicketCategoryEscalatable,
  TicketPrioritySchema,
  TicketSortSchema,
  TicketStatusSchema,
  type TicketStatus,
} from "@aus/shared/contracts/common";

const TicketCategoryFilterSchema = z.enum([
  "product_defect",
  "product_problem",
  "size_exchange",
  "order_problem",
  "shipping_delivery",
  "account",
]);

const OpsTicketMultiQuerySchema = z.object({
  status: multiQueryEnumSchema(TicketStatusSchema),
  priority: multiQueryEnumSchema(TicketPrioritySchema),
  category: multiQueryEnumSchema(TicketCategoryFilterSchema),
  assigneeStaffId: multiQueryEnumSchema(z.string().trim().min(1).max(64)),
  assigneeQuery: z.string().trim().max(80).optional(),
  sort: TicketSortSchema.default("newest"),
  q: z.string().trim().max(80).optional(),
});
import { formatDateWib } from "@aus/shared/utils/format";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import { buildCsv } from "../csv.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";
import type { StaffAuthRealm } from "../auth-realm.js";

const StaffReplySchema = z.object({
  body: z.string().trim().min(1).max(2000),
  isInternal: z.boolean().default(false),
});
const EscalateReturnSchema = z.object({
  requestType: z.enum(["refund", "size_exchange"]),
  orderItemId: z.string().trim().min(4).max(64).optional(),
  requestedVariantId: z.string().trim().min(4).max(64).optional(),
  reason: z.string().trim().max(500).optional(),
  claimedAttachmentIds: z.array(z.string().trim().min(4).max(64)).max(20).optional(),
});
const OwnerPrioritySchema = z.object({
  priority: TicketPrioritySchema,
});
const StatusPatchSchema = z.object({
  status: TicketStatusSchema,
});
const TicketUpdateSchema = z.object({
  priority: TicketPrioritySchema.optional(),
  assigneeStaffId: z.string().trim().min(1).max(64).nullable().optional(),
});
const TicketSettingsSchema = z.object({
  defaultPriority: TicketPrioritySchema,
  slaFirstResponseMinutes: z.number().int().min(5).max(1440),
  slaResolutionHours: z.number().int().min(1).max(720),
  allowCustomerAttachments: z.boolean(),
});
const CreateOpsTicketSchema = z.object({
  customerId: z.string().trim().min(1).max(64),
  category: z.string().trim().min(2).max(64),
  priority: TicketPrioritySchema.default("normal"),
  assigneeStaffId: z.string().trim().min(1).max(64).nullable().optional(),
  orderLookupCode: z.string().trim().max(40).nullable().optional(),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(5).max(3000),
});
const DEFAULT_TICKET_SETTINGS: z.infer<typeof TicketSettingsSchema> = {
  defaultPriority: "normal",
  slaFirstResponseMinutes: 30,
  slaResolutionHours: 24,
  allowCustomerAttachments: true,
};
const TicketCodeParamSchema = z.object({
  ticketCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TKT-[A-Z0-9]{6}$/, "Invalid ticket code"),
});

const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["closed"],
  closed: [],
};

interface TicketStatusHistoryItem {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorDisplayName: string;
  actorRole: string;
  note: string | null;
  createdAt: string;
}

function formatTicketActorRole(role: string): string {
  switch (role) {
    case "ordinary_admin":
      return "Basic Admin";
    case "admin_manager":
      return "Admin Manager";
    case "developer":
      return "Developer";
    case "customer":
      return "Customer";
    default:
      return role;
  }
}

async function appendTicketStatusHistory(
  executor: Pool | PoolClient,
  entry: {
    ticketId: string;
    fromStatus: string | null;
    toStatus: string;
    actorStaffId: string | null;
    actorDisplayName: string;
    actorRole: string;
    note?: string | null;
    createdAtOffsetMs?: number;
  }
): Promise<TicketStatusHistoryItem> {
  const id = `sth_${generateNonSequentialId(16)}`;
  const roleLabel = formatTicketActorRole(entry.actorRole);
  const offsetMs = entry.createdAtOffsetMs ?? 0;
  const res = await executor.query<{ created_at: Date }>(
    `INSERT INTO commerce.support_ticket_status_history (
       id, ticket_id, from_status, to_status, actor_staff_id, actor_display_name, actor_role, note, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, NOW() + ($9::double precision * INTERVAL '1 millisecond'))
     RETURNING created_at`,
    [
      id,
      entry.ticketId,
      entry.fromStatus,
      entry.toStatus,
      entry.actorStaffId,
      entry.actorDisplayName,
      roleLabel,
      entry.note ?? null,
      offsetMs,
    ]
  );
  return {
    id,
    fromStatus: entry.fromStatus,
    toStatus: entry.toStatus,
    actorDisplayName: entry.actorDisplayName,
    actorRole: roleLabel,
    note: entry.note ?? null,
    createdAt: res.rows[0]!.created_at.toISOString(),
  };
}

interface OpsAttachmentRow {
  id: string;
  ticket_id: string;
  message_id?: string | null;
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
    env: AppEnv;
    pool: Pool;
    realm: StaffAuthRealm;
    storage: IStorageAdapter;
  }
): Promise<void> {
  // List/filter all customer tickets (ordinary_admin, admin_manager, developer read-only audit)
  app.get("/api/ops/tickets", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(OpsTicketMultiQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status && query.status.length > 0) {
      params.push(query.status);
      where.push(`st.status = ANY($${params.length}::text[])`);
    }
    if (query.priority && query.priority.length > 0) {
      params.push(query.priority);
      where.push(`st.priority = ANY($${params.length}::text[])`);
    }
    if (query.category && query.category.length > 0) {
      params.push(query.category);
      where.push(`st.category = ANY($${params.length}::text[])`);
    }
    if (query.assigneeStaffId && query.assigneeStaffId.length > 0) {
      const wantsUnassigned = query.assigneeStaffId.includes("unassigned");
      const staffIds = query.assigneeStaffId.filter((id) => id !== "unassigned");
      const assigneeConds: string[] = [];
      if (wantsUnassigned) assigneeConds.push("st.assignee_staff_id IS NULL");
      if (staffIds.length > 0) {
        params.push(staffIds);
        assigneeConds.push(`st.assignee_staff_id = ANY($${params.length}::text[])`);
      }
      if (assigneeConds.length > 0) {
        where.push(`(${assigneeConds.join(" OR ")})`);
      }
    }
    if (query.assigneeQuery) {
      params.push(`%${escapeLike(query.assigneeQuery)}%`);
      where.push(
        `(COALESCE(sa.full_name, '') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(st.assignee_staff_id, '') ILIKE $${params.length} ESCAPE '\\')`
      );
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
      priority: string;
      priority_locked: boolean;
      reopened_from_return_id: string | null;
      reopened_from_return_code: string | null;
      assignee_staff_id: string | null;
      assignee_name: string | null;
      order_id: string | null;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
      updated_at: Date;
      in_progress_at: Date | null;
      resolved_at: Date | null;
      closed_at: Date | null;
      rating_score: number | null;
      rated_at: Date | null;
      linked_return_id: string | null;
      linked_return_code: string | null;
      linked_return_status: string | null;
      linked_return_listed: boolean | null;
      customer_name: string;
      customer_email_masked: string;
      attachment_count: number;
      message_count: number;
      first_staff_reply_at: Date | null;
    }>(
      `SELECT
         st.id, st.ticket_code, st.category, st.priority,
         COALESCE(st.priority_locked, FALSE) AS priority_locked,
         st.reopened_from_return_id, rr.return_code AS reopened_from_return_code,
         st.assignee_staff_id, sa.full_name AS assignee_name,
         st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at,
         st.in_progress_at, st.resolved_at, st.closed_at,
         st.rating_score, st.rated_at,
         st.linked_return_id, r.return_code AS linked_return_code, r.status AS linked_return_status,
         r.listed_in_returns_queue AS linked_return_listed,
         u.full_name AS customer_name, u.email_masked AS customer_email_masked,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_attachments a WHERE a.ticket_id = st.id) AS attachment_count,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_messages m WHERE m.ticket_id = st.id) AS message_count,
         (SELECT MIN(m.created_at) FROM commerce.support_ticket_messages m WHERE m.ticket_id = st.id AND m.sender_role = 'staff' AND COALESCE(m.is_internal, FALSE) = FALSE) AS first_staff_reply_at
       FROM commerce.support_tickets st
       JOIN auth_customer.users u ON u.id = st.user_id
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = st.assignee_staff_id
       LEFT JOIN commerce.return_exchange_requests r ON r.id = st.linked_return_id
       LEFT JOIN commerce.return_exchange_requests rr ON rr.id = st.reopened_from_return_id
       ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY st.created_at ${query.sort === "oldest" ? "ASC" : "DESC"}, st.id ${query.sort === "oldest" ? "ASC" : "DESC"}
       LIMIT 100`,
      params
    );

    const responseDeltas = res.rows
      .filter((r) => r.first_staff_reply_at)
      .map((r) =>
        Math.max(
          1,
          Math.round(
            (new Date(r.first_staff_reply_at!).getTime() - new Date(r.created_at).getTime()) /
              60_000
          )
        )
      );
    const avgResponseMinutes =
      responseDeltas.length > 0
        ? Math.round(responseDeltas.reduce((a, b) => a + b, 0) / responseDeltas.length)
        : null;

    return {
      avgResponseMinutes,
      tickets: res.rows.map((r) => ({
        id: r.id,
        ticketCode: r.ticket_code,
        category: r.category,
        priority: r.priority,
        priorityLocked: Boolean(r.priority_locked),
        reopenedFromReturnId: r.reopened_from_return_id ?? null,
        reopenedFromReturnCode: r.reopened_from_return_code ?? null,
        assigneeStaffId: r.assignee_staff_id,
        assigneeName: r.assignee_name,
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
        inProgressAt: r.in_progress_at ? r.in_progress_at.toISOString() : null,
        resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
        closedAt: r.closed_at ? r.closed_at.toISOString() : null,
        ratingScore: r.rating_score ?? null,
        ratedAt: r.rated_at ? r.rated_at.toISOString() : null,
        linkedReturnId: r.linked_return_id ?? null,
        linkedReturnCode: r.linked_return_code ?? null,
        linkedReturnStatus: r.linked_return_status ?? null,
        linkedReturnListed: r.linked_return_listed ?? null,
      })),
    };
  });

  // FR-add-09: Static routes registered before /:ticketCode
  app.get("/api/ops/tickets/settings", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'ticket_settings' LIMIT 1"
    );
    const row = res.rows[0];
    const parsed = TicketSettingsSchema.safeParse(row?.value_json);
    return {
      settings: parsed.success ? parsed.data : DEFAULT_TICKET_SETTINGS,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/tickets/settings", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "TICKET-SETTINGS");
    const next = parseOrThrow(TicketSettingsSchema, req.body);

    const beforeRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'ticket_settings' LIMIT 1"
    );
    const beforeVal = (beforeRes.rows[0]?.value_json as Record<string, unknown> | undefined) ?? null;
    const updRes = await deps.pool.query<{ updated_at: Date }>(
      `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
       VALUES ('ticket_settings', $1::jsonb, $2, NOW())
       ON CONFLICT (key) DO UPDATE
         SET value_json = EXCLUDED.value_json,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING updated_at`,
      [JSON.stringify(next), staff.id]
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "TICKET_SETTINGS_UPDATED",
      targetType: "platform_settings",
      targetId: "ticket_settings",
      beforeJson: beforeVal,
      afterJson: next,
      ipSummary: summarizeIp(req.ip),
    });

    return {
      settings: next,
      updatedAt: new Date(updRes.rows[0]!.updated_at).toISOString(),
    };
  });

  app.get("/api/ops/tickets/export", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{
      ticket_code: string;
      status: string;
      priority: string;
      category: string;
      assignee_name: string | null;
      customer_name: string;
      customer_email_masked: string;
      order_lookup_code: string | null;
      subject: string;
      created_at: Date;
      resolved_at: Date | null;
    }>(
      `SELECT
         st.ticket_code, st.status, st.priority, st.category,
         sa.full_name AS assignee_name,
         u.full_name AS customer_name, u.email_masked AS customer_email_masked,
         st.order_lookup_code, st.subject, st.created_at, st.resolved_at
       FROM commerce.support_tickets st
       JOIN auth_customer.users u ON u.id = st.user_id
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = st.assignee_staff_id
       ORDER BY st.created_at DESC
       LIMIT 2000`
    );

    const csv = buildCsv(
      [
        "ticket_code",
        "status",
        "priority",
        "category",
        "assignee",
        "customer_name",
        "customer_email_masked",
        "order_lookup_code",
        "subject",
        "opened_at_wib",
        "resolved_at_wib",
      ],
      res.rows.map((r) => [
        r.ticket_code,
        r.status,
        r.priority,
        r.category,
        r.assignee_name ?? "Unassigned",
        r.customer_name,
        r.customer_email_masked,
        r.order_lookup_code ?? "",
        r.subject,
        formatDateWib(r.created_at, true),
        r.resolved_at ? formatDateWib(r.resolved_at, true) : "",
      ])
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "TICKETS_EXPORTED",
      targetType: "support_tickets_export",
      targetId: `tkt_exp_${generateNonSequentialId(16)}`,
      afterJson: { rowCount: res.rows.length },
      ipSummary: summarizeIp(req.ip),
    });

    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-support-tickets.csv"')
      .send(csv);
  });

  app.post("/api/ops/tickets", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "NEW-TICKET");
    const body = parseOrThrow(CreateOpsTicketSchema, req.body);

    const custRes = await deps.pool.query<{ id: string; full_name: string }>(
      "SELECT id, full_name FROM auth_customer.users WHERE id = $1 LIMIT 1",
      [body.customerId]
    );
    const customer = custRes.rows[0];
    if (!customer) {
      throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
    }

    let orderId: string | null = null;
    if (body.orderLookupCode) {
      const ordRes = await deps.pool.query<{ id: string }>(
        "SELECT id FROM commerce.orders WHERE lookup_code = $1 AND user_id = $2 LIMIT 1",
        [body.orderLookupCode.toUpperCase(), customer.id]
      );
      orderId = ordRes.rows[0]?.id ?? null;
    }

    let assigneeDisplayName: string | null = null;
    if (body.assigneeStaffId) {
      const sRes = await deps.pool.query<{ full_name: string }>(
        "SELECT full_name FROM auth_staff.staff_accounts WHERE id = $1 LIMIT 1",
        [body.assigneeStaffId]
      );
      assigneeDisplayName = sRes.rows[0]?.full_name ?? null;
    }

    const ticketId = `tkt_${generateNonSequentialId(16)}`;
    const ticketCode = generateLookupCode("TKT");
    const ins = await deps.pool.query<{ created_at: Date }>(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, priority, assignee_staff_id, assignee_display_name,
         order_id, order_lookup_code, subject, message, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'open')
       RETURNING created_at`,
      [
        ticketId,
        ticketCode,
        customer.id,
        body.category,
        body.priority,
        body.assigneeStaffId ?? null,
        assigneeDisplayName,
        orderId,
        body.orderLookupCode ? body.orderLookupCode.toUpperCase() : null,
        body.subject,
        body.message,
      ]
    );

    await appendTicketStatusHistory(deps.pool, {
      ticketId,
      fromStatus: null,
      toStatus: "open",
      actorStaffId: staff.id,
      actorDisplayName: staff.full_name,
      actorRole: staff.role,
      note: "Ticket created by staff",
    });

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "SUPPORT_TICKET_CREATED_BY_STAFF",
      targetType: "support_ticket",
      targetId: ticketCode,
      afterJson: { priority: body.priority, category: body.category, assigneeStaffId: body.assigneeStaffId ?? null },
      ipSummary: summarizeIp(req.ip),
    });

    return reply.status(201).send({
      ticket: {
        id: ticketId,
        ticketCode,
        category: body.category,
        priority: body.priority,
        assigneeStaffId: body.assigneeStaffId ?? null,
        subject: body.subject,
        message: body.message,
        status: "open",
        createdAt: ins.rows[0]!.created_at.toISOString(),
      },
    });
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
      priority: string;
      priority_locked: boolean;
      reopened_from_return_id: string | null;
      reopened_from_return_code: string | null;
      assignee_staff_id: string | null;
      assignee_name: string | null;
      order_id: string | null;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
      updated_at: Date;
      in_progress_at: Date | null;
      resolved_at: Date | null;
      closed_at: Date | null;
      rating_score: number | null;
      rated_at: Date | null;
      linked_return_id: string | null;
      linked_return_code: string | null;
      linked_return_status: string | null;
      linked_return_listed: boolean | null;
      customer_name: string;
      customer_email_masked: string;
      customer_phone_masked: string;
      order_token: string | null;
      order_status: string | null;
      order_total_idr: string | null;
      order_delivered_at: Date | null;
      order_courier_name: string | null;
      order_awb: string | null;
      primary_product_name: string | null;
    }>(
      `SELECT
         st.id, st.ticket_code, st.user_id, st.category, st.priority,
         COALESCE(st.priority_locked, FALSE) AS priority_locked,
         st.reopened_from_return_id, rr.return_code AS reopened_from_return_code,
         st.assignee_staff_id, sa.full_name AS assignee_name,
         st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at,
         st.in_progress_at, st.resolved_at, st.closed_at, st.rating_score, st.rated_at,
         st.linked_return_id, r.return_code AS linked_return_code, r.status AS linked_return_status,
         r.listed_in_returns_queue AS linked_return_listed,
         u.full_name AS customer_name, u.email_masked AS customer_email_masked, u.phone_masked AS customer_phone_masked,
         o.order_token AS order_token, o.status AS order_status, o.total_payment_idr AS order_total_idr,
         o.delivered_at AS order_delivered_at, o.courier_name_snapshot AS order_courier_name,
         o.awb_tracking_number AS order_awb,
         (SELECT oi.product_name_snapshot FROM commerce.order_items oi WHERE oi.order_id = o.id ORDER BY oi.id ASC LIMIT 1) AS primary_product_name
       FROM commerce.support_tickets st
       JOIN auth_customer.users u ON u.id = st.user_id
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = st.assignee_staff_id
       LEFT JOIN commerce.orders o ON o.id = st.order_id
       LEFT JOIN commerce.return_exchange_requests r ON r.id = st.linked_return_id
       LEFT JOIN commerce.return_exchange_requests rr ON rr.id = st.reopened_from_return_id
       WHERE st.ticket_code = $1
       LIMIT 1`,
      [paramParsed.data.ticketCode]
    );
    const row = tRes.rows[0];
    if (!row) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }

    const [msgRes, attRes, histRes] = await Promise.all([
      deps.pool.query<{
        id: string;
        sender_role: "customer" | "staff";
        sender_display_name: string;
        body: string;
        is_internal: boolean;
        created_at: Date;
      }>(
        `SELECT id, sender_role, sender_display_name, body, COALESCE(is_internal, FALSE) AS is_internal, created_at
         FROM commerce.support_ticket_messages
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [row.id]
      ),
      deps.pool.query<OpsAttachmentRow>(
        `SELECT id, ticket_id, message_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at
         FROM commerce.support_ticket_attachments
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [row.id]
      ),
      deps.pool.query<{
        id: string;
        from_status: string | null;
        to_status: string;
        actor_display_name: string;
        actor_role: string;
        note: string | null;
        created_at: Date;
      }>(
        `SELECT id, from_status, to_status, actor_display_name, actor_role, note, created_at
         FROM commerce.support_ticket_status_history
         WHERE ticket_id = $1
         ORDER BY created_at ASC, id ASC`,
        [row.id]
      ),
    ]);

    const statusHistory: TicketStatusHistoryItem[] = histRes.rows.map((h) => ({
      id: h.id,
      fromStatus: h.from_status,
      toStatus: h.to_status,
      actorDisplayName: h.actor_display_name,
      actorRole: formatTicketActorRole(h.actor_role),
      note: h.note,
      createdAt: h.created_at.toISOString(),
    }));
    if (!statusHistory.some((h) => h.fromStatus === null && h.toStatus === "open")) {
      statusHistory.unshift({
        id: `sth_init_${row.id}`,
        fromStatus: null,
        toStatus: "open",
        actorDisplayName: "Customer",
        actorRole: "Customer",
        note: "Support ticket submitted",
        createdAt: row.created_at.toISOString(),
      });
    }

    const attByMsg = new Map<string, ReturnType<typeof serializeOpsAttachment>[]>();
    const serializedAllAtts = attRes.rows.map((a) => {
      const s = serializeOpsAttachment(row.ticket_code, a);
      if (a.message_id) {
        const list = attByMsg.get(a.message_id) ?? [];
        list.push(s);
        attByMsg.set(a.message_id, list);
      }
      return s;
    });

    return {
      ticket: {
        id: row.id,
        ticketCode: row.ticket_code,
        category: row.category,
        priority: row.priority,
        priorityLocked: Boolean(row.priority_locked),
        reopenedFromReturnId: row.reopened_from_return_id ?? null,
        reopenedFromReturnCode: row.reopened_from_return_code ?? null,
        assigneeStaffId: row.assignee_staff_id,
        assigneeName: row.assignee_name,
        subject: row.subject,
        message: row.message,
        status: row.status,
        ratingScore: row.rating_score ?? null,
        ratedAt: row.rated_at ? row.rated_at.toISOString() : null,
        linkedReturnId: row.linked_return_id ?? null,
        linkedReturnCode: row.linked_return_code ?? null,
        linkedReturnStatus: row.linked_return_status ?? null,
        linkedReturnListed: row.linked_return_listed ?? null,
        canEscalateToReturn:
          isTicketCategoryEscalatable(row.category) &&
          (!row.linked_return_id || row.linked_return_listed === false) &&
          row.order_status === "delivered",
        customer: {
          fullName: row.customer_name,
          emailMasked: row.customer_email_masked,
          phoneMasked: row.customer_phone_masked,
        },
        linkedOrder: row.order_lookup_code
          ? {
              id: row.order_id,
              orderToken: row.order_token,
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
          isInternal: Boolean(m.is_internal),
          attachments: attByMsg.get(m.id) ?? [],
          createdAt: m.created_at.toISOString(),
        })),
        attachments: serializedAllAtts,
        statusHistory,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        inProgressAt: row.in_progress_at ? row.in_progress_at.toISOString() : null,
        resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
        closedAt: row.closed_at ? row.closed_at.toISOString() : null,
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

  // Atomic Take Support Ticket claim (assigns owner + flips open -> in_progress; Developer -> 403)
  app.post<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/take",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      assertTypedConfirmation(extractTypedConfirmationToken(req), paramParsed.data.ticketCode);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          id: string;
          ticket_code: string;
          user_id: string;
          status: string;
          assignee_staff_id: string | null;
        }>(
          `SELECT id, ticket_code, user_id, status, assignee_staff_id
           FROM commerce.support_tickets
           WHERE ticket_code = $1
           FOR UPDATE`,
          [paramParsed.data.ticketCode]
        );
        const ticket = existingRes.rows[0];
        if (!ticket) {
          throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
        }
        if (ticket.status === "resolved" || ticket.status === "closed") {
          throw new AppError(409, "TICKET_CLOSED", "Cannot take a resolved or closed ticket.");
        }
        if (ticket.assignee_staff_id && ticket.assignee_staff_id !== staff.id) {
          throw new AppError(
            409,
            "TICKET_ALREADY_ASSIGNED",
            "This ticket has already been assigned to another admin and cannot be taken over."
          );
        }
        if (ticket.assignee_staff_id === staff.id) {
          await client.query("COMMIT");
          return {
            ticketCode: ticket.ticket_code,
            status: ticket.status,
            assigneeStaffId: staff.id,
            assigneeName: staff.full_name,
          };
        }

        const nextStatus = ticket.status === "open" ? "in_progress" : ticket.status;
        const updRes = await client.query<{ updated_at: Date; in_progress_at: Date | null }>(
          `UPDATE commerce.support_tickets
           SET assignee_staff_id = $2,
               assignee_display_name = $4,
               status = $3,
               in_progress_at = CASE WHEN $3 = 'in_progress' THEN COALESCE(in_progress_at, NOW()) ELSE in_progress_at END,
               updated_at = NOW()
           WHERE id = $1 AND assignee_staff_id IS NULL
           RETURNING updated_at, in_progress_at`,
          [ticket.id, staff.id, nextStatus, staff.full_name]
        );
        if (!updRes.rows[0]) {
          throw new AppError(
            409,
            "TICKET_ALREADY_ASSIGNED",
            "This ticket was just assigned to another admin."
          );
        }

        const historyEntries: TicketStatusHistoryItem[] = [];
        if (ticket.status !== nextStatus) {
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: ticket.status,
              toStatus: nextStatus,
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note: "Claimed support ticket",
            })
          );
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "SUPPORT_TICKET_CLAIMED",
          targetType: "support_ticket",
          targetId: ticket.ticket_code,
          beforeJson: { status: ticket.status, assigneeStaffId: null },
          afterJson: { status: nextStatus, assigneeStaffId: staff.id },
          ipSummary: summarizeIp(req.ip),
        });

        await emitOpsNotification(client, {
          recipientScope: "role:ops_staff",
          category: "tickets",
          eventType: "SUPPORT_TICKET_CLAIMED",
          title: `Ticket ${ticket.ticket_code} taken`,
          body: `${staff.full_name} claimed ${ticket.ticket_code} (In-Progress).`,
          linkPath: `/admin/tickets/${ticket.ticket_code}`,
          metadata: { ticketCode: ticket.ticket_code, assigneeStaffId: staff.id },
        });

        await client.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'customer',$2,'SUPPORT_TICKET_IN_PROGRESS',$3,$4,$5)`,
          [
            `ntf_${generateNonSequentialId(16)}`,
            ticket.user_id,
            `Ticket ${ticket.ticket_code} is now In-Progress`,
            `${staff.full_name} has taken your support ticket and is reviewing it now.`,
            `/account/support/tickets/${encodeURIComponent(ticket.ticket_code)}`,
          ]
        );

        await client.query("COMMIT");
        return {
          ticketCode: ticket.ticket_code,
          status: nextStatus,
          assigneeStaffId: staff.id,
          assigneeName: staff.full_name,
          inProgressAt: updRes.rows[0].in_progress_at ? updRes.rows[0].in_progress_at.toISOString() : null,
          updatedAt: updRes.rows[0].updated_at.toISOString(),
          historyEntries,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Owner-only ticket priority update (single choice: low | normal | high | urgent; locked when resolved/closed; Developer -> 403)
  app.patch<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/priority",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const { priority } = parseOrThrow(OwnerPrioritySchema, req.body);

      const cur = await deps.pool.query<{
        id: string;
        ticket_code: string;
        status: string;
        priority: string;
        priority_locked: boolean;
        assignee_staff_id: string | null;
      }>(
        "SELECT id, ticket_code, status, priority, COALESCE(priority_locked, FALSE) AS priority_locked, assignee_staff_id FROM commerce.support_tickets WHERE ticket_code = $1 LIMIT 1",
        [paramParsed.data.ticketCode]
      );
      const existing = cur.rows[0];
      if (!existing) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (existing.status === "closed" || existing.status === "resolved") {
        throw new AppError(
          409,
          "TICKET_CLOSED",
          "Priority cannot be changed once a support ticket is resolved or closed."
        );
      }
      if (!existing.assignee_staff_id) {
        throw new AppError(
          409,
          "TICKET_UNASSIGNED",
          "Claim this ticket before setting priority."
        );
      }
      if (existing.assignee_staff_id !== staff.id) {
        throw new AppError(
          403,
          "TICKET_NOT_OWNER",
          "Only the responsible admin can change priority."
        );
      }
      if (existing.priority_locked) {
        throw new AppError(
          409,
          "PRIORITY_LOCKED",
          "Priority is permanently locked to Urgent after Return evidence re-open."
        );
      }

      const upd = await deps.pool.query<{ priority: string; updated_at: Date }>(
        `UPDATE commerce.support_tickets
         SET priority = $2,
             updated_at = NOW()
         WHERE id = $1
         RETURNING priority, updated_at`,
        [existing.id, priority]
      );

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "SUPPORT_TICKET_PRIORITY_UPDATED",
        targetType: "support_ticket",
        targetId: existing.ticket_code,
        beforeJson: { priority: existing.priority },
        afterJson: { priority: upd.rows[0]!.priority },
        ipSummary: summarizeIp(req.ip),
      });

      return {
        ticketCode: existing.ticket_code,
        priority: upd.rows[0]!.priority,
        updatedAt: upd.rows[0]!.updated_at.toISOString(),
      };
    }
  );

  // Staff reply or internal note (unassigned locked, single-admin ownership enforced; Developer read-only -> 403)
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
        assignee_staff_id: string | null;
      }>(
        `SELECT id, ticket_code, user_id, status, assignee_staff_id
         FROM commerce.support_tickets
         WHERE ticket_code = $1
         LIMIT 1`,
        [paramParsed.data.ticketCode]
      );
      const ticket = tRes.rows[0];
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (ticket.status === "resolved" || ticket.status === "closed") {
        throw new AppError(409, "TICKET_CLOSED", "Cannot reply to a resolved or closed ticket");
      }
      if (!ticket.assignee_staff_id) {
        throw new AppError(
          409,
          "TICKET_NOT_CLAIMED",
          "Take this support ticket before sending a reply or internal note."
        );
      }
      if (ticket.assignee_staff_id !== staff.id) {
        throw new AppError(
          409,
          "TICKET_OWNED_BY_OTHER_ADMIN",
          "This ticket is assigned to another admin. Only the owning admin can reply."
        );
      }

      const msgId = `tkm_${generateNonSequentialId(16)}`;
      const isInternal = Boolean(body.isInternal);
      const nextAssignee = ticket.assignee_staff_id ?? staff.id;
      const nextStatus =
        !isInternal && ticket.status === "open" ? "in_progress" : ticket.status;

      const mIns = await deps.pool.query<{ created_at: Date }>(
        `INSERT INTO commerce.support_ticket_messages (
           id, ticket_id, sender_role, sender_id, sender_display_name, body, is_internal
         ) VALUES ($1,$2,'staff',$3,$4,$5,$6)
         RETURNING created_at`,
        [msgId, ticket.id, staff.id, staff.full_name, body.body, isInternal]
      );
      await deps.pool.query(
        `UPDATE commerce.support_tickets
         SET status = $2,
             assignee_staff_id = $3,
             in_progress_at = CASE WHEN $2 = 'in_progress' THEN COALESCE(in_progress_at, NOW()) ELSE in_progress_at END,
             updated_at = NOW()
         WHERE id = $1`,
        [ticket.id, nextStatus, nextAssignee]
      );

      const historyEntries: TicketStatusHistoryItem[] = [];
      if (ticket.status !== nextStatus) {
        historyEntries.push(
          await appendTicketStatusHistory(deps.pool, {
            ticketId: ticket.id,
            fromStatus: ticket.status,
            toStatus: nextStatus,
            actorStaffId: staff.id,
            actorDisplayName: staff.full_name,
            actorRole: staff.role,
            note: "Moved to In-Progress on first staff reply",
          })
        );
      }

      if (isInternal) {
        await appendAuditLog(deps.pool, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "SUPPORT_TICKET_INTERNAL_NOTE",
          targetType: "support_ticket",
          targetId: ticket.ticket_code,
          afterJson: { messageId: msgId, isInternal: true },
          ipSummary: summarizeIp(req.ip),
        });
      } else {
        const notifId = `ntf_${generateNonSequentialId(16)}`;
        await deps.pool.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'customer',$2,'SUPPORT_TICKET_REPLY',$3,$4,$5)`,
          [
            notifId,
            ticket.user_id,
            `Update on ticket ${ticket.ticket_code}`,
            body.body.slice(0, 120),
            `/account/support/tickets/${encodeURIComponent(ticket.ticket_code)}`,
          ]
        );
      }

      return reply.status(201).send({
        status: nextStatus,
        assigneeStaffId: nextAssignee,
        historyEntries,
        message: {
          id: msgId,
          senderRole: "staff",
          senderDisplayName: staff.full_name,
          body: body.body,
          isInternal,
          createdAt: mIns.rows[0]!.created_at.toISOString(),
        },
      });
    }
  );

  // Reveal masked customer contact on support ticket (audit logged, requires typed CONFIRM)
  app.post<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/reveal-contact",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply);
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      assertTypedConfirmation(extractTypedConfirmationToken(req), "CONFIRM");

      const res = await deps.pool.query<{
        email_enc: string;
        phone_enc: string | null;
        email_masked: string;
        phone_masked: string | null;
      }>(
        `SELECT u.email_enc, u.phone_enc, u.email_masked, u.phone_masked
         FROM commerce.support_tickets st
         JOIN auth_customer.users u ON u.id = st.user_id
         WHERE st.ticket_code = $1
         LIMIT 1`,
        [paramParsed.data.ticketCode]
      );
      const u = res.rows[0];
      if (!u) throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "TICKET_CONTACT_REVEALED",
        targetType: "support_ticket",
        targetId: paramParsed.data.ticketCode,
        afterJson: { surface: "ticket_detail_reveal" },
        ipSummary: summarizeIp(req.ip),
      });

      return {
        email: decryptPii(u.email_enc, deps.env.PII_ENCRYPTION_KEY_HEX),
        phone: u.phone_enc ? decryptPii(u.phone_enc, deps.env.PII_ENCRYPTION_KEY_HEX) : u.phone_masked ?? "",
      };
    }
  );

  // Explicit Approve & Escalate from Product Defect / Size Exchange ticket to Returns & Size Product Exchange
  app.post<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode/escalate-return",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const body = parseOrThrow(EscalateReturnSchema, req.body);

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const tRes = await client.query<{
          id: string;
          ticket_code: string;
          user_id: string;
          category: string;
          status: string;
          order_id: string | null;
          order_lookup_code: string | null;
          assignee_staff_id: string | null;
          linked_return_id: string | null;
          reopened_from_return_id: string | null;
          subject: string;
          message: string;
        }>(
          `SELECT id, ticket_code, user_id, category, status, order_id, order_lookup_code,
                  assignee_staff_id, linked_return_id, reopened_from_return_id, subject, message
           FROM commerce.support_tickets
           WHERE ticket_code = $1
           FOR UPDATE`,
          [paramParsed.data.ticketCode]
        );
        const ticket = tRes.rows[0];
        if (!ticket) {
          throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
        }
        if (ticket.assignee_staff_id && ticket.assignee_staff_id !== staff.id) {
          throw new AppError(
            409,
            "TICKET_ALREADY_ASSIGNED",
            "Responsibility is locked to the assigned admin. Only the responsible admin can escalate this ticket."
          );
        }
        if (!isTicketCategoryEscalatable(ticket.category)) {
          throw new AppError(
            422,
            "ESCALATION_CATEGORY_NOT_ELIGIBLE",
            "Only Product Defect and Size Exchange tickets can be escalated to Returns & Size Product Exchange."
          );
        }

        // Check for a preserved unlisted invalid-evidence return to re-list with exact same RET-... code
        const relistCandidateRes = await client.query<{
          id: string;
          return_code: string | null;
          request_code: string;
          status: string;
          order_id: string;
          order_item_id: string;
          requested_variant_id: string | null;
        }>(
          `SELECT id, return_code, request_code, status, order_id, order_item_id, requested_variant_id
           FROM commerce.return_exchange_requests
           WHERE COALESCE(listed_in_returns_queue, TRUE) = FALSE
             AND (
               ($1::text IS NOT NULL AND id = $1::text)
               OR ($2::text IS NOT NULL AND id = $2::text)
               OR source_ticket_id = $3::text
             )
           ORDER BY updated_at DESC
           LIMIT 1
           FOR UPDATE`,
          [ticket.reopened_from_return_id ?? null, ticket.linked_return_id ?? null, ticket.id]
        );
        const relistCandidate = relistCandidateRes.rows[0] ?? null;

        if (!relistCandidate && ticket.linked_return_id) {
          throw new AppError(
            409,
            "TICKET_ALREADY_ESCALATED",
            "This support ticket has already been escalated to a return/exchange request."
          );
        }
        if (!ticket.order_id && !ticket.order_lookup_code) {
          throw new AppError(
            422,
            "LINKED_ORDER_REQUIRED",
            "A linked delivered order is required before escalating to Returns & Size Product Exchange."
          );
        }

        const ordRes = await client.query<{
          id: string;
          lookup_code: string;
          status: string;
          user_id: string;
        }>(
          ticket.order_id
            ? "SELECT id, lookup_code, status, user_id FROM commerce.orders WHERE id = $1 AND user_id = $2 LIMIT 1"
            : "SELECT id, lookup_code, status, user_id FROM commerce.orders WHERE UPPER(lookup_code) = $1 AND user_id = $2 LIMIT 1",
          [ticket.order_id ?? ticket.order_lookup_code!.toUpperCase(), ticket.user_id]
        );
        const order = ordRes.rows[0];
        if (!order) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Linked order was not found for this customer.");
        }
        if (order.status !== "delivered") {
          throw new AppError(
            422,
            "ORDER_NOT_DELIVERED",
            `Only delivered orders can be escalated to returns/exchanges (current status: ${order.status}).`
          );
        }

        const reasonText = (body.reason?.trim() || `${ticket.subject}: ${ticket.message}`).slice(0, 500);
        const ticketAttRes = await client.query<{ id: string }>(
          "SELECT id FROM commerce.support_ticket_attachments WHERE ticket_id = $1 ORDER BY created_at ASC",
          [ticket.id]
        );
        const validAttIds = new Set(ticketAttRes.rows.map((a) => a.id));
        let claimedAttachmentIds: string[];
        if (body.claimedAttachmentIds && body.claimedAttachmentIds.length > 0) {
          const invalid = body.claimedAttachmentIds.find((id) => !validAttIds.has(id));
          if (invalid) {
            throw new AppError(
              422,
              "INVALID_ATTACHMENT_ID",
              "One or more selected evidence attachments do not belong to this support ticket."
            );
          }
          claimedAttachmentIds = [...new Set(body.claimedAttachmentIds)];
        } else {
          claimedAttachmentIds = ticketAttRes.rows.map((a) => a.id);
        }

        const ipSummary = summarizeIp(req.ip);
        const actorRoleLabel = formatTicketActorRole(staff.role);

        if (relistCandidate) {
          const existingCode = relistCandidate.return_code ?? relistCandidate.request_code;
          await client.query(
            `UPDATE commerce.return_exchange_requests
             SET listed_in_returns_queue = TRUE,
                 status = 'pending_review',
                 resolution_status = NULL,
                 review_started_at = NULL,
                 review_started_by_staff_id = NULL,
                 evidence_checklist_json = '{}'::jsonb,
                 evidence_verdict = NULL,
                 evidence_verdict_notes = NULL,
                 evidence_verified_at = NULL,
                 evidence_verified_by_staff_id = NULL,
                 claimed_evidence_attachment_ids = $2::jsonb,
                 request_type = $3,
                 requested_variant_id = COALESCE($4, requested_variant_id),
                 reason = $5,
                 source_ticket_id = COALESCE(source_ticket_id, $6),
                 updated_at = NOW()
             WHERE id = $1`,
            [
              relistCandidate.id,
              JSON.stringify(claimedAttachmentIds),
              body.requestType,
              body.requestedVariantId ?? null,
              reasonText,
              ticket.id,
            ]
          );

          await client.query(
            `INSERT INTO commerce.return_status_history (
               id, return_request_id, from_status, to_status, event_type, note,
               actor_staff_id, actor_name, actor_role, created_at
             ) VALUES ($1,$2,$3,'pending_review','relisted_from_ticket',$4,$5,$6,$7,NOW())`,
            [
              `rsh_${generateNonSequentialId(16)}`,
              relistCandidate.id,
              relistCandidate.status,
              `Re-listed from Support Ticket ${ticket.ticket_code} with ${claimedAttachmentIds.length} refreshed evidence attachment(s).`,
              staff.id,
              staff.full_name,
              actorRoleLabel,
            ]
          );

          await client.query(
            `UPDATE commerce.support_tickets
             SET linked_return_id = $2,
                 assignee_staff_id = COALESCE(assignee_staff_id, $3),
                 assignee_display_name = COALESCE(assignee_display_name, $4),
                 status = 'closed',
                 resolved_at = COALESCE(resolved_at, NOW()),
                 closed_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1`,
            [ticket.id, relistCandidate.id, staff.id, staff.full_name]
          );

          const historyEntries: TicketStatusHistoryItem[] = [];
          if (ticket.status !== "resolved" && ticket.status !== "closed") {
            historyEntries.push(
              await appendTicketStatusHistory(client, {
                ticketId: ticket.id,
                fromStatus: ticket.status,
                toStatus: "resolved",
                actorStaffId: staff.id,
                actorDisplayName: staff.full_name,
                actorRole: staff.role,
                note: `Re-escalated to ${existingCode} (${claimedAttachmentIds.length} evidence attachment(s))`,
                createdAtOffsetMs: 0,
              })
            );
          }
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: ticket.status === "closed" ? "closed" : "resolved",
              toStatus: "closed",
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note: `Auto-closed upon re-listing ${existingCode}`,
              createdAtOffsetMs: 1,
            })
          );

          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "RETURN_RELISTED_FROM_TICKET",
            targetType: "return_exchange",
            targetId: existingCode,
            beforeJson: {
              listedInReturnsQueue: false,
              status: relistCandidate.status,
            },
            afterJson: {
              listedInReturnsQueue: true,
              status: "pending_review",
              ticketCode: ticket.ticket_code,
              refreshedEvidenceCount: claimedAttachmentIds.length,
            },
            ipSummary,
          });
          await appendAuditLog(client, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "SUPPORT_TICKET_AUTO_CLOSED_RELIST",
            targetType: "support_ticket",
            targetId: ticket.ticket_code,
            beforeJson: { status: ticket.status },
            afterJson: { status: "closed", returnCode: existingCode },
            ipSummary,
          });

          await emitOpsNotification(client, {
            recipientScope: "role:ops_staff",
            category: "returns",
            eventType: "RETURN_RELISTED",
            title: `Return Re-Listed · ${existingCode}`,
            body: `Re-escalated from ticket ${ticket.ticket_code} with fresh evidence.`,
            linkPath: `/admin/returns/${existingCode}`,
            metadata: { returnCode: existingCode, ticketCode: ticket.ticket_code, relisted: true },
          });

          await client.query(
            `INSERT INTO commerce.notifications (
               id, recipient_type, recipient_id, event_type, title, body, link_path
             ) VALUES ($1,'customer',$2,'RETURN_RELISTED',$3,$4,$5)`,
            [
              `ntf_${generateNonSequentialId(16)}`,
              ticket.user_id,
              `Return request ${existingCode} back under review`,
              `Your updated evidence on ticket ${ticket.ticket_code} has been re-submitted for return review (${existingCode}).`,
              `/orders`,
            ]
          );

          await client.query("COMMIT");
          return reply.status(200).send({
            relisted: true,
            ticketStatus: "closed",
            historyEntries,
            returnRequest: {
              id: relistCandidate.id,
              returnCode: existingCode,
              orderLookupCode: order.lookup_code,
              ticketCode: ticket.ticket_code,
              requestType: body.requestType,
              status: "pending_review",
              listedInReturnsQueue: true,
            },
          });
        }

        const itemRes = await client.query<{ id: string }>(
          body.orderItemId
            ? "SELECT id FROM commerce.order_items WHERE order_id = $1 AND id = $2 LIMIT 1"
            : "SELECT id FROM commerce.order_items WHERE order_id = $1 ORDER BY id ASC LIMIT 1",
          body.orderItemId ? [order.id, body.orderItemId] : [order.id]
        );
        const orderItem = itemRes.rows[0];
        if (!orderItem) {
          throw new AppError(404, "ORDER_ITEM_NOT_FOUND", "No order item found for this order.");
        }

        const dupRes = await client.query(
          `SELECT id FROM commerce.return_exchange_requests
           WHERE order_item_id = $1
             AND COALESCE(listed_in_returns_queue, TRUE) = TRUE
             AND status NOT IN ('rejected', 'completed', 'refunded', 'delivered', 'exchanged')
           LIMIT 1`,
          [orderItem.id]
        );
        if (dupRes.rows[0]) {
          throw new AppError(
            409,
            "DUPLICATE_RETURN_REQUEST",
            "An active return/exchange request already exists for this order item."
          );
        }

        const returnId = `ret_${generateNonSequentialId(16)}`;
        const returnCode = generateLookupCode("RET", 6);

        await client.query(
          `INSERT INTO commerce.return_exchange_requests (
             id, request_code, return_code, source_ticket_id, order_id, order_item_id, user_id,
             request_type, requested_variant_id, reason, proof_photos_json, status,
             evidence_checklist_json, claimed_evidence_attachment_ids, listed_in_returns_queue
           ) VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,'[]'::jsonb,'pending_review','{}'::jsonb,$10::jsonb,TRUE)`,
          [
            returnId,
            returnCode,
            ticket.id,
            order.id,
            orderItem.id,
            ticket.user_id,
            body.requestType,
            body.requestedVariantId ?? null,
            reasonText,
            JSON.stringify(claimedAttachmentIds),
          ]
        );

        await client.query(
          `INSERT INTO commerce.return_status_history (
             id, return_request_id, from_status, to_status, event_type, note,
             actor_staff_id, actor_name, actor_role, created_at
           ) VALUES ($1,$2,NULL,'pending_review','created',$3,$4,$5,$6,NOW())`,
          [
            `rsh_${generateNonSequentialId(16)}`,
            returnId,
            `Escalated from Support Ticket ${ticket.ticket_code} (${body.requestType === "size_exchange" ? "Size Exchange" : "Return"})`,
            staff.id,
            staff.full_name,
            actorRoleLabel,
          ]
        );

        await client.query(
          `UPDATE commerce.support_tickets
           SET linked_return_id = $2,
               assignee_staff_id = COALESCE(assignee_staff_id, $3),
               assignee_display_name = COALESCE(assignee_display_name, $4),
               status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END,
               in_progress_at = CASE WHEN status = 'open' THEN COALESCE(in_progress_at, NOW()) ELSE in_progress_at END,
               updated_at = NOW()
           WHERE id = $1`,
          [ticket.id, returnId, staff.id, staff.full_name]
        );

        const historyEntries: TicketStatusHistoryItem[] = [];
        if (ticket.status === "open") {
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: "open",
              toStatus: "in_progress",
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note: `Escalated to ${returnCode} (${body.requestType === "size_exchange" ? "Size Exchange" : "Return"})`,
            })
          );
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "RETURN_ESCALATED_FROM_TICKET",
          targetType: "return_exchange",
          targetId: returnCode,
          afterJson: {
            ticketCode: ticket.ticket_code,
            orderLookupCode: order.lookup_code,
            requestType: body.requestType,
            status: "pending_review",
          },
          ipSummary,
        });
        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "ORDER_RETURN_ESCALATED",
          targetType: "order",
          targetId: order.lookup_code,
          afterJson: {
            returnCode,
            ticketCode: ticket.ticket_code,
            requestType: body.requestType,
            status: "pending_review",
          },
          ipSummary,
        });

        await emitOpsNotification(client, {
          recipientScope: "role:ops_staff",
          category: "returns",
          eventType: "RETURN_ESCALATED",
          title: `New ${body.requestType === "size_exchange" ? "Size Exchange" : "Return"} · ${returnCode}`,
          body: `Approved from ticket ${ticket.ticket_code} for order ${order.lookup_code}.`,
          linkPath: `/admin/returns/${returnCode}`,
          metadata: { returnCode, ticketCode: ticket.ticket_code, orderLookupCode: order.lookup_code },
        });

        await client.query(
          `INSERT INTO commerce.notifications (
             id, recipient_type, recipient_id, event_type, title, body, link_path
           ) VALUES ($1,'customer',$2,'RETURN_ESCALATED',$3,$4,$5)`,
          [
            `ntf_${generateNonSequentialId(16)}`,
            ticket.user_id,
            `Return request ${returnCode} opened`,
            `Your support ticket ${ticket.ticket_code} was approved for ${body.requestType === "size_exchange" ? "size exchange" : "refund"} review.`,
            `/orders`,
          ]
        );

        await client.query("COMMIT");
        return reply.status(201).send({
          historyEntries,
          returnRequest: {
            id: returnId,
            returnCode,
            orderLookupCode: order.lookup_code,
            ticketCode: ticket.ticket_code,
            requestType: body.requestType,
            status: "pending_review",
          },
        });
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Update priority or assignee (Developer -> 403)
  app.patch<{ Params: { ticketCode: string } }>(
    "/api/ops/tickets/:ticketCode",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["ordinary_admin", "admin_manager"],
      });
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const body = parseOrThrow(TicketUpdateSchema, req.body);
      const hasAssignee = body.assigneeStaffId !== undefined;

      const cur = await deps.pool.query<{
        id: string;
        ticket_code: string;
        status: string;
        priority: string;
        priority_locked: boolean;
        assignee_staff_id: string | null;
      }>(
        "SELECT id, ticket_code, status, priority, COALESCE(priority_locked, FALSE) AS priority_locked, assignee_staff_id FROM commerce.support_tickets WHERE ticket_code = $1 LIMIT 1",
        [paramParsed.data.ticketCode]
      );
      const existing = cur.rows[0];
      if (!existing) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (hasAssignee) {
        const nextAssignedId = body.assigneeStaffId ?? null;
        if (existing.assignee_staff_id !== null && nextAssignedId !== existing.assignee_staff_id) {
          throw new AppError(
            409,
            "TICKET_ALREADY_ASSIGNED",
            "Responsibility is locked to the assigned admin. Takeover or reassignment is not allowed."
          );
        }
      }
      if (body.priority !== undefined) {
        if (existing.status === "closed" || existing.status === "resolved") {
          throw new AppError(
            409,
            "TICKET_CLOSED",
            "Priority cannot be changed once a support ticket is resolved or closed."
          );
        }
        if (!existing.assignee_staff_id) {
          throw new AppError(
            409,
            "TICKET_UNASSIGNED",
            "Claim this ticket before setting priority."
          );
        }
        if (existing.assignee_staff_id !== staff.id) {
          throw new AppError(
            403,
            "TICKET_NOT_OWNER",
            "Only the responsible admin can change priority."
          );
        }
        if (existing.priority_locked) {
          throw new AppError(
            409,
            "PRIORITY_LOCKED",
            "Priority is permanently locked to Urgent after Return evidence re-open."
          );
        }
      }

      let nextAssigneeName: string | null = null;
      if (hasAssignee && body.assigneeStaffId) {
        const sRes = await deps.pool.query<{ full_name: string }>(
          "SELECT full_name FROM auth_staff.staff_accounts WHERE id = $1 LIMIT 1",
          [body.assigneeStaffId]
        );
        nextAssigneeName = sRes.rows[0]?.full_name ?? null;
      }

      const upd = await deps.pool.query<{
        priority: string;
        assignee_staff_id: string | null;
        updated_at: Date;
      }>(
        `UPDATE commerce.support_tickets
         SET priority = COALESCE($2, priority),
             assignee_staff_id = CASE WHEN $3::boolean THEN $4 ELSE assignee_staff_id END,
             assignee_display_name = CASE WHEN $3::boolean THEN $5 ELSE assignee_display_name END,
             updated_at = NOW()
         WHERE id = $1
           AND ($3::boolean = FALSE OR assignee_staff_id IS NULL OR assignee_staff_id = $4)
         RETURNING priority, assignee_staff_id, updated_at`,
        [existing.id, body.priority ?? null, hasAssignee, body.assigneeStaffId ?? null, nextAssigneeName]
      );
      if (!upd.rows[0]) {
        throw new AppError(
          409,
          "TICKET_ALREADY_ASSIGNED",
          "Responsibility is locked to the assigned admin. Takeover or reassignment is not allowed."
        );
      }

      const assigneeChanged = hasAssignee && (body.assigneeStaffId ?? null) !== existing.assignee_staff_id;
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: assigneeChanged ? "SUPPORT_TICKET_REASSIGNED" : "SUPPORT_TICKET_UPDATED",
        targetType: "support_ticket",
        targetId: existing.ticket_code,
        beforeJson: { priority: existing.priority, assigneeStaffId: existing.assignee_staff_id },
        afterJson: {
          priority: upd.rows[0]!.priority,
          assigneeStaffId: upd.rows[0]!.assignee_staff_id,
        },
        ipSummary: summarizeIp(req.ip),
      });

      return {
        ticketCode: existing.ticket_code,
        priority: upd.rows[0]!.priority,
        assigneeStaffId: upd.rows[0]!.assignee_staff_id,
        updatedAt: upd.rows[0]!.updated_at.toISOString(),
      };
    }
  );

  // Strict forward status transitions (open -> in_progress -> resolved -> auto-closed), Developer -> 403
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

      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const tRes = await client.query<{
          id: string;
          ticket_code: string;
          user_id: string;
          status: TicketStatus;
          assignee_staff_id: string | null;
          resolved_at: Date | null;
          closed_at: Date | null;
        }>(
          `SELECT id, ticket_code, user_id, status, assignee_staff_id, resolved_at, closed_at
           FROM commerce.support_tickets
           WHERE ticket_code = $1
           FOR UPDATE`,
          [paramParsed.data.ticketCode]
        );
        const ticket = tRes.rows[0];
        if (!ticket) {
          throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
        }
        if (ticket.assignee_staff_id && ticket.assignee_staff_id !== staff.id) {
          throw new AppError(
            409,
            "TICKET_OWNED_BY_OTHER_ADMIN",
            "This ticket is assigned to another admin. Reassign it explicitly before changing status."
          );
        }
        // Idempotent no-op for already-finalized closed or same non-resolved status
        if (ticket.status === nextStatus && nextStatus !== "resolved") {
          await client.query("COMMIT");
          return {
            ticketCode: ticket.ticket_code,
            status: ticket.status,
            resolvedAt: ticket.resolved_at ? ticket.resolved_at.toISOString() : null,
            closedAt: ticket.closed_at ? ticket.closed_at.toISOString() : null,
            autoClosed: false,
            historyEntries: [] as TicketStatusHistoryItem[],
          };
        }
        const isLegacyResolveAutoClose = ticket.status === "resolved" && nextStatus === "resolved";
        if (
          (ticket.status === "closed" || ticket.status === "resolved") &&
          (nextStatus === "open" || nextStatus === "in_progress")
        ) {
          throw new AppError(
            409,
            "TICKET_REOPEN_RETURN_ONLY",
            "Closed or resolved support tickets can only be re-opened when Return evidence verification finds proof invalid."
          );
        }
        if (!isLegacyResolveAutoClose && !ALLOWED_TICKET_TRANSITIONS[ticket.status].includes(nextStatus)) {
          throw new AppError(
            409,
            "INVALID_STATUS_TRANSITION",
            `Cannot transition ticket from ${ticket.status} to ${nextStatus}`
          );
        }

        // Locked terminal rule: resolving a ticket atomically auto-closes it (resolved_at + closed_at + status='closed')
        const autoClose = nextStatus === "resolved" || nextStatus === "closed";
        const persistedStatus: TicketStatus = autoClose ? "closed" : nextStatus;

        const upd = await client.query<{
          updated_at: Date;
          in_progress_at: Date | null;
          resolved_at: Date | null;
          closed_at: Date | null;
        }>(
          `UPDATE commerce.support_tickets
           SET status = $2,
               in_progress_at = CASE WHEN $2 IN ('in_progress', 'closed') THEN COALESCE(in_progress_at, NOW()) ELSE in_progress_at END,
               resolved_at = CASE WHEN $2 = 'closed' THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
               closed_at = CASE WHEN $2 = 'closed' THEN COALESCE(closed_at, NOW()) ELSE closed_at END,
               updated_at = NOW()
           WHERE id = $1
           RETURNING updated_at, in_progress_at, resolved_at, closed_at`,
          [ticket.id, persistedStatus]
        );

        const historyEntries: TicketStatusHistoryItem[] = [];
        if (nextStatus === "resolved" && ticket.status !== "resolved") {
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: ticket.status,
              toStatus: "resolved",
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note: "Marked resolved by staff",
            })
          );
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: "resolved",
              toStatus: "closed",
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note: "Auto-closed upon resolution",
              createdAtOffsetMs: 1,
            })
          );
        } else {
          historyEntries.push(
            await appendTicketStatusHistory(client, {
              ticketId: ticket.id,
              fromStatus: ticket.status,
              toStatus: persistedStatus,
              actorStaffId: staff.id,
              actorDisplayName: staff.full_name,
              actorRole: staff.role,
              note:
                persistedStatus === "closed"
                  ? "Closed by staff"
                  : "Moved to In-Progress by staff",
            })
          );
        }

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "SUPPORT_TICKET_STATUS_UPDATED",
          targetType: "support_ticket",
          targetId: ticket.ticket_code,
          beforeJson: { status: ticket.status },
          afterJson: {
            requestedStatus: nextStatus,
            status: persistedStatus,
            autoClosed: nextStatus === "resolved",
          },
          ipSummary: summarizeIp(req.ip),
          reason:
            nextStatus === "resolved"
              ? "Staff resolved ticket (auto-closed and locked)"
              : "Staff updated support ticket status",
        });

        if (autoClose) {
          await client.query(
            `INSERT INTO commerce.notifications (
               id, recipient_type, recipient_id, event_type, title, body, link_path
             ) VALUES ($1,'customer',$2,'SUPPORT_TICKET_RESOLVED',$3,$4,$5)`,
            [
              `ntf_${generateNonSequentialId(16)}`,
              ticket.user_id,
              `Ticket ${ticket.ticket_code} resolved`,
              "Your support ticket is resolved and closed. Open a new ticket if you still need help.",
              `/account/support/tickets/${encodeURIComponent(ticket.ticket_code)}`,
            ]
          );
        }

        await client.query("COMMIT");
        return {
          ticketCode: ticket.ticket_code,
          status: persistedStatus,
          autoClosed: nextStatus === "resolved",
          updatedAt: upd.rows[0]!.updated_at.toISOString(),
          inProgressAt: upd.rows[0]!.in_progress_at ? upd.rows[0]!.in_progress_at.toISOString() : null,
          resolvedAt: upd.rows[0]!.resolved_at ? upd.rows[0]!.resolved_at.toISOString() : null,
          closedAt: upd.rows[0]!.closed_at ? upd.rows[0]!.closed_at.toISOString() : null,
          historyEntries,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  );
}
