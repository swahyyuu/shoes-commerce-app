-- Alpha Universal Sneakers — v1.8.0 Wave 5 Additive Expand-and-Contract Migration
-- Staff username guarantee + email OTP verification codes + Coupon structured T&C
-- + PII access request scope persistence. Zero destructive drops; 2x idempotent.

-- 1. Ensure auth_staff.staff_accounts.username exists, is backfilled & uniquely indexed
ALTER TABLE auth_staff.staff_accounts
  ADD COLUMN IF NOT EXISTS username TEXT;

UPDATE auth_staff.staff_accounts
SET username = LOWER(
  COALESCE(
    NULLIF(REGEXP_REPLACE(SPLIT_PART(email, '@', 1), '[^a-zA-Z0-9]+', '', 'g'), ''),
    'staff'
  ) || SUBSTR(MD5(id), 1, 6)
)
WHERE username IS NULL OR BTRIM(username) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_accounts_username_unique
  ON auth_staff.staff_accounts (LOWER(username))
  WHERE username IS NOT NULL;

-- 2. Email OTP verification codes for staff onboarding & self-service password change
CREATE TABLE IF NOT EXISTS ops.staff_verification_codes (
  id TEXT PRIMARY KEY,
  staff_id TEXT NULL,
  email_hmac TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('staff_create', 'password_change')),
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_verification_codes_lookup
  ON ops.staff_verification_codes (email_hmac, purpose, created_at DESC);

-- Strict least-privilege: aus_ops_db_role only
REVOKE ALL PRIVILEGES ON TABLE ops.staff_verification_codes
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.staff_verification_codes TO aus_ops_db_role;

-- 3. Structured Coupon Terms & Conditions columns on commerce.coupons
ALTER TABLE commerce.coupons
  ADD COLUMN IF NOT EXISTS min_buy_idr BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS applicable_product_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS terms_json JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE commerce.coupons
SET min_buy_idr = min_order_idr
WHERE min_buy_idr = 0 AND min_order_idr > 0;

-- 4. Persist scope & target_customer_id on ops.pii_access_requests (/ponytail-review #2)
ALTER TABLE ops.pii_access_requests
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'single_customer',
  ADD COLUMN IF NOT EXISTS target_customer_id TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_pii_access_requests_scope'
  ) THEN
    ALTER TABLE ops.pii_access_requests
      ADD CONSTRAINT chk_pii_access_requests_scope
      CHECK (scope IN ('single_customer', 'full_directory'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pii_access_requests_target_customer
  ON ops.pii_access_requests (target_customer_id)
  WHERE target_customer_id IS NOT NULL;

REVOKE ALL PRIVILEGES ON TABLE ops.pii_access_requests
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.pii_access_requests TO aus_ops_db_role;
