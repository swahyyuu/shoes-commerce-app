import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Filter,
  History,
  Landmark,
  MoreVertical,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  buildPaymentConfirmPhrase,
  maskAccountNumber,
  type PaymentChannelDto,
  type PaymentChannelGroupCode,
  type PaymentGatewayDto,
  type PaymentImpactPreviewDto,
  type PaymentManualAccountDto,
  type PaymentOverviewDto,
  type PaymentWebhookEventDto,
  type TripleConfirmPayload,
} from "@aus/shared/contracts/payments";
import { formatIdr } from "@aus/shared/utils/format";
import { StatusBadge } from "@common/components/States";
import {
  TripleConfirmPaymentModal,
  type TripleConfirmTarget,
} from "../components/TripleConfirmPaymentModal";
import { useDialogFocusTrap } from "../components/useDialogFocusTrap";
import { useOps } from "../context/OpsContext";
import {
  createInitialMockPaymentsOverview,
  deriveStorePaymentGroupsFromOverview,
  MOCK_PAYMENTS_STORAGE_KEY,
  recomputeMockPaymentsOverview,
} from "../data/mockData";
import { OpsApiError, opsLiveApi } from "../services/liveClient";

type PaymentTab = "all" | "active" | "inactive" | "channels" | "webhooks";

const CHANNEL_GROUP_LABELS: Record<PaymentChannelGroupCode, string> = {
  bank_transfer: "Virtual Accounts",
  qris: "QRIS",
  ewallet: "E-Wallet",
  card: "Cards",
  paylater: "PayLater",
  retail: "Retail",
  manual_bank: "Manual Bank",
};

function formatFeeSummary(feePercent: number, feeFlatIdr: number): string {
  const parts: string[] = [];
  if (feePercent > 0) parts.push(`${feePercent}%`);
  if (feeFlatIdr > 0) parts.push(formatIdr(feeFlatIdr));
  return parts.length > 0 ? parts.join(" + ") : "Rp 0";
}

function gatewayMonogram(gw: PaymentGatewayDto): string {
  if (gw.code === "midtrans") return "MT";
  if (gw.code === "xendit") return "XD";
  if (gw.code === "manual_bank") return "DB";
  if (gw.code === "doku") return "DK";
  return gw.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "PG";
}

function monogramTone(code: string): string {
  switch (code) {
    case "midtrans":
      return "bg-[var(--brand-soft)] text-[var(--brand-link-aa)] border-[var(--brand-primary-aa)]/30";
    case "xendit":
      return "bg-[var(--status-info-bg)] text-[var(--status-info-ink)] border-[var(--status-info-ink)]/30";
    case "manual_bank":
      return "bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] border-[var(--status-warning-ink)]/30";
    default:
      return "bg-[var(--bg-muted)] text-[var(--text-secondary)] border-[var(--border-strong)]";
  }
}

function readMockOverview(): PaymentOverviewDto {
  try {
    const raw = window.localStorage.getItem(MOCK_PAYMENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PaymentOverviewDto;
      if (parsed && Array.isArray(parsed.gateways) && Array.isArray(parsed.channels)) {
        return recomputeMockPaymentsOverview(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return createInitialMockPaymentsOverview();
}

function writeMockOverview(ov: PaymentOverviewDto): void {
  try {
    window.localStorage.setItem(MOCK_PAYMENTS_STORAGE_KEY, JSON.stringify(ov));
  } catch {
    // ignore storage errors
  }
}

export function AdminPaymentsPage() {
  const { role, liveMode } = useOps();
  const mockMode = !liveMode;
  const canMutate = role === "admin_manager" || role === "developer";
  const isDeveloper = role === "developer";

  const [overview, setOverview] = useState<PaymentOverviewDto>(() =>
    mockMode ? readMockOverview() : createInitialMockPaymentsOverview()
  );
  const [webhooks, setWebhooks] = useState<PaymentWebhookEventDto[]>([]);
  const [loading, setLoading] = useState(!mockMode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [tab, setTab] = useState<PaymentTab>("all");
  const [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterStatuses, setFilterStatuses] = useState<string[]>([]);
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [filterGroups, setFilterGroups] = useState<PaymentChannelGroupCode[]>([]);
  const [showArchived, setShowArchived] = useState(false);

  const [webhookProviderFilter, setWebhookProviderFilter] = useState("");
  const [webhookStatusFilter, setWebhookStatusFilter] = useState("");

  // Drawers / modals
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [configGw, setConfigGw] = useState<PaymentGatewayDto | null>(null);
  const [priorityGw, setPriorityGw] = useState<PaymentGatewayDto | null>(null);
  const [accountsGw, setAccountsGw] = useState<PaymentGatewayDto | null>(null);
  const [testMessages, setTestMessages] = useState<Record<string, string>>({});

  // Portaled 3-dot card menu
  const [menuState, setMenuState] = useState<{
    gw: PaymentGatewayDto;
    top: number;
    left: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Triple Confirm state
  const [confirmTarget, setConfirmTarget] = useState<TripleConfirmTarget | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4000);
  }, []);

  const loadData = useCallback(async () => {
    if (mockMode) {
      setOverview(readMockOverview());
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [ov, wh] = await Promise.all([
        opsLiveApi.getPaymentsOverview(),
        opsLiveApi.getPaymentWebhooks({
          provider: webhookProviderFilter || undefined,
          status: webhookStatusFilter || undefined,
        }),
      ]);
      setOverview(ov);
      setWebhooks(wh.events);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load payment gateways.");
    } finally {
      setLoading(false);
    }
  }, [mockMode, webhookProviderFilter, webhookStatusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!menuState) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuState(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuState(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuState]);

  const commitMock = useCallback((updater: (prev: PaymentOverviewDto) => PaymentOverviewDto) => {
    setOverview((prev) => {
      const next = recomputeMockPaymentsOverview(updater(prev));
      writeMockOverview(next);
      return next;
    });
  }, []);

  const computeMockImpact = useCallback(
    (kind: "gateway" | "channel" | "account", id: string, code: string, displayName: string): PaymentImpactPreviewDto => {
      const visibleIds = new Set(overview.channels.filter((c) => c.checkoutVisible).map((c) => c.id));
      let activeLinkedChannels: string[] = [];
      let wouldViolate = false;

      if (kind === "gateway") {
        const gw = overview.gateways.find((g) => g.id === id);
        activeLinkedChannels =
          gw?.mappings
            .filter((m) => m.isEnabled && m.channelIsActive && !m.channelDeletedAt)
            .map((m) => m.label) ?? [];
        const remaining = overview.channels.filter((c) => {
          if (!c.isActive || c.deletedAt) return false;
          return overview.gateways.some(
            (g) =>
              g.id !== id &&
              g.status === "active" &&
              g.isActive &&
              !g.deletedAt &&
              g.mappings.some((m) => m.channelId === c.id && m.isEnabled)
          );
        });
        wouldViolate = remaining.length < 1;
      } else if (kind === "channel") {
        wouldViolate = visibleIds.has(id) && visibleIds.size <= 1;
      }

      return {
        kind,
        id,
        code,
        displayName,
        activeLinkedChannels,
        pendingPaymentOrdersCount: 0,
        wouldViolateMinOneGuard: wouldViolate,
      };
    },
    [overview]
  );

  const openTripleConfirm = useCallback(
    async (
      action: "DEACTIVATE" | "DELETE",
      kind: "gateway" | "channel" | "account",
      id: string,
      code: string,
      displayName: string,
      gatewayIdForMapping?: string
    ) => {
      setConfirmError(null);
      const expectedPhrase = buildPaymentConfirmPhrase(action, code);
      if (mockMode) {
        setConfirmTarget({
          action,
          kind,
          id: gatewayIdForMapping ? `${gatewayIdForMapping}::${id}` : id,
          code,
          displayName,
          expectedPhrase,
          impact: computeMockImpact(kind, id, code, displayName),
          impactLoading: false,
        });
        return;
      }
      setConfirmTarget({
        action,
        kind,
        id: gatewayIdForMapping ? `${gatewayIdForMapping}::${id}` : id,
        code,
        displayName,
        expectedPhrase,
        impact: null,
        impactLoading: true,
      });
      try {
        const preview = await opsLiveApi.getPaymentImpactPreview(kind, id);
        setConfirmTarget((curr) =>
          curr ? { ...curr, impact: preview, impactLoading: false } : null
        );
      } catch (err) {
        setConfirmTarget((curr) => (curr ? { ...curr, impactLoading: false } : null));
        setConfirmError(err instanceof Error ? err.message : "Failed to load impact preview.");
      }
    },
    [computeMockImpact, mockMode]
  );

  const handleConfirmTriple = async (payload: TripleConfirmPayload) => {
    if (!confirmTarget) return;
    setConfirmSubmitting(true);
    setConfirmError(null);
    const isMapping = confirmTarget.kind === "channel" && confirmTarget.id.includes("::");
    const [gwId, chId] = isMapping ? confirmTarget.id.split("::") : ["", confirmTarget.id];

    try {
      if (mockMode) {
        const now = new Date().toISOString();
        if (confirmTarget.kind === "gateway") {
          commitMock((prev) => ({
            ...prev,
            gateways: prev.gateways.map((g) =>
              g.id !== confirmTarget.id
                ? g
                : {
                    ...g,
                    status: "inactive",
                    isActive: false,
                    deletedAt: confirmTarget.action === "DELETE" ? now : g.deletedAt,
                    updatedAt: now,
                  }
            ),
          }));
        } else if (confirmTarget.kind === "channel") {
          if (isMapping && gwId && chId) {
            commitMock((prev) => ({
              ...prev,
              gateways: prev.gateways.map((g) =>
                g.id !== gwId
                  ? g
                  : {
                      ...g,
                      mappings: g.mappings.map((m) =>
                        m.channelId === chId ? { ...m, isEnabled: false } : m
                      ),
                    }
              ),
              channels: prev.channels.map((c) => {
                if (c.id !== chId) return c;
                const otherEnabled = prev.gateways.some(
                  (g) =>
                    g.id !== gwId &&
                    g.status === "active" &&
                    g.isActive &&
                    !g.deletedAt &&
                    g.mappings.some((m) => m.channelId === chId && m.isEnabled)
                );
                return otherEnabled ? c : { ...c, isActive: false, updatedAt: now };
              }),
            }));
          } else {
            commitMock((prev) => ({
              ...prev,
              channels: prev.channels.map((c) =>
                c.id !== confirmTarget.id
                  ? c
                  : {
                      ...c,
                      isActive: false,
                      deletedAt: confirmTarget.action === "DELETE" ? now : c.deletedAt,
                      updatedAt: now,
                    }
              ),
            }));
          }
        } else if (confirmTarget.kind === "account") {
          commitMock((prev) => ({
            ...prev,
            gateways: prev.gateways.map((g) => ({
              ...g,
              manualAccounts: g.manualAccounts.map((a) =>
                a.id !== confirmTarget.id
                  ? a
                  : {
                      ...a,
                      isActive: false,
                      deletedAt: confirmTarget.action === "DELETE" ? now : a.deletedAt,
                      updatedAt: now,
                    }
              ),
            })),
          }));
        }
        showToast(
          `${confirmTarget.displayName} ${
            confirmTarget.action === "DELETE" ? "soft-deleted" : "deactivated"
          }.`
        );
        setConfirmTarget(null);
        return;
      }

      if (confirmTarget.kind === "gateway") {
        if (confirmTarget.action === "DELETE") {
          await opsLiveApi.softDeletePaymentGateway(confirmTarget.id, payload);
        } else {
          await opsLiveApi.deactivatePaymentGateway(confirmTarget.id, payload);
        }
      } else if (confirmTarget.kind === "channel") {
        if (isMapping && gwId && chId) {
          await opsLiveApi.deactivateGatewayChannel(gwId, chId, payload);
        } else if (confirmTarget.action === "DELETE") {
          await opsLiveApi.softDeletePaymentChannel(confirmTarget.id, payload);
        } else {
          await opsLiveApi.deactivatePaymentChannel(confirmTarget.id, payload);
        }
      } else if (confirmTarget.kind === "account") {
        const ownerGw = overview.gateways.find((g) =>
          g.manualAccounts.some((a) => a.id === confirmTarget.id)
        );
        if (!ownerGw) throw new Error("Account gateway not found.");
        if (confirmTarget.action === "DELETE") {
          await opsLiveApi.softDeleteManualBankAccount(ownerGw.id, confirmTarget.id, payload);
        } else {
          await opsLiveApi.deactivateManualBankAccount(ownerGw.id, confirmTarget.id, payload);
        }
      }

      await loadData();
      showToast(
        `${confirmTarget.displayName} ${
          confirmTarget.action === "DELETE" ? "soft-deleted" : "deactivated"
        }.`
      );
      setConfirmTarget(null);
    } catch (err) {
      setConfirmError(
        err instanceof OpsApiError || err instanceof Error
          ? err.message
          : "Operation failed."
      );
    } finally {
      setConfirmSubmitting(false);
    }
  };

  const handleEnableGatewayChannel = async (gw: PaymentGatewayDto, channelId: string) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        gateways: prev.gateways.map((g) =>
          g.id !== gw.id
            ? g
            : {
                ...g,
                mappings: g.mappings.map((m) =>
                  m.channelId === channelId ? { ...m, isEnabled: true, channelIsActive: true } : m
                ),
              }
        ),
        channels: prev.channels.map((c) =>
          c.id === channelId ? { ...c, isActive: true } : c
        ),
      }));
      showToast("Payment channel enabled.");
      return;
    }
    try {
      await opsLiveApi.enableGatewayChannel(gw.id, channelId);
      await loadData();
      showToast("Payment channel enabled.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to enable channel.");
    }
  };

  const handleActivateGateway = async (gw: PaymentGatewayDto) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        gateways: prev.gateways.map((g) =>
          g.id === gw.id ? { ...g, status: "active", isActive: true, deletedAt: null } : g
        ),
      }));
      showToast(`${gw.displayName} activated.`);
      return;
    }
    try {
      await opsLiveApi.activatePaymentGateway(gw.id);
      await loadData();
      showToast(`${gw.displayName} activated.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to activate provider.");
    }
  };

  const handleRestoreGateway = async (gw: PaymentGatewayDto) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        gateways: prev.gateways.map((g) =>
          g.id === gw.id
            ? { ...g, status: "inactive", isActive: false, deletedAt: null }
            : g
        ),
      }));
      showToast(`${gw.displayName} restored as Inactive.`);
      return;
    }
    try {
      await opsLiveApi.restorePaymentGateway(gw.id);
      await loadData();
      showToast(`${gw.displayName} restored as Inactive.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to restore provider.");
    }
  };

  const handleApplyChanges = async (gw: PaymentGatewayDto) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        gateways: prev.gateways.map((g) => {
          if (g.id !== gw.id || !g.unpublishedChanges) return g;
          const u = g.unpublishedChanges;
          return {
            ...g,
            displayName: typeof u.displayName === "string" ? u.displayName : g.displayName,
            priority: typeof u.priority === "number" ? u.priority : g.priority,
            providerHost:
              "providerHost" in u
                ? (typeof u.providerHost === "string" ? u.providerHost : null)
                : g.providerHost,
            description: typeof u.description === "string" ? u.description : g.description,
            unpublishedChanges: null,
          };
        }),
      }));
      showToast(`Applied unpublished changes for ${gw.displayName}.`);
      return;
    }
    try {
      await opsLiveApi.applyPaymentGatewayChanges(gw.id);
      await loadData();
      showToast(`Applied unpublished changes for ${gw.displayName}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to apply changes.");
    }
  };

  const handleActivateChannel = async (ch: PaymentChannelDto) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        channels: prev.channels.map((c) => (c.id === ch.id ? { ...c, isActive: true } : c)),
      }));
      showToast(`${ch.label} activated.`);
      return;
    }
    try {
      await opsLiveApi.activatePaymentChannel(ch.id);
      await loadData();
      showToast(`${ch.label} activated.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to activate channel.");
    }
  };

  const handleRestoreChannel = async (ch: PaymentChannelDto) => {
    if (!canMutate) return;
    if (mockMode) {
      commitMock((prev) => ({
        ...prev,
        channels: prev.channels.map((c) =>
          c.id === ch.id ? { ...c, isActive: false, deletedAt: null } : c
        ),
      }));
      showToast(`${ch.label} restored as Inactive.`);
      return;
    }
    try {
      await opsLiveApi.restorePaymentChannel(ch.id);
      await loadData();
      showToast(`${ch.label} restored as Inactive.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to restore channel.");
    }
  };

  const nonArchivedGateways = useMemo(
    () => overview.gateways.filter((g) => !g.deletedAt),
    [overview.gateways]
  );
  const activeCount = useMemo(
    () => nonArchivedGateways.filter((g) => g.status === "active" && g.isActive).length,
    [nonArchivedGateways]
  );
  const inactiveCount = useMemo(
    () => nonArchivedGateways.filter((g) => !(g.status === "active" && g.isActive)).length,
    [nonArchivedGateways]
  );

  const filteredGateways = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overview.gateways.filter((gw) => {
      if (!showArchived && gw.deletedAt) return false;
      if (showArchived && !gw.deletedAt && filterStatuses.length === 0 && tab !== "all") return false;
      if (tab === "active" && (gw.status !== "active" || !gw.isActive || gw.deletedAt)) return false;
      if (tab === "inactive" && (gw.status === "active" && gw.isActive) && !gw.deletedAt) return false;
      if (filterStatuses.length > 0 && !filterStatuses.includes(gw.status)) return false;
      if (filterTypes.length > 0 && !filterTypes.includes(gw.providerType)) return false;
      if (
        filterGroups.length > 0 &&
        !gw.mappings.some((m) => filterGroups.includes(m.groupCode))
      ) {
        return false;
      }
      if (q) {
        const hay = `${gw.displayName} ${gw.code} ${gw.description} ${gw.mappings
          .map((m) => `${m.label} ${m.channelCode}`)
          .join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.gateways, showArchived, tab, filterStatuses, filterTypes, filterGroups, search]);

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overview.channels.filter((ch) => {
      if (!showArchived && ch.deletedAt) return false;
      if (filterGroups.length > 0 && !filterGroups.includes(ch.groupCode)) return false;
      if (filterStatuses.length > 0) {
        const st = ch.isActive ? "active" : "inactive";
        if (!filterStatuses.includes(st)) return false;
      }
      if (q) {
        const hay = `${ch.label} ${ch.channelCode} ${ch.groupLabel} ${ch.primaryGatewayName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.channels, showArchived, filterGroups, filterStatuses, search]);

  const storePreviewGroups = useMemo(
    () => deriveStorePaymentGroupsFromOverview(overview),
    [overview]
  );

  const activeFilterCount =
    filterStatuses.length + filterTypes.length + filterGroups.length + (showArchived ? 1 : 0);

  return (
    <div className="space-y-5 min-w-0" data-testid="ops-payments-page">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="font-display text-[26px] sm:text-[28px] font-bold tracking-tight text-[var(--text-primary)] leading-tight">
            Payment Gateways &amp; Methods
          </h1>
          <p className="text-[13.5px] text-[var(--text-secondary)] max-w-[68ch]">
            Configure payment provider integrations, manage active methods (Virtual Accounts, QRIS, E-Wallets, Credit Cards), webhook status, and settlement rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="payments-header-webhooks-btn"
            onClick={() => setTab("webhooks")}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
          >
            <Webhook className="w-4 h-4" aria-hidden="true" />
            Webhook Logs
          </button>
          <button
            type="button"
            data-testid="payments-header-settlement-btn"
            onClick={() => setSettlementOpen(true)}
            className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            Settlement Rules
          </button>
          <button
            type="button"
            data-testid="payments-add-provider-btn"
            disabled={!canMutate}
            onClick={() => setAddOpen(true)}
            className="h-9 px-3.5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-none"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add Gateway Provider
          </button>
        </div>
      </div>

      {!canMutate && (
        <div
          role="note"
          data-testid="payments-readonly-banner"
          className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12.5px] text-[var(--text-secondary)]"
        >
          Read-only view for Basic Admin. Creating, editing, activating, deactivating, or soft-deleting payment providers requires Admin Manager or Developer access.
        </div>
      )}

      {toast && (
        <div
          role="status"
          data-testid="payments-toast"
          className="rounded-[var(--radius-md)] border border-[var(--status-success-ink)]/30 bg-[var(--status-success-bg)] px-4 py-2.5 text-[12.5px] font-medium text-[var(--status-success-ink)] flex items-center justify-between gap-2"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[var(--radius-md)] border border-[var(--status-danger-ink)]/30 bg-[var(--status-danger-bg)] px-4 py-2.5 text-[12.5px] text-[var(--status-danger-ink)]"
        >
          {errorMsg}
        </div>
      )}

      {/* Metadata strip */}
      <div
        data-testid="payments-metadata-strip"
        className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {[
          { label: "Primary Gateway", value: overview.metadata.primaryGateway },
          { label: "Backup / Failover", value: overview.metadata.backupFailover },
          { label: "Base Currency", value: overview.metadata.baseCurrency },
          { label: "Settlement Rule", value: overview.metadata.settlementRule },
        ].map((item) => (
          <div key={item.label} className="min-w-0">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</p>
            <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* 4 Live-DB KPI Cards (D3A) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" data-testid="payments-kpi-grid">
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Active Gateways</span>
            <StatusBadge tone={overview.kpis.activeGatewaysCount > 0 ? "success" : "neutral"}>
              {overview.kpis.activeGatewaysCount > 0 ? "Active" : "None"}
            </StatusBadge>
          </div>
          <p className="text-[24px] font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {overview.kpis.activeGatewaysCount} Providers
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            {overview.kpis.activeApiCount} API · {overview.kpis.activeManualCount} Manual
          </p>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Enabled Channels</span>
            <StatusBadge tone={overview.kpis.enabledChannelsCount > 0 ? "info" : "warning"}>
              {overview.kpis.enabledChannelsCount > 0 ? "Online" : "Offline"}
            </StatusBadge>
          </div>
          <p className="text-[24px] font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {overview.kpis.enabledChannelsCount} Methods
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)] truncate">
            {overview.kpis.enabledChannelGroupsSummary}
          </p>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Success Rate (30d)</span>
            <StatusBadge tone={overview.kpis.successRate30d === null ? "neutral" : "success"}>
              {overview.kpis.successRate30d === null ? "Awaiting Data" : "Live DB"}
            </StatusBadge>
          </div>
          <p className="text-[24px] font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {overview.kpis.successRate30d === null ? "—" : `${overview.kpis.successRate30d}%`}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
            Total {overview.kpis.totalTransactions30d.toLocaleString("en-US")} orders
          </p>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Live Webhook Status</span>
            <StatusBadge tone={overview.kpis.webhookEvents24h > 0 ? "success" : "neutral"}>
              {overview.kpis.webhookEvents24h > 0 ? "Healthy" : "Standby"}
            </StatusBadge>
          </div>
          <p className="text-[22px] font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {overview.kpis.webhookStatusLabel}
          </p>
          <p className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
            {overview.kpis.webhookEvents24h} events in last 24h
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Payment management sections"
        className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] pb-px"
      >
        {(
          [
            { id: "all", label: `All Providers (${nonArchivedGateways.length})` },
            { id: "active", label: `Active (${activeCount})` },
            { id: "inactive", label: `Inactive (${inactiveCount})` },
            { id: "channels", label: "Payment Channels" },
            { id: "webhooks", label: "Webhook History" },
          ] as Array<{ id: PaymentTab; label: string }>
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`payments-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap border-b-2 cursor-pointer transition-none ${
                active
                  ? "border-[var(--brand-primary-aa)] text-[var(--brand-link-aa)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Search + Compact Filters bar */}
      {tab !== "webhooks" && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-[440px] min-w-0">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="payments-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search provider, payment channel, or code…"
              className="w-full h-9 pl-9 pr-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-primary)]"
            />
          </div>
          <button
            type="button"
            data-testid="payments-filters-btn"
            onClick={() => setFilterOpen(true)}
            className="h-9 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-muted)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto transition-none"
          >
            <Filter className="w-4 h-4" aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </button>
        </div>
      )}

      {/* Provider Cards Grid */}
      {(tab === "all" || tab === "active" || tab === "inactive") && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="payments-providers-grid">
          {loading ? (
            <div className="col-span-full py-10 text-center text-[13px] text-[var(--text-muted)]">
              Loading payment gateways…
            </div>
          ) : filteredGateways.length === 0 ? (
            <div className="col-span-full rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-10 text-center text-[13px] text-[var(--text-muted)]">
              No payment providers match your current filters.
            </div>
          ) : (
            filteredGateways.map((gw) => {
              const isLive = gw.status === "active" && gw.isActive && !gw.deletedAt;
              const isArchived = Boolean(gw.deletedAt);
              const apiStatusLabel =
                gw.providerType === "manual"
                  ? "Manual Verification"
                  : gw.apiEnabled
                    ? "API Active"
                    : "External API Off";
              const footnote =
                gw.providerType === "manual"
                  ? "Admin review required · Customer receipt upload enabled"
                  : gw.apiEnabled
                    ? `Webhook active · Endpoint: ${gw.webhookPath}`
                    : `External API Off · Setup incomplete · Webhook offline · ${gw.webhookPath}`;

              return (
                <article
                  key={gw.id}
                  data-testid={`payment-card-${gw.code}`}
                  className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4 min-w-0"
                >
                  <div className="space-y-3 min-w-0">
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`w-9 h-9 shrink-0 rounded-[var(--radius-md)] border text-[11px] font-bold flex items-center justify-center ${monogramTone(gw.code)}`}
                          aria-hidden="true"
                        >
                          {gatewayMonogram(gw)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <h2 className="text-[15px] font-bold text-[var(--text-primary)] leading-snug break-words">
                            {gw.displayName}{" "}
                            <span className="font-mono text-[11.5px] font-semibold text-[var(--text-muted)]">
                              ({gw.code.toUpperCase()})
                            </span>
                          </h2>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {isArchived ? (
                              <StatusBadge tone="danger">Archived</StatusBadge>
                            ) : (
                              <StatusBadge tone={isLive ? "success" : "neutral"}>
                                {isLive ? "Active" : "Inactive"}
                              </StatusBadge>
                            )}
                            <StatusBadge
                              tone={
                                gw.providerType === "manual"
                                  ? "warning"
                                  : gw.apiEnabled
                                    ? "info"
                                    : "neutral"
                              }
                            >
                              {apiStatusLabel}
                            </StatusBadge>
                            {gw.unpublishedChanges && (
                              <span
                                data-testid={`payment-unpublished-${gw.code}`}
                                className="inline-flex items-center px-2 py-0.5 rounded-full border border-[var(--status-warning-ink)]/40 bg-[var(--status-warning-bg)] text-[11px] font-semibold text-[var(--status-warning-ink)]"
                              >
                                Unpublished changes
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label={`More actions for ${gw.displayName}`}
                        data-testid={`payment-menu-btn-${gw.code}`}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuState({
                            gw,
                            top: Math.min(rect.bottom + 6, window.innerHeight - 220),
                            left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)),
                          });
                        }}
                        className="w-8 h-8 shrink-0 rounded-[var(--radius-sm)] hover:bg-[var(--bg-muted)] inline-flex items-center justify-center text-[var(--text-secondary)] cursor-pointer transition-none"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>

                    <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">
                      {gw.description || "Payment provider integration."}
                    </p>

                    {/* Manual Bank Accounts summary */}
                    {gw.providerType === "manual" ? (
                      <ul className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                        {gw.manualAccounts
                          .filter((a) => !a.deletedAt)
                          .map((acc) => (
                            <li
                              key={acc.id}
                              className="py-2 flex items-center justify-between gap-2 text-[12.5px] min-w-0"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-[var(--text-primary)] truncate">
                                  {acc.bankName}
                                </p>
                                <p className="font-mono text-[11.5px] text-[var(--text-muted)]">
                                  Acc: {acc.accountNumberMasked} · SLA: {acc.slaMinutesMin}–{acc.slaMinutesMax} mins
                                </p>
                              </div>
                              <StatusBadge tone={acc.isActive ? "success" : "neutral"}>
                                {acc.isActive ? "Active" : "Paused"}
                              </StatusBadge>
                            </li>
                          ))}
                        {gw.manualAccounts.filter((a) => !a.deletedAt).length === 0 && (
                          <li className="py-2.5 text-[12px] text-[var(--text-muted)]">
                            No active manual bank accounts configured.
                          </li>
                        )}
                      </ul>
                    ) : (
                      <ul className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                        {gw.mappings.slice(0, 6).map((m) => (
                          <li
                            key={`${gw.id}-${m.channelId}`}
                            className="py-2 flex items-center justify-between gap-2 text-[12.5px] min-w-0"
                          >
                            <span className="min-w-0 truncate text-[var(--text-primary)]">
                              {m.label}{" "}
                              <span className="text-[var(--text-muted)] font-mono text-[11.5px]">
                                — Fee: {formatFeeSummary(m.feePercent, m.feeFlatIdr)}
                              </span>
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={m.isEnabled}
                              aria-label={`Toggle ${m.label} on ${gw.displayName}`}
                              data-testid={`payment-toggle-${gw.code}-${m.channelCode}`}
                              disabled={!canMutate || isArchived}
                              onClick={() => {
                                if (m.isEnabled) {
                                  void openTripleConfirm(
                                    "DEACTIVATE",
                                    "channel",
                                    m.channelId,
                                    m.channelCode,
                                    `${m.label} (${gw.displayName})`,
                                    gw.id
                                  );
                                } else {
                                  void handleEnableGatewayChannel(gw, m.channelId);
                                }
                              }}
                              className={`relative w-10 h-5 shrink-0 rounded-full border cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-none ${
                                m.isEnabled
                                  ? "bg-[#15803D] border-[#15803D]"
                                  : "bg-[var(--bg-muted)] border-[var(--border-strong)]"
                              }`}
                            >
                              <span
                                className={`block w-3.5 h-3.5 rounded-full bg-[#FFFDF9] absolute top-0.5 transition-none ${
                                  m.isEnabled ? "right-0.5" : "left-0.5"
                                }`}
                              />
                            </button>
                          </li>
                        ))}
                        {gw.mappings.length === 0 && (
                          <li className="py-2.5 text-[12px] text-[var(--text-muted)]">
                            No channel mappings assigned yet.
                          </li>
                        )}
                        {gw.mappings.length > 6 && (
                          <li className="py-1.5 text-[11.5px] text-[var(--text-muted)]">
                            + {gw.mappings.length - 6} more channels (view in Payment Channels tab)
                          </li>
                        )}
                      </ul>
                    )}

                    <p className="font-mono text-[11px] text-[var(--text-muted)] break-all">
                      {footnote}
                    </p>

                    {testMessages[gw.id] && (
                      <div
                        data-testid={`payment-test-msg-${gw.code}`}
                        className="rounded-[var(--radius-sm)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3 py-1.5 text-[12px] text-[var(--status-warning-ink)]"
                      >
                        {testMessages[gw.id]}
                      </div>
                    )}
                  </div>

                  {/* Card Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {gw.providerType === "manual" ? (
                        <>
                          <button
                            type="button"
                            data-testid={`payment-manage-accounts-${gw.code}`}
                            onClick={() => setAccountsGw(gw)}
                            className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
                          >
                            <Landmark className="w-3.5 h-3.5" aria-hidden="true" />
                            Manage Accounts
                          </button>
                          {isDeveloper && (
                            <Link
                              to="/dev/audit?q=payment"
                              data-testid={`payment-audit-trail-${gw.code}`}
                              className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold inline-flex items-center gap-1.5 text-[var(--text-primary)]"
                            >
                              <History className="w-3.5 h-3.5" aria-hidden="true" />
                              Audit Trail
                            </Link>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid={`payment-configure-${gw.code}`}
                            disabled={!canMutate || isArchived}
                            onClick={() => setConfigGw(gw)}
                            className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-none"
                          >
                            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                            {gw.status === "inactive" ? "Complete Setup" : "Configure API"}
                          </button>
                          <button
                            type="button"
                            data-testid={`payment-test-${gw.code}`}
                            onClick={() =>
                              setTestMessages((prev) => ({
                                ...prev,
                                [gw.id]:
                                  "External API is turned off. Live provider connection checks will be enabled in Wave 9.",
                              }))
                            }
                            className="h-8 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-none"
                          >
                            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                            Test Connection
                          </button>
                          {!isLive && !isArchived && canMutate && (
                            <button
                              type="button"
                              data-testid={`payment-activate-${gw.code}`}
                              onClick={() => void handleActivateGateway(gw)}
                              className="h-8 px-3 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[12px] font-semibold cursor-pointer transition-none"
                            >
                              Activate
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    <span
                      data-testid={`payment-priority-${gw.code}`}
                      className="font-mono text-[11.5px] font-semibold text-[var(--text-muted)] shrink-0"
                    >
                      Priority #{gw.priority}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Payment Channels Tab */}
      {tab === "channels" && (
        <div className="space-y-5" data-testid="payments-channels-panel">
          {/* Live Customer Checkout Step 3 Preview */}
          <section
            aria-label="Customer Checkout Step 3 Preview"
            className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                  Customer Checkout Step 3 Preview
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Deduplicated live groups visible to shoppers ({overview.kpis.enabledChannelsCount} active channels).
                </p>
              </div>
              <StatusBadge tone="info">Synced</StatusBadge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {storePreviewGroups.map((g) => (
                <div
                  key={g.groupCode}
                  className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-1.5"
                >
                  <p className="text-[12.5px] font-bold text-[var(--text-primary)]">{g.groupLabel}</p>
                  <div className="flex flex-wrap gap-1">
                    {g.channels.map((ch) => (
                      <span
                        key={ch.channelCode}
                        className="px-2 py-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] font-medium"
                      >
                        {ch.label}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-x-auto">
            <table className="w-full text-[12.5px] min-w-[720px]" data-testid="payments-channels-table">
              <thead className="bg-[var(--bg-surface)] text-left text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Channel</th>
                  <th className="py-2.5 px-3 font-semibold">Group</th>
                  <th className="py-2.5 px-3 font-semibold">Checkout Status</th>
                  <th className="py-2.5 px-3 font-semibold">Primary Gateway</th>
                  <th className="py-2.5 px-3 font-semibold">Fee</th>
                  <th className="py-2.5 px-3 font-semibold">Order Bounds</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredChannels.map((ch) => (
                  <tr key={ch.id} data-testid={`channel-row-${ch.channelCode}`}>
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-[var(--text-primary)]">{ch.label}</p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">{ch.channelCode}</p>
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{ch.groupLabel}</td>
                    <td className="py-2.5 px-3">
                      {ch.deletedAt ? (
                        <StatusBadge tone="danger">Archived</StatusBadge>
                      ) : ch.checkoutVisible ? (
                        <StatusBadge tone="success">Live</StatusBadge>
                      ) : ch.isActive ? (
                        <StatusBadge tone="warning">No Active Gateway</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">Inactive</StatusBadge>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {ch.primaryGatewayName ?? "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11.5px]">
                      {ch.primaryGatewayName
                        ? formatFeeSummary(ch.primaryFeePercent, ch.primaryFeeFlatIdr)
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11.5px] text-[var(--text-muted)]">
                      {formatIdr(ch.minOrderIdr)} – {ch.maxOrderIdr ? formatIdr(ch.maxOrderIdr) : "No max"}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {canMutate ? (
                        ch.deletedAt ? (
                          <button
                            type="button"
                            onClick={() => void handleRestoreChannel(ch)}
                            className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px] font-semibold cursor-pointer transition-none"
                          >
                            Restore
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {ch.isActive ? (
                              <button
                                type="button"
                                data-testid={`channel-deactivate-${ch.channelCode}`}
                                onClick={() =>
                                  void openTripleConfirm(
                                    "DEACTIVATE",
                                    "channel",
                                    ch.id,
                                    ch.channelCode,
                                    ch.label
                                  )
                                }
                                className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-muted)] text-[11.5px] font-semibold cursor-pointer transition-none"
                              >
                                Deactivate
                              </button>
                            ) : (
                              <button
                                type="button"
                                data-testid={`channel-activate-${ch.channelCode}`}
                                onClick={() => void handleActivateChannel(ch)}
                                className="h-7 px-2.5 rounded-[var(--radius-sm)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[11.5px] font-semibold cursor-pointer transition-none"
                              >
                                Activate
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Soft-delete ${ch.label}`}
                              onClick={() =>
                                void openTripleConfirm(
                                  "DELETE",
                                  "channel",
                                  ch.id,
                                  ch.channelCode,
                                  ch.label
                                )
                              }
                              className="h-7 w-7 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] inline-flex items-center justify-center cursor-pointer transition-none"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )
                      ) : (
                        <span className="text-[11.5px] text-[var(--text-muted)]">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Webhook History Tab */}
      {tab === "webhooks" && (
        <div className="space-y-4" data-testid="payments-webhooks-panel">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter webhooks by provider"
              value={webhookProviderFilter}
              onChange={(e) => setWebhookProviderFilter(e.target.value)}
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
            >
              <option value="">All Providers</option>
              {overview.gateways.map((g) => (
                <option key={g.id} value={g.code}>
                  {g.displayName}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter webhooks by status"
              value={webhookStatusFilter}
              onChange={(e) => setWebhookStatusFilter(e.target.value)}
              className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[12.5px]"
            >
              <option value="">All Statuses</option>
              <option value="processed">Processed</option>
              <option value="duplicate">Duplicate</option>
              <option value="fraud_review">Fraud Review</option>
              <option value="failed">Failed</option>
            </select>
          </div>
          <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-10 text-center space-y-2">
            <Webhook className="w-7 h-7 mx-auto text-[var(--text-muted)]" aria-hidden="true" />
            <p className="text-[14px] font-semibold text-[var(--text-primary)]">
              {webhooks.length === 0 ? "No webhook events yet" : `${webhooks.length} events recorded`}
            </p>
            <p className="text-[12.5px] text-[var(--text-secondary)] max-w-[52ch] mx-auto">
              Live raw-body signature-verified webhook receivers (`/api/webhooks/payments/&#123;provider&#125;`) and safe Developer reprocessing will be enabled in Wave 9.
            </p>
          </div>
        </div>
      )}

      {/* Portaled 3-dot Menu (transition-none, d=0px, tp=none) */}
      {menuState &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="payment-card-menu"
            style={{ top: menuState.top, left: menuState.left, boxShadow: "var(--shadow-modal)" }}
            className="fixed z-[85] w-[220px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-1.5 text-[12.5px] text-[var(--text-primary)] transition-none"
          >
            <button
              type="button"
              role="menuitem"
              disabled={!canMutate}
              onClick={() => {
                setPriorityGw(menuState.gw);
                setMenuState(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-muted)] disabled:opacity-45 cursor-pointer transition-none"
            >
              Set Priority (#{menuState.gw.priority})
            </button>
            {menuState.gw.unpublishedChanges && (
              <button
                type="button"
                role="menuitem"
                disabled={!canMutate}
                onClick={() => {
                  const target = menuState.gw;
                  setMenuState(null);
                  void handleApplyChanges(target);
                }}
                className="w-full px-3 py-2 text-left font-semibold text-[var(--status-warning-ink)] hover:bg-[var(--bg-muted)] disabled:opacity-45 cursor-pointer transition-none"
              >
                Apply Unpublished Changes
              </button>
            )}
            <Link
              role="menuitem"
              to="/admin/orders"
              onClick={() => setMenuState(null)}
              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-muted)] flex items-center justify-between text-[var(--text-primary)]"
            >
              <span>View Linked Orders</span>
              <ExternalLink className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
            </Link>
            {menuState.gw.deletedAt ? (
              <button
                type="button"
                role="menuitem"
                disabled={!canMutate}
                onClick={() => {
                  const target = menuState.gw;
                  setMenuState(null);
                  void handleRestoreGateway(target);
                }}
                className="w-full px-3 py-2 text-left font-semibold text-[var(--status-success-ink)] hover:bg-[var(--bg-muted)] flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-none"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Restore Gateway
              </button>
            ) : (
              <>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="payment-menu-soft-delete"
                  disabled={!canMutate}
                  onClick={() => {
                    const target = menuState.gw;
                    setMenuState(null);
                    void openTripleConfirm(
                      "DELETE",
                      "gateway",
                      target.id,
                      target.code,
                      target.displayName
                    );
                  }}
                  className="w-full px-3 py-2 text-left font-semibold text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-none"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Soft-Delete Gateway
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {/* Triple Confirm Modal */}
      <TripleConfirmPaymentModal
        target={confirmTarget}
        onClose={() => {
          setConfirmTarget(null);
          setConfirmError(null);
        }}
        onConfirm={handleConfirmTriple}
        serverError={confirmError}
        submitting={confirmSubmitting}
      />

      {/* Settlement Rules Read-Only Drawer */}
      <SettlementRulesDrawer
        open={settlementOpen}
        onClose={() => setSettlementOpen(false)}
        rule={overview.settlementRule}
      />

      {/* Filters Grid Modal */}
      <PaymentsFiltersModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        statuses={filterStatuses}
        types={filterTypes}
        groups={filterGroups}
        showArchived={showArchived}
        onApply={(s, t, g, arch) => {
          setFilterStatuses(s);
          setFilterTypes(t);
          setFilterGroups(g);
          setShowArchived(arch);
          setFilterOpen(false);
        }}
      />

      {/* Add Gateway Provider Modal */}
      <AddGatewayModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        existingPriorities={overview.gateways.map((g) => g.priority)}
        onSubmit={async (payload) => {
          if (mockMode) {
            const now = new Date().toISOString();
            const newGw: PaymentGatewayDto = {
              id: `pgw_${payload.code}_${Date.now()}`,
              code: payload.code,
              displayName: payload.displayName,
              providerType: payload.providerType,
              status: "inactive",
              apiEnabled: false,
              priority: payload.priority,
              providerHost: payload.providerType === "api" ? payload.providerHost ?? null : null,
              description: payload.description || "Custom payment provider. Currently inactive until setup is completed.",
              webhookPath: `/api/webhooks/payments/${payload.code}`,
              hasApiKey: false,
              apiKeyLast4: null,
              hasClientKey: false,
              clientKeyLast4: null,
              hasWebhookSecret: false,
              webhookSecretLast4: null,
              unpublishedChanges: null,
              lastTestStatus: null,
              lastTestLatencyMs: null,
              lastTestAt: null,
              isActive: false,
              deletedAt: null,
              approvedByStaffId: null,
              approvedAt: null,
              updatedAt: now,
              mappings: [],
              manualAccounts: [],
            };
            commitMock((prev) => ({ ...prev, gateways: [...prev.gateways, newGw] }));
            setAddOpen(false);
            showToast(`${payload.displayName} added as Inactive.`);
            return;
          }
          await opsLiveApi.createPaymentGateway(payload);
          await loadData();
          setAddOpen(false);
          showToast(`${payload.displayName} added as Inactive.`);
        }}
      />

      {/* Configure / Edit Provider Modal (E1 stages unpublishedChanges on live providers) */}
      <ConfigureGatewayModal
        gateway={configGw}
        isDeveloper={isDeveloper}
        onClose={() => setConfigGw(null)}
        onSave={async (gw, patch) => {
          const isLive = gw.status === "active" && gw.isActive && !gw.deletedAt;
          if (mockMode) {
            commitMock((prev) => ({
              ...prev,
              gateways: prev.gateways.map((g) => {
                if (g.id !== gw.id) return g;
                if (isLive) {
                  return {
                    ...g,
                    unpublishedChanges: {
                      ...(g.unpublishedChanges ?? {}),
                      ...patch,
                      stagedAt: new Date().toISOString(),
                    },
                  };
                }
                return {
                  ...g,
                  displayName: patch.displayName ?? g.displayName,
                  priority: patch.priority ?? g.priority,
                  description: patch.description ?? g.description,
                  providerHost:
                    patch.providerHost !== undefined ? patch.providerHost : g.providerHost,
                };
              }),
            }));
            setConfigGw(null);
            showToast(
              isLive
                ? `Changes staged for ${gw.displayName} (Unpublished changes).`
                : `Saved ${gw.displayName} settings.`
            );
            return;
          }
          await opsLiveApi.updatePaymentGateway(gw.id, patch);
          await loadData();
          setConfigGw(null);
          showToast(
            isLive
              ? `Changes staged for ${gw.displayName} (Unpublished changes).`
              : `Saved ${gw.displayName} settings.`
          );
        }}
      />

      {/* Set Priority Modal */}
      <SetPriorityModal
        gateway={priorityGw}
        onClose={() => setPriorityGw(null)}
        onSave={async (gw, nextPriority) => {
          const isLive = gw.status === "active" && gw.isActive && !gw.deletedAt;
          if (mockMode) {
            commitMock((prev) => ({
              ...prev,
              gateways: prev.gateways.map((g) =>
                g.id !== gw.id
                  ? g
                  : isLive
                    ? {
                        ...g,
                        unpublishedChanges: { ...(g.unpublishedChanges ?? {}), priority: nextPriority },
                      }
                    : { ...g, priority: nextPriority }
              ),
            }));
            setPriorityGw(null);
            showToast(
              isLive
                ? `Priority #${nextPriority} staged for ${gw.displayName}.`
                : `Updated priority for ${gw.displayName} to #${nextPriority}.`
            );
            return;
          }
          await opsLiveApi.updatePaymentGateway(gw.id, { priority: nextPriority });
          await loadData();
          setPriorityGw(null);
          showToast(
            isLive
              ? `Priority #${nextPriority} staged for ${gw.displayName}.`
              : `Updated priority for ${gw.displayName} to #${nextPriority}.`
          );
        }}
      />

      {/* Manage Manual Bank Accounts Modal */}
      <ManualAccountsModal
        gateway={accountsGw ? overview.gateways.find((g) => g.id === accountsGw.id) ?? accountsGw : null}
        canMutate={canMutate}
        mockMode={mockMode}
        onClose={() => setAccountsGw(null)}
        onRefresh={loadData}
        onMockAdd={(gwId, acc) => {
          commitMock((prev) => ({
            ...prev,
            gateways: prev.gateways.map((g) =>
              g.id !== gwId ? g : { ...g, manualAccounts: [...g.manualAccounts, acc] }
            ),
          }));
          showToast("Manual bank account added.");
        }}
        onRequestTripleConfirm={(action, acc) =>
          void openTripleConfirm(action, "account", acc.id, acc.id, acc.bankName)
        }
      />
    </div>
  );
}

function SettlementRulesDrawer({
  open,
  onClose,
  rule,
}: {
  open: boolean;
  onClose: () => void;
  rule: PaymentOverviewDto["settlementRule"];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Settlement Rules"
        data-testid="payments-settlement-drawer"
        className="fixed inset-y-0 right-0 z-[85] w-full max-w-[420px] border-l border-[var(--border-strong)] bg-[var(--bg-elevated)] p-6 flex flex-col gap-5 overflow-y-auto transition-none"
        style={{ boxShadow: "var(--shadow-modal)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-bold text-[var(--text-primary)]">Settlement Rules</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">Read-only policy summary</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settlement Rules drawer"
            className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)] text-[13px]">
          <div className="py-3 flex justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Base Currency</dt>
            <dd className="font-mono font-semibold text-[var(--text-primary)]">{rule.baseCurrency} (Rp)</dd>
          </div>
          <div className="py-3 flex justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Disbursal Cycle</dt>
            <dd className="font-semibold text-[var(--text-primary)]">T+{rule.settlementCycleDays}</dd>
          </div>
          <div className="py-3 flex justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Policy Label</dt>
            <dd className="font-semibold text-[var(--text-primary)] text-right">{rule.settlementLabel}</dd>
          </div>
          <div className="py-3 flex justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Daily Cut-Off (WIB)</dt>
            <dd className="font-mono font-semibold text-[var(--text-primary)]">{String(rule.cutoffHourWib).padStart(2, "0")}:00 WIB</dd>
          </div>
          <div className="py-3 flex justify-between gap-3">
            <dt className="text-[var(--text-secondary)]">Gateway Fee Bearer</dt>
            <dd className="font-semibold capitalize text-[var(--text-primary)]">{rule.feeBearer}</dd>
          </div>
        </dl>

        <div className="rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5 text-[12.5px] text-[var(--text-secondary)]">
          <ShieldCheck className="w-4 h-4 text-[var(--brand-link-aa)] mb-1" aria-hidden="true" />
          Editable settlement policy settings and reconciliation estimates land in Wave 9.
        </div>
      </div>
    </>,
    document.body
  );
}

function PaymentsFiltersModal({
  open,
  onClose,
  statuses,
  types,
  groups,
  showArchived,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  statuses: string[];
  types: string[];
  groups: PaymentChannelGroupCode[];
  showArchived: boolean;
  onApply: (s: string[], t: string[], g: PaymentChannelGroupCode[], arch: boolean) => void;
}) {
  const [s, setS] = useState(statuses);
  const [t, setT] = useState(types);
  const [g, setG] = useState(groups);
  const [arch, setArch] = useState(showArchived);
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);

  useEffect(() => {
    if (open) {
      setS(statuses);
      setT(types);
      setG(groups);
      setArch(showArchived);
    }
  }, [open, statuses, types, groups, showArchived]);

  if (!open || typeof document === "undefined") return null;

  const toggle = <T,>(arr: T[], val: T) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label="Payment Filters"
          data-testid="payments-filters-modal"
          className="pointer-events-auto w-full max-w-[520px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold text-[var(--text-primary)]">Filters</h2>
            <button type="button" onClick={onClose} aria-label="Close filters" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[12.5px]">
            <div className="space-y-1.5">
              <p className="font-semibold text-[var(--text-secondary)]">Status</p>
              {["active", "inactive"].map((st) => (
                <label key={st} className="flex items-center gap-2 cursor-pointer capitalize">
                  <input type="checkbox" checked={s.includes(st)} onChange={() => setS(toggle(s, st))} />
                  {st}
                </label>
              ))}
            </div>
            <div className="space-y-1.5">
              <p className="font-semibold text-[var(--text-secondary)]">Integration Type</p>
              {[
                { id: "api", label: "External API" },
                { id: "manual", label: "Manual Transfer" },
              ].map((ty) => (
                <label key={ty.id} className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={t.includes(ty.id)} onChange={() => setT(toggle(t, ty.id))} />
                  {ty.label}
                </label>
              ))}
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <p className="font-semibold text-[var(--text-secondary)]">Channel Group</p>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(CHANNEL_GROUP_LABELS) as PaymentChannelGroupCode[]).map((gc) => (
                  <label key={gc} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-canvas)] cursor-pointer text-[12px]">
                    <input type="checkbox" checked={g.includes(gc)} onChange={() => setG(toggle(g, gc))} />
                    {CHANNEL_GROUP_LABELS[gc]}
                  </label>
                ))}
              </div>
            </div>
            <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer pt-1 border-t border-[var(--border-subtle)]">
              <input
                type="checkbox"
                data-testid="payments-filter-archived-checkbox"
                checked={arch}
                onChange={(e) => setArch(e.target.checked)}
              />
              Show Archived / Soft-Deleted items
            </label>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => {
                setS([]);
                setT([]);
                setG([]);
                setArch(false);
              }}
              className="text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              data-testid="payments-filters-apply"
              onClick={() => onApply(s, t, g, arch)}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer transition-none"
            >
              Apply Filters
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

function AddGatewayModal({
  open,
  onClose,
  existingPriorities,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  existingPriorities: number[];
  onSubmit: (payload: {
    code: string;
    displayName: string;
    providerType: "api" | "manual";
    priority: number;
    providerHost?: string | null;
    description?: string;
  }) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [providerType, setProviderType] = useState<"api" | "manual">("api");
  const [priority, setPriority] = useState("");
  const [providerHost, setProviderHost] = useState("");
  const [description, setDescription] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, onClose, ref);

  useEffect(() => {
    if (!open) {
      setCode("");
      setDisplayName("");
      setProviderType("api");
      setPriority("");
      setProviderHost("");
      setDescription("");
      setErr(null);
    }
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const normCode = code.trim().toLowerCase();
    const prioNum = Number(priority);
    if (!/^[a-z0-9_]{2,40}$/.test(normCode)) {
      setErr("Code must be 2–40 lowercase letters, digits, or underscores.");
      return;
    }
    if (displayName.trim().length < 2) {
      setErr("Display name must be at least 2 characters.");
      return;
    }
    if (!Number.isInteger(prioNum) || prioNum < 1 || prioNum > 999) {
      setErr("Priority must be a whole number between 1 and 999.");
      return;
    }
    if (existingPriorities.includes(prioNum)) {
      setErr(`Priority #${prioNum} is already assigned.`);
      return;
    }
    if (providerType === "api" && providerHost.trim() && !providerHost.trim().startsWith("https://")) {
      setErr("Provider host must start with https://.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        code: normCode,
        displayName: displayName.trim(),
        providerType,
        priority: prioNum,
        providerHost: providerHost.trim() || null,
        description: description.trim() || undefined,
      });
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Failed to create provider.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <form
          ref={ref as unknown as React.RefObject<HTMLFormElement>}
          onSubmit={(e) => void submit(e)}
          role="dialog"
          aria-modal="true"
          aria-label="Add Gateway Provider"
          data-testid="add-gateway-modal"
          className="pointer-events-auto w-full max-w-[480px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3.5 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold text-[var(--text-primary)]">Add Gateway Provider</h2>
            <button type="button" onClick={onClose} aria-label="Close modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            New providers always save as <strong>Inactive</strong> and remain hidden from Customer Checkout until activated.
          </p>

          <div className="space-y-3 text-[12.5px]">
            <label className="block space-y-1">
              <span className="font-semibold">Provider Code</span>
              <input
                data-testid="add-gateway-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase())}
                placeholder="e.g. faspay"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Display Name</span>
              <input
                data-testid="add-gateway-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Faspay"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold">Type</span>
                <select
                  data-testid="add-gateway-type"
                  value={providerType}
                  onChange={(e) => setProviderType(e.target.value as "api" | "manual")}
                  className="w-full h-9 px-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="api">External API</option>
                  <option value="manual">Manual Transfer</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold">Priority (#)</span>
                <input
                  data-testid="add-gateway-priority"
                  inputMode="numeric"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value.replace(/\D/g, ""))}
                  placeholder="e.g. 20"
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                />
              </label>
            </div>
            {providerType === "api" && (
              <label className="block space-y-1">
                <span className="font-semibold">Provider HTTPS Host (optional)</span>
                <input
                  data-testid="add-gateway-host"
                  value={providerHost}
                  onChange={(e) => setProviderHost(e.target.value)}
                  placeholder="https://api.provider.com"
                  className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
                />
              </label>
            )}
            <label className="block space-y-1">
              <span className="font-semibold">Description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Backup gateway description…"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
          </div>

          {err && (
            <p role="alert" className="text-[12px] text-[var(--status-danger-ink)]">
              {err}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none">
              Cancel
            </button>
            <button
              type="submit"
              data-testid="add-gateway-submit"
              disabled={saving}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold disabled:opacity-50 cursor-pointer transition-none"
            >
              {saving ? "Saving…" : "Save as Inactive"}
            </button>
          </div>
        </form>
      </div>
    </>,
    document.body
  );
}

function ConfigureGatewayModal({
  gateway,
  isDeveloper,
  onClose,
  onSave,
}: {
  gateway: PaymentGatewayDto | null;
  isDeveloper: boolean;
  onClose: () => void;
  onSave: (
    gw: PaymentGatewayDto,
    patch: { displayName?: string; priority?: number; providerHost?: string | null; description?: string }
  ) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [providerHost, setProviderHost] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(gateway), onClose, ref);

  useEffect(() => {
    if (gateway) {
      setDisplayName(gateway.displayName);
      setDescription(gateway.description);
      setProviderHost(gateway.providerHost ?? "");
      setErr(null);
    }
  }, [gateway]);

  if (!gateway || typeof document === "undefined") return null;

  const isLive = gateway.status === "active" && gateway.isActive && !gateway.deletedAt;

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={`Configure ${gateway.displayName}`}
          data-testid="configure-gateway-modal"
          className="pointer-events-auto w-full max-w-[500px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
              Configure {gateway.displayName}
            </h2>
            <button type="button" onClick={onClose} aria-label="Close modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none">
              <X className="w-4 h-4" />
            </button>
          </div>

          {isLive && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-warning-ink)]/30 bg-[var(--status-warning-bg)] px-3 py-2 text-[12px] text-[var(--status-warning-ink)]">
              This gateway is currently live. Saving stages an <strong>Unpublished changes</strong> badge without altering Customer Checkout until you apply changes from the card menu.
            </div>
          )}

          <div className="space-y-3 text-[12.5px]">
            <label className="block space-y-1">
              <span className="font-semibold">Display Name</span>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Description</span>
              <input
                data-testid="configure-gateway-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Provider HTTPS Host</span>
              <input
                value={providerHost}
                onChange={(e) => setProviderHost(e.target.value)}
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
            </label>

            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1">
              <p className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-link-aa)]" aria-hidden="true" />
                External API Credentials (Wave 9)
              </p>
              <p className="text-[11.5px] text-[var(--text-secondary)]">
                {isDeveloper
                  ? "AEAD-encrypted Server Key, Client Key, and Webhook Signing Secret slots are reserved in Migration 034 and will unlock in Wave 9."
                  : "Developer-only: API keys and webhook signing secrets can only be viewed or replaced by a Developer account."}
              </p>
            </div>
          </div>

          {err && <p className="text-[12px] text-[var(--status-danger-ink)]">{err}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="h-9 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13px] font-medium cursor-pointer transition-none">
              Cancel
            </button>
            <button
              type="button"
              data-testid="configure-gateway-save"
              onClick={() => {
                if (providerHost.trim() && !providerHost.trim().startsWith("https://")) {
                  setErr("Provider host must start with https://.");
                  return;
                }
                void onSave(gateway, {
                  displayName: displayName.trim(),
                  description: description.trim(),
                  providerHost: providerHost.trim() || null,
                });
              }}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer transition-none"
            >
              {isLive ? "Stage Changes" : "Save Settings"}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

function SetPriorityModal({
  gateway,
  onClose,
  onSave,
}: {
  gateway: PaymentGatewayDto | null;
  onClose: () => void;
  onSave: (gw: PaymentGatewayDto, priority: number) => Promise<void>;
}) {
  const [val, setVal] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(gateway), onClose, ref);

  useEffect(() => {
    if (gateway) setVal(String(gateway.priority));
  }, [gateway]);

  if (!gateway || typeof document === "undefined") return null;

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={`Set Priority for ${gateway.displayName}`}
          className="pointer-events-auto w-full max-w-[360px] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <h2 className="text-[15px] font-bold">Set Priority — {gateway.displayName}</h2>
          <input
            inputMode="numeric"
            value={val}
            onChange={(e) => setVal(e.target.value.replace(/\D/g, ""))}
            className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[12.5px] cursor-pointer transition-none">
              Cancel
            </button>
            <button
              type="button"
              disabled={!val || Number(val) < 1}
              onClick={() => void onSave(gateway, Number(val))}
              className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer transition-none"
            >
              Save Priority
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

function ManualAccountsModal({
  gateway,
  canMutate,
  mockMode,
  onClose,
  onRefresh,
  onMockAdd,
  onRequestTripleConfirm,
}: {
  gateway: PaymentGatewayDto | null;
  canMutate: boolean;
  mockMode: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onMockAdd: (gwId: string, acc: PaymentManualAccountDto) => void;
  onRequestTripleConfirm: (action: "DEACTIVATE" | "DELETE", acc: PaymentManualAccountDto) => void;
}) {
  const [bankName, setBankName] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(gateway), onClose, ref);

  if (!gateway || typeof document === "undefined") return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (bankName.trim().length < 2 || accountHolder.trim().length < 2 || accountNumber.replace(/\D/g, "").length < 6) {
      setErr("Provide bank name, account holder, and a valid account number (min 6 digits).");
      return;
    }
    if (mockMode) {
      onMockAdd(gateway.id, {
        id: `pma_${Date.now()}`,
        gatewayId: gateway.id,
        bankName: bankName.trim(),
        accountHolder: accountHolder.trim(),
        accountNumberMasked: maskAccountNumber(accountNumber),
        slaMinutesMin: 10,
        slaMinutesMax: 20,
        isActive: true,
        deletedAt: null,
        updatedAt: new Date().toISOString(),
      });
    } else {
      try {
        await opsLiveApi.createManualBankAccount(gateway.id, {
          bankName: bankName.trim(),
          accountHolder: accountHolder.trim(),
          accountNumber: accountNumber.trim(),
          slaMinutesMin: 10,
          slaMinutesMax: 20,
        });
        await onRefresh();
      } catch (error) {
        setErr(error instanceof Error ? error.message : "Failed to add account.");
        return;
      }
    }
    setBankName("");
    setAccountHolder("");
    setAccountNumber("");
  };

  return createPortal(
    <>
      <div onClick={onClose} className="fixed inset-0 z-[85] bg-[#15110F]/45 transition-none" />
      <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none transition-none">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label="Manage Manual Bank Accounts"
          data-testid="manual-accounts-modal"
          className="pointer-events-auto w-full max-w-[540px] max-h-[90vh] overflow-y-auto rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-4 transition-none"
          style={{ boxShadow: "var(--shadow-modal)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">Manage Manual Bank Accounts</h2>
            <button type="button" onClick={onClose} aria-label="Close accounts modal" className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] inline-flex items-center justify-center cursor-pointer transition-none">
              <X className="w-4 h-4" />
            </button>
          </div>

          <ul className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-[var(--radius-md)]">
            {gateway.manualAccounts.map((acc) => (
              <li key={acc.id} className="p-3 flex items-center justify-between gap-2 text-[12.5px]">
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--text-primary)]">{acc.bankName}</p>
                  <p className="text-[11.5px] text-[var(--text-secondary)]">{acc.accountHolder}</p>
                  <p className="font-mono text-[11.5px] text-[var(--text-muted)]">
                    {acc.accountNumberMasked} · SLA {acc.slaMinutesMin}–{acc.slaMinutesMax} mins
                  </p>
                </div>
                {canMutate && !acc.deletedAt ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {acc.isActive && (
                      <button
                        type="button"
                        onClick={() => onRequestTripleConfirm("DEACTIVATE", acc)}
                        className="h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11.5px] font-semibold cursor-pointer transition-none"
                      >
                        Deactivate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRequestTripleConfirm("DELETE", acc)}
                      className="h-7 w-7 rounded-[var(--radius-sm)] text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] inline-flex items-center justify-center cursor-pointer transition-none"
                      aria-label={`Soft-delete ${acc.bankName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <StatusBadge tone={acc.deletedAt ? "danger" : acc.isActive ? "success" : "neutral"}>
                    {acc.deletedAt ? "Archived" : acc.isActive ? "Active" : "Inactive"}
                  </StatusBadge>
                )}
              </li>
            ))}
          </ul>

          {canMutate && (
            <form onSubmit={(e) => void handleAdd(e)} className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)] text-[12.5px]">
              <p className="font-semibold text-[var(--text-primary)]">Add Bank Account</p>
              <input
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Bank name (e.g. Bank Central Asia)"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
              <input
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value)}
                placeholder="Account holder name"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
              />
              <input
                inputMode="numeric"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value.replace(/[^0-9\-\s]/g, ""))}
                placeholder="Account number (masked automatically)"
                className="w-full h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono"
              />
              {err && <p className="text-[12px] text-[var(--status-danger-ink)]">{err}</p>}
              <button
                type="submit"
                className="h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] text-[var(--text-on-brand)] text-[12.5px] font-semibold cursor-pointer transition-none"
              >
                Add Account
              </button>
            </form>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
