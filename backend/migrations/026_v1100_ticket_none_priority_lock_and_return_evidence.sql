-- Alpha Universal Sneakers — v1.10.0 Wave 9 Additive Expand-and-Contract Migration
-- 026_v1100_ticket_none_priority_lock_and_return_evidence.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, least-privilege preserved.

-- 1. Expand commerce.support_tickets priority CHECK constraint to allow 'none' default + permanent lock + return reopen link
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'chk_support_tickets_priority'
    AND conrelid = 'commerce.support_tickets'::regclass;

  IF v_def IS NULL
     OR position('''none''' in v_def) = 0
     OR position('''low''' in v_def) = 0
     OR position('''normal''' in v_def) = 0
     OR position('''high''' in v_def) = 0
     OR position('''urgent''' in v_def) = 0 THEN
    ALTER TABLE commerce.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_priority;
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT chk_support_tickets_priority
      CHECK (priority IN ('none', 'low', 'normal', 'high', 'urgent'));
  END IF;
END $$;

ALTER TABLE commerce.support_tickets
  ALTER COLUMN priority SET DEFAULT 'none';

ALTER TABLE commerce.support_tickets
  ADD COLUMN IF NOT EXISTS priority_locked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reopened_from_return_id TEXT NULL REFERENCES commerce.return_exchange_requests(id) ON DELETE SET NULL;

-- 2. Extend commerce.return_exchange_requests for double-confirmed evidence verification & claimed ticket attachments
-- Note: source_ticket_id and evidence_checklist_json already exist from 016_v170_orders_returns_tickets_chats.sql
CREATE INDEX IF NOT EXISTS idx_return_exchange_requests_source_ticket
  ON commerce.return_exchange_requests (source_ticket_id)
  WHERE source_ticket_id IS NOT NULL;

ALTER TABLE commerce.return_exchange_requests
  ADD COLUMN IF NOT EXISTS review_started_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS review_started_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS evidence_verdict TEXT NULL,
  ADD COLUMN IF NOT EXISTS evidence_verdict_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS evidence_verified_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS claimed_evidence_attachment_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_return_exchange_requests_evidence_verdict'
      AND conrelid = 'commerce.return_exchange_requests'::regclass
  ) THEN
    ALTER TABLE commerce.return_exchange_requests
      ADD CONSTRAINT chk_return_exchange_requests_evidence_verdict
      CHECK (evidence_verdict IS NULL OR evidence_verdict IN ('valid', 'invalid'));
  END IF;
END $$;
