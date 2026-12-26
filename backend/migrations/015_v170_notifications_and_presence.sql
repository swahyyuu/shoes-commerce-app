-- Alpha Universal Sneakers — v1.7.0 Wave 1 Additive Schema (015_v170_notifications_and_presence.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing commerce.notifications & staff presence.

-- 1. Role-scoped categorized ops notifications (FR-add-03)
CREATE TABLE IF NOT EXISTS ops.notifications (
  id TEXT PRIMARY KEY,
  recipient_scope TEXT NOT NULL,
  recipient_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_path TEXT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ops_notifications_scope_created
  ON ops.notifications (recipient_scope, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ops_notifications_category_unread
  ON ops.notifications (category, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ops_notifications_staff_unread
  ON ops.notifications (recipient_staff_id, created_at DESC)
  WHERE recipient_staff_id IS NOT NULL AND read_at IS NULL;

-- 2. Deterministic online staff ordering index (BUG-170-01 foundation)
CREATE INDEX IF NOT EXISTS idx_staff_accounts_last_seen_id
  ON auth_staff.staff_accounts (last_seen_at DESC, id ASC);

-- 3. Strict least-privilege grants (inaccessible to aus_analytics_ro_role & aus_customer_db_role)
REVOKE ALL PRIVILEGES ON TABLE ops.notifications
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.notifications TO aus_ops_db_role;
