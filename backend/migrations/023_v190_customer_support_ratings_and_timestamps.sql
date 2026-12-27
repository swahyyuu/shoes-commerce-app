-- Alpha Universal Sneakers — v1.9.0 Wave 1 Additive Expand-and-Contract Migration
-- Adds customer support ticket 5-star rating, step lifecycle timestamps, and optional
-- reply message link on ticket attachments. Zero destructive drops; 2x idempotent.

-- 1. Additive nullable rating & lifecycle timestamp columns on commerce.support_tickets
ALTER TABLE commerce.support_tickets
  ADD COLUMN IF NOT EXISTS rating_score SMALLINT,
  ADD COLUMN IF NOT EXISTS rated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS in_progress_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS assignee_display_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_support_tickets_rating_score'
      AND conrelid = 'commerce.support_tickets'::regclass
  ) THEN
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT chk_support_tickets_rating_score
      CHECK (rating_score IS NULL OR rating_score BETWEEN 1 AND 5);
  END IF;
END $$;

-- 2. Optional message_id link so reply evidence photos stay scoped to their message while counting toward the 3-photo ticket cap
ALTER TABLE commerce.support_ticket_attachments
  ADD COLUMN IF NOT EXISTS message_id TEXT NULL REFERENCES commerce.support_ticket_messages(id);

CREATE INDEX IF NOT EXISTS idx_support_ticket_attachments_message
  ON commerce.support_ticket_attachments (message_id)
  WHERE message_id IS NOT NULL;

-- 3. Safe idempotent backfill for existing rows where timestamps are NULL
UPDATE commerce.support_tickets
SET in_progress_at = COALESCE(updated_at, created_at)
WHERE status IN ('in_progress', 'resolved', 'closed')
  AND in_progress_at IS NULL;

UPDATE commerce.support_tickets
SET resolved_at = COALESCE(updated_at, created_at)
WHERE status IN ('resolved', 'closed')
  AND resolved_at IS NULL;

UPDATE commerce.support_tickets
SET closed_at = COALESCE(resolved_at, updated_at, created_at)
WHERE status = 'closed'
  AND closed_at IS NULL;

UPDATE commerce.support_tickets st
SET assignee_display_name = sa.full_name
FROM auth_staff.staff_accounts sa
WHERE st.assignee_staff_id = sa.id
  AND st.assignee_display_name IS NULL;

-- 4. Verify least-privilege DB role boundaries
--    - aus_customer_db_role: read/create/update own tickets (enforced at API layer), read/insert messages & attachments
--    - aus_ops_db_role: full triage (no DELETE/TRUNCATE)
--    - aus_analytics_ro_role: read-only non-PII lifecycle/rating columns only
GRANT SELECT, INSERT, UPDATE ON commerce.support_tickets TO aus_customer_db_role;
GRANT SELECT, INSERT ON commerce.support_ticket_messages, commerce.support_ticket_attachments TO aus_customer_db_role;
GRANT SELECT, INSERT, UPDATE ON commerce.support_tickets, commerce.support_ticket_messages, commerce.support_ticket_attachments TO aus_ops_db_role;
GRANT SELECT (
  id,
  ticket_code,
  category,
  priority,
  status,
  rating_score,
  rated_at,
  in_progress_at,
  resolved_at,
  closed_at,
  created_at,
  updated_at
) ON commerce.support_tickets TO aus_analytics_ro_role;
REVOKE DELETE, TRUNCATE ON commerce.support_tickets, commerce.support_ticket_messages, commerce.support_ticket_attachments
  FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;
