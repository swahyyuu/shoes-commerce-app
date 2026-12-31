-- Alpha Universal Sneakers — v1.12.0 Wave 9 Additive Migration
-- 035_v1120_payment_order_attempts.sql
-- Expand-and-contract safe: zero destructive drops, 2x idempotent, strict least-privilege grants.
-- Tracks immutable per-attempt payment snapshots (gateway, fees, expiry, masked instructions).
-- Zero raw card PAN/CVV columns ever stored.

CREATE TABLE IF NOT EXISTS commerce.order_payment_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES commerce.orders(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL,
  payment_gateway_id TEXT NULL REFERENCES commerce.payment_gateways(id) ON DELETE SET NULL,
  provider_code TEXT NOT NULL,
  payment_channel_code TEXT NOT NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  provider_tx_id TEXT NULL,
  attempt_status TEXT NOT NULL CHECK (
    attempt_status IN (
      'pending_payment',
      'reconciliation_pending',
      'paid',
      'expired',
      'failed',
      'fraud_review',
      'refunded'
    )
  ),
  expected_amount_idr BIGINT NOT NULL CHECK (expected_amount_idr >= 0),
  fee_percent_snapshot NUMERIC(5,3) NOT NULL DEFAULT 0 CHECK (fee_percent_snapshot >= 0 AND fee_percent_snapshot <= 100),
  fee_flat_idr_snapshot INTEGER NOT NULL DEFAULT 0 CHECK (fee_flat_idr_snapshot >= 0),
  masked_instruction_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NULL,
  paid_at TIMESTAMPTZ NULL,
  failure_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_payment_attempts_order_code
  ON commerce.order_payment_attempts (order_code, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_payment_attempts_provider_tx
  ON commerce.order_payment_attempts (provider_code, provider_tx_id)
  WHERE provider_tx_id IS NOT NULL;

-- Least-privilege grants:
-- Ops role: SELECT/INSERT/UPDATE only (zero DELETE).
-- Customer, Analytics RO, Worker, and PUBLIC: zero access to payment attempts,
-- encrypted gateway secret columns, webhook events, or settlement rules.
REVOKE ALL PRIVILEGES ON commerce.order_payment_attempts
  FROM PUBLIC, aus_customer_db_role, aus_analytics_ro_role, aus_worker_db_role;

GRANT SELECT, INSERT, UPDATE ON commerce.order_payment_attempts
  TO aus_ops_db_role;
