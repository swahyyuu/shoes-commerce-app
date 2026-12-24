-- Alpha Universal Sneakers — v1.6.0 Wave 2 Additive Schema (012_v160_coupons_flash_couriers.sql)
-- Expand-and-contract safe: zero destructive drops, preserves all existing storefront coupons, flash sales & couriers.

-- 1. Discount Coupons: Draft support (FR-add-05; drafts never accepted at customer checkout)
ALTER TABLE commerce.coupons
  ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_coupons_storefront_active
  ON commerce.coupons (starts_at, expires_at)
  WHERE is_active = TRUE AND is_draft = FALSE;

-- 2. Flash Sales: campaign type, pause timestamp & WebP banner URL (FR-add-06)
ALTER TABLE commerce.flash_sales
  ADD COLUMN IF NOT EXISTS campaign_type TEXT NOT NULL DEFAULT 'flash_sale',
  ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS banner_url TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_flash_sales_campaign_type'
  ) THEN
    ALTER TABLE commerce.flash_sales
      ADD CONSTRAINT chk_flash_sales_campaign_type
      CHECK (campaign_type IN ('flash_sale', 'promo_banner', 'seasonal_drop'));
  END IF;
END $$;

-- 3. Shipping Couriers: coverage, tracking mode, priority & fulfillment notes (FR-add-07)
ALTER TABLE commerce.couriers
  ADD COLUMN IF NOT EXISTS coverage_region TEXT NOT NULL DEFAULT 'nationwide',
  ADD COLUMN IF NOT EXISTS tracking_mode TEXT NOT NULL DEFAULT 'auto_awb',
  ADD COLUMN IF NOT EXISTS priority INT NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS notes TEXT NULL;

-- Backfill clean operational metadata on seeded Indonesian couriers only when unset
UPDATE commerce.couriers SET priority = 1, notes = COALESCE(notes, 'Default priority') WHERE courier_code = 'ANTERAJA';
UPDATE commerce.couriers SET priority = 2, notes = COALESCE(notes, '24/7 drop-off') WHERE courier_code = 'JNT';
UPDATE commerce.couriers SET priority = 3, notes = COALESCE(notes, 'Pick-up scheduled') WHERE courier_code = 'JNE';
UPDATE commerce.couriers SET priority = 4, notes = COALESCE(notes, 'High volume discount') WHERE courier_code = 'SICEPAT';

-- 4. Platform settings defaults for Wave 2 modals (coupon_settings, promo_rules, shipping_rules)
INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
VALUES
  (
    'coupon_settings',
    '{"allowStacking":false,"defaultPerUserLimit":1,"expiringSoonDays":30,"defaultMinOrderIdr":0}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'promo_rules',
    '{"maxDiscountPercent":50,"maxConcurrentActive":3,"requireBannerPreview":false,"allowCouponOverlap":true}'::jsonb,
    NULL,
    NOW()
  ),
  (
    'shipping_rules',
    '{"defaultRegion":"nationwide","autoAwbEnabled":true,"freeShippingThresholdIdr":1500000,"insuranceRequiredAboveIdr":2000000}'::jsonb,
    NULL,
    NOW()
  )
ON CONFLICT (key) DO NOTHING;
