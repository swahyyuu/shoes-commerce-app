import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { formatDateWib } from "@aus/shared/utils/format";
import {
  CHAT_AUTO_REPLY_MAX_LENGTH,
  computeChatStockStatus,
  validateChatAutoReplyTemplate,
} from "@aus/shared/utils/chatAutoReply";
import {
  AppError,
  buildProductPath,
  emitCustomerNotification,
  escapeLike,
  generateNonSequentialId,
  parseOrThrow,
  RealtimeChannels,
  streamSse,
  summarizeIp,
  type IRealtimeBrokerAdapter,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import { buildCsv } from "../csv.js";
import { unreadGeneralChatSql } from "../kpi-predicates.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";
import type { StaffAuthRealm } from "../auth-realm.js";

export interface OpsChatRoutesDeps {
  pool: Pool;
  realm: StaffAuthRealm;
  realtimeBroker: IRealtimeBrokerAdapter;
  allowedOrigins: string[];
}

const ChatListQuerySchema = z.object({
  scope: z.enum(["general", "focus"]).optional(),
  generalStatus: z.enum(["all", "open", "unanswered", "resolved"]).optional(),
  status: z.enum(["open", "waiting_customer", "resolved", "closed"]).optional(),
  tab: z
    .enum(["all", "open", "unanswered", "focus", "assigned_focus", "my_focus", "unassigned", "resolved"])
    .optional(),
  topic: z.enum(["product_inquiry", "order_support", "general_help"]).optional(),
  q: z.string().trim().max(80).optional(),
});

const StaffReplySchema = z.object({
  body: z.string().trim().min(1).max(1500),
});

const PatchThreadSchema = z.object({
  status: z.enum(["open", "waiting_customer", "resolved", "closed"]).optional(),
  assignToSelf: z.boolean().optional(),
  focusMode: z.boolean().optional(),
  assignedStaffId: z.string().trim().min(1).max(64).nullable().optional(),
  reassignFocusStaffId: z.string().trim().min(1).max(64).nullable().optional(),
});

const ChatSettingsSchema = z.object({
  autoCloseInactiveDays: z.number().int().min(1).max(365),
  defaultAssignmentMode: z.enum(["manual", "round_robin"]),
  requireProductContext: z.boolean(),
  greetingMessage: z.string().trim().min(1).max(300),
});

const AutoReplyGlobalSchema = z.object({
  enabled: z.boolean(),
  bodyTemplate: z.string().max(CHAT_AUTO_REPLY_MAX_LENGTH + 50),
});

const AutoReplyProductCreateSchema = z.object({
  productId: z.string().trim().min(1).max(64),
  enabled: z.boolean(),
  bodyTemplate: z.string().max(CHAT_AUTO_REPLY_MAX_LENGTH + 50),
});

function assertValidAutoReplyBody(rawBody: string, enabled: boolean): string {
  const checked = validateChatAutoReplyTemplate(rawBody, enabled);
  if (!checked.ok) {
    throw new AppError(422, "INVALID_AUTO_REPLY_TEMPLATE", checked.error, {
      field: "bodyTemplate",
      ...(checked.invalidTokens ? { invalidTokens: checked.invalidTokens } : {}),
    });
  }
  return checked.normalized;
}

const CreateOpsChatSchema = z.object({
  customerId: z.string().trim().min(1).max(64),
  topic: z.enum(["product_inquiry", "order_support", "general_help"]),
  productId: z.string().trim().min(1).max(64).nullable().optional(),
  orderLookupCode: z.string().trim().max(40).nullable().optional(),
  assignedStaffId: z.string().trim().min(1).max(64).nullable().optional(),
  initialMessage: z.string().trim().min(1).max(1500).optional(),
});

const DEFAULT_CHAT_SETTINGS: z.infer<typeof ChatSettingsSchema> = {
  autoCloseInactiveDays: 30,
  defaultAssignmentMode: "manual",
  requireProductContext: true,
  greetingMessage: "Hi! An Alpha Operations specialist will reply shortly.",
};

export async function registerOpsChatRoutes(
  app: FastifyInstance,
  deps: OpsChatRoutesDeps
): Promise<void> {
  // FR-15: Staff chat inbox (Developer has read-only audit view)
  app.get("/api/ops/chats", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const query = parseOrThrow(ChatListQuerySchema, req.query ?? {});
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.scope === "general") {
      where.push("ct.focus_staff_id IS NULL");
    } else if (query.scope === "focus") {
      where.push("ct.focus_staff_id IS NOT NULL");
    }
    if (query.generalStatus === "open") {
      where.push("ct.status = 'open'");
    } else if (query.generalStatus === "unanswered") {
      where.push(unreadGeneralChatSql("ct", "lm"));
    } else if (query.generalStatus === "resolved") {
      where.push("ct.status IN ('resolved', 'closed')");
    }
    if (query.status) {
      params.push(query.status);
      where.push(`ct.status = $${params.length}`);
    }
    if (query.tab === "open") {
      where.push("ct.status = 'open'");
    } else if (query.tab === "unanswered") {
      where.push(unreadGeneralChatSql("ct", "lm"));
    } else if (query.tab === "assigned_focus") {
      where.push("ct.focus_staff_id IS NOT NULL");
    } else if (query.tab === "focus" || query.tab === "my_focus") {
      params.push(staff.id);
      where.push(`ct.focus_staff_id = $${params.length}`);
    } else if (query.tab === "unassigned") {
      where.push("ct.assigned_staff_id IS NULL AND ct.status NOT IN ('resolved', 'closed')");
    } else if (query.tab === "resolved") {
      where.push("ct.status IN ('resolved', 'closed')");
    }
    if (query.topic) {
      params.push(query.topic);
      where.push(`ct.topic = $${params.length}`);
    }
    if (query.q) {
      params.push(`%${escapeLike(query.q)}%`);
      where.push(
        `(u.full_name ILIKE $${params.length} ESCAPE '\\' OR COALESCE(ct.order_lookup_code, '') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.name, '') ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const res = await deps.pool.query<{
      id: string;
      user_id: string;
      customer_name: string;
      topic: string;
      product_id: string | null;
      product_name: string | null;
      product_brand: string | null;
      product_image: string | null;
      product_origin: "local" | "imported" | null;
      product_slug: string | null;
      product_pub_a: string | null;
      product_pub_b: string | null;
      product_price_idr: string | null;
      order_lookup_code: string | null;
      assigned_staff_id: string | null;
      assigned_staff_name: string | null;
      focus_staff_id: string | null;
      focus_staff_name: string | null;
      focus_staff_role: string | null;
      unanswered_since: Date | null;
      status: string;
      last_message_at: Date;
      created_at: Date;
      last_body: string | null;
      last_sender_name: string | null;
      last_sender_type: string | null;
      unread_count: number;
    }>(
      `SELECT
         ct.id, ct.user_id, u.full_name AS customer_name, ct.topic,
         ct.product_id, p.name AS product_name, p.brand AS product_brand,
         p.images_json->>0 AS product_image, p.brand_origin AS product_origin,
         p.seo_slug AS product_slug, p.public_id_a AS product_pub_a, p.public_id_b AS product_pub_b,
         (SELECT MIN(COALESCE(pv.sale_price_idr, pv.price_idr)) FROM commerce.product_variants pv WHERE pv.product_id = p.id AND pv.is_active = TRUE)::text AS product_price_idr,
         ct.order_lookup_code,
         ct.assigned_staff_id, sa.full_name AS assigned_staff_name,
         ct.focus_staff_id, fa.full_name AS focus_staff_name, fa.role AS focus_staff_role,
         ct.unanswered_since, ct.status,
         ct.last_message_at, ct.created_at,
         lm.body AS last_body,
         lm.sender_display_name AS last_sender_name,
         lm.sender_type AS last_sender_type,
         CASE WHEN ${unreadGeneralChatSql("ct", "lm")} THEN 1 ELSE 0 END::int AS unread_count
       FROM commerce.chat_threads ct
       JOIN auth_customer.users u ON u.id = ct.user_id
       LEFT JOIN commerce.products p ON p.id = ct.product_id
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = ct.assigned_staff_id
       LEFT JOIN auth_staff.staff_accounts fa ON fa.id = ct.focus_staff_id
       LEFT JOIN LATERAL (
         SELECT id, body, sender_display_name, sender_type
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
        productName: r.product_name,
        productBrand: r.product_brand,
        productImage: r.product_image,
        productPriceIdr: r.product_price_idr ? Number(r.product_price_idr) : null,
        productPath:
          r.product_origin && r.product_slug && r.product_pub_a && r.product_pub_b
            ? buildProductPath(r.product_origin, r.product_slug, r.product_pub_a, r.product_pub_b)
            : null,
        orderLookupCode: r.order_lookup_code,
        assignedStaffId: r.assigned_staff_id,
        assignedStaffName: r.assigned_staff_name,
        focusStaffId: r.focus_staff_id,
        focusStaffName: r.focus_staff_name,
        focusStaffRole: r.focus_staff_role,
        isUnanswered: r.unread_count > 0,
        unansweredSince: r.unanswered_since ? new Date(r.unanswered_since).toISOString() : null,
        status: r.status,
        unreadCount: r.unread_count,
        lastMessage: r.last_body,
        lastSenderName: r.last_sender_name,
        lastSenderType: r.last_sender_type,
        lastMessageAt: new Date(r.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(r.last_message_at, true),
      })),
    };
  });

  // FR-add-08: Static routes registered before /:threadId
  app.get("/api/ops/chats/staff-options", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ id: string; full_name: string; role: string }>(
      `SELECT id, full_name, role
       FROM auth_staff.staff_accounts
       WHERE status = 'active' AND role IN ('ordinary_admin', 'admin_manager')
       ORDER BY full_name ASC`
    );
    return {
      staff: res.rows.map((r) => ({ id: r.id, fullName: r.full_name, role: r.role })),
    };
  });

  app.get("/api/ops/chats/settings", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'chat_settings' LIMIT 1"
    );
    const row = res.rows[0];
    const parsed = ChatSettingsSchema.safeParse(row?.value_json);
    return {
      settings: parsed.success ? parsed.data : DEFAULT_CHAT_SETTINGS,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/chats/settings", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "CHAT-SETTINGS");
    const next = parseOrThrow(ChatSettingsSchema, req.body);

    const beforeRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'chat_settings' LIMIT 1"
    );
    const beforeVal = (beforeRes.rows[0]?.value_json as Record<string, unknown> | undefined) ?? null;
    const updRes = await deps.pool.query<{ updated_at: Date }>(
      `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
       VALUES ('chat_settings', $1::jsonb, $2, NOW())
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
      eventType: "CHAT_SETTINGS_UPDATED",
      targetType: "platform_settings",
      targetId: "chat_settings",
      beforeJson: beforeVal,
      afterJson: next,
      ipSummary: summarizeIp(req.ip),
    });

    return {
      settings: next,
      updatedAt: new Date(updRes.rows[0]!.updated_at).toISOString(),
    };
  });

  // v1.12.0 Wave 7 (FR-1200-10): Product-specific Auto-Reply templates (Admin Manager + Developer RBAC)
  app.get("/api/ops/chats/auto-reply-templates", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

    const res = await deps.pool.query<{
      id: string;
      scope: "global" | "product";
      product_id: string | null;
      enabled: boolean;
      body_template: string;
      updated_by_staff_id: string | null;
      updated_by_name: string | null;
      updated_at: Date;
      product_name: string | null;
      product_brand: string | null;
      product_image: string | null;
    }>(
      `SELECT
         t.id, t.scope, t.product_id, t.enabled, t.body_template,
         t.updated_by_staff_id, sa.full_name AS updated_by_name, t.updated_at,
         p.name AS product_name, p.brand AS product_brand,
         p.images_json->>0 AS product_image
       FROM commerce.chat_auto_reply_templates t
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = t.updated_by_staff_id
       LEFT JOIN commerce.products p ON p.id = t.product_id
       ORDER BY t.scope ASC, COALESCE(p.name, '') ASC`
    );

    const productIds = res.rows
      .filter((r) => r.scope === "product" && r.product_id)
      .map((r) => r.product_id!);
    const variantMap = new Map<
      string,
      Array<{ colorway: string; stockAvailable: number; lowStockThreshold: number; isActive: boolean }>
    >();
    if (productIds.length > 0) {
      const vRes = await deps.pool.query<{
        product_id: string;
        colorway: string;
        stock_available: number;
        low_stock_threshold: number;
        is_active: boolean;
      }>(
        `SELECT product_id, colorway, stock_available, low_stock_threshold, is_active
         FROM commerce.product_variants
         WHERE product_id = ANY($1::text[]) AND is_active = TRUE
         ORDER BY id ASC`,
        [productIds]
      );
      for (const v of vRes.rows) {
        const list = variantMap.get(v.product_id) ?? [];
        list.push({
          colorway: v.colorway,
          stockAvailable: Number(v.stock_available),
          lowStockThreshold: Number(v.low_stock_threshold),
          isActive: v.is_active,
        });
        variantMap.set(v.product_id, list);
      }
    }

    const globalRow = res.rows.find((r) => r.scope === "global") ?? null;
    const productOverrides = res.rows
      .filter((r) => r.scope === "product" && r.product_id)
      .map((r) => {
        const vars = variantMap.get(r.product_id!) ?? [];
        return {
          id: r.id,
          scope: "product" as const,
          productId: r.product_id!,
          productName: r.product_name ?? "Unknown Product",
          productBrand: r.product_brand ?? "",
          productImage: r.product_image,
          sampleColorway: vars[0]?.colorway ?? null,
          stockStatus: computeChatStockStatus(vars),
          enabled: r.enabled,
          bodyTemplate: r.body_template,
          updatedByName: r.updated_by_name,
          updatedAt: new Date(r.updated_at).toISOString(),
          updatedAtWib: formatDateWib(r.updated_at, true),
        };
      });

    return {
      globalTemplate: globalRow
        ? {
            id: globalRow.id,
            scope: "global" as const,
            productId: null,
            enabled: globalRow.enabled,
            bodyTemplate: globalRow.body_template,
            updatedByName: globalRow.updated_by_name,
            updatedAt: new Date(globalRow.updated_at).toISOString(),
            updatedAtWib: formatDateWib(globalRow.updated_at, true),
          }
        : null,
      productOverrides,
    };
  });

  app.put("/api/ops/chats/auto-reply-templates/global", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const body = parseOrThrow(AutoReplyGlobalSchema, req.body);
    const normalizedBody = assertValidAutoReplyBody(body.bodyTemplate, body.enabled);

    const existingRes = await deps.pool.query<{ id: string; enabled: boolean }>(
      "SELECT id, enabled FROM commerce.chat_auto_reply_templates WHERE scope = 'global' LIMIT 1"
    );
    const existing = existingRes.rows[0] ?? null;
    const id = existing?.id ?? `cat_${generateNonSequentialId(16)}`;

    const upRes = await deps.pool.query<{ id: string; updated_at: Date }>(
      `INSERT INTO commerce.chat_auto_reply_templates (
         id, scope, product_id, enabled, body_template, updated_by_staff_id, updated_at
       ) VALUES ($1, 'global', NULL, $2, $3, $4, NOW())
       ON CONFLICT (scope) WHERE scope = 'global'
       DO UPDATE SET
         enabled = EXCLUDED.enabled,
         body_template = EXCLUDED.body_template,
         updated_by_staff_id = EXCLUDED.updated_by_staff_id,
         updated_at = NOW()
       RETURNING id, updated_at`,
      [id, body.enabled, normalizedBody, staff.id]
    );
    const saved = upRes.rows[0]!;

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CHAT_AUTO_REPLY_UPDATED",
      targetType: "chat_auto_reply_template",
      targetId: saved.id,
      beforeJson: existing ? { scope: "global", productId: null, enabled: existing.enabled } : null,
      afterJson: {
        scope: "global",
        productId: null,
        enabled: body.enabled,
        bodyLength: normalizedBody.length,
      },
      ipSummary: summarizeIp(req.ip),
    });

    return {
      template: {
        id: saved.id,
        scope: "global" as const,
        productId: null,
        enabled: body.enabled,
        bodyTemplate: normalizedBody,
        updatedByName: staff.full_name,
        updatedAt: new Date(saved.updated_at).toISOString(),
        updatedAtWib: formatDateWib(saved.updated_at, true),
      },
    };
  });

  const upsertProductAutoReply = async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply,
    productId: string,
    rawBody: { enabled: boolean; bodyTemplate: string },
    createdStatus: 200 | 201
  ) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });
    const normalizedBody = assertValidAutoReplyBody(rawBody.bodyTemplate, rawBody.enabled);

    const productRes = await deps.pool.query<{
      id: string;
      name: string;
      brand: string;
      image: string | null;
    }>(
      `SELECT id, name, brand, images_json->>0 AS image
       FROM commerce.products
       WHERE id = $1 AND deleted_at IS NULL
       LIMIT 1`,
      [productId]
    );
    const product = productRes.rows[0];
    if (!product) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    const existingRes = await deps.pool.query<{ id: string; enabled: boolean }>(
      "SELECT id, enabled FROM commerce.chat_auto_reply_templates WHERE scope = 'product' AND product_id = $1 LIMIT 1",
      [product.id]
    );
    const existing = existingRes.rows[0] ?? null;
    const id = existing?.id ?? `cat_${generateNonSequentialId(16)}`;

    const upRes = await deps.pool.query<{ id: string; updated_at: Date }>(
      `INSERT INTO commerce.chat_auto_reply_templates (
         id, scope, product_id, enabled, body_template, updated_by_staff_id, updated_at
       ) VALUES ($1, 'product', $2, $3, $4, $5, NOW())
       ON CONFLICT (product_id) WHERE scope = 'product'
       DO UPDATE SET
         enabled = EXCLUDED.enabled,
         body_template = EXCLUDED.body_template,
         updated_by_staff_id = EXCLUDED.updated_by_staff_id,
         updated_at = NOW()
       RETURNING id, updated_at`,
      [id, product.id, rawBody.enabled, normalizedBody, staff.id]
    );
    const saved = upRes.rows[0]!;

    const varsRes = await deps.pool.query<{
      colorway: string;
      stock_available: number;
      low_stock_threshold: number;
      is_active: boolean;
    }>(
      `SELECT colorway, stock_available, low_stock_threshold, is_active
       FROM commerce.product_variants
       WHERE product_id = $1 AND is_active = TRUE
       ORDER BY id ASC`,
      [product.id]
    );
    const vars = varsRes.rows.map((v) => ({
      colorway: v.colorway,
      stockAvailable: Number(v.stock_available),
      lowStockThreshold: Number(v.low_stock_threshold),
      isActive: v.is_active,
    }));

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CHAT_AUTO_REPLY_UPDATED",
      targetType: "chat_auto_reply_template",
      targetId: saved.id,
      beforeJson: existing
        ? { scope: "product", productId: product.id, enabled: existing.enabled }
        : null,
      afterJson: {
        scope: "product",
        productId: product.id,
        enabled: rawBody.enabled,
        bodyLength: normalizedBody.length,
      },
      ipSummary: summarizeIp(req.ip),
    });

    const statusCode = existing ? 200 : createdStatus;
    return reply.status(statusCode).send({
      template: {
        id: saved.id,
        scope: "product" as const,
        productId: product.id,
        productName: product.name,
        productBrand: product.brand,
        productImage: product.image,
        sampleColorway: vars[0]?.colorway ?? null,
        stockStatus: computeChatStockStatus(vars),
        enabled: rawBody.enabled,
        bodyTemplate: normalizedBody,
        updatedByName: staff.full_name,
        updatedAt: new Date(saved.updated_at).toISOString(),
        updatedAtWib: formatDateWib(saved.updated_at, true),
      },
    });
  };

  app.post("/api/ops/chats/auto-reply-templates/products", async (req, reply) => {
    const body = parseOrThrow(AutoReplyProductCreateSchema, req.body);
    return upsertProductAutoReply(req, reply, body.productId, body, 201);
  });

  app.put<{ Params: { productId: string } }>(
    "/api/ops/chats/auto-reply-templates/products/:productId",
    async (req, reply) => {
      const body = parseOrThrow(AutoReplyGlobalSchema, req.body);
      return upsertProductAutoReply(req, reply, req.params.productId, body, 200);
    }
  );

  app.delete<{ Params: { productId: string } }>(
    "/api/ops/chats/auto-reply-templates/products/:productId",
    async (req, reply) => {
      const { staff } = await deps.realm.requireStaffSession(req, reply, {
        allowedRoles: ["admin_manager", "developer"],
      });
      const delRes = await deps.pool.query<{ id: string; enabled: boolean }>(
        `DELETE FROM commerce.chat_auto_reply_templates
         WHERE scope = 'product' AND product_id = $1
         RETURNING id, enabled`,
        [req.params.productId]
      );
      const removed = delRes.rows[0];
      if (!removed) {
        throw new AppError(404, "TEMPLATE_NOT_FOUND", "Product Auto-Reply override not found.");
      }

      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "CHAT_AUTO_REPLY_DELETED",
        targetType: "chat_auto_reply_template",
        targetId: removed.id,
        beforeJson: {
          scope: "product",
          productId: req.params.productId,
          enabled: removed.enabled,
        },
        afterJson: { revertedTo: "global" },
        ipSummary: summarizeIp(req.ip),
      });

      return { deleted: true, revertedTo: "global" };
    }
  );

  app.get("/api/ops/chats/export", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply);
    const res = await deps.pool.query<{
      thread_id: string;
      customer_name: string;
      topic: string;
      order_lookup_code: string | null;
      status: string;
      assigned_staff_name: string | null;
      sender_type: string;
      sender_display_name: string;
      sender_role_label: string | null;
      body: string;
      created_at: Date;
    }>(
      `SELECT
         ct.id AS thread_id,
         u.full_name AS customer_name,
         ct.topic,
         ct.order_lookup_code,
         ct.status,
         sa.full_name AS assigned_staff_name,
         cm.sender_type,
         cm.sender_display_name,
         cm.sender_role_label,
         cm.body,
         cm.created_at
       FROM commerce.chat_threads ct
       JOIN auth_customer.users u ON u.id = ct.user_id
       LEFT JOIN auth_staff.staff_accounts sa ON sa.id = ct.assigned_staff_id
       LEFT JOIN commerce.chat_messages cm ON cm.thread_id = ct.id
       ORDER BY ct.last_message_at DESC, cm.created_at ASC
       LIMIT 2000`
    );

    const csv = buildCsv(
      [
        "thread_id",
        "customer_name",
        "topic",
        "order_lookup_code",
        "status",
        "assigned_staff",
        "sender_type",
        "sender_name",
        "sender_role",
        "message_body",
        "sent_at_wib",
      ],
      res.rows.map((r) => [
        r.thread_id,
        r.customer_name,
        r.topic,
        r.order_lookup_code ?? "",
        r.status,
        r.assigned_staff_name ?? "",
        r.sender_type ?? "",
        r.sender_display_name ?? "",
        r.sender_role_label ?? "",
        r.body ?? "",
        r.created_at ? formatDateWib(r.created_at, true) : "",
      ])
    );

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CHAT_TRANSCRIPTS_EXPORTED",
      targetType: "chat_export",
      targetId: `chat_exp_${generateNonSequentialId(16)}`,
      afterJson: { rowCount: res.rows.length },
      ipSummary: summarizeIp(req.ip),
    });

    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="aus-chat-transcripts.csv"')
      .send(csv);
  });

  app.post("/api/ops/chats", async (req, reply) => {
    const { staff } = await deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["ordinary_admin", "admin_manager"],
    });
    assertTypedConfirmation(extractTypedConfirmationToken(req), "NEW-CHAT");
    const body = parseOrThrow(CreateOpsChatSchema, req.body);

    const custRes = await deps.pool.query<{ id: string; full_name: string }>(
      "SELECT id, full_name FROM auth_customer.users WHERE id = $1 LIMIT 1",
      [body.customerId]
    );
    const customer = custRes.rows[0];
    if (!customer) {
      throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
    }

    const threadId = `cht_${generateNonSequentialId(16)}`;
    const assigneeId = body.assignedStaffId ?? staff.id;
    const roleLabel = staff.role === "admin_manager" ? "Manager" : "Staff";

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO commerce.chat_threads (
           id, user_id, topic, product_id, order_lookup_code,
           assigned_staff_id, status, last_message_at, last_activity_at
         ) VALUES ($1,$2,$3,$4,$5,$6,'waiting_customer',NOW(),NOW())`,
        [
          threadId,
          customer.id,
          body.topic,
          body.productId ?? null,
          body.orderLookupCode ?? null,
          assigneeId,
        ]
      );
      if (body.initialMessage) {
        const msgId = `chm_${generateNonSequentialId(16)}`;
        await client.query(
          `INSERT INTO commerce.chat_messages (
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label, body
           ) VALUES ($1,$2,'staff',$3,$4,$5,$6)`,
          [msgId, threadId, staff.id, staff.full_name, roleLabel, body.initialMessage]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "CHAT_CREATED_BY_STAFF",
      targetType: "chat_thread",
      targetId: threadId,
      afterJson: { topic: body.topic, assignedStaffId: assigneeId },
      ipSummary: summarizeIp(req.ip),
    });

    return reply.status(201).send({
      thread: {
        id: threadId,
        customerId: customer.id,
        customerName: customer.full_name,
        topic: body.topic,
        productId: body.productId ?? null,
        orderLookupCode: body.orderLookupCode ?? null,
        assignedStaffId: assigneeId,
        status: "waiting_customer",
      },
    });
  });

  app.get<{ Params: { threadId: string } }>("/api/ops/chats/:threadId", async (req, reply) => {
    await deps.realm.requireStaffSession(req, reply);
    const threadRes = await deps.pool.query<{
      id: string;
      user_id: string;
      customer_name: string;
      topic: string;
      product_id: string | null;
      product_name: string | null;
      product_brand: string | null;
      product_image: string | null;
      product_origin: "local" | "imported" | null;
      product_slug: string | null;
      product_pub_a: string | null;
      product_pub_b: string | null;
      product_price_idr: string | null;
      order_lookup_code: string | null;
      assigned_staff_id: string | null;
      focus_staff_id: string | null;
      focus_staff_name: string | null;
      focus_staff_role: string | null;
      unanswered_since: Date | null;
      status: string;
      last_message_at: Date;
    }>(
      `SELECT ct.id, ct.user_id, u.full_name AS customer_name, ct.topic,
              ct.product_id, p.name AS product_name, p.brand AS product_brand,
              p.images_json->>0 AS product_image, p.brand_origin AS product_origin,
              p.seo_slug AS product_slug, p.public_id_a AS product_pub_a, p.public_id_b AS product_pub_b,
              (SELECT MIN(COALESCE(pv.sale_price_idr, pv.price_idr)) FROM commerce.product_variants pv WHERE pv.product_id = p.id AND pv.is_active = TRUE)::text AS product_price_idr,
              ct.order_lookup_code, ct.assigned_staff_id,
              ct.focus_staff_id, fa.full_name AS focus_staff_name, fa.role AS focus_staff_role,
              ct.unanswered_since, ct.status, ct.last_message_at
       FROM commerce.chat_threads ct
       JOIN auth_customer.users u ON u.id = ct.user_id
       LEFT JOIN commerce.products p ON p.id = ct.product_id
       LEFT JOIN auth_staff.staff_accounts fa ON fa.id = ct.focus_staff_id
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
      sender_type: "customer" | "staff" | "auto_reply";
      sender_display_name: string;
      sender_role_label: string | null;
      is_auto_reply: boolean;
      staff_id: string | null;
      body: string;
      created_at: Date;
    }>(
      `SELECT id, sender_type, sender_display_name, sender_role_label, is_auto_reply, staff_id, body, created_at
       FROM commerce.chat_messages
       WHERE thread_id = $1
       ORDER BY created_at ASC`,
      [thread.id]
    );

    const lastMsg = msgRes.rows.at(-1);
    const isUnanswered =
      thread.status !== "resolved" &&
      thread.status !== "closed" &&
      (Boolean(thread.unanswered_since) ||
        ((lastMsg?.sender_type === "customer" || lastMsg?.sender_type === "auto_reply") &&
          (thread.status === "open" || thread.status === "waiting_customer")));

    return {
      thread: {
        id: thread.id,
        customerId: thread.user_id,
        customerName: thread.customer_name,
        topic: thread.topic,
        productId: thread.product_id,
        productName: thread.product_name,
        productBrand: thread.product_brand,
        productImage: thread.product_image,
        productPriceIdr: thread.product_price_idr ? Number(thread.product_price_idr) : null,
        productPath:
          thread.product_origin && thread.product_slug && thread.product_pub_a && thread.product_pub_b
            ? buildProductPath(thread.product_origin, thread.product_slug, thread.product_pub_a, thread.product_pub_b)
            : null,
        orderLookupCode: thread.order_lookup_code,
        assignedStaffId: thread.assigned_staff_id,
        focusStaffId: thread.focus_staff_id,
        focusStaffName: thread.focus_staff_name,
        focusStaffRole: thread.focus_staff_role,
        isUnanswered,
        unansweredSince: thread.unanswered_since ? new Date(thread.unanswered_since).toISOString() : null,
        status: thread.status,
        lastMessageAt: new Date(thread.last_message_at).toISOString(),
        lastMessageAtWib: formatDateWib(thread.last_message_at, true),
      },
      messages: msgRes.rows.map((m) => ({
        id: m.id,
        senderType: m.sender_type,
        senderDisplayName: m.sender_display_name,
        senderRoleLabel: m.sender_role_label,
        isAutoReply: Boolean(m.is_auto_reply || m.sender_type === "auto_reply"),
        staffId: m.staff_id,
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
          focus_staff_id: string | null;
          focus_staff_name: string | null;
          is_expired: boolean;
        }>(
          `SELECT ct.id, ct.user_id, ct.status, ct.focus_staff_id, fa.full_name AS focus_staff_name,
                  COALESCE(ct.last_activity_at, ct.last_message_at, ct.created_at) <= NOW() - INTERVAL '30 days' AS is_expired
           FROM commerce.chat_threads ct
           LEFT JOIN auth_staff.staff_accounts fa ON fa.id = ct.focus_staff_id
           WHERE ct.id = $1
           FOR UPDATE OF ct`,
          [thread.id]
        );
        const locked = threadCheck.rows[0];
        if (!locked) {
          throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
        }
        // Exclusive Focus Chat lock (2B): only owning admin can reply while focused
        if (locked.focus_staff_id && locked.focus_staff_id !== staff.id) {
          await client.query("ROLLBACK");
          await appendAuditLog(deps.pool, {
            actorId: staff.id,
            actorRole: staff.role,
            eventType: "CHAT_FOCUS_BLOCKED",
            targetType: "chat_thread",
            targetId: locked.id,
            afterJson: {
              focusStaffId: locked.focus_staff_id,
              attemptedAction: "reply",
              outcome: "409 Conflict",
            },
            ipSummary: summarizeIp(req.ip),
            reason: `Non-owner reply blocked; focused by ${locked.focus_staff_name ?? "another admin"}`,
          }).catch(() => undefined);
          throw new AppError(
            409,
            "CHAT_FOCUSED_BY_OTHER_ADMIN",
            `This chat is focused by ${locked.focus_staff_name ?? "another admin"} — read-only until released.`
          );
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
             id, thread_id, sender_type, sender_id, sender_display_name, sender_role_label,
             is_auto_reply, staff_id, body, created_at
           ) VALUES ($1,$2,'staff',$3,$4,$5,FALSE,$3,$6,clock_timestamp())
           RETURNING created_at`,
          [msgId, thread.id, staff.id, staff.full_name, roleLabel, body.body]
        );
        createdAt = mIns.rows[0]!.created_at;

        await client.query(
          `UPDATE commerce.chat_threads
           SET assigned_staff_id = $2,
               status = 'waiting_customer',
               unanswered_since = NULL,
               last_message_at = NOW(),
               last_activity_at = NOW()
           WHERE id = $1`,
          [thread.id, staff.id]
        );

        await appendAuditLog(client, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "CHAT_REPLIED",
          targetType: "chat_thread",
          targetId: thread.id,
          afterJson: { messageId: msgId, status: "waiting_customer", roleLabel },
          ipSummary: summarizeIp(req.ip),
        });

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

        await emitCustomerNotification(client, {
          customerId: thread.user_id,
          category: "support_chat",
          title: `Reply from ${staff.full_name} (${roleLabel})`,
          body: body.body.slice(0, 200),
          deepLinkPath: "/chat",
          entityRef: thread.id,
        });

        await client.query("COMMIT");
      } catch (err) {
        if (
          err instanceof AppError &&
          (err.code === "CHAT_CLOSED_INACTIVITY" || err.code === "CHAT_FOCUSED_BY_OTHER_ADMIN")
        ) {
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
    const hasExplicitAssignee = body.assignedStaffId !== undefined;
    const hasFocusMode = body.focusMode !== undefined;
    const hasReassignFocus = body.reassignFocusStaffId !== undefined;

    const beforeRes = await deps.pool.query<{
      id: string;
      status: string;
      assigned_staff_id: string | null;
      focus_staff_id: string | null;
      focus_staff_name: string | null;
    }>(
      `SELECT ct.id, ct.status, ct.assigned_staff_id, ct.focus_staff_id, fa.full_name AS focus_staff_name
       FROM commerce.chat_threads ct
       LEFT JOIN auth_staff.staff_accounts fa ON fa.id = ct.focus_staff_id
       WHERE ct.id = $1 LIMIT 1`,
      [req.params.threadId]
    );
    const before = beforeRes.rows[0];
    if (!before) {
      throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
    }

    const ipSummary = summarizeIp(req.ip);

    // Admin Manager-only explicit focus reassignment (audited as CHAT_FOCUS_REASSIGNED)
    if (hasReassignFocus) {
      if (staff.role !== "admin_manager") {
        throw new AppError(
          403,
          "ADMIN_MANAGER_ONLY",
          "Only an Admin Manager can reassign a focused chat."
        );
      }
      assertTypedConfirmation(extractTypedConfirmationToken(req), "REASSIGN-FOCUS");
      const targetId = body.reassignFocusStaffId ?? null;
      let targetName: string | null = null;
      if (targetId) {
        const tRes = await deps.pool.query<{ id: string; full_name: string }>(
          `SELECT id, full_name FROM auth_staff.staff_accounts
           WHERE id = $1 AND status = 'active' AND role IN ('ordinary_admin', 'admin_manager')
           LIMIT 1`,
          [targetId]
        );
        if (!tRes.rows[0]) {
          throw new AppError(404, "STAFF_NOT_FOUND", "Target staff member not found or ineligible.");
        }
        targetName = tRes.rows[0].full_name;
      }

      const reassignedRes = await deps.pool.query<{
        id: string;
        status: string;
        assigned_staff_id: string | null;
        focus_staff_id: string | null;
      }>(
        `UPDATE commerce.chat_threads
         SET focus_staff_id = $2,
             assigned_staff_id = COALESCE($2, assigned_staff_id)
         WHERE id = $1
         RETURNING id, status, assigned_staff_id, focus_staff_id`,
        [before.id, targetId]
      );
      const reassigned = reassignedRes.rows[0]!;
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "CHAT_FOCUS_REASSIGNED",
        targetType: "chat_thread",
        targetId: reassigned.id,
        beforeJson: { focusStaffId: before.focus_staff_id, focusStaffName: before.focus_staff_name },
        afterJson: { focusStaffId: reassigned.focus_staff_id, focusStaffName: targetName },
        ipSummary,
      });
      return {
        thread: {
          ...reassigned,
          focus_staff_name: targetName,
        },
      };
    }

    // Atomic exclusive Focus Chat lock (2B / FR-1100-15): non-owners cannot mutate status, assignee, or focus
    const client = await deps.pool.connect();
    let updated: {
      id: string;
      status: string;
      assigned_staff_id: string | null;
      focus_staff_id: string | null;
    };
    try {
      await client.query("BEGIN");
      const lockRes = await client.query<{
        id: string;
        status: string;
        assigned_staff_id: string | null;
        focus_staff_id: string | null;
        focus_staff_name: string | null;
      }>(
        `SELECT ct.id, ct.status, ct.assigned_staff_id, ct.focus_staff_id, fa.full_name AS focus_staff_name
         FROM commerce.chat_threads ct
         LEFT JOIN auth_staff.staff_accounts fa ON fa.id = ct.focus_staff_id
         WHERE ct.id = $1
         FOR UPDATE OF ct`,
        [req.params.threadId]
      );
      const locked = lockRes.rows[0];
      if (!locked) {
        await client.query("ROLLBACK");
        throw new AppError(404, "CHAT_THREAD_NOT_FOUND", "Chat thread not found");
      }
      if (locked.focus_staff_id && locked.focus_staff_id !== staff.id) {
        await client.query("ROLLBACK");
        await appendAuditLog(deps.pool, {
          actorId: staff.id,
          actorRole: staff.role,
          eventType: "CHAT_FOCUS_BLOCKED",
          targetType: "chat_thread",
          targetId: locked.id,
          afterJson: {
            focusStaffId: locked.focus_staff_id,
            attemptedAction: hasFocusMode ? "toggle_focus" : body.status ? "status_update" : "mutate",
            outcome: "409 Conflict",
          },
          ipSummary: summarizeIp(req.ip),
          reason: `Non-owner update blocked; focused by ${locked.focus_staff_name ?? "another admin"}`,
        }).catch(() => undefined);
        throw new AppError(
          409,
          "CHAT_FOCUSED_BY_OTHER_ADMIN",
          `This chat is focused by ${locked.focus_staff_name ?? "another admin"} — read-only until released.`
        );
      }

      const res = await client.query<{
        id: string;
        status: string;
        assigned_staff_id: string | null;
        focus_staff_id: string | null;
      }>(
        `UPDATE commerce.chat_threads
         SET status = COALESCE($2, status),
             assigned_staff_id = CASE
               WHEN $3::boolean THEN $4
               WHEN $5::boolean AND $6::boolean THEN $4
               WHEN $7::boolean THEN $8
               ELSE assigned_staff_id
             END,
             focus_staff_id = CASE
               WHEN $5::boolean AND $6::boolean THEN $4
               WHEN $5::boolean AND NOT $6::boolean THEN NULL
               ELSE focus_staff_id
             END
         WHERE id = $1
         RETURNING id, status, assigned_staff_id, focus_staff_id`,
        [
          req.params.threadId,
          body.status ?? null,
          Boolean(body.assignToSelf),
          staff.id,
          hasFocusMode,
          Boolean(body.focusMode),
          hasExplicitAssignee,
          body.assignedStaffId ?? null,
        ]
      );
      updated = res.rows[0]!;
      await client.query("COMMIT");
    } catch (err) {
      if (!(err instanceof AppError)) {
        await client.query("ROLLBACK").catch(() => undefined);
      }
      throw err;
    } finally {
      client.release();
    }

    if (hasFocusMode) {
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: body.focusMode ? "CHAT_FOCUSED" : "CHAT_UNFOCUSED",
        targetType: "chat_thread",
        targetId: updated.id,
        beforeJson: { focusStaffId: before.focus_staff_id },
        afterJson: { focusStaffId: updated.focus_staff_id },
        ipSummary,
      });
    } else if (body.status && body.status !== before.status) {
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "CHAT_STATUS_UPDATED",
        targetType: "chat_thread",
        targetId: updated.id,
        beforeJson: { status: before.status },
        afterJson: { status: updated.status },
        ipSummary,
      });
    } else if (Boolean(body.assignToSelf) || hasExplicitAssignee) {
      await appendAuditLog(deps.pool, {
        actorId: staff.id,
        actorRole: staff.role,
        eventType: "CHAT_CLAIMED",
        targetType: "chat_thread",
        targetId: updated.id,
        beforeJson: { assignedStaffId: before.assigned_staff_id },
        afterJson: { assignedStaffId: updated.assigned_staff_id },
        ipSummary,
      });
    }

    return { thread: updated };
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
