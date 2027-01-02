import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  AppError,
  generateLookupCode,
  generateNonSequentialId,
  readPrivateWebp,
  saveTicketEvidenceWebp,
  summarizeIp,
  TICKET_EVIDENCE_MAX_BYTES,
  TICKET_EVIDENCE_MAX_FILES,
  type IRateLimitStoreAdapter,
  type IStorageAdapter,
  type StoredTicketEvidence,
} from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";
import { parseTicketsListQuery } from "../list-filters.js";

const FaqCategorySchema = z.enum([
  "all",
  "sizing",
  "orders_shipping",
  "payments_coupons",
  "returns_exchanges",
  "account_security",
]);

const FaqQuerySchema = z.object({
  category: FaqCategorySchema.default("all"),
  q: z.string().trim().max(80).optional(),
});

const TICKET_CATEGORIES = [
  "order_problem",
  "shipping_delivery",
  "product_quality",
  "product_defect",
  "product_problem",
  "size_exchange",
  "account",
  "other",
  // Legacy v1.0 categories kept accepted for compatibility
  "sizing",
  "orders_shipping",
  "payments_coupons",
  "returns_exchanges",
  "account_security",
] as const;

const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const ALLOWED_UPLOAD_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/octet-stream",
]);

function computeExchangeEligibility(
  status: string | null,
  deliveredAt: Date | null
): { exchangeEligible: boolean; exchangeEligibilityReason: string } {
  if (status === "delivered" || status === "completed") {
    if (!deliveredAt) {
      return {
        exchangeEligible: true,
        exchangeEligibilityReason: "Eligible for size exchange (keep shoes unworn with tags)",
      };
    }
    const elapsed = Date.now() - deliveredAt.getTime();
    if (elapsed <= RETURN_WINDOW_MS) {
      const daysLeft = Math.max(1, Math.ceil((RETURN_WINDOW_MS - elapsed) / (24 * 60 * 60 * 1000)));
      return {
        exchangeEligible: true,
        exchangeEligibilityReason: `Eligible for size exchange · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left in window`,
      };
    }
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "7-day exchange window has passed — you can still ask our team for help",
    };
  }
  if (status === "shipped") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Order is in transit — size exchange unlocks after delivery",
    };
  }
  if (status === "paid" || status === "packing") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Order is being prepared — contact us before dispatch if you need changes",
    };
  }
  if (status === "pending_payment") {
    return {
      exchangeEligible: false,
      exchangeEligibilityReason: "Awaiting payment — complete or cancel before requesting an exchange",
    };
  }
  return {
    exchangeEligible: false,
    exchangeEligibilityReason: "This order is closed for size exchange",
  };
}

function getCustomerStatusMeta(status: string): {
  customerStatus: "open" | "in_progress" | "resolved";
  isFinalized: boolean;
  repliesAllowed: boolean;
} {
  const isFinalized = status === "resolved" || status === "closed";
  return {
    customerStatus: isFinalized
      ? "resolved"
      : status === "in_progress"
        ? "in_progress"
        : "open",
    isFinalized,
    repliesAllowed: !isFinalized,
  };
}

function assertAllowedUploadMime(mimetype: string | undefined): void {
  if (!mimetype) return;
  const clean = mimetype.split(";")[0]?.trim().toLowerCase() ?? "";
  if (clean && !ALLOWED_UPLOAD_MIMES.has(clean)) {
    throw new AppError(
      415,
      "UNSUPPORTED_FILE_TYPE",
      "Only valid JPG, PNG, or WebP images are accepted as ticket evidence"
    );
  }
}

async function parseTicketMultipart(
  req: import("fastify").FastifyRequest,
  maxFiles: number
): Promise<{
  fields: Record<string, unknown>;
  files: Array<{ buffer: Buffer; originalFilename?: string; declaredMimeType?: string }>;
}> {
  const fields: Record<string, unknown> = {};
  const files: Array<{ buffer: Buffer; originalFilename?: string; declaredMimeType?: string }> = [];

  if (req.isMultipart()) {
    for await (const part of req.parts()) {
      if (part.type === "file") {
        if (files.length >= maxFiles) {
          await part.toBuffer().catch(() => undefined);
          throw new AppError(
            400,
            "TOO_MANY_ATTACHMENTS",
            `Maximum ${TICKET_EVIDENCE_MAX_FILES} evidence images allowed per ticket`
          );
        }
        assertAllowedUploadMime(part.mimetype);
        let buf: Buffer;
        try {
          buf = await part.toBuffer();
        } catch {
          throw new AppError(413, "FILE_TOO_LARGE", "Each evidence image must be 5 MB or smaller");
        }
        if (part.file.truncated || buf.length > TICKET_EVIDENCE_MAX_BYTES) {
          throw new AppError(413, "FILE_TOO_LARGE", "Each evidence image must be 5 MB or smaller");
        }
        files.push({
          buffer: buf,
          originalFilename: part.filename,
          declaredMimeType: part.mimetype,
        });
      } else {
        fields[part.fieldname] = part.value;
      }
    }
  } else if (req.body && typeof req.body === "object") {
    Object.assign(fields, req.body);
  }

  return { fields, files };
}

const TicketRatingSchema = z.object({
  score: z.number().int().min(1).max(5),
});

const TicketCreateSchema = z.object({
  category: z.enum(TICKET_CATEGORIES),
  orderId: z.string().trim().min(1).max(80).optional(),
  orderLookupCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,8}-[A-Z0-9]{3,12}$/, "Expected lookup code like AUS-8K4P2M")
    .optional(),
  subject: z.string().trim().min(5).max(120),
  message: z.string().trim().min(15).max(2000),
});

const TicketReplySchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

const TicketCodeParamSchema = z.object({
  ticketCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TKT-[A-Z0-9]{6}$/, "Invalid ticket code"),
});

interface FaqItem {
  id: string;
  category: Exclude<z.infer<typeof FaqCategorySchema>, "all">;
  question: string;
  answer: string;
}

const HELP_FAQS: FaqItem[] = [
  {
    id: "faq_sizing_1",
    category: "sizing",
    question: "How do I convert between EU, US, UK, and CM shoe sizes?",
    answer:
      "Measure your heel-to-toe length in centimeters standing against a wall, then add 0.5 cm for everyday socks. Use the Size Guide modal on every Product Detail page to compare EU (primary), US, UK, and CM equivalents.",
  },
  {
    id: "faq_ship_1",
    category: "orders_shipping",
    question: "Which Indonesian couriers do you ship with and how long is delivery?",
    answer:
      "We ship nationwide from Jakarta using JNE (REG/YES), SiCepat (REG/BEST), J&T Express (EZ), and AnterAja (Regular/Next Day). Estimated arrival is 1–4 business days depending on province.",
  },
  {
    id: "faq_pay_1",
    category: "payments_coupons",
    question: "What happens if my 30-minute payment window expires?",
    answer:
      "Each checkout atomically reserves your shoe size for 30 minutes. If unpaid after 30 minutes, the order automatically cancels and both stock and any applied coupon quota return to the catalog.",
  },
  {
    id: "faq_pay_2",
    category: "payments_coupons",
    question: "Can I stack multiple discount coupons on one order?",
    answer:
      "No. Only one coupon may be applied per order. Applying a new valid coupon replaces the previous one.",
  },
  {
    id: "faq_ret_1",
    category: "returns_exchanges",
    question: "Can I exchange shoe sizes if the pair does not fit?",
    answer:
      "Yes. Request a size exchange or refund within 7 days of delivery from your Order Detail page. Shoes must be unworn in the original box with proof photos attached.",
  },
  {
    id: "faq_sec_1",
    category: "account_security",
    question: "Why did I receive an Email OTP check after entering my 6-digit PIN?",
    answer:
      "For your safety, accounts inactive for 30 days or more trigger a dormant-account Email OTP double verification before issuing a fresh session.",
  },
];

interface TicketListRow {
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
  in_progress_at: Date | null;
  resolved_at: Date | null;
  closed_at: Date | null;
  assignee_display_name: string | null;
  rating_score: number | null;
  rated_at: Date | null;
  linked_return_id?: string | null;
  linked_return_code?: string | null;
  linked_return_status?: string | null;
  attachment_count: number;
  message_count: number;
}

interface AttachmentRow {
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

function serializeAttachment(ticketCode: string, a: AttachmentRow) {
  return {
    id: a.id,
    originalName: a.original_name_sanitized,
    mimeType: a.mime_type,
    sizeBytes: a.size_bytes,
    width: a.width,
    height: a.height,
    url: `/api/store/tickets/${encodeURIComponent(ticketCode)}/attachments/${encodeURIComponent(a.id)}`,
    createdAt: a.created_at.toISOString(),
  };
}

export async function registerHelpRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    realm: CustomerAuthRealm;
    rateLimiter: IRateLimitStoreAdapter;
    storage: IStorageAdapter;
  }
): Promise<void> {
  // FR-14: Public searchable/filterable Help & FAQ directory
  app.get("/api/store/help/faqs", async (req, reply) => {
    const ip = summarizeIp(req.ip);
    const limit = await deps.rateLimiter.consume(`rl:faq:${ip}`, 120, 60);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "FAQ rate limit exceeded");
    }

    const parsed = FaqQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid FAQ filter");
    }
    const qLower = parsed.data.q?.toLowerCase() ?? "";
    const faqs = HELP_FAQS.filter((item) => {
      if (parsed.data.category !== "all" && item.category !== parsed.data.category) return false;
      if (
        qLower &&
        !item.question.toLowerCase().includes(qLower) &&
        !item.answer.toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return true;
    });

    return {
      faqs,
      supportHoursWib: "Monday–Sunday, 09:00–21:00 WIB",
    };
  });

  // Shared helper to list customer's tickets with multi-select status/category filter & pagination
  async function listCustomerTickets(
    userId: string,
    filters: {
      statuses: Array<"open" | "in_progress" | "resolved" | "closed">;
      categories: string[];
      page: number;
      pageSize: number;
    }
  ) {
    const res = await deps.pool.query<TicketListRow>(
      `SELECT
         st.id, st.ticket_code, st.category, st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at,
         st.in_progress_at, st.resolved_at, st.closed_at,
         st.assignee_display_name, st.rating_score, st.rated_at,
         st.linked_return_id, r.return_code AS linked_return_code, r.status AS linked_return_status,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_attachments a WHERE a.ticket_id = st.id) AS attachment_count,
         (SELECT COUNT(*)::int FROM commerce.support_ticket_messages m WHERE m.ticket_id = st.id AND COALESCE(m.is_internal, FALSE) = FALSE) AS message_count
       FROM commerce.support_tickets st
       LEFT JOIN commerce.return_exchange_requests r ON r.id = st.linked_return_id
       WHERE st.user_id = $1
       ORDER BY st.created_at DESC`,
      [userId]
    );

    const byStatus: Record<string, number> = { open: 0, in_progress: 0, resolved: 0 };
    const byCategory: Record<string, number> = {};
    for (const r of res.rows) {
      const meta = getCustomerStatusMeta(r.status);
      byStatus[meta.customerStatus] = (byStatus[meta.customerStatus] ?? 0) + 1;
      byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    }

    const filteredRows = res.rows.filter((r) => {
      if (filters.statuses.length > 0) {
        const meta = getCustomerStatusMeta(r.status);
        const matchStatus = filters.statuses.some((st) =>
          st === "resolved" || st === "closed"
            ? r.status === st || meta.customerStatus === "resolved"
            : r.status === st
        );
        if (!matchStatus) return false;
      }
      if (filters.categories.length > 0 && !filters.categories.includes(r.category)) {
        return false;
      }
      return true;
    });

    const total = filteredRows.length;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const safePage = Math.min(Math.max(1, filters.page), totalPages);
    const start = (safePage - 1) * filters.pageSize;
    const pageRows = filteredRows.slice(start, start + filters.pageSize);

    const ticketIds = pageRows.map((r) => r.id);
    const attachmentsByTicket = new Map<string, AttachmentRow[]>();
    if (ticketIds.length > 0) {
      const attRes = await deps.pool.query<AttachmentRow>(
        `SELECT id, ticket_id, message_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at
         FROM commerce.support_ticket_attachments
         WHERE ticket_id = ANY($1::text[])
         ORDER BY created_at ASC`,
        [ticketIds]
      );
      for (const a of attRes.rows) {
        const list = attachmentsByTicket.get(a.ticket_id) ?? [];
        list.push(a);
        attachmentsByTicket.set(a.ticket_id, list);
      }
    }

    const tickets = pageRows.map((r) => {
      const meta = getCustomerStatusMeta(r.status);
      return {
        id: r.id,
        ticketCode: r.ticket_code,
        category: r.category,
        orderId: r.order_id,
        orderLookupCode: r.order_lookup_code,
        subject: r.subject,
        message: r.message,
        status: r.status,
        ...meta,
        handledByName: r.assignee_display_name ?? null,
        ratingScore: r.rating_score ?? null,
        ratedAt: r.rated_at ? r.rated_at.toISOString() : null,
        attachmentCount: r.attachment_count,
        messageCount: r.message_count,
        attachments: (attachmentsByTicket.get(r.id) ?? []).map((a) =>
          serializeAttachment(r.ticket_code, a)
        ),
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
        inProgressAt: r.in_progress_at ? r.in_progress_at.toISOString() : null,
        resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
        closedAt: r.closed_at ? r.closed_at.toISOString() : null,
        linkedReturnId: r.linked_return_id ?? null,
        linkedReturnCode: r.linked_return_code ?? null,
        linkedReturnStatus: r.linked_return_status ?? null,
      };
    });

    return {
      tickets,
      pagination: {
        page: safePage,
        pageSize: filters.pageSize,
        total,
        totalPages,
      },
      counts: {
        all: res.rows.length,
        byStatus,
        byCategory,
      },
    };
  }

  // Shared helper to create ticket (JSON or multipart/form-data) with Anti-IDOR order ownership check + private WebP conversion
  async function createTicketInternal(
    user: { id: string; full_name: string },
    rawFields: Record<string, unknown>,
    files: Array<{ buffer: Buffer; originalFilename?: string }>
  ) {
    if (files.length > TICKET_EVIDENCE_MAX_FILES) {
      throw new AppError(
        400,
        "TOO_MANY_ATTACHMENTS",
        `You can attach up to ${TICKET_EVIDENCE_MAX_FILES} JPG, PNG, or WebP images per ticket`
      );
    }

    const rawOrderLookup =
      typeof rawFields.orderLookupCode === "string" && rawFields.orderLookupCode.trim()
        ? rawFields.orderLookupCode.trim()
        : typeof rawFields.orderCode === "string" && rawFields.orderCode.trim()
          ? rawFields.orderCode.trim()
          : undefined;
    const rawMessage =
      typeof rawFields.message === "string"
        ? rawFields.message
        : typeof rawFields.description === "string"
          ? rawFields.description
          : undefined;

    const parsed = TicketCreateSchema.safeParse({
      category: rawFields.category,
      orderId: typeof rawFields.orderId === "string" && rawFields.orderId.trim() ? rawFields.orderId.trim() : undefined,
      orderLookupCode: rawOrderLookup,
      subject: rawFields.subject,
      message: rawMessage,
    });
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid support ticket"
      );
    }

    // Anti-IDOR ownership verification for optional linked order
    let resolvedOrderId: string | null = null;
    let resolvedOrderCode: string | null = null;
    if (parsed.data.orderId) {
      const ordRes = await deps.pool.query<{ id: string; lookup_code: string }>(
        `SELECT id, lookup_code FROM commerce.orders
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [parsed.data.orderId, user.id]
      );
      if (!ordRes.rows[0]) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Selected order was not found on your account");
      }
      resolvedOrderId = ordRes.rows[0].id;
      resolvedOrderCode = ordRes.rows[0].lookup_code;
    } else if (parsed.data.orderLookupCode) {
      const ordRes = await deps.pool.query<{ id: string; lookup_code: string }>(
        `SELECT id, lookup_code FROM commerce.orders
         WHERE lookup_code = $1 AND user_id = $2
         LIMIT 1`,
        [parsed.data.orderLookupCode, user.id]
      );
      if (!ordRes.rows[0]) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order code was not found on your account");
      }
      resolvedOrderId = ordRes.rows[0].id;
      resolvedOrderCode = ordRes.rows[0].lookup_code;
    }

    // Transcode all accepted JPG/PNG files to EXIF-stripped WebP on private volume BEFORE DB insert
    const storedEvidence: StoredTicketEvidence[] = [];
    try {
      for (const file of files) {
        const stored = await saveTicketEvidenceWebp(deps.storage, file);
        storedEvidence.push(stored);
      }

      const id = `tkt_${generateNonSequentialId(16)}`;
      const ticketCode = generateLookupCode("TKT", 6);
      const defaultPriority = "none";
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const ins = await client.query<{
          id: string;
          ticket_code: string;
          category: string;
          priority: string;
          order_id: string | null;
          order_lookup_code: string | null;
          subject: string;
          message: string;
          status: string;
          created_at: Date;
          updated_at: Date;
        }>(
          `INSERT INTO commerce.support_tickets (
             id, ticket_code, user_id, category, priority, order_id, order_lookup_code, subject, message, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'open')
           RETURNING id, ticket_code, category, priority, order_id, order_lookup_code, subject, message, status, created_at, updated_at`,
          [
            id,
            ticketCode,
            user.id,
            parsed.data.category,
            defaultPriority,
            resolvedOrderId,
            resolvedOrderCode,
            parsed.data.subject,
            parsed.data.message,
          ]
        );
        const row = ins.rows[0]!;

        const savedAttachments: AttachmentRow[] = [];
        for (const ev of storedEvidence) {
          const attId = `tka_${generateNonSequentialId(16)}`;
          const aIns = await client.query<AttachmentRow>(
            `INSERT INTO commerce.support_ticket_attachments (
               id, ticket_id, storage_key, original_name_sanitized, mime_type, size_bytes, width, height
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             RETURNING id, ticket_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at`,
            [
              attId,
              row.id,
              ev.storageKey,
              ev.originalNameSanitized,
              ev.mimeType,
              ev.sizeBytes,
              ev.width,
              ev.height,
            ]
          );
          savedAttachments.push(aIns.rows[0]!);
        }

        await client.query("COMMIT");
        return {
          id: row.id,
          ticketCode: row.ticket_code,
          category: row.category,
          priority: row.priority,
          orderId: row.order_id,
          orderLookupCode: row.order_lookup_code,
          subject: row.subject,
          message: row.message,
          status: row.status,
          ...getCustomerStatusMeta(row.status),
          handledByName: null,
          ratingScore: null,
          ratedAt: null,
          attachmentCount: savedAttachments.length,
          attachments: savedAttachments.map((a) => serializeAttachment(row.ticket_code, a)),
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
          inProgressAt: null,
          resolvedAt: null,
          closedAt: null,
        };
      } catch (dbErr) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw dbErr;
      } finally {
        client.release();
      }
    } catch (err) {
      // Remove any newly written private WebP files on validation/DB failure
      await Promise.allSettled(
        storedEvidence.map((ev) => deps.storage.deleteFile(ev.storageKey))
      );
      throw err;
    }
  }

  const validTicketCategories = new Set<string>(TICKET_CATEGORIES);

  // v1.4.0 Wave 3 (#9, #10) + v1.13.0 Wave 4a: Customer Support Tickets API (multi-select + 10/page pagination)
  app.get("/api/store/tickets", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const filters = parseTicketsListQuery(
      (req.query ?? {}) as Record<string, unknown>,
      validTicketCategories
    );
    return listCustomerTickets(user.id, filters);
  });

  // Customer orders for ticket linking (defaults to delivered/completed; ?includeAll=true returns all owned orders)
  app.get("/api/store/tickets/eligible-orders", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const qParsed = z
      .object({ includeAll: z.enum(["true", "false"]).optional() })
      .safeParse(req.query ?? {});
    const includeAll = qParsed.success && qParsed.data.includeAll === "true";

    const res = await deps.pool.query<{
      id: string;
      order_token: string;
      lookup_code: string;
      status: string;
      total_payment_idr: string;
      delivered_at: Date | null;
      created_at: Date;
      courier_name_snapshot: string | null;
      courier_tier_snapshot: string | null;
      item_count: number;
      primary_product_name: string | null;
      primary_product_image: string | null;
      primary_size_eu: string | number | null;
      primary_qty: number | null;
    }>(
      `SELECT
         o.id, o.order_token, o.lookup_code, o.status, o.total_payment_idr,
         o.delivered_at, o.created_at, o.courier_name_snapshot, o.courier_tier_snapshot,
         (SELECT COALESCE(SUM(oi.quantity), 0)::int FROM commerce.order_items oi WHERE oi.order_id = o.id) AS item_count,
         first_item.product_name_snapshot AS primary_product_name,
         first_item.first_image AS primary_product_image,
         first_item.size_eu_snapshot AS primary_size_eu,
         first_item.quantity AS primary_qty
       FROM commerce.orders o
       LEFT JOIN LATERAL (
         SELECT oi.product_name_snapshot, oi.size_eu_snapshot, oi.quantity, p.images_json->>0 AS first_image
         FROM commerce.order_items oi
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE oi.order_id = o.id
         ORDER BY oi.id ASC
         LIMIT 1
       ) first_item ON TRUE
       WHERE o.user_id = $1
         ${includeAll ? "" : "AND o.status IN ('delivered', 'completed')"}
       ORDER BY COALESCE(o.delivered_at, o.created_at) DESC
       LIMIT ${includeAll ? 50 : 30}`,
      [user.id]
    );

    return {
      orders: res.rows.map((r) => {
        const elig = computeExchangeEligibility(r.status, r.delivered_at);
        return {
          id: r.id,
          orderToken: r.order_token,
          lookupCode: r.lookup_code,
          status: r.status,
          totalPaymentIdr: Number(r.total_payment_idr),
          deliveredAt: r.delivered_at ? r.delivered_at.toISOString() : null,
          createdAt: r.created_at.toISOString(),
          courierName: r.courier_name_snapshot
            ? [r.courier_name_snapshot, r.courier_tier_snapshot].filter(Boolean).join(" ")
            : null,
          courierTier: r.courier_tier_snapshot ?? null,
          itemCount: r.item_count,
          primaryProductName: r.primary_product_name ?? "Sneaker Order",
          primaryProductImage: r.primary_product_image ?? null,
          primarySizeEu: r.primary_size_eu !== null ? Number(r.primary_size_eu) : null,
          primaryQty: r.primary_qty ?? Math.max(1, r.item_count),
          ...elig,
        };
      }),
    };
  });

  app.get<{ Params: { ticketCode: string } }>("/api/store/tickets/:ticketCode", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const paramParsed = TicketCodeParamSchema.safeParse(req.params);
    if (!paramParsed.success) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }

    const tRes = await deps.pool.query<{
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
      in_progress_at: Date | null;
      resolved_at: Date | null;
      closed_at: Date | null;
      assignee_display_name: string | null;
      rating_score: number | null;
      rated_at: Date | null;
      linked_return_id: string | null;
      linked_return_code: string | null;
      linked_return_status: string | null;
      order_token: string | null;
      order_status: string | null;
      order_total_idr: string | null;
      order_delivered_at: Date | null;
      order_created_at: Date | null;
      order_courier_name: string | null;
      order_courier_tier: string | null;
      primary_product_name: string | null;
      primary_product_image: string | null;
      primary_size_eu: string | number | null;
      primary_qty: number | null;
    }>(
      `SELECT
         st.id, st.ticket_code, st.category, st.order_id, st.order_lookup_code,
         st.subject, st.message, st.status, st.created_at, st.updated_at,
         st.in_progress_at, st.resolved_at, st.closed_at,
         st.assignee_display_name, st.rating_score, st.rated_at,
         st.linked_return_id, r.return_code AS linked_return_code, r.status AS linked_return_status,
         o.order_token AS order_token, o.status AS order_status, o.total_payment_idr AS order_total_idr,
         o.delivered_at AS order_delivered_at, o.created_at AS order_created_at,
         o.courier_name_snapshot AS order_courier_name, o.courier_tier_snapshot AS order_courier_tier,
         first_item.product_name_snapshot AS primary_product_name,
         first_item.first_image AS primary_product_image,
         first_item.size_eu_snapshot AS primary_size_eu,
         first_item.quantity AS primary_qty
       FROM commerce.support_tickets st
       LEFT JOIN commerce.orders o ON o.id = st.order_id AND o.user_id = $2
       LEFT JOIN LATERAL (
         SELECT oi.product_name_snapshot, oi.size_eu_snapshot, oi.quantity, p.images_json->>0 AS first_image
         FROM commerce.order_items oi
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE oi.order_id = o.id
         ORDER BY oi.id ASC
         LIMIT 1
       ) first_item ON TRUE
       LEFT JOIN commerce.return_exchange_requests r ON r.id = st.linked_return_id
       WHERE st.ticket_code = $1 AND st.user_id = $2
       LIMIT 1`,
      [paramParsed.data.ticketCode, user.id]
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
         WHERE ticket_id = $1 AND COALESCE(is_internal, FALSE) = FALSE
         ORDER BY created_at ASC`,
        [row.id]
      ),
      deps.pool.query<AttachmentRow>(
        `SELECT id, ticket_id, message_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at
         FROM commerce.support_ticket_attachments
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [row.id]
      ),
    ]);

    const attByMsg = new Map<string, ReturnType<typeof serializeAttachment>[]>();
    const serializedAllAtts = attRes.rows.map((a) => {
      const s = serializeAttachment(row.ticket_code, a);
      if (a.message_id) {
        const list = attByMsg.get(a.message_id) ?? [];
        list.push(s);
        attByMsg.set(a.message_id, list);
      }
      return s;
    });

    const initialAttachments = attRes.rows
      .filter((a) => !a.message_id)
      .map((a) => serializeAttachment(row.ticket_code, a));

    const meta = getCustomerStatusMeta(row.status);
    const linkedElig = computeExchangeEligibility(row.order_status, row.order_delivered_at);
    const lastStaffName =
      [...msgRes.rows].reverse().find((m) => m.sender_role === "staff")?.sender_display_name ?? null;

    return {
      ticket: {
        id: row.id,
        ticketCode: row.ticket_code,
        category: row.category,
        orderId: row.order_id,
        orderLookupCode: row.order_lookup_code,
        linkedOrder: row.order_lookup_code
          ? {
              id: row.order_id,
              orderToken: row.order_token,
              lookupCode: row.order_lookup_code,
              status: row.order_status,
              totalPaymentIdr: row.order_total_idr ? Number(row.order_total_idr) : null,
              deliveredAt: row.order_delivered_at ? row.order_delivered_at.toISOString() : null,
              createdAt: row.order_created_at ? row.order_created_at.toISOString() : null,
              courierName: row.order_courier_name
                ? [row.order_courier_name, row.order_courier_tier].filter(Boolean).join(" ")
                : null,
              courierTier: row.order_courier_tier ?? null,
              primaryProductName: row.primary_product_name ?? "Sneaker Order",
              primaryProductImage: row.primary_product_image ?? null,
              primarySizeEu: row.primary_size_eu !== null ? Number(row.primary_size_eu) : null,
              primaryQty: row.primary_qty ?? 1,
              ...linkedElig,
            }
          : null,
        subject: row.subject,
        message: row.message,
        status: row.status,
        ...meta,
        handledByName: row.assignee_display_name ?? lastStaffName ?? null,
        ratingScore: row.rating_score ?? null,
        ratedAt: row.rated_at ? row.rated_at.toISOString() : null,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        inProgressAt: row.in_progress_at ? row.in_progress_at.toISOString() : null,
        resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
        closedAt: row.closed_at ? row.closed_at.toISOString() : null,
        linkedReturnId: row.linked_return_id ?? null,
        linkedReturnCode: row.linked_return_code ?? null,
        linkedReturnStatus: row.linked_return_status ?? null,
        messages: msgRes.rows.map((m) => ({
          id: m.id,
          senderRole: m.sender_role,
          senderDisplayName: m.sender_display_name,
          body: m.body,
          attachments: attByMsg.get(m.id) ?? [],
          createdAt: m.created_at.toISOString(),
        })),
        initialAttachments,
        attachments: serializedAllAtts,
      },
    };
  });

  app.post("/api/store/tickets", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const limit = await deps.rateLimiter.consume(`rl:tkt:${user.id}`, 10, 3600);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many support tickets submitted this hour");
    }

    const { fields, files } = await parseTicketMultipart(req, TICKET_EVIDENCE_MAX_FILES);
    const ticket = await createTicketInternal(user, fields, files);
    return reply.status(201).send(ticket);
  });

  async function handleCustomerTicketReply(
    req: import("fastify").FastifyRequest<{ Params: { ticketCode: string } }>,
    reply: import("fastify").FastifyReply
  ) {
    const { user } = await deps.realm.requireCustomerSession(req);
    const paramParsed = TicketCodeParamSchema.safeParse(req.params);
    if (!paramParsed.success) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }

    const { fields, files } = await parseTicketMultipart(req, TICKET_EVIDENCE_MAX_FILES);
    const parsed = TicketReplySchema.safeParse({
      body: fields.body ?? fields.message,
    });
    if (!parsed.success) {
      throw new AppError(422, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Message cannot be empty");
    }

    const tRes = await deps.pool.query<{ id: string; ticket_code: string; status: string }>(
      `SELECT id, ticket_code, status FROM commerce.support_tickets
       WHERE ticket_code = $1 AND user_id = $2
       LIMIT 1`,
      [paramParsed.data.ticketCode, user.id]
    );
    const ticket = tRes.rows[0];
    if (!ticket) {
      throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
    }
    if (ticket.status === "resolved" || ticket.status === "closed") {
      throw new AppError(
        409,
        "TICKET_CLOSED",
        "This ticket is resolved — replies are disabled."
      );
    }

    if (files.length > 0) {
      const cntRes = await deps.pool.query<{ cnt: number }>(
        "SELECT COUNT(*)::int AS cnt FROM commerce.support_ticket_attachments WHERE ticket_id = $1",
        [ticket.id]
      );
      const existingCount = cntRes.rows[0]?.cnt ?? 0;
      if (existingCount + files.length > TICKET_EVIDENCE_MAX_FILES) {
        throw new AppError(
          400,
          "TOO_MANY_ATTACHMENTS",
          `Maximum ${TICKET_EVIDENCE_MAX_FILES} evidence images allowed per ticket`
        );
      }
    }

    const storedEvidence: StoredTicketEvidence[] = [];
    try {
      for (const file of files) {
        storedEvidence.push(await saveTicketEvidenceWebp(deps.storage, file));
      }

      const msgId = `tkm_${generateNonSequentialId(16)}`;
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        const mRes = await client.query<{ created_at: Date }>(
          `INSERT INTO commerce.support_ticket_messages (
             id, ticket_id, sender_role, sender_id, sender_display_name, body
           ) VALUES ($1,$2,'customer',$3,$4,$5)
           RETURNING created_at`,
          [msgId, ticket.id, user.id, user.full_name, parsed.data.body]
        );
        const savedAttachments: AttachmentRow[] = [];
        for (const ev of storedEvidence) {
          const attId = `tka_${generateNonSequentialId(16)}`;
          const aIns = await client.query<AttachmentRow>(
            `INSERT INTO commerce.support_ticket_attachments (
               id, ticket_id, message_id, storage_key, original_name_sanitized, mime_type, size_bytes, width, height
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             RETURNING id, ticket_id, message_id, original_name_sanitized, mime_type, size_bytes, width, height, created_at`,
            [
              attId,
              ticket.id,
              msgId,
              ev.storageKey,
              ev.originalNameSanitized,
              ev.mimeType,
              ev.sizeBytes,
              ev.width,
              ev.height,
            ]
          );
          savedAttachments.push(aIns.rows[0]!);
        }
        await client.query(
          "UPDATE commerce.support_tickets SET updated_at = NOW() WHERE id = $1",
          [ticket.id]
        );
        await client.query("COMMIT");

        return reply.status(201).send({
          message: {
            id: msgId,
            senderRole: "customer",
            senderDisplayName: user.full_name,
            body: parsed.data.body,
            attachments: savedAttachments.map((a) => serializeAttachment(ticket.ticket_code, a)),
            createdAt: mRes.rows[0]!.created_at.toISOString(),
          },
        });
      } catch (dbErr) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw dbErr;
      } finally {
        client.release();
      }
    } catch (err) {
      await Promise.allSettled(
        storedEvidence.map((ev) => deps.storage.deleteFile(ev.storageKey))
      );
      throw err;
    }
  }

  app.post<{ Params: { ticketCode: string } }>(
    "/api/store/tickets/:ticketCode/messages",
    handleCustomerTicketReply
  );

  app.post<{ Params: { ticketCode: string } }>(
    "/api/store/tickets/:ticketCode/replies",
    handleCustomerTicketReply
  );

  // Immutable owner-only 5-star support rating (unlocked once ticket is finalized)
  app.post<{ Params: { ticketCode: string } }>(
    "/api/store/tickets/:ticketCode/rating",
    async (req) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      const parsed = TicketRatingSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(422, "VALIDATION_ERROR", "Rating must be an integer from 1 to 5");
      }

      const tRes = await deps.pool.query<{
        id: string;
        ticket_code: string;
        status: string;
        rating_score: number | null;
      }>(
        `SELECT id, ticket_code, status, rating_score
         FROM commerce.support_tickets
         WHERE ticket_code = $1 AND user_id = $2
         LIMIT 1`,
        [paramParsed.data.ticketCode, user.id]
      );
      const ticket = tRes.rows[0];
      if (!ticket) {
        throw new AppError(404, "TICKET_NOT_FOUND", "Support ticket not found");
      }
      if (ticket.status !== "resolved" && ticket.status !== "closed") {
        throw new AppError(
          422,
          "TICKET_NOT_FINALIZED",
          "You can rate support once the ticket is resolved."
        );
      }

      const upd = await deps.pool.query<{ rating_score: number; rated_at: Date }>(
        `UPDATE commerce.support_tickets
         SET rating_score = $2,
             rated_at = NOW(),
             updated_at = NOW()
         WHERE id = $1 AND rating_score IS NULL
         RETURNING rating_score, rated_at`,
        [ticket.id, parsed.data.score]
      );
      if (!upd.rows[0]) {
        throw new AppError(
          409,
          "RATING_ALREADY_SUBMITTED",
          "You have already rated this support ticket."
        );
      }

      return {
        ticketCode: ticket.ticket_code,
        ratingScore: upd.rows[0].rating_score,
        ratedAt: upd.rows[0].rated_at.toISOString(),
      };
    }
  );

  // Anti-IDOR authenticated streaming of converted private WebP evidence (UPLOAD-140-04)
  app.get<{ Params: { ticketCode: string; attachmentId: string } }>(
    "/api/store/tickets/:ticketCode/attachments/:attachmentId",
    async (req, reply) => {
      const { user } = await deps.realm.requireCustomerSession(req);
      const paramParsed = TicketCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success || !req.params.attachmentId) {
        throw new AppError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found");
      }

      const res = await deps.pool.query<{ storage_key: string; original_name_sanitized: string }>(
        `SELECT a.storage_key, a.original_name_sanitized
         FROM commerce.support_ticket_attachments a
         JOIN commerce.support_tickets t ON t.id = a.ticket_id
         WHERE t.ticket_code = $1 AND t.user_id = $2 AND a.id = $3
         LIMIT 1`,
        [paramParsed.data.ticketCode, user.id, req.params.attachmentId]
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

  // Legacy FR-14 endpoints preserved cleanly (reusing the same table & logic)
  app.get("/api/store/help/tickets", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const { tickets } = await listCustomerTickets(user.id, {
      statuses: [],
      categories: [],
      page: 1,
      pageSize: 50,
    });
    return { tickets };
  });

  app.post("/api/store/help/tickets", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const limit = await deps.rateLimiter.consume(`rl:tkt:${user.id}`, 10, 3600);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many support tickets submitted this hour");
    }
    const fields = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const ticket = await createTicketInternal(user, fields, []);
    return reply.status(201).send(ticket);
  });
}
