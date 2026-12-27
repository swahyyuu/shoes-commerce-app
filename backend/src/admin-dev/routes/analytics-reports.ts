import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import PDFDocument from "pdfkit";
import { z } from "zod";
import {
  BrandOriginSchema,
  GenderSchema,
  OrderStatusSchema,
  PaymentChannelSchema,
} from "@aus/shared/contracts/common";
import { formatDateWib, formatIdr } from "@aus/shared/utils/format";
import {
  AppError,
  generateNonSequentialId,
  multiQueryEnumSchema,
  parseOrThrow,
  summarizeIp,
} from "../../common/index.js";
import { appendAuditLog } from "../audit.js";
import { emitOpsNotification } from "../notifications.js";
import { buildCsv, sanitizeCsvCell as csvCell } from "../csv.js";
import { buildPrintableHtmlReport } from "../report-export.js";
import {
  assertTypedConfirmation,
  extractTypedConfirmationToken,
} from "../typed-confirmation.js";
import type { StaffAuthRealm } from "../auth-realm.js";

export interface AnalyticsReportsDeps {
  pool: Pool; // aus_ops_db_role — strictly for REPORT_GENERATED audit append
  analyticsPool: Pool; // aus_analytics_ro_role — strictly SELECT-only reporting reads
  realm: StaffAuthRealm;
}

const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 365;
const PAID_STATUSES_SQL = "('paid','packing','shipped','delivered')";

const AnalyticsFilterSchema = z.object({
  startDate: z.string().regex(DATE_YMD_REGEX).optional(),
  endDate: z.string().regex(DATE_YMD_REGEX).optional(),
  dateFrom: z.string().regex(DATE_YMD_REGEX).optional(),
  dateTo: z.string().regex(DATE_YMD_REGEX).optional(),
  gender: multiQueryEnumSchema(GenderSchema),
  origin: multiQueryEnumSchema(BrandOriginSchema),
  brand: multiQueryEnumSchema(z.string().trim().min(1).max(60)),
  province: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  region: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  paymentChannel: multiQueryEnumSchema(PaymentChannelSchema),
  payment: multiQueryEnumSchema(PaymentChannelSchema),
});

const ReportPreviewQuerySchema = z.object({
  startDate: z.string().regex(DATE_YMD_REGEX).optional(),
  endDate: z.string().regex(DATE_YMD_REGEX).optional(),
  dateFrom: z.string().regex(DATE_YMD_REGEX).optional(),
  dateTo: z.string().regex(DATE_YMD_REGEX).optional(),
  gender: multiQueryEnumSchema(GenderSchema),
  origin: multiQueryEnumSchema(BrandOriginSchema),
  paymentChannel: multiQueryEnumSchema(PaymentChannelSchema),
  payment: multiQueryEnumSchema(PaymentChannelSchema),
  courier: multiQueryEnumSchema(z.string().trim().min(1).max(60)),
  orderStatus: multiQueryEnumSchema(OrderStatusSchema),
  status: multiQueryEnumSchema(OrderStatusSchema),
  province: multiQueryEnumSchema(z.string().trim().min(1).max(80)),
  promoType: multiQueryEnumSchema(z.enum(["coupon", "flash_sale", "standard"])),
  sort: z.enum(["newest", "oldest"]).optional(),
  q: z.string().trim().max(80).optional(),
});

const AnalyticsConfigSchema = z.object({
  defaultWindowDays: z.number().int().min(7).max(365),
  currencyUnit: z.enum(["juta_idr", "full_idr"]),
  showComparisonDelta: z.boolean(),
  conversionTargetPercent: z.number().min(0.1).max(100),
});

const ReportConfigSchema = z.object({
  defaultWindowDays: z.number().int().min(7).max(365),
  includeZeroValueOrders: z.boolean(),
  reconciliationMode: z.enum(["wib_calendar", "utc_calendar"]),
  defaultExportFormat: z.enum(["csv", "pdf"]),
});

const DEFAULT_ANALYTICS_CONFIG: z.infer<typeof AnalyticsConfigSchema> = {
  defaultWindowDays: 30,
  currencyUnit: "juta_idr",
  showComparisonDelta: true,
  conversionTargetPercent: 2.5,
};

const DEFAULT_REPORT_CONFIG: z.infer<typeof ReportConfigSchema> = {
  defaultWindowDays: 20,
  includeZeroValueOrders: false,
  reconciliationMode: "wib_calendar",
  defaultExportFormat: "csv",
};

function normalizeFilters<T extends z.infer<typeof AnalyticsFilterSchema>>(raw: T) {
  return {
    ...raw,
    startDate: raw.startDate ?? raw.dateFrom,
    endDate: raw.endDate ?? raw.dateTo,
    province: raw.province ?? raw.region,
    paymentChannel: raw.paymentChannel ?? raw.payment,
  };
}

const AnalyticsExportQuerySchema = AnalyticsFilterSchema.extend({
  format: z.enum(["csv", "pdf", "html"]).default("csv"),
});

const ReportExportBodySchema = ReportPreviewQuerySchema.extend({
  format: z.enum(["csv", "pdf", "html"]),
});

interface ParsedDateRange {
  startDate: string;
  endDate: string;
  startTs: string;
  endTs: string;
  startDateWib: string;
  endDateWib: string;
  days: number;
}

function todayWibYmd(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function parseYmdUtcMs(ymd: string): number {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== ymd) {
    throw new AppError(422, "INVALID_DATE", `Invalid calendar date: ${ymd}`);
  }
  return ms;
}

function resolveDateRange(rawStart?: string, rawEnd?: string): ParsedDateRange {
  const endDate = rawEnd ?? todayWibYmd();
  const startDate = rawStart ?? addDaysYmd(endDate, -29);
  const startMs = parseYmdUtcMs(startDate);
  const endMs = parseYmdUtcMs(endDate);

  if (startMs > endMs) {
    throw new AppError(422, "INVALID_DATE_RANGE", "startDate must be on or before endDate");
  }
  const days = Math.round((endMs - startMs) / 86_400_000) + 1;
  if (days > MAX_RANGE_DAYS) {
    throw new AppError(
      422,
      "DATE_RANGE_TOO_WIDE",
      `Date range cannot exceed ${MAX_RANGE_DAYS} days`
    );
  }

  const startTs = `${startDate}T00:00:00+07:00`;
  const endTs = `${endDate}T23:59:59.999+07:00`;

  return {
    startDate,
    endDate,
    startTs,
    endTs,
    startDateWib: formatDateWib(startTs, false),
    endDateWib: formatDateWib(endTs, false),
    days,
  };
}

function buildOrderWhere(
  range: ParsedDateRange,
  filters: {
    gender?: string[];
    origin?: string[];
    brand?: string[];
    province?: string[];
    paymentChannel?: string[];
    orderStatus?: string[];
  },
  alias = "o"
): { clause: string; params: unknown[] } {
  const params: unknown[] = [range.startTs, range.endTs];
  const conditions: string[] = [
    `${alias}.created_at >= $1::timestamptz`,
    `${alias}.created_at <= $2::timestamptz`,
  ];

  if (filters.province && filters.province.length > 0) {
    params.push(filters.province);
    conditions.push(`${alias}.shipping_province = ANY($${params.length}::text[])`);
  }
  if (filters.paymentChannel && filters.paymentChannel.length > 0) {
    params.push(filters.paymentChannel);
    conditions.push(`${alias}.payment_channel = ANY($${params.length}::text[])`);
  }
  if (filters.orderStatus && filters.orderStatus.length > 0) {
    params.push(filters.orderStatus);
    conditions.push(`${alias}.status = ANY($${params.length}::text[])`);
  }

  const itemConds: string[] = [];
  if (filters.gender && filters.gender.length > 0) {
    params.push(filters.gender);
    itemConds.push(`oi_f.gender_snapshot = ANY($${params.length}::text[])`);
  }
  if (filters.origin && filters.origin.length > 0) {
    params.push(filters.origin);
    itemConds.push(`oi_f.brand_origin_snapshot = ANY($${params.length}::text[])`);
  }
  if (filters.brand && filters.brand.length > 0) {
    params.push(filters.brand.map((b) => b.toLowerCase()));
    itemConds.push(`LOWER(oi_f.brand_snapshot) = ANY($${params.length}::text[])`);
  }
  if (itemConds.length > 0) {
    conditions.push(
      `EXISTS (SELECT 1 FROM commerce.order_items oi_f WHERE oi_f.order_id = ${alias}.id AND ${itemConds.join(" AND ")})`
    );
  }

  return { clause: conditions.join(" AND "), params };
}

async function renderReportPdf(payload: {
  range: ParsedDateRange;
  activeFeeConfig: {
    taxEnabled: boolean;
    taxRatePercent: number;
    taxMode: string;
    serviceChargeEnabled: boolean;
    serviceChargeType: string;
    serviceChargeValue: number;
    serviceChargeLabel: string;
  } | null;
  summary: {
    orderCount: number;
    merchandiseSubtotalIdr: number;
    discountAmountIdr: number;
    netMerchandiseIdr: number;
    shippingFeeIdr: number;
    serviceChargeAmountIdr: number;
    taxAmountIdr: number;
    totalPaymentIdr: number;
  };
  orders: Array<{
    lookupCode: string;
    status: string;
    paymentChannel: string;
    shippingProvince: string;
    netMerchandiseIdr: number;
    shippingFeeIdr: number;
    serviceChargeAmountIdr: number;
    taxAmountIdr: number;
    totalPaymentIdr: number;
    createdAtWib: string;
  }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(16).font("Helvetica-Bold").text("Alpha Universal Sneakers — Sales Report");
    doc
      .fontSize(10)
      .font("Helvetica")
      .text(`Period (WIB / Asia/Jakarta): ${payload.range.startDateWib} to ${payload.range.endDateWib}`)
      .text(`Generated: ${formatDateWib(new Date(), true)}`);
    doc.moveDown(0.75);

    if (payload.activeFeeConfig) {
      const f = payload.activeFeeConfig;
      doc
        .fontSize(9)
        .text(
          `Active Fee Config — Tax (PPN): ${f.taxEnabled ? `${f.taxRatePercent}% (${f.taxMode})` : "Disabled"} | ` +
            `${f.serviceChargeLabel}: ${
              f.serviceChargeEnabled
                ? f.serviceChargeType === "flat_idr"
                  ? formatIdr(f.serviceChargeValue)
                  : `${f.serviceChargeValue}%`
                : "Disabled"
            }`
        );
      doc.moveDown(0.75);
    }

    const s = payload.summary;
    doc.fontSize(11).font("Helvetica-Bold").text("Reconciled Summary (Integer IDR)");
    doc.fontSize(9).font("Helvetica");
    doc.text(`Total Orders: ${s.orderCount}`);
    doc.text(`Merchandise Subtotal: ${formatIdr(s.merchandiseSubtotalIdr)}`);
    doc.text(`Discounts: -${formatIdr(s.discountAmountIdr)}`);
    doc.text(`Net Merchandise: ${formatIdr(s.netMerchandiseIdr)}`);
    doc.text(`Shipping Fees: ${formatIdr(s.shippingFeeIdr)}`);
    doc.text(`Service Charges: ${formatIdr(s.serviceChargeAmountIdr)}`);
    doc.text(`Tax (PPN): ${formatIdr(s.taxAmountIdr)}`);
    doc.font("Helvetica-Bold").text(`Grand Total Payment: ${formatIdr(s.totalPaymentIdr)}`);
    doc.moveDown(1);

    doc.fontSize(10).font("Helvetica-Bold").text("Itemized Orders");
    doc.moveDown(0.25);
    doc.fontSize(8).font("Helvetica");

    const maxPdfRows = Math.min(payload.orders.length, 250);
    for (let i = 0; i < maxPdfRows; i++) {
      const o = payload.orders[i]!;
      doc.text(
        `${o.lookupCode} | ${o.createdAtWib} | ${o.status} | ${o.paymentChannel} | ${o.shippingProvince} | Total: ${formatIdr(o.totalPaymentIdr)}`
      );
      if (doc.y > 760) {
        doc.addPage();
      }
    }
    if (payload.orders.length > maxPdfRows) {
      doc
        .moveDown(0.5)
        .text(`Showing first ${maxPdfRows} of ${payload.orders.length} orders. Use CSV export for full itemized list.`);
    }

    doc.end();
  });
}

async function renderAnalyticsPdf(payload: {
  range: ParsedDateRange;
  revenueTotals: {
    orderCount: number;
    paidOrderCount: number;
    grossIdr: number;
    netIdr: number;
    deltaPercent: number | null;
  };
  revenueSeries: Array<{
    labelWib: string;
    orderCount: number;
    paidOrderCount: number;
    grossIdr: number;
    netIdr: number;
  }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(16).font("Helvetica-Bold").text("Alpha Universal Sneakers — Analytics Report");
    doc
      .fontSize(10)
      .font("Helvetica")
      .text(`Period (WIB / Asia/Jakarta): ${payload.range.startDateWib} to ${payload.range.endDateWib}`)
      .text(`Generated: ${formatDateWib(new Date(), true)}`);
    doc.moveDown(0.75);

    const t = payload.revenueTotals;
    doc.fontSize(11).font("Helvetica-Bold").text("Summary (Integer IDR)");
    doc.fontSize(9).font("Helvetica");
    doc.text(`Total Orders: ${t.orderCount}`);
    doc.text(`Paid Orders: ${t.paidOrderCount}`);
    doc.text(`Gross Revenue: ${formatIdr(t.grossIdr)}`);
    doc.font("Helvetica-Bold").text(`Net Revenue: ${formatIdr(t.netIdr)}`);
    if (t.deltaPercent !== null) {
      doc.font("Helvetica").text(`Period Delta: ${t.deltaPercent >= 0 ? "+" : ""}${t.deltaPercent}%`);
    }
    doc.moveDown(0.75);

    doc.fontSize(10).font("Helvetica-Bold").text("Daily Series");
    doc.moveDown(0.25);
    doc.fontSize(8).font("Helvetica");
    for (const row of payload.revenueSeries.slice(0, 250)) {
      doc.text(
        `${row.labelWib} | Orders: ${row.orderCount} | Paid: ${row.paidOrderCount} | Gross: ${formatIdr(row.grossIdr)} | Net: ${formatIdr(row.netIdr)}`
      );
      if (doc.y > 760) doc.addPage();
    }
    doc.end();
  });
}

export async function registerAnalyticsAndReportRoutes(
  app: FastifyInstance,
  deps: AnalyticsReportsDeps
): Promise<void> {
  const requireManagerOrDev = (req: FastifyRequest, reply: FastifyReply) =>
    deps.realm.requireStaffSession(req, reply, {
      allowedRoles: ["admin_manager", "developer"],
    });

  async function queryRevenue(range: ParsedDateRange, filters: z.infer<typeof AnalyticsFilterSchema>) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const prevEnd = addDaysYmd(range.startDate, -1);
    const prevStart = addDaysYmd(prevEnd, -(range.days - 1));
    const prevRange = resolveDateRange(prevStart, prevEnd);
    const prevWhere = buildOrderWhere(prevRange, filters, "o");

    const [dailyRes, totalsRes, prevTotalsRes] = await Promise.all([
      deps.analyticsPool.query<{
        day_ymd: string;
        order_count: number;
        paid_order_count: number;
        gross_idr: string;
        net_idr: string;
      }>(
        `SELECT
           TO_CHAR((o.created_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS day_ymd,
           COUNT(*)::int AS order_count,
           COUNT(*) FILTER (WHERE o.status IN ${PAID_STATUSES_SQL})::int AS paid_order_count,
           COALESCE(SUM(o.total_payment_idr), 0)::bigint::text AS gross_idr,
           COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_idr
         FROM commerce.orders o
         WHERE ${clause}
         GROUP BY day_ymd
         ORDER BY day_ymd ASC`,
        params
      ),
      deps.analyticsPool.query<{
        order_count: number;
        paid_order_count: number;
        gross_idr: string;
        net_idr: string;
      }>(
        `SELECT
           COUNT(*)::int AS order_count,
           COUNT(*) FILTER (WHERE o.status IN ${PAID_STATUSES_SQL})::int AS paid_order_count,
           COALESCE(SUM(o.total_payment_idr), 0)::bigint::text AS gross_idr,
           COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_idr
         FROM commerce.orders o
         WHERE ${clause}`,
        params
      ),
      deps.analyticsPool.query<{ net_idr: string }>(
        `SELECT COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_idr
         FROM commerce.orders o
         WHERE ${prevWhere.clause}`,
        prevWhere.params
      ),
    ]);

    const totals = totalsRes.rows[0]!;
    const currentNet = Number(totals.net_idr);
    const prevNet = Number(prevTotalsRes.rows[0]?.net_idr ?? "0");
    const deltaPercent =
      prevNet > 0 ? Math.round(((currentNet - prevNet) / prevNet) * 1000) / 10 : null;

    return {
      revenueSeries: dailyRes.rows.map((r) => ({
        date: r.day_ymd,
        labelWib: formatDateWib(`${r.day_ymd}T00:00:00+07:00`, false),
        orderCount: r.order_count,
        paidOrderCount: r.paid_order_count,
        grossIdr: Number(r.gross_idr),
        netIdr: Number(r.net_idr),
      })),
      revenueTotals: {
        orderCount: totals.order_count,
        paidOrderCount: totals.paid_order_count,
        grossIdr: Number(totals.gross_idr),
        netIdr: currentNet,
        previousNetIdr: prevNet,
        deltaPercent,
      },
    };
  }

  async function queryProvinces(range: ParsedDateRange, filters: z.infer<typeof AnalyticsFilterSchema>) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const res = await deps.analyticsPool.query<{
      province: string;
      order_count: number;
      net_idr: string;
      gross_idr: string;
    }>(
      `SELECT
         o.shipping_province AS province,
         COUNT(*)::int AS order_count,
         COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_idr,
         COALESCE(SUM(o.total_payment_idr), 0)::bigint::text AS gross_idr
       FROM commerce.orders o
       WHERE ${clause}
       GROUP BY o.shipping_province
       ORDER BY net_idr DESC, order_count DESC`,
      params
    );

    const top10 = res.rows.slice(0, 10).map((r) => ({
      province: r.province,
      orderCount: r.order_count,
      netIdr: Number(r.net_idr),
      grossIdr: Number(r.gross_idr),
    }));
    const rest = res.rows.slice(10);
    if (rest.length > 0) {
      top10.push({
        province: "Other Indonesia",
        orderCount: rest.reduce((a, r) => a + r.order_count, 0),
        netIdr: rest.reduce((a, r) => a + Number(r.net_idr), 0),
        grossIdr: rest.reduce((a, r) => a + Number(r.gross_idr), 0),
      });
    }
    return top10;
  }

  async function queryProductsAndDims(
    range: ParsedDateRange,
    filters: z.infer<typeof AnalyticsFilterSchema>
  ) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const itemFilters: string[] = [];
    if (filters.gender && filters.gender.length > 0) {
      params.push(filters.gender);
      itemFilters.push(`oi.gender_snapshot = ANY($${params.length}::text[])`);
    }
    if (filters.origin && filters.origin.length > 0) {
      params.push(filters.origin);
      itemFilters.push(`oi.brand_origin_snapshot = ANY($${params.length}::text[])`);
    }
    if (filters.brand && filters.brand.length > 0) {
      params.push(filters.brand.map((b) => b.toLowerCase()));
      itemFilters.push(`LOWER(oi.brand_snapshot) = ANY($${params.length}::text[])`);
    }
    const extraItemSql = itemFilters.length > 0 ? `AND ${itemFilters.join(" AND ")}` : "";

    const [topRes, originRes, sizeRes] = await Promise.all([
      deps.analyticsPool.query<{
        product_id: string;
        product_name: string;
        brand: string;
        brand_origin: string;
        gender: string;
        units_sold: number;
        net_idr: string;
      }>(
        `SELECT
           oi.product_id,
           oi.product_name_snapshot AS product_name,
           oi.brand_snapshot AS brand,
           oi.brand_origin_snapshot AS brand_origin,
           oi.gender_snapshot AS gender,
           COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS net_idr
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         WHERE ${clause} ${extraItemSql}
         GROUP BY oi.product_id, oi.product_name_snapshot, oi.brand_snapshot, oi.brand_origin_snapshot, oi.gender_snapshot
         ORDER BY units_sold DESC, net_idr DESC
         LIMIT 50`,
        params
      ),
      deps.analyticsPool.query<{
        origin: string;
        units_sold: number;
        net_idr: string;
      }>(
        `SELECT
           oi.brand_origin_snapshot AS origin,
           COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS net_idr
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         WHERE ${clause} ${extraItemSql}
         GROUP BY oi.brand_origin_snapshot
         ORDER BY net_idr DESC`,
        params
      ),
      deps.analyticsPool.query<{
        size_eu: string;
        units_sold: number;
        net_idr: string;
      }>(
        `SELECT
           oi.size_eu_snapshot::text AS size_eu,
           COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS net_idr
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         WHERE ${clause} ${extraItemSql}
         GROUP BY oi.size_eu_snapshot
         ORDER BY oi.size_eu_snapshot ASC`,
        params
      ),
    ]);

    const totalOriginUnits = originRes.rows.reduce((a, r) => a + r.units_sold, 0);
    const topProducts = topRes.rows.slice(0, 15).map((r) => ({
      productId: r.product_id,
      productName: r.product_name,
      brand: r.brand,
      brandOrigin: r.brand_origin,
      gender: r.gender,
      unitsSold: r.units_sold,
      netIdr: Number(r.net_idr),
    }));

    const byGender: Record<string, typeof topProducts> = {};
    for (const p of topProducts) {
      const bucket = byGender[p.gender] ?? [];
      if (bucket.length < 5) bucket.push(p);
      byGender[p.gender] = bucket;
    }

    return {
      topProducts,
      topProductsByCategory: byGender,
      originSplit: originRes.rows.map((r) => ({
        origin: r.origin,
        unitsSold: r.units_sold,
        netIdr: Number(r.net_idr),
        sharePercent:
          totalOriginUnits > 0
            ? Math.round((r.units_sold / totalOriginUnits) * 1000) / 10
            : 0,
      })),
      euSizeDemand: sizeRes.rows.map((r) => ({
        sizeEu: Number(r.size_eu),
        unitsSold: r.units_sold,
        netIdr: Number(r.net_idr),
      })),
    };
  }

  async function queryFunnelAndImpressions(
    range: ParsedDateRange,
    filters: z.infer<typeof AnalyticsFilterSchema>
  ) {
    const impParams: unknown[] = [range.startTs, range.endTs];
    const impConds = [
      "pi.occurred_at >= $1::timestamptz",
      "pi.occurred_at <= $2::timestamptz",
    ];
    if (filters.gender && filters.gender.length > 0) {
      impParams.push(filters.gender);
      impConds.push(`pi.gender_category = ANY($${impParams.length}::text[])`);
    }
    if (filters.origin && filters.origin.length > 0) {
      impParams.push(filters.origin);
      impConds.push(`pi.brand_origin = ANY($${impParams.length}::text[])`);
    }
    const impWhere = impConds.join(" AND ");
    const orderWhere = buildOrderWhere(range, filters, "o");

    const [genderImpRes, genderPaidRes, dailyImpRes, dailyOrdRes] = await Promise.all([
      deps.analyticsPool.query<{
        gender: string;
        views: number;
        add_to_cart: number;
      }>(
        `SELECT
           pi.gender_category AS gender,
           COUNT(*) FILTER (WHERE pi.surface <> 'cart_add')::int AS views,
           COUNT(*) FILTER (WHERE pi.surface = 'cart_add')::int AS add_to_cart
         FROM commerce.page_impressions pi
         WHERE ${impWhere} AND pi.gender_category IN ('men','women','unisex','kids')
         GROUP BY pi.gender_category`,
        impParams
      ),
      deps.analyticsPool.query<{ gender: string; paid_orders: number }>(
        `SELECT
           oi.gender_snapshot AS gender,
           COUNT(DISTINCT o.id)::int AS paid_orders
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         WHERE ${orderWhere.clause} AND o.status IN ${PAID_STATUSES_SQL}
         GROUP BY oi.gender_snapshot`,
        orderWhere.params
      ),
      deps.analyticsPool.query<{
        day_ymd: string;
        impressions: number;
        unique_visitors: number;
      }>(
        `SELECT
           TO_CHAR((pi.occurred_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS day_ymd,
           COUNT(*)::int AS impressions,
           COUNT(DISTINCT pi.visitor_session_hash)::int AS unique_visitors
         FROM commerce.page_impressions pi
         WHERE ${impWhere}
         GROUP BY day_ymd
         ORDER BY day_ymd ASC`,
        impParams
      ),
      deps.analyticsPool.query<{ day_ymd: string; paid_orders: number }>(
        `SELECT
           TO_CHAR((o.created_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS day_ymd,
           COUNT(*) FILTER (WHERE o.status IN ${PAID_STATUSES_SQL})::int AS paid_orders
         FROM commerce.orders o
         WHERE ${orderWhere.clause}
         GROUP BY day_ymd`,
        orderWhere.params
      ),
    ]);

    const impByGender = new Map(genderImpRes.rows.map((r) => [r.gender, r]));
    const paidByGender = new Map(genderPaidRes.rows.map((r) => [r.gender, r.paid_orders]));
    const genders = ["men", "women", "unisex", "kids"] as const;
    const totalInteractions = genders.reduce(
      (a, g) => a + (impByGender.get(g)?.views ?? 0) + (impByGender.get(g)?.add_to_cart ?? 0),
      0
    );

    const genderFunnel = genders.map((g) => {
      const views = impByGender.get(g)?.views ?? 0;
      const addToCart = impByGender.get(g)?.add_to_cart ?? 0;
      const paidOrders = paidByGender.get(g) ?? 0;
      return {
        gender: g,
        views,
        addToCart,
        paidOrders,
        sharePercent:
          totalInteractions > 0
            ? Math.round(((views + addToCart) / totalInteractions) * 1000) / 10
            : 0,
      };
    });

    const dailyImpMap = new Map(dailyImpRes.rows.map((r) => [r.day_ymd, r]));
    const dailyOrdMap = new Map(dailyOrdRes.rows.map((r) => [r.day_ymd, r.paid_orders]));
    const allDays = Array.from(new Set([...dailyImpMap.keys(), ...dailyOrdMap.keys()])).sort();

    const impressionsConversion = allDays.map((day) => {
      const imp = dailyImpMap.get(day);
      const impressions = imp?.impressions ?? 0;
      const uniqueVisitors = imp?.unique_visitors ?? 0;
      const paidOrders = dailyOrdMap.get(day) ?? 0;
      return {
        date: day,
        labelWib: formatDateWib(`${day}T00:00:00+07:00`, false),
        impressions,
        uniqueVisitors,
        paidOrders,
        conversionRatePercent:
          uniqueVisitors > 0 ? Math.round((paidOrders / uniqueVisitors) * 1000) / 10 : 0,
      };
    });

    return { genderFunnel, impressionsConversion };
  }

  async function queryPayments(range: ParsedDateRange, filters: z.infer<typeof AnalyticsFilterSchema>) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const res = await deps.analyticsPool.query<{
      channel: string;
      count: number;
      total_idr: string;
    }>(
      `SELECT
         o.payment_channel AS channel,
         COUNT(*)::int AS count,
         COALESCE(SUM(o.total_payment_idr), 0)::bigint::text AS total_idr
       FROM commerce.orders o
       WHERE ${clause}
       GROUP BY o.payment_channel
       ORDER BY count DESC, total_idr DESC`,
      params
    );
    const totalCount = res.rows.reduce((a, r) => a + r.count, 0);
    return res.rows.map((r) => ({
      channel: r.channel,
      count: r.count,
      totalIdr: Number(r.total_idr),
      sharePercent: totalCount > 0 ? Math.round((r.count / totalCount) * 1000) / 10 : 0,
    }));
  }

  async function queryOrderHealth(range: ParsedDateRange, filters: z.infer<typeof AnalyticsFilterSchema>) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const [dailyRes, returnsRes] = await Promise.all([
      deps.analyticsPool.query<{
        day_ymd: string;
        pending_payment: number;
        paid: number;
        packing: number;
        shipped: number;
        delivered: number;
        cancelled: number;
        refunded: number;
      }>(
        `SELECT
           TO_CHAR((o.created_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS day_ymd,
           COUNT(*) FILTER (WHERE o.status = 'pending_payment')::int AS pending_payment,
           COUNT(*) FILTER (WHERE o.status = 'paid')::int AS paid,
           COUNT(*) FILTER (WHERE o.status = 'packing')::int AS packing,
           COUNT(*) FILTER (WHERE o.status = 'shipped')::int AS shipped,
           COUNT(*) FILTER (WHERE o.status = 'delivered')::int AS delivered,
           COUNT(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelled,
           COUNT(*) FILTER (WHERE o.status = 'refunded')::int AS refunded
         FROM commerce.orders o
         WHERE ${clause}
         GROUP BY day_ymd
         ORDER BY day_ymd ASC`,
        params
      ),
      deps.analyticsPool.query<{
        total_requests: number;
        refund_requests: number;
        exchange_requests: number;
        approved_requests: number;
      }>(
        `SELECT
           COUNT(*)::int AS total_requests,
           COUNT(*) FILTER (WHERE r.request_type = 'refund')::int AS refund_requests,
           COUNT(*) FILTER (WHERE r.request_type = 'size_exchange')::int AS exchange_requests,
           COUNT(*) FILTER (WHERE r.status IN ('approved','return_shipped','return_received','replacement_shipped','completed','refunded'))::int AS approved_requests
         FROM commerce.return_exchange_requests r
         WHERE r.created_at >= $1::timestamptz AND r.created_at <= $2::timestamptz`,
        [range.startTs, range.endTs]
      ),
    ]);

    const ret = returnsRes.rows[0]!;
    return {
      daily: dailyRes.rows.map((r) => ({
        date: r.day_ymd,
        labelWib: formatDateWib(`${r.day_ymd}T00:00:00+07:00`, false),
        pendingPayment: r.pending_payment,
        paid: r.paid,
        packing: r.packing,
        shipped: r.shipped,
        delivered: r.delivered,
        cancelled: r.cancelled,
        refunded: r.refunded,
      })),
      returnStats: {
        totalRequests: ret.total_requests,
        refundRequests: ret.refund_requests,
        exchangeRequests: ret.exchange_requests,
        approvedRequests: ret.approved_requests,
      },
    };
  }

  async function queryCoupons(range: ParsedDateRange, filters: z.infer<typeof AnalyticsFilterSchema>) {
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const [impactRes, byCouponRes] = await Promise.all([
      deps.analyticsPool.query<{
        used_coupon: boolean;
        order_count: number;
        net_idr: string;
        discount_idr: string;
      }>(
        `SELECT
           (o.coupon_code_snapshot IS NOT NULL) AS used_coupon,
           COUNT(*)::int AS order_count,
           COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_idr,
           COALESCE(SUM(o.discount_amount_idr), 0)::bigint::text AS discount_idr
         FROM commerce.orders o
         WHERE ${clause}
         GROUP BY used_coupon`,
        params
      ),
      deps.analyticsPool.query<{
        code: string;
        usage_count: number;
        discount_total_idr: string;
        net_sales_idr: string;
      }>(
        `SELECT
           o.coupon_code_snapshot AS code,
           COUNT(*)::int AS usage_count,
           COALESCE(SUM(o.discount_amount_idr), 0)::bigint::text AS discount_total_idr,
           COALESCE(SUM(o.net_merchandise_idr), 0)::bigint::text AS net_sales_idr
         FROM commerce.orders o
         WHERE ${clause} AND o.coupon_code_snapshot IS NOT NULL
         GROUP BY o.coupon_code_snapshot
         ORDER BY usage_count DESC, net_sales_idr DESC`,
        params
      ),
    ]);

    const withRow = impactRes.rows.find((r) => r.used_coupon);
    const withoutRow = impactRes.rows.find((r) => !r.used_coupon);
    const withCount = withRow?.order_count ?? 0;
    const withNet = Number(withRow?.net_idr ?? "0");
    const withoutCount = withoutRow?.order_count ?? 0;
    const withoutNet = Number(withoutRow?.net_idr ?? "0");

    return {
      withCoupon: {
        orderCount: withCount,
        netSalesIdr: withNet,
        discountTotalIdr: Number(withRow?.discount_idr ?? "0"),
        aovIdr: withCount > 0 ? Math.round(withNet / withCount) : 0,
      },
      withoutCoupon: {
        orderCount: withoutCount,
        netSalesIdr: withoutNet,
        aovIdr: withoutCount > 0 ? Math.round(withoutNet / withoutCount) : 0,
      },
      coupons: byCouponRes.rows.map((r) => {
        const netSalesIdr = Number(r.net_sales_idr);
        return {
          code: r.code,
          usageCount: r.usage_count,
          discountTotalIdr: Number(r.discount_total_idr),
          netSalesIdr,
          aovIdr: r.usage_count > 0 ? Math.round(netSalesIdr / r.usage_count) : 0,
        };
      }),
    };
  }

  async function queryReportData(
    range: ParsedDateRange,
    rawFilters: z.infer<typeof ReportPreviewQuerySchema>
  ) {
    const filters = {
      ...rawFilters,
      province: rawFilters.province,
      paymentChannel: rawFilters.paymentChannel ?? rawFilters.payment,
      orderStatus: rawFilters.orderStatus ?? rawFilters.status,
    };
    const { clause, params } = buildOrderWhere(range, filters, "o");
    const sortDir = rawFilters.sort === "newest" ? "DESC" : "ASC";
    const [ordersRes, feeRes, categoryRes] = await Promise.all([
      deps.analyticsPool.query<{
        id: string;
        order_token: string;
        lookup_code: string;
        status: string;
        payment_channel: string;
        payment_status: string;
        courier_name_snapshot: string;
        shipping_province: string;
        coupon_code_snapshot: string | null;
        is_flash_sale: boolean;
        merchandise_subtotal_idr: string;
        discount_amount_idr: string;
        net_merchandise_idr: string;
        shipping_fee_idr: string;
        service_charge_amount_idr: string;
        tax_amount_idr: string;
        total_payment_idr: string;
        created_at: Date;
      }>(
        `SELECT
           o.id, o.order_token, o.lookup_code, o.status, o.payment_channel, o.payment_status,
           o.courier_name_snapshot, o.shipping_province, o.coupon_code_snapshot,
           EXISTS (
             SELECT 1
             FROM commerce.order_items oi_fs
             JOIN commerce.flash_sale_items fsi ON fsi.product_id = oi_fs.product_id
             JOIN commerce.flash_sales fs ON fs.id = fsi.flash_sale_id
             WHERE oi_fs.order_id = o.id
               AND fs.starts_at <= o.created_at
               AND fs.ends_at >= o.created_at
           ) AS is_flash_sale,
           o.merchandise_subtotal_idr::text, o.discount_amount_idr::text,
           o.net_merchandise_idr::text, o.shipping_fee_idr::text,
           o.service_charge_amount_idr::text, o.tax_amount_idr::text,
           o.total_payment_idr::text, o.created_at
         FROM commerce.orders o
         WHERE ${clause}
         ORDER BY o.created_at ${sortDir}
         LIMIT 10000`,
        params
      ),
      deps.analyticsPool.query<{
        tax_enabled: boolean;
        tax_rate_percent: string;
        tax_mode: string;
        service_charge_enabled: boolean;
        service_charge_type: string;
        service_charge_value: number;
        service_charge_label: string;
        service_charge_taxable: boolean;
      }>(
        `SELECT tax_enabled, tax_rate_percent::text, tax_mode,
                service_charge_enabled, service_charge_type, service_charge_value,
                service_charge_label, service_charge_taxable
         FROM ops.fee_configurations
         WHERE id = 'active_fee_config'
         LIMIT 1`
      ),
      deps.analyticsPool.query<{
        category: string;
        revenue_idr: string;
        units_sold: number;
      }>(
        `SELECT
           COALESCE(p.activity_category, 'casual_lifestyle') AS category,
           COALESCE(SUM(oi.unit_price_idr * oi.quantity), 0)::bigint::text AS revenue_idr,
           COALESCE(SUM(oi.quantity), 0)::int AS units_sold
         FROM commerce.order_items oi
         JOIN commerce.orders o ON o.id = oi.order_id
         LEFT JOIN commerce.products p ON p.id = oi.product_id
         WHERE ${clause}
         GROUP BY category
         ORDER BY revenue_idr DESC`,
        params
      ),
    ]);

    const summary = {
      orderCount: 0,
      merchandiseSubtotalIdr: 0,
      discountAmountIdr: 0,
      netMerchandiseIdr: 0,
      shippingFeeIdr: 0,
      serviceChargeAmountIdr: 0,
      taxAmountIdr: 0,
      totalPaymentIdr: 0,
    };

    const dailyMap = new Map<string, { date: string; labelWib: string; grossIdr: number; netIdr: number; orderCount: number }>();
    const courierFilters = (rawFilters.courier ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean);
    const qFilter = rawFilters.q?.trim().toLowerCase() ?? "";
    const promoFilters = rawFilters.promoType ?? [];

    const orders = ordersRes.rows
      .filter((o) => {
        const hasCoupon = Boolean(o.coupon_code_snapshot && o.coupon_code_snapshot.trim() !== "");
        if (promoFilters.length > 0) {
          const matchesPromo =
            (promoFilters.includes("coupon") && hasCoupon) ||
            (promoFilters.includes("flash_sale") && !hasCoupon && o.is_flash_sale) ||
            (promoFilters.includes("standard") && !hasCoupon && !o.is_flash_sale);
          if (!matchesPromo) return false;
        }
        if (
          courierFilters.length > 0 &&
          !courierFilters.some((c) => o.courier_name_snapshot.toLowerCase().includes(c))
        ) {
          return false;
        }
        if (
          qFilter &&
          !o.lookup_code.toLowerCase().includes(qFilter) &&
          !o.shipping_province.toLowerCase().includes(qFilter) &&
          !o.courier_name_snapshot.toLowerCase().includes(qFilter) &&
          !o.payment_channel.toLowerCase().includes(qFilter)
        ) {
          return false;
        }
        return true;
      })
      .map((o) => {
        const merchandiseSubtotalIdr = Number(o.merchandise_subtotal_idr);
        const discountAmountIdr = Number(o.discount_amount_idr);
        const netMerchandiseIdr = Number(o.net_merchandise_idr);
        const shippingFeeIdr = Number(o.shipping_fee_idr);
        const serviceChargeAmountIdr = Number(o.service_charge_amount_idr);
        const taxAmountIdr = Number(o.tax_amount_idr);
        const totalPaymentIdr = Number(o.total_payment_idr);
        const dayIso = new Date(o.created_at).toISOString().slice(0, 10);
        const labelWib = formatDateWib(o.created_at, false);

        summary.orderCount += 1;
        summary.merchandiseSubtotalIdr += merchandiseSubtotalIdr;
        summary.discountAmountIdr += discountAmountIdr;
        summary.netMerchandiseIdr += netMerchandiseIdr;
        summary.shippingFeeIdr += shippingFeeIdr;
        summary.serviceChargeAmountIdr += serviceChargeAmountIdr;
        summary.taxAmountIdr += taxAmountIdr;
        summary.totalPaymentIdr += totalPaymentIdr;

        const bucket = dailyMap.get(dayIso) ?? {
          date: dayIso,
          labelWib,
          grossIdr: 0,
          netIdr: 0,
          orderCount: 0,
        };
        bucket.grossIdr += merchandiseSubtotalIdr;
        bucket.netIdr += netMerchandiseIdr;
        bucket.orderCount += 1;
        dailyMap.set(dayIso, bucket);

        return {
          id: o.id,
          orderToken: o.order_token,
          lookupCode: o.lookup_code,
          status: o.status,
          paymentChannel: o.payment_channel,
          paymentStatus: o.payment_status,
          courierName: o.courier_name_snapshot,
          shippingProvince: o.shipping_province,
          couponCode: o.coupon_code_snapshot,
          isFlashSale: Boolean(o.is_flash_sale),
          merchandiseSubtotalIdr,
          discountAmountIdr,
          netMerchandiseIdr,
          shippingFeeIdr,
          serviceChargeAmountIdr,
          taxAmountIdr,
          totalPaymentIdr,
          createdAt: new Date(o.created_at).toISOString(),
          createdAtDateWib: labelWib,
          createdAtWib: formatDateWib(o.created_at, true),
        };
      });

    const f = feeRes.rows[0];
    const activeFeeConfig = f
      ? {
          taxEnabled: f.tax_enabled,
          taxRatePercent: Number(f.tax_rate_percent),
          taxMode: f.tax_mode,
          serviceChargeEnabled: f.service_charge_enabled,
          serviceChargeType: f.service_charge_type,
          serviceChargeValue: f.service_charge_value,
          serviceChargeLabel: f.service_charge_label,
          serviceChargeTaxable: f.service_charge_taxable,
        }
      : null;

    const categoryTotal = categoryRes.rows.reduce((sum, r) => sum + Number(r.revenue_idr), 0);
    const categoryBreakdown = categoryRes.rows.map((r) => {
      const revenueIdr = Number(r.revenue_idr);
      return {
        category: r.category,
        revenueIdr,
        unitsSold: r.units_sold,
        sharePercent: categoryTotal > 0 ? Math.round((revenueIdr / categoryTotal) * 1000) / 10 : 0,
      };
    });

    return {
      activeFeeConfig,
      summary,
      dailySeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      categoryBreakdown,
      orders,
    };
  }

  app.get("/api/ops/analytics/overview", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = normalizeFilters(parseOrThrow(AnalyticsFilterSchema, req.query ?? {}));
    const range = resolveDateRange(filters.startDate, filters.endDate);

    const [revenue, provinces, products, funnel, paymentRails, orderHealth, couponImpact] =
      await Promise.all([
        queryRevenue(range, filters),
        queryProvinces(range, filters),
        queryProductsAndDims(range, filters),
        queryFunnelAndImpressions(range, filters),
        queryPayments(range, filters),
        queryOrderHealth(range, filters),
        queryCoupons(range, filters),
      ]);

    return {
      dateRange: {
        startDate: range.startDate,
        endDate: range.endDate,
        startDateWib: range.startDateWib,
        endDateWib: range.endDateWib,
        days: range.days,
      },
      ...revenue,
      provinces,
      ...products,
      ...funnel,
      paymentRails,
      orderHealth,
      couponImpact,
    };
  });

  app.get("/api/ops/analytics/config", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'analytics_config' LIMIT 1"
    );
    const row = res.rows[0];
    const parsed = AnalyticsConfigSchema.safeParse(row?.value_json);
    return {
      config: parsed.success ? parsed.data : DEFAULT_ANALYTICS_CONFIG,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/analytics/config", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "ANALYTICS-CONFIG");
    const next = parseOrThrow(AnalyticsConfigSchema, req.body);
    const beforeRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'analytics_config' LIMIT 1"
    );
    const beforeVal = (beforeRes.rows[0]?.value_json as Record<string, unknown> | undefined) ?? null;
    const updRes = await deps.pool.query<{ updated_at: Date }>(
      `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
       VALUES ('analytics_config', $1::jsonb, $2, NOW())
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
      eventType: "ANALYTICS_CONFIG_UPDATED",
      targetType: "platform_settings",
      targetId: "analytics_config",
      beforeJson: beforeVal,
      afterJson: next,
      ipSummary: summarizeIp(req.ip),
    });
    return { config: next, updatedAt: new Date(updRes.rows[0]!.updated_at).toISOString() };
  });

  app.get("/api/ops/analytics/export", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const parsed = parseOrThrow(AnalyticsExportQuerySchema, req.query ?? {});
    const filters = normalizeFilters(parsed);
    const format = parsed.format;
    const range = resolveDateRange(filters.startDate, filters.endDate);
    const revenue = await queryRevenue(range, filters);
    const exportId = `anl_exp_${generateNonSequentialId(16)}`;
    const baseName = `aus-analytics-${range.startDate}-to-${range.endDate}`;

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "ANALYTICS_EXPORTED",
      targetType: "analytics_export",
      targetId: exportId,
      afterJson: {
        format,
        startDate: range.startDate,
        endDate: range.endDate,
        rows: revenue.revenueSeries.length,
      },
      ipSummary: summarizeIp(req.ip),
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "role:staff_managers_devs",
      category: "reports",
      eventType: "ANALYTICS_EXPORTED",
      title: `Analytics Report Generated (${format.toUpperCase()})`,
      body: `${staff.full_name} (${staff.role}) generated/downloaded analytics report ${range.startDate} to ${range.endDate}.`,
      linkPath: "/admin/analytics",
      metadata: { exportId, format, startDate: range.startDate, endDate: range.endDate },
    });

    reply.header("X-Content-Type-Options", "nosniff");

    if (format === "html") {
      const html = buildPrintableHtmlReport({
        title: "Alpha Universal Sneakers — Analytics Report",
        subtitle: `Period (WIB / Asia/Jakarta): ${range.startDateWib} to ${range.endDateWib}`,
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Orders", value: revenue.revenueTotals.orderCount },
          { label: "Paid Orders", value: revenue.revenueTotals.paidOrderCount },
          { label: "Gross Revenue", value: formatIdr(revenue.revenueTotals.grossIdr) },
          { label: "Net Revenue", value: formatIdr(revenue.revenueTotals.netIdr) },
        ],
        headers: ["Date (WIB)", "Orders", "Paid Orders", "Gross (IDR)", "Net (IDR)"],
        rows: revenue.revenueSeries.map((r) => [
          r.labelWib,
          r.orderCount,
          r.paidOrderCount,
          r.grossIdr,
          r.netIdr,
        ]),
        footerNote: "Read-only aggregate analytics snapshot. Zero raw customer PII included.",
      });
      return reply
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${baseName}.html"`)
        .send(html);
    }

    if (format === "pdf") {
      const pdfBuf = await renderAnalyticsPdf({
        range,
        revenueTotals: revenue.revenueTotals,
        revenueSeries: revenue.revenueSeries,
      });
      return reply
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `attachment; filename="${baseName}.pdf"`)
        .send(pdfBuf);
    }

    const csv = buildCsv(
      ["metric_date_wib", "order_count", "paid_order_count", "gross_idr", "net_idr"],
      revenue.revenueSeries.map((r) => [
        r.labelWib,
        r.orderCount,
        r.paidOrderCount,
        r.grossIdr,
        r.netIdr,
      ])
    );

    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${baseName}.csv"`)
      .send(csv);
  });

  app.get("/api/ops/analytics/revenue", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return {
      dateRange: {
        startDate: range.startDate,
        endDate: range.endDate,
        startDateWib: range.startDateWib,
        endDateWib: range.endDateWib,
      },
      ...(await queryRevenue(range, filters)),
    };
  });

  app.get("/api/ops/analytics/provinces", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return { provinces: await queryProvinces(range, filters) };
  });

  app.get("/api/ops/analytics/products", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return queryProductsAndDims(range, filters);
  });

  app.get("/api/ops/analytics/funnel", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return queryFunnelAndImpressions(range, filters);
  });

  app.get("/api/ops/analytics/payments", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return { paymentRails: await queryPayments(range, filters) };
  });

  app.get("/api/ops/analytics/coupons", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const filters = parseOrThrow(AnalyticsFilterSchema, req.query ?? {});
    const range = resolveDateRange(filters.startDate, filters.endDate);
    return { couponImpact: await queryCoupons(range, filters) };
  });

  app.get("/api/ops/reports/config", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const res = await deps.pool.query<{ value_json: unknown; updated_at: Date }>(
      "SELECT value_json, updated_at FROM ops.platform_settings WHERE key = 'report_config' LIMIT 1"
    );
    const row = res.rows[0];
    const parsed = ReportConfigSchema.safeParse(row?.value_json);
    return {
      config: parsed.success ? parsed.data : DEFAULT_REPORT_CONFIG,
      updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
  });

  app.patch("/api/ops/reports/config", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    assertTypedConfirmation(extractTypedConfirmationToken(req), "REPORT-CONFIG");
    const next = parseOrThrow(ReportConfigSchema, req.body);
    const beforeRes = await deps.pool.query<{ value_json: unknown }>(
      "SELECT value_json FROM ops.platform_settings WHERE key = 'report_config' LIMIT 1"
    );
    const beforeVal = (beforeRes.rows[0]?.value_json as Record<string, unknown> | undefined) ?? null;
    const updRes = await deps.pool.query<{ updated_at: Date }>(
      `INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
       VALUES ('report_config', $1::jsonb, $2, NOW())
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
      eventType: "REPORT_CONFIG_UPDATED",
      targetType: "platform_settings",
      targetId: "report_config",
      beforeJson: beforeVal,
      afterJson: next,
      ipSummary: summarizeIp(req.ip),
    });
    return { config: next, updatedAt: new Date(updRes.rows[0]!.updated_at).toISOString() };
  });

  app.get("/api/ops/reports/preview", async (req, reply) => {
    await requireManagerOrDev(req, reply);
    const raw = parseOrThrow(ReportPreviewQuerySchema, req.query ?? {});
    const range = resolveDateRange(raw.startDate ?? raw.dateFrom, raw.endDate ?? raw.dateTo);
    const data = await queryReportData(range, raw);

    return {
      dateRange: {
        startDate: range.startDate,
        endDate: range.endDate,
        startDateWib: range.startDateWib,
        endDateWib: range.endDateWib,
        days: range.days,
      },
      ...data,
    };
  });

  app.post("/api/ops/reports/export", async (req, reply) => {
    const { staff } = await requireManagerOrDev(req, reply);
    const body = parseOrThrow(ReportExportBodySchema, req.body ?? {});
    const range = resolveDateRange(body.startDate, body.endDate);
    const data = await queryReportData(range, body);
    const reportId = `rpt_${generateNonSequentialId(18)}`;

    await appendAuditLog(deps.pool, {
      actorId: staff.id,
      actorRole: staff.role,
      eventType: "REPORT_GENERATED",
      targetType: "report",
      targetId: reportId,
      afterJson: {
        format: body.format,
        startDate: range.startDate,
        endDate: range.endDate,
        startDateWib: range.startDateWib,
        endDateWib: range.endDateWib,
        filters: {
          gender: body.gender ?? null,
          origin: body.origin ?? null,
          paymentChannel: body.paymentChannel ?? null,
          orderStatus: body.orderStatus ?? null,
          province: body.province ?? null,
        },
        ...data.summary,
      },
      ipSummary: summarizeIp(req.ip),
    });

    await emitOpsNotification(deps.pool, {
      recipientScope: "role:staff_managers_devs",
      category: "reports",
      eventType: "REPORT_GENERATED",
      title: `Sales Report Generated (${body.format.toUpperCase()})`,
      body: `${staff.full_name} (${staff.role}) generated/downloaded sales report ${range.startDate} to ${range.endDate}.`,
      linkPath: "/admin/reports",
      metadata: { reportId, format: body.format, startDate: range.startDate, endDate: range.endDate },
    });

    const baseName = `aus-sales-report-${range.startDate}-to-${range.endDate}`;
    reply.header("X-Content-Type-Options", "nosniff");

    if (body.format === "csv") {
      const s = data.summary;
      const lines: string[] = [
        `report_period_wib,${csvCell(`${range.startDateWib} to ${range.endDateWib}`)}`,
        `generated_at_wib,${csvCell(formatDateWib(new Date(), true))}`,
        `order_count,${s.orderCount}`,
        `merchandise_subtotal_idr,${s.merchandiseSubtotalIdr}`,
        `discount_amount_idr,${s.discountAmountIdr}`,
        `net_merchandise_idr,${s.netMerchandiseIdr}`,
        `shipping_fee_idr,${s.shippingFeeIdr}`,
        `service_charge_amount_idr,${s.serviceChargeAmountIdr}`,
        `tax_amount_idr,${s.taxAmountIdr}`,
        `total_payment_idr,${s.totalPaymentIdr}`,
        "",
        [
          "order_lookup_code",
          "date_wib",
          "timestamp_wib",
          "status",
          "payment_channel",
          "payment_status",
          "shipping_province",
          "coupon_code",
          "merchandise_subtotal_idr",
          "discount_amount_idr",
          "net_merchandise_idr",
          "shipping_fee_idr",
          "service_charge_amount_idr",
          "tax_amount_idr",
          "total_payment_idr",
        ].join(","),
      ];
      for (const o of data.orders) {
        lines.push(
          [
            csvCell(o.lookupCode),
            csvCell(o.createdAtDateWib),
            csvCell(o.createdAtWib),
            csvCell(o.status),
            csvCell(o.paymentChannel),
            csvCell(o.paymentStatus),
            csvCell(o.shippingProvince),
            csvCell(o.couponCode ?? ""),
            csvCell(o.merchandiseSubtotalIdr),
            csvCell(o.discountAmountIdr),
            csvCell(o.netMerchandiseIdr),
            csvCell(o.shippingFeeIdr),
            csvCell(o.serviceChargeAmountIdr),
            csvCell(o.taxAmountIdr),
            csvCell(o.totalPaymentIdr),
          ].join(",")
        );
      }
      reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${baseName}.csv"`)
        .send(lines.join("\n"));
      return;
    }

    if (body.format === "html") {
      const s = data.summary;
      const html = buildPrintableHtmlReport({
        title: "Alpha Universal Sneakers — Reconciled Sales Report",
        subtitle: `Period (WIB / Asia/Jakarta): ${range.startDateWib} to ${range.endDateWib}`,
        generatedAtWib: formatDateWib(new Date(), true),
        summaryPairs: [
          { label: "Total Orders", value: s.orderCount },
          { label: "Gross Merchandise", value: formatIdr(s.merchandiseSubtotalIdr) },
          { label: "Discounts", value: `-${formatIdr(s.discountAmountIdr)}` },
          { label: "Net Revenue", value: formatIdr(s.netMerchandiseIdr) },
          { label: "Tax (PPN)", value: formatIdr(s.taxAmountIdr) },
          { label: "Service Fees", value: formatIdr(s.serviceChargeAmountIdr) },
          { label: "Grand Total Payment", value: formatIdr(s.totalPaymentIdr) },
        ],
        headers: [
          "Order Code",
          "Timestamp (WIB)",
          "Status",
          "Payment",
          "Courier",
          "Province",
          "Coupon",
          "Gross (IDR)",
          "Discount (IDR)",
          "Tax (IDR)",
          "Fee (IDR)",
          "Net (IDR)",
          "Total (IDR)",
        ],
        rows: data.orders.map((o) => [
          o.lookupCode,
          o.createdAtWib,
          o.status,
          o.paymentChannel,
          o.courierName,
          o.shippingProvince,
          o.couponCode ?? "—",
          o.merchandiseSubtotalIdr,
          o.discountAmountIdr,
          o.taxAmountIdr,
          o.serviceChargeAmountIdr,
          o.netMerchandiseIdr,
          o.totalPaymentIdr,
        ]),
        footerNote: "Reconciled integer IDR snapshot. Zero raw unmasked customer PII included.",
      });
      reply
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${baseName}.html"`)
        .send(html);
      return;
    }

    const pdfBuffer = await renderReportPdf({
      range,
      activeFeeConfig: data.activeFeeConfig,
      summary: data.summary,
      orders: data.orders,
    });
    reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `attachment; filename="${baseName}.pdf"`)
      .send(pdfBuffer);
  });
}
