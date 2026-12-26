-- Alpha Universal Sneakers — v1.7.0 Wave 2 Additive Schema (016_v170_orders_returns_tickets_chats.sql)
-- Expand-and-contract safe: zero destructive drops, preserves all existing commerce.* rows & least-privilege grants.
-- Note: return requests table in 001_init.sql is commerce.return_exchange_requests.

-- 1. commerce.orders: customer_notes & payment_expires_at safety guards + 'exchanged' status
ALTER TABLE commerce.orders
  ADD COLUMN IF NOT EXISTS customer_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ NULL;

UPDATE commerce.orders
SET customer_notes = order_notes
WHERE customer_notes IS NULL AND order_notes IS NOT NULL;

UPDATE commerce.orders
SET payment_expires_at = created_at + INTERVAL '30 minutes'
WHERE status = 'pending_payment' AND payment_expires_at IS NULL;

DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'orders_status_check'
    AND conrelid = 'commerce.orders'::regclass;

  IF v_def IS NULL OR position('''exchanged''' in v_def) = 0 THEN
    ALTER TABLE commerce.orders DROP CONSTRAINT IF EXISTS orders_status_check;
    ALTER TABLE commerce.orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN ('pending_payment','paid','packing','shipped','delivered','cancelled','refunded','exchanged'));
  END IF;
END $$;

-- 2. Wave 3-ready additive columns on commerce.return_exchange_requests
ALTER TABLE commerce.return_exchange_requests
  ADD COLUMN IF NOT EXISTS return_code TEXT NULL,
  ADD COLUMN IF NOT EXISTS source_ticket_id TEXT NULL REFERENCES commerce.support_tickets(id),
  ADD COLUMN IF NOT EXISTS review_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS evidence_checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS resolution_status TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_return_exchange_requests_return_code
  ON commerce.return_exchange_requests (return_code)
  WHERE return_code IS NOT NULL;

-- 3. Wave 3-ready linked_return_id on commerce.support_tickets
ALTER TABLE commerce.support_tickets
  ADD COLUMN IF NOT EXISTS linked_return_id TEXT NULL REFERENCES commerce.return_exchange_requests(id);

-- 4. Wave 3-ready Focus Mode & Unanswered tracking on commerce.chat_threads
ALTER TABLE commerce.chat_threads
  ADD COLUMN IF NOT EXISTS focus_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id),
  ADD COLUMN IF NOT EXISTS unanswered_since TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_orders_status_created_asc
  ON commerce.orders (status, created_at ASC);
