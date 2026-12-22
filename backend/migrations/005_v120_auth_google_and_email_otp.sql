-- Alpha Universal Sneakers — v1.2.0 Wave 3 Additive Schema (005_v120_auth_google_and_email_otp.sql)
-- Expand-and-contract safe: zero destructive column drops.

-- 1. Google OAuth subject binding (nullable UNIQUE permits multiple non-Google accounts)
ALTER TABLE auth_customer.users
  ADD COLUMN IF NOT EXISTS google_sub TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_auth_customer_users_google_sub'
      AND conrelid = 'auth_customer.users'::regclass
  ) THEN
    ALTER TABLE auth_customer.users
      ADD CONSTRAINT uq_auth_customer_users_google_sub UNIQUE (google_sub);
  END IF;
END
$$;

-- 2. Email+Password Argon2id hash (nullable for legacy/Google-only accounts until password set)
ALTER TABLE auth_customer.users
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- 3. One-time 6-digit PIN setup flag (existing seeded customers with PINs stay FALSE)
ALTER TABLE auth_customer.users
  ADD COLUMN IF NOT EXISTS pin_setup_required BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Ensure terms_accepted_at column exists (already NOT NULL in 001_init.sql; safe no-op)
ALTER TABLE auth_customer.users
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

-- 5. Allow email-only registration and Google OAuth accounts without a phone number
ALTER TABLE auth_customer.users
  ALTER COLUMN phone_enc DROP NOT NULL;

ALTER TABLE auth_customer.users
  ALTER COLUMN phone_hmac DROP NOT NULL;

ALTER TABLE auth_customer.users
  ALTER COLUMN phone_masked DROP NOT NULL;
