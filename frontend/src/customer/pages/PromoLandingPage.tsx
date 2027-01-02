import { ArrowLeft, ArrowRight, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { formatDateWib, formatIdr } from "@common/format";
import { StatusBadge } from "@common/components/States";
import { SEED_ACTIVE_FLASH_SALE, SEED_PRODUCTS } from "../data/mockData";
import { computeFlashCountdown } from "../data/storefrontHelpers";
import { useCustomer } from "../context/CustomerContext";
import { customerLiveApi, type LiveFlashSale } from "../services/liveClient";

export function PromoLandingPage() {
  const { slug } = useParams<{ slug: string }>();
  const { liveMode } = useCustomer();
  const [sale, setSale] = useState<LiveFlashSale | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!slug) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    if (!liveMode) {
      if (slug === SEED_ACTIVE_FLASH_SALE.promoSlug) {
        setSale({
          id: SEED_ACTIVE_FLASH_SALE.id,
          promoSlug: SEED_ACTIVE_FLASH_SALE.promoSlug,
          title: SEED_ACTIVE_FLASH_SALE.title,
          subtitle: SEED_ACTIVE_FLASH_SALE.bannerSubtitle,
          bannerSubtitle: SEED_ACTIVE_FLASH_SALE.bannerSubtitle,
          discountPercent: SEED_ACTIVE_FLASH_SALE.discountPercent,
          startsAt: SEED_ACTIVE_FLASH_SALE.startsAt,
          endsAt: SEED_ACTIVE_FLASH_SALE.endsAt,
          status: "live",
          isLive: true,
          items: SEED_PRODUCTS.filter((p) =>
            SEED_ACTIVE_FLASH_SALE.targetProductIds.includes(p.id)
          ).map((p) => {
            const reg = p.variants[0]?.priceIdr ?? 0;
            const pct = SEED_ACTIVE_FLASH_SALE.discountPercent;
            return {
              productId: p.id,
              name: p.name,
              brand: p.brand,
              image: p.images[0] ?? null,
              path: `/${p.brandOrigin}/${p.seoSlug}-${p.publicIds.idA}-${p.publicIds.idB}`,
              regularPriceIdr: reg,
              promoPriceIdr: Math.round((reg * (100 - pct)) / 100),
              discountPercent: pct,
              pairsLeft: p.variants.reduce((s, v) => s + v.stockAvailable, 0),
            };
          }),
        });
      } else {
        setNotFound(true);
      }
      setLoading(false);
      return;
    }
    let active = true;
    customerLiveApi
      .getFlashSaleBySlug(slug)
      .then((res) => {
        if (active) setSale(res.flashSale);
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [liveMode, slug]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-12">
        <div className="h-64 rounded-[22px] skeleton-pulse" />
      </div>
    );
  }

  if (notFound || !sale) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-16 text-center space-y-4">
        <h1 className="font-display text-[30px] font-bold">Promotion Not Found</h1>
        <p className="text-[14px] text-[var(--text-secondary)]">
          This flash sale link may have ended or been removed.
        </p>
        <Link
          to="/catalog"
          className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-[var(--brand-primary-aa)] text-white text-[13px] font-semibold"
        >
          Browse All Sneakers
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  const countdown = computeFlashCountdown(sale.endsAt, nowMs);
  const items = sale.items ?? [];

  return (
    <div className="mx-auto max-w-[1320px] px-4 sm:px-6 py-8 space-y-7" data-testid="promo-landing-page">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        Back to Storefront
      </Link>

      <section
        className="rounded-[22px] overflow-hidden text-white"
        style={{ background: "linear-gradient(135deg, #D11131 0%, #C8102E 52%, #9E0B22 100%)" }}
      >
        {sale.promoBannerUrl && (
          <img
            src={sale.promoBannerUrl}
            alt={sale.title}
            loading="eager"
            decoding="async"
            className="w-full max-h-[340px] object-cover"
          />
        )}
        <div className="p-6 sm:p-9 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-white px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#B30E29]">
              {sale.isLive ? "Live Drop" : sale.status}
            </span>
            {sale.perCustomerLimit && (
              <span className="inline-flex items-center rounded-full bg-black/25 px-3 py-1 text-[11px] font-semibold">
                Max {sale.perCustomerLimit} pair{sale.perCustomerLimit === 1 ? "" : "s"} per customer
              </span>
            )}
          </div>
          <h1 className="font-display text-[32px] sm:text-[42px] font-extrabold leading-tight tracking-[-0.02em]">
            {sale.title}
          </h1>
          <p className="text-[15px] text-white/95 max-w-2xl">
            {sale.subtitle ?? sale.bannerSubtitle}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <div className="inline-flex items-center gap-2">
              {countdown.slots.map((seg, i) => (
                <div key={seg.label} className="flex items-center gap-2">
                  <div className="text-center">
                    <span className="inline-flex items-center justify-center min-w-[46px] h-10 px-2 rounded-[10px] bg-white text-[#1F1612] font-mono-num text-[18px] font-extrabold">
                      {seg.value}
                    </span>
                    <span className="block text-[9px] font-bold tracking-wider text-white/90 mt-1">
                      {seg.label}
                    </span>
                  </div>
                  {i < countdown.slots.length - 1 && (
                    <span className="font-mono font-bold text-white/90 pb-4">:</span>
                  )}
                </div>
              ))}
            </div>
            <p className="text-[12.5px] font-mono-num text-white/90">
              Ends {formatDateWib(sale.endsAt, true)}
            </p>
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
        <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Flash Sale prices automatically revert to regular IDR when the campaign ends. Non-stackable with coupons.</span>
      </div>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {items.map((item) => (
          <Link
            key={item.productId}
            to={item.path}
            className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 space-y-3 hover:border-[var(--brand-primary-aa)] transition-colors"
          >
            <div className="relative h-40 rounded-[var(--radius-md)] shoe-mat flex items-center justify-center p-3">
              <img
                src={item.image ?? "/shoes-catalog/nike-air-force-1-low/01-hero.webp"}
                alt={item.name}
                width={140}
                height={140}
                loading="lazy"
                decoding="async"
                className="max-h-32 w-auto object-contain"
              />
              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#B91C2E] text-white text-[11px] font-bold font-mono-num">
                -{item.discountPercent}%
              </span>
            </div>
            <div className="space-y-1">
              <p className="text-[11.5px] text-[var(--text-muted)]">{item.brand}</p>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)] line-clamp-2">{item.name}</h2>
              <div className="flex items-baseline gap-2 pt-0.5">
                <span className="font-mono-num font-extrabold text-[15px] text-[#B91C2E]">
                  {formatIdr(item.promoPriceIdr)}
                </span>
                <span className="font-mono-num text-[12px] text-[var(--text-muted)] line-through">
                  {formatIdr(item.regularPriceIdr)}
                </span>
              </div>
              <StatusBadge tone={item.pairsLeft > 5 ? "success" : item.pairsLeft > 0 ? "warning" : "danger"}>
                {item.pairsLeft > 0 ? `${item.pairsLeft} pairs left` : "Out of stock"}
              </StatusBadge>
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
