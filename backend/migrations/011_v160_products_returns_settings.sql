-- Alpha Universal Sneakers — v1.6.0 Wave 1 Additive Schema (011_v160_products_returns_settings.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing commerce.products & ops.* rows.

-- 1. Products draft & soft-delete timestamps (FR-add-03)
ALTER TABLE commerce.products
  ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_products_storefront_visible
  ON commerce.products (brand_origin, gender, brand)
  WHERE archived_at IS NULL AND deleted_at IS NULL AND is_draft = FALSE;

-- 2. Ops platform settings key/value store (FR-add-04 return_policy; reused in Waves 2-4)
CREATE TABLE IF NOT EXISTS ops.platform_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by TEXT NULL REFERENCES auth_staff.staff_accounts(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO ops.platform_settings (key, value_json, updated_by, updated_at)
VALUES (
  'return_policy',
  '{"windowDays":7,"eligibleConditions":["unworn","original_box","tags_attached"],"allowSizeExchange":true,"allowRefund":true,"restockingFeeIdr":0}'::jsonb,
  NULL,
  NOW()
)
ON CONFLICT (key) DO NOTHING;

-- 3. Least-privilege grants (matches 002_roles_and_audit.sql posture)
GRANT SELECT, INSERT, UPDATE ON ops.platform_settings TO aus_ops_db_role;
GRANT SELECT ON ops.platform_settings TO aus_customer_db_role;
