-- Alpha Universal Sneakers — v1.2.0 Wave 4 Additive Schema (006_v120_cart_notes_and_cancel_restore.sql)
-- Expand-and-contract safe: nullable additive columns only, zero destructive drops.

-- 1. Persisted customer-level cart notes carried cleanly into Checkout & Orders (#38)
ALTER TABLE auth_customer.users
  ADD COLUMN IF NOT EXISTS cart_notes TEXT;

ALTER TABLE commerce.orders
  ADD COLUMN IF NOT EXISTS order_notes TEXT;

-- 2. Single-time idempotent cart restoration guard on unpaid order cancellation (#40, CONC-120-05)
ALTER TABLE commerce.orders
  ADD COLUMN IF NOT EXISTS restored_to_cart_at TIMESTAMPTZ;
