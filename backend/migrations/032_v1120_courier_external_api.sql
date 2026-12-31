-- Alpha Universal Sneakers — v1.12.0 Wave 6 Additive Migration
-- 032_v1120_courier_external_api.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, strict least-privilege grants.
-- Separate 1:1 external courier API config table with AEAD-encrypted credential columns.
-- Customer DB role has ZERO access to this table; ops DB role has SELECT/INSERT/UPDATE only.

CREATE TABLE IF NOT EXISTS commerce.courier_api_configs (
  courier_id TEXT PRIMARY KEY REFERENCES commerce.couriers(id) ON DELETE CASCADE,
  api_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  provider TEXT NULL CHECK (
    provider IS NULL OR provider IN ('biteship', 'rajaongkir_v2', 'direct_carrier')
  ),
  api_key_enc TEXT NULL,
  api_key_last4 TEXT NULL,
  username_code_enc TEXT NULL,
  username_code_last4 TEXT NULL,
  secondary_secret_enc TEXT NULL,
  secondary_secret_last4 TEXT NULL,
  provider_courier_code TEXT NULL,
  allowed_service_codes TEXT NULL,
  origin_postal_code TEXT NULL,
  origin_area_id TEXT NULL,
  origin_latitude NUMERIC(10,7) NULL,
  origin_longitude NUMERIC(10,7) NULL,
  default_weight_grams INTEGER NOT NULL DEFAULT 1000 CHECK (default_weight_grams > 0 AND default_weight_grams <= 500000),
  default_length_cm INTEGER NULL CHECK (default_length_cm IS NULL OR (default_length_cm > 0 AND default_length_cm <= 500)),
  default_width_cm INTEGER NULL CHECK (default_width_cm IS NULL OR (default_width_cm > 0 AND default_width_cm <= 500)),
  default_height_cm INTEGER NULL CHECK (default_height_cm IS NULL OR (default_height_cm > 0 AND default_height_cm <= 500)),
  request_timeout_ms INTEGER NOT NULL DEFAULT 4000 CHECK (request_timeout_ms BETWEEN 500 AND 15000),
  rate_cache_ttl_seconds INTEGER NOT NULL DEFAULT 600 CHECK (rate_cache_ttl_seconds BETWEEN 0 AND 86400),
  require_tracking_phone_last5 BOOLEAN NOT NULL DEFAULT FALSE,
  fallback_to_flat_rate BOOLEAN NOT NULL DEFAULT TRUE,
  last_test_status TEXT NULL,
  last_test_latency_ms INTEGER NULL,
  last_test_at TIMESTAMPTZ NULL,
  last_test_summary TEXT NULL,
  updated_by_staff_id TEXT NULL REFERENCES auth_staff.staff_accounts(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Strict least-privilege: zero access for customer, analytics_ro, worker, or PUBLIC.
-- Admin/ops role gets SELECT, INSERT, UPDATE only (no DELETE needed; cascade handles parent).
REVOKE ALL PRIVILEGES ON commerce.courier_api_configs
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE ON commerce.courier_api_configs TO aus_ops_db_role;
