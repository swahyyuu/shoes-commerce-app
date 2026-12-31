-- Alpha Universal Sneakers — v1.12.0 Wave 3 Additive Expand-and-Contract Migration
-- 030_v1120_product_uniqueness_and_variant_sku.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, existing role grants preserved.
-- Non-partial unique indexes ensure archived/draft/deleted products keep Product Name and SKU Base Code reserved (5A).

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_name_lower_unique
  ON commerce.products (LOWER(TRIM(name)));

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_base_upper_unique
  ON commerce.products (UPPER(TRIM(sku_base_code)));

ALTER TABLE commerce.product_variants
  ADD COLUMN IF NOT EXISTS sku TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_variants_sku_upper_unique
  ON commerce.product_variants (UPPER(TRIM(sku)))
  WHERE sku IS NOT NULL AND TRIM(sku) <> '';
