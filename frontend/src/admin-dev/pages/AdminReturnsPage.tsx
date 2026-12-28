import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Lock,
  ShieldAlert,
  X,
  ZoomIn,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  RETURN_EVIDENCE_CHECKLIST_ITEMS,
  TICKET_PRIORITY_LABELS,
  formatReturnStatusLabel,
  formatTicketSourceBadge,
  normalizeReturnStatus,
  type ReturnLifecycleStatus,
  type TicketPriority,
} from "@aus/shared/contracts/common";
import { StatusBadge } from "@common/components/States";
import { formatDateWib, formatIdr } from "@common/format";
import { useOps } from "../context/OpsContext";
import { opsLiveApi } from "../services/liveClient";
import {
  getMockTicketSummary,
  reopenMockTicketFromReturn,
} from "./AdminTicketsPage";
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
  sourceTicketStatus: string | null;
  sourceTicketPriority: string | null;
  sourceTicketPriorityLocked: boolean;
  sourceTicketAssigneeName: string | null;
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
  reviewStartedAt: string | null;
  reviewStartedByName: string | null;
  evidenceVerdict: "valid" | "invalid" | null;
  evidenceVerdictNotes: string | null;
  evidenceVerifiedAt: string | null;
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
  const { liveMode, returns: mockReturns, orders } = useOps();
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
      mockReturns.map((r) => {
        const linkedOrd = orders.find((o) => o.lookupCode === r.orderCode);
        return {
          id: r.id,
          code: r.code,
          orderCode: r.orderCode,
          sourceTicketCode: linkedOrd?.linkedTicketCode ?? "TKT-7P2M9K",
          type: r.type,
          item: r.item,
          image: r.image,
          reason: r.reason,
          province: r.province,
          status: normalizeReturnStatus(r.status),
          createdAt: r.createdAt,
        };
      }),
    [mockReturns, orders]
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
          <table className="w-full text-[12px]">
            <thead className="bg-[var(--bg-peach-soft)] text-[var(--text-secondary)] text-left border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Return Code</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Support Ticket Code</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Order Code</th>
                <th className="py-2.5 px-2.5 font-semibold">Type &amp; Item</th>
                {columnView === "full" && (
                  <th className="py-2.5 px-2.5 font-semibold">Reason</th>
                )}
                {columnView === "full" && (
                  <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Requested</th>
                )}
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Status</th>
                <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-[var(--text-muted)]">
                    No return or size-exchange requests match these filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id} className="h-[60px] hover:bg-[var(--bg-surface)]">
                    <td className="px-2.5 font-mono font-bold whitespace-nowrap">{r.code}</td>
                    <td className="px-2.5 font-mono whitespace-nowrap" data-testid={`return-ticket-code-${r.code}`}>
                      {r.sourceTicketCode ? (
                        <Link
                          to={`/admin/tickets/${encodeURIComponent(r.sourceTicketCode)}`}
                          className="brand-link hover:underline font-semibold"
                        >
                          {r.sourceTicketCode}
                        </Link>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                    <td className="px-2.5 font-mono whitespace-nowrap">{r.orderCode}</td>
                    <td className="px-2.5">
                      <div className="flex items-center gap-2 max-w-[185px]">
                        <img
                          src={r.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                          alt=""
                          width={32}
                          height={32}
                          className="w-8 h-8 rounded-[var(--radius-sm)] shoe-mat object-contain p-0.5 border border-[var(--border-subtle)] shrink-0"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <ReturnTicketBadge type={r.type} />
                          <p className="text-[11px] text-[var(--text-muted)] truncate">{r.item}</p>
                        </div>
                      </div>
                    </td>
                    {columnView === "full" && (
                      <td className="px-2.5 max-w-[145px]">
                        <p className="truncate">{r.reason}</p>
                      </td>
                    )}
                    {columnView === "full" && (
                      <td className="px-2.5 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatDateWib(r.createdAt, true)}
                      </td>
                    )}
                    <td className="px-2.5 whitespace-nowrap">
                      <StatusBadge tone={BADGE_TONE[r.status]}>
                        {formatReturnStatusLabel(r.status)}
                      </StatusBadge>
                    </td>
                    <td className="px-2.5 text-right whitespace-nowrap">
                      <Link
                        to={`/admin/returns/${encodeURIComponent(r.code)}`}
                        data-testid={`return-review-link-${r.code}`}
                        className="h-8 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[11.5px] font-semibold inline-flex items-center"
                      >
                        Review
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
  const ticketCode = linkedOrder?.linkedTicketCode ?? "TKT-7P2M9K";
  const mockTkt = getMockTicketSummary(ticketCode);
  const baseImg = m.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp";
  const angleImg = baseImg.replace("01-hero.webp", "02-angle.webp");
  return {
    id: m.id,
    returnCode: m.code,
    sourceTicketCode: ticketCode,
    sourceTicketStatus: mockTkt?.status ?? "open",
    sourceTicketPriority: mockTkt?.priority ?? "none",
    sourceTicketPriorityLocked: mockTkt?.priorityLocked ?? false,
    sourceTicketAssigneeName: mockTkt?.assigneeName ?? null,
    orderToken: linkedOrder?.orderToken ?? "ord_tkn_B4nQ8yWrM3kP6vCx", // gitleaks:allow
    orderLookupCode: m.orderCode,
    orderTotalIdr: linkedOrder?.totalIdr ?? 1850000,
    customerName: "Protected",
    customerEmailMasked: "b***@aus.local",
    productName: m.item,
    productImage: baseImg,
    sizeEu: linkedOrder?.sizeEu ?? 42,
    requestedSizeEu: m.type === "size_exchange" ? (linkedOrder?.sizeEu ?? 42) + 1 : null,
    requestType: m.type,
    reason: m.reason,
    reviewNotes: "",
    evidenceChecklist: {},
    reviewStartedAt: normalizeReturnStatus(m.status) === "pending_review" ? null : m.createdAt,
    reviewStartedByName: normalizeReturnStatus(m.status) === "pending_review" ? null : "Dewi Kartika",
    evidenceVerdict: null,
    evidenceVerdictNotes: null,
    evidenceVerifiedAt: null,
    status: normalizeReturnStatus(m.status),
    replacementAwb: m.replacementAwb ?? null,
    evidenceAttachments: [
      { id: "tka_mock_ev_1", name: "complaint-hero-proof.webp", url: baseImg },
      { id: "tka_mock_ev_2", name: "complaint-angle-proof.webp", url: angleImg },
    ],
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

  const { liveMode, role, staffUser, returns: mockReturns, orders, refreshOrders } = useOps();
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
  const [startReviewConfirmOpen, setStartReviewConfirmOpen] = useState(false);
  const [verdictConfirm, setVerdictConfirm] = useState<"valid" | "invalid" | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checklistError, setChecklistError] = useState<string | null>(null);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIdx(null);
      if (!detail || detail.evidenceAttachments.length === 0) return;
      if (e.key === "ArrowRight") {
        setLightboxIdx((i) => (i === null ? null : (i + 1) % detail.evidenceAttachments.length));
      }
      if (e.key === "ArrowLeft") {
        setLightboxIdx((i) =>
          i === null
            ? null
            : (i - 1 + detail.evidenceAttachments.length) % detail.evidenceAttachments.length
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx, detail]);

  useEffect(() => {
    setToast(null);
    setErrorMsg(null);
    setChecklistError(null);
    setConfirmNext(null);
    setStartReviewConfirmOpen(false);
    setVerdictConfirm(null);
    setLightboxIdx(null);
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
          sourceTicketStatus: r.sourceTicketStatus ?? null,
          sourceTicketPriority: r.sourceTicketPriority ?? null,
          sourceTicketPriorityLocked: Boolean(r.sourceTicketPriorityLocked),
          sourceTicketAssigneeName: r.sourceTicketAssigneeName ?? null,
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
          reviewStartedAt: r.reviewStartedAt ?? null,
          reviewStartedByName: r.reviewStartedByName ?? null,
          evidenceVerdict: r.evidenceVerdict ?? null,
          evidenceVerdictNotes: r.evidenceVerdictNotes ?? null,
          evidenceVerifiedAt: r.evidenceVerifiedAt ?? null,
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
  const reviewStarted = Boolean(detail.reviewStartedAt);
  const checklistUnlocked = canMutate && reviewStarted;
  const allChecksChecked = RETURN_EVIDENCE_CHECKLIST_ITEMS.every((item) => Boolean(checklist[item.id]));
  const canReject = canMutate && (detail.status === "pending_review" || detail.status === "reviewing");

  const handleSaveNotes = async () => {
    if (!canMutate) return;
    setErrorMsg(null);
    if (!reviewStarted) {
      setErrorMsg("Click Start Review to unlock evidence verification.");
      return;
    }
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
          {canMutate && !reviewStarted && (
            <button
              type="button"
              data-testid="return-start-review-btn"
              onClick={() => setStartReviewConfirmOpen(true)}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              Start Review
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          {canMutate && reviewStarted && nextStep && (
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
          {detail.evidenceAttachments.length > 0 && (
            <div
              data-testid="return-evidence-gallery"
              className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold">Carried-Over Complaint Evidence (.webp)</h2>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  Click any image to zoom &amp; re-inspect
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {detail.evidenceAttachments.map((att, idx) => (
                  <button
                    key={att.id}
                    type="button"
                    data-testid={`return-evidence-thumb-${idx}`}
                    onClick={() => setLightboxIdx(idx)}
                    className="group relative aspect-square rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] cursor-pointer text-left"
                    aria-label={`Inspect ${att.name}`}
                  >
                    <img
                      src={att.url}
                      alt={att.name}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute inset-x-0 bottom-0 bg-[#15110F]/70 text-white text-[10.5px] font-mono px-2 py-1 truncate flex items-center justify-between gap-1">
                      <span className="truncate">{att.name}</span>
                      <ZoomIn className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div
            data-testid="return-evidence-checklist-card"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold">Evidence Verification Checklist</h2>
              {detail.evidenceVerdict === "valid" && (
                <StatusBadge tone="success">Proof Verified · Valid</StatusBadge>
              )}
              {detail.evidenceVerdict === "invalid" && (
                <StatusBadge tone="danger">Proof Invalid · Ticket Re-opened</StatusBadge>
              )}
            </div>

            {!reviewStarted && (
              <div
                role="status"
                data-testid="return-checklist-locked-notice"
                className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Click Start Review to unlock evidence verification
                </span>
                {canMutate && (
                  <button
                    type="button"
                    onClick={() => setStartReviewConfirmOpen(true)}
                    className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
                  >
                    Start Review
                  </button>
                )}
              </div>
            )}

            <div className={`space-y-2 ${!checklistUnlocked ? "opacity-60" : ""}`}>
              {RETURN_EVIDENCE_CHECKLIST_ITEMS.map((item) => (
                <label
                  key={item.id}
                  className={`flex items-center gap-2.5 text-[13px] ${checklistUnlocked ? "cursor-pointer" : "cursor-not-allowed"}`}
                >
                  <input
                    type="checkbox"
                    data-testid={`return-check-${item.id}`}
                    disabled={!checklistUnlocked}
                    checked={Boolean(checklist[item.id])}
                    onChange={(e) => setChecklist((c) => ({ ...c, [item.id]: e.target.checked }))}
                    className="w-4 h-4 accent-[var(--brand-primary-aa)]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>

            {checklistError && (
              <p
                role="alert"
                data-testid="return-checklist-error"
                className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/40 bg-[var(--status-danger-bg)] px-3 py-2 text-[12.5px] font-medium text-[var(--status-danger-ink)]"
              >
                {checklistError}
              </p>
            )}

            {canMutate && (
              <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="return-verdict-valid-btn"
                  disabled={!checklistUnlocked}
                  onClick={() => {
                    if (!allChecksChecked) {
                      const msg = "Complete all required evidence verification checks before marking proof valid.";
                      setChecklistError(msg);
                      setErrorMsg(msg);
                      return;
                    }
                    setChecklistError(null);
                    setErrorMsg(null);
                    setVerdictConfirm("valid");
                  }}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--status-success-solid,#15803d)] hover:opacity-95 text-[#FFFDF9] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  Mark Proof Valid
                </button>
                <button
                  type="button"
                  data-testid="return-verdict-invalid-btn"
                  disabled={!checklistUnlocked}
                  onClick={() => {
                    if (!notesDraft.trim()) {
                      const msg = "Enter verification notes explaining why evidence is invalid before re-opening the ticket.";
                      setChecklistError(msg);
                      setErrorMsg(msg);
                      return;
                    }
                    setChecklistError(null);
                    setErrorMsg(null);
                    setVerdictConfirm("invalid");
                  }}
                  className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/50 bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  Mark Proof Invalid &amp; Re-open Ticket
                </button>
              </div>
            )}
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3">
            <h2 className="text-[15px] font-bold">Admin Review Notes</h2>
            <textarea
              rows={4}
              disabled={!checklistUnlocked}
              data-testid="return-review-notes"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Document physical inspection findings, evidence validity notes, and decision rationale..."
              className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] disabled:opacity-60"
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
                  disabled={!checklistUnlocked}
                  data-testid="return-save-notes-btn"
                  onClick={() => void handleSaveNotes()}
                  className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Save Checklist &amp; Notes
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          {detail.sourceTicketCode && (
            <div
              data-testid="return-linked-ticket-card"
              className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold">Linked Support Ticket</h2>
                <Link
                  to={`/admin/tickets/${encodeURIComponent(detail.sourceTicketCode)}`}
                  data-testid="return-open-source-ticket-link"
                  className="text-[12px] font-semibold brand-link inline-flex items-center gap-0.5 hover:underline"
                >
                  Open {detail.sourceTicketCode} <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <StatusBadge tone="neutral">
                  {(detail.sourceTicketStatus ?? "open").replace(/_/g, " ")}
                </StatusBadge>
                <StatusBadge
                  tone={
                    detail.sourceTicketPriority === "urgent"
                      ? "danger"
                      : detail.sourceTicketPriority === "high"
                        ? "warning"
                        : detail.sourceTicketPriority === "normal"
                          ? "info"
                          : "neutral"
                  }
                >
                  {TICKET_PRIORITY_LABELS[(detail.sourceTicketPriority as TicketPriority) ?? "none"] ??
                    detail.sourceTicketPriority ??
                    "None"}
                  {detail.sourceTicketPriorityLocked ? " · Locked" : ""}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[12px] border-t border-[var(--border-subtle)] pt-2.5">
                <div>
                  <span className="text-[var(--text-muted)] block text-[11px]">Customer</span>
                  <span className="font-semibold">{detail.customerName}</span>
                  <span className="block font-mono text-[11px] text-[var(--text-muted)]">
                    {detail.customerEmailMasked}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--text-muted)] block text-[11px]">Responsible Admin</span>
                  <span className="font-semibold">
                    {detail.sourceTicketAssigneeName ?? "Unassigned"}
                  </span>
                </div>
              </div>
            </div>
          )}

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

      {startReviewConfirmOpen && (
        <TypedConfirmCrudModal
          open
          onClose={() => setStartReviewConfirmOpen(false)}
          title={`Start Review · ${detail.returnCode}`}
          description="Type START REVIEW to unlock the Evidence Verification Checklist and audit-log the start of physical/evidence inspection."
          expectedToken="START REVIEW"
          diffs={[
            { field: "evidenceChecklist", before: "Locked", after: "Unlocked" },
            {
              field: "status",
              before: formatReturnStatusLabel(detail.status),
              after: detail.status === "pending_review" ? "Reviewing" : formatReturnStatusLabel(detail.status),
            },
          ]}
          onConfirm={async (token) => {
            setStartReviewConfirmOpen(false);
            setErrorMsg(null);
            if (liveMode) {
              try {
                const res = await opsLiveApi.startReturnReview(detail.returnCode, token);
                const r = res.returnRequest;
                setLiveDetail((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: normalizeReturnStatus(r.status),
                        reviewStartedAt: r.reviewStartedAt,
                        reviewStartedByName: r.reviewStartedByName,
                      }
                    : prev
                );
                setToast(`Review started for ${detail.returnCode}. Evidence checklist unlocked.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Failed to start review.");
              }
            } else {
              const nowIso = new Date().toISOString();
              setMockOverrides((prev) => ({
                ...prev,
                status: detail.status === "pending_review" ? "reviewing" : detail.status,
                reviewStartedAt: nowIso,
                reviewStartedByName: staffUser?.fullName ?? "Staff",
                timeline: [
                  ...detail.timeline,
                  {
                    eventType: "RETURN_REVIEW_STARTED",
                    actor: staffUser?.fullName ?? "Staff",
                    atWib: formatDateWib(nowIso, true),
                  },
                ],
              }));
              setToast(`Review started for ${detail.returnCode}. Evidence checklist unlocked.`);
            }
          }}
        />
      )}

      {verdictConfirm && (
        <TypedConfirmCrudModal
          open
          onClose={() => setVerdictConfirm(null)}
          title={
            verdictConfirm === "valid"
              ? `Confirm Valid Evidence · ${detail.returnCode}`
              : `Invalid Evidence & Re-open Ticket · ${detail.returnCode}`
          }
          description={
            verdictConfirm === "valid"
              ? "Type VERIFY VALID to record valid evidence without re-opening the linked Support Ticket."
              : "Type VERIFY INVALID to record insufficient evidence, notify the customer, re-open the linked Support Ticket, and permanently lock its priority to Urgent."
          }
          expectedToken={verdictConfirm === "valid" ? "VERIFY VALID" : "VERIFY INVALID"}
          risk={verdictConfirm === "invalid" ? "destructive" : "standard"}
          diffs={
            verdictConfirm === "valid"
              ? [
                  { field: "evidenceVerdict", before: detail.evidenceVerdict ?? "Pending", after: "Valid" },
                  { field: "linkedTicket", before: detail.sourceTicketCode ?? "—", after: "Unchanged" },
                ]
              : [
                  { field: "evidenceVerdict", before: detail.evidenceVerdict ?? "Pending", after: "Invalid" },
                  { field: "linkedTicket", before: detail.sourceTicketStatus ?? "closed", after: "Re-opened (Urgent · Locked)" },
                ]
          }
          onConfirm={async (token) => {
            const verdict = verdictConfirm;
            setVerdictConfirm(null);
            setErrorMsg(null);
            setChecklistError(null);
            if (liveMode) {
              try {
                const res = await opsLiveApi.verifyReturnEvidence(
                  detail.returnCode,
                  { checklist, verdict, notes: notesDraft.trim() },
                  token
                );
                const nextStatus = res.returnRequest.status
                  ? normalizeReturnStatus(res.returnRequest.status)
                  : verdict === "valid" && (detail.status === "pending_review" || detail.status === "reviewing")
                    ? "done_review"
                    : detail.status;
                setLiveDetail((prev) =>
                  prev
                    ? {
                        ...prev,
                        status: nextStatus,
                        evidenceVerdict: res.returnRequest.evidenceVerdict,
                        evidenceVerdictNotes: res.returnRequest.evidenceVerdictNotes,
                        evidenceVerifiedAt: res.returnRequest.evidenceVerifiedAt,
                        evidenceChecklist: res.returnRequest.evidenceChecklist,
                        sourceTicketStatus: res.reopenedTicket?.status ?? prev.sourceTicketStatus,
                        sourceTicketPriority: res.reopenedTicket?.priority ?? prev.sourceTicketPriority,
                        sourceTicketPriorityLocked: res.reopenedTicket?.priorityLocked ?? prev.sourceTicketPriorityLocked,
                        timeline: [
                          ...prev.timeline,
                          {
                            eventType:
                              verdict === "valid"
                                ? "RETURN_EVIDENCE_VERIFIED_VALID"
                                : "RETURN_EVIDENCE_VERIFIED_INVALID",
                            actor: staffUser?.fullName ?? "Staff",
                            atWib: formatDateWib(new Date().toISOString(), true),
                          },
                        ],
                      }
                    : prev
                );
                setToast(
                  verdict === "valid"
                    ? "Evidence marked Valid. Return advanced to Done Review — ready to Pack, Ship, and Deliver."
                    : `Evidence marked Invalid. Ticket ${res.reopenedTicket?.ticketCode ?? detail.sourceTicketCode ?? ""} re-opened with permanently locked Urgent priority.`
                );
              } catch (err) {
                const msg = err instanceof Error ? err.message : "Failed to verify evidence.";
                setChecklistError(msg);
                setErrorMsg(msg);
              }
            } else {
              const nowIso = new Date().toISOString();
              const nextStatus: ReturnLifecycleStatus =
                verdict === "valid" && (detail.status === "pending_review" || detail.status === "reviewing")
                  ? "done_review"
                  : detail.status;
              const reopened =
                verdict === "invalid" && detail.sourceTicketCode
                  ? reopenMockTicketFromReturn(
                      detail.sourceTicketCode,
                      detail.returnCode,
                      notesDraft.trim(),
                      staffUser?.fullName ?? "Staff",
                      role
                    )
                  : null;
              setMockOverrides((prev) => ({
                ...prev,
                status: nextStatus,
                evidenceVerdict: verdict,
                evidenceVerdictNotes: notesDraft.trim(),
                evidenceVerifiedAt: nowIso,
                evidenceChecklist: checklist,
                sourceTicketStatus: reopened?.status ?? detail.sourceTicketStatus,
                sourceTicketPriority: reopened?.priority ?? detail.sourceTicketPriority,
                sourceTicketPriorityLocked: reopened?.priorityLocked ?? detail.sourceTicketPriorityLocked,
                timeline: [
                  ...detail.timeline,
                  {
                    eventType:
                      verdict === "valid"
                        ? "RETURN_EVIDENCE_VERIFIED_VALID"
                        : "RETURN_EVIDENCE_VERIFIED_INVALID",
                    actor: staffUser?.fullName ?? "Staff",
                    atWib: formatDateWib(nowIso, true),
                  },
                ],
              }));
              setToast(
                verdict === "valid"
                  ? "Evidence marked Valid. Return advanced to Done Review — ready to Pack, Ship, and Deliver."
                  : `Evidence marked Invalid. Ticket ${detail.sourceTicketCode ?? ""} re-opened with permanently locked Urgent priority.`
              );
            }
          }}
        />
      )}

      {lightboxIdx !== null && detail.evidenceAttachments[lightboxIdx] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Evidence image lightbox"
          data-testid="return-evidence-lightbox"
          className="fixed inset-0 z-[90] bg-black/85 flex items-center justify-center p-4 sm:p-6"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full space-y-3 text-center"
          >
            <button
              type="button"
              aria-label="Close lightbox"
              data-testid="return-lightbox-close"
              onClick={() => setLightboxIdx(null)}
              className="absolute -top-2 right-0 w-9 h-9 rounded-full bg-black/70 text-white hover:bg-black flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <img
              src={detail.evidenceAttachments[lightboxIdx]!.url}
              alt={detail.evidenceAttachments[lightboxIdx]!.name}
              className="max-h-[75vh] mx-auto rounded-[var(--radius-lg)] border border-white/20 bg-white/95 p-3"
            />
            <div className="flex items-center justify-center gap-3 text-white text-[12px] font-mono">
              <button
                type="button"
                aria-label="Previous evidence image"
                disabled={detail.evidenceAttachments.length <= 1}
                onClick={() =>
                  setLightboxIdx(
                    (lightboxIdx - 1 + detail.evidenceAttachments.length) %
                      detail.evidenceAttachments.length
                  )
                }
                className="w-8 h-8 rounded-full border border-white/30 flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <span>
                {detail.evidenceAttachments[lightboxIdx]!.name} ({lightboxIdx + 1}/
                {detail.evidenceAttachments.length})
              </span>
              <button
                type="button"
                aria-label="Next evidence image"
                disabled={detail.evidenceAttachments.length <= 1}
                onClick={() =>
                  setLightboxIdx((lightboxIdx + 1) % detail.evidenceAttachments.length)
                }
                className="w-8 h-8 rounded-full border border-white/30 flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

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
                if (target === "delivered" || target === "refunded") {
                  await refreshOrders().catch(() => undefined);
                }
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
