import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  RETURN_EVIDENCE_CHECKLIST_ITEMS,
  formatReturnStatusLabel,
  formatTicketSourceBadge,
  normalizeReturnStatus,
  type ReturnLifecycleStatus,
} from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  parseMultiParam,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";

type ReturnTab =
  | "all"
  | "pending_review"
  | "reviewing"
  | "done_review"
  | "packing"
  | "shipping"
  | "refunded"
  | "delivered"
  | "rejected";

interface DisplayReturn {
  id: string;
  code: string;
  orderCode: string;
  orderToken?: string;
  sourceTicketCode?: string | null;
  type: "refund" | "size_exchange";
  item: string;
  image?: string | null;
  reason: string;
  province?: string;
  status: ReturnLifecycleStatus;
  createdAt: string;
}

interface ReturnDetailState {
  id: string;
  returnCode: string;
  sourceTicketCode: string | null;
  orderToken: string;
  orderLookupCode: string;
  orderTotalIdr: number;
  customerName: string;
  customerEmailMasked: string;
  productName: string;
  productImage: string | null;
  sizeEu: number | null;
  requestedSizeEu: number | null;
  requestType: "refund" | "size_exchange";
  reason: string;
  reviewNotes: string;
  evidenceChecklist: Record<string, boolean>;
  status: ReturnLifecycleStatus;
  replacementAwb: string | null;
  evidenceAttachments: Array<{ id: string; name: string; url: string }>;
  timeline: Array<{ eventType: string; actor: string; atWib: string }>;
  createdAtWib: string;
}

const BADGE_TONE: Record<ReturnLifecycleStatus, "warning" | "info" | "success" | "danger" | "neutral"> = {
  pending_review: "warning",
  reviewing: "info",
  done_review: "info",
  packing: "info",
  shipping: "info",
  refunded: "success",
  delivered: "success",
  rejected: "danger",
};

const NEXT_STEP: Record<
  ReturnLifecycleStatus,
  (type: "refund" | "size_exchange") => { status: ReturnLifecycleStatus; label: string } | null
> = {
  pending_review: () => ({ status: "reviewing", label: "Start Review (Reviewing)" }),
  reviewing: () => ({ status: "done_review", label: "Complete Review (Done Review)" }),
  done_review: () => ({ status: "packing", label: "Move to Packing" }),
  packing: () => ({ status: "shipping", label: "Dispatch (Shipping)" }),
  shipping: (t) =>
    t === "size_exchange"
      ? { status: "delivered", label: "Complete as Delivered" }
      : { status: "refunded", label: "Complete as Refunded" },
  refunded: () => null,
  delivered: () => null,
  rejected: () => null,
};

function ReturnTicketBadge({ type }: { type: "refund" | "size_exchange" }) {
  const sourceType = type === "size_exchange" ? "size_exchange" : "return";
  return (
    <StatusBadge tone={type === "size_exchange" ? "info" : "warning"}>
      {formatTicketSourceBadge(sourceType)}
    </StatusBadge>
  );
}

export function AdminReturnsPage() {
  const { liveMode, returns: mockReturns } = useOps();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") || "";
  const statusFilters = useMemo(
    () =>
      parseMultiParam(searchParams.get("status")).map((s) =>
        normalizeReturnStatus(s)
      ),
    [searchParams]
  );
  const statusFilter: ReturnTab =
    statusFilters.length === 1 ? (statusFilters[0] as ReturnTab) : "all";
  const typeFilters = useMemo(
    () => parseMultiParam(searchParams.get("type")),
    [searchParams]
  );
  const sortOrder = (searchParams.get("sort") === "oldest" ? "oldest" : "newest") as "newest" | "oldest";

  const [draftFilters, setDraftFilters] = useState<{
    statuses: string[];
    types: string[];
    sort: "newest" | "oldest";
  }>({
    statuses: statusFilters,
    types: typeFilters,
    sort: sortOrder,
  });

  const [columnView, setColumnView] = useState<"full" | "compact">("full");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [liveRows, setLiveRows] = useState<DisplayReturn[]>([]);
  const [liveKpis, setLiveKpis] = useState({
    total: 0,
    pendingReview: 0,
    reviewing: 0,
    doneReview: 0,
    packing: 0,
    shipping: 0,
    refunded: 0,
    delivered: 0,
    rejected: 0,
  });

  const setParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val && val !== "all" && !(key === "sort" && val === "newest")) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  useEffect(() => {
    if (!liveMode) return;
    let active = true;
    opsLiveApi
      .listReturns({
        status: statusFilters.length > 0 ? serializeMultiParam(statusFilters) : "all",
        type: typeFilters.length > 0 ? serializeMultiParam(typeFilters) : "all",
        q: q || undefined,
        sort: sortOrder,
        page,
        pageSize,
      })
      .then((res) => {
        if (!active) return;
        if (res.kpis) setLiveKpis(res.kpis);
        setLiveRows(
          res.returns.map((r) => ({
            id: String(r.id ?? ""),
            code: String(r.returnCode ?? r.requestCode ?? ""),
            orderCode: String(r.orderLookupCode ?? ""),
            orderToken: typeof r.orderToken === "string" ? r.orderToken : undefined,
            sourceTicketCode: typeof r.sourceTicketCode === "string" ? r.sourceTicketCode : null,
            type: r.requestType === "refund" ? "refund" : "size_exchange",
            item: r.sizeEu
              ? `${String(r.productName ?? "Order Item")} (EU ${String(r.sizeEu)})`
              : String(r.productName ?? "Order Item"),
            image:
              typeof r.productImage === "string"
                ? r.productImage
                : "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
            reason: String(r.reason ?? ""),
            province: String(r.shippingProvince ?? "Indonesia"),
            status: normalizeReturnStatus(String(r.status ?? "pending_review")),
            createdAt: String(r.createdAt ?? new Date().toISOString()),
          }))
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [liveMode, statusFilters, typeFilters, q, sortOrder, page, pageSize]);

  const mockNormalized: DisplayReturn[] = useMemo(
    () =>
      mockReturns.map((r) => ({
        id: r.id,
        code: r.code,
        orderCode: r.orderCode,
        sourceTicketCode: "TKT-7P2M9K",
        type: r.type,
        item: r.item,
        image: r.image,
        reason: r.reason,
        province: r.province,
        status: normalizeReturnStatus(r.status),
        createdAt: r.createdAt,
      })),
    [mockReturns]
  );

  const kpis = useMemo(() => {
    if (liveMode) return liveKpis;
    return {
      total: mockNormalized.length,
      pendingReview: mockNormalized.filter((r) => r.status === "pending_review").length,
      reviewing: mockNormalized.filter((r) => r.status === "reviewing").length,
      doneReview: mockNormalized.filter((r) => r.status === "done_review").length,
      packing: mockNormalized.filter((r) => r.status === "packing").length,
      shipping: mockNormalized.filter((r) => r.status === "shipping").length,
      refunded: mockNormalized.filter((r) => r.status === "refunded").length,
      delivered: mockNormalized.filter((r) => r.status === "delivered").length,
      rejected: mockNormalized.filter((r) => r.status === "rejected").length,
    };
  }, [liveMode, liveKpis, mockNormalized]);

  const displayRows = useMemo(() => {
    if (liveMode) return liveRows;
    const needle = q.trim().toLowerCase();
    return mockNormalized
      .filter((r) => {
        if (statusFilters.length > 0 && !statusFilters.includes(r.status)) return false;
        if (typeFilters.length > 0 && !typeFilters.includes(r.type)) return false;
        if (
          needle &&
          !r.code.toLowerCase().includes(needle) &&
          !r.orderCode.toLowerCase().includes(needle) &&
          !r.item.toLowerCase().includes(needle) &&
          !(r.sourceTicketCode ?? "").toLowerCase().includes(needle)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        sortOrder === "oldest"
          ? Date.parse(a.createdAt) - Date.parse(b.createdAt)
          : Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
  }, [liveMode, liveRows, mockNormalized, statusFilters, typeFilters, q, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(displayRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = liveMode
    ? displayRows
    : displayRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const tabs: Array<{ id: ReturnTab; label: string; count: number }> = [
    { id: "all", label: "All Requests", count: kpis.total },
    { id: "pending_review", label: "Pending Review", count: kpis.pendingReview },
    { id: "reviewing", label: "Reviewing", count: kpis.reviewing },
    { id: "done_review", label: "Done Review", count: kpis.doneReview },
    { id: "packing", label: "Packing", count: kpis.packing },
    { id: "shipping", label: "Shipping", count: kpis.shipping },
    { id: "refunded", label: "Refunded", count: kpis.refunded },
    { id: "delivered", label: "Delivered", count: kpis.delivered },
    { id: "rejected", label: "Rejected", count: kpis.rejected },
  ];

  const activeFilterCount =
    statusFilters.length +
    typeFilters.length +
    (sortOrder === "oldest" ? 1 : 0);

  return (
    <div className="space-y-5" data-testid="ops-returns-page">
      <div className="space-y-1">
        <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
          Returns &amp; Size Product Exchange
        </h1>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Ticket-driven workflow. Requests appear here after an admin approves and escalates a Product Defect or Size Exchange ticket.
        </p>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
            <span>Pending Review</span>
            <StatusBadge tone="warning">Action</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{kpis.pendingReview}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Proof check queue</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
            <span>Reviewing / Packing</span>
            <StatusBadge tone="info">Review</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">
            {kpis.reviewing + kpis.doneReview + kpis.packing}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Inspecting or packing</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
            <span>Shipping</span>
            <StatusBadge tone="info">Transit</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">{kpis.shipping}</p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Courier dispatched</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-kpi)] p-4">
          <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
            <span>Refunded / Delivered</span>
            <StatusBadge tone="success">Done</StatusBadge>
          </div>
          <p className="font-mono-num text-[24px] font-extrabold mt-1">
            {kpis.refunded + kpis.delivered}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)]">Completed resolutions</p>
        </div>
      </div>

      {/* Single horizontal row of status tabs — never wraps into 2 rows */}
      <div
        role="tablist"
        aria-label="Returns status tabs"
        className="flex items-center gap-4 overflow-x-auto flex-nowrap whitespace-nowrap border-b border-[var(--border-subtle)]"
      >
        {tabs.map((tab) => {
          const isActive = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`returns-tab-${tab.id}`}
              onClick={() => setParam("status", tab.id)}
              className={`pb-2.5 text-[12.5px] font-semibold border-b-2 transition-colors cursor-pointer shrink-0 font-mono-num ${
                isActive
                  ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {/* Search + Compact Apply-Gated FilterPopover */}
      <div className="flex flex-wrap items-center gap-2.5">
        <AdminSearchAutocomplete
          ariaLabel="Search return code, order ID, or item"
          value={q}
          onChange={(next) => setParam("q", next)}
          suggestions={(liveMode ? liveRows : mockNormalized).map(
            (r): AutocompleteSuggestion => ({
              id: `ret-${r.id}`,
              value: r.code,
              label: r.code,
              meta: `${r.orderCode}${r.sourceTicketCode ? ` · ${r.sourceTicketCode}` : ""} · ${r.item}`,
              keywords: [r.orderCode, r.sourceTicketCode ?? "", r.item, r.province ?? ""],
            })
          )}
          placeholder="Search by Return Code, Order ID, Ticket Code, or item..."
          testId="returns-search-input"
          className="relative flex-1 min-w-[200px]"
          inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
        />
        <FilterPopover
          label="Filters"
          title="Returns Filters"
          testId="returns-filter-btn"
          activeCount={activeFilterCount}
          hasDraftChanges={
            serializeMultiParam(draftFilters.statuses) !== serializeMultiParam(statusFilters) ||
            serializeMultiParam(draftFilters.types) !== serializeMultiParam(typeFilters) ||
            draftFilters.sort !== sortOrder
          }
          onOpen={() =>
            setDraftFilters({
              statuses: statusFilters,
              types: typeFilters,
              sort: sortOrder,
            })
          }
          onApply={() => {
            const next = new URLSearchParams(searchParams);
            const st = serializeMultiParam(draftFilters.statuses);
            const ty = serializeMultiParam(draftFilters.types);
            if (st) next.set("status", st);
            else next.delete("status");
            if (ty) next.set("type", ty);
            else next.delete("type");
            if (draftFilters.sort === "oldest") next.set("sort", "oldest");
            else next.delete("sort");
            setSearchParams(next, { replace: true });
            setPage(1);
          }}
          onReset={() => {
            setDraftFilters({ statuses: [], types: [], sort: "newest" });
            const next = new URLSearchParams();
            if (q) next.set("q", q);
            setSearchParams(next, { replace: true });
            setPage(1);
          }}
        >
          <FilterChecklistGroup
            label="Status"
            testIdPrefix="returns-filter-status"
            selected={draftFilters.statuses}
            onChange={(statuses) => setDraftFilters((d) => ({ ...d, statuses }))}
            options={[
              { value: "pending_review", label: "Pending Review" },
              { value: "reviewing", label: "Reviewing" },
              { value: "done_review", label: "Done Review" },
              { value: "packing", label: "Packing" },
              { value: "shipping", label: "Shipping" },
              { value: "refunded", label: "Refunded" },
              { value: "delivered", label: "Delivered" },
              { value: "rejected", label: "Rejected" },
            ]}
          />
          <FilterChecklistGroup
            label="Category / Type"
            testIdPrefix="returns-filter-type"
            selected={draftFilters.types}
            onChange={(types) => setDraftFilters((d) => ({ ...d, types }))}
            options={[
              { value: "refund", label: "Return (Refund)" },
              { value: "size_exchange", label: "Size Exchange" },
            ]}
          />
          <label className="block">
            <span className="font-medium block mb-1">Sort Order</span>
            <select
              aria-label="Sort return requests"
              value={draftFilters.sort}
              onChange={(e) =>
                setDraftFilters((d) => ({
                  ...d,
                  sort: e.target.value === "oldest" ? "oldest" : "newest",
                }))
              }
              className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
            </select>
          </label>
        </FilterPopover>
        <button
          type="button"
          onClick={() => setColumnView((v) => (v === "full" ? "compact" : "full"))}
          className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Columns3 className="w-3.5 h-3.5" aria-hidden="true" />
          {columnView === "full" ? "Full View" : "Compact"}
        </button>
      </div>

      {/* Returns Table */}
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div
          tabIndex={0}
          role="region"
          aria-label="Returns and size exchanges table"
          className="overflow-x-auto"
        >
          <table className="w-full text-[12.5px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Return Code</th>
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Order Code</th>
                <th className="py-3 px-3 font-semibold">Type &amp; Item</th>
                {columnView === "full" && (
                  <th className="py-3 px-3 font-semibold">Source Ticket &amp; Reason</th>
                )}
                {columnView === "full" && (
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">Requested</th>
                )}
                <th className="py-3 px-3 font-semibold whitespace-nowrap">Status</th>
                <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[var(--text-muted)]">
                    No return or size-exchange requests match these filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id} className="h-[64px] hover:bg-[var(--bg-surface)]">
                    <td className="px-3 font-mono font-bold whitespace-nowrap">{r.code}</td>
                    <td className="px-3 font-mono whitespace-nowrap">{r.orderCode}</td>
                    <td className="px-3">
                      <div className="flex items-center gap-2 max-w-[240px]">
                        <img
                          src={r.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                          alt=""
                          width={34}
                          height={34}
                          className="w-8.5 h-8.5 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <ReturnTicketBadge type={r.type} />
                          <p className="text-[11px] text-[var(--text-muted)] truncate">{r.item}</p>
                        </div>
                      </div>
                    </td>
                    {columnView === "full" && (
                      <td className="px-3 max-w-[220px]">
                        <p className="truncate">{r.reason}</p>
                        {r.sourceTicketCode && (
                          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                            From {r.sourceTicketCode}
                          </span>
                        )}
                      </td>
                    )}
                    {columnView === "full" && (
                      <td className="px-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(r.createdAt, true)}
                      </td>
                    )}
                    <td className="px-3 whitespace-nowrap">
                      <StatusBadge tone={BADGE_TONE[r.status]}>
                        {formatReturnStatusLabel(r.status)}
                      </StatusBadge>
                    </td>
                    <td className="px-3 text-right whitespace-nowrap">
                      <Link
                        to={`/admin/returns/${encodeURIComponent(r.code)}`}
                        data-testid={`return-review-link-${r.code}`}
                        className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold inline-flex items-center"
                      >
                        Review Request
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="font-mono-num">
            Page {safePage} of {totalPages} · {displayRows.length} request(s)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              aria-label="Previous returns page"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              aria-label="Next returns page"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="w-8 h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function mapMockReturnToDetail(
  mockReturns: ReturnType<typeof useOps>["returns"],
  orders: ReturnType<typeof useOps>["orders"],
  codeParam: string
): ReturnDetailState | null {
  const normalizedCode = codeParam.trim().toUpperCase();
  const m = mockReturns.find(
    (r) => r.code.toUpperCase() === normalizedCode || r.id === codeParam
  );
  if (!m) return null;
  const linkedOrder = orders.find((o) => o.lookupCode === m.orderCode);
  return {
    id: m.id,
    returnCode: m.code,
    sourceTicketCode: linkedOrder?.linkedTicketCode ?? "TKT-7P2M9K",
    orderToken: linkedOrder?.orderToken ?? "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
    orderLookupCode: m.orderCode,
    orderTotalIdr: linkedOrder?.totalIdr ?? 1850000,
    customerName: "Protected",
    customerEmailMasked: "b***@aus.local",
    productName: m.item,
    productImage: m.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    sizeEu: linkedOrder?.sizeEu ?? 42,
    requestedSizeEu: m.type === "size_exchange" ? (linkedOrder?.sizeEu ?? 42) + 1 : null,
    requestType: m.type,
    reason: m.reason,
    reviewNotes: "",
    evidenceChecklist: {},
    status: normalizeReturnStatus(m.status),
    replacementAwb: m.replacementAwb ?? null,
    evidenceAttachments: [],
    timeline: [
      {
        eventType: "RETURN_ESCALATED_FROM_TICKET",
        actor: "Dewi Kartika (admin_manager)",
        atWib: formatDateWib(m.createdAt, true),
      },
    ],
    createdAtWib: formatDateWib(m.createdAt, true),
  };
}

export function AdminReturnDetailPage() {
  const { returnCode: rawReturnCode = "" } = useParams();
  const returnCode = useMemo(() => {
    try {
      return decodeURIComponent(rawReturnCode);
    } catch {
      return rawReturnCode;
    }
  }, [rawReturnCode]);

  const { liveMode, role, returns: mockReturns, orders } = useOps();
  const canMutate = role !== "developer";

  // BUG-180-01 fix: resolve mock return synchronously so first paint never flashes "not found"
  const initialMock = useMemo(
    () => (liveMode ? null : mapMockReturnToDetail(mockReturns, orders, returnCode)),
    [liveMode, mockReturns, orders, returnCode]
  );

  const [loading, setLoading] = useState(liveMode);
  const [liveDetail, setLiveDetail] = useState<ReturnDetailState | null>(null);
  const [mockOverrides, setMockOverrides] = useState<Partial<ReturnDetailState>>({});
  const detail = liveMode ? liveDetail : initialMock ? { ...initialMock, ...mockOverrides } : null;

  const [notesDraft, setNotesDraft] = useState(initialMock?.reviewNotes ?? "");
  const [checklist, setChecklist] = useState<Record<string, boolean>>(initialMock?.evidenceChecklist ?? {});
  const [awbDraft, setAwbDraft] = useState(initialMock?.replacementAwb ?? "");
  const [confirmNext, setConfirmNext] = useState<{ status: ReturnLifecycleStatus; label: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setToast(null);
    setErrorMsg(null);
    setConfirmNext(null);
    setMockOverrides({});

    if (!liveMode) {
      setNotesDraft(initialMock?.reviewNotes ?? "");
      setChecklist(initialMock?.evidenceChecklist ?? {});
      setAwbDraft(initialMock?.replacementAwb ?? "");
      setLoading(false);
      return;
    }

    let active = true;
    setLiveDetail(null);
    setLoading(true);
    opsLiveApi
      .getReturnDetail(returnCode)
      .then((res) => {
        if (!active) return;
        const r = res.returnRequest;
        const mapped: ReturnDetailState = {
          id: r.id,
          returnCode: r.returnCode,
          sourceTicketCode: r.sourceTicketCode,
          orderToken: r.orderToken,
          orderLookupCode: r.orderLookupCode,
          orderTotalIdr: r.orderTotalIdr,
          customerName: r.customerName,
          customerEmailMasked: r.customerEmailMasked,
          productName: r.productName,
          productImage: r.productImage,
          sizeEu: r.sizeEu,
          requestedSizeEu: r.requestedSizeEu,
          requestType: r.requestType,
          reason: r.reason,
          reviewNotes: r.reviewNotes ?? "",
          evidenceChecklist: r.evidenceChecklist ?? {},
          status: normalizeReturnStatus(r.status),
          replacementAwb: r.replacementAwb,
          evidenceAttachments: r.evidenceAttachments ?? [],
          timeline: r.timeline.map((t) => ({ eventType: t.eventType, actor: t.actor, atWib: t.atWib })),
          createdAtWib: r.createdAtWib,
        };
        setLiveDetail(mapped);
        setNotesDraft(mapped.reviewNotes);
        setChecklist(mapped.evidenceChecklist);
        setAwbDraft(mapped.replacementAwb ?? "");
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : "Failed to load return detail.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, returnCode, initialMock]);

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        data-testid="return-detail-loading"
        className="space-y-4 p-1"
      >
        <div className="h-8 w-56 rounded-[var(--radius-md)] skeleton-pulse" />
        <div className="h-20 rounded-[var(--radius-lg)] skeleton-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 h-64 rounded-[var(--radius-lg)] skeleton-pulse" />
          <div className="lg:col-span-5 h-64 rounded-[var(--radius-lg)] skeleton-pulse" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-3 p-6">
        <p className="text-[14px] font-semibold">Return request not found.</p>
        {errorMsg && <p className="text-[12.5px] text-[var(--status-danger-ink)]">{errorMsg}</p>}
        <Link to="/admin/returns" className="text-[13px] brand-link underline">
          ← Back to Returns &amp; Size Product Exchange
        </Link>
      </div>
    );
  }

  const terminalStep: ReturnLifecycleStatus = detail.requestType === "size_exchange" ? "delivered" : "refunded";
  const steps: ReturnLifecycleStatus[] = [
    "pending_review",
    "reviewing",
    "done_review",
    "packing",
    "shipping",
    terminalStep,
  ];
  const currentIdx = steps.indexOf(detail.status);
  const nextStep = NEXT_STEP[detail.status](detail.requestType);
  const canReject = canMutate && (detail.status === "pending_review" || detail.status === "reviewing");

  const handleSaveNotes = async () => {
    if (!canMutate) return;
    setErrorMsg(null);
    if (liveMode) {
      try {
        await opsLiveApi.updateReturnDetail(
          detail.returnCode,
          { reviewNotes: notesDraft, evidenceChecklist: checklist },
          detail.returnCode
        );
        setToast("Review notes & evidence checklist saved.");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save notes.");
      }
    } else {
      setMockOverrides((prev) => ({
        ...prev,
        reviewNotes: notesDraft,
        evidenceChecklist: checklist,
      }));
      setToast("Review notes & evidence checklist saved.");
    }
  };

  return (
    <div className="space-y-5" data-testid="ops-return-detail-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/admin/returns"
            className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Returns &amp; Size Product Exchange
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-[24px] sm:text-[28px] font-bold">{detail.returnCode}</h1>
            <StatusBadge tone={BADGE_TONE[detail.status]}>
              {formatReturnStatusLabel(detail.status)}
            </StatusBadge>
            <ReturnTicketBadge type={detail.requestType} />
          </div>
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            Order{" "}
            <Link to={`/admin/orders/${detail.orderToken}`} className="font-mono font-semibold brand-link underline">
              {detail.orderLookupCode}
            </Link>
            {detail.sourceTicketCode && (
              <>
                {" · "}From Ticket{" "}
                <Link
                  to={`/admin/tickets?ticket=${encodeURIComponent(detail.sourceTicketCode)}`}
                  className="font-mono font-semibold brand-link underline"
                >
                  {detail.sourceTicketCode}
                </Link>
              </>
            )}
            {" · "}Opened {detail.createdAtWib}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canMutate && <StatusBadge tone="info">Developer Read-Only View</StatusBadge>}
          {canReject && (
            <button
              type="button"
              data-testid="return-reject-btn"
              onClick={() => setConfirmNext({ status: "rejected", label: "Reject Request" })}
              className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[13px] font-semibold cursor-pointer"
            >
              Reject
            </button>
          )}
          {canMutate && nextStep && (
            <button
              type="button"
              data-testid="return-advance-btn"
              onClick={() => setConfirmNext(nextStep)}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {nextStep.label}
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && (
        <p role="alert" className="rounded-[var(--radius-md)] bg-[var(--status-danger-bg)] px-4 py-2.5 text-[13px] text-[var(--status-danger-ink)]">
          {errorMsg}
        </p>
      )}

      {/* Lifecycle Stepper */}
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 overflow-x-auto">
        <ol className="flex items-center justify-between gap-2 min-w-[540px]">
          {steps.map((st, idx) => {
            const done = detail.status !== "rejected" && idx < currentIdx;
            const active = st === detail.status;
            return (
              <li key={st} className="flex items-center gap-2 flex-1 last:flex-none">
                <span
                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    done
                      ? "bg-[var(--brand-primary-aa)] border-[var(--brand-primary-aa)] text-[#FFFDF9]"
                      : active
                        ? "border-[var(--brand-primary-aa)] bg-[var(--bg-elevated)]"
                        : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : active ? <span className="w-2 h-2 rounded-full bg-[var(--brand-primary-aa)]" /> : null}
                </span>
                <span className={`text-[12px] font-semibold whitespace-nowrap ${done || active ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}>
                  {formatReturnStatusLabel(st)}
                </span>
                {idx < steps.length - 1 && (
                  <span className={`h-[2px] flex-1 ${done ? "bg-[var(--brand-primary-aa)]" : "bg-[var(--border-subtle)]"}`} />
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Evidence Verification Checklist</h2>
            <div className="space-y-2">
              {RETURN_EVIDENCE_CHECKLIST_ITEMS.map((item) => (
                <label key={item.id} className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canMutate}
                    checked={Boolean(checklist[item.id])}
                    onChange={(e) => setChecklist((c) => ({ ...c, [item.id]: e.target.checked }))}
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Admin Review Notes</h2>
            <textarea
              rows={4}
              disabled={!canMutate}
              data-testid="return-review-notes"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Document physical inspection findings, box condition, and decision rationale..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[12px] flex items-center gap-2">
                <span className="text-[var(--text-muted)]">Replacement / Return AWB:</span>
                <input
                  type="text"
                  disabled={!canMutate}
                  value={awbDraft}
                  onChange={(e) => setAwbDraft(e.target.value.toUpperCase())}
                  placeholder="Optional AWB"
                  className="h-8 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[12px]"
                />
              </label>
              {canMutate && (
                <button
                  type="button"
                  data-testid="return-save-notes-btn"
                  onClick={() => void handleSaveNotes()}
                  className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold cursor-pointer"
                >
                  Save Checklist &amp; Notes
                </button>
              )}
            </div>
          </div>

          {detail.evidenceAttachments.length > 0 && (
            <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
              <h2 className="text-[15px] font-bold">Ticket Evidence Photos</h2>
              <div className="flex flex-wrap gap-3">
                {detail.evidenceAttachments.map((att) => (
                  <img
                    key={att.id}
                    src={att.url}
                    alt={att.name}
                    className="w-24 h-24 rounded-[var(--radius-md)] object-cover border border-[var(--border-subtle)]"
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-bold">Linked Order Summary</h2>
              <Link
                to={`/admin/orders/${detail.orderToken}`}
                className="text-[12px] font-semibold brand-link inline-flex items-center gap-0.5 hover:underline"
              >
                Order Detail <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="flex items-center gap-3">
              <img
                src={detail.productImage ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                alt=""
                className="w-14 h-14 rounded-[var(--radius-md)] shoe-mat object-contain border border-[var(--border-subtle)]"
              />
              <div className="min-w-0 text-[12.5px]">
                <p className="font-bold truncate">{detail.productName}</p>
                <p className="text-[var(--text-muted)]">
                  Size EU {detail.sizeEu ?? "—"}
                  {detail.requestedSizeEu ? ` → EU ${detail.requestedSizeEu}` : ""}
                </p>
                <p className="font-mono-num font-bold mt-0.5">{formatIdr(detail.orderTotalIdr)}</p>
              </div>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-3">
              <strong>Customer Reason:</strong> {detail.reason}
            </p>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Unified Order &amp; Return Timeline</h2>
            <ol className="space-y-3 border-l-2 border-[var(--border-subtle)] pl-4">
              {detail.timeline.map((ev, i) => (
                <li key={i} className="relative text-[12px] space-y-0.5">
                  <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-[var(--brand-primary-aa)]" />
                  <p className="font-semibold text-[var(--text-primary)]">{ev.eventType.replace(/_/g, " ")}</p>
                  <p className="text-[var(--text-muted)]">{ev.actor} · <span className="font-mono">{ev.atWib}</span></p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      {confirmNext && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmNext(null)}
          title={`${confirmNext.label} · ${detail.returnCode}`}
          description="Type exact Return Code to advance status and sync the unified order timeline."
          expectedToken={detail.returnCode}
          risk={confirmNext.status === "rejected" ? "destructive" : "standard"}
          diffs={[
            { field: "status", before: formatReturnStatusLabel(detail.status), after: formatReturnStatusLabel(confirmNext.status) },
          ]}
          onConfirm={async (token) => {
            const target = confirmNext.status;
            setConfirmNext(null);
            if (liveMode) {
              try {
                await opsLiveApi.updateReturnDetail(
                  detail.returnCode,
                  {
                    status: target,
                    reviewNotes: notesDraft,
                    evidenceChecklist: checklist,
                    replacementAwb: awbDraft.trim() || undefined,
                  },
                  token
                );
                const refreshed = await opsLiveApi.getReturnDetail(detail.returnCode);
                const r = refreshed.returnRequest;
                setLiveDetail((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: normalizeReturnStatus(r.status),
                        timeline: r.timeline.map((t) => ({ eventType: t.eventType, actor: t.actor, atWib: t.atWib })),
                      }
                    : prev
                );
                setToast(`${detail.returnCode} updated to ${formatReturnStatusLabel(target)}.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Failed to update return status.");
              }
            } else {
              setMockOverrides((prev) => ({
                ...prev,
                status: target,
                timeline: [
                  ...detail.timeline,
                  {
                    eventType: `RETURN_${target.toUpperCase()}`,
                    actor: "Staff",
                    atWib: formatDateWib(new Date().toISOString(), true),
                  },
                ],
              }));
              setToast(`${detail.returnCode} updated to ${formatReturnStatusLabel(target)}.`);
            }
          }}
        />
      )}
    </div>
  );
}
