-- Alpha Universal Sneakers — v1.10.0 Wave 3 Additive Expand-and-Contract Migration
-- 025_v1100_coupon_checklist_terms_and_customer_note.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, inherits existing table-level least-privilege grants.

ALTER TABLE commerce.coupons
  ADD COLUMN IF NOT EXISTS min_qty INTEGER NULL,
  ADD COLUMN IF NOT EXISTS applicable_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS first_order_only BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_uses_per_customer INTEGER NULL,
  ADD COLUMN IF NOT EXISTS customer_note TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_coupons_min_qty'
      AND conrelid = 'commerce.coupons'::regclass
  ) THEN
    ALTER TABLE commerce.coupons
      ADD CONSTRAINT chk_coupons_min_qty
      CHECK (min_qty IS NULL OR min_qty >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_coupons_max_uses_per_customer'
      AND conrelid = 'commerce.coupons'::regclass
  ) THEN
    ALTER TABLE commerce.coupons
      ADD CONSTRAINT chk_coupons_max_uses_per_customer
      CHECK (max_uses_per_customer IS NULL OR max_uses_per_customer >= 1);
  END IF;
END $$;

-- Idempotent backfill from legacy terms_json / per_user_limit where new columns are still unset
UPDATE commerce.coupons
SET first_order_only = TRUE
WHERE first_order_only = FALSE
  AND COALESCE((terms_json ->> 'firstOrderOnly')::boolean, FALSE) = TRUE;

UPDATE commerce.coupons
SET max_uses_per_customer = LEAST(
  per_user_limit,
  GREATEST(1, COALESCE(NULLIF((terms_json ->> 'perCustomerLimit')::integer, 0), per_user_limit))
)
WHERE max_uses_per_customer IS NULL
  AND per_user_limit >= 1;
