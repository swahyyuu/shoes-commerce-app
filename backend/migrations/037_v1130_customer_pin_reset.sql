-- Alpha Universal Sneakers — v1.13.0 Wave 2 Additive Migration (FR-add-C8)
-- 037_v1130_customer_pin_reset.sql
-- Expand-and-contract safe: zero destructive ALTER/DROP, 2x idempotent, durable single-use OTP + 15-min lockout.
--
-- Rollback SQL (safe during rollback window if reverting v1.13.0-w2):
--   DROP INDEX IF EXISTS auth_customer.idx_pin_reset_tokens_user_created;
--   DROP TABLE IF EXISTS auth_customer.pin_reset_tokens;
--   DROP TABLE IF EXISTS auth_customer.pin_reset_lockouts;

CREATE TABLE IF NOT EXISTS auth_customer.pin_reset_tokens (
  id TEXT PRIMARY KEY CHECK (char_length(id) >= 16),
  user_id TEXT NOT NULL REFERENCES auth_customer.users(id) ON DELETE CASCADE,
  otp_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  invalidated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pin_reset_tokens_user_created
  ON auth_customer.pin_reset_tokens (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS auth_customer.pin_reset_lockouts (
  user_id TEXT PRIMARY KEY REFERENCES auth_customer.users(id) ON DELETE CASCADE,
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Least-privilege grants:
-- * aus_customer_db_role: SELECT, INSERT, UPDATE only (ZERO DELETE)
-- * aus_ops_db_role, aus_worker_db_role, aus_analytics_ro_role & PUBLIC: ZERO access
REVOKE ALL PRIVILEGES ON TABLE auth_customer.pin_reset_tokens, auth_customer.pin_reset_lockouts
  FROM PUBLIC, aus_customer_db_role, aus_ops_db_role, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE ON TABLE auth_customer.pin_reset_tokens, auth_customer.pin_reset_lockouts
  TO aus_customer_db_role;
