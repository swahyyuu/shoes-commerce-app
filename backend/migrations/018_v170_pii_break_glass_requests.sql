-- Alpha Universal Sneakers — v1.7.0 Wave 5 Additive Schema (018_v170_pii_break_glass_requests.sql)
-- Expand-and-contract safe: zero destructive drops, preserves existing ops.pii_breakglass_grants & least-privilege grants.

-- 1. Admin Manager -> Developer Break-Glass PII Vault Access Request queue (FR-add-17 / Locked Decision 3A)
CREATE TABLE IF NOT EXISTS ops.pii_access_requests (
  id TEXT PRIMARY KEY,
  requester_staff_id TEXT NOT NULL REFERENCES auth_staff.staff_accounts(id),
  reason TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 5 AND duration_minutes <= 60),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'revoked', 'expired')),
  reviewed_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id),
  review_note TEXT NULL,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pii_access_requests_status_created
  ON ops.pii_access_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pii_access_requests_requester_created
  ON ops.pii_access_requests (requester_staff_id, created_at DESC);

-- 2. Strict least-privilege grants: aus_ops_db_role only (revoked from customer & analytics_ro)
REVOKE ALL PRIVILEGES ON TABLE ops.pii_access_requests
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.pii_access_requests TO aus_ops_db_role;
