-- Alpha Universal Sneakers — v1.7.0 Wave 3 Additive Schema (017_v170_w3_returns_tickets_notes.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing rows & least-privilege grants.

-- 1. Extend commerce.return_exchange_requests.status CHECK constraint
--    Adds ticket-driven v1.7.0 lifecycle statuses while retaining legacy values for compatibility.
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'return_exchange_requests_status_check'
    AND conrelid = 'commerce.return_exchange_requests'::regclass;

  IF v_def IS NULL OR position('''exchanged''' in v_def) = 0 OR position('''on_going''' in v_def) = 0 THEN
    ALTER TABLE commerce.return_exchange_requests
      DROP CONSTRAINT IF EXISTS return_exchange_requests_status_check;
    ALTER TABLE commerce.return_exchange_requests
      ADD CONSTRAINT return_exchange_requests_status_check
      CHECK (status IN (
        'requested', 'approved', 'rejected', 'return_shipped', 'return_received',
        'replacement_shipped', 'completed', 'refunded',
        'pending_review', 'on_going', 'done_review', 'packing', 'shipping', 'exchanged'
      ));
  END IF;
END $$;

-- Backfill return_code from request_code where missing so every return has a canonical return_code
UPDATE commerce.return_exchange_requests
SET return_code = request_code
WHERE return_code IS NULL AND request_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_return_exchange_requests_source_ticket
  ON commerce.return_exchange_requests (source_ticket_id)
  WHERE source_ticket_id IS NOT NULL;

-- 2. Staff-only internal notes flag on commerce.support_ticket_messages
ALTER TABLE commerce.support_ticket_messages
  ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Focus Mode lookup index on commerce.chat_threads
CREATE INDEX IF NOT EXISTS idx_chat_threads_focus_staff
  ON commerce.chat_threads (focus_staff_id)
  WHERE focus_staff_id IS NOT NULL;
