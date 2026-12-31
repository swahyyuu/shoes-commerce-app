-- Alpha Universal Sneakers — v1.12.0 Wave 7 Additive Migration
-- 033_v1120_chat_auto_reply_templates.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, strict least-privilege grants.
-- Adds commerce.chat_auto_reply_templates (global default + optional per-product overrides)
-- and distinct Auto-Reply system sender markers on commerce.chat_messages.

CREATE TABLE IF NOT EXISTS commerce.chat_auto_reply_templates (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'product')),
  product_id TEXT NULL REFERENCES commerce.products(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  body_template TEXT NOT NULL CHECK (char_length(body_template) <= 500),
  updated_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chat_auto_reply_scope_product_check CHECK (
    (scope = 'global' AND product_id IS NULL)
    OR (scope = 'product' AND product_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_auto_reply_global
  ON commerce.chat_auto_reply_templates (scope)
  WHERE scope = 'global';

CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_auto_reply_product
  ON commerce.chat_auto_reply_templates (product_id)
  WHERE scope = 'product';

ALTER TABLE commerce.chat_messages
  ADD COLUMN IF NOT EXISTS is_auto_reply BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL;

-- Backfill staff_id safely for pre-existing human staff messages whose sender_id matches an account.
UPDATE commerce.chat_messages cm
SET staff_id = sa.id
FROM auth_staff.staff_accounts sa
WHERE cm.sender_type = 'staff'
  AND cm.is_auto_reply = FALSE
  AND cm.staff_id IS NULL
  AND cm.sender_id = sa.id;

DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conname = 'chat_messages_sender_type_check'
    AND conrelid = 'commerce.chat_messages'::regclass;

  IF v_def IS NULL OR position('''auto_reply''' in v_def) = 0 THEN
    ALTER TABLE commerce.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_sender_type_check;
    ALTER TABLE commerce.chat_messages
      ADD CONSTRAINT chat_messages_sender_type_check
      CHECK (sender_type IN ('customer', 'staff', 'auto_reply'));
  END IF;
END $$;

-- Least-privilege grants:
-- aus_ops_db_role manages global/product templates (SELECT/INSERT/UPDATE/DELETE).
-- aus_customer_db_role gets SELECT only (read enabled template when posting auto-reply message).
-- analytics_ro, worker, and PUBLIC have zero access to template management.
REVOKE ALL PRIVILEGES ON commerce.chat_auto_reply_templates
  FROM PUBLIC, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON commerce.chat_auto_reply_templates TO aus_ops_db_role;
GRANT SELECT ON commerce.chat_auto_reply_templates TO aus_customer_db_role;
