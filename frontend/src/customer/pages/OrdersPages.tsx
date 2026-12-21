import { CheckCircle2, Clock, Printer, RotateCcw, Star, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ApiErrorBanner,
  PermissionGuardCard,
  StatusBadge,
  TableSkeleton,
  UiStatePreviewBar,
  ValidationSummary,
} from "@common/components/States";
import { SneakerEmptyState } from "@common/components/SneakerEmptyState";
import { formatDateWib, formatIdr } from "@common/format";
import { useUiStateMode } from "@common/useUiStateMode";
import { useCustomer } from "../context/CustomerContext";
import {
  createReturnRequestMock,
  createVerifiedReviewMock,
  isReturnWindowEligible,
} from "../services/customerApi";
import {
  customerLiveApi,
  type LiveOrderDetail,
} from "../services/liveClient";

const STATUS_TONE = {
  pending_payment: "warning",
  paid: "success",
  packing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  refunded: "danger",
} as const;

export function OrdersPage() {
  const { orders } = useCustomer();
  const [stateMode, setStateMode] = useUiStateMode("populated");
  const [tab, setTab] = useState<"all" | "ongoing" | "succeed" | "cancelled">("all");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [q, setQ] = useState("");

  const filtered = orders.filter((o) => {
    if (tab !== "all" && o.bucket !== tab) return false;
    if (paymentFilter && o.paymentChannel !== paymentFilter) return false;
    if (q.trim() && !o.lookupCode.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.02em]">
          My Orders
        </h1>
        <UiStatePreviewBar value={stateMode} onChange={setStateMode} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
          {(["all", "ongoing", "succeed", "cancelled"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium capitalize cursor-pointer ${
                tab === t
                  ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
              }`}
            >
              {t === "ongoing" ? "On-Going" : t}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 w-full sm:w-auto">
          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            aria-label="Filter by payment method"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px]"
          >
            <option value="">All Payments</option>
            <option value="gopay">GoPay</option>
            <option value="ovo">OVO</option>
            <option value="dana">DANA</option>
            <option value="qris">QRIS</option>
            <option value="va_bca">BCA VA</option>
            <option value="alfamart">Alfamart</option>
            <option value="indomaret">Indomaret</option>
          </select>
          <input
            type="search"
            aria-label="Search order code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search order code (e.g., AUS-8K4P2M)"
            className="h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] flex-1 sm:w-[240px]"
          />
        </div>
      </div>

      {stateMode === "guard" ? (
        <PermissionGuardCard
          title="Order Owner Only"
          message="Orders are protected by server-verified ownership checks (Anti-IDOR)."
          actionLabel="Back to Orders"
          onAction={() => setStateMode("populated")}
        />
      ) : stateMode === "error" ? (
        <ApiErrorBanner onRetry={() => setStateMode("populated")} />
      ) : stateMode === "loading" ? (
        <TableSkeleton rows={4} />
      ) : stateMode === "empty" || filtered.length === 0 ? (
        <SneakerEmptyState
          title="No orders match filters"
          description="Switch status tabs or start shopping for your next pair."
          action={
            <button
              type="button"
              onClick={() => {
                setTab("all");
                setPaymentFilter("");
                setQ("");
                setStateMode("populated");
              }}
              className="h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold cursor-pointer"
            >
              Show All Orders
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((o) => {
            const first = o.items[0]!;
            return (
              <Link
                key={o.orderToken}
                to={`/orders/${o.orderToken}`}
                className="block rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)] text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                      {o.lookupCode}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {formatDateWib(o.createdAt)}
                    </span>
                  </div>
                  <StatusBadge tone={STATUS_TONE[o.status]}>
                    {o.status.replace("_", " ")}
                  </StatusBadge>
                </div>
                <div className="pt-3 flex items-center gap-4">
                  <img
                    src={first.image}
                    alt=""
                    className="w-16 h-16 rounded-[var(--radius-md)] bg-[var(--bg-surface)] object-contain p-1.5 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                      {first.name}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {first.colorway} · EU {first.sizeEu} · Qty {first.qty} · {o.courierName} {o.courierTier}
                    </p>
                  </div>
                  <span className="font-mono-num text-[15px] font-semibold shrink-0">
                    {formatIdr(o.totalIdr)}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function OrderDetailPage() {
  const { orderToken } = useParams();
  const {
    liveMode,
    orders,
    user,
    reviews,
    returnRequests,
    cancelUnpaidOrder,
    addReview,
    addReturnRequest,
    refreshOrders,
  } = useCustomer();

  const [liveDetail, setLiveDetail] = useState<LiveOrderDetail | null>(null);
  const [liveLoading, setLiveLoading] = useState(liveMode);

  const mockOrder = orders.find((o) => o.orderToken === orderToken);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnType, setReturnType] = useState<"size_exchange" | "refund">("size_exchange");
  const [requestedSizeEu, setRequestedSizeEu] = useState(43);
  const [returnReason, setReturnReason] = useState("");
  const [returnError, setReturnError] = useState<string | null>(null);

  const loadLiveOrder = () => {
    if (!liveMode || !orderToken) return;
    setLiveLoading(true);
    customerLiveApi
      .getOrderDetail(orderToken)
      .then((d) => setLiveDetail(d))
      .catch(() => setLiveDetail(null))
      .finally(() => setLiveLoading(false));
  };

  useEffect(() => {
    loadLiveOrder();
  }, [liveMode, orderToken]);

  const order = liveMode
    ? liveDetail
      ? {
          orderToken: liveDetail.orderToken,
          lookupCode: liveDetail.lookupCode,
          status: liveDetail.status,
          bucket: liveDetail.bucket,
          createdAt: liveDetail.createdAt,
          deliveredAt: liveDetail.deliveredAt ?? undefined,
          courierName: liveDetail.courier.name,
          courierTier: liveDetail.courier.tier,
          awb: liveDetail.courier.awbTrackingNumber,
          paymentChannel: liveDetail.paymentChannel,
          paymentLabel: liveDetail.paymentChannel.toUpperCase().replace("_", " "),
          subtotalIdr: liveDetail.pricing.merchandiseSubtotalIdr,
          discountIdr: liveDetail.pricing.discountAmountIdr,
          shippingFeeIdr: liveDetail.pricing.shippingFeeIdr,
          serviceChargeIdr: liveDetail.pricing.serviceChargeAmountIdr,
          taxIdr: liveDetail.pricing.taxAmountIdr,
          totalIdr: liveDetail.pricing.totalPaymentIdr,
          couponCode: liveDetail.pricing.couponCode,
          shippingCoordinates: liveDetail.shippingCoordinates ?? undefined,
          items: liveDetail.items.map((it) => ({
            productId: it.productId,
            name: it.productName,
            brand: it.brand,
            colorway: it.colorway,
            sizeEu: it.sizeEu,
            qty: it.quantity,
            unitPriceIdr: it.unitPriceIdr,
            image: "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
          })),
          timeline: liveDetail.timeline,
        }
      : undefined
    : mockOrder;

  if (liveMode && liveLoading) {
    return (
      <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-10">
        <div className="h-[360px] rounded-[var(--radius-xl)] skeleton-pulse" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="mx-auto max-w-[900px] px-4 sm:px-6 py-10">
        <SneakerEmptyState
          title="Order not found (HTTP 404)"
          description="Orders are strictly protected by non-sequential tokens and ownership checks."
          action={
            <Link
              to="/orders"
              className="inline-flex items-center h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[14px] font-semibold"
            >
              Back to My Orders
            </Link>
          }
        />
      </div>
    );
  }

  const existingReview = reviews.find((r) => r.orderToken === order.orderToken);
  const existingReturn =
    liveMode && liveDetail?.returns[0]
      ? { requestCode: liveDetail.returns[0].requestCode }
      : returnRequests.find((r) => r.orderToken === order.orderToken);
  const returnEligible = isReturnWindowEligible(order.deliveredAt);

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode && liveDetail) {
      try {
        const res = await customerLiveApi.createReview({
          orderId: liveDetail.orderId,
          productId: liveDetail.items[0]!.productId,
          rating,
          comment: reviewComment.trim(),
        });
        addReview({
          id: res.id,
          productId: res.productId,
          orderToken: liveDetail.orderToken,
          author: user?.fullName ?? "Verified Buyer",
          city: liveDetail.shippingProvince,
          rating: res.rating,
          dateIso: res.createdAt,
          verified: true,
          sizeBought: `EU ${liveDetail.items[0]!.sizeEu}`,
          comment: res.comment,
        });
        setReviewError(null);
        setReviewModalOpen(false);
      } catch (err) {
        setReviewError(err instanceof Error ? err.message : "Failed to submit review.");
      }
      return;
    }
    const res = createVerifiedReviewMock({
      order,
      productId: order.items[0]!.productId,
      rating,
      comment: reviewComment,
      authorName: user?.fullName ?? "Verified Buyer",
      city: "Jakarta Selatan",
    });
    if (!res.ok) {
      setReviewError(res.error);
      return;
    }
    addReview(res.review);
    setReviewError(null);
    setReviewModalOpen(false);
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveMode && liveDetail) {
      try {
        const item = liveDetail.items[0]!;
        const res = await customerLiveApi.createReturn({
          orderId: liveDetail.orderId,
          orderItemId: item.id,
          requestType: returnType,
          requestedVariantId: returnType === "size_exchange" ? item.variantId : undefined,
          reason: returnReason.trim(),
        });
        addReturnRequest({
          id: res.id,
          requestCode: res.requestCode,
          orderToken: liveDetail.orderToken,
          orderLookupCode: liveDetail.lookupCode,
          requestType: res.requestType,
          requestedSizeEu: returnType === "size_exchange" ? requestedSizeEu : undefined,
          reason: returnReason.trim(),
          status: "submitted",
          createdAt: res.createdAt,
        });
        setReturnError(null);
        setReturnModalOpen(false);
        loadLiveOrder();
      } catch (err) {
        setReturnError(err instanceof Error ? err.message : "Failed to submit return request.");
      }
      return;
    }
    const res = createReturnRequestMock({
      order,
      requestType: returnType,
      requestedSizeEu: returnType === "size_exchange" ? requestedSizeEu : undefined,
      reason: returnReason,
    });
    if (!res.ok) {
      setReturnError(res.error);
      return;
    }
    addReturnRequest(res.request);
    setReturnError(null);
    setReturnModalOpen(false);
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="space-y-2 border-b border-[var(--border-subtle)] pb-5">
        <nav aria-label="Breadcrumb" className="text-[12px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Link to="/" className="hover:text-[var(--text-primary)]">Home</Link>
          <span>/</span>
          <Link to="/orders" className="hover:text-[var(--text-primary)]">Orders</Link>
          <span>/</span>
          <span className="font-mono text-[var(--text-primary)]">{order.lookupCode}</span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/orders" className="text-[12px] brand-link font-semibold hover:underline">
              ← Back to Orders
            </Link>
            <div className="flex flex-wrap items-center gap-2.5 mt-1">
              <h1 className="font-display text-[26px] sm:text-[30px] font-extrabold tracking-[-0.02em]">
                Order <span className="font-mono-num">{order.lookupCode}</span>
              </h1>
              <StatusBadge tone={STATUS_TONE[order.status]}>
                {order.status.replace("_", " ")}
              </StatusBadge>
            </div>
            <p className="text-[12px] font-mono text-[var(--text-muted)] mt-0.5">
              Placed {formatDateWib(order.createdAt, true)}
              {order.awb ? ` · AWB ${order.awb}` : ""}
            </p>
          </div>
          <div className="no-print flex flex-wrap gap-2">
            {order.status === "pending_payment" && (
              <>
                <Link
                  to={`/pay/${order.orderToken}`}
                  className="h-9 px-4 rounded-full bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center"
                >
                  Complete Payment
                </Link>
                <button
                  type="button"
                  onClick={async () => {
                    if (liveMode) {
                      await customerLiveApi.cancelOrder(order.orderToken);
                      await refreshOrders();
                      loadLiveOrder();
                      return;
                    }
                    cancelUnpaidOrder(order.orderToken);
                  }}
                  className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] font-medium text-[var(--status-danger-ink)] cursor-pointer"
                >
                  Cancel Order
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="h-9 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" aria-hidden="true" />
              Print Receipt
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Account Quick-Nav Sidebar (05_order_tracking.jpeg — zero loyalty points/locker) */}
        <aside className="no-print hidden lg:block lg:col-span-3 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1">
          {[
            { label: "Profile Information", to: "/settings/profile" },
            { label: "Order History & Tracking", to: "/orders", active: true },
            { label: "My Wishlist", to: "/wishlist" },
            { label: "Delivery Addresses", to: "/settings/addresses" },
            { label: "Live Staff Chat", to: "/chat" },
            { label: "Help & Support", to: "/help" },
            { label: "Settings & Privacy", to: "/settings/privacy" },
          ].map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`block px-3.5 py-2.5 rounded-[var(--radius-md)] text-[13px] font-medium transition-colors ${
                item.active
                  ? "bg-[var(--bg-peach)] text-[var(--text-primary)] font-semibold border-l-[3px] border-l-[var(--brand-primary-aa)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </aside>

        <div className="lg:col-span-9 space-y-5">
          {/* Active Order Card w/ Horizontal Progress Stepper (05_order_tracking.jpeg) */}
          <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            <div className="px-5 py-3.5 bg-[var(--bg-peach-soft)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="font-bold text-[var(--text-primary)]">
                Tracking Status · <span className="font-mono-num">{order.lookupCode}</span>
              </span>
              <span className="font-mono-num text-[var(--text-secondary)]">
                Total: <strong className="text-[var(--text-primary)]">{formatIdr(order.totalIdr)}</strong>
              </span>
            </div>

            <div className="p-5 space-y-6">
              {/* 5-Stage Horizontal Progress Stepper */}
              <div className="overflow-x-auto pb-1">
                <ol className="flex items-start justify-between min-w-[520px] gap-2">
                  {[
                    { key: "placed", label: "Order Confirmed", done: true },
                    { key: "paid", label: "Payment Verified", done: ["paid", "packing", "shipped", "delivered"].includes(order.status) },
                    { key: "packing", label: "Processed & Packed", done: ["packing", "shipped", "delivered"].includes(order.status) },
                    { key: "shipped", label: `Shipped · ${order.courierName}`, done: ["shipped", "delivered"].includes(order.status) },
                    { key: "delivered", label: "Delivered", done: order.status === "delivered" },
                  ].map((st, idx, arr) => (
                    <li key={st.key} className="flex-1 flex flex-col items-center text-center relative">
                      {idx < arr.length - 1 && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-[13px] left-[calc(50%+14px)] right-[calc(-50%+14px)] h-[2px] ${
                            st.done && arr[idx + 1]?.done ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-subtle)]"
                          }`}
                        />
                      )}
                      <span
                        className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold border-2 ${
                          st.done
                            ? "bg-[var(--brand-primary-aa)] border-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                            : "bg-[var(--bg-canvas)] border-[var(--border-strong)] text-[var(--text-muted)]"
                        }`}
                      >
                        {st.done ? "✓" : idx + 1}
                      </span>
                      <span className="mt-2 text-[11px] font-semibold text-[var(--text-primary)] leading-tight">
                        {st.label}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Courier + AWB + Items Block */}
              <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Courier</p>
                      <p className="font-semibold text-[var(--text-primary)]">{order.courierName} {order.courierTier}</p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Tracking Number (AWB)</p>
                      <p className="font-mono-num font-semibold text-[var(--text-primary)]">{order.awb ?? "Pending dispatch"}</p>
                    </div>
                  </div>
                  {order.shippingCoordinates && (
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Delivery Pinpoint</p>
                      <p data-testid="order-shipping-coords" className="font-mono-num text-[var(--text-secondary)]">
                        {order.shippingCoordinates.lat.toFixed(4)}, {order.shippingCoordinates.lng.toFixed(4)}
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">Order Items</p>
                  {order.items.map((it, idx) => (
                    <div key={idx} className="flex items-center gap-3">
                      <img src={it.image} alt="" className="w-11 h-11 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] object-contain p-1 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">{it.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">EU {it.sizeEu} · Qty {it.qty} · {formatIdr(it.unitPriceIdr)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="no-print flex flex-wrap gap-2">
                <Link
                  to="/chat"
                  className="h-9 px-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-peach)] text-[12px] font-semibold inline-flex items-center"
                >
                  Chat With Staff
                </Link>
                <Link
                  to="/help"
                  className="h-9 px-3.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                >
                  Need Help?
                </Link>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-7 space-y-5">
              <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
                <h2 className="text-[16px] font-bold">Tracking Timeline</h2>
                <ol className="space-y-4">
                  {order.timeline.map((step, i) => (
                    <li key={i} className="flex items-start gap-3">
                      {step.done ? (
                        <CheckCircle2 className="w-5 h-5 text-[var(--status-success-ink)] shrink-0 mt-0.5" />
                      ) : (
                        <Clock className="w-5 h-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {step.label}
                        </p>
                        <p className="text-[12px] text-[var(--text-secondary)]">{step.detail}</p>
                        <p className="text-[11px] font-mono text-[var(--text-muted)]">
                          {formatDateWib(step.at, true)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              {order.status === "delivered" && (
                <section className="no-print rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={Boolean(existingReview)}
                      onClick={() => setReviewModalOpen(true)}
                      className="h-10 px-4 rounded-full bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Star className="w-4 h-4" />
                      {existingReview
                        ? `${existingReview.rating}-Star Review Posted ✓`
                        : "Write Verified Review"}
                    </button>
                    <button
                      type="button"
                      disabled={!returnEligible || Boolean(existingReturn)}
                      onClick={() => setReturnModalOpen(true)}
                      className="h-10 px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4" />
                      {existingReturn
                        ? `Return ${existingReturn.requestCode} Submitted`
                        : "Request 7-Day Return / Exchange"}
                    </button>
                  </div>
                  {!returnEligible && !existingReturn && (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      The 7-day return &amp; size-exchange window from delivery has closed.
                    </p>
                  )}
                </section>
              )}
            </div>

            <aside className="xl:col-span-5 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-peach)] p-5 space-y-3">
              <h2 className="text-[16px] font-bold">Payment Receipt</h2>
              <dl className="space-y-2 text-[13px]">
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Subtotal</dt><dd className="font-mono-num">{formatIdr(order.subtotalIdr)}</dd></div>
                <div className="flex justify-between text-[var(--status-success-ink)]"><dt>Discount</dt><dd className="font-mono-num">-{formatIdr(order.discountIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Shipping ({order.courierName} {order.courierTier})</dt><dd className="font-mono-num">{formatIdr(order.shippingFeeIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Service Charge</dt><dd className="font-mono-num">{formatIdr(order.serviceChargeIdr)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--text-secondary)]">Tax (PPN)</dt><dd className="font-mono-num">{formatIdr(order.taxIdr)}</dd></div>
                <div className="flex justify-between border-t border-[var(--border-strong)] pt-3 text-[15px] font-bold"><dt>Total {order.status === "pending_payment" ? "Due" : "Paid"}</dt><dd className="font-mono-num">{formatIdr(order.totalIdr)}</dd></div>
              </dl>
            </aside>
          </div>
        </div>
      </div>

      {/* Verified Review Modal (FR-12) */}
      <AnimatePresence>
        {reviewModalOpen && (
          <>
            <motion.div
              key="rev-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setReviewModalOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45"
            />
            <motion.div
              key="rev-dlg"
              role="dialog"
              aria-modal="true"
              aria-label="Write verified review"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[18px] font-bold">Write Verified Review</h3>
                <button type="button" onClick={() => setReviewModalOpen(false)} aria-label="Close review modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={submitReview} className="space-y-4">
                {reviewError && <ValidationSummary errors={[reviewError]} />}
                <div className="flex items-center gap-1.5" role="group" aria-label="Star rating">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRating(n)}
                      aria-label={`${n} stars`}
                      aria-pressed={n <= rating}
                      className="p-1 cursor-pointer"
                    >
                      <Star className="w-6 h-6 text-[#C98212]" fill={n <= rating ? "#C98212" : "none"} />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={4}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Share fit, comfort, and box condition..."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                />
                <button type="submit" className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer">
                  Submit Review
                </button>
              </form>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 7-Day Return / Size Exchange Modal (FR-13) */}
      <AnimatePresence>
        {returnModalOpen && (
          <>
            <motion.div
              key="ret-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setReturnModalOpen(false)}
              className="fixed inset-0 z-50 bg-[#15110F]/45"
            />
            <motion.div
              key="ret-dlg"
              role="dialog"
              aria-modal="true"
              aria-label="Request return or size exchange"
              initial={{ opacity: 0, scale: 0.97, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[440px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 space-y-4"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[18px] font-bold">7-Day Return / Exchange</h3>
                <button type="button" onClick={() => setReturnModalOpen(false)} aria-label="Close return modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={submitReturn} className="space-y-4">
                {returnError && <ValidationSummary errors={[returnError]} />}
                <div className="grid grid-cols-2 gap-2">
                  {(["size_exchange", "refund"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setReturnType(t)}
                      aria-pressed={returnType === t}
                      className={`h-9 rounded-[var(--radius-md)] border text-[13px] font-medium cursor-pointer ${
                        returnType === t
                          ? "border-[var(--brand-primary-aa)] bg-[var(--brand-soft)] text-[var(--brand-link-aa)]"
                          : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                      }`}
                    >
                      {t === "size_exchange" ? "Size Exchange" : "Refund"}
                    </button>
                  ))}
                </div>
                {returnType === "size_exchange" && (
                  <label className="block text-[13px]">
                    <span className="font-medium block mb-1">Requested EU Size</span>
                    <select
                      value={requestedSizeEu}
                      onChange={(e) => setRequestedSizeEu(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                    >
                      {[38, 39, 40, 41, 42, 43, 44].map((s) => (
                        <option key={s} value={s}>EU {s}</option>
                      ))}
                    </select>
                  </label>
                )}
                <textarea
                  rows={3}
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Describe why you are requesting a return or size exchange (min 10 chars)..."
                  className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
                />
                <button type="submit" className="w-full h-10 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer">
                  Submit Request
                </button>
              </form>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
