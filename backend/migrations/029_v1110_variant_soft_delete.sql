-- Alpha Universal Sneakers — v1.11.0 Wave 5 Additive Expand-and-Contract Migration
-- 029_v1110_variant_soft_delete.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, existing role grants preserved.

ALTER TABLE commerce.product_variants
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_product_variants_product_active
  ON commerce.product_variants (product_id, is_active, created_at ASC, colorway ASC, size_eu ASC);
