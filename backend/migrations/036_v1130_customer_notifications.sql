-- Alpha Universal Sneakers — v1.13.0 Wave 1 Additive Migration (FR-add-C12)
-- 036_v1130_customer_notifications.sql
-- Expand-and-contract safe: zero destructive ALTER/DROP, 2x idempotent, zero noisy backfill.
--
-- Rollback SQL (safe during rollback window if reverting v1.13.0-w1):
--   DROP INDEX IF EXISTS commerce.idx_customer_notifications_cust_cat_created;
--   DROP INDEX IF EXISTS commerce.idx_customer_notifications_cust_read_created;
--   DROP TABLE IF EXISTS commerce.customer_notifications;

CREATE TABLE IF NOT EXISTS commerce.customer_notifications (
  id TEXT PRIMARY KEY CHECK (char_length(id) >= 16),
  customer_id TEXT NOT NULL REFERENCES auth_customer.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (
    category IN (
      'orders_shipping',
      'returns_refunds',
      'support_chat',
      'account_security'
    )
  ),
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL CHECK (char_length(body) <= 1000),
  deep_link_path VARCHAR(300) NULL CHECK (
    deep_link_path IS NULL OR (
      deep_link_path LIKE '/%'
      AND deep_link_path NOT LIKE '//%'
      AND position('\' IN deep_link_path) = 0
    )
  ),
  entity_ref VARCHAR(120) NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Composite indexes for fast authenticated unread polling and filtered pagination
CREATE INDEX IF NOT EXISTS idx_customer_notifications_cust_read_created
  ON commerce.customer_notifications (customer_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_notifications_cust_cat_created
  ON commerce.customer_notifications (customer_id, category, created_at DESC);

-- Least-privilege grants matching 002_roles_and_audit.sql conventions:
-- * aus_customer_db_role: SELECT, INSERT, UPDATE only (ZERO DELETE)
-- * aus_ops_db_role: SELECT, INSERT only (emit customer alerts on ops transitions; ZERO UPDATE/DELETE)
-- * aus_worker_db_role: SELECT, INSERT only (emit customer alerts from background jobs; ZERO UPDATE/DELETE)
-- * aus_analytics_ro_role & PUBLIC: ZERO access
REVOKE ALL PRIVILEGES ON TABLE commerce.customer_notifications
  FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE ON TABLE commerce.customer_notifications
  TO aus_customer_db_role;

GRANT SELECT, INSERT ON TABLE commerce.customer_notifications
  TO aus_ops_db_role;

GRANT SELECT, INSERT ON TABLE commerce.customer_notifications
  TO aus_worker_db_role;
