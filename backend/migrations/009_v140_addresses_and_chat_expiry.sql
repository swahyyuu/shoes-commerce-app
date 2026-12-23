-- Alpha Universal Sneakers — v1.4.0 Wave 2 Additive Schema (009_v140_addresses_and_chat_expiry.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing encrypted PII columns.

-- 1. Customer Addresses (#18, #19)
-- Note: recipient_name_enc, recipient_phone_enc, latitude_enc, longitude_enc, street_address_enc
-- and is_default already exist in 001_init.sql. We do NOT duplicate plaintext PII columns.
ALTER TABLE commerce.customer_addresses
  ADD COLUMN IF NOT EXISTS courier_notes TEXT;

-- Normalize any duplicate default rows (keep earliest created_at per user) before creating unique index
WITH ranked_defaults AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at ASC, id ASC) AS rn
  FROM commerce.customer_addresses
  WHERE is_default = TRUE
)
UPDATE commerce.customer_addresses ca
SET is_default = FALSE, updated_at = NOW()
FROM ranked_defaults rd
WHERE ca.id = rd.id AND rd.rn > 1;

-- Backfill earliest address as default only for users who have addresses and none marked default
WITH users_without_default AS (
  SELECT user_id
  FROM commerce.customer_addresses
  GROUP BY user_id
  HAVING COUNT(*) FILTER (WHERE is_default = TRUE) = 0
),
earliest_addr AS (
  SELECT DISTINCT ON (ca.user_id) ca.id
  FROM commerce.customer_addresses ca
  JOIN users_without_default uwd ON uwd.user_id = ca.user_id
  ORDER BY ca.user_id, ca.created_at ASC, ca.id ASC
)
UPDATE commerce.customer_addresses ca
SET is_default = TRUE, updated_at = NOW()
FROM earliest_addr ea
WHERE ca.id = ea.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_addresses_one_default
  ON commerce.customer_addresses (user_id)
  WHERE is_default = TRUE;

-- 2. Product Live Chat Threads (#7) — 30-day permanent inactivity close
ALTER TABLE commerce.chat_threads
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closed_reason TEXT,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

UPDATE commerce.chat_threads ct
SET last_activity_at = COALESCE(
  (SELECT MAX(cm.created_at) FROM commerce.chat_messages cm WHERE cm.thread_id = ct.id),
  ct.last_message_at,
  ct.created_at,
  NOW()
)
WHERE ct.last_activity_at IS NULL;

ALTER TABLE commerce.chat_threads
  ALTER COLUMN last_activity_at SET DEFAULT NOW(),
  ALTER COLUMN last_activity_at SET NOT NULL;

DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'chat_threads_status_check'
    AND conrelid = 'commerce.chat_threads'::regclass;

  IF v_def IS NULL OR position('''closed''' in v_def) = 0 THEN
    ALTER TABLE commerce.chat_threads DROP CONSTRAINT IF EXISTS chat_threads_status_check;
    ALTER TABLE commerce.chat_threads
      ADD CONSTRAINT chat_threads_status_check
      CHECK (status IN ('open', 'waiting_customer', 'resolved', 'closed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_chat_threads_user_activity
  ON commerce.chat_threads (user_id, last_activity_at DESC);
