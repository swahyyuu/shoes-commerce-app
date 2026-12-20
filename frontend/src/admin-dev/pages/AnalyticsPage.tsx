import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { StaffRole } from "@aus/shared/contracts/common";
import { InfoTooltip } from "@common/components/InfoTooltip";
import {
  ApiErrorBanner,
  ChartCardSkeleton,
  PermissionGuardCard,
  UiStatePreviewBar,
} from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import {
  ANALYTICS_COUPON_IMPACT,
  ANALYTICS_EU_SIZE_DEMAND,
  ANALYTICS_GENDER_FUNNEL,
  ANALYTICS_GENDER_SHARE,
  ANALYTICS_ORDER_HEALTH,
  ANALYTICS_ORIGIN_SPLIT,
  ANALYTICS_PAYMENT_METHODS,
  ANALYTICS_TOP_PRODUCTS,
  SEED_ANALYTICS_30_DAYS,
  SEED_PROVINCIAL_SALES,
} from "../data/mockData";

const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

function ChartCard({
  title,
  desc,
  formula,
  className = "",
  children,
}: {
  title: string;
  desc: string;
  formula: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col h-[320px] ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-[14px] sm:text-[15px] font-semibold flex items-center gap-1.5">
          <span>{title}</span>
          <InfoTooltip title={title} description={desc} formula={formula} />
        </h2>
      </div>
      <div className="flex-1 min-h-0">{children}</div>
    </section>
  );
}

/**
 * Dedicated Full E-Commerce Analytics Page (/admin/analytics).
 * Strictly Admin Manager & Developer (Ordinary Admin -> 403 Forbidden).
 * Contains ALL 10 chart panels from PRD FR-17 & DESIGN.md Section 1.3.
 */
export function AnalyticsPage({ role }: { role: StaffRole }) {
  const [stateMode, setStateMode] = useUiStateMode("populated");

  if (role === "ordinary_admin" || stateMode === "guard") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Manager Analytics Restricted"
        message="Full E-Commerce Analytics (/admin/analytics) is restricted to Admin Manager and Developer roles."
        actionLabel="Back to Dashboard"
        onAction={() => window.history.back()}
      />
    );
  }

  const legendFormatter = (value: string) => (
    <span style={{ color: "var(--text-secondary)" }}>{value}</span>
  );

  const dailySeries = SEED_ANALYTICS_30_DAYS.map((d) => ({
    label: formatDateWib(d.dateIso).slice(0, 6),
    grossM: Math.round(d.grossRevenueIdr / 1_000_000),
    netM: Math.round(d.netRevenueIdr / 1_000_000),
    impressions: d.impressionsCount,
    convPct: Number(((d.ordersCount / Math.max(d.uniqueVisitors, 1)) * 100).toFixed(2)),
  }));

  const ttStyle = {
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-strong)",
    borderRadius: 8,
    fontSize: 12,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] sm:text-[30px] font-bold">
            Full E-Commerce Analytics
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] font-mono">
            21 Nov 2026 – 20 Dec 2026 (WIB) · Read-Only aus_analytics_ro_role
          </p>
        </div>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      {stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "loading" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <ChartCardSkeleton key={i} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 1. Revenue Growth */}
          <ChartCard
            className="lg:col-span-8"
            title="1. Revenue Growth (Gross vs Net IDR Juta)"
            desc="Daily gross order value vs. net revenue after coupons."
            formula="grossRevenueIdr & netRevenueIdr (30d WIB)"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 10 }} minTickGap={18} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={34} />
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                <Area type="monotone" dataKey="grossM" name="Gross (M)" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.14} isAnimationActive={false} />
                <Area type="monotone" dataKey="netM" name="Net (M)" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.22} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 2. Payment Methods Donut */}
          <ChartCard
            className="lg:col-span-4"
            title="2. Payment Methods Used"
            desc="Distribution across GoPay, QRIS, Bank VA, OVO, DANA, and Minimarket."
            formula="COUNT(orders) GROUP BY payment_channel"
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={ANALYTICS_PAYMENT_METHODS} dataKey="orders" nameKey="name" innerRadius={50} outerRadius={80} isAnimationActive={false}>
                  {ANALYTICS_PAYMENT_METHODS.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 3. Regions Shipped Horizontal Bar */}
          <ChartCard
            className="lg:col-span-6"
            title="3. Regions Shipped (Top 10 Provinces)"
            desc="Orders fulfilled per Indonesian province."
            formula="COUNT(orders) GROUP BY shipping_province"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={SEED_PROVINCIAL_SALES.slice(0, 7)} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                <XAxis type="number" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <YAxis type="category" dataKey="province" width={104} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                <Tooltip contentStyle={ttStyle} />
                <Bar dataKey="ordersCount" fill="var(--chart-1)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 4. Top Products Ranked Bar */}
          <ChartCard
            className="lg:col-span-6"
            title="4. Top Products (Pairs Sold)"
            desc="Best-selling models overall in active date span."
            formula="SUM(order_items.qty) GROUP BY product_id"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ANALYTICS_TOP_PRODUCTS} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                <XAxis type="number" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <YAxis type="category" dataKey="name" width={125} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
                <Tooltip contentStyle={ttStyle} />
                <Bar dataKey="units" fill="var(--chart-4)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 5. Gender Interactions Grouped Funnel */}
          <ChartCard
            className="lg:col-span-7"
            title="5. Gender Interactions Funnel"
            desc="Views, Add-to-Cart, and Paid Orders by Men/Women/Unisex/Kids."
            formula="page_impressions -> cart_adds -> paid_orders"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ANALYTICS_GENDER_FUNNEL}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="gender" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                <Bar dataKey="views" name="Views" fill="var(--chart-5)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="cart" name="Add to Cart" fill="var(--chart-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="paid" name="Paid Orders" fill="var(--chart-1)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 6. Gender Share Donut */}
          <ChartCard
            className="lg:col-span-5"
            title="6. Gender Interaction Share (%)"
            desc="Share of catalog impressions by gender category."
            formula="views(gender) / total_views * 100"
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={ANALYTICS_GENDER_SHARE} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} isAnimationActive={false}>
                  {ANALYTICS_GENDER_SHARE.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 7. Impressions vs Conversion Combo */}
          <ChartCard
            className="lg:col-span-7"
            title="7. Impressions vs. Conversion Rate"
            desc="First-party daily impressions paired with conversion percentage."
            formula="paid_orders / unique_visitors * 100"
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailySeries.slice(-14)}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 10 }} />
                <YAxis yAxisId="left" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={40} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={34} />
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
                <Bar yAxisId="left" dataKey="impressions" name="Impressions" fill="var(--chart-2)" fillOpacity={0.55} isAnimationActive={false} />
                <Line yAxisId="right" type="monotone" dataKey="convPct" name="Conv %" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 8. Local vs Imported Split */}
          <ChartCard
            className="lg:col-span-5"
            title="8. Local vs. Imported Split (%)"
            desc="Indonesian local brands vs. imported global brands share."
            formula="COUNT(order_items) GROUP BY brand_origin"
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={ANALYTICS_ORIGIN_SPLIT} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} isAnimationActive={false}>
                  <Cell fill="var(--chart-1)" />
                  <Cell fill="var(--chart-4)" />
                </Pie>
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={legendFormatter} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 9. EU Size Demand Histogram */}
          <ChartCard
            className="lg:col-span-4"
            title="9. EU Size Demand"
            desc="Pairs sold by EU size (EU 36–44)."
            formula="SUM(qty) GROUP BY size_eu"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ANALYTICS_EU_SIZE_DEMAND}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="size" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={30} />
                <Tooltip contentStyle={ttStyle} />
                <Bar dataKey="pairs" fill="var(--chart-3)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* 10. Order/Return Health + Coupon AOV Impact */}
          <ChartCard
            className="lg:col-span-4"
            title="10a. Order & Return Health"
            desc="Weekly stacked fulfillment vs. return/cancellation volume."
            formula="COUNT(orders/returns) by week WIB"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ANALYTICS_ORDER_HEALTH}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="week" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                <YAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} width={30} />
                <Tooltip contentStyle={ttStyle} />
                <Legend wrapperStyle={{ fontSize: 10 }} formatter={legendFormatter} />
                <Bar dataKey="delivered" stackId="a" fill="var(--chart-4)" isAnimationActive={false} />
                <Bar dataKey="active" stackId="a" fill="var(--chart-5)" isAnimationActive={false} />
                <Bar dataKey="returned" stackId="a" fill="var(--chart-3)" isAnimationActive={false} />
                <Bar dataKey="cancelled" stackId="a" fill="var(--chart-1)" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            className="lg:col-span-4"
            title="10b. Coupon AOV Impact"
            desc="Average Order Value with vs. without a single non-stackable coupon."
            formula="AVG(total_idr) split by coupon_code IS NOT NULL"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ANALYTICS_COUPON_IMPACT}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                <YAxis
                  tick={{ fill: "var(--text-muted)", fontSize: 10 }}
                  width={54}
                  tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  formatter={(val) => formatIdr(Number(val))}
                  contentStyle={ttStyle}
                />
                <Bar dataKey="aovIdr" name="Avg Order Value" fill="var(--chart-6)" radius={[6, 6, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      )}
    </div>
  );
}
