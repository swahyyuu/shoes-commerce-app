import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import {
  AppError,
  generateLookupCode,
  generateNonSequentialId,
  summarizeIp,
  type IRateLimitStoreAdapter,
} from "../../common/index.js";
import type { CustomerAuthRealm } from "../auth-realm.js";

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

const TicketCreateSchema = z.object({
  category: z.enum([
    "sizing",
    "orders_shipping",
    "payments_coupons",
    "returns_exchanges",
    "account_security",
  ]),
  orderLookupCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}-[A-Z0-9]{6}$/, "Expected lookup code like AUS-8K4P2M")
    .optional(),
  subject: z.string().trim().min(5).max(120),
  message: z.string().trim().min(15).max(2000),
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

export async function registerHelpRoutes(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    realm: CustomerAuthRealm;
    rateLimiter: IRateLimitStoreAdapter;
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

  // FR-14: Customer-scoped support tickets
  app.get("/api/store/help/tickets", async (req) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const res = await deps.pool.query<{
      id: string;
      ticket_code: string;
      category: string;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, ticket_code, category, order_lookup_code, subject, message, status, created_at, updated_at
       FROM commerce.support_tickets
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [user.id]
    );
    return {
      tickets: res.rows.map((r) => ({
        id: r.id,
        ticketCode: r.ticket_code,
        category: r.category,
        orderLookupCode: r.order_lookup_code,
        subject: r.subject,
        message: r.message,
        status: r.status,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
    };
  });

  app.post("/api/store/help/tickets", async (req, reply) => {
    const { user } = await deps.realm.requireCustomerSession(req);
    const limit = await deps.rateLimiter.consume(`rl:tkt:${user.id}`, 10, 3600);
    if (!limit.allowed) {
      reply.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(429, "RATE_LIMITED", "Too many support tickets submitted this hour");
    }

    const parsed = TicketCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid support ticket"
      );
    }

    const id = `tkt_${generateNonSequentialId(16)}`;
    const ticketCode = generateLookupCode("TKT", 6);
    const res = await deps.pool.query<{
      id: string;
      ticket_code: string;
      category: string;
      order_lookup_code: string | null;
      subject: string;
      message: string;
      status: string;
      created_at: Date;
    }>(
      `INSERT INTO commerce.support_tickets (
         id, ticket_code, user_id, category, order_lookup_code, subject, message, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'open')
       RETURNING id, ticket_code, category, order_lookup_code, subject, message, status, created_at`,
      [
        id,
        ticketCode,
        user.id,
        parsed.data.category,
        parsed.data.orderLookupCode ?? null,
        parsed.data.subject,
        parsed.data.message,
      ]
    );
    const row = res.rows[0]!;
    return reply.status(201).send({
      id: row.id,
      ticketCode: row.ticket_code,
      category: row.category,
      orderLookupCode: row.order_lookup_code,
      subject: row.subject,
      message: row.message,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    });
  });
}
