-- Alpha Universal Sneakers — v1.3.0 Wave 3 Additive Schema (008_v130_item_notes_msrp_payment.sql)
-- Expand-and-contract safe: additive nullable columns only; legacy cart_notes / order_notes untouched.

-- 1. Ensure per-product item_note exists on cart_items and order_items (#8)
ALTER TABLE commerce.cart_items
  ADD COLUMN IF NOT EXISTS item_note TEXT NOT NULL DEFAULT '';

ALTER TABLE commerce.order_items
  ADD COLUMN IF NOT EXISTS item_note TEXT NOT NULL DEFAULT '';

-- 2. Nullable MSRP compare_at_price_idr on products (#21) with positive check constraint
ALTER TABLE commerce.products
  ADD COLUMN IF NOT EXISTS compare_at_price_idr INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_compare_at_price_idr_check'
      AND conrelid = 'commerce.products'::regclass
  ) THEN
    ALTER TABLE commerce.products
      ADD CONSTRAINT products_compare_at_price_idr_check
      CHECK (compare_at_price_idr IS NULL OR compare_at_price_idr > 0);
  END IF;
END $$;

-- Idempotent MSRP backfill for discounted/flash-sale & selected catalog products (mirrors shared/fixtures/catalog.ts)
UPDATE commerce.products SET compare_at_price_idr = 1649000 WHERE id = 'prd_nke_Af1LwWh7K3m9PqR2' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 1699000 WHERE id = 'prd_adi_SpsWhBk4L8n2VxT6' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 2599000 WHERE id = 'prd_asc_KynSlBl2R6t8JnM5' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 999000  WHERE id = 'prd_vns_OskBkWh5M9q3XnR6' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 3299000 WHERE id = 'prd_jrd_Aj1HiCh3R9w5TzL2' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 3199000 WHERE id = 'prd_nbl_990Gy9P4x7KmQ1W8' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 3450000 WHERE id = 'prd_slm_Xt6Bk6N2q8KxP4T9' AND compare_at_price_idr IS NULL;
UPDATE commerce.products SET compare_at_price_idr = 2799000 WHERE id = 'prd_hok_ClfOr5P8t3JnK1W2' AND compare_at_price_idr IS NULL;

-- 3. Canonical payment_method column on orders (#22) + extend payment_channel allowlist to include 'card'
ALTER TABLE commerce.orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_payment_method_check'
      AND conrelid = 'commerce.orders'::regclass
  ) THEN
    ALTER TABLE commerce.orders
      ADD CONSTRAINT orders_payment_method_check
      CHECK (payment_method IS NULL OR payment_method IN ('bank_transfer','qris','ewallet','card'));
  END IF;
END $$;

DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'orders_payment_channel_check'
    AND conrelid = 'commerce.orders'::regclass;

  IF v_def IS NULL OR position('''card''' in v_def) = 0 THEN
    ALTER TABLE commerce.orders DROP CONSTRAINT IF EXISTS orders_payment_channel_check;
    ALTER TABLE commerce.orders
      ADD CONSTRAINT orders_payment_channel_check
      CHECK (payment_channel IN ('gopay','ovo','dana','va_bca','va_bni','va_bri','va_mandiri','va_permata','qris','alfamart','indomaret','card'));
  END IF;
END $$;

-- Idempotently backfill canonical payment_method for existing orders where NULL
UPDATE commerce.orders
SET payment_method = CASE
  WHEN payment_channel IN ('va_bca','va_bni','va_bri','va_mandiri','va_permata') THEN 'bank_transfer'
  WHEN payment_channel = 'qris' THEN 'qris'
  WHEN payment_channel IN ('gopay','ovo','dana') THEN 'ewallet'
  WHEN payment_channel = 'card' THEN 'card'
  ELSE NULL
END
WHERE payment_method IS NULL;
