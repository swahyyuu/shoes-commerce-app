-- Alpha Universal Sneakers — v1.8.0 Wave 4 Additive Expand-and-Contract Migration
-- Flash Sales V2 (subtitle, homepage toggle, pricing mode, per-customer limit, promo banner,
-- draft flag, per-shoe items table) + Catalog Attributes / Taxonomy table + nullable product low_stock_threshold.
-- Zero destructive drops; 2x idempotent.

-- 1. Additive Flash Sale columns on commerce.flash_sales
ALTER TABLE commerce.flash_sales
  ADD COLUMN IF NOT EXISTS subtitle TEXT NULL,
  ADD COLUMN IF NOT EXISTS show_on_homepage BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS pricing_mode TEXT NOT NULL DEFAULT 'uniform_percent',
  ADD COLUMN IF NOT EXISTS per_customer_limit INTEGER NULL,
  ADD COLUMN IF NOT EXISTS promo_banner_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_flash_sales_pricing_mode'
  ) THEN
    ALTER TABLE commerce.flash_sales
      ADD CONSTRAINT chk_flash_sales_pricing_mode
      CHECK (pricing_mode IN ('uniform_percent', 'per_shoe_price'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_flash_sales_per_customer_limit'
  ) THEN
    ALTER TABLE commerce.flash_sales
      ADD CONSTRAINT chk_flash_sales_per_customer_limit
      CHECK (per_customer_limit IS NULL OR per_customer_limit >= 1);
  END IF;
END $$;

-- Backfill subtitle from banner_subtitle if empty
UPDATE commerce.flash_sales
SET subtitle = banner_subtitle
WHERE subtitle IS NULL AND banner_subtitle IS NOT NULL;

-- 2. Per-shoe Flash Sale pricing items table
CREATE TABLE IF NOT EXISTS commerce.flash_sale_items (
  id TEXT PRIMARY KEY,
  flash_sale_id TEXT NOT NULL REFERENCES commerce.flash_sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES commerce.products(id),
  promo_price_idr BIGINT NULL CHECK (promo_price_idr IS NULL OR promo_price_idr > 0),
  discount_percent INT NULL CHECK (discount_percent IS NULL OR (discount_percent >= 1 AND discount_percent <= 80)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (flash_sale_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_flash_sale_items_flash_sale
  ON commerce.flash_sale_items (flash_sale_id);
CREATE INDEX IF NOT EXISTS idx_flash_sale_items_product
  ON commerce.flash_sale_items (product_id);

-- Backfill flash_sale_items from legacy target_product_ids_json where missing
INSERT INTO commerce.flash_sale_items (id, flash_sale_id, product_id, promo_price_idr, discount_percent)
SELECT
  'fsi_' || substr(md5(f.id || ':' || p.id), 1, 18),
  f.id,
  p.id,
  CASE
    WHEN (SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id) IS NOT NULL
      THEN GREATEST(1, ROUND(((SELECT MIN(v.price_idr) FROM commerce.product_variants v WHERE v.product_id = p.id) * (100 - f.discount_percent)) / 100.0))::bigint
    ELSE NULL
  END,
  f.discount_percent
FROM commerce.flash_sales f
CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(f.target_product_ids_json, '[]'::jsonb)) AS t(pid)
JOIN commerce.products p ON p.id = t.pid
ON CONFLICT (flash_sale_id, product_id) DO NOTHING;

-- 3. Catalog Attributes / Taxonomy table (split-screen manager for Admin Manager & Developer)
CREATE TABLE IF NOT EXISTS commerce.catalog_attributes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('brand', 'brand_origin', 'fit', 'category', 'low_stock_threshold')),
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  numeric_value INTEGER NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, code)
);

CREATE INDEX IF NOT EXISTS idx_catalog_attributes_kind_active
  ON commerce.catalog_attributes (kind, is_active);

-- Idempotent seed: standard origins, fits, categories, low-stock threshold presets
INSERT INTO commerce.catalog_attributes (id, kind, code, label, numeric_value)
VALUES
  ('cat_org_local', 'brand_origin', 'local', 'Local Indonesian', NULL),
  ('cat_org_imported', 'brand_origin', 'imported', 'Imported Global', NULL),
  ('cat_fit_men', 'fit', 'men', 'Men', NULL),
  ('cat_fit_women', 'fit', 'women', 'Women', NULL),
  ('cat_fit_unisex', 'fit', 'unisex', 'Unisex', NULL),
  ('cat_fit_kids', 'fit', 'kids', 'Kids', NULL),
  ('cat_ctg_running', 'category', 'running', 'Running', NULL),
  ('cat_ctg_walking_comfort', 'category', 'walking_comfort', 'Walking & Comfort', NULL),
  ('cat_ctg_casual_lifestyle', 'category', 'casual_lifestyle', 'Casual & Lifestyle', NULL),
  ('cat_ctg_court_tennis', 'category', 'court_tennis', 'Court & Tennis', NULL),
  ('cat_ctg_basketball', 'category', 'basketball', 'Basketball', NULL),
  ('cat_ctg_skate_street', 'category', 'skate_street', 'Skate & Street', NULL),
  ('cat_ctg_hiking_trail', 'category', 'hiking_trail', 'Hiking & Trail', NULL),
  ('cat_ctg_training_gym', 'category', 'training_gym', 'Training & Gym', NULL),
  ('cat_lst_3', 'low_stock_threshold', '3', '3 pairs', 3),
  ('cat_lst_5', 'low_stock_threshold', '5', '5 pairs (Default)', 5),
  ('cat_lst_10', 'low_stock_threshold', '10', '10 pairs', 10),
  ('cat_lst_15', 'low_stock_threshold', '15', '15 pairs', 15)
ON CONFLICT (kind, code) DO NOTHING;

-- Seed distinct brands from existing commerce.products
INSERT INTO commerce.catalog_attributes (id, kind, code, label, numeric_value)
SELECT DISTINCT
  'cat_brd_' || substr(md5(LOWER(TRIM(brand))), 1, 12),
  'brand',
  LOWER(REGEXP_REPLACE(TRIM(brand), '[^a-zA-Z0-9]+', '-', 'g')),
  TRIM(brand),
  NULL::INTEGER
FROM commerce.products
WHERE TRIM(brand) <> ''
ON CONFLICT (kind, code) DO NOTHING;

-- 4. Nullable product-level low_stock_threshold on commerce.products
ALTER TABLE commerce.products
  ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NULL;

-- 5. Least-privilege DB role grants (explicit for new tables; re-applied idempotently)
GRANT SELECT, INSERT, UPDATE, DELETE ON commerce.flash_sale_items TO aus_ops_db_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON commerce.catalog_attributes TO aus_ops_db_role;

GRANT SELECT ON commerce.flash_sale_items TO aus_customer_db_role;
GRANT SELECT ON commerce.catalog_attributes TO aus_customer_db_role;

GRANT SELECT ON commerce.flash_sales TO aus_analytics_ro_role;
GRANT SELECT ON commerce.flash_sale_items TO aus_analytics_ro_role;
GRANT SELECT ON commerce.catalog_attributes TO aus_analytics_ro_role;

GRANT SELECT ON commerce.flash_sale_items TO aus_worker_db_role;
