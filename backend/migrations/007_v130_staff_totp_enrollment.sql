-- Alpha Universal Sneakers — v1.3.0 Wave 1 Additive Schema (007_v130_staff_totp_enrollment.sql)
-- Expand-and-contract safe: additive nullable columns only, zero destructive drops.

-- 1. Optional staff username for email-or-username sign-in (#2)
ALTER TABLE auth_staff.staff_accounts
  ADD COLUMN IF NOT EXISTS username TEXT;

UPDATE auth_staff.staff_accounts
SET username = LOWER(SPLIT_PART(email, '@', 1))
WHERE username IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_staff_accounts_username
  ON auth_staff.staff_accounts (LOWER(username))
  WHERE username IS NOT NULL;

-- 2. Pending TOTP secret staging (never activates totp_enabled until 6-digit code verifies)
ALTER TABLE auth_staff.staff_accounts
  ADD COLUMN IF NOT EXISTS totp_pending_secret_enc TEXT;

-- 3. Enrollment audit timestamp for linked staff accounts
ALTER TABLE auth_staff.staff_accounts
  ADD COLUMN IF NOT EXISTS totp_enrolled_at TIMESTAMPTZ;

UPDATE auth_staff.staff_accounts
SET totp_enrolled_at = COALESCE(totp_enrolled_at, updated_at)
WHERE totp_enabled = TRUE AND totp_enrolled_at IS NULL;
