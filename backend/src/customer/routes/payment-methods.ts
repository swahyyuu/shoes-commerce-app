import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import type {
  PaymentChannelGroupCode,
  StorePaymentGroupDto,
} from "@aus/shared/contracts/payments";
import { parseOrThrow } from "../../common/index.js";

const QuerySchema = z.object({
  totalIdr: z.coerce.number().int().nonnegative().optional(),
});

interface ActiveChannelRow {
  channel_code: string;
  group_code: PaymentChannelGroupCode;
  group_label: string;
  label: string;
  description: string | null;
  min_order_idr: string;
  max_order_idr: string | null;
  sort_order: number;
}

const GROUP_ORDER: PaymentChannelGroupCode[] = [
  "bank_transfer",
  "qris",
  "ewallet",
  "card",
  "paylater",
  "retail",
  "manual_bank",
];

/**
 * Public read endpoint for Customer Checkout Step 3.
 * Queries strictly non-secret gateway columns and deduplicates overlapping provider mappings
 * to the lowest-priority active gateway.
 */
export async function registerStorePaymentMethodsRoutes(
  app: FastifyInstance,
  deps: { pool: Pool }
): Promise<void> {
  app.get("/api/store/payment-methods", async (req) => {
    const query = parseOrThrow(QuerySchema, req.query ?? {});
    const totalIdr = query.totalIdr;

    const params: unknown[] = [];
    let amountFilter = "";
    if (totalIdr !== undefined) {
      params.push(totalIdr);
      amountFilter = `
        AND c.min_order_idr <= $1
        AND (c.max_order_idr IS NULL OR c.max_order_idr >= $1)
      `;
    }

    const res = await deps.pool.query<ActiveChannelRow>(
      `SELECT DISTINCT ON (c.channel_code)
         c.channel_code,
         c.group_code,
         c.group_label,
         c.label,
         c.description,
         c.min_order_idr::text AS min_order_idr,
         c.max_order_idr::text AS max_order_idr,
         c.sort_order
       FROM commerce.payment_channels c
       INNER JOIN commerce.gateway_channel_mappings m
         ON m.channel_id = c.id AND m.is_enabled = TRUE
       INNER JOIN commerce.payment_gateways g
         ON g.id = m.gateway_id
        AND g.status = 'active'
        AND g.is_active = TRUE
        AND g.deleted_at IS NULL
       WHERE c.is_active = TRUE
         AND c.deleted_at IS NULL
         ${amountFilter}
       ORDER BY c.channel_code, COALESCE(m.priority_override, g.priority) ASC, g.priority ASC`,
      params
    );

    const byGroup = new Map<PaymentChannelGroupCode, StorePaymentGroupDto>();
    for (const row of res.rows) {
      let group = byGroup.get(row.group_code);
      if (!group) {
        group = {
          groupCode: row.group_code,
          groupLabel: row.group_label,
          channels: [],
        };
        byGroup.set(row.group_code, group);
      }
      group.channels.push({
        channelCode: row.channel_code,
        label: row.label,
        description: row.description,
        minOrderIdr: Number(row.min_order_idr),
        maxOrderIdr: row.max_order_idr !== null ? Number(row.max_order_idr) : null,
        sortOrder: row.sort_order,
      });
    }

    const groups = GROUP_ORDER.map((code) => byGroup.get(code))
      .filter((g): g is StorePaymentGroupDto => Boolean(g && g.channels.length > 0))
      .map((g) => ({
        ...g,
        channels: g.channels.sort((a, b) => a.sortOrder - b.sortOrder),
      }));

    return {
      groups,
      activeChannelCount: res.rows.length,
    };
  });
}
