-- Alpha Universal Sneakers — v1.8.0 Wave 2 Additive Expand-and-Contract Migration
-- Renames return workflow 'on_going' -> 'reviewing' and completes Size Exchanges at 'delivered' (removing 'exchanged').
-- Preserves request_type ('refund' vs 'size_exchange') and source_ticket_id so ticket source badges stay intact.
-- Idempotent: safe to run repeatedly with zero destructive drops.

-- 1. Expand commerce.return_exchange_requests.status CHECK constraint to allow 'reviewing' & 'delivered'
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'return_exchange_requests_status_check'
    AND conrelid = 'commerce.return_exchange_requests'::regclass;

  IF v_def IS NULL OR position('''reviewing''' in v_def) = 0 OR position('''delivered''' in v_def) = 0 THEN
    ALTER TABLE commerce.return_exchange_requests
      DROP CONSTRAINT IF EXISTS return_exchange_requests_status_check;
    ALTER TABLE commerce.return_exchange_requests
      ADD CONSTRAINT return_exchange_requests_status_check
      CHECK (status IN (
        'requested', 'approved', 'rejected', 'return_shipped', 'return_received',
        'replacement_shipped', 'completed', 'refunded',
        'pending_review', 'on_going', 'reviewing', 'done_review', 'packing', 'shipping', 'delivered', 'exchanged'
      ));
  END IF;
END $$;

-- 2. Non-destructive backfill: 'on_going' -> 'reviewing', 'exchanged' -> 'delivered'
UPDATE commerce.return_exchange_requests
SET status = 'reviewing',
    updated_at = NOW()
WHERE status = 'on_going';

UPDATE commerce.return_exchange_requests
SET status = 'delivered',
    resolution_status = CASE WHEN resolution_status = 'exchanged' THEN 'delivered' ELSE resolution_status END,
    updated_at = NOW()
WHERE status = 'exchanged';

-- 3. Backfill commerce.orders where legacy 'exchanged' -> 'delivered'
UPDATE commerce.orders
SET status = 'delivered',
    updated_at = NOW()
WHERE status = 'exchanged';

-- 4. Keep orders_status_check temporarily compatible for safe expand-and-contract rollback while allowing canonical statuses
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'orders_status_check'
    AND conrelid = 'commerce.orders'::regclass;

  IF v_def IS NULL OR position('''delivered''' in v_def) = 0 THEN
    ALTER TABLE commerce.orders DROP CONSTRAINT IF EXISTS orders_status_check;
    ALTER TABLE commerce.orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN ('pending_payment','paid','packing','shipped','delivered','cancelled','refunded','exchanged'));
  END IF;
END $$;

-- 5. Supporting index for ticket/return linkage filtering on Product Orders
CREATE INDEX IF NOT EXISTS idx_return_exchange_requests_order_type_status
  ON commerce.return_exchange_requests (order_id, request_type, status);
