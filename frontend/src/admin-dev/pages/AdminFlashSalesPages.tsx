import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  EyeOff,
  Plus,
  Settings2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { formatDateWib, formatIdr, slugify } from "@aus/shared/utils/format";
import { numericInputProps, sanitizeNumericInput } from "@common/utils/inputGuards";
import { generateNonSequentialId } from "@aus/shared/utils/ids";
import {
  PermissionGuardCard,
  StatusBadge,
  ValidationSummary,
} from "@common/components/States";
import { useOps } from "../context/OpsContext";
import type { OpsFlashSale, OpsFlashSaleItem, OpsProduct } from "../data/mockData";
import { createAuditEntry, saveFlashSaleMock } from "../services/opsApi";
import { opsLiveApi } from "../services/liveClient";
import { FilterPopover } from "../components/FilterPopover";
import {
  FilterChecklistGroup,
  serializeMultiParam,
} from "../components/FilterChecklistGroup";
import { AdminSearchAutocomplete, type AutocompleteSuggestion } from "../components/AdminSearchAutocomplete";
import { TypedConfirmCrudModal } from "../components/TypedConfirmCrudModal";
import { getFlashSaleProgressPercent } from "../utils/opsHelpers";

type NormalizedFlashStatus = "draft" | "live" | "scheduled" | "paused" | "ended";

function deriveFlashStatus(sale: OpsFlashSale, nowMs = Date.now()): NormalizedFlashStatus {
  if (sale.isDraft || sale.effectiveStatus === "draft") return "draft";
  if (sale.status === "cancelled" || sale.status === "ended" || sale.effectiveStatus === "cancelled" || sale.effectiveStatus === "ended") {
    return "ended";
  }
  if (sale.isPaused || sale.effectiveStatus === "paused") return "paused";
  const endMs = Date.parse(sale.endsAt);
  const startMs = Date.parse(sale.startsAt);
  if (Number.isFinite(endMs) && endMs <= nowMs) return "ended";
  if (Number.isFinite(startMs) && startMs > nowMs) return "scheduled";
  if (!sale.isActive) return "paused";
  return "live";
}

function toWibLocalInput(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return toWibLocalInput(new Date(Date.now() + 86_400_000).toISOString());
  return new Date(ms + 7 * 3600_000).toISOString().slice(0, 16);
}

function wibLocalToIso(localVal: string): string {
  const trimmed = localVal.trim();
  if (!trimmed) return new Date(Date.now() + 86_400_000).toISOString();
  const parsed = Date.parse(`${trimmed}:00+07:00`);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date(Date.now() + 86_400_000).toISOString();
}

/** Next future open WIB slot (tomorrow 00:00 WIB -> +2 days 23:59 WIB) */
function defaultFutureSlot(days = 3): { startLocal: string; endLocal: string } {
  const nowWib = new Date(Date.now() + 7 * 3600_000);
  const tomorrow = new Date(Date.UTC(nowWib.getUTCFullYear(), nowWib.getUTCMonth(), nowWib.getUTCDate() + 1, 0, 0));
  const end = new Date(tomorrow.getTime() + days * 86_400_000 - 60_000);
  return {
    startLocal: tomorrow.toISOString().slice(0, 16),
    endLocal: end.toISOString().slice(0, 16),
  };
}

function getDurationChipMatch(startLocal: string, endLocal: string): "tonight" | "weekend" | "7d" | null {
  const startMs = Date.parse(`${startLocal}:00+07:00`);
  const endMs = Date.parse(`${endLocal}:00+07:00`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const hours = Math.round((endMs - startMs) / 3600_000);
  if (hours >= 5 && hours <= 12) return "tonight";
  if (hours >= 46 && hours <= 50) return "weekend";
  if (hours >= 166 && hours <= 170) return "7d";
  return null;
}

function getSaleCollageItems(sale: OpsFlashSale, products: OpsProduct[]): Array<{ id: string; image: string; name: string }> {
  if (sale.items && sale.items.length > 0) {
    return sale.items.slice(0, 4).map((it) => ({
      id: it.productId,
      image: it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
      name: it.name,
    }));
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  const picked = (sale.targetProductIds ?? [])
    .map((pid) => byId.get(pid))
    .filter((p): p is OpsProduct => Boolean(p))
    .slice(0, 4);
  return picked.map((p) => ({
    id: p.id,
    image: p.images[0] ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp",
    name: p.name,
  }));
}

function ShoeCollageThumb({ items, title }: { items: Array<{ id: string; image: string; name: string }>; title: string }) {
  const tiles = [0, 1, 2, 3].map((idx) => items[idx] ?? null);
  return (
    <div
      className="w-[74px] h-[74px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 grid grid-cols-2 grid-rows-2 gap-1 shrink-0"
      aria-label={`${title} included shoe collage`}
    >
      {tiles.map((item, idx) =>
        item ? (
          <div key={`${item.id}-${idx}`} className="rounded-[4px] bg-white overflow-hidden flex items-center justify-center p-0.5">
            <img
              src={item.image}
              alt={item.name}
              width={28}
              height={28}
              className="w-full h-full object-contain"
            />
          </div>
        ) : (
          <div key={`empty-${idx}`} className="rounded-[4px] bg-[var(--bg-surface)] border border-dashed border-[var(--border-subtle)]" />
        )
      )}
    </div>
  );
}

function statusTone(status: NormalizedFlashStatus): "success" | "info" | "warning" | "neutral" {
  if (status === "live") return "success";
  if (status === "scheduled") return "info";
  if (status === "paused") return "warning";
  return "neutral";
}

function statusLabel(status: NormalizedFlashStatus): string {
  if (status === "live") return "Live";
  if (status === "scheduled") return "Scheduled";
  if (status === "paused") return "Paused";
  if (status === "draft") return "Draft";
  return "Ended";
}

// ============================================================================
// ROUTE 1: /admin/flash-sales — Overview (redesign_flash_sale_page_2)
// ============================================================================
export function AdminFlashSalesOverviewPage() {
  const navigate = useNavigate();
  const {
    liveMode,
    role,
    staffUser,
    products,
    flashSales,
    flashSaleKpis,
    saveFlashSale,
    promoRules,
    refreshFlashSales,
  } = useOps();

  const canWrite = role === "admin_manager" || role === "developer";
  const [activeTab, setActiveTab] = useState<"all" | "live" | "scheduled" | "paused" | "ended">("all");
  const [search, setSearch] = useState("");
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [pricingFilters, setPricingFilters] = useState<string[]>([]);
  const [homepageFilters, setHomepageFilters] = useState<string[]>([]);
  const [draftFilters, setDraftFilters] = useState<{
    statuses: string[];
    pricings: string[];
    homepages: string[];
  }>({ statuses: [], pricings: [], homepages: [] });

  const [confirmTarget, setConfirmTarget] = useState<{
    action: "pause" | "resume" | "end_early" | "cancel";
    sale: OpsFlashSale;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const enriched = useMemo(
    () =>
      flashSales.map((fs) => {
        const derived = deriveFlashStatus(fs);
        const collage = getSaleCollageItems(fs, products);
        const pairsLeft =
          fs.items && fs.items.length > 0
            ? fs.items.reduce((s, it) => s + it.stockAvailable, 0)
            : products
                .filter((p) => (fs.targetProductIds ?? []).includes(p.id))
                .reduce((s, p) => s + p.variants.reduce((vs, v) => vs + v.stockAvailable, 0), 0);
        const shoeCount = fs.items?.length || fs.targetProductIds?.length || 0;
        const progressPct = getFlashSaleProgressPercent(fs.startsAt, fs.endsAt);
        return { ...fs, derived, collage, pairsLeft, shoeCount, progressPct };
      }),
    [flashSales, products]
  );

  const counts = useMemo(
    () => ({
      all: enriched.length,
      live: enriched.filter((f) => f.derived === "live").length,
      scheduled: enriched.filter((f) => f.derived === "scheduled").length,
      paused: enriched.filter((f) => f.derived === "paused").length,
      ended: enriched.filter((f) => f.derived === "ended").length,
    }),
    [enriched]
  );

  const kpis = useMemo(() => {
    if (liveMode) {
      return {
        liveNow: flashSaleKpis.liveNow,
        maxSlots: flashSaleKpis.maxConcurrentSlots || promoRules.maxConcurrentActive || 3,
        scheduled: flashSaleKpis.scheduled,
        promoOrders: flashSaleKpis.promoOrders,
        promoRevenueIdr: flashSaleKpis.promoRevenueIdr,
      };
    }
    return {
      liveNow: counts.live,
      maxSlots: promoRules.maxConcurrentActive || 3,
      scheduled: counts.scheduled,
      promoOrders: enriched.reduce((s, f) => s + (f.promoOrderCount ?? 0), 0),
      promoRevenueIdr: enriched.reduce((s, f) => s + (f.attributedRevenueIdr ?? 0), 0),
    };
  }, [liveMode, flashSaleKpis, promoRules.maxConcurrentActive, counts, enriched]);

  const liveCampaign = enriched.find((f) => f.derived === "live") ?? null;
  const firstPaused = enriched.find((f) => f.derived === "paused") ?? null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((f) => {
      if (statusFilters.length > 0) {
        if (!statusFilters.includes(f.derived)) return false;
      } else if (activeTab !== "all" && f.derived !== activeTab) {
        return false;
      }
      if (
        pricingFilters.length > 0 &&
        !pricingFilters.includes(f.pricingMode ?? "uniform_percent")
      ) {
        return false;
      }
      if (homepageFilters.length > 0) {
        const isShown = f.showOnHomepage !== false;
        const matchesHomepage =
          (homepageFilters.includes("shown") && isShown) ||
          (homepageFilters.includes("hidden") && !isShown);
        if (!matchesHomepage) return false;
      }
      if (
        q &&
        !f.title.toLowerCase().includes(q) &&
        !f.promoSlug.toLowerCase().includes(q) &&
        !(f.collage.some((c) => c.name.toLowerCase().includes(q)))
      ) {
        return false;
      }
      return true;
    });
  }, [enriched, activeTab, statusFilters, pricingFilters, homepageFilters, search]);

  if (!canWrite) {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Flash Sales Restricted"
        message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
      />
    );
  }

  return (
    <div className="space-y-5" data-testid="flash-sales-overview-page">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
            Flash Sales
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Monitor live drops, upcoming WIB schedules, and campaign performance.
          </p>
        </div>
        <Link
          to="/admin/flash-sales/new"
          data-testid="flash-create-link"
          className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold inline-flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Create Flash Sale →
        </Link>
      </div>

      {/* 4 Real-Data KPIs (Plus Jakarta Sans tabular-nums) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" data-testid="flash-kpi-grid">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Live Now</span>
            <StatusBadge tone={kpis.liveNow > 0 ? "success" : "neutral"}>
              {kpis.liveNow > 0 ? "Live" : "Idle"}
            </StatusBadge>
          </div>
          <p className="font-display text-[28px] font-bold tabular-nums tracking-[-0.02em]">
            {kpis.liveNow} / {kpis.maxSlots}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">
            {kpis.liveNow > 0 ? "Slots active · storefront strip live" : "Slots active · storefront idle"}
          </p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Scheduled</span>
            <StatusBadge tone={kpis.scheduled > 0 ? "info" : "neutral"}>
              {kpis.scheduled > 0 ? "Queued" : "Open"}
            </StatusBadge>
          </div>
          <p className="font-display text-[28px] font-bold tabular-nums tracking-[-0.02em]">
            {kpis.scheduled}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Next WIB slot open</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Promo Orders</span>
            <StatusBadge tone="neutral">Orders</StatusBadge>
          </div>
          <p className="font-display text-[28px] font-bold tabular-nums tracking-[-0.02em]">
            {kpis.promoOrders}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Paid flash-sale orders</p>
        </div>
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Promo Revenue</span>
            <StatusBadge tone="neutral">IDR</StatusBadge>
          </div>
          <p className="font-display text-[26px] font-bold tabular-nums tracking-[-0.02em]">
            {formatIdr(kpis.promoRevenueIdr)}
          </p>
          <p className="text-[12px] text-[var(--text-muted)]">Attributed net paid IDR</p>
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {/* Live Storefront Status + Read-Only Rules & Stacking */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {liveCampaign ? (
          <div
            data-testid="flash-live-status-card"
            data-state="live"
            className="xl:col-span-8 rounded-[var(--radius-lg)] p-5 text-white flex flex-col justify-between gap-4"
            style={{ background: "linear-gradient(135deg, #B91C2E 0%, #DC2638 60%, #991B26 100%)" }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/20 text-[10.5px] font-semibold uppercase tracking-wide">
                  Live On Storefront
                </span>
                <h2 className="font-display text-[21px] font-bold tracking-[-0.02em]">
                  {liveCampaign.title}
                </h2>
                <p className="text-[12.5px] text-white/90">
                  {liveCampaign.subtitle ?? liveCampaign.bannerSubtitle}
                </p>
              </div>
              <Link
                to={`/admin/flash-sales/${liveCampaign.promoSlug}`}
                className="h-8 px-3 rounded-[var(--radius-sm)] bg-white text-[#1F1612] text-[12px] font-semibold inline-flex items-center"
              >
                Manage Live Drop →
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {liveCampaign.collage.map((item) => {
                const detail = liveCampaign.items?.find((i) => i.productId === item.id);
                return (
                  <div key={item.id} className="rounded-[var(--radius-md)] bg-white text-[#1C1917] p-2.5 space-y-1">
                    <div className="h-14 flex items-center justify-center rounded bg-[#F8F5F2]">
                      <img src={item.image} alt={item.name} width={52} height={52} className="h-12 w-auto object-contain" />
                    </div>
                    <p className="text-[11px] font-semibold truncate">{item.name}</p>
                    {detail && (
                      <>
                        <p className="text-[11px] font-mono-num font-bold text-[#B91C2E]">
                          {formatIdr(detail.promoPriceIdr)}
                        </p>
                        <p className="text-[10px] font-mono-num text-[#57534E]">
                          {detail.stockAvailable} left
                        </p>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            data-testid="flash-live-status-card"
            data-state="standby"
            className="xl:col-span-8 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 flex flex-col justify-center gap-4"
          >
            <p className="text-[13px] font-semibold text-[var(--text-secondary)]">
              Live Storefront Status
            </p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-5">
              <div className="w-16 h-16 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-center shrink-0 text-[var(--text-muted)]">
                <EyeOff className="w-7 h-7" aria-hidden="true" />
              </div>
              <div className="space-y-3 min-w-0">
                <div>
                  <h2 className="font-display text-[19px] font-bold text-[var(--text-primary)]">
                    No flash sale is live right now
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
                    The crimson Flash Sale strip is currently hidden on the storefront. Buyers see regular IDR prices.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {firstPaused && (
                    <button
                      type="button"
                      onClick={() => setConfirmTarget({ action: "resume", sale: firstPaused })}
                      className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer"
                    >
                      Resume &ldquo;{firstPaused.title}&rdquo;
                    </button>
                  )}
                  <Link
                    to="/admin/flash-sales/new"
                    className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Create New Drop
                  </Link>
                  {firstPaused && (
                    <Link
                      to={`/admin/flash-sales/${firstPaused.promoSlug}`}
                      className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                    >
                      Preview paused drop →
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <aside
          data-testid="flash-rules-card"
          className="xl:col-span-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <h2 className="text-[15px] font-bold flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[var(--text-secondary)]" aria-hidden="true" />
              Rules &amp; Stacking
            </h2>
            <dl className="space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Max Discount</dt>
                <dd className="font-mono-num font-semibold">{promoRules.maxDiscountPercent}%</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Concurrent Limit</dt>
                <dd className="font-mono-num font-semibold">{promoRules.maxConcurrentActive} active</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Coupon Overlap</dt>
                <dd>
                  <StatusBadge tone="warning">Non-stackable</StatusBadge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">Promo Banner</dt>
                <dd className="font-semibold">Optional (16:9 WebP)</dd>
              </div>
            </dl>
          </div>
          <Link
            to="/admin/settings"
            data-testid="flash-manage-settings-link"
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center justify-center"
          >
            Manage in Settings →
          </Link>
        </aside>
      </div>

      {/* Tabs + Search + Apply-Gated Filter + Campaign Cards */}
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
        <div
          role="tablist"
          aria-label="Flash sale status tabs"
          className="px-4 pt-3 flex flex-wrap gap-5 border-b border-[var(--border-subtle)]"
        >
          {(
            [
              { id: "all", label: "All", count: counts.all },
              { id: "live", label: "Live", count: counts.live },
              { id: "scheduled", label: "Scheduled", count: counts.scheduled },
              { id: "paused", label: "Paused", count: counts.paused },
              { id: "ended", label: "Ended", count: counts.ended },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`flash-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13px] font-semibold border-b-2 transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                  active
                    ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)]">
          <AdminSearchAutocomplete
            ariaLabel="Search flash sales"
            value={search}
            onChange={setSearch}
            suggestions={enriched.map(
              (f): AutocompleteSuggestion => ({
                id: `fs-${f.id}`,
                value: f.title,
                label: f.title,
                meta: `${f.promoSlug} · ${f.shoeCount} shoe(s)`,
                keywords: [f.promoSlug, ...f.collage.map((c) => c.name)],
              })
            )}
            placeholder="Search campaigns, slugs, or shoes..."
            testId="flash-sales-search-input"
            className="relative flex-1 min-w-[200px] max-w-[380px]"
            inputClassName="w-full h-9 pl-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <FilterPopover
            label="Filters"
            title="Flash Sales Filters"
            testId="flash-filter-btn"
            activeCount={statusFilters.length + pricingFilters.length + homepageFilters.length}
            hasDraftChanges={
              serializeMultiParam(draftFilters.statuses) !== serializeMultiParam(statusFilters) ||
              serializeMultiParam(draftFilters.pricings) !== serializeMultiParam(pricingFilters) ||
              serializeMultiParam(draftFilters.homepages) !== serializeMultiParam(homepageFilters)
            }
            onOpen={() =>
              setDraftFilters({
                statuses: statusFilters,
                pricings: pricingFilters,
                homepages: homepageFilters,
              })
            }
            onApply={() => {
              setStatusFilters(draftFilters.statuses);
              setPricingFilters(draftFilters.pricings);
              setHomepageFilters(draftFilters.homepages);
            }}
            onReset={() => {
              setDraftFilters({ statuses: [], pricings: [], homepages: [] });
              setStatusFilters([]);
              setPricingFilters([]);
              setHomepageFilters([]);
            }}
          >
            <FilterChecklistGroup
              label="Campaign Status"
              testIdPrefix="flash-filter-status"
              selected={draftFilters.statuses}
              onChange={(statuses) => setDraftFilters((d) => ({ ...d, statuses }))}
              options={[
                { value: "live", label: "Live Now" },
                { value: "scheduled", label: "Scheduled" },
                { value: "paused", label: "Paused" },
                { value: "ended", label: "Ended" },
                { value: "draft", label: "Draft" },
              ]}
            />
            <FilterChecklistGroup
              label="Pricing Mode"
              testIdPrefix="flash-filter-pricing"
              selected={draftFilters.pricings}
              onChange={(pricings) => setDraftFilters((d) => ({ ...d, pricings }))}
              options={[
                { value: "uniform_percent", label: "Uniform %" },
                { value: "per_shoe_price", label: "Per-Shoe Price" },
              ]}
            />
            <FilterChecklistGroup
              label="Homepage Strip"
              testIdPrefix="flash-filter-homepage"
              selected={draftFilters.homepages}
              onChange={(homepages) => setDraftFilters((d) => ({ ...d, homepages }))}
              options={[
                { value: "shown", label: "Shown on Homepage" },
                { value: "hidden", label: "Landing Page Only" },
              ]}
            />
          </FilterPopover>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {filtered.length === 0 ? (
            <p className="p-8 text-center text-[13px] text-[var(--text-muted)]">
              No campaigns match your current tab or filters.
            </p>
          ) : (
            filtered.map((fs) => (
              <article
                key={fs.id}
                data-testid={`flash-row-${fs.promoSlug}`}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[var(--bg-surface)]"
              >
                <div className="flex items-start gap-3.5 min-w-0 flex-1">
                  <ShoeCollageThumb items={fs.collage} title={fs.title} />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}`}
                        className="text-[15px] font-bold text-[var(--text-primary)] hover:underline truncate"
                      >
                        {fs.title}
                      </Link>
                      <StatusBadge tone={statusTone(fs.derived)}>{statusLabel(fs.derived)}</StatusBadge>
                    </div>
                    <p className="text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                      {fs.shoeCount} {fs.shoeCount === 1 ? "shoe" : "shoes"} ·{" "}
                      {fs.pricingMode === "per_shoe_price"
                        ? `Up to ${fs.discountValue}% off`
                        : `Flat ${fs.discountValue}% off`}{" "}
                      · {fs.pairsLeft} pairs left · {formatIdr(fs.attributedRevenueIdr ?? 0)} revenue
                    </p>
                    <span className="inline-flex items-center px-2 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-muted)]">
                      {fs.promoSlug}
                    </span>
                  </div>
                </div>

                <div className="w-full lg:w-[250px] space-y-1.5 shrink-0">
                  <p className="text-[12px] font-mono-num text-[var(--text-primary)] font-semibold">
                    {formatDateWib(fs.startsAt, false)} → {formatDateWib(fs.endsAt, false)} WIB
                  </p>
                  <div
                    role="progressbar"
                    aria-label={`${fs.title} schedule progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={fs.progressPct}
                    className="h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--brand-primary-aa)]"
                      style={{ width: `${fs.derived === "ended" ? 100 : fs.progressPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {fs.derived === "paused"
                      ? "Paused — hidden on storefront"
                      : fs.derived === "live"
                        ? "Live on storefront"
                        : fs.derived === "scheduled"
                          ? "Queued for launch"
                          : fs.derived === "draft"
                            ? "Draft — not published"
                            : "Campaign ended"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {fs.derived === "live" && (
                    <>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        View
                      </Link>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}?mode=edit`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        Edit
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "pause", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                      >
                        Pause
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "end_early", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                      >
                        End Early
                      </button>
                    </>
                  )}
                  {fs.derived === "scheduled" && (
                    <>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        View
                      </Link>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}?mode=edit`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        Edit
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "cancel", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                      >
                        Cancel Schedule
                      </button>
                    </>
                  )}
                  {fs.derived === "paused" && (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "resume", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer"
                      >
                        Resume
                      </button>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}?mode=edit`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        Edit
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "end_early", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                      >
                        End Early
                      </button>
                    </>
                  )}
                  {fs.derived === "ended" && (
                    <>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        View Summary
                      </Link>
                      <button
                        type="button"
                        onClick={() =>
                          navigate("/admin/flash-sales/new", {
                            state: { duplicateFrom: fs },
                          })
                        }
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold cursor-pointer"
                      >
                        Duplicate
                      </button>
                    </>
                  )}
                  {fs.derived === "draft" && (
                    <>
                      <Link
                        to={`/admin/flash-sales/${fs.promoSlug}`}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center"
                      >
                        Edit Draft
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmTarget({ action: "cancel", sale: fs })}
                        className="h-8 px-3 rounded-[var(--radius-sm)] border border-[var(--status-danger-ink)]/40 text-[var(--status-danger-ink)] text-[12px] font-semibold cursor-pointer"
                      >
                        Cancel Draft
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      {confirmTarget && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmTarget(null)}
          title={`${
            confirmTarget.action === "pause"
              ? "Pause"
              : confirmTarget.action === "resume"
                ? "Resume"
                : confirmTarget.action === "end_early"
                  ? "End Early"
                  : "Cancel Schedule"
          } · ${confirmTarget.sale.promoSlug}`}
          description="Type the exact Promo Slug in CAPSLOCK to confirm this lifecycle change."
          expectedToken={confirmTarget.sale.promoSlug}
          risk={confirmTarget.action === "end_early" || confirmTarget.action === "cancel" ? "destructive" : "standard"}
          diffs={[
            { field: "campaign", before: confirmTarget.sale.title, after: confirmTarget.action.replace("_", " ") },
          ]}
          onConfirm={async (typedToken) => {
            const s = confirmTarget.sale;
            if (liveMode) {
              try {
                if (confirmTarget.action === "cancel") {
                  await opsLiveApi.cancelFlashSale(s.id, typedToken);
                } else if (confirmTarget.action === "pause") {
                  await opsLiveApi.saveFlashSale({ paused: true }, typedToken, s.id);
                } else if (confirmTarget.action === "resume") {
                  await opsLiveApi.saveFlashSale({ paused: false, status: "active" }, typedToken, s.id);
                } else {
                  await opsLiveApi.saveFlashSale({ endEarly: true }, typedToken, s.id);
                }
                await refreshFlashSales();
                setToast(`Flash sale "${s.promoSlug}" updated.`);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : "Flash sale action failed.");
              }
              return;
            }
            if (!staffUser) return;
            const next: OpsFlashSale =
              confirmTarget.action === "pause"
                ? { ...s, isPaused: true, isActive: false, effectiveStatus: "paused" }
                : confirmTarget.action === "resume"
                  ? { ...s, isPaused: false, isActive: true, status: "active", effectiveStatus: "live" }
                  : confirmTarget.action === "end_early"
                    ? { ...s, isPaused: false, isActive: false, status: "ended", effectiveStatus: "ended" }
                    : { ...s, isPaused: false, isActive: false, status: "cancelled", effectiveStatus: "cancelled" };
            const res = saveFlashSaleMock({ promo: next, typedConfirmationToken: typedToken, actor: staffUser });
            if (!res.ok) {
              setErrorMsg(res.error);
              return;
            }
            saveFlashSale(next, createAuditEntry("products", `PROMO_${confirmTarget.action.toUpperCase()}`, staffUser, s.promoSlug, s.effectiveStatus ?? s.status ?? "active", next.effectiveStatus ?? next.status ?? "updated"));
            setToast(`Flash sale "${s.promoSlug}" updated.`);
          }}
        />
      )}
    </div>
  );
}

// ============================================================================
// ROUTE 2 & 3: Shared 2-Column Builder (/new & /:slug)
// ============================================================================
function FlashSaleBuilderCore({
  existingSale,
  duplicateFrom,
}: {
  existingSale?: OpsFlashSale;
  duplicateFrom?: OpsFlashSale;
}) {
  const navigate = useNavigate();
  const {
    liveMode,
    role,
    staffUser,
    products,
    flashSales,
    promoRules,
    saveFlashSale,
    refreshFlashSales,
  } = useOps();

  const source = existingSale ?? duplicateFrom;
  const isEndedReadOnly = Boolean(existingSale && deriveFlashStatus(existingSale) === "ended");
  const isLiveEdit = Boolean(existingSale && deriveFlashStatus(existingSale) === "live");

  const defaultSlot = useMemo(() => defaultFutureSlot(3), []);
  const [title, setTitle] = useState(
    duplicateFrom ? `${duplicateFrom.title} (Copy)` : existingSale?.title ?? ""
  );
  const [slug, setSlug] = useState(
    duplicateFrom ? `${duplicateFrom.promoSlug}-copy` : existingSale?.promoSlug ?? ""
  );
  const [slugTouched, setSlugTouched] = useState(Boolean(existingSale));
  const [subtitle, setSubtitle] = useState(
    source?.subtitle ?? source?.bannerSubtitle ?? "Verified IDR discounts on selected pairs."
  );
  const [showOnHomepage, setShowOnHomepage] = useState(source?.showOnHomepage ?? true);
  const [startLocal, setStartLocal] = useState(
    existingSale ? toWibLocalInput(existingSale.startsAt) : defaultSlot.startLocal
  );
  const [endLocal, setEndLocal] = useState(
    existingSale ? toWibLocalInput(existingSale.endsAt) : defaultSlot.endLocal
  );
  const [pricingMode, setPricingMode] = useState<"uniform_percent" | "per_shoe_price">(
    source?.pricingMode ?? "uniform_percent"
  );
  const [uniformPercent, setUniformPercent] = useState<number>(source?.discountValue ?? 20);
  const [perCustomerLimit, setPerCustomerLimit] = useState<string>(
    source?.perCustomerLimit ? String(source.perCustomerLimit) : ""
  );
  const [promoBannerUrl, setPromoBannerUrl] = useState<string | null>(
    source?.promoBannerUrl ?? source?.bannerUrl ?? null
  );
  const [bannerStatus, setBannerStatus] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState<"schedule" | "publish" | null>(null);

  const [selectedItems, setSelectedItems] = useState<OpsFlashSaleItem[]>(() => {
    if (source?.items && source.items.length > 0) return source.items;
    const byId = new Map(products.map((p) => [p.id, p]));
    return (source?.targetProductIds ?? [])
      .map((pid) => byId.get(pid))
      .filter((p): p is OpsProduct => Boolean(p))
      .map((p) => {
        const reg = p.variants[0]?.priceIdr ?? 0;
        const pct = source?.discountValue ?? 20;
        return {
          productId: p.id,
          skuBaseCode: p.skuBaseCode,
          name: p.name,
          brand: p.brand,
          image: p.images[0] ?? null,
          regularPriceIdr: reg,
          promoPriceIdr: Math.round((reg * (100 - pct)) / 100),
          discountPercent: pct,
          stockAvailable: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
        };
      });
  });

  // Sync item stock/regular price when live catalog updates
  const liveStockByProduct = useMemo(() => {
    const map = new Map<string, { stock: number; price: number }>();
    for (const p of products) {
      map.set(p.id, {
        stock: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
        price: p.variants[0]?.priceIdr ?? 0,
      });
    }
    return map;
  }, [products]);

  const effectiveItems = useMemo(
    () =>
      selectedItems.map((it) => {
        const live = liveStockByProduct.get(it.productId);
        const regularPriceIdr = live?.price || it.regularPriceIdr;
        const stockAvailable = live ? live.stock : it.stockAvailable;
        if (pricingMode === "uniform_percent") {
          return {
            ...it,
            regularPriceIdr,
            stockAvailable,
            discountPercent: uniformPercent,
            promoPriceIdr: Math.max(1, Math.round((regularPriceIdr * (100 - uniformPercent)) / 100)),
          };
        }
        const pct =
          regularPriceIdr > 0
            ? Math.max(0, Math.round(((regularPriceIdr - it.promoPriceIdr) / regularPriceIdr) * 100))
            : it.discountPercent;
        return {
          ...it,
          regularPriceIdr,
          stockAvailable,
          discountPercent: pct,
        };
      }),
    [selectedItems, liveStockByProduct, pricingMode, uniformPercent]
  );

  const startsAtIso = wibLocalToIso(startLocal);
  const endsAtIso = wibLocalToIso(endLocal);
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);
  const durationChip = getDurationChipMatch(startLocal, endLocal);

  // Overlapping campaigns & product conflicts
  const overlappingCampaigns = useMemo(
    () =>
      flashSales.filter((f) => {
        if (existingSale && f.id === existingSale.id) return false;
        const st = deriveFlashStatus(f);
        if (st !== "live" && st !== "scheduled") return false;
        return Date.parse(f.endsAt) > startMs && Date.parse(f.startsAt) < endMs;
      }),
    [flashSales, existingSale, startMs, endMs]
  );

  const conflictingProductIds = useMemo(() => {
    const conflicts = new Map<string, string>();
    for (const c of overlappingCampaigns) {
      const pids = new Set([...(c.targetProductIds ?? []), ...(c.items ?? []).map((i) => i.productId)]);
      for (const pid of pids) {
        if (!conflicts.has(pid)) conflicts.set(pid, c.title);
      }
    }
    return conflicts;
  }, [overlappingCampaigns]);

  const slugValid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 3;
  const slugUnique = !flashSales.some((f) => f.promoSlug === slug && (!existingSale || f.id !== existingSale.id));
  const checkNameSlug = title.trim().length >= 3 && slugValid && slugUnique;
  const checkWindow =
    Number.isFinite(startMs) &&
    Number.isFinite(endMs) &&
    endMs > startMs &&
    (isLiveEdit || startMs >= Date.now() - 60_000) &&
    overlappingCampaigns.length < (promoRules.maxConcurrentActive || 3);
  const checkShoes =
    effectiveItems.length >= 1 && effectiveItems.every((i) => i.stockAvailable > 0);
  const checkCap =
    effectiveItems.every((i) => i.discountPercent > 0 && i.discountPercent <= promoRules.maxDiscountPercent) &&
    (pricingMode !== "uniform_percent" || (uniformPercent > 0 && uniformPercent <= promoRules.maxDiscountPercent));
  const checkNoOverlap = effectiveItems.every((i) => !conflictingProductIds.has(i.productId));

  const readyCount = [checkNameSlug, checkWindow, checkShoes, checkCap, checkNoOverlap].filter(Boolean).length;
  const allReady = readyCount === 5;

  const countdownPreview = useMemo(() => {
    const diffMs = Math.max(0, endMs - startMs);
    const totalMins = Math.floor(diffMs / 60_000);
    const days = Math.floor(totalMins / (60 * 24));
    const hrs = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    return {
      d: String(days).padStart(2, "0"),
      h: String(hrs).padStart(2, "0"),
      m: String(mins).padStart(2, "0"),
    };
  }, [startMs, endMs]);

  const applyQuickDuration = (kind: "tonight" | "weekend" | "7d") => {
    const baseMs = Number.isFinite(startMs) && startMs > Date.now() ? startMs : Date.parse(`${defaultSlot.startLocal}:00+07:00`);
    const nextStartLocal = toWibLocalInput(new Date(baseMs).toISOString());
    const deltaMs = kind === "tonight" ? 6 * 3600_000 : kind === "weekend" ? 48 * 3600_000 : 7 * 86_400_000;
    const nextEndLocal = toWibLocalInput(new Date(baseMs + deltaMs).toISOString());
    setStartLocal(nextStartLocal);
    setEndLocal(nextEndLocal);
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowedMime = ["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(file.type);
    const allowedExt = /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!allowedMime && !allowedExt) {
      setErrorMsg("Only JPG, PNG, or WebP files are accepted for the 16:9 Promo Banner.");
      setBannerStatus(null);
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg("Promo banner image must be 5 MB or smaller.");
      setBannerStatus(null);
      e.target.value = "";
      return;
    }
    setErrorMsg(null);
    if (liveMode) {
      try {
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Failed to read file"));
          reader.readAsDataURL(file);
        });
        const uploaded = await opsLiveApi.uploadFlashSaleBanner({
          filename: file.name,
          mimeType: file.type || undefined,
          dataBase64,
        });
        setPromoBannerUrl(uploaded.url);
        setBannerStatus(`Converted & uploaded ${uploaded.width}×${uploaded.height} WebP banner`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Banner upload failed.");
      }
      return;
    }
    setPromoBannerUrl(URL.createObjectURL(file));
    setBannerStatus(`Selected ${file.name} (auto-converted to optimized WebP on save)`);
  };

  const handleAddShoe = (p: OpsProduct) => {
    if (selectedItems.some((i) => i.productId === p.id)) return;
    const reg = p.variants[0]?.priceIdr ?? 0;
    const pct = Math.min(uniformPercent, promoRules.maxDiscountPercent);
    setSelectedItems((prev) => [
      ...prev,
      {
        productId: p.id,
        skuBaseCode: p.skuBaseCode,
        name: p.name,
        brand: p.brand,
        image: p.images[0] ?? null,
        regularPriceIdr: reg,
        promoPriceIdr: Math.max(1, Math.round((reg * (100 - pct)) / 100)),
        discountPercent: pct,
        stockAvailable: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
      },
    ]);
  };

  const persistSale = async (opts: { isDraft: boolean; publishNow: boolean; typedToken: string }) => {
    const cleanSlug = slug.trim().toLowerCase();
    const limitVal = perCustomerLimit.trim() ? Number(perCustomerLimit) : null;
    const status = opts.isDraft ? "scheduled" : opts.publishNow ? "active" : "scheduled";
    if (liveMode) {
      const payload = {
        promoSlug: cleanSlug,
        title: title.trim(),
        subtitle: subtitle.trim(),
        bannerSubtitle: subtitle.trim(),
        promoBannerUrl,
        showOnHomepage,
        pricingMode,
        perCustomerLimit: limitVal && Number.isInteger(limitVal) && limitVal >= 1 ? limitVal : null,
        discountPercent: pricingMode === "uniform_percent" ? uniformPercent : Math.max(1, ...effectiveItems.map((i) => i.discountPercent), 10),
        startsAt: opts.publishNow ? new Date(Math.min(startMs, Date.now())).toISOString() : startsAtIso,
        endsAt: endsAtIso,
        status,
        isDraft: opts.isDraft,
        items: effectiveItems.map((i) => ({
          productId: i.productId,
          promoPriceIdr: pricingMode === "per_shoe_price" ? Math.round(i.promoPriceIdr) : null,
          discountPercent: pricingMode === "uniform_percent" ? uniformPercent : i.discountPercent,
        })),
      };
      await opsLiveApi.saveFlashSale(payload, opts.typedToken, existingSale?.id);
      await refreshFlashSales();
      navigate("/admin/flash-sales");
      return;
    }

    if (!staffUser) return;
    const next: OpsFlashSale = {
      id: existingSale?.id ?? `fls_${generateNonSequentialId(18)}`,
      promoSlug: cleanSlug,
      title: title.trim(),
      subtitle: subtitle.trim(),
      bannerSubtitle: subtitle.trim(),
      promoBannerUrl,
      bannerUrl: promoBannerUrl,
      showOnHomepage,
      pricingMode,
      perCustomerLimit: limitVal && Number.isInteger(limitVal) && limitVal >= 1 ? limitVal : null,
      isDraft: opts.isDraft,
      campaignType: "flash_sale",
      discountType: "percentage",
      discountValue: pricingMode === "uniform_percent" ? uniformPercent : Math.max(1, ...effectiveItems.map((i) => i.discountPercent), 10),
      startsAt: opts.publishNow ? new Date(Math.min(startMs, Date.now())).toISOString() : startsAtIso,
      endsAt: endsAtIso,
      status,
      effectiveStatus: opts.isDraft ? "draft" : opts.publishNow ? "live" : "scheduled",
      isActive: !opts.isDraft && opts.publishNow,
      isPaused: false,
      attributedRevenueIdr: existingSale?.attributedRevenueIdr ?? 0,
      promoOrderCount: existingSale?.promoOrderCount ?? 0,
      targetProductIds: effectiveItems.map((i) => i.productId),
      items: effectiveItems,
    };
    const res = saveFlashSaleMock({ promo: next, typedConfirmationToken: opts.typedToken, actor: staffUser });
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    saveFlashSale(
      next,
      createAuditEntry(
        "products",
        opts.isDraft ? "PROMO_DRAFT_SAVED" : existingSale ? "PROMO_UPDATED" : "PROMO_CREATED",
        staffUser,
        cleanSlug,
        existingSale?.title ?? "—",
        next.title
      )
    );
    navigate("/admin/flash-sales");
  };

  if (role !== "admin_manager" && role !== "developer") {
    return (
      <PermissionGuardCard
        asPageHeading
        code="403"
        title="Flash Sales Restricted"
        message="Scheduled Flash Sales & Promo Banners are restricted to Admin Manager and Developer."
      />
    );
  }

  const catalogOptions = products.filter(
    (p) =>
      !p.deletedAt &&
      !p.archivedAt &&
      !selectedItems.some((s) => s.productId === p.id) &&
      (!pickerSearch.trim() ||
        p.name.toLowerCase().includes(pickerSearch.toLowerCase()) ||
        p.brand.toLowerCase().includes(pickerSearch.toLowerCase()) ||
        p.skuBaseCode.toLowerCase().includes(pickerSearch.toLowerCase()))
  );

  return (
    <div className="space-y-5" data-testid={existingSale ? "flash-detail-page" : "flash-builder-page"}>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <Link
            to="/admin/flash-sales"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--brand-link-aa)] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Flash Sales
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-[-0.02em]">
              {existingSale ? existingSale.title : "Create Flash Sale"}
            </h1>
            <StatusBadge tone={existingSale ? statusTone(deriveFlashStatus(existingSale)) : "neutral"}>
              {existingSale ? statusLabel(deriveFlashStatus(existingSale)) : "Draft"}
            </StatusBadge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isEndedReadOnly ? (
            <button
              type="button"
              data-testid="flash-duplicate-btn"
              onClick={() =>
                navigate("/admin/flash-sales/new", {
                  state: { duplicateFrom: existingSale },
                })
              }
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
            >
              Duplicate Campaign
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="flash-save-draft-btn"
                onClick={() => {
                  if (title.trim().length < 3 || !slugValid) {
                    setErrorMsg("Enter a campaign name and valid lowercase slug (min. 3 chars) to save a draft.");
                    return;
                  }
                  setErrorMsg(null);
                  void persistSale({ isDraft: true, publishNow: false, typedToken: slug.trim().toUpperCase() })
                    .then(() => setToast("Draft saved."))
                    .catch((err: unknown) => setErrorMsg(err instanceof Error ? err.message : "Failed to save draft."));
                }}
                className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold cursor-pointer"
              >
                Save Draft
              </button>
              <button
                type="button"
                data-testid="flash-schedule-btn"
                disabled={!allReady}
                onClick={() => setConfirmSave("schedule")}
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer"
              >
                {existingSale ? "Save Changes" : "Schedule Campaign"}
              </button>
            </>
          )}
        </div>
      </div>

      {toast && <StatusBadge tone="success">{toast}</StatusBadge>}
      {errorMsg && <ValidationSummary errors={[errorMsg]} />}

      {isEndedReadOnly && existingSale && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
            <p className="text-[12px] text-[var(--text-secondary)]">Promo Orders</p>
            <p className="font-display text-[24px] font-bold tabular-nums">{existingSale.promoOrderCount ?? 0}</p>
          </div>
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
            <p className="text-[12px] text-[var(--text-secondary)]">Promo Revenue</p>
            <p className="font-display text-[24px] font-bold tabular-nums">{formatIdr(existingSale.attributedRevenueIdr ?? 0)}</p>
          </div>
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
            <p className="text-[12px] text-[var(--text-secondary)]">Included Shoes</p>
            <p className="font-display text-[24px] font-bold tabular-nums">{effectiveItems.length}</p>
          </div>
        </div>
      )}

      {/* 2-Column Builder */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Column: Details, Window, Shoes, Optional Extras */}
        <div className="xl:col-span-8 space-y-5 min-w-0">
          {/* Card 1: Campaign Details */}
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[15.5px] font-bold">Campaign Details</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
              <label className="block">
                <span className="text-[12px] font-medium block mb-1">Campaign Name</span>
                <input
                  type="text"
                  data-testid="flash-builder-name"
                  disabled={isEndedReadOnly}
                  value={title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTitle(v);
                    if (!slugTouched) setSlug(slugify(v));
                  }}
                  placeholder="e.g., New Year Sneaker Drop"
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-60"
                />
              </label>
              <label className="block">
                <span className="text-[12px] font-medium block mb-1">URL Slug</span>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-mono text-[var(--text-muted)]">
                    /promo/
                  </span>
                  <input
                    type="text"
                    data-testid="flash-builder-slug"
                    disabled={isEndedReadOnly || Boolean(existingSale)}
                    value={slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
                    }}
                    placeholder="new-year-sneaker-drop"
                    className="w-full h-10 pl-[62px] pr-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono disabled:opacity-60"
                  />
                  {slugValid && slugUnique && (
                    <CheckCircle2
                      className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-[var(--status-success-ink)]"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </label>
              <label className="block md:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[12px] font-medium">Storefront Subtitle</span>
                  <span className="text-[11px] font-mono-num text-[var(--text-muted)]">
                    {subtitle.length} / 120
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={120}
                  disabled={isEndedReadOnly}
                  data-testid="flash-builder-subtitle"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-60"
                />
              </label>
            </div>
            <label className="inline-flex items-center gap-2.5 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                disabled={isEndedReadOnly}
                checked={showOnHomepage}
                onChange={(e) => setShowOnHomepage(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary-aa)]"
              />
              <span>
                <span className="font-semibold block leading-tight">Show in homepage Flash Sale strip</span>
                <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                  Featured strip · Slot {Math.min(overlappingCampaigns.length + 1, promoRules.maxConcurrentActive || 3)} of {promoRules.maxConcurrentActive || 3}
                </span>
              </span>
            </label>
          </section>

          {/* Card 2: Schedule Window (WIB) */}
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <h2 className="text-[15.5px] font-bold flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[var(--text-secondary)]" aria-hidden="true" />
              Schedule Window (WIB)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
              <label className="block">
                <span className="text-[12px] font-medium block mb-1">Starts (WIB)</span>
                <input
                  type="datetime-local"
                  data-testid="flash-builder-start"
                  disabled={isEndedReadOnly}
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num disabled:opacity-60 [color-scheme:light] dark:[color-scheme:dark]"
                />
              </label>
              <label className="block">
                <span className="text-[12px] font-medium block mb-1">Ends (WIB)</span>
                <input
                  type="datetime-local"
                  data-testid="flash-builder-end"
                  disabled={isEndedReadOnly}
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num disabled:opacity-60 [color-scheme:light] dark:[color-scheme:dark]"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "tonight", label: "Tonight (6h)" },
                  { id: "weekend", label: "Weekend (48h)" },
                  { id: "7d", label: "7 Days" },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  disabled={isEndedReadOnly}
                  data-testid={`flash-duration-${chip.id}`}
                  aria-pressed={durationChip === chip.id}
                  onClick={() => applyQuickDuration(chip.id)}
                  className={`h-8 px-3 rounded-full border text-[12px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                    durationChip === chip.id
                      ? "border-[var(--brand-primary-aa)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
              <span className="text-[12px] text-[var(--text-muted)] ml-1">
                Auto-reverts to regular IDR at end
              </span>
            </div>
          </section>

          {/* Card 3: Included Shoes */}
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[15.5px] font-bold tabular-nums">
                Included Shoes ({effectiveItems.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5 text-[12px]">
                  <button
                    type="button"
                    disabled={isEndedReadOnly}
                    data-testid="flash-mode-uniform"
                    onClick={() => setPricingMode("uniform_percent")}
                    className={`h-7 px-2.5 rounded-[var(--radius-sm)] font-semibold cursor-pointer ${
                      pricingMode === "uniform_percent"
                        ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    Uniform %
                  </button>
                  <button
                    type="button"
                    disabled={isEndedReadOnly}
                    data-testid="flash-mode-pershoe"
                    onClick={() => setPricingMode("per_shoe_price")}
                    className={`h-7 px-2.5 rounded-[var(--radius-sm)] font-semibold cursor-pointer ${
                      pricingMode === "per_shoe_price"
                        ? "bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    Per-Shoe Price
                  </button>
                </div>
                {!isEndedReadOnly && (
                  <button
                    type="button"
                    data-testid="flash-add-shoes-btn"
                    onClick={() => setPickerOpen((v) => !v)}
                    className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Shoes
                  </button>
                )}
              </div>
            </div>

            {pricingMode === "uniform_percent" && !isEndedReadOnly && (
              <label className="inline-flex items-center gap-2 text-[12.5px]">
                <span className="font-medium text-[var(--text-secondary)]">Flat Discount %:</span>
                <input
                  {...numericInputProps(
                    (next) => setUniformPercent(Math.max(1, Math.min(80, Number(next) || 1))),
                    2
                  )}
                  data-testid="flash-uniform-percent-input"
                  value={uniformPercent}
                  onChange={(e) =>
                    setUniformPercent(
                      Math.max(1, Math.min(80, Number(sanitizeNumericInput(e.target.value)) || 1))
                    )
                  }
                  className="w-20 h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num font-semibold"
                />
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  Cap: {promoRules.maxDiscountPercent}%
                </span>
              </label>
            )}

            {pickerOpen && !isEndedReadOnly && (
              <div
                data-testid="flash-shoe-picker"
                className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <AdminSearchAutocomplete
                    compact
                    ariaLabel="Search catalog shoes to add"
                    value={pickerSearch}
                    onChange={setPickerSearch}
                    suggestions={products.map(
                      (p): AutocompleteSuggestion => ({
                        id: `fs-pick-${p.id}`,
                        value: p.name,
                        label: p.name,
                        meta: `${p.brand} · ${p.skuBaseCode}`,
                        keywords: [p.brand, p.skuBaseCode],
                      })
                    )}
                    placeholder="Search real catalog shoes..."
                    testId="flash-shoe-picker-search"
                    className="relative flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    aria-label="Close shoe picker"
                    className="w-8 h-8 rounded-[var(--radius-sm)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                  {catalogOptions.slice(0, 12).map((p) => {
                    const stk = p.variants.reduce((s, v) => s + v.stockAvailable, 0);
                    const conflict = conflictingProductIds.get(p.id);
                    return (
                      <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-[12.5px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img src={p.images[0]} alt="" width={32} height={32} className="w-8 h-8 rounded object-contain bg-white border border-[var(--border-subtle)] shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{p.name}</p>
                            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {formatIdr(p.variants[0]?.priceIdr ?? 0)} · {stk} in stock
                              {conflict ? ` · Conflict: ${conflict}` : ""}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAddShoe(p)}
                          className="h-7 px-2.5 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[11.5px] font-semibold cursor-pointer shrink-0"
                        >
                          Add
                        </button>
                      </div>
                    );
                  })}
                  {catalogOptions.length === 0 && (
                    <p className="py-4 text-center text-[12px] text-[var(--text-muted)]">No matching shoes left to add.</p>
                  )}
                </div>
              </div>
            )}

            {effectiveItems.length === 0 ? (
              <p className="p-6 text-center text-[13px] rounded-[var(--radius-md)] border border-dashed border-[var(--border-subtle)] text-[var(--text-muted)]">
                No shoes selected yet. Click &ldquo;+ Add Shoes&rdquo; to pick from the live catalog.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="text-[11.5px] text-[var(--text-muted)] text-left border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2 pr-3 font-semibold">Shoe Model</th>
                      <th className="py-2 px-3 font-semibold">Regular</th>
                      <th className="py-2 px-3 font-semibold">Flash Price</th>
                      <th className="py-2 px-3 font-semibold">Quota</th>
                      {!isEndedReadOnly && <th className="py-2 pl-2" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {effectiveItems.map((it) => {
                      const conflict = conflictingProductIds.get(it.productId);
                      const overCap = it.discountPercent > promoRules.maxDiscountPercent;
                      const isOos = it.stockAvailable <= 0;
                      return (
                        <tr key={it.productId}>
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img src={it.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"} alt="" width={36} height={36} className="w-9 h-9 rounded-[var(--radius-sm)] object-contain bg-white border border-[var(--border-subtle)] shrink-0" />
                              <div className="min-w-0">
                                <p className="font-semibold truncate max-w-[200px]">{it.name}</p>
                                <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                  {it.stockAvailable} in stock
                                </p>
                                {(conflict || overCap || isOos) && (
                                  <div className="flex flex-wrap gap-1 mt-0.5">
                                    {isOos && <StatusBadge tone="danger">Out of stock</StatusBadge>}
                                    {overCap && <StatusBadge tone="danger">&gt;{promoRules.maxDiscountPercent}% cap</StatusBadge>}
                                    {conflict && <StatusBadge tone="warning">Overlap: {conflict}</StatusBadge>}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
                            {formatIdr(it.regularPriceIdr)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              {pricingMode === "per_shoe_price" && !isEndedReadOnly ? (
                                <input
                                  {...numericInputProps((next) => {
                                    const nextVal = Math.max(1, Number(next) || 1);
                                    setSelectedItems((prev) =>
                                      prev.map((row) =>
                                        row.productId === it.productId ? { ...row, promoPriceIdr: nextVal } : row
                                      )
                                    );
                                  })}
                                  aria-label={`Flash price IDR for ${it.name}`}
                                  value={it.promoPriceIdr}
                                  onChange={(e) => {
                                    const nextVal = Math.max(
                                      1,
                                      Math.round(Number(sanitizeNumericInput(e.target.value)) || 1)
                                    );
                                    setSelectedItems((prev) =>
                                      prev.map((row) =>
                                        row.productId === it.productId ? { ...row, promoPriceIdr: nextVal } : row
                                      )
                                    );
                                  }}
                                  className="w-28 h-8 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono-num font-semibold text-[12.5px]"
                                />
                              ) : (
                                <span className="font-mono-num font-semibold">{formatIdr(it.promoPriceIdr)}</span>
                              )}
                              <span className="px-1.5 py-0.5 rounded bg-[var(--status-success-bg)] text-[var(--status-success-ink)] text-[10.5px] font-mono-num font-bold">
                                -{it.discountPercent}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[12px] text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                            Live stock ({it.stockAvailable})
                          </td>
                          {!isEndedReadOnly && (
                            <td className="py-2.5 pl-2 text-right">
                              <button
                                type="button"
                                aria-label={`Remove ${it.name}`}
                                onClick={() =>
                                  setSelectedItems((prev) => prev.filter((r) => r.productId !== it.productId))
                                }
                                className="w-7 h-7 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Card 4: Optional Extras (cleanly scrollable below Included Shoes on 16:9) */}
          <section
            data-testid="flash-optional-extras"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4"
          >
            <h2 className="text-[15.5px] font-bold">Optional Extras</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[13px]">
              <div className="space-y-2">
                <span className="text-[12px] font-medium block">Promo Banner (16:9)</span>
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  JPG, PNG, or WebP — auto-converted to optimized WebP
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <label
                    className={`h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 ${
                      isEndedReadOnly ? "opacity-50 pointer-events-none" : "cursor-pointer"
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Upload Banner
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                      disabled={isEndedReadOnly}
                      data-testid="flash-banner-upload"
                      onChange={(e) => void handleBannerUpload(e)}
                      className="sr-only"
                    />
                  </label>
                  <span className="text-[12px] text-[var(--text-muted)]">For /promo/{slug || "slug"} page only</span>
                </div>
                {bannerStatus && <StatusBadge tone="success">{bannerStatus}</StatusBadge>}
                {promoBannerUrl && (
                  <img
                    src={promoBannerUrl}
                    alt="Uploaded promo banner preview"
                    className="w-full max-w-[300px] aspect-video object-cover rounded-[var(--radius-md)] border border-[var(--border-subtle)]"
                  />
                )}
              </div>
              <label className="block">
                <span className="text-[12px] font-medium block mb-1">Per-Customer Limit</span>
                <select
                  aria-label="Per-customer purchase limit"
                  disabled={isEndedReadOnly}
                  value={perCustomerLimit}
                  onChange={(e) => setPerCustomerLimit(e.target.value)}
                  className="w-full h-10 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] disabled:opacity-60"
                >
                  <option value="">No limit</option>
                  <option value="1">Max 1 pair</option>
                  <option value="2">Max 2 pairs</option>
                  <option value="3">Max 3 pairs</option>
                  <option value="5">Max 5 pairs</option>
                </select>
              </label>
            </div>
          </section>
        </div>

        {/* Right Sticky Column: Live Storefront Preview + Pre-Launch Checklist */}
        <div className="xl:col-span-4 space-y-4 xl:sticky xl:top-6 min-w-0">
          <section
            data-testid="flash-live-preview"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-bold">Live Storefront Preview</h2>
              <StatusBadge tone="success">Updates live</StatusBadge>
            </div>
            <div
              className="rounded-[var(--radius-lg)] p-4 text-white space-y-3"
              style={{ background: "linear-gradient(135deg, #B91C2E 0%, #DC2638 60%, #7F1D1D 100%)" }}
            >
              <span className="inline-flex px-2 py-0.5 rounded-full bg-white/20 text-[9.5px] font-bold tracking-wide uppercase">
                Limited Time Drop
              </span>
              <div>
                <p className="font-display text-[19px] font-bold leading-tight">
                  {title.trim() || "Untitled Flash Sale"}
                </p>
                <p className="text-[11.5px] text-white/90 mt-0.5">
                  {subtitle.trim() || "Verified IDR discounts on selected pairs."}
                </p>
              </div>
              <div className="flex items-center gap-2 font-mono-num text-[17px] font-extrabold">
                <div className="text-center">
                  <span className="block px-2 py-1 rounded bg-white/15">{countdownPreview.d}</span>
                  <span className="text-[9px] font-semibold tracking-wider text-white/80">DAYS</span>
                </div>
                <span>:</span>
                <div className="text-center">
                  <span className="block px-2 py-1 rounded bg-white/15">{countdownPreview.h}</span>
                  <span className="text-[9px] font-semibold tracking-wider text-white/80">HRS</span>
                </div>
                <span>:</span>
                <div className="text-center">
                  <span className="block px-2 py-1 rounded bg-white/15">{countdownPreview.m}</span>
                  <span className="text-[9px] font-semibold tracking-wider text-white/80">MIN</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {effectiveItems.slice(0, 4).map((item) => (
                  <div key={item.productId} className="rounded-[var(--radius-sm)] bg-white text-[#1C1917] p-2 space-y-1">
                    <div className="relative h-12 flex items-center justify-center rounded bg-[#F8F5F2]">
                      <img src={item.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"} alt={item.name} width={44} height={44} className="h-11 w-auto object-contain" />
                      <span className="absolute top-0.5 right-0.5 px-1 rounded-full bg-[#B91C2E] text-white text-[9px] font-bold font-mono-num">
                        -{item.discountPercent}%
                      </span>
                    </div>
                    <p className="text-[10.5px] font-semibold truncate">{item.name}</p>
                    <p className="text-[10.5px] font-mono-num font-bold text-[#B91C2E]">
                      {formatIdr(item.promoPriceIdr)}
                    </p>
                    <p className="text-[9.5px] font-mono-num text-[#57534E]">
                      {item.stockAvailable} left
                    </p>
                  </div>
                ))}
                {effectiveItems.length === 0 && (
                  <div className="col-span-2 rounded bg-white/10 p-4 text-center text-[11.5px] text-white/85">
                    Add shoes to preview live cards
                  </div>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Homepage renders 4 cards in a horizontal strip · Non-stackable with coupons
            </p>
          </section>

          <section
            data-testid="flash-prelaunch-checklist"
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-bold">Pre-Launch Checklist</h2>
              <StatusBadge tone={allReady ? "success" : "warning"}>
                {readyCount} / 5 Ready
              </StatusBadge>
            </div>
            <ul className="space-y-2 text-[12.5px]">
              {[
                { ok: checkNameSlug, label: "Name & unique URL slug set" },
                {
                  ok: checkWindow,
                  label: `Valid future WIB window (slot ${Math.min(overlappingCampaigns.length + 1, promoRules.maxConcurrentActive || 3)} of ${promoRules.maxConcurrentActive || 3})`,
                },
                {
                  ok: checkShoes,
                  label: `${effectiveItems.length} in-stock ${effectiveItems.length === 1 ? "shoe" : "shoes"} selected`,
                },
                { ok: checkCap, label: `All discounts within ${promoRules.maxDiscountPercent}% cap` },
                { ok: checkNoOverlap, label: "No overlapping shoe conflicts" },
              ].map((item) => (
                <li key={item.label} className="flex items-start gap-2">
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0 ${
                      item.ok
                        ? "bg-[var(--status-success-bg)] text-[var(--status-success-ink)]"
                        : "bg-[var(--bg-muted)] text-[var(--text-muted)]"
                    }`}
                  >
                    <Check className="w-3 h-3" aria-hidden="true" />
                  </span>
                  <span className={item.ok ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
              Role access: Admin Manager &amp; Developer only.
            </p>
          </section>
        </div>
      </div>

      {confirmSave && (
        <TypedConfirmCrudModal
          open
          onClose={() => setConfirmSave(null)}
          title={`${existingSale ? "Update" : "Schedule"} Flash Sale · ${slug}`}
          description="Type the exact Promo Slug in CAPSLOCK to confirm and audit this campaign."
          expectedToken={slug.trim()}
          diffs={[
            { field: "campaign", before: existingSale?.title ?? "—", after: title.trim() },
            { field: "shoes", before: String(existingSale?.targetProductIds?.length ?? 0), after: `${effectiveItems.length} shoes` },
          ]}
          onConfirm={async (typedToken) => {
            try {
              await persistSale({ isDraft: false, publishNow: confirmSave === "publish", typedToken });
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : "Failed to save flash sale.");
            }
          }}
        />
      )}
    </div>
  );
}

export function AdminFlashSaleBuilderPage() {
  const location = useLocation();
  const duplicateFrom = (location.state as { duplicateFrom?: OpsFlashSale } | null)?.duplicateFrom;
  return <FlashSaleBuilderCore duplicateFrom={duplicateFrom} />;
}

export function AdminFlashSaleDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { liveMode, flashSales } = useOps();
  const [liveSale, setLiveSale] = useState<OpsFlashSale | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const cached = flashSales.find((f) => f.promoSlug === slug || f.id === slug);

  useEffect(() => {
    if (!liveMode || !slug) return;
    let active = true;
    opsLiveApi
      .getFlashSale(slug)
      .then((res) => {
        if (!active) return;
        const f = res.flashSale;
        setLiveSale({
          id: String(f.id ?? ""),
          promoSlug: String(f.promoSlug ?? ""),
          title: String(f.title ?? ""),
          subtitle: typeof f.subtitle === "string" ? f.subtitle : String(f.bannerSubtitle ?? ""),
          bannerSubtitle: String(f.bannerSubtitle ?? f.subtitle ?? ""),
          promoBannerUrl: typeof f.promoBannerUrl === "string" ? f.promoBannerUrl : null,
          bannerUrl: typeof f.bannerUrl === "string" ? f.bannerUrl : null,
          showOnHomepage: typeof f.showOnHomepage === "boolean" ? f.showOnHomepage : true,
          pricingMode: f.pricingMode === "per_shoe_price" ? "per_shoe_price" : "uniform_percent",
          perCustomerLimit: typeof f.perCustomerLimit === "number" ? f.perCustomerLimit : null,
          isDraft: Boolean(f.isDraft),
          discountType: "percentage",
          discountValue: Number(f.discountPercent ?? 0),
          startsAt: String(f.startsAt ?? new Date().toISOString()),
          endsAt: String(f.endsAt ?? new Date().toISOString()),
          status: (f.status === "active" || f.status === "ended" || f.status === "cancelled" ? f.status : "scheduled") as OpsFlashSale["status"],
          effectiveStatus: String(f.effectiveStatus ?? "scheduled") as OpsFlashSale["effectiveStatus"],
          isActive: f.status === "active" && !f.isPaused && !f.isDraft,
          isPaused: Boolean(f.isPaused),
          attributedRevenueIdr: Number(f.attributedRevenueIdr ?? 0),
          promoOrderCount: Number(f.promoOrderCount ?? 0),
          targetProductIds: Array.isArray(f.productIds) ? (f.productIds as string[]) : [],
          items: Array.isArray(f.items) ? (f.items as OpsFlashSaleItem[]) : [],
        });
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : "Flash sale not found");
      });
    return () => {
      active = false;
    };
  }, [liveMode, slug]);

  const target = liveSale ?? cached;
  if (loadError) {
    return (
      <div className="space-y-4">
        <ValidationSummary errors={[loadError]} />
        <Link to="/admin/flash-sales" className="text-[13px] font-semibold text-[var(--brand-link-aa)] hover:underline">
          ← Back to Flash Sales
        </Link>
      </div>
    );
  }
  if (!target) {
    return (
      <div className="space-y-4">
        <p className="text-[13px] text-[var(--text-muted)]">Loading campaign details...</p>
      </div>
    );
  }
  return <FlashSaleBuilderCore existingSale={target} />;
}

export { Trash2 };
