-- Alpha Universal Sneakers — v1.4.0 Wave 3 Additive Schema (010_v140_support_tickets_and_evidence.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing commerce.support_tickets rows.

-- 1. Extend commerce.support_tickets (#9, #10)
ALTER TABLE commerce.support_tickets
  ADD COLUMN IF NOT EXISTS order_id TEXT REFERENCES commerce.orders(id),
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

-- Extend status check to allow 'closed' alongside existing statuses
DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'support_tickets_status_check'
    AND conrelid = 'commerce.support_tickets'::regclass;

  IF v_def IS NULL OR position('''closed''' in v_def) = 0 THEN
    ALTER TABLE commerce.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
    ALTER TABLE commerce.support_tickets
      ADD CONSTRAINT support_tickets_status_check
      CHECK (status IN ('open', 'in_progress', 'resolved', 'closed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_support_tickets_user_status
  ON commerce.support_tickets (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
  ON commerce.support_tickets (status, created_at DESC);

-- 2. Support ticket conversation messages (#9, #10)
CREATE TABLE IF NOT EXISTS commerce.support_ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES commerce.support_tickets(id),
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'staff')),
  sender_id TEXT NOT NULL,
  sender_display_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket
  ON commerce.support_ticket_messages (ticket_id, created_at ASC);

-- 3. Private WebP evidence attachments (#9, #10, 3A)
-- storage_key holds a random UUID filename under the private UPLOAD_DIR (never user filename).
CREATE TABLE IF NOT EXISTS commerce.support_ticket_attachments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES commerce.support_tickets(id),
  storage_key TEXT NOT NULL UNIQUE,
  original_name_sanitized TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type = 'image/webp'),
  size_bytes INT NOT NULL CHECK (size_bytes > 0),
  width INT NOT NULL CHECK (width > 0),
  height INT NOT NULL CHECK (height > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_attachments_ticket
  ON commerce.support_ticket_attachments (ticket_id, created_at ASC);

-- 4. Least-privilege grants matching 002_roles_and_audit.sql patterns
--    Zero grants to aus_analytics_ro_role or aus_worker_db_role.
GRANT SELECT, INSERT ON
  commerce.support_ticket_messages,
  commerce.support_ticket_attachments
TO aus_customer_db_role;

GRANT SELECT, INSERT, UPDATE ON
  commerce.support_ticket_messages,
  commerce.support_ticket_attachments
TO aus_ops_db_role;
