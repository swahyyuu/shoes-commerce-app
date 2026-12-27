import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Lock,
  Package,
  Paperclip,
  Send,
  Shield,
  Star,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { StatusBadge, ValidationSummary } from "@common/components/States";
import { formatDateWib } from "@common/format";
import { ProfileDashboardLayout } from "../components/ProfileDashboardLayout";
import { HelpSupportTabs } from "../components/HelpSupportTabs";
import { SupportTicketsSection } from "../components/SupportTicketsSection";
import { STOREFRONT_FAQS, SupportFaqAccordion } from "../components/SupportFaqAccordion";
import { useCustomer } from "../context/CustomerContext";
import {
  MAX_EVIDENCE_FILES,
  TICKET_CATEGORY_OPTIONS,
  formatBytesHuman,
  formatOrderStatusPill,
  formatStepTimeCompact,
  formatTicketCategoryLabel,
  getCustomerTicketStatusMeta,
  mapMockOrdersToEligible,
  readMockTicketsStore,
  validateEvidenceFiles,
  writeMockTicketsStore,
} from "../data/supportMeta";
import {
  customerLiveApi,
  type LiveEligibleOrder,
  type LiveSupportTicket,
  type LiveTicketAttachment,
} from "../services/liveClient";

interface SelectedPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

const FALLBACK_SHOE_IMG = "/shoes-catalog/nike-air-force-1-low/01-hero.webp";

// =====================================================================
// /account/support — Help & Support List + FAQ Tab
// =====================================================================
export function AccountSupportPage() {
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") === "faq" ? "faq" : "ticket";

  return (
    <ProfileDashboardLayout activeTab="support">
      <div className="space-y-6">
        <div className="space-y-1">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-[var(--text-muted)]">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <Link to="/settings/profile" className="hover:text-[var(--text-primary)]">
                  My Account
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="text-[var(--text-primary)] font-medium">
                Help &amp; Support
              </li>
            </ol>
          </nav>
          <h1 className="font-display text-[28px] sm:text-[32px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            Help &amp; Support
          </h1>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Submit a new inquiry, review replies on your tickets, or browse quick answers in our FAQ.
          </p>
        </div>

        <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6">
          <HelpSupportTabs
            idPrefix="account-support"
            defaultTab={initialTab}
            ticketPanel={<SupportTicketsSection nextPath="/account/support" />}
            faqPanel={
              <div className="space-y-3">
                <h2 className="font-display text-[18px] font-bold text-[var(--text-primary)]">
                  Frequently Asked Questions
                </h2>
                <SupportFaqAccordion items={STOREFRONT_FAQS} defaultOpenFirst={false} />
              </div>
            }
          />
        </section>
      </div>
    </ProfileDashboardLayout>
  );
}

// =====================================================================
// PAGE 1 — /account/support/new (Submit a Support Ticket)
// =====================================================================
export function SupportTicketNewPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryOrderCode = searchParams.get("orderCode")?.trim().toUpperCase() ?? "";
  const { liveMode, authStatus, orders } = useCustomer();

  const [customerOrders, setCustomerOrders] = useState<LiveEligibleOrder[]>(() =>
    liveMode ? [] : mapMockOrdersToEligible(orders)
  );
  const [ordersLoading, setOrdersLoading] = useState(liveMode);

  const [category, setCategory] = useState<string>("size_exchange");
  const [selectedOrderCode, setSelectedOrderCode] = useState<string>("");
  const [orderMenuOpen, setOrderMenuOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const orderMenuRef = useRef<HTMLDivElement>(null);
  const photoUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    photoUrlsRef.current = photos.map((p) => p.previewUrl);
  }, [photos]);

  useEffect(() => {
    return () => {
      for (const u of photoUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (!liveMode) {
      setCustomerOrders(mapMockOrdersToEligible(orders));
      setOrdersLoading(false);
      return;
    }
    let active = true;
    setOrdersLoading(true);
    customerLiveApi
      .getEligibleTicketOrders(true)
      .then((res) => {
        if (!active) return;
        setCustomerOrders(res.orders);
      })
      .catch(() => {
        if (active) setCustomerOrders([]);
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, authStatus, orders]);

  // Pre-select linked order strictly when ?orderCode= matches one of THIS customer's real orders
  useEffect(() => {
    if (!queryOrderCode || customerOrders.length === 0) return;
    const matched = customerOrders.find(
      (o) => o.lookupCode.toUpperCase() === queryOrderCode
    );
    if (matched) {
      setSelectedOrderCode(matched.lookupCode);
    }
  }, [queryOrderCode, customerOrders]);

  useEffect(() => {
    if (!orderMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (!orderMenuRef.current?.contains(e.target as Node)) {
        setOrderMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOrderMenuOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [orderMenuOpen]);

  const selectedOrder = useMemo(
    () => customerOrders.find((o) => o.lookupCode === selectedOrderCode) ?? null,
    [customerOrders, selectedOrderCode]
  );

  const handlePhotosPicked = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    const check = validateEvidenceFiles(Array.from(fileList), photos.length);
    if (!check.ok) {
      setUploadError(check.error);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const next: SelectedPhoto[] = check.files.map((file) => ({
      id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setPhotos((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removePhoto = (id: string) => {
    setPhotos((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
    setUploadError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const errs: string[] = [];
    const subj = subject.trim();
    const desc = description.trim();
    if (subj.length < 5 || subj.length > 120) {
      errs.push("Subject must be between 5 and 120 characters.");
    }
    if (desc.length < 15 || desc.length > 2000) {
      errs.push("Description must be between 15 and 2,000 characters.");
    }
    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }

    setSubmitting(true);
    setFormErrors([]);

    try {
      if (liveMode) {
        const created = await customerLiveApi.createSupportTicketMultipart({
          category,
          orderId: selectedOrder?.id,
          orderLookupCode: selectedOrder?.lookupCode,
          subject: subj,
          message: desc,
          files: photos.map((p) => p.file),
        });
        for (const p of photos) URL.revokeObjectURL(p.previewUrl);
        navigate(`/account/support/tickets/${encodeURIComponent(created.ticketCode)}`, {
          replace: true,
        });
      } else {
        const code = `TKT-${Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "X").slice(0, 6)}`;
        const nowIso = new Date().toISOString();
        const atts: LiveTicketAttachment[] = photos.map((p, idx) => ({
          id: `tka_mock_${Date.now()}_${idx}`,
          originalName: p.file.name,
          mimeType: "image/webp",
          sizeBytes: Math.max(1024, Math.round(p.file.size * 0.7)),
          width: 1200,
          height: 900,
          url: FALLBACK_SHOE_IMG,
          createdAt: nowIso,
        }));
        const created: LiveSupportTicket = {
          id: `tkt_mock_${Date.now()}`,
          ticketCode: code,
          category,
          orderId: selectedOrder?.id ?? null,
          orderLookupCode: selectedOrder?.lookupCode ?? null,
          subject: subj,
          message: desc,
          status: "open",
          customerStatus: "open",
          isFinalized: false,
          repliesAllowed: true,
          handledByName: null,
          ratingScore: null,
          ratedAt: null,
          attachmentCount: atts.length,
          messageCount: 0,
          initialAttachments: atts,
          attachments: atts,
          messages: [],
          linkedOrder: selectedOrder
            ? {
                id: selectedOrder.id,
                orderToken: selectedOrder.orderToken,
                lookupCode: selectedOrder.lookupCode,
                status: selectedOrder.status,
                totalPaymentIdr: selectedOrder.totalPaymentIdr,
                deliveredAt: selectedOrder.deliveredAt,
                createdAt: selectedOrder.createdAt,
                courierName: selectedOrder.courierName ?? null,
                courierTier: selectedOrder.courierTier ?? null,
                primaryProductName: selectedOrder.primaryProductName,
                primaryProductImage: selectedOrder.primaryProductImage,
                primarySizeEu: selectedOrder.primarySizeEu ?? null,
                primaryQty: selectedOrder.primaryQty ?? 1,
                exchangeEligible: selectedOrder.exchangeEligible ?? false,
                exchangeEligibilityReason: selectedOrder.exchangeEligibilityReason ?? "",
              }
            : null,
          createdAt: nowIso,
          inProgressAt: null,
          updatedAt: nowIso,
          resolvedAt: null,
          closedAt: null,
        };
        const existing = readMockTicketsStore();
        writeMockTicketsStore([created, ...existing]);
        for (const p of photos) URL.revokeObjectURL(p.previewUrl);
        navigate(`/account/support/tickets/${encodeURIComponent(code)}`, { replace: true });
      }
    } catch (err) {
      setFormErrors([err instanceof Error ? err.message : "Could not submit your ticket. Please try again."]);
    } finally {
      setSubmitting(false);
    }
  };

  const orderStatusPill = selectedOrder ? formatOrderStatusPill(selectedOrder.status) : null;

  return (
    <ProfileDashboardLayout activeTab="support">
      <div className="space-y-5" data-testid="support-ticket-new-page">
        {/* Header Row */}
        <div className="space-y-2">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-[var(--text-muted)]">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <Link to="/settings/profile" className="hover:text-[var(--text-primary)]">
                  My Account
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link to="/account/support" className="hover:text-[var(--text-primary)]">
                  Help &amp; Support
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="text-[var(--text-primary)] font-medium">
                New Ticket
              </li>
            </ol>
          </nav>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <h1 className="font-display text-[26px] sm:text-[32px] font-bold tracking-[-0.02em] leading-tight text-[var(--text-primary)]">
                Submit a Support Ticket
              </h1>
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                Tell us about an order issue, size exchange, or sizing question so our team can help.
              </p>
            </div>
            <Link
              to="/account/support"
              data-testid="back-to-my-tickets"
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors shrink-0 self-start sm:self-center"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back to My Tickets
            </Link>
          </div>
        </div>

        {/* 2-Column Responsive Layout (~65% left / ~35% right) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          {/* Left Card — Ticket Details Form */}
          <form
            onSubmit={handleSubmit}
            data-testid="support-ticket-form"
            className="xl:col-span-8 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 sm:p-6 flex flex-col gap-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[17px] font-bold text-[var(--text-primary)]">
                Ticket Details
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-warning-bg)] border border-[var(--border-subtle)] px-3 py-1 text-[11.5px] font-semibold text-[var(--status-warning-ink)]">
                <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Private &amp; Secure
              </span>
            </div>

            <ValidationSummary errors={formErrors} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Category */}
              <label className="space-y-1.5 block text-[13px]">
                <span className="font-semibold text-[var(--text-primary)] block">Category</span>
                <div className="relative">
                  <select
                    aria-label="Ticket category"
                    data-testid="ticket-category-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full h-11 px-3.5 pr-9 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13.5px] text-[var(--text-primary)] appearance-none cursor-pointer"
                  >
                    {TICKET_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-[var(--text-muted)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              </label>

              {/* Linked Order (Optional) */}
              <div ref={orderMenuRef} className="space-y-1.5 relative text-[13px]">
                <span
                  id="linked-order-label"
                  className="font-semibold text-[var(--text-primary)] block"
                >
                  Linked Order (Optional)
                </span>
                <button
                  id="ticket-linked-order-trigger"
                  type="button"
                  aria-describedby="linked-order-label"
                  aria-haspopup="listbox"
                  aria-expanded={orderMenuOpen}
                  data-testid="ticket-linked-order-trigger"
                  onClick={() => setOrderMenuOpen((v) => !v)}
                  className="w-full h-11 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13.5px] text-[var(--text-primary)] flex items-center justify-between gap-2 cursor-pointer text-left"
                >
                  {selectedOrder ? (
                    <span className="flex items-center gap-2 min-w-0">
                      <img
                        src={selectedOrder.primaryProductImage || FALLBACK_SHOE_IMG}
                        alt=""
                        className="w-6 h-6 rounded-[4px] shoe-mat object-contain shrink-0 border border-[var(--border-subtle)]"
                      />
                      <span className="truncate">
                        <span className="font-mono font-semibold">{selectedOrder.lookupCode}</span>
                        <span className="text-[var(--text-muted)]"> · </span>
                        {selectedOrder.primaryProductName}
                      </span>
                    </span>
                  ) : (
                    <span className="text-[var(--text-muted)] truncate">
                      {ordersLoading ? "Loading your orders..." : "No order linked"}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform ${
                      orderMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {orderMenuOpen && (
                  <ul
                    role="listbox"
                    aria-label="Select an order from your account"
                    data-testid="ticket-linked-order-listbox"
                    className="absolute left-0 right-0 top-full mt-1.5 z-30 max-h-[260px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 space-y-1"
                    style={{ boxShadow: "var(--shadow-modal)" }}
                  >
                    <li
                      role="option"
                      aria-selected={!selectedOrderCode}
                      data-testid="linked-order-opt-none"
                      onClick={() => {
                        setSelectedOrderCode("");
                        setOrderMenuOpen(false);
                      }}
                      className={`px-3 py-2 rounded-[var(--radius-sm)] cursor-pointer text-[13px] ${
                        !selectedOrderCode
                          ? "bg-[var(--bg-peach)] font-semibold text-[var(--text-primary)]"
                          : "hover:bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      No order linked
                    </li>
                    {customerOrders.length === 0 && !ordersLoading ? (
                      <li className="px-3 py-2 text-[12px] text-[var(--text-muted)]">
                        No orders found on your account yet.
                      </li>
                    ) : (
                      customerOrders.map((ord) => {
                        const active = ord.lookupCode === selectedOrderCode;
                        const pill = formatOrderStatusPill(ord.status);
                        return (
                          <li
                            key={ord.id}
                            role="option"
                            aria-selected={active}
                            data-testid={`linked-order-opt-${ord.lookupCode}`}
                            onClick={() => {
                              setSelectedOrderCode(ord.lookupCode);
                              setOrderMenuOpen(false);
                            }}
                            className={`px-2.5 py-2 rounded-[var(--radius-sm)] cursor-pointer flex items-center gap-2.5 ${
                              active
                                ? "bg-[var(--bg-peach)] text-[var(--text-primary)]"
                                : "hover:bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            }`}
                          >
                            <img
                              src={ord.primaryProductImage || FALLBACK_SHOE_IMG}
                              alt=""
                              className="w-8 h-8 rounded-[var(--radius-sm)] shoe-mat object-contain border border-[var(--border-subtle)] shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[12px] font-bold truncate">
                                  {ord.lookupCode}
                                </span>
                                <span className="text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                                  {pill.label}
                                </span>
                              </div>
                              <p className="text-[12px] text-[var(--text-secondary)] truncate">
                                {ord.primaryProductName}
                                {ord.deliveredAt
                                  ? ` · Delivered ${formatDateWib(ord.deliveredAt)}`
                                  : ` · ${formatDateWib(ord.createdAt)}`}
                              </p>
                            </div>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
              </div>
            </div>

            {/* Subject */}
            <label className="space-y-1.5 block text-[13px]">
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">Subject</span>
                <span
                  data-testid="ticket-subject-counter"
                  className="font-mono text-[11.5px] text-[var(--text-muted)] tabular-nums"
                >
                  {subject.length} / 120
                </span>
              </span>
              <input
                type="text"
                required
                minLength={5}
                maxLength={120}
                aria-label="Subject"
                data-testid="ticket-subject-input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Size exchange request — EU 42 to EU 43"
                className="w-full h-11 px-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </label>

            {/* Description */}
            <label className="space-y-1.5 block text-[13px]">
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">Description</span>
                <span
                  data-testid="ticket-description-counter"
                  className="font-mono text-[11.5px] text-[var(--text-muted)] tabular-nums"
                >
                  {description.length} / 2000
                </span>
              </span>
              <textarea
                required
                minLength={15}
                maxLength={2000}
                rows={4}
                aria-label="Description"
                data-testid="ticket-message-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Hi team, describe your sizing question, order issue, or exchange request (minimum 15 characters)."
                className="w-full p-3.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y"
              />
            </label>

            {/* Evidence Photos */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  Evidence Photos{" "}
                  <span className="font-normal text-[var(--text-muted)]">
                    (Optional · <span className="font-mono tabular-nums">{photos.length} / {MAX_EVIDENCE_FILES}</span>)
                  </span>
                </span>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  JPG, PNG, or WebP · Max 5 MB each. Location metadata is stripped automatically to keep your photos private.
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  className={`w-[104px] h-[76px] rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface)] flex flex-col items-center justify-center gap-1 text-[12px] font-semibold text-[var(--text-secondary)] transition-colors shrink-0 ${
                    photos.length >= MAX_EVIDENCE_FILES
                      ? "opacity-50 cursor-not-allowed"
                      : "cursor-pointer"
                  }`}
                >
                  <Camera className="w-4 h-4 text-[var(--text-muted)]" aria-hidden="true" />
                  <span>Add Photo</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    disabled={photos.length >= MAX_EVIDENCE_FILES}
                    data-testid="ticket-evidence-input"
                    onChange={(e) => handlePhotosPicked(e.target.files)}
                    className="sr-only"
                  />
                </label>

                {photos.map((p) => (
                  <div
                    key={p.id}
                    data-testid="ticket-evidence-preview"
                    className="h-[76px] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-2 pr-1.5 flex items-center gap-2.5 max-w-[230px]"
                  >
                    <img
                      src={p.previewUrl}
                      alt={`Preview of ${p.file.name}`}
                      className="w-[54px] h-[54px] rounded-[var(--radius-sm)] object-cover border border-[var(--border-subtle)] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate">
                        {p.file.name}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatBytesHuman(p.file.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePhoto(p.id)}
                      aria-label={`Remove ${p.file.name}`}
                      data-testid={`remove-evidence-${p.file.name}`}
                      className="w-7 h-7 rounded-full hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>

              {uploadError && (
                <p
                  role="alert"
                  data-testid="ticket-upload-error"
                  className="text-[12.5px] font-medium text-[var(--status-danger-ink)]"
                >
                  {uploadError}
                </p>
              )}
            </div>

            {/* Footer Actions */}
            <div className="mt-auto pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <Link
                to="/account/support"
                className="inline-flex items-center justify-center h-10 px-5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                data-testid="ticket-submit-btn"
                className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <span>{submitting ? "Submitting..." : "Submit Ticket"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
              </button>
            </div>
          </form>

          {/* Right Column — 2 Contextual Helper Cards */}
          <aside className="xl:col-span-4 flex flex-col gap-5">
            {/* Selected Order */}
            <section
              data-testid="selected-order-card"
              className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                  Selected Order
                </h2>
                {orderStatusPill && (
                  <StatusBadge tone={orderStatusPill.tone}>{orderStatusPill.label}</StatusBadge>
                )}
              </div>

              {!selectedOrder ? (
                <div
                  data-testid="selected-order-empty"
                  className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-6 text-center space-y-2"
                >
                  <Package
                    className="w-6 h-6 mx-auto text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                    No order selected
                  </p>
                  <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
                    Linking an order is optional. Pick one on the left to check exchange eligibility and attach order details.
                  </p>
                </div>
              ) : (
                <div className="space-y-4" data-testid="selected-order-populated">
                  <div className="flex items-center gap-3">
                    <img
                      src={selectedOrder.primaryProductImage || FALLBACK_SHOE_IMG}
                      alt={selectedOrder.primaryProductName}
                      className="w-12 h-12 rounded-[var(--radius-md)] shoe-mat object-contain border border-[var(--border-subtle)] p-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                        {selectedOrder.primaryProductName}
                      </p>
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        {selectedOrder.primarySizeEu != null
                          ? `EU ${selectedOrder.primarySizeEu} · `
                          : ""}
                        Qty {selectedOrder.primaryQty ?? Math.max(1, selectedOrder.itemCount)}
                      </p>
                    </div>
                  </div>

                  <dl className="pt-3 border-t border-[var(--border-subtle)] space-y-2 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">Order Code</dt>
                      <dd className="font-mono font-semibold text-[var(--text-primary)]">
                        {selectedOrder.lookupCode}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">
                        {selectedOrder.deliveredAt ? "Delivered" : "Placed"}
                      </dt>
                      <dd className="font-mono text-[var(--text-primary)]">
                        {formatDateWib(selectedOrder.deliveredAt ?? selectedOrder.createdAt)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">Courier</dt>
                      <dd className="font-medium text-[var(--text-primary)] text-right">
                        {selectedOrder.courierName || "Pending"}
                      </dd>
                    </div>
                  </dl>

                  {selectedOrder.exchangeEligibilityReason && (
                    <div
                      data-testid="selected-order-eligibility"
                      className={`rounded-[var(--radius-md)] px-3 py-2.5 text-[12.5px] font-medium flex items-start gap-2 ${
                        selectedOrder.exchangeEligible
                          ? "bg-[var(--status-success-bg)] text-[var(--status-success-ink)]"
                          : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{selectedOrder.exchangeEligibilityReason}</span>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Before You Submit */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 flex-1 flex flex-col gap-4">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Before You Submit
              </h2>
              <ul className="space-y-2.5 text-[13px] text-[var(--text-secondary)]">
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[var(--status-success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Clear photo of the shoe or issue</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[var(--status-success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Photo of the box size label (EU size)</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[var(--status-success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Keep shoes unworn with original tags</span>
                </li>
              </ul>

              <div className="mt-auto pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-[var(--text-muted)]">Support Hours: Replies in WIB</span>
                <Link
                  to="/account/support?tab=faq"
                  data-testid="browse-faq-link"
                  className="inline-flex items-center gap-1 font-semibold brand-link hover:underline"
                >
                  Browse FAQ
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </ProfileDashboardLayout>
  );
}

// =====================================================================
// PAGE 2 — /account/support/tickets/:ticketId (Ticket Detail)
// =====================================================================
export function SupportTicketDetailPage() {
  const { ticketId = "" } = useParams<{ ticketId: string }>();
  const normalizedCode = ticketId.trim().toUpperCase();
  const { liveMode, authStatus, user } = useCustomer();

  const [ticket, setTicket] = useState<LiveSupportTicket | null>(() => {
    if (liveMode) return null;
    return (
      readMockTicketsStore().find((t) => t.ticketCode.toUpperCase() === normalizedCode) ?? null
    );
  });
  const [loading, setLoading] = useState(liveMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);

  // Reply composer (open / in_progress only)
  const [replyDraft, setReplyDraft] = useState("");
  const [replyPhotos, setReplyPhotos] = useState<SelectedPhoto[]>([]);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);
  const replyFileRef = useRef<HTMLInputElement>(null);

  // 5-star support rating (unlocked once finalized)
  const [hoverStar, setHoverStar] = useState<number>(0);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);

  const replyUrlsRef = useRef<string[]>([]);
  useEffect(() => {
    replyUrlsRef.current = replyPhotos.map((p) => p.previewUrl);
  }, [replyPhotos]);
  useEffect(() => {
    return () => {
      for (const u of replyUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (!liveMode) {
      const found =
        readMockTicketsStore().find((t) => t.ticketCode.toUpperCase() === normalizedCode) ?? null;
      setTicket(found);
      setLoading(false);
      setLoadError(found ? null : "Support ticket not found.");
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    customerLiveApi
      .getSupportTicketDetail(normalizedCode)
      .then((res) => {
        if (!active) return;
        setTicket(res.ticket);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Support ticket not found.");
          setTicket(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, authStatus, normalizedCode]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  const handleCopyTicketId = async () => {
    if (!ticket) return;
    try {
      await navigator.clipboard.writeText(ticket.ticketCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleReplyFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !ticket) return;
    setReplyError(null);
    const existingCount = ticket.attachments?.length ?? ticket.attachmentCount ?? 0;
    const check = validateEvidenceFiles(
      Array.from(fileList),
      existingCount + replyPhotos.length
    );
    if (!check.ok) {
      setReplyError(check.error);
      if (replyFileRef.current) replyFileRef.current.value = "";
      return;
    }
    setReplyPhotos((prev) => [
      ...prev,
      ...check.files.map((file) => ({
        id: `rp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ]);
    if (replyFileRef.current) replyFileRef.current.value = "";
  };

  const removeReplyPhoto = (id: string) => {
    setReplyPhotos((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
    setReplyError(null);
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket || replyBusy) return;
    const text = replyDraft.trim();
    if (!text) {
      setReplyError("Please enter a reply message.");
      return;
    }
    setReplyBusy(true);
    setReplyError(null);

    try {
      if (liveMode) {
        const res = await customerLiveApi.replySupportTicketMultipart(
          ticket.ticketCode,
          text,
          replyPhotos.map((p) => p.file)
        );
        const newAtts = res.message.attachments ?? [];
        setTicket((prev) =>
          prev
            ? {
                ...prev,
                messages: [...(prev.messages ?? []), res.message],
                attachments: [...(prev.attachments ?? []), ...newAtts],
                attachmentCount: (prev.attachments?.length ?? 0) + newAtts.length,
                updatedAt: res.message.createdAt,
              }
            : prev
        );
      } else {
        const nowIso = new Date().toISOString();
        const newAtts: LiveTicketAttachment[] = replyPhotos.map((p, idx) => ({
          id: `tka_rp_${Date.now()}_${idx}`,
          originalName: p.file.name,
          mimeType: "image/webp",
          sizeBytes: Math.max(1024, Math.round(p.file.size * 0.7)),
          width: 1200,
          height: 900,
          url: FALLBACK_SHOE_IMG,
          createdAt: nowIso,
        }));
        const newMsg = {
          id: `tkm_mock_${Date.now()}`,
          senderRole: "customer" as const,
          senderDisplayName: user?.fullName ?? "Customer",
          body: text,
          attachments: newAtts,
          createdAt: nowIso,
        };
        const updated: LiveSupportTicket = {
          ...ticket,
          messages: [...(ticket.messages ?? []), newMsg],
          attachments: [...(ticket.attachments ?? []), ...newAtts],
          attachmentCount: (ticket.attachments?.length ?? 0) + newAtts.length,
          messageCount: (ticket.messages?.length ?? 0) + 1,
          updatedAt: nowIso,
        };
        const store = readMockTicketsStore().map((t) =>
          t.ticketCode === ticket.ticketCode ? updated : t
        );
        writeMockTicketsStore(store);
        setTicket(updated);
      }
      for (const p of replyPhotos) URL.revokeObjectURL(p.previewUrl);
      setReplyPhotos([]);
      setReplyDraft("");
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : "Could not send your reply.");
    } finally {
      setReplyBusy(false);
    }
  };

  const handleSubmitRating = async (score: number) => {
    if (!ticket || ratingBusy || ticket.ratingScore != null) return;
    setRatingBusy(true);
    setRatingError(null);
    try {
      if (liveMode) {
        const res = await customerLiveApi.rateSupportTicket(ticket.ticketCode, score);
        setTicket((prev) =>
          prev ? { ...prev, ratingScore: res.ratingScore, ratedAt: res.ratedAt } : prev
        );
      } else {
        const nowIso = new Date().toISOString();
        const updated: LiveSupportTicket = {
          ...ticket,
          ratingScore: score,
          ratedAt: nowIso,
        };
        const store = readMockTicketsStore().map((t) =>
          t.ticketCode === ticket.ticketCode ? updated : t
        );
        writeMockTicketsStore(store);
        setTicket(updated);
      }
    } catch (err) {
      setRatingError(err instanceof Error ? err.message : "Could not save your rating.");
    } finally {
      setRatingBusy(false);
    }
  };

  if (loading) {
    return (
      <ProfileDashboardLayout activeTab="support">
        <div className="space-y-4" aria-busy="true" aria-label="Loading ticket">
          <div className="h-8 w-64 rounded-[var(--radius-md)] skeleton-pulse" />
          <div className="h-[340px] rounded-[var(--radius-xl)] skeleton-pulse" />
        </div>
      </ProfileDashboardLayout>
    );
  }

  if (!ticket) {
    return (
      <ProfileDashboardLayout activeTab="support">
        <div className="space-y-4">
          <Link
            to="/account/support"
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold brand-link hover:underline"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to My Tickets
          </Link>
          <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-8 text-center space-y-2">
            <h1 className="font-display text-[22px] font-bold text-[var(--text-primary)]">
              Ticket Not Found
            </h1>
            <p className="text-[13.5px] text-[var(--text-secondary)]">
              {loadError || "This support ticket could not be found on your account."}
            </p>
          </div>
        </div>
      </ProfileDashboardLayout>
    );
  }

  const statusMeta = getCustomerTicketStatusMeta(ticket);
  const allAttachments = ticket.attachments ?? [];
  const initialAttachments = ticket.initialAttachments ?? allAttachments.slice(0, 3);
  const messages = ticket.messages ?? [];
  const totalMessages = 1 + messages.length;
  const linkedOrder = ticket.linkedOrder ?? null;
  const linkedOrderPill = linkedOrder ? formatOrderStatusPill(linkedOrder.status) : null;
  const openNewHref = linkedOrder?.lookupCode
    ? `/account/support/new?orderCode=${encodeURIComponent(linkedOrder.lookupCode)}`
    : "/account/support/new";
  const remainingPhotoSlots = Math.max(0, MAX_EVIDENCE_FILES - allAttachments.length - replyPhotos.length);

  const steps = [
    {
      key: "open",
      label: "Open",
      reached: true,
      at: ticket.createdAt,
      isLock: false,
    },
    {
      key: "in_progress",
      label: "In Progress",
      reached: Boolean(ticket.inProgressAt) || statusMeta.customerStatus !== "open",
      at: ticket.inProgressAt ?? null,
      isLock: false,
    },
    {
      key: "resolved",
      label: "Resolved",
      reached: statusMeta.isFinalized,
      at: ticket.resolvedAt ?? null,
      isLock: false,
    },
    {
      key: "closed",
      label: "Closed",
      reached: ticket.status === "closed" || Boolean(ticket.closedAt),
      at: ticket.closedAt ?? null,
      isLock: true,
    },
  ];

  return (
    <ProfileDashboardLayout activeTab="support">
      <div className="space-y-5" data-testid="support-ticket-detail-page">
        {/* Breadcrumb + Chips + Heading */}
        <div className="space-y-2.5">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-[var(--text-muted)]">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <Link to="/settings/profile" className="hover:text-[var(--text-primary)]">
                  My Account
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link to="/account/support" className="hover:text-[var(--text-primary)]">
                  Help &amp; Support
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="font-mono font-medium text-[var(--text-primary)]">
                {ticket.ticketCode}
              </li>
            </ol>
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[12px] font-semibold px-2.5 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
              {ticket.ticketCode}
            </span>
            {statusMeta.isFinalized ? (
              <span
                data-testid="ticket-detail-status-pill"
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold bg-[#2E2622] text-[#FAF2E8] dark:bg-[#E7DEC9] dark:text-[#1F1612]"
              >
                <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                Resolved
              </span>
            ) : (
              <span data-testid="ticket-detail-status-pill">
                <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
              </span>
            )}
            <span className="inline-flex items-center rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
              {formatTicketCategoryLabel(ticket.category)}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h1 className="font-display text-[24px] sm:text-[30px] font-bold tracking-[-0.02em] leading-tight text-[var(--text-primary)]">
                {ticket.subject}
              </h1>
              <p className="font-mono text-[12.5px] text-[var(--text-secondary)]">
                Opened {formatDateWib(ticket.createdAt, true)}
                {statusMeta.isFinalized && ticket.resolvedAt
                  ? ` · Resolved ${formatDateWib(ticket.resolvedAt, true)}`
                  : ""}
              </p>
            </div>
            <Link
              to="/account/support"
              data-testid="back-to-my-tickets"
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors shrink-0 self-start sm:self-center"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back to My Tickets
            </Link>
          </div>
        </div>

        {/* 2-Column Layout (~65% left / ~35% right) */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Column */}
          <div className="xl:col-span-8 space-y-5 min-w-0">
            {/* Ticket Progress */}
            <section
              data-testid="ticket-progress-card"
              className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-[16.5px] font-bold text-[var(--text-primary)]">
                  Ticket Progress
                </h2>
                {statusMeta.isFinalized && (
                  <span className="text-[12px] font-medium text-[var(--text-muted)]">
                    Finalized · Read-only
                  </span>
                )}
              </div>

              <ol
                aria-label="Support ticket progress"
                className="grid grid-cols-4 gap-1 relative"
              >
                {steps.map((st, idx) => {
                  const connectorActive = idx > 0 && st.reached;
                  return (
                    <li key={st.key} className="relative flex flex-col items-center text-center min-w-0">
                      {idx > 0 && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-[14px] -left-1/2 w-full h-[2px] ${
                            connectorActive
                              ? "bg-[var(--text-primary)]/40"
                              : "bg-[var(--border-subtle)]"
                          }`}
                        />
                      )}
                      <span
                        className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center border-2 ${
                          st.isLock && st.reached
                            ? "bg-[#2E2622] border-[#2E2622] text-[#FAF2E8] dark:bg-[#E7DEC9] dark:border-[#E7DEC9] dark:text-[#1F1612]"
                            : st.reached
                              ? "bg-[#15803D] border-[#15803D] text-white"
                              : "bg-[var(--bg-canvas)] border-[var(--border-strong)] text-[var(--text-muted)]"
                        }`}
                      >
                        {st.isLock && st.reached ? (
                          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : st.reached ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <span className="w-2 h-2 rounded-full bg-[var(--border-strong)]" />
                        )}
                      </span>
                      <span className="mt-2 text-[12px] sm:text-[13px] font-semibold text-[var(--text-primary)] leading-tight">
                        {st.label}
                      </span>
                      <span className="mt-0.5 font-mono text-[10.5px] sm:text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatStepTimeCompact(st.at)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>

            {/* Conversation */}
            <section
              data-testid="ticket-conversation-card"
              className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
            >
              <div className="px-5 pt-5 pb-4 flex items-center justify-between gap-2">
                <h2 className="font-display text-[16.5px] font-bold text-[var(--text-primary)]">
                  Conversation
                </h2>
                <span className="text-[12px] font-medium text-[var(--text-muted)]">
                  {totalMessages} message{totalMessages === 1 ? "" : "s"}
                </span>
              </div>

              <div className="px-5 pb-5 space-y-3.5">
                {/* Initial customer message */}
                <article className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-bold text-[var(--text-primary)]">
                        You ({user?.fullName ?? "Customer"})
                      </span>
                      <span className="inline-flex items-center rounded-full bg-[var(--bg-peach)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                        Customer
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {formatDateWib(ticket.createdAt, true)}
                    </span>
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                    {ticket.message}
                  </p>
                  {initialAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {initialAttachments.map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                          aria-label={`View photo ${att.originalName}`}
                          className="w-16 h-16 rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:opacity-90 cursor-pointer"
                        >
                          <img src={att.url} alt={att.originalName} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </article>

                {/* Thread replies (strictly public customer + Alpha Support; never internal notes) */}
                {messages.map((m) => {
                  const isStaff = m.senderRole === "staff";
                  const msgAtts = m.attachments ?? [];
                  return (
                    <article
                      key={m.id}
                      data-testid={`ticket-message-${m.id}`}
                      className={`rounded-[var(--radius-lg)] p-4 space-y-2 border ${
                        isStaff
                          ? "bg-[var(--bg-elevated)] border-[var(--border-subtle)] border-l-[3px] border-l-[var(--brand-primary-aa)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-subtle)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-bold text-[var(--text-primary)]">
                            {isStaff
                              ? m.senderDisplayName
                              : `You (${m.senderDisplayName || user?.fullName || "Customer"})`}
                          </span>
                          {isStaff ? (
                            <span className="inline-flex items-center rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-link-aa)]">
                              Alpha Support
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-[var(--bg-peach)] border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                              Customer
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatDateWib(m.createdAt, true)}
                        </span>
                      </div>
                      <p className="text-[13.5px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                        {m.body}
                      </p>
                      {msgAtts.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {msgAtts.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                              aria-label={`View photo ${att.originalName}`}
                              className="w-16 h-16 rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:opacity-90 cursor-pointer"
                            >
                              <img src={att.url} alt={att.originalName} className="w-full h-full object-cover" />
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}

                {/* Milestone Strip */}
                {statusMeta.isFinalized && (ticket.resolvedAt || ticket.closedAt) && (
                  <div
                    data-testid="ticket-milestone-strip"
                    className="rounded-[var(--radius-md)] bg-[var(--status-neutral-bg)] px-3.5 py-2.5 text-[12px] text-[var(--status-neutral-ink)] flex items-start gap-2"
                  >
                    <Check className="w-3.5 h-3.5 text-[var(--status-success-ink)] shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 leading-relaxed">
                      {ticket.resolvedAt ? `Marked Resolved on ${formatDateWib(ticket.resolvedAt, true)}` : "Marked Resolved"}
                      {ticket.closedAt ? ` · Auto-closed on ${formatDateWib(ticket.closedAt, true)}` : ""}
                    </span>
                  </div>
                )}
              </div>

              {/* Status-Aware Footer */}
              {statusMeta.isFinalized ? (
                <div
                  data-testid="ticket-resolved-lock-bar"
                  className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Lock className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-1" aria-hidden="true" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-[13.5px] font-bold text-[var(--text-primary)]">
                        This ticket is resolved — replies are disabled.
                      </p>
                      <p className="text-[12.5px] text-[var(--text-secondary)]">
                        Still have an issue with this order or a new question? Open a new ticket to follow up.
                      </p>
                    </div>
                  </div>
                  <Link
                    to={openNewHref}
                    data-testid="open-new-ticket-cta"
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-5 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold transition-colors shrink-0 self-start sm:self-center"
                  >
                    <span>Open New Ticket</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <form
                  onSubmit={handleSendReply}
                  data-testid="ticket-reply-composer"
                  className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-5 space-y-3"
                >
                  <textarea
                    rows={3}
                    maxLength={2000}
                    aria-label="Write a reply"
                    data-testid="ticket-reply-input"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder="Write a follow-up message for Alpha Support..."
                    className="w-full p-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y"
                  />

                  {replyPhotos.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {replyPhotos.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 flex items-center gap-2"
                        >
                          <img
                            src={p.previewUrl}
                            alt={`Preview of ${p.file.name}`}
                            className="w-10 h-10 rounded-[var(--radius-sm)] object-cover"
                          />
                          <div className="min-w-0 max-w-[130px]">
                            <p className="text-[11.5px] font-semibold truncate">{p.file.name}</p>
                            <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                              {formatBytesHuman(p.file.size)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeReplyPhoto(p.id)}
                            aria-label={`Remove ${p.file.name}`}
                            className="w-6 h-6 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {replyError && (
                    <p role="alert" className="text-[12.5px] font-medium text-[var(--status-danger-ink)]">
                      {replyError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[12px] font-semibold text-[var(--text-primary)] ${
                          remainingPhotoSlots <= 0
                            ? "opacity-50 cursor-not-allowed"
                            : "cursor-pointer"
                        }`}
                      >
                        <Paperclip className="w-3.5 h-3.5 text-[var(--brand-primary-aa)]" aria-hidden="true" />
                        Add Photo ({remainingPhotoSlots} left)
                        <input
                          ref={replyFileRef}
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                          disabled={remainingPhotoSlots <= 0}
                          data-testid="ticket-reply-file-input"
                          onChange={(e) => handleReplyFiles(e.target.files)}
                          className="sr-only"
                        />
                      </label>
                      <span className="text-[11.5px] text-[var(--text-muted)]">
                        JPG, PNG, or WebP · Max 5 MB each. Location metadata is stripped automatically to keep your photos private.
                      </span>
                    </div>

                    <button
                      type="submit"
                      disabled={replyBusy || !replyDraft.trim()}
                      data-testid="ticket-reply-submit"
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-[var(--radius-md)] bg-[var(--brand-primary-aa)] hover:bg-[var(--brand-primary-hover)] text-[var(--text-on-brand)] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      {replyBusy ? "Sending..." : "Send Reply"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>

          {/* Right Column — 3 Stacked Cards */}
          <aside className="xl:col-span-4 space-y-5 min-w-0">
            {/* Ticket Summary */}
            <section className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3.5">
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Ticket Summary
              </h2>
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Ticket ID</dt>
                  <dd className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {ticket.ticketCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTicketId()}
                      aria-label={copied ? "Ticket ID copied" : "Copy Ticket ID"}
                      data-testid="copy-ticket-id-btn"
                      className="inline-flex items-center gap-1 h-7 px-1.5 rounded-[var(--radius-sm)] border border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--status-success-ink)]" aria-hidden="true" />
                          <span className="text-[11px] font-semibold text-[var(--status-success-ink)]">
                            Copied
                          </span>
                        </>
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Status</dt>
                  <dd>
                    {statusMeta.isFinalized ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--status-neutral-ink)]">
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Resolved
                      </span>
                    ) : (
                      <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                    )}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Category</dt>
                  <dd className="font-medium text-[var(--text-primary)] text-right">
                    {formatTicketCategoryLabel(ticket.category)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Handled By</dt>
                  <dd className="font-medium text-[var(--text-primary)] text-right">
                    {ticket.handledByName || "Unassigned"}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)] shrink-0">Opened</dt>
                  <dd className="font-mono text-[11.5px] text-[var(--text-primary)] text-right whitespace-nowrap">
                    {formatDateWib(ticket.createdAt, true)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)] shrink-0">
                    {statusMeta.isFinalized ? "Resolved" : "Last Updated"}
                  </dt>
                  <dd className="font-mono text-[11.5px] text-[var(--text-primary)] text-right whitespace-nowrap">
                    {formatDateWib(
                      statusMeta.isFinalized
                        ? ticket.resolvedAt ?? ticket.updatedAt
                        : ticket.updatedAt,
                      true
                    )}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Linked Order (ONLY when linked) */}
            {linkedOrder && (
              <section
                data-testid="ticket-detail-linked-order"
                className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                    Linked Order
                  </h2>
                  {linkedOrderPill && (
                    <StatusBadge tone={linkedOrderPill.tone}>{linkedOrderPill.label}</StatusBadge>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <img
                    src={linkedOrder.primaryProductImage || FALLBACK_SHOE_IMG}
                    alt={linkedOrder.primaryProductName || "Linked sneaker order"}
                    className="w-12 h-12 rounded-[var(--radius-md)] shoe-mat object-contain border border-[var(--border-subtle)] p-0.5 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                      {linkedOrder.primaryProductName || "Sneaker Order"}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {linkedOrder.primarySizeEu != null ? `EU ${linkedOrder.primarySizeEu} · ` : ""}
                      Qty {linkedOrder.primaryQty ?? 1}
                    </p>
                  </div>
                </div>

                <dl className="pt-3 border-t border-[var(--border-subtle)] space-y-2 text-[12.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Order Code</dt>
                    <dd className="font-mono font-semibold text-[var(--text-primary)]">
                      {linkedOrder.lookupCode}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">Courier</dt>
                    <dd className="font-medium text-[var(--text-primary)] text-right">
                      {linkedOrder.courierName || "Pending"}
                    </dd>
                  </div>
                </dl>

                <Link
                  to={`/account/orders/${encodeURIComponent(linkedOrder.lookupCode)}`}
                  data-testid="view-order-details-link"
                  className="w-full inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors"
                >
                  <span>View Order Details</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </section>
            )}

            {/* Attachments & Rating */}
            <section
              data-testid="ticket-attachments-rating-card"
              className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-4"
            >
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                Attachments &amp; Rating
              </h2>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="font-semibold text-[var(--text-primary)]">Evidence Photos</span>
                  <span
                    data-testid="ticket-attachment-count"
                    className="font-mono text-[12px] text-[var(--text-muted)] tabular-nums"
                  >
                    {allAttachments.length} / {MAX_EVIDENCE_FILES} attached
                  </span>
                </div>

                {allAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {allAttachments.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        data-testid={`ticket-evidence-thumb-${att.id}`}
                        onClick={() => setLightbox({ url: att.url, name: att.originalName })}
                        aria-label={`Open photo ${att.originalName}`}
                        className="w-16 h-16 rounded-[var(--radius-md)] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:opacity-90 cursor-pointer"
                      >
                        <img
                          src={att.url}
                          alt={att.originalName}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
                <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                  How was our support?
                </p>

                {!statusMeta.isFinalized ? (
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Rating unlocks once this ticket is resolved.
                  </p>
                ) : ticket.ratingScore != null ? (
                  <div className="space-y-1.5" data-testid="ticket-rating-readonly">
                    <div
                      className="flex items-center gap-1"
                      role="img"
                      aria-label={`Rated ${ticket.ratingScore} out of 5 stars`}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`w-6 h-6 ${
                            n <= ticket.ratingScore!
                              ? "fill-amber-500 text-amber-500"
                              : "text-[var(--border-strong)]"
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                    <p className="text-[12px] font-medium text-[var(--status-success-ink)]">
                      Thank you — you rated {ticket.ratingScore} / 5.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2" data-testid="ticket-rating-interactive">
                    <div
                      className="flex items-center gap-1"
                      role="group"
                      aria-label="Rate support from 1 to 5 stars"
                      onMouseLeave={() => setHoverStar(0)}
                    >
                      {[1, 2, 3, 4, 5].map((n) => {
                        const active = n <= hoverStar;
                        return (
                          <button
                            key={n}
                            type="button"
                            disabled={ratingBusy}
                            data-testid={`rate-star-${n}`}
                            aria-label={`Rate ${n} star${n === 1 ? "" : "s"}`}
                            onMouseEnter={() => setHoverStar(n)}
                            onFocus={() => setHoverStar(n)}
                            onBlur={() => setHoverStar(0)}
                            onClick={() => void handleSubmitRating(n)}
                            className="p-0.5 rounded-[var(--radius-sm)] cursor-pointer disabled:opacity-50 transition-transform hover:scale-110"
                          >
                            <Star
                              className={`w-6 h-6 transition-colors ${
                                active
                                  ? "fill-amber-500 text-amber-500"
                                  : "text-[var(--text-muted)]"
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      Select a star to submit — ratings are saved once.
                    </p>
                    {ratingError && (
                      <p role="alert" className="text-[12px] text-[var(--status-danger-ink)]">
                        {ratingError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          </aside>
        </div>
      </div>

      {/* Accessible Evidence Photo Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <>
            <motion.div
              key="tkt-lb-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLightbox(null)}
              className="fixed inset-0 z-50 bg-[#15110F]/75"
            />
            <motion.div
              key="tkt-lb-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={`Evidence preview: ${lightbox.name}`}
              data-testid="ticket-evidence-lightbox"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-[760px] max-h-[88vh] rounded-[var(--radius-xl)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 space-y-3"
              style={{ boxShadow: "var(--shadow-modal)" }}
            >
              <div className="flex items-center justify-between gap-4">
                <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                  {lightbox.name}
                </p>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="Close photo preview"
                  data-testid="close-evidence-lightbox"
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-muted)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <img
                src={lightbox.url}
                alt={lightbox.name}
                className="w-full max-h-[72vh] object-contain rounded-[var(--radius-md)] bg-[var(--bg-canvas)]"
              />
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </ProfileDashboardLayout>
  );
}
